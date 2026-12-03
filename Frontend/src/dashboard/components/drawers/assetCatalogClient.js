import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { normalizeApiError } from '../../data/useCommandMutations.js';
import { parseMeterValue, parseTrDecimal } from '../../lib/parseMeter.js';

export function normalizePlakaPreview(raw) {
  return String(raw ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleUpperCase('tr-TR');
}

export function inferSayacTipi({ kategoriAd = '', kategoriSlug = '', varyant = null, fallback = 'KM' }) {
  if (varyant && Number(varyant.calisma_saati_bakim) > 0) return 'SMH';
  const low = `${kategoriAd} ${kategoriSlug}`.toLocaleLowerCase('tr-TR');
  if (low.includes('iş makine') || low.includes('is makine') || low.includes('is-makine')) return 'SMH';
  return fallback === 'SMH' ? 'SMH' : 'KM';
}

export async function fetchKategoriler(signal) {
  const { data } = await api.get('/katalog/kategoriler', { signal, silent403: true });
  return Array.isArray(data?.kategoriler) ? data.kategoriler : [];
}

export async function fetchMarkalar(kategoriId, signal) {
  const q = kategoriId ? `?kategori_id=${encodeURIComponent(kategoriId)}` : '';
  const { data } = await api.get(`/katalog/markalar${q}`, { signal, silent403: true });
  return Array.isArray(data?.markalar) ? data.markalar : [];
}

export async function fetchModeller(markaId, kategoriId, signal) {
  if (!markaId) return [];
  const q = new URLSearchParams({ marka_id: String(markaId) });
  if (kategoriId) q.set('kategori_id', String(kategoriId));
  const { data } = await api.get(`/katalog/modeller?${q.toString()}`, { signal, silent403: true });
  return Array.isArray(data?.modeller) ? data.modeller : [];
}

export async function fetchVaryantlar(modelId, signal) {
  if (!modelId) return [];
  const { data } = await api.get(`/katalog/varyantlar?model_id=${encodeURIComponent(modelId)}`, { signal, silent403: true });
  return Array.isArray(data?.varyantlar) ? data.varyantlar : [];
}

export async function fetchAssetExtraMeta(aracNumId, signal) {
  if (!aracNumId) return { mulkiyet_tipi: 'OZMAL', notlar: '' };
  const { data } = await api.get(`/araclar/${Number(aracNumId)}/ek-bilgi`, { signal, silent403: true });
  return {
    mulkiyet_tipi: data?.mulkiyet_tipi || 'OZMAL',
    notlar: data?.notlar ? String(data.notlar) : '',
  };
}

const checkOptIsoDate = (raw, label) => {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: true, value: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return { ok: false, message: `${label} tarihi YYYY-AA-GG biçiminde olmalıdır.` };
  }
  return { ok: true, value: s };
};

