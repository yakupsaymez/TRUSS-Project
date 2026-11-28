const MAX_METER = 99999999999.9;

/**
 * Türkçe başlık normalizasyonu: NFC + tr-TR küçük harf + formül/tırnak temizliği.
 */
export function normalizeTrHeader(str) {
  return String(str ?? '')
    .replace(/^\uFEFF/, '')
    .normalize('NFC')
    .trim()
    .replace(/^'+/, '')
    .toLocaleLowerCase('tr-TR')
    .replace(/\u0307/g, '');
}

export function normalizeTrPlate(str) {
  return String(str ?? '')
    .normalize('NFC')
    .trim()
    .replace(/^'+/, '')
    .toLocaleUpperCase('tr-TR')
    .replace(/[İIıi]/g, 'I')
    .replace(/[\s\-_./]+/g, '');
}

const TR_COLLATOR = new Intl.Collator('tr-TR', { sensitivity: 'base', numeric: true });

/**
 * Türkçe harf ve sayısal sıra duyarlı karşılaştırıcı (Ç, Ğ, İ, Ö, Ş, Ü doğru sırada).
 */
export function compareTr(a, b) {
  return TR_COLLATOR.compare(String(a ?? ''), String(b ?? ''));
}

/**
 * Genel Türkçe/uluslararası ondalık ayrıştırıcı ("312,4", "312.4", "16.494,72", "18.500").
 * Geçersiz girdide null döner (NaN üretmez).
 */
export function parseTrDecimal(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim().replace(/\s+/g, '');
  if (!s || !/^-?\d+(?:[.,]\d+)*$/.test(s)) return null;

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  let normalized = s;

  if (hasComma && hasDot) {
    normalized = s.lastIndexOf(',') > s.lastIndexOf('.')
      ? s.replace(/\./g, '').replace(',', '.')
      : s.replace(/,/g, '');
  } else if (hasComma) {
    normalized = /^-?\d{1,3}(?:,\d{3})+$/.test(s) ? s.replace(/,/g, '') : (s.indexOf(',') === s.lastIndexOf(',') ? s.replace(',', '.') : null);
  } else if (hasDot) {
    if (/^-?\d{1,3}(?:\.\d{3})+$/.test(s)) {
      normalized = s.replace(/\./g, '');
    } else if (s.indexOf('.') !== s.lastIndexOf('.')) {
      normalized = null;
    }
  }

  if (normalized === null) return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

/**
 * Birim-duyarlı sayaç ayrıştırıcı:
 * - SMH: "6420,4", "6420.4" ve "6.420,4" -> 6420.4 (en fazla 1 ondalık); "6.420" -> 6420.
 * - KM: Ondalıklı girişi ("6420.4", "6420,4") kesin reddeder; Türkçe binlik noktayı ("184.250") kabul eder.
 * - Geçersiz girdide null döner (asla NaN üretmez).
 */
export function parseMeterValue(raw, sayacTipi = 'KM') {
  if (raw === null || raw === undefined) return null;
  const isSmh = sayacTipi === 'SMH' || sayacTipi === 'SAAT';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > MAX_METER) return null;
    if (isSmh) {
      const scaled = Math.round(raw * 10);
      return Math.abs(raw * 10 - scaled) <= 1e-6 ? scaled / 10 : null;
    }
    return Number.isInteger(raw) ? raw : null;
  }

  const s = String(raw).trim().replace(/\s+/g, '');
  if (!s || !/^\d+(?:[.,]\d+)*$/.test(s)) return null;

  if (isSmh) {
    let normalized = null;
    if (/^\d+$/.test(s)) {
      normalized = s;
    } else if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) {
      normalized = s.replace(/\./g, '');
    } else if (/^\d{1,3}(?:\.\d{3})+,\d$/.test(s)) {
      normalized = s.replace(/\./g, '').replace(',', '.');
    } else if (/^\d+[.,]\d$/.test(s)) {
      normalized = s.replace(',', '.');
    }
    if (normalized === null) return null;
    const num = Number(normalized);
    if (!Number.isFinite(num) || num < 0 || num > MAX_METER) return null;
    return Math.round(num * 10) / 10;
  }

  // KM modu: yalnız tam sayı veya Türkçe binlik noktalı tam sayı ("184.250")
  if (!/^\d+$/.test(s) && !/^\d{1,3}(?:\.\d{3})+$/.test(s)) return null;
  const kmNum = Number(s.replace(/\./g, ''));
  return Number.isSafeInteger(kmNum) && kmNum >= 0 && kmNum <= MAX_METER ? kmNum : null;
}
