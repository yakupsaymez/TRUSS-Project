const { tarihStr, ileriTarihMi } = require('./dateUtils');

const MAX_ROWS = 1000;
const MAX_LITRE = 99999999.99;
const MAX_TUTAR = 9999999999.99;
const MAX_METER = 99999999999.9;
const TR_ASCII_MAP = { ı: 'i', ç: 'c', ğ: 'g', ö: 'o', ş: 's', ü: 'u' };
const FORMULA_PREFIX_RE = /^(?:[\t\r]|[\s]*[=+\-@])/;

const createCsvError = (status, code, message, extra = {}) =>
  Object.assign(new Error(message), { status, code, ...extra });

const normalizeTrHeaderRaw = (rawHeader) =>
  String(rawHeader ?? '')
    .replace(/^\uFEFF/, '')
    .normalize('NFC')
    .trim()
    .replace(/^'+/, '')
    .toLocaleLowerCase('tr-TR')
    .replace(/\u0307/g, '');

const normalizeHeaderKey = (rawHeader) =>
  normalizeTrHeaderRaw(rawHeader)
    .replace(/[ıçğöşü]/g, (c) => TR_ASCII_MAP[c] || c)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const normalizePlate = (raw) =>
  String(raw ?? '')
    .normalize('NFC')
    .trim()
    .replace(/^'+/, '')
    .toLocaleUpperCase('tr-TR')
    .replace(/[İIıi]/g, 'I')
    .replace(/[\s\-_./]+/g, '');

const isFormulaCell = (raw) => FORMULA_PREFIX_RE.test(String(raw ?? ''));

const sanitizeCsvTextField = (raw, maxLen = 200) => {
  const original = String(raw ?? '');
  const trimmed = original.trim();
  if (!trimmed) return { value: null, formulaNeutralized: false };
  const dangerous = isFormulaCell(original) || isFormulaCell(trimmed);
  const safe = dangerous ? `'${trimmed}` : trimmed;
  return {
    value: maxLen ? safe.slice(0, maxLen) : safe,
    formulaNeutralized: dangerous,
  };
};

const detectDelimiter = (firstLine) => {
  const counts = { ';': 0, '\t': 0, ',': 0 };
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') i += 1;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && Object.prototype.hasOwnProperty.call(counts, ch)) {
      counts[ch] += 1;
    }
  }
  if (Math.max(counts[';'], counts['\t'], counts[',']) === 0) {
    throw createCsvError(400, 'CSV_INVALID_FORMAT', 'CSV ayırıcısı (; , veya TAB) tespit edilemedi.');
  }
  if (counts[';'] >= counts['\t'] && counts[';'] >= counts[',']) return ';';
  return counts['\t'] >= counts[','] ? '\t' : ',';
};

const parseRfc4180Records = (text, delimiter) => {
  const records = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  let lineNo = 1;
  let rowStartLine = 1;
  const pushRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) records.push({ satir_no: rowStartLine, cells: row });
    row = [];
    cell = '';
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 1; } else inQuotes = false;
      } else {
        if (ch === '\n') lineNo += 1;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.length === 0) inQuotes = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n') { pushRow(); lineNo += 1; rowStartLine = lineNo; }
    else cell += ch;
  }
  pushRow();
  return records;
};

