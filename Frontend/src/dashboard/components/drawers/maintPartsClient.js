import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { parseMeterValue, parseTrDecimal } from '../../lib/parseMeter.js';
import { validateVaultFileBeforeRead, uploadAndBindVaultDocument } from '../../data/vaultClient.js';
import { localizeApiMessage } from '../../data/workOrderMutations.js';

const okOut = (status, code, message, extra = {}) => ({ ok: true, status, code, message, ...extra });
const errOut = (err, fallbackCode = 'MAINT_PART_ACTION_FAILED') => {
  const status = err?.response?.status || err?.status || 500;
  const body = err?.response?.data || {};
  return { ok: false, status, code: body.code || err?.code || fallbackCode, message: localizeApiMessage(body.message || err?.message || 'İşlem tamamlanamadı.'), data: body };
};

export function splitMaintNotes(rawNotlar) {
  const raw = String(rawNotlar || '').trim();
  const m = raw.match(/^Servis:\s*([^·]+?)(?:\s*·\s*(.*))?$/s);
  return m ? { servis_adi: m[1].trim(), aciklama: (m[2] || '').trim() } : { servis_adi: '', aciklama: raw };
}

export async function fetchMaintInvoicesLive(aracNumId, bakimId, signal) {
  if (!aracNumId || !bakimId) return [];
  try {
    const { data } = await api.get(`/belgeler?arac_id=${Number(aracNumId)}&varlik_tipi=bakim&varlik_id=${Number(bakimId)}`, { signal, silent403: true });
    return Array.isArray(data?.belgeler) ? data.belgeler : [];
  } catch { return []; }
}

export async function fetchVehiclePartsRawLive(aracNumId, signal) {
  if (!aracNumId) return [];
  try {
    const { data } = await api.get(`/parcalar/arac/${Number(aracNumId)}`, { signal, silent403: true });
    return Array.isArray(data?.parcalar) ? data.parcalar : [];
  } catch { return []; }
}

