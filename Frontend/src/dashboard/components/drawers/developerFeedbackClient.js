import api, { getLastRequestId } from '@/services/api';
import { normalizeApiError } from '../../data/useCommandMutations.js';

export const DEV_FEEDBACK_CATEGORIES = [
  ['HATA', 'HATA'],
  ['ONERI', 'ÖNERİ'],
  ['DESTEK', 'DESTEK'],
];

const VALID_CATS = new Set(['HATA', 'ONERI', 'DESTEK']);
const CTRL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
const clean = (v) => (typeof v === 'string' ? v.replace(CTRL_RE, '').trim() : '');

export function validateDeveloperFeedback(input = {}) {
  const errors = {};
  const kategori = clean(input.kategori).toUpperCase();
  const baslik = clean(input.baslik).replace(/^\[DEV_DIRECT\]\s*/i, '').trim();
  const mesaj = clean(input.mesaj);

  if (!VALID_CATS.has(kategori)) errors.kategori = 'Kategori HATA, ÖNERİ veya DESTEK olmalıdır.';
  if (baslik.length < 3 || baslik.length > 125) errors.baslik = 'Başlık 3 ile 125 karakter arasında olmalıdır.';
  if (mesaj.length < 10 || mesaj.length > 2000) errors.mesaj = 'Mesaj 10 ile 2000 karakter arasında olmalıdır.';
  return errors;
}

export async function submitDeveloperFeedback({ kategori, baslik, mesaj, sayfa_yolu } = {}) {
  const errors = validateDeveloperFeedback({ kategori, baslik, mesaj });
  if (Object.keys(errors).length > 0) {
    return { ok: false, status: 422, code: 'INVALID_INPUT', message: Object.values(errors)[0], errors };
  }
  const cleanTitle = clean(baslik).replace(/^\[DEV_DIRECT\]\s*/i, '').trim();
  const cleanMsg = clean(mesaj);
  const pagePath = clean(sayfa_yolu || (typeof window !== 'undefined' ? window.location.pathname : '/app')).slice(0, 160) || '/app';

  try {
    const { data } = await api.post(
      '/geri-bildirim/gelistirici',
      {
        kategori: clean(kategori).toUpperCase(),
        baslik: cleanTitle,
        mesaj: cleanMsg,
        sayfa_yolu: pagePath,
        son_istek_id: getLastRequestId() || undefined,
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
      data: { id: row.id, ref },
    };
  } catch (err) {
    return normalizeApiError(err, 'DEV_DIRECT_FAILED');
  }
}
