import api from '@/services/api';
import { localizeApiMessage, normalizeApiError } from '../../data/workOrderMutations.js';

const out = (status, code, message, data = null, extra = {}) => ({ ok: status < 300, status, code, message, data, ...extra });
const cleanParams = (p = {}) => Object.fromEntries(Object.entries(p || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));

function extractFilename(disposition, fallback) {
  if (!disposition) return fallback;
  const utf8 = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utf8?.[1]) { try { return decodeURIComponent(utf8[1]); } catch { /* fallback */ } }
  const plain = disposition.match(/filename="?([^";]+)"?/i);
  return plain?.[1] ? plain[1].trim() : fallback;
}

function triggerBrowserDownload(blob, filename) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function normalizeBlobFailure(err, fallbackCode, fallbackMsg) {
  let parsed = null;
  if (err?.response?.data && typeof err.response.data.text === 'function') {
    try { parsed = JSON.parse(await err.response.data.text()); } catch { parsed = null; }
  } else if (err?.response?.data && typeof err.response.data === 'object') {
    parsed = err.response.data;
  }
  const status = err?.response?.status || err?.status || 500;
  return out(status, parsed?.code || err?.code || fallbackCode, localizeApiMessage(parsed?.message || err?.message || fallbackMsg));
}

export async function fetchPredictiveHorizon(params = {}, signal) {
  try {
    const { data } = await api.get('/raporlar/kestirimci-takvim', { params: cleanParams(params), silent403: true, ...(signal ? { signal } : {}) });
    return out(200, 'KESTIRIMCI_TAKVIM_YUKLENDI', 'Kestirimci bakım takvimi yüklendi.', data);
  } catch (err) {
    return normalizeApiError(err, 'PREDICTIVE_HORIZON_LOAD_FAILED');
  }
}

export async function downloadPredictiveHorizonCsv(params = {}) {
  try {
    const res = await api.get('/raporlar/export/kestirimci-takvim.csv', { params: cleanParams(params), responseType: 'blob', silent403: true });
    const filename = extractFilename(res.headers?.['content-disposition'], 'kestirimci-bakim-takvimi.csv');
    const count = Number(res.headers?.['x-export-count'] ?? 0);
    const hb = new Uint8Array(await res.data.slice(0, 3).arrayBuffer());
    const hasBom = hb.length >= 3 && hb[0] === 0xef && hb[1] === 0xbb && hb[2] === 0xbf;
    const blob = hasBom ? new Blob([res.data], { type: 'text/csv;charset=utf-8' }) : new Blob(['\uFEFF', res.data], { type: 'text/csv;charset=utf-8' });
    triggerBrowserDownload(blob, filename);
    if (typeof window !== 'undefined') window.__trussLastCsvExport = { kind: 'kestirimci-takvim', filename, count, hasBom: true, ts: Date.now() };
    return out(200, 'KESTIRIMCI_CSV_INDIRILDI', `${filename} indirildi (${count} satır).`, null, { filename, count, hasBom });
  } catch (err) {
    return normalizeBlobFailure(err, 'PREDICTIVE_CSV_EXPORT_FAILED', 'Kestirimci takvim CSV dosyası indirilemedi.');
  }
}

export async function fetchSiteIsgManifesto(params = {}, signal) {
  try {
    const { data } = await api.get('/raporlar/santiye-isg-manifesto', { params: { ...cleanParams(params), format: 'json' }, silent403: true, ...(signal ? { signal } : {}) });
    return out(200, 'SANTIYE_ISG_MANIFESTO_YUKLENDI', 'Şantiye İSG manifestosu yüklendi.', data);
  } catch (err) {
    return normalizeApiError(err, 'SITE_ISG_MANIFESTO_LOAD_FAILED');
  }
}

export async function downloadSiteIsgManifestoHtml(params = {}) {
  try {
    const res = await api.get('/raporlar/santiye-isg-manifesto', { params: { ...cleanParams(params), format: 'html' }, responseType: 'blob', silent403: true });
    const filename = extractFilename(res.headers?.['content-disposition'], 'santiye-isg-manifesto.html');
    const verificationHash = res.headers?.['x-isg-verification-hash'] || null;
    triggerBrowserDownload(new Blob([res.data], { type: 'text/html;charset=utf-8' }), filename);
    if (typeof window !== 'undefined') window.__trussLastIsgHtmlExport = { kind: 'santiye-isg-manifesto', filename, hash: verificationHash, ts: Date.now() };
    return out(200, 'SANTIYE_ISG_HTML_INDIRILDI', `${filename} indirildi.`, null, { filename, verificationHash });
  } catch (err) {
    return normalizeBlobFailure(err, 'SITE_ISG_HTML_EXPORT_FAILED', 'Toplu A4 İSG manifestosu indirilemedi.');
  }
}
