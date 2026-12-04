import api, { getLastRequestId } from '@/services/api';
import { normalizeApiError } from '../../data/useCommandMutations.js';
import { DEV_FEEDBACK_CATEGORIES, validateDeveloperFeedback } from './developerFeedbackClient.js';

export { DEV_FEEDBACK_CATEGORIES, validateDeveloperFeedback };

export const ACILIYET_OPTIONS = [
  ['NORMAL_HATA', 'Normal Teknik Sorun'],
  ['SAHA_DURUSU', 'Acil — Saha / Operasyon Duruşu'],
  ['URUN_ONERISI', 'Ürün Önerisi / İyileştirme'],
];

const VALID_URG = new Set(ACILIYET_OPTIONS.map(([k]) => k));
const MAX_DATA_URL_LEN = 280_000;
const CTRL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
const clean = (v) => (typeof v === 'string' ? v.replace(CTRL_RE, '').trim() : '');

export function buildClientDiagEnvelope(pathname) {
  const win = typeof window !== 'undefined' ? window : null;
  let rawQueue = 0;
  try {
    rawQueue = typeof localStorage !== 'undefined' ? Number(localStorage.getItem('truss_outbox_count') || 0) : 0;
  } catch {
    rawQueue = 0;
  }
  return {
    sayfa_yolu: pathname || (win ? win.location.pathname : '/app'),
    son_istek_id: getLastRequestId() || null,
    uygulama_surumu: 'v3.6.0',
    kuyruk_adedi: Number.isFinite(rawQueue) && rawQueue > 0 ? Math.trunc(rawQueue) : 0,
    gorunum_boyutu: `${win?.innerWidth || 0}x${win?.innerHeight || 0}`,
    cevrimici_mi: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  };
}

export async function encodeScreenshotFile(file) {
  if (!file) return null;
  const { compressFieldImage } = await import('../../../utils/compressFieldImage.js');
  const compressed = await compressFieldImage(file, {
    maxBytes: 180 * 1024,
    maxLongEdge: 1280,
    outputMime: 'image/jpeg',
  });
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Ekran görüntüsü okunamadı; lütfen geçerli bir görsel seçin.'));
    reader.readAsDataURL(compressed);
  });
  if (!dataUrl || dataUrl.length > MAX_DATA_URL_LEN) {
    const err = new Error('Ekran görüntüsü sıkıştırma sonrasında bile 200 KB sınırını aşıyor; lütfen daha küçük bir görsel seçin.');
    err.code = 'INVALID_SCREENSHOT_PAYLOAD';
    err.status = 422;
    throw err;
  }
  return dataUrl;
}

export async function submitDeveloperFeedbackV2({ kategori, aciliyet, baslik, mesaj, sayfa_yolu, screenshotFile } = {}) {
  const errors = validateDeveloperFeedback({ kategori, baslik, mesaj });
  const cleanTitle = clean(baslik).replace(/^\[DEV_DIRECT\]\s*/i, '').trim();
  if (!errors.baslik && cleanTitle.length > 120) {
    errors.baslik = 'Başlık 3 ile 120 karakter arasında olmalıdır.';
  }
  if (Object.keys(errors).length > 0) {
    return { ok: false, status: 422, code: 'INVALID_INPUT', message: Object.values(errors)[0], errors };
  }
  const cleanKat = clean(kategori).toUpperCase();
  const rawUrg = clean(aciliyet).toUpperCase();
  const resolvedUrg = VALID_URG.has(rawUrg) ? rawUrg : (cleanKat === 'HATA' ? 'NORMAL_HATA' : 'URUN_ONERISI');
  const pagePath = clean(sayfa_yolu || (typeof window !== 'undefined' ? window.location.pathname : '/app')).slice(0, 160) || '/app';
  const tani_paketi = buildClientDiagEnvelope(pagePath);

  try {
    const ekran_goruntusu_data_url = screenshotFile ? await encodeScreenshotFile(screenshotFile) : undefined;
    const { data } = await api.post(
      '/geri-bildirim/gelistirici',
      {
        kategori: cleanKat,
        aciliyet: resolvedUrg,
        baslik: cleanTitle,
        mesaj: clean(mesaj),
        sayfa_yolu: pagePath,
        son_istek_id: tani_paketi.son_istek_id || undefined,
        tani_paketi,
        ...(ekran_goruntusu_data_url ? { ekran_goruntusu_data_url } : {}),
      },
      { silent403: true }
    );
    const row = data?.bildirim || {};
    const ref = row.referans_kodu || (row.id ? `TRS-${String(row.id).padStart(5, '0')}` : 'TRS-00000');
    return {
      ok: true,
      status: 201,
      code: 'DEV_DIRECT_SENT',
      message: `${ref} · Bildiriminiz doğrudan TRUSS geliştirici ekibine iletildi.`,
      data: { id: row.id, ref, bildirim: row },
    };
  } catch (err) {
    if (err?.code === 'INVALID_SCREENSHOT_PAYLOAD' || (!err?.response && screenshotFile)) {
      return { ok: false, status: err?.status || 422, code: err?.code || 'INVALID_SCREENSHOT_PAYLOAD', message: err?.message || 'Ekran görüntüsü işlenemedi.' };
    }
    return normalizeApiError(err, 'DEV_DIRECT_FAILED');
  }
}

export async function fetchMyDeveloperFeedbacks(signal) {
  try {
    const { data } = await api.get('/geri-bildirim/gelistirici/benim', { signal, silent403: true });
    return { ok: true, status: 200, kayitlar: Array.isArray(data?.kayitlar) ? data.kayitlar : [] };
  } catch (err) {
    return { ...normalizeApiError(err, 'DEV_DIRECT_LIST_FAILED'), kayitlar: [] };
  }
}
