import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { parseMeterValue, parseTrDecimal } from '../../lib/parseMeter.js';
import {
  validateVaultFileBeforeRead,
  uploadAndBindVaultDocument,
} from '../../data/vaultClient.js';

const okOut = (status, code, message, extra = {}) => ({ ok: true, status, code, message, ...extra });

const errOut = (err, fallbackCode = 'FUEL_ACTION_FAILED') => {
  const status = err?.response?.status || err?.status || 500;
  const body = err?.response?.data || {};
  return {
    ok: false,
    status,
    code: body.code || err?.code || fallbackCode,
    message: body.message || err?.message || 'Yakıt işlemi tamamlanamadı.',
    data: body,
  };
};

export async function fetchFuelReceiptsLive(aracNumId, yakitId, signal) {
  if (!aracNumId || !yakitId) return [];
  try {
    const { data } = await api.get(
      `/belgeler?arac_id=${Number(aracNumId)}&varlik_tipi=yakit&varlik_id=${Number(yakitId)}`,
      { signal, silent403: true }
    );
    return Array.isArray(data?.belgeler) ? data.belgeler : [];
  } catch {
    return [];
  }
}

export async function saveFuelEntryLive({
  mode = 'create',
  yakitId = null,
  createdFuelId = null,
  onFuelCreated,
  form,
  asset,
  hasFinanceAccess = true,
  receiptFile = null,
}) {
  const aracNumId = Number(asset?.arac_id);
  if (!Number.isInteger(aracNumId) || aracNumId <= 0) {
    return { ok: false, status: 400, code: 'VEHICLE_REQUIRED', message: 'Hedef varlık seçilmelidir.' };
  }
  if (asset?.durum === 'ARSIV') {
    return { ok: false, status: 409, code: 'VEHICLE_ARCHIVED', message: 'Arşivlenmiş araca yakıt fişi eklenemez veya güncellenemez.' };
  }
  let readyReceipt = receiptFile;
  if (readyReceipt) {
    const { compressFieldImage } = await import('../../../utils/compressFieldImage.js');
    readyReceipt = await compressFieldImage(readyReceipt);
    const precheck = validateVaultFileBeforeRead(readyReceipt, 'yakit');
    if (!precheck.ok) return precheck;
  }

  let targetFuelId = mode === 'edit' ? Number(yakitId) : (createdFuelId ? Number(createdFuelId) : null);

  if (!(mode === 'create' && targetFuelId)) {
    const sayacTipi = asset?.sayac_turu === 'SMH' ? 'SMH' : 'KM';
    const rawMeter = String(form.sayac ?? '').trim();
    let kmVal = null;
    if (rawMeter !== '') {
      kmVal = parseMeterValue(rawMeter, sayacTipi);
      if (kmVal === null) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_ODOMETER',
          message: sayacTipi === 'SMH'
            ? 'SMH çalışma saati en fazla 1 ondalık basamak içerebilir (örn. 6428.5).'
            : 'KM sayaçlı araçlarda sayaç değeri tam sayı olmalıdır.',
        };
      }
    }
    const litreVal = parseTrDecimal(form.litre);
    if (litreVal === null || litreVal <= 0) {
      return { ok: false, status: 400, code: 'INVALID_LITERS', message: 'Geçerli bir yakıt miktarı (L > 0) girilmelidir.' };
    }
    const needAmount = mode === 'create' || Boolean(hasFinanceAccess);
    const tutarVal = needAmount ? parseTrDecimal(form.tutar) : null;
    if (needAmount && (tutarVal === null || tutarVal <= 0)) {
      return { ok: false, status: 400, code: 'INVALID_AMOUNT', message: 'Geçerli bir yakıt tutarı (₺ > 0) girilmelidir.' };
    }
    const tarih = String(form.tarih || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih)) {
      return { ok: false, status: 400, code: 'INVALID_DATE', message: 'Geçerli bir yakıt tarihi seçilmelidir.' };
    }
    const istasyon = String(form.istasyon || '').trim();
    const faturaNo = String(form.fatura_no || '').trim() || null;
    const yakitTipi = String(form.yakit_tipi || 'Motorin (EuroDiesel)').trim() || 'Motorin (EuroDiesel)';

    const createPayload = {
      arac_id: aracNumId, yakit_tipi: yakitTipi, tarih, litre: litreVal, tutar: tutarVal,
      km: kmVal, istasyon, notlar: istasyon || null, fatura_no: faturaNo,
    };
    const queueOfflineFuel = async (idemKey) => {
      try {
        const outbox = await import('../../../services/offlineFieldOutbox.js');
        const plate = asset?.kod || asset?.plaka || `#${aracNumId}`;
        const entry = await outbox.enqueueFieldOutboxMutation({
          kind: 'FUEL', vehicleId: aracNumId, vehicleLabel: plate, endpoint: '/yakitlar', payload: createPayload,
          attachment: readyReceipt ? { file: readyReceipt, name: readyReceipt.name, type: readyReceipt.type, fieldName: 'file', varlikTipi: 'yakit', uploadEndpointTemplate: '/api/belgeler/yukleme-url' } : null,
          idempotencyKey: idemKey,
        });
        return okOut(202, 'SAHA_KUYRUGUNA_ALINDI', `${plate} yakıt fişi çevrimdışı saha kuyruğuna alındı`, { queuedOffline: true, outboxId: entry.id });
      } catch (qErr) {
        return { ok: false, status: qErr?.status || 507, code: qErr?.code || 'OUTBOX_QUOTA_EXCEEDED', message: qErr?.message || 'Çevrimdışı saha kuyruğu dolu.' };
      }
    };
    if (mode === 'create' && typeof navigator !== 'undefined' && navigator.onLine === false) {
      return queueOfflineFuel(null);
    }

    try {
      if (mode === 'create') {
        const { data } = await api.post('/yakitlar', createPayload, { silent403: true });
        targetFuelId = Number(data?.id || data?.yakit?.yakit_id || data?.yakit?.id);
        if (targetFuelId > 0) onFuelCreated?.(targetFuelId);
      } else {
        const putBody = {
          arac_id: aracNumId,
          yakit_tipi: yakitTipi,
          tarih,
          litre: litreVal,
          km: kmVal,
          istasyon,
          notlar: istasyon || null,
        };
        if (hasFinanceAccess) {
          putBody.tutar = tutarVal;
          putBody.fatura_no = faturaNo;
        }
        await api.put(`/yakitlar/${targetFuelId}`, putBody, { silent403: true });
      }
    } catch (err) {
      if (mode === 'create' && !err?.response) {
        const outbox = await import('../../../services/offlineFieldOutbox.js');
        if (outbox.isOfflineQueueableError(err)) return queueOfflineFuel(err?.config?._idempotencyKey);
      }
      return errOut(err, mode === 'create' ? 'FUEL_CREATE_FAILED' : 'FUEL_UPDATE_FAILED');
    }
  }

  if (readyReceipt && targetFuelId > 0) {
    const upRes = await uploadAndBindVaultDocument({
      aracNumId,
      varlikTipi: 'yakit',
      varlikId: targetFuelId,
      file: readyReceipt,
    });
    if (!upRes.ok) {
      emitDataChanged(DATA_SCOPES.MOVEMENT, { entity: 'yakit' });
      return {
        ok: false,
        partialFuelId: targetFuelId,
        status: upRes.status,
        code: upRes.code,
        message: `Yakıt kaydı (#${targetFuelId}) kaydedildi ancak kasa fişi yüklenemedi: ${upRes.message}. Tekrar denediğinizde mükerrer kayıt açılmadan yalnız fiş yüklenecektir.`,
      };
    }
  }

  emitDataChanged(DATA_SCOPES.MOVEMENT, { entity: 'yakit' });
  const plate = asset?.kod || asset?.plaka || `#${aracNumId}`;
  return okOut(
    mode === 'create' ? 201 : 200,
    mode === 'create' ? 'YAKIT_EKLENDI' : 'YAKIT_GUNCELLENDI',
    mode === 'create' ? `${plate} yakıt fişi kaydedildi` : `${plate} yakıt fişi güncellendi`,
    { yakitId: targetFuelId }
  );
}