export function buildValidatedAssetPayload(form) {
  const plaka = normalizePlakaPreview(form.plaka);
  if (plaka.length < 4 || plaka.length > 20) {
    return { ok: false, status: 422, code: 'PLAKA_GECERSIZ', message: 'Plaka 4 ile 20 karakter arasında olmalıdır.' };
  }
  const marka = String(form.marka ?? '').trim();
  const model = String(form.model ?? '').trim();
  if (marka.length < 2 || model.length < 1) {
    return { ok: false, status: 422, code: 'MARKA_MODEL_ZORUNLU', message: 'Marka ve model seçimi/girişi zorunludur.' };
  }
  const yil = Number(form.yil);
  if (!Number.isInteger(yil) || yil < 1950 || yil > 2100) {
    return { ok: false, status: 422, code: 'YIL_GECERSIZ', message: 'Model yılı 1950 ile 2100 arasında tam sayı olmalıdır.' };
  }
  const sayacTipi = form.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
  const rawMeter = String(form.sayac ?? '').trim();
  const parsedMeter = rawMeter === '' ? 0 : parseMeterValue(rawMeter, sayacTipi);
  if (parsedMeter === null) {
    const hint = sayacTipi === 'SMH' ? 'en fazla 1 ondalıklı saat (ör. 6420,4)' : 'tam sayı KM (ör. 125000)';
    return { ok: false, status: 422, code: 'INVALID_ODOMETER', message: `Geçersiz sayaç değeri · ${hint} girin.` };
  }

  for (const [k, lbl] of [['muayene_tarihi', 'Muayene'], ['sigorta_tarihi', 'Trafik sigortası'], ['kasko_tarihi', 'Kasko']]) {
    const chk = checkOptIsoDate(form[k], lbl);
    if (!chk.ok) return { ok: false, status: 422, code: 'INVALID_DATE', message: chk.message };
  }

  const depoRaw = String(form.depo_kapasitesi_l ?? '').trim();
  const depoVal = depoRaw ? parseTrDecimal(depoRaw) : null;
  if (depoRaw && (depoVal === null || depoVal <= 0)) {
    return { ok: false, status: 422, code: 'DEPO_GECERSIZ', message: 'Depo kapasitesi pozitif sayı olmalıdır.' };
  }
  const hedefRaw = String(form.hedef_tuketim ?? '').trim();
  const hedefVal = hedefRaw ? parseTrDecimal(hedefRaw) : null;
  if (hedefRaw && (hedefVal === null || hedefVal <= 0)) {
    return { ok: false, status: 422, code: 'HEDEF_GECERSIZ', message: 'Hedef tüketim pozitif sayı olmalıdır.' };
  }

  const payload = {
    plaka,
    kategori_id: form.kategori_id ? Number(form.kategori_id) : null,
    kategori: String(form.kategori || '').trim() || (sayacTipi === 'SMH' ? 'İş Makinesi' : 'Otomobil'),
    marka,
    model,
    yil,
    varyant_id: form.varyant_id ? Number(form.varyant_id) : null,
    sayac_tipi: sayacTipi,
    ...(sayacTipi === 'SMH' ? { guncel_calisma_saati: parsedMeter } : { guncel_km: parsedMeter }),
    muayene_tarihi: String(form.muayene_tarihi || '').trim() || null,
    sigorta_tarihi: String(form.sigorta_tarihi || '').trim() || null,
    kasko_tarihi: String(form.kasko_tarihi || '').trim() || null,
    depo_kapasitesi_l: depoVal,
    hedef_tuketim: hedefVal,
    son_konum_adi: String(form.son_konum_adi ?? '').trim() || null,
    mulkiyet_tipi: String(form.mulkiyet_tipi || 'OZMAL').trim().toUpperCase(),
    notlar: String(form.notlar ?? '').trim() || null,
  };
  return { ok: true, payload };
}

export async function createAssetLive(form) {
  const built = buildValidatedAssetPayload(form);
  if (!built.ok) return built;
  try {
    const { data } = await api.post('/araclar/ekle', built.payload, { silent403: true });
    emitDataChanged(DATA_SCOPES.VEHICLE);
    return { ok: true, status: 201, code: 'ARAC_EKLENDI', message: `${data?.arac?.plaka || built.payload.plaka} filoya eklendi.`, arac: data?.arac || null };
  } catch (err) {
    return normalizeApiError(err, 'ASSET_CREATE_FAILED');
  }
}

export async function updateAssetLive(aracNumId, form) {
  const built = buildValidatedAssetPayload(form);
  if (!built.ok) return built;
  try {
    const { data } = await api.put(`/araclar/${Number(aracNumId)}`, built.payload, { silent403: true });
    emitDataChanged(DATA_SCOPES.VEHICLE);
    return { ok: true, status: 200, code: 'ARAC_GUNCELLENDI', message: `${data?.arac?.plaka || built.payload.plaka} güncellendi.`, arac: data?.arac || null };
  } catch (err) {
    return normalizeApiError(err, 'ASSET_UPDATE_FAILED');
  }
}

export async function deleteAssetLive(aracNumId) {
  try {
    const { data } = await api.delete(`/araclar/${Number(aracNumId)}`, { silent403: true });
    emitDataChanged(DATA_SCOPES.VEHICLE);
    return { ok: true, status: 200, code: 'ARAC_SILINDI', message: data?.message || 'Varlık kalıcı olarak silindi.' };
  } catch (err) {
    return normalizeApiError(err, 'ASSET_DELETE_FAILED');
  }
}
