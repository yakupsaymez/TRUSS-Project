import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { isoDateTR, todayIso } from '../../data/format.js';
import { can } from '../../data/rbac.js';
import { uploadAndBindVaultDocument, validateVaultFileBeforeRead } from '../../data/vaultClient.js';
import { parseMeterValue } from '../../lib/parseMeter.js';

export const INSPECTION_TYPES = Object.freeze([
  ['TESLIM_ALMA', 'TESLİM ALMA'],
  ['TESLIM_ETME', 'TESLİM ETME (İADE)'],
]);

export const INSPECTION_ITEMS = Object.freeze([
  { col: 'lastik_durumu', no: 1, carLabel: 'Lastikler & Yürüyüş Aksı', machLabel: 'Palet & Yürüyüş Takımı', carPos: [36, 222], machPos: [38, 200] },
  { col: 'fren_durumu', no: 2, carLabel: 'Fren Sistemi', machLabel: 'Kule & Yürüyüş Freni', carPos: [184, 222], machPos: [182, 200] },
  { col: 'aydinlatma_durumu', no: 3, carLabel: 'Aydınlatma & Sinyal', machLabel: 'Saha Projektör & İkaz', carPos: [110, 26], machPos: [110, 32] },
  { col: 'sivi_sizinti_durumu', no: 4, carLabel: 'Motor & Sıvı Sızıntı', machLabel: 'Hidrolik Pompa & Hortum', carPos: [110, 126], machPos: [110, 236] },
  { col: 'kaporta_cam_durumu', no: 5, carLabel: 'Kaporta & Ön Cam', machLabel: 'Bom / Kova & Gövde', carPos: [110, 66], machPos: [110, 86] },
  { col: 'guvenlik_ekipman_durumu', no: 6, carLabel: 'Güvenlik Ekipmanları', machLabel: 'ROPS/FOPS & Güvenlik', carPos: [72, 168], machPos: [76, 152] },
  { col: 'evrak_ruhsat_durumu', no: 7, carLabel: 'Evrak & Ruhsat', machLabel: 'Periyodik Kontrol & Evrak', carPos: [148, 168], machPos: [144, 152] },
  { col: 'kabin_temizlik_durumu', no: 8, carLabel: 'Kabin & İç Temizlik', machLabel: 'Operatör Kabini & Kumanda', carPos: [110, 188], machPos: [84, 184] },
]);

export const ITEM_STATES = Object.freeze([['OK', 'SAĞLAM'], ['KUSURLU', 'KUSURLU'], ['KRITIK', 'KRİTİK']]);
export const createDefaultInspectionItems = () => Object.fromEntries(INSPECTION_ITEMS.map((it) => [it.col, 'OK']));

export function canRecordInspection(role, user, asset, activeAssignment) {
  if (!asset || asset.durum === 'ARSIV' || !activeAssignment?.atama_id) return false;
  if (role?.rol === 'SYSTEM_ADMIN') return true;
  if (role?.rol === 'FLEET_MANAGER') return can(role, 'zimmet.devret');
  if (role?.rol === 'DRIVER') return Number(activeAssignment.sofor_user_id) === Number(user?.user_id);
  return false;
}

