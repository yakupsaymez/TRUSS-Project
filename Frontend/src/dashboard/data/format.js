import { parseTrDecimal } from '../lib/parseMeter.js';

/**
 * Biçim + takvim yardımcıları.
 * Tüm vade hesapları TAKVİM GÜNÜ olarak, UTC+3 (Europe/Istanbul) "bugün"üne göre yapılır:
 * saat dilimi kayması bir belgeyi bir gün erken/geç düşürmez.
 */
const DAY = 86400000;
const TR_OFFSET = 3 * 3600000;

export const todayISO = (now = Date.now()) => new Date(now + TR_OFFSET).toISOString().slice(0, 10);
export const parseDay = (iso) => Date.parse(`${iso}T00:00:00Z`);
export const dayDiff = (from, to) => Math.round((parseDay(to) - parseDay(from)) / DAY);
export const addDays = (iso, n) => new Date(parseDay(iso) + n * DAY).toISOString().slice(0, 10);

export function clockTR(now = Date.now()) {
  const s = new Date(now + TR_OFFSET).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 19) };
}

export const MONTHS = ['OCA', 'ŞUB', 'MAR', 'NİS', 'MAY', 'HAZ', 'TEM', 'AĞU', 'EYL', 'EKİ', 'KAS', 'ARA'];
export const monthLabel = (ym) => MONTHS[Number(ym.slice(5, 7)) - 1];
export const monthLong = (ym) => `${monthLabel(ym)} ${ym.slice(0, 4)}`;

export const fmtDate = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '—');
export const fmtShort = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : '—');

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

/** "214.882" / "6420,4" / "6420.4" gibi Türkçe ve noktalı girişleri sayıya çevirir. */
export function parseNum(raw) {
  const n = parseTrDecimal(raw);
  return n === null ? NaN : n;
}

/** ISO zaman damgasını UTC+3 duvar saatine çevirir (GG.AA.YYYY SS:DD). */
export function fmtStamp(iso) {
  const t = typeof iso === 'number' ? iso : Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const s = new Date(t + TR_OFFSET).toISOString();
  return `${fmtDate(s.slice(0, 10))} ${s.slice(11, 16)}`;
}

/** hasFinanceAccess=false → deterministik mühür; ham TL rakamı hiçbir çıktıya (DOM, CSV) yazılmaz. */
export const FIN_MASK = '₺ ••••·••';
export const FIN_LOCK = '// FİNANS KİLİTLİ';
export const moneyCell = (v, finance, digits = 2) => (finance ? nf(v, digits) : `${FIN_MASK} ${FIN_LOCK}`);
