const {
  MAX_LITRE, MAX_TUTAR, createCsvError, normalizeHeaderKey,
  isFormulaCell, parseCsvDate, parseMeterCell,
} = require('../utils/csvTrHelpers');

const detectDelimiter = (firstLine) => {
  const counts = { ';': 0, '\t': 0, ',': 0 };
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') { if (inQuotes && firstLine[i + 1] === '"') i += 1; else inQuotes = !inQuotes; }
    else if (!inQuotes && Object.prototype.hasOwnProperty.call(counts, ch)) counts[ch] += 1;
  }
  if (Math.max(counts[';'], counts['\t'], counts[',']) === 0) throw createCsvError(400, 'CSV_INVALID_FORMAT', 'CSV ayırıcısı (; , veya TAB) tespit edilemedi.');
  if (counts[';'] >= counts['\t'] && counts[';'] >= counts[',']) return ';';
  return counts['\t'] >= counts[','] ? '\t' : ',';
};

const MAX_IMPORT_ROWS = 5000;
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const SUPPORTED_PROFILES = Object.freeze(['AUTO', 'TRUSS_CANONICAL', 'UTTS_GIB', 'OPET_OTOBIL', 'PO_AUTOMATIC', 'SHELL_TTS']);
const ALLOWED_FUEL_TUR = new Set(['', 'yakit', 'akaryakit', 'dolum', 'mazot', 'motorin', 'dizel', 'benzin', 'eurodiesel', 'kursunsuz']);

const HEADER_GROUPS = [
  ['plaka', ['plaka', 'arac_kodu', 'arac_plakasi', 'arac_plaka', 'plate', 'plaka_no', 'arac', 'tasit_plaka', 'tasit_plakasi', 'plaka_numarasi']],
  ['tarih', ['tarih', 'islem_tarihi', 'fis_tarihi', 'alim_tarihi', 'dolum_tarihi', 'date', 'tarih_saat', 'islem_zamani', 'islem_tarihi_saati', 'satis_tarihi', 'yakit_alim_tarihi', 'utts_tarih']],
  ['litre', ['litre', 'miktar', 'miktar_lt', 'miktar_l', 'yakit_miktari', 'yakit_litre', 'lt', 'liter', 'liters', 'alinan_litre', 'dolum_miktari', 'yakit_miktar', 'satis_miktari', 'hacim', 'toplam_litre']],
  ['tutar', ['tutar', 'toplam_tutar', 'odenen_tutar', 'kdv_dahil_tutar', 'kdv_dahil_toplam', 'toplam', 'net_tutar', 'brut_tutar', 'fatura_tutari', 'fis_tutari', 'satis_tutari', 'ucret', 'amount', 'total', 'tutar_tl', 'fiyat']],
  ['birim_fiyat', ['birim_fiyat', 'birim_fiyati', 'birim_fiyat_tl', 'pompa_fiyati', 'pompa_birim_fiyat', 'lt_fiyati', 'litre_fiyati', 'unit_price']],
  ['km', ['km', 'sayac', 'kilometre', 'odometer', 'arac_km', 'guncel_km', 'son_km', 'sayac_degeri', 'calisma_saati', 'smh', 'km_bilgisi', 'endeks']],
  ['yakit_tipi', ['yakit_tipi', 'urun', 'urun_adi', 'urun_cinsi', 'yakit_cinsi', 'yakit_turu', 'yakit', 'fuel_type', 'cins', 'akaryakit_turu']],
  ['istasyon', ['istasyon', 'istasyon_adi', 'bayi', 'bayi_adi', 'sube', 'akaryakit_istasyonu', 'station', 'opet_istasyon', 'opet_bayi', 'po_istasyon', 'po_bayi', 'shell_istasyon', 'shell_bayi', 'istasyon_unvani', 'aciklama']],
  ['fatura_no', ['fis_no', 'fatura_no', 'belge_no', 'fatura', 'fis', 'referans_no', 'receipt_no', 'invoice_no', 'utts_fis_no', 'utts_belge_no', 'yn_okc_fis_no', 'dekont_no', 'islem_no', 'opet_fis_no', 'po_fis_no', 'shell_fis_no']],
  ['utts_ref', ['ttb_no', 'ttb', 'ttb_id', 'ttb_seri_no', 'tasit_tanima_birim_no', 'utts', 'utts_no', 'utts_id', 'utts_ref', 'darphane_ref', 'gib_utts_no']],
  ['kayit_turu', ['tur', 'kayit_turu', 'hareket_turu']],
  ['bakim_sinyali', ['bakim_turu', 'bakim_tipi', 'islem', 'islem_tipi', 'maliyet', 'servis_adi', 'servis']],
];
const HEADER_ALIASES = Object.fromEntries(HEADER_GROUPS.flatMap(([k, list]) => list.map((a) => [a, k])));