const extractCsvRecords = (csvText) => {
  const cleanText = String(csvText ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstMeaningful = cleanText.split('\n').find((l) => l.trim() !== '');
  if (!firstMeaningful) throw createCsvError(400, 'CSV_EMPTY', 'CSV içeriği boş.');
  const delimiter = detectDelimiter(firstMeaningful);
  const records = parseRfc4180Records(cleanText, delimiter);
  if (records.length === 0) throw createCsvError(400, 'CSV_EMPTY', 'CSV içeriği boş.');
  if (records[0].cells.length < 2) {
    throw createCsvError(400, 'CSV_INVALID_FORMAT', 'CSV geçerli çok sütunlu formatta değil.');
  }
  const dataRecords = records.slice(1);
  if (dataRecords.length > MAX_ROWS) {
    throw createCsvError(413, 'CSV_ROW_LIMIT_EXCEEDED', `Tek seferde en fazla ${MAX_ROWS} satır yüklenebilir.`);
  }
  return { headerCells: records[0].cells, dataRecords };
};

const parseCsvDate = (raw) => {
  const s = String(raw ?? '').trim();
  if (!s || isFormulaCell(s)) return { error: 'GECERSIZ_TARIH', value: null };
  const tr = s.match(/^(\d{2})[./](\d{2})[./](\d{4})(?:[\sT].*)?$/);
  const isoM = !tr ? s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})(?:[\sT].*)?$/) : null;
  const iso = tr ? `${tr[3]}-${tr[2]}-${tr[1]}` : isoM ? `${isoM[1]}-${isoM[2]}-${isoM[3]}` : null;
  const gun = iso ? tarihStr(iso) : null;
  if (!gun) return { error: 'GECERSIZ_TARIH', value: null };
  if (ileriTarihMi(gun)) return { error: 'GELECEK_TARIH', value: null };
  return { error: null, value: gun };
};

const parseLocaleNumber = (raw) => {
  const rawStr = String(raw ?? '');
  if (isFormulaCell(rawStr)) return null;
  const cleaned = rawStr
    .trim()
    .replace(/^(?:₺|TRY|TL)\s*/i, '')
    .replace(/\s*(?:₺|TRY|TL|LT|L|KM|SMH|SAAT)\.?$/i, '')
    .replace(/\s+/g, '');
  if (!cleaned || !/^-?\d+(?:[.,]\d+)*$/.test(cleaned)) return null;
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  let normalized = cleaned;
  if (hasComma && hasDot) {
    normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (hasComma) {
    normalized = /^-?\d{1,3}(?:,\d{3})+$/.test(cleaned)
      ? cleaned.replace(/,/g, '')
      : (cleaned.indexOf(',') === cleaned.lastIndexOf(',') ? cleaned.replace(',', '.') : null);
  } else if (hasDot) {
    if (/^-?\d{1,3}(?:\.\d{3})+$/.test(cleaned)) {
      normalized = cleaned.replace(/\./g, '');
    } else if (cleaned.indexOf('.') !== cleaned.lastIndexOf('.')) {
      normalized = null;
    }
  }
  if (normalized === null) return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : null;
};

const parseMeterCell = (raw, { required = false } = {}) => {
  const rawStr = String(raw ?? '');
  if (isFormulaCell(rawStr)) return { error: 'GECERSIZ_SAYI', value: null };
  const trimmed = rawStr.trim().replace(/\s*(?:KM|SMH|SAAT)\.?$/i, '').replace(/\s+/g, '');
  if (!trimmed) return required ? { error: 'GECERSIZ_SAYI', value: null } : { error: null, value: null };
  let normalized = null;
  if (/^\d+$/.test(trimmed)) normalized = trimmed;
  else if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(trimmed)) normalized = trimmed.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(trimmed)) normalized = trimmed.replace(/,/g, '');
  else if (/^\d+[.,]\d{1,2}$/.test(trimmed)) normalized = trimmed.replace(',', '.');
  if (normalized === null) return { error: 'GECERSIZ_SAYI', value: null };
  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0 || n > MAX_METER) return { error: 'GECERSIZ_SAYI', value: null };
  const scaled = Math.round(n * 10);
  if (Math.abs(n * 10 - scaled) > 1e-6) return { error: 'GECERSIZ_SAYI', value: null };
  return { error: null, value: scaled / 10 };
};

module.exports = {
  MAX_ROWS,
  MAX_LITRE,
  MAX_TUTAR,
  MAX_METER,
  createCsvError,
  normalizeTrHeaderRaw,
  normalizeHeaderKey,
  normalizePlate,
  isFormulaCell,
  sanitizeCsvTextField,
  extractCsvRecords,
  parseCsvDate,
  parseLocaleNumber,
  parseMeterCell,
};
