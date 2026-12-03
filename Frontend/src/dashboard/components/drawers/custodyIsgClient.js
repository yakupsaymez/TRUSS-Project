import api from '@/services/api';
import { todayIso } from '../../data/format.js';

const FORMULA_LEAD_RE = /^(?:[\t\r\n]|\s*[=+\-@])/;
const QUOTE_NEEDED_RE = /[",\r\n]/;

function extractFilename(disposition, fallback) {
  if (!disposition) return fallback;
  const utf8 = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utf8?.[1]) {
    try { return decodeURIComponent(utf8[1]); } catch { /* fallback */ }
  }
  const plain = disposition.match(/filename="?([^";]+)"?/i);
  return plain?.[1] ? plain[1].trim() : fallback;
}

async function normalizeBlobError(err, fallbackCode, fallbackMsg) {
  let parsed = null;
  if (err?.response?.data && typeof err.response.data.text === 'function') {
    try { parsed = JSON.parse(await err.response.data.text()); } catch { parsed = null; }
  } else if (err?.response?.data && typeof err.response.data === 'object') {
    parsed = err.response.data;
  }
  const out = new Error(parsed?.message || err?.message || fallbackMsg);
  out.status = err?.response?.status || err?.status || 500;
  out.code = parsed?.code || err?.code || fallbackCode;
  return out;
}

function triggerBrowserDownload(blob, filename) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function fetchVehicleIsgDossier(aracId, signal) {
  const { data } = await api.get(`/araclar/${aracId}/isg-dosyasi`, {
    params: { format: 'json' },
    signal,
    silent403: true,
  });
  return data;
}

export async function downloadVehicleIsgHtml(aracId, plaka = 'arac') {
  try {
    const res = await api.get(`/araclar/${aracId}/isg-dosyasi`, {
      params: { format: 'html' },
      responseType: 'blob',
      silent403: true,
    });
    const filename = extractFilename(res.headers?.['content-disposition'], `isg-uygunluk-${plaka}.html`);
    const blob = new Blob([res.data], { type: 'text/html;charset=utf-8' });
    triggerBrowserDownload(blob, filename);
    if (typeof window !== 'undefined') {
      window.__trussLastIsgHtmlExport = { filename, hash: res.headers?.['x-isg-verification-hash'] || null, ts: Date.now() };
    }
    return { ok: true, status: 200, code: 'ISG_HTML_INDIRILDI', filename, message: `${filename} indirildi.` };
  } catch (err) {
    throw await normalizeBlobError(err, 'ISG_EXPORT_ERROR', 'Resmi İSG belgesi indirilemedi.');
  }
}

export async function downloadFleetIsgCsv(params = {}) {
  try {
    const res = await api.get('/raporlar/isg-uygunluk.csv', {
      params,
      responseType: 'blob',
      silent403: true,
    });
    const filename = extractFilename(res.headers?.['content-disposition'], 'filo-isg-uygunluk.csv');
    const count = Number(res.headers?.['x-export-count'] ?? 0);
    const headBytes = new Uint8Array(await res.data.slice(0, 3).arrayBuffer());
    const hasBom = headBytes.length >= 3 && headBytes[0] === 0xef && headBytes[1] === 0xbb && headBytes[2] === 0xbf;
    const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8' });
    triggerBrowserDownload(blob, filename);
    if (typeof window !== 'undefined') {
      window.__trussLastCsvExport = { kind: 'isg-uygunluk', filename, count, hasBom, ts: Date.now() };
    }
    return { ok: true, status: 200, code: 'ISG_CSV_INDIRILDI', filename, count, message: `${filename} indirildi (${count} varlık · UTF-8 BOM)` };
  } catch (err) {
    throw await normalizeBlobError(err, 'ISG_CSV_ERROR', 'Filo İSG matrisi indirilemedi.');
  }
}

export async function queryCustodyLookup(payload) {
  try {
    const { data } = await api.post('/raporlar/zimmet-sorgu', payload, { silent403: true });
    return { ok: true, status: 200, data };
  } catch (err) {
    return {
      ok: false,
      status: err?.response?.status || 500,
      code: err?.response?.data?.code || 'CUSTODY_QUERY_ERROR',
      message: err?.response?.data?.message || err?.message || 'Zimmet sorgusu tamamlanamadı.',
    };
  }
}

function escapeCsvCell(val) {
  let s = val == null ? '' : String(val);
  if (FORMULA_LEAD_RE.test(s)) s = `'${s}`;
  return QUOTE_NEEDED_RE.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCustodyResultsCsv(results = [], includeAmount = false) {
  const headers = ['Satir', 'Plaka', 'Ihlal Zamani (TRT)', 'Durum', 'Zimmetli Sofor', 'Zimmet Baslangic', 'Zimmet Bitis', 'Tutanak / Referans No'];
  if (includeAmount) headers.push('Tutar');
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of results) {
    const fallbackNote = r.matchStatus === 'UNASSIGNED_AT_TIMESTAMP'
      ? [r.nearestPriorCustody && `Önceki: ${r.nearestPriorCustody.driverName}`, r.nearestNextCustody && `Sonraki: ${r.nearestNextCustody.driverName}`].filter(Boolean).join(' | ') || 'Zimmet Boşluğu'
      : '—';
    const cells = [
      r.rowNo ?? '', r.plaka || r.plakaInput || '', r.violationDisplayTr || r.violationTimestamp || '',
      r.matchStatus || '', r.driverName || fallbackNote, r.assignedFrom || '', r.assignedTo || '', r.referansNo || '',
    ];
    if (includeAmount) cells.push(r.tutar != null ? String(r.tutar) : '');
    lines.push(cells.map(escapeCsvCell).join(','));
  }
  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  const filename = `zimmet-sorgu-${todayIso()}.csv`;
  triggerBrowserDownload(new Blob([csvContent], { type: 'text/csv;charset=utf-8' }), filename);
  return { ok: true, status: 200, code: 'ZIMMET_CSV_INDIRILDI', message: `${filename} indirildi (${results.length} satır · OWASP korumalı)` };
}