const normalizeTrPlateKey = (raw) => {
  const str = String(raw ?? '').normalize('NFC').trim();
  if (!str || isFormulaCell(str)) return '';
  const cleaned = str.replace(/^'+/, '').toLocaleUpperCase('tr-TR').replace(/[İIıi]/g, 'I').replace(/[\s\-_./]+/g, '');
  if (!cleaned || !/^[0-9A-ZÇĞÖŞÜ]+$/.test(cleaned)) return '';
  return /^[1-9][A-ZÇĞÖŞÜ]{1,4}\d{1,5}$/.test(cleaned) ? `0${cleaned}` : cleaned;
};

const sanitizeStatementField = (raw, maxLen = 160) => {
  const original = String(raw ?? '').normalize('NFC');
  const trimmed = original.replace(/[\r\t]+/g, ' ').trim();
  if (!trimmed) return { value: null, formulaNeutralized: false };
  const dangerous = isFormulaCell(original) || isFormulaCell(trimmed);
  const safe = dangerous ? `'${trimmed}` : trimmed;
  return { value: maxLen ? safe.slice(0, maxLen) : safe, formulaNeutralized: dangerous };
};

const parseTrDecimal = (raw, decimals = 2) => {
  const rawStr = String(raw ?? '').normalize('NFC');
  if (/^(?:[\t\r]|[\s]*[=+\-@])/.test(rawStr) && !/^\s*-\d/.test(rawStr)) return null;
  const cleaned = rawStr.trim()
    .replace(/^(?:₺|TRY|TL)\s*/i, '')
    .replace(/\s*(?:₺|TRY|TL\/LT|TL\/L|TL|LTR|LT|L|KM|SMH|SAAT)\.?$/i, '')
    .replace(/\s+/g, '');
  if (!cleaned || !/^-?\d+(?:[.,]\d+)*$/.test(cleaned)) return null;
  const hasComma = cleaned.includes(','), hasDot = cleaned.includes('.');
  let normalized = cleaned;
  if (hasComma && hasDot) {
    normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned.replace(/,/g, '');
  } else if (hasComma) {
    normalized = /^-?\d{1,3}(?:,\d{3})+$/.test(cleaned) ? cleaned.replace(/,/g, '') : (cleaned.indexOf(',') === cleaned.lastIndexOf(',') ? cleaned.replace(',', '.') : null);
  } else if (hasDot) {
    if (/^-?\d{1,3}(?:\.\d{3})+$/.test(cleaned)) normalized = cleaned.replace(/\./g, '');
    else if (cleaned.indexOf('.') !== cleaned.lastIndexOf('.')) normalized = null;
  }
  if (normalized === null) return null;
  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  const factor = 10 ** decimals;
  return Math.round((num + Number.EPSILON) * factor) / factor;
};

const parseQuotedCsvRecords = (text, delimiter) => {
  const records = [];
  let row = [], cell = '', inQuotes = false, lineNo = 1, rowStartLine = 1;
  const pushRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) records.push({ satir_no: rowStartLine, cells: row });
    row = []; cell = '';
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i += 1; } else inQuotes = false; }
      else { if (ch === '\n') lineNo += 1; cell += ch; }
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

const detectStatementProfile = (normHeaders) => {
  const tokens = new Set(normHeaders.flatMap((h) => h.split('_').filter(Boolean)));
  if (tokens.has('otobil') || tokens.has('opet')) return 'OPET_OTOBIL';
  if (tokens.has('automatic') || (tokens.has('petrol') && tokens.has('ofisi')) || normHeaders.some((h) => h.startsWith('po_'))) return 'PO_AUTOMATIC';
  if (tokens.has('tts') || tokens.has('shell')) return 'SHELL_TTS';
  if (tokens.has('utts') || tokens.has('ttb') || tokens.has('darphane') || normHeaders.includes('tasit_tanima_birim_no')) return 'UTTS_GIB';
  return 'TRUSS_CANONICAL';
};

