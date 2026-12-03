import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged, subscribeDataChanged } from '@/utils/dataEvents';
import { addDays, todayISO } from './format.js';

export const TCO_PERIOD_OPTIONS = Object.freeze([['30G', '30G'], ['90G', '90G'], ['6A', '6A'], ['12A', '12A'], ['OZEL', 'ÖZEL']]);
const PERIOD_DAYS = Object.freeze({ '30G': 30, '90G': 90, '6A': 180, '12A': 365 });
let cachedBudget = null;
const bundleCache = new Map();
const aracMaliyetCache = new Map();
const aracMaliyetInFlight = new Map();

export const getCachedOrgBudget = () => cachedBudget;
export const clearCachedOrgBudget = () => {
  cachedBudget = null;
  bundleCache.clear();
  aracMaliyetCache.clear();
  aracMaliyetInFlight.clear();
};

const makeReportKey = (baslangic, bitis, arsivDahil) => `${baslangic || ''}|${bitis || ''}|${Boolean(arsivDahil)}`;

if (typeof window !== 'undefined') {
  window.addEventListener('truss:auth-invalidated', clearCachedOrgBudget);
  window.addEventListener('truss:session-cleared', clearCachedOrgBudget);
  subscribeDataChanged(
    [DATA_SCOPES.ALL, DATA_SCOPES.BUDGET, DATA_SCOPES.MOVEMENT, DATA_SCOPES.VEHICLE, DATA_SCOPES.WORK_ORDER],
    () => {
      bundleCache.clear();
      aracMaliyetCache.clear();
      aracMaliyetInFlight.clear();
    }
  );
}

export function isReportAbortError(err) {
  return Boolean(err && (err.name === 'CanceledError' || err.name === 'AbortError' || err.code === 'ERR_CANCELED'));
}