export async function deleteFuelEntryLive(yakitId) {
  try {
    await api.delete(`/yakitlar/${Number(yakitId)}`, { silent403: true });
    emitDataChanged(DATA_SCOPES.MOVEMENT, { entity: 'yakit' });
    return okOut(200, 'YAKIT_SILINDI', `Yakıt fişi (#${yakitId}) silindi.`);
  } catch (err) {
    return errOut(err, 'FUEL_DELETE_FAILED');
  }
}

export async function scanFuelAnomaliesLive() {
  try {
    const { data } = await api.post('/yakitlar/anomaliler/tara', {}, { silent403: true });
    emitDataChanged(DATA_SCOPES.FUEL_ANOMALY);
    return okOut(
      200,
      'ANOMALI_TARAMASI',
      `90G tarama tamamlandı · ${data?.taranan_kayit ?? 0} kayıt tarandı · ${data?.yeni_anomali ?? 0} yeni anomali`,
      { taranan_kayit: data?.taranan_kayit ?? 0, yeni_anomali: data?.yeni_anomali ?? 0 }
    );
  } catch (err) {
    return errOut(err, 'ANOMALY_SCAN_FAILED');
  }
}

export async function reviewFuelAnomalyLive(anomaliId, { durum, inceleme_notu }) {
  try {
    const { data } = await api.patch(
      `/yakitlar/anomaliler/${Number(anomaliId)}`,
      { durum, inceleme_notu: String(inceleme_notu || '').trim() || null },
      { silent403: true }
    );
    emitDataChanged(DATA_SCOPES.FUEL_ANOMALY);
    const durumLabel = { incelendi: 'İNCELENDİ', yoksayildi: 'YOKSAYILDI', acik: 'AÇIK' }[durum] || String(durum || '').toLocaleUpperCase('tr-TR');
    return okOut(200, 'ANOMALI_KARARI_KAYDEDILDI', `Anomali durumu "${durumLabel}" olarak kaydedildi.`, { anomali: data?.anomali });
  } catch (err) {
    return errOut(err, 'ANOMALY_REVIEW_FAILED');
  }
}