const composeStationWithUtts = (baseStation, uttsRef) => {
  if (!uttsRef) return baseStation;
  if (baseStation && baseStation.includes('[UTTS:')) return baseStation.slice(0, 160);
  const tag = `[UTTS:${uttsRef.slice(0, 48)}]`;
  return baseStation ? `${baseStation.slice(0, Math.max(0, 160 - tag.length - 1)).trimEnd()} ${tag}` : tag;
};

const parseStatementRow = (satir_no, cells, colMap, schemaMismatch) => {
  const getRaw = (f) => (colMap[f] !== undefined ? String(cells[colMap[f]] ?? '') : '');
  const get = (f) => getRaw(f).trim();
  const plakaHam = get('plaka');
  const plaka = normalizeTrPlateKey(plakaHam);
  const tarihRes = parseCsvDate(get('tarih'));
  const turKey = normalizeHeaderKey(get('kayit_turu'));
  const rowTypeMismatch = schemaMismatch || (colMap.kayit_turu !== undefined && !ALLOWED_FUEL_TUR.has(turKey));

  const istSan = sanitizeStatementField(getRaw('istasyon'), 160);
  const fatSan = sanitizeStatementField(getRaw('fatura_no'), 80);
  const yakSan = sanitizeStatementField(getRaw('yakit_tipi'), 50);
  const uttsSan = sanitizeStatementField(getRaw('utts_ref'), 48);
  const formulaFields = [
    istSan.formulaNeutralized && 'istasyon', fatSan.formulaNeutralized && 'fatura_no',
    yakSan.formulaNeutralized && 'yakit_tipi', uttsSan.formulaNeutralized && 'utts_ref',
  ].filter(Boolean);

  const litreNum = parseTrDecimal(getRaw('litre'), 2);
  const rawTutarStr = getRaw('tutar');
  const birimFiyatNum = parseTrDecimal(getRaw('birim_fiyat'), 4);
  let tutarNum = rawTutarStr.trim() ? parseTrDecimal(rawTutarStr, 2) : null;
  if (tutarNum === null && !rawTutarStr.trim() && litreNum !== null && litreNum > 0 && birimFiyatNum !== null && birimFiyatNum > 0) {
    tutarNum = Math.round((litreNum * birimFiyatNum + Number.EPSILON) * 100) / 100;
  }
  const kmRes = parseMeterCell(getRaw('km'), { required: false });
  const litreOk = litreNum !== null && litreNum > 0 && litreNum <= MAX_LITRE;
  const tutarOk = tutarNum !== null && tutarNum > 0 && tutarNum <= MAX_TUTAR;

  let neden_kodu = null, neden_mesaj = null;
  if (rowTypeMismatch) {
    neden_kodu = 'TUR_UYUSMAZLIGI';
    neden_mesaj = schemaMismatch ? 'YAKIT moduna BAKIM şemalı CSV yüklendi; lütfen BAKIM sekmesini kullanın.' : `YAKIT aktarımında "${get('kayit_turu')}" türündeki satır kabul edilmez; satır sessizce yutulmadı.`;
  } else if (!plaka) { neden_kodu = 'GECERSIZ_PLAKA'; neden_mesaj = 'Plaka alanı boş, formül içeriyor veya geçersiz.'; }
  else if (tarihRes.error) { neden_kodu = tarihRes.error; neden_mesaj = tarihRes.error === 'GELECEK_TARIH' ? 'Gelecek tarihli yakıt kaydı girilemez.' : 'Geçersiz tarih formatı.'; }
  else if (!litreOk) { neden_kodu = 'GECERSIZ_SAYI'; neden_mesaj = 'Litre değeri geçerli bir pozitif sayı olmalıdır.'; }
  else if (!tutarOk) { neden_kodu = 'GECERSIZ_SAYI'; neden_mesaj = 'Tutar değeri geçerli bir pozitif sayı olmalıdır.'; }
  else if (kmRes.error) { neden_kodu = 'GECERSIZ_SAYI'; neden_mesaj = 'Sayaç (KM/SMH) değeri geçerli bir sayı olmalıdır.'; }

  return {
    satir_no, plaka_ham: plakaHam, plaka, tarih: tarihRes.value,
    litre: litreOk ? litreNum : null, litre2Dec: litreOk ? litreNum.toFixed(2) : null,
    tutar: tutarOk ? tutarNum : null, tutar2Dec: tutarOk ? tutarNum.toFixed(2) : null,
    km: kmRes.value, sayac: kmRes.value, yakit_tipi: yakSan.value,
    istasyon: composeStationWithUtts(istSan.value, uttsSan.value),
    fatura_no: fatSan.value || (uttsSan.value ? uttsSan.value.slice(0, 80) : null),
    utts_ref: uttsSan.value, formul_notrlendi: formulaFields, neden_kodu, neden_mesaj,
  };
};