export function resolveTcoDateWindow(period = '12A', today = todayISO(), custom = {}) {
  const code = String(period || '12A').toUpperCase();
  if (code === 'OZEL') {
    return {
      donem: 'OZEL',
      baslangic: custom?.baslangic || addDays(today, -90),
      bitis: custom?.bitis || today,
    };
  }
  if (code === '12A' && /^\d{4}-\d{2}-\d{2}$/.test(String(today || ''))) {
    const [yy, mm] = today.slice(0, 7).split('-').map(Number);
    const start = new Date(Date.UTC(yy, mm - 12, 1));
    const baslangic = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}-01`;
    return { donem: '12A', baslangic, bitis: today };
  }
  const days = PERIOD_DAYS[code] || 365;
  return { donem: code, baslangic: addDays(today, -days), bitis: today };
}

export function monthsBetween(startIso, endIso, fallbackMonths = []) {
  const fallback = fallbackMonths.length ? fallbackMonths : [todayISO().slice(0, 7)];
  if (!startIso || !endIso || !/^\d{4}-\d{2}/.test(startIso) || !/^\d{4}-\d{2}/.test(endIso) || startIso > endIso) {
    return fallback;
  }
  const [sy, sm] = startIso.slice(0, 7).split('-').map(Number);
  const [ey, em] = endIso.slice(0, 7).split('-').map(Number);
  const out = [];
  let y = sy;
  let m = sm;
  while ((y < ey || (y === ey && m <= em)) && out.length < 36) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out.length ? out : fallback;
}

function normalizeHttpError(err, fallbackCode = 'REPORT_ERROR') {
  const status = err?.response?.status || err?.status || 500;
  const data = err?.response?.data || {};
  return {
    ok: false,
    status,
    code: data.code || err?.code || fallbackCode,
    message: data.message || err?.message || 'Rapor isteği tamamlanamadı.',
  };
}

export async function fetchOrgBudget(signal, arsivDahil = false) {
  const { data } = await api.get('/raporlar/butce', {
    params: { arsiv_dahil: arsivDahil ? 'true' : 'false' },
    signal,
    silent403: true,
  });
  cachedBudget = data;
  return data;
}

export async function fetchAracMaliyetCached({ baslangic, bitis, arsivDahil = false } = {}, signal) {
  const key = makeReportKey(baslangic, bitis, arsivDahil);
  if (aracMaliyetCache.has(key)) return aracMaliyetCache.get(key);
  if (!signal && aracMaliyetInFlight.has(key)) return aracMaliyetInFlight.get(key);
  const q = {
    ...(baslangic ? { baslangic } : {}),
    ...(bitis ? { bitis } : {}),
    arsiv_dahil: arsivDahil ? 'true' : 'false',
  };
  const p = api.get('/raporlar/arac-maliyet', { params: q, signal, silent403: true }).then(({ data }) => {
    const list = Array.isArray(data) ? data : [];
    aracMaliyetCache.set(key, list);
    return list;
  }).finally(() => {
    if (!signal) aracMaliyetInFlight.delete(key);
  });
  if (!signal) aracMaliyetInFlight.set(key, p);
  return p;
}

export async function fetchTcoReportBundle({ baslangic, bitis, arsivDahil = false } = {}, signal) {
  if (baslangic && bitis && baslangic > bitis) {
    const rangeErr = new Error('Başlangıç tarihi bitiş tarihinden büyük olamaz.');
    rangeErr.status = 422;
    rangeErr.code = 'INVALID_DATE_RANGE';
    throw rangeErr;
  }
  const key = makeReportKey(baslangic, bitis, arsivDahil);
  if (bundleCache.has(key)) return bundleCache.get(key);
  const q = {
    ...(baslangic ? { baslangic } : {}),
    ...(bitis ? { bitis } : {}),
    arsiv_dahil: arsivDahil ? 'true' : 'false',
  };
  const cfg = { params: q, signal, silent403: true };
  const [tcoRes, ozetRes, trendRes, aracRes, butceRes] = await Promise.all([
    api.get('/raporlar/tco-analizi', cfg),
    api.get('/raporlar/genel-ozet', cfg),
    api.get('/raporlar/aylik-trend', cfg),
    fetchAracMaliyetCached({ baslangic, bitis, arsivDahil }, signal),
    api.get('/raporlar/butce', { params: { arsiv_dahil: q.arsiv_dahil }, signal, silent403: true }),
  ]);
  cachedBudget = butceRes.data;
  const out = {
    tcoAnalizi: tcoRes.data || null,
    genelOzet: ozetRes.data || null,
    aylikTrend: Array.isArray(trendRes.data) ? trendRes.data : [],
    aracMaliyet: Array.isArray(aracRes) ? aracRes : [],
    butce: butceRes.data || null,
  };
  bundleCache.set(key, out);
  return out;
}

export async function updateOrgBudget(payload) {
  try {
    const { data } = await api.put('/raporlar/butce', payload, { silent403: true });
    cachedBudget = data;
    emitDataChanged(DATA_SCOPES.BUDGET, { butce: data, source: 'settings-budget' });
    return {
      ok: true,
      status: 200,
      code: 'BUTCE_GUNCELLENDI',
      message: data?.message || 'Kurumsal bütçe hedefleri güncellendi.',
      data,
    };
  } catch (err) {
    return normalizeHttpError(err, 'INVALID_BUDGET_AMOUNT');
  }
}

function extractFilename(disposition, fallback) {
  if (!disposition) return fallback;
  const utf8 = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utf8?.[1]) {
    try { return decodeURIComponent(utf8[1]); } catch { /* ignore */ }
  }
  const plain = disposition.match(/filename="?([^";]+)"?/i);
  return plain?.[1] ? plain[1].trim() : fallback;
}

export async function downloadReportCsv(kind, params = {}) {
  const clean = {};
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') {
      clean[k] = typeof v === 'boolean' ? (v ? 'true' : 'false') : v;
    }
  }
  try {
    const res = await api.get(`/raporlar/export/${kind}`, {
      params: clean,
      responseType: 'blob',
      silent403: true,
    });
    const filename = extractFilename(res.headers?.['content-disposition'], `truss-${kind}.csv`);
    const count = Number(res.headers?.['x-export-count'] ?? 0);
    const headBytes = new Uint8Array(await res.data.slice(0, 3).arrayBuffer());
    const hasBom = headBytes.length >= 3 && headBytes[0] === 0xef && headBytes[1] === 0xbb && headBytes[2] === 0xbf;
    const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8' });
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      window.__trussLastCsvExport = {
        kind, filename, count, hasBom, contentType: res.headers?.['content-type'] || 'text/csv', ts: Date.now(),
      };
    }
    return { ok: true, status: 200, code: 'CSV_INDIRILDI', filename, count, message: `${filename} indirildi (${count} satır · UTF-8 BOM)` };
  } catch (err) {
    let parsedData = null;
    if (err?.response?.data && typeof err.response.data.text === 'function') {
      try { parsedData = JSON.parse(await err.response.data.text()); } catch { parsedData = null; }
    }
    const status = err?.response?.status || 500;
    const out = new Error(parsedData?.message || err?.message || 'CSV dışa aktarma başarısız.');
    out.status = status;
    out.code = parsedData?.code || 'EXPORT_ERROR';
    throw out;
  }
}