export function adaptZimmetRowsForAsset(zimmetRows = [], isMachine = false) {
  const rows = Array.isArray(zimmetRows) ? zimmetRows : [];
  let activeAssignment = null;
  const inspections = [];

  for (const z of rows) {
    const rawList = Array.isArray(z.muayeneler) && z.muayeneler.length > 0 ? z.muayeneler : [z.teslim_alma, z.teslim_etme].filter(Boolean);
    const hasTeslimAlma = rawList.some((m) => m.muayene_tipi === 'TESLIM_ALMA');
    const hasTeslimEtme = rawList.some((m) => m.muayene_tipi === 'TESLIM_ETME');
    if (z.aktif && !activeAssignment) {
      activeAssignment = { atama_id: Number(z.atama_id), arac_id: Number(z.arac_id), sofor_user_id: Number(z.sofor_user_id), sofor_ad_soyad: z.sofor_ad_soyad || 'Sürücü', hasTeslimAlma, hasTeslimEtme };
    }
    for (const m of rawList) {
      const values = {}, kusurlar = [];
      for (const item of INSPECTION_ITEMS) {
        const st = m[item.col] === 'KRITIK' || m[item.col] === 'KUSURLU' ? m[item.col] : 'OK';
        values[item.col] = st;
        if (st !== 'OK') kusurlar.push({ col: item.col, no: item.no, bolge: isMachine ? item.machLabel : item.carLabel, durum: st, seviye: st === 'KRITIK' ? 'AĞIR' : 'ORTA' });
      }
      const belgeler = Array.isArray(m.belgeler) ? m.belgeler : [];
      inspections.push({
        id: `ZM-${m.muayene_id}`, muayene_id: Number(m.muayene_id), atama_id: Number(z.atama_id),
        muayene_tipi: m.muayene_tipi, tur: m.muayene_tipi === 'TESLIM_ALMA' ? 'TESLIM' : 'IADE',
        tarih: isoDateTR(m.muayene_tarihi || todayIso()), surucu: z.sofor_ad_soyad || 'Sürücü',
        yapan_ad_soyad: m.yapan_ad_soyad || null, sayac_degeri: m.sayac_degeri != null ? Number(m.sayac_degeri) : null,
        genel_sonuc: m.genel_sonuc || 'TEMIZ', notlar: m.notlar || '',
        olusmus_is_emri_id: m.olusmus_is_emri_id ? Number(m.olusmus_is_emri_id) : null,
        is_emri_durum: m.is_emri_durum || null, is_emri_oncelik: m.is_emri_oncelik || null,
        values, kusurlar, belgeler, foto_sayisi: Number(m.foto_sayisi ?? belgeler.length),
      });
    }
  }
  inspections.sort((a, b) => a.tarih.localeCompare(b.tarih) || a.muayene_id - b.muayene_id);
  return { activeAssignment, inspections };
}

export async function fetchAssetHandoversLive(aracNumId, signal) {
  if (!aracNumId) return [];
  const { data } = await api.get(`/zimmetler?arac_id=${Number(aracNumId)}&limit=100`, { signal, silent403: true });
  return Array.isArray(data?.zimmetler) ? data.zimmetler : [];
}

