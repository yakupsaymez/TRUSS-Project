import { parseTrDecimal } from '../lib/parseMeter.js';

/**
 * Biçim + takvim yardımcıları.
 * Tüm vade ve zaman damgası hesapları açıkça Europe/Istanbul (UTC+3) saat dilimine göre yapılır;
 * 00:00-02:59 TRT aralığındaki UTC TIMESTAMPTZ değerleri asla bir önceki güne kaymaz.
 */
const DAY = 86400000;
const TR_OFFSET = 3 * 3600000;

const trDatePartsFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function extractTrParts(raw) {
  const d = raw instanceof Date ? raw : new Date(typeof raw === 'number' ? raw : String(raw));
  if (Number.isNaN(d.getTime())) return null;
  const map = {};
  for (const p of trDatePartsFmt.formatToParts(d)) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return map.year ? map : null;
}

const trYmdFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function todayIstanbulYmd(now = new Date()) {
  const d = now instanceof Date ? now : new Date(typeof now === 'number' ? now : String(now));
  if (Number.isNaN(d.getTime())) return trYmdFmt.format(new Date());
  return trYmdFmt.format(d);
}

export const todayISO = todayIstanbulYmd;
export const todayIso = todayIstanbulYmd;

export function isoDateTR(raw) {
  if (raw == null || raw === '') return '';
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const p = extractTrParts(raw);
  return p ? `${p.year}-${p.month}-${p.day}` : s.slice(0, 10);
}

const fmtUtcYmd = (ms) => {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const parseDay = (iso) => Date.parse(`${isoDateTR(iso)}T00:00:00Z`);
export const dayDiff = (from, to) => Math.round((parseDay(to) - parseDay(from)) / DAY);
export const addDays = (iso, n) => fmtUtcYmd(parseDay(iso) + n * DAY);

export function clockTR(now = Date.now()) {
  const p = extractTrParts(now);
  if (p) return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}` };
  const shifted = new Date((typeof now === 'number' ? now : Date.now()) + TR_OFFSET);
  const pad = (v) => String(v).padStart(2, '0');
  return {
    date: fmtUtcYmd(shifted.getTime()),
    time: `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}`,
  };
}

export const MONTHS = ['OCA', 'ŞUB', 'MAR', 'NİS', 'MAY', 'HAZ', 'TEM', 'AĞU', 'EYL', 'EKİ', 'KAS', 'ARA'];
export const monthLabel = (ym) => MONTHS[Number(ym.slice(5, 7)) - 1];
export const monthLong = (ym) => `${monthLabel(ym)} ${ym.slice(0, 4)}`;

export const fmtDate = (iso) => {
  if (!iso) return '—';
  const d = isoDateTR(iso);
  return d.length >= 10 ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '—';
};
export const fmtShort = (iso) => {
  if (!iso) return '—';
  const d = isoDateTR(iso);
  return d.length >= 10 ? `${d.slice(8, 10)}.${d.slice(5, 7)}` : '—';
};

export const nf = (v, d = null) => {
  if (v == null || Number.isNaN(v) || !Number.isFinite(v)) return '—';
  const frac = d !== null ? d : (Number.isInteger(v) ? 0 : 1);
  return v.toLocaleString('tr-TR', { minimumFractionDigits: frac, maximumFractionDigits: frac });
};

export const signed = (v, d = 1) => {
  if (v == null || !Number.isFinite(v)) return '—';
  const s = v > 0 ? '+' : v < 0 ? '−' : '±';
  return s + Math.abs(v).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
};

export const pctDelta = (cur, prev) => (prev ? ((cur - prev) / prev) * 100 : null);

export function money(v, { compact = false, digits = 0 } = {}) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (compact) {
    if (Math.abs(v) >= 1e6) return `${nf(v / 1e6, 2)} Mn ₺`;
    if (Math.abs(v) >= 1e4) return `${nf(v / 1e3, 0)} bin ₺`;
  }
  return `${nf(v, digits)} ₺`;
}

export function relTime(iso, now = Date.now()) {
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s} sn önce`;
  if (s < 3600) return `${Math.round(s / 60)} dk önce`;
  if (s < 86400) return `${Math.round(s / 3600)} sa önce`;
  return `${Math.round(s / 86400)} g önce`;
}

export function parseNum(raw) {
  const n = parseTrDecimal(raw);
  return n === null ? NaN : n;
}

/** ISO zaman damgasını Europe/Istanbul duvar saatine çevirir (GG.AA.YYYY SS:DD). */
export function fmtStamp(iso) {
  if (iso == null || iso === '') return '—';
  const p = extractTrParts(iso);
  if (!p) return '—';
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}

export const FIN_MASK = '₺ ••••·••';
export const FIN_LOCK = '// FİNANS KİLİTLİ';
export const moneyCell = (v, finance, digits = 2) => (finance ? nf(v, digits) : `${FIN_MASK} ${FIN_LOCK}`);