const parseUttsFuelStatement = (csvText, options = {}) => {
  const sourceProfile = String(options.sourceProfile || 'AUTO').trim().toUpperCase();
  if (!SUPPORTED_PROFILES.includes(sourceProfile)) throw createCsvError(400, 'INVALID_SOURCE_PROFILE', `Geçersiz kaynak profili: ${sourceProfile}`);
  const rawStr = String(csvText ?? '');
  if (Buffer.byteLength(rawStr, 'utf8') > MAX_IMPORT_BYTES) throw createCsvError(413, 'IMPORT_SIZE_LIMIT_EXCEEDED', 'CSV metin boyutu 5 MB sınırını aşıyor.');
  const cleanText = rawStr.replace(/^\uFEFF/, '').normalize('NFC').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstLine = cleanText.split('\n').find((l) => l.trim() !== '');
  if (!firstLine) throw createCsvError(400, 'CSV_EMPTY', 'CSV içeriği boş.');
  const records = parseQuotedCsvRecords(cleanText, detectDelimiter(firstLine));
  if (records.length === 0 || records[0].cells.length < 2) throw createCsvError(400, 'CSV_INVALID_FORMAT', 'CSV geçerli çok sütunlu formatta değil.');
  const dataRecords = records.slice(1);
  if (dataRecords.length > MAX_IMPORT_ROWS) throw createCsvError(422, 'IMPORT_ROW_LIMIT_EXCEEDED', `Tek seferde en fazla ${MAX_IMPORT_ROWS} satır yüklenebilir.`);

  const normHeaders = records[0].cells.map(normalizeHeaderKey);
  const detectedProfile = sourceProfile === 'AUTO' ? detectStatementProfile(normHeaders) : sourceProfile;
  const colMap = {};
  normHeaders.forEach((norm, idx) => {
    if ((norm === 'aciklama' && colMap.istasyon !== undefined) || (norm === 'fiyat' && colMap.tutar !== undefined)) return;
    const canonical = HEADER_ALIASES[norm];
    if (canonical === 'istasyon' && norm !== 'aciklama') { colMap.istasyon = idx; return; }
    if (canonical === 'tutar' && norm !== 'fiyat') { colMap.tutar = idx; return; }
    if (canonical && colMap[canonical] === undefined) colMap[canonical] = idx;
  });

  const missing = ['plaka', 'tarih', 'litre'].filter((k) => colMap[k] === undefined);
  if (colMap.tutar === undefined && colMap.birim_fiyat === undefined) missing.push('tutar');
  if (missing.length > 0) {
    if (colMap.bakim_sinyali !== undefined && colMap.plaka !== undefined && colMap.tarih !== undefined) {
      return { sourceProfile, detectedProfile, rows: dataRecords.map(({ satir_no, cells }) => parseStatementRow(satir_no, cells, colMap, true)) };
    }
    throw createCsvError(400, 'CSV_MISSING_HEADERS', `Eksik zorunlu başlıklar: ${missing.join(', ')}`, { eksik_basliklar: missing, detectedProfile });
  }
  return { sourceProfile, detectedProfile, rows: dataRecords.map(({ satir_no, cells }) => parseStatementRow(satir_no, cells, colMap, false)) };
};

module.exports = {
  MAX_IMPORT_ROWS, MAX_IMPORT_BYTES, SUPPORTED_PROFILES,
  normalizeTrPlateKey, parseTrDecimal, detectStatementProfile, parseUttsFuelStatement,
};