export async function saveInspectionWithPhotosLive({
  atamaId, aracNumId, vehicleLabel, sayacTipi, form, photoFiles = [], createdInspection = null, onInspectionCreated,
}) {
  if (!atamaId || !aracNumId) return { ok: false, status: 422, code: 'ASSIGNMENT_REQUIRED', message: 'Aktif zimmet kaydı bulunamadı.' };
  const rawFiles = Array.isArray(photoFiles) ? photoFiles.filter(Boolean) : [];
  if (rawFiles.length > 4) return { ok: false, status: 422, code: 'HANDOVER_DOC_LIMIT_EXCEEDED', message: 'Zimmet muayenesine en fazla 4 görsel eklenebilir.' };
  let files = rawFiles;
  if (rawFiles.length > 0) {
    const { compressFieldImage } = await import('../../../utils/compressFieldImage.js');
    files = await Promise.all(rawFiles.map((f) => compressFieldImage(f)));
  }
  for (const f of files) { const check = validateVaultFileBeforeRead(f, 'zimmet'); if (!check.ok) return check; }

  let state = createdInspection;
  if (!state?.muayeneId) {
    const parsedMeter = parseMeterValue(form.sayac_degeri, sayacTipi);
    if (parsedMeter === null) {
      const unitMsg = sayacTipi === 'SMH' ? 'geçerli bir çalışma saati (ör. 6420,4)' : 'tam sayı kilometre (ör. 184250)';
      return { ok: false, status: 422, code: 'INVALID_ODOMETER', message: `Lütfen ${unitMsg} girin.` };
    }
    const payload = {
      muayene_tipi: form.muayene_tipi, muayene_tarihi: form.muayene_tarihi || todayIso(),
      sayac_degeri: parsedMeter, ...form.items, notlar: String(form.notlar || '').trim() || null,
      otomatik_is_emri: Boolean(form.otomatik_is_emri),
      ...(form.kapat_zimmet === true ? { kapat_zimmet: true } : {}),
    };
    const queueOfflineInspection = async (idemKey) => {
      try {
        const outbox = await import('../../../services/offlineFieldOutbox.js');
        const attItems = files.map((f) => ({ file: f, name: f.name, type: f.type, fieldName: 'file', varlikTipi: 'zimmet', uploadEndpointTemplate: '/api/belgeler/yukleme-url' }));
        const entry = await outbox.enqueueFieldOutboxMutation({
          kind: 'INSPECTION', vehicleId: Number(aracNumId), vehicleLabel: vehicleLabel || `#${aracNumId}`,
          endpoint: `/zimmetler/${Number(atamaId)}/muayeneler`, payload,
          attachment: attItems.length > 0 ? { items: attItems } : null, idempotencyKey: idemKey,
        });
        return { ok: true, queuedOffline: true, status: 202, code: 'SAHA_KUYRUGUNA_ALINDI', message: `${vehicleLabel || `#${aracNumId}`} muayene tutanağı çevrimdışı saha kuyruğuna alındı`, outboxId: entry.id };
      } catch (qErr) {
        return { ok: false, status: qErr?.status || 507, code: qErr?.code || 'OUTBOX_QUOTA_EXCEEDED', message: qErr?.message || 'Çevrimdışı saha kuyruğu dolu.' };
      }
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return queueOfflineInspection(null);
    try {
      const { data } = await api.post(`/zimmetler/${Number(atamaId)}/muayeneler`, payload, { silent403: true });
      state = { muayeneId: Number(data.muayene_id ?? data.muayene?.muayene_id), muayene: data.muayene, isEmri: data.is_emri || null, uploadedIdx: 0 };
      onInspectionCreated?.(state);
    } catch (err) {
      if (!err?.response) {
        const outbox = await import('../../../services/offlineFieldOutbox.js');
        if (outbox.isOfflineQueueableError(err)) return queueOfflineInspection(err?.config?._idempotencyKey);
      }
      const status = err?.response?.status || 500, body = err?.response?.data || {};
      return { ok: false, status, code: body.code || 'INSPECTION_SAVE_FAILED', message: body.message || 'Muayene tutanağı kaydedilemedi.' };
    }
  }

  for (let i = state.uploadedIdx || 0; i < files.length; i += 1) {
    const up = await uploadAndBindVaultDocument({ aracNumId, varlikTipi: 'zimmet', varlikId: state.muayeneId, file: files[i] });
    if (!up.ok) {
      onInspectionCreated?.({ ...state, uploadedIdx: i });
      return { ok: false, status: up.status, code: up.code, message: `Tutanak #${state.muayeneId} kaydedildi; ancak görsel yüklenemedi: ${up.message}` };
    }
    state = { ...state, uploadedIdx: i + 1 };
    onInspectionCreated?.(state);
  }

  emitDataChanged(DATA_SCOPES.HANDOVER);
  if (form.kapat_zimmet === true) emitDataChanged(DATA_SCOPES.VEHICLE);
  const woNote = state.isEmri ? ` · İş Emri İE-${state.isEmri.is_emri_id} açıldı` : '';
  return { ok: true, status: 201, code: 'ZIMMET_MUAYENE_EKLENDI', message: `Muayene tutanağı #${state.muayeneId} kaydedildi${woNote}`, muayeneId: state.muayeneId, isEmri: state.isEmri };
}
