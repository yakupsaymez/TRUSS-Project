import api from '../../services/api.js';

/**
 * Kurumsal Demo & İletişim Terminali — Canlı Vitrin Talep Ucu (`POST /api/geri-bildirim/vitrin`).
 *
 * Bot kalkanı: `website === ''` honeypot ve `elapsed_ms >= 2500`.
 * Gövde sözleşmesi:
 *   { kategori, baslik, ziyaretci_ad, ziyaretci_firma, ziyaretci_iletisim, mesaj, website: '', elapsed_ms }
 * Yanıt: 201 { message, talep: { id, kategori, durum, olusturulma_tarihi, referans_kodu: 'TRS-00001' } }
 */
export const LEAD_ENDPOINT = '/api/geri-bildirim/vitrin';
export const API_VITRIN_PATH = '/geri-bildirim/vitrin';
export const MIN_ELAPSED_MS = 2500;

export const LEAD_CHANNELS = ['DEMO', 'ILETISIM', 'DESTEK'];
export const VALID_LEAD_CATEGORIES = ['DEMO', 'ILETISIM', 'DESTEK', 'ONERI', 'HATA'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CTRL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

const clean = (v) => (typeof v === 'string' ? v.replace(CTRL_RE, '').trim() : '');
export const contactKind = (c) => (EMAIL_RE.test(clean(c)) ? 'eposta' : 'telefon');
export const ticketRef = (n) => `TRS-${String(n).padStart(5, '0')}`;

export function validateLead(p = {}) {
  const errors = {};
  const kategori = clean(p.kategori || p.kanal || 'DEMO').toUpperCase();
  const ad = clean(p.ziyaretci_ad ?? p.adSoyad);
  const firma = clean(p.ziyaretci_firma ?? p.firma);
  const contact = clean(p.ziyaretci_iletisim ?? p.iletisim);
  const mesaj = clean(p.mesaj);
  const baslik = p.baslik !== undefined ? clean(p.baslik) : '';

  if (!VALID_LEAD_CATEGORIES.includes(kategori)) errors.kanal = 'Geçersiz kanal';
  if (ad.length < 3) errors.adSoyad = 'Ad soyad en az 3 karakter olmalı';
  else if (ad.length > 100) errors.adSoyad = 'Ad soyad en fazla 100 karakter olabilir';

  if (firma.length < 2) errors.firma = 'Firma adı gerekli';
  else if (firma.length > 120) errors.firma = 'Firma adı en fazla 120 karakter olabilir';

  const digits = contact.replace(/\D/g, '');
  if ((!EMAIL_RE.test(contact) && digits.length < 10) || contact.length < 3 || contact.length > 140) {
    errors.iletisim = 'Geçerli e-posta veya telefon girin';
  }

  if (mesaj.length < 10) errors.mesaj = 'Mesaj en az 10 karakter olmalı';
  else if (mesaj.length > 2000) errors.mesaj = 'Mesaj en fazla 2000 karakter olabilir';

  if (baslik.length > 140) errors.baslik = 'Başlık en fazla 140 karakter olabilir';
  return errors;
}

export function normalizeLeadPayload(p = {}) {
  const kategori = clean(p.kategori || p.kanal || 'DEMO').toUpperCase();
  const ziyaretci_ad = clean(p.ziyaretci_ad ?? p.adSoyad).slice(0, 100);
  const ziyaretci_firma = clean(p.ziyaretci_firma ?? p.firma).slice(0, 120);
  const ziyaretci_iletisim = clean(p.ziyaretci_iletisim ?? p.iletisim).slice(0, 140);
  const mesaj = clean(p.mesaj).slice(0, 2000);
  const rawBaslik = clean(p.baslik);
  const baslik = (rawBaslik || `[${kategori}] ${ziyaretci_firma || ziyaretci_ad || 'Ziyaretçi'}`).slice(0, 140);

  return {
    kategori,
    baslik,
    ziyaretci_ad,
    ziyaretci_firma,
    ziyaretci_iletisim,
    mesaj,
    website: typeof p.website === 'string' ? p.website : '',
    elapsed_ms: Math.round(Number(p.elapsed_ms) || 0),
  };
}

/**
 * @param {{kanal?:'DEMO'|'ILETISIM'|'DESTEK'|'ONERI'|'HATA', kategori?:string, adSoyad?:string, firma?:string, iletisim?:string, mesaj:string, website?:string, elapsed_ms:number}} payload
 * @param {{apiClient?: typeof api}} [options]
 */
export async function submitLead(payload, options = {}) {
  const apiClient = options.apiClient || api;
  const errors = validateLead(payload);
  if (Object.keys(errors).length) {
    return { ok: false, mode: 'validation', status: 422, code: 'DOGRULAMA', error: Object.values(errors)[0], errors };
  }

  const body = normalizeLeadPayload(payload);
  if (clean(body.website).length > 0) {
    return { ok: false, mode: 'honeypot', status: 422, code: 'SPAM_REJECTED', error: 'İstek güvenlik doğrulamasından geçemedi.' };
  }
  if (!(body.elapsed_ms >= MIN_ELAPSED_MS)) {
    return {
      ok: false,
      mode: 'guard',
      status: 422,
      code: 'FORM_TOO_FAST',
      error: `elapsed_ms = ${body.elapsed_ms} < ${MIN_ELAPSED_MS} · insan doğrulaması için formu birkaç saniye sonra gönderin`,
    };
  }

  try {
    const res = await apiClient.post(API_VITRIN_PATH, body);
    const talep = res?.data?.talep || null;
    const ref = talep?.referans_kodu || res?.data?.referans_kodu || res?.data?.ref || undefined;
    return {
      ok: true,
      mode: 'live',
      status: res?.status ?? 201,
      ref,
      referans_kodu: ref,
      talep,
    };
  } catch (err) {
    const status = err?.response?.status || 0;
    const data = err?.response?.data;
    return {
      ok: false,
      mode: 'live',
      status,
      code: data?.code,
      error: data?.message || err?.message || 'Ağ hatası',
    };
  }
}