export async function saveMaintEntryLive({
  mode = 'create', bakimId = null, createdMaintId = null, onMaintCreated,
  form, asset, hasFinanceAccess = true, resetPartIds = [], invoiceFile = null,
}) {
  const aracNumId = Number(asset?.arac_id);
  if (!Number.isInteger(aracNumId) || aracNumId <= 0) return { ok: false, status: 400, code: 'VEHICLE_REQUIRED', message: 'Hedef varlık seçilmelidir.' };
  if (asset?.durum === 'ARSIV') return { ok: false, status: 409, code: 'VEHICLE_ARCHIVED', message: 'Arşivlenmiş araca bakım kaydı eklenemez veya güncellenemez.' };
  let readyInvoice = invoiceFile;
  if (readyInvoice) {
    const { compressFieldImage } = await import('../../../utils/compressFieldImage.js');
    readyInvoice = await compressFieldImage(readyInvoice);
    const precheck = validateVaultFileBeforeRead(readyInvoice, 'bakim');
    if (!precheck.ok) return precheck;
  }

  let targetMaintId = mode === 'edit' ? Number(bakimId) : (createdMaintId ? Number(createdMaintId) : null);

  if (!(mode === 'create' && targetMaintId)) {
    const sayacTipi = asset?.sayac_turu === 'SMH' ? 'SMH' : 'KM';
    const kmVal = parseMeterValue(form.sayac, sayacTipi);
    if (kmVal === null) {
      return { ok: false, status: 400, code: 'INVALID_ODOMETER', message: sayacTipi === 'SMH' ? 'SMH çalışma saati en fazla 1 ondalık içerebilir.' : 'KM sayaçlı araçlarda sayaç değeri tam sayı olmalıdır.' };
    }
    const bakimTipi = String(form.bakim_tipi || '').trim();
    if (!bakimTipi) return { ok: false, status: 400, code: 'MAINT_TYPE_REQUIRED', message: 'Bakım türü girilmelidir.' };
    const tarih = String(form.tarih || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih)) return { ok: false, status: 400, code: 'INVALID_DATE', message: 'Geçerli bir bakım tarihi seçilmelidir.' };

    let maliyetVal = 0;
    if (hasFinanceAccess) {
      const rawTutar = String(form.tutar ?? '').trim();
      maliyetVal = rawTutar === '' ? 0 : parseTrDecimal(rawTutar);
      if (maliyetVal === null || maliyetVal < 0) return { ok: false, status: 400, code: 'INVALID_AMOUNT', message: 'Geçerli bir bakım tutarı (₺ >= 0) girilmelidir.' };
    }
    const cleanResetIds = Array.isArray(resetPartIds) ? [...new Set(resetPartIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
    const payload = {
      arac_id: aracNumId, bakim_tipi: bakimTipi, servis_adi: String(form.servis_adi || '').trim() || null,
      tarih, km: kmVal, aciklama: String(form.aciklama || '').trim() || null,
      sifirla_parcalar: cleanResetIds.length > 0 ? cleanResetIds : false,
      ...(hasFinanceAccess ? { maliyet: maliyetVal, fatura_no: String(form.fatura_no || '').trim() || null } : {}),
    };

    try {
      if (mode === 'create') {
        const { data } = await api.post('/bakimlar', payload, { silent403: true });
        targetMaintId = Number(data?.id || data?.bakim_id || data?.bakim?.bakim_id);
        if (targetMaintId > 0) onMaintCreated?.(targetMaintId);
      } else {
        await api.put(`/bakimlar/${targetMaintId}`, payload, { silent403: true });
      }
    } catch (err) {
      return errOut(err, mode === 'create' ? 'MAINT_CREATE_FAILED' : 'MAINT_UPDATE_FAILED');
    }
  }

  if (readyInvoice && hasFinanceAccess && targetMaintId > 0) {
    const upRes = await uploadAndBindVaultDocument({ aracNumId, varlikTipi: 'bakim', varlikId: targetMaintId, file: readyInvoice });
    if (!upRes.ok) {
      emitDataChanged(DATA_SCOPES.MOVEMENT, { entity: 'bakim' });
      return { ok: false, partialMaintId: targetMaintId, status: upRes.status, code: upRes.code, message: `Bakım kaydı (#${targetMaintId}) kaydedildi ancak fatura yüklenemedi: ${upRes.message}` };
    }
  }

  emitDataChanged(DATA_SCOPES.MOVEMENT, { entity: 'bakim' });
  const plate = asset?.kod || asset?.plaka || `#${aracNumId}`;
  return okOut(mode === 'create' ? 201 : 200, mode === 'create' ? 'BAKIM_EKLENDI' : 'BAKIM_GUNCELLENDI', mode === 'create' ? `${plate} bakım kaydı eklendi` : `${plate} bakım kaydı güncellendi`, { bakimId: targetMaintId });
}

export async function deleteMaintEntryLive(bakimId) {
  try {
    await api.delete(`/bakimlar/${Number(bakimId)}`, { silent403: true });
    emitDataChanged(DATA_SCOPES.MOVEMENT, { entity: 'bakim' });
    return okOut(200, 'BAKIM_SILINDI', `Bakım kaydı (#${bakimId}) silindi.`);
  } catch (err) { return errOut(err, 'MAINT_DELETE_FAILED'); }
}

export async function savePartLive({ mode = 'create', parcaId = null, form, asset, hasFinanceAccess = true }) {
  const aracNumId = Number(asset?.arac_id);
  if (!Number.isInteger(aracNumId) || aracNumId <= 0) return { ok: false, status: 400, code: 'VEHICLE_REQUIRED', message: 'Hedef varlık seçilmelidir.' };
  if (asset?.durum === 'ARSIV') return { ok: false, status: 409, code: 'VEHICLE_ARCHIVED', message: 'Arşivlenmiş araca parça eklenemez veya güncellenemez.' };
  const sayacTipi = asset?.sayac_turu === 'SMH' ? 'SMH' : 'KM';
  const parcaAdi = String(form.parca_adi || '').trim();
  if (!parcaAdi) return { ok: false, status: 400, code: 'INVALID_PARCA_ADI', message: 'Parça adı zorunludur.' };
  const periyot = parseMeterValue(form.degisim_araligi_km, sayacTipi);
  if (periyot === null || periyot <= 0) return { ok: false, status: 422, code: 'INVALID_PART_INTERVAL', message: `Değişim periyodu sıfırdan büyük geçerli bir ${sayacTipi} değeri olmalıdır.` };
  const sonSayac = parseMeterValue(form.son_degisim_km, sayacTipi);
  if (sonSayac === null) return { ok: false, status: 400, code: 'INVALID_ODOMETER', message: `Geçerli bir son değişim sayacı (${sayacTipi}) girilmelidir.` };
  const tarih = String(form.son_degisim_tarihi || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih)) return { ok: false, status: 400, code: 'INVALID_DATE', message: 'Geçerli bir son değişim tarihi seçilmelidir.' };
  const maliyet = hasFinanceAccess && String(form.maliyet ?? '').trim() !== '' ? parseTrDecimal(form.maliyet) : undefined;
  if (hasFinanceAccess && maliyet !== undefined && (maliyet === null || maliyet < 0)) return { ok: false, status: 400, code: 'INVALID_AMOUNT', message: 'Geçerli bir parça maliyeti girilmelidir.' };

  const body = {
    ...(mode === 'create' ? { arac_id: aracNumId } : {}),
    parca_adi: parcaAdi, degisim_araligi_km: periyot, son_degisim_km: sonSayac, son_degisim_tarihi: tarih,
    notlar: String(form.notlar || '').trim() || '',
    ...(hasFinanceAccess && maliyet !== undefined ? { maliyet } : {}),
  };

  try {
    const { data } = mode === 'create' ? await api.post('/parcalar', body, { silent403: true }) : await api.put(`/parcalar/${Number(parcaId)}`, body, { silent403: true });
    emitDataChanged(DATA_SCOPES.COMPONENT);
    return okOut(mode === 'create' ? 201 : 200, mode === 'create' ? 'PARCA_OLUSTURULDU' : 'PARCA_GUNCELLENDI', `${parcaAdi} kaydedildi`, { parca: data?.parca });
  } catch (err) { return errOut(err, mode === 'create' ? 'PART_CREATE_FAILED' : 'PART_UPDATE_FAILED'); }
}

export async function resetPartWearLive(parcaId) {
  try {
    const { data } = await api.put(`/parcalar/${Number(parcaId)}`, { sifirla: true }, { silent403: true });
    emitDataChanged(DATA_SCOPES.COMPONENT);
    return okOut(200, 'PARCA_SIFIRLANDI', `${data?.parca?.parca_adi || 'Parça'} ömrü güncel sayaca sıfırlandı`, { parca: data?.parca });
  } catch (err) { return errOut(err, 'PART_RESET_FAILED'); }
}

export async function deletePartLive(parcaId) {
  try {
    await api.delete(`/parcalar/${Number(parcaId)}`, { silent403: true });
    emitDataChanged(DATA_SCOPES.COMPONENT);
    return okOut(200, 'PARCA_SILINDI', `Parça kaydı (#${parcaId}) silindi.`);
  } catch (err) { return errOut(err, 'PART_DELETE_FAILED'); }
}
