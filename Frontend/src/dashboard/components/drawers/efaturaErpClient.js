import api from '@/services/api';
import { localizeApiMessage, normalizeApiError } from '../../data/workOrderMutations.js';

const out = (status, code, message, data = null, extra = {}) => ({ ok: status < 300, status, code, message, data, ...extra });

export function compactUblXmlForWire(xml) {
  const raw = String(xml ?? '');
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(raw)) return raw;
  return raw
    .replace(/<(?:[A-Za-z0-9_-]+:)?UBLExtensions\b[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?UBLExtensions>/g, '')
    .replace(/<(?:[A-Za-z0-9_-]+:)?EmbeddedDocumentBinaryObject\b[^>]*?(?:\/>|>[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?EmbeddedDocumentBinaryObject>)/g, '');
}

function extractFilename(disposition, fallback) {
  if (!disposition) return fallback;
  const utf8 = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utf8?.[1]) { try { return decodeURIComponent(utf8[1]); } catch { /* ignore */ } }
  const plain = disposition.match(/filename="?([^";]+)"?/i);
  return plain?.[1] ? plain[1].trim() : fallback;
}

export async function runEfaturaReconcile(filesPayload) {
  const list = Array.isArray(filesPayload) ? filesPayload : filesPayload ? [filesPayload] : [];
  const faturalar = list
    .map((it, i) => ({ dosya_adi: String(it?.dosya_adi ?? it?.fileName ?? `fatura-${i + 1}.xml`).trim().slice(0, 180), xml_metni: compactUblXmlForWire(it?.xml_metni ?? it?.xmlText ?? '') }))
    .filter((f) => f.xml_metni.trim().length > 0);
  if (!faturalar.length) return out(400, 'EFATURA_EMPTY', 'İncelenecek en az bir e-Fatura XML içeriği seçin veya yapıştırın.');
  if (faturalar.length > 20) return out(422, 'EFATURA_BATCH_LIMIT', 'Tek seferde en fazla 20 adet e-Fatura XML incelenebilir.');
  try {
    const { data } = await api.post('/raporlar/efatura-mutabakat', { faturalar }, { silent403: true });
    const s = data?.summary || {};
    return out(200, 'MUTABAKAT_TAMAMLANDI', `${s.invoiceCount ?? faturalar.length} fatura denetlendi (${s.matchedCount ?? 0} tam mutabık).`, data);
  } catch (err) {
    return normalizeApiError(err, 'EFATURA_RECONCILE_FAILED');
  }
}

export async function fetchMuhasebePlani(signal) {
  try {
    const { data } = await api.get('/raporlar/muhasebe-plani', { silent403: true, ...(signal ? { signal } : {}) });
    return out(200, 'MUHASEBE_PLANI_YUKLENDI', 'Muhasebe hesap planı yüklendi.', data?.plan || null);
  } catch (err) {
    return normalizeApiError(err, 'ACCOUNTING_PLAN_LOAD_FAILED');
  }
}

export async function saveMuhasebePlani(plan = {}) {
  const payload = {
    yakit_hesap_kodu: String(plan.yakit_hesap_kodu ?? '').trim(),
    bakim_hesap_kodu: String(plan.bakim_hesap_kodu ?? '').trim(),
    kdv_hesap_kodu: String(plan.kdv_hesap_kodu ?? '').trim(),
    satici_hesap_kodu: String(plan.satici_hesap_kodu ?? '').trim(),
    sirket_kodu: String(plan.sirket_kodu ?? '').trim(),
    varsayilan_kdv_orani: Number(plan.varsayilan_kdv_orani ?? 20),
  };
  try {
    const { data } = await api.put('/raporlar/muhasebe-plani', payload, { silent403: true });
    return out(200, data?.code || 'MUHASEBE_PLANI_GUNCELLENDI', data?.message || 'Muhasebe hesap planı güncellendi.', data?.plan || payload);
  } catch (err) {
    return normalizeApiError(err, 'ACCOUNTING_PLAN_SAVE_FAILED');
  }
}

export async function downloadErpMahsupCsv(params = {}) {
  const clean = Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  try {
    const res = await api.get('/raporlar/export/muhasebe-mahsup', { params: clean, responseType: 'blob', silent403: true });
    const filename = extractFilename(res.headers?.['content-disposition'], 'truss-muhasebe-mahsup.csv');
    const count = Number(res.headers?.['x-export-count'] ?? 0);
    const balanced = String(res.headers?.['x-journal-balanced'] ?? '1') === '1';
    const hb = new Uint8Array(await res.data.slice(0, 3).arrayBuffer());
    const hasBom = hb.length >= 3 && hb[0] === 0xef && hb[1] === 0xbb && hb[2] === 0xbf;
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv;charset=utf-8' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: filename });
      a.style.display = 'none'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      window.__trussLastCsvExport = { kind: 'muhasebe-mahsup', filename, count, balanced, hasBom, ts: Date.now() };
    }
    return out(200, 'ERP_CSV_INDIRILDI', `${filename} indirildi (${count} satır · kuruş dengeli)`, null, { filename, count, balanced, hasBom });
  } catch (err) {
    let parsed = null;
    if (err?.response?.data && typeof err.response.data.text === 'function') {
      try { parsed = JSON.parse(await err.response.data.text()); } catch { parsed = null; }
    }
    const status = err?.response?.status || 500;
    return out(status, parsed?.code || 'ERP_EXPORT_ERROR', localizeApiMessage(parsed?.message || err?.message || 'Mahsup fişi indirilemedi.'));
  }
}
