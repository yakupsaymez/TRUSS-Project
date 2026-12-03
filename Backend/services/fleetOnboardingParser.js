const AppError = require('../utils/AppError');
const { tarihStr } = require('../utils/dateUtils');
const { normalizeHeaderKey, isFormulaCell, sanitizeCsvTextField } = require('../utils/csvTrHelpers');
const { normalizePlakaTR } = require('./parcaSablonService');
const { normalizeMeterValue } = require('./meterSyncService');

const MAX_FLEET_IMPORT_ROWS = 500;
const MAX_METER = 99999999999.9;
const SMH_CATEGORY_RE = /is makinesi|ismakinesi|ekskavator|loder|forklift|vinc|beko|dozer|greyder/;
const TR_FOLD_MAP = { ı: 'i', İ: 'i', I: 'i', ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u' };

const HEADER_ALIASES = Object.freeze({
  plaka: ['plaka', 'arac_plaka', 'kod'], kategori: ['kategori', 'varlik_kategorisi', 'tur'],
  marka: ['marka'], model: ['model', 'seri'], yil: ['yil', 'model_yili', 'uretim_yili'],
  sayac_tipi: ['sayac_tipi', 'birim', 'sayac_birimi'],
  baslangic_sayac: ['baslangic_sayac', 'guncel_sayac', 'sayac', 'guncel_km', 'km', 'calisma_saati'],
  muayene_tarihi: ['muayene_tarihi', 'muayene'], sigorta_tarihi: ['sigorta_tarihi', 'sigorta'], kasko_tarihi: ['kasko_tarihi', 'kasko'],
  saha_adi: ['saha_adi', 'son_konum_adi', 'santiye', 'lokasyon', 'konum'],
  enlem: ['enlem', 'son_enlem', 'lat'], boylam: ['boylam', 'son_boylam', 'lng', 'lon'],
  depo_kapasitesi_l: ['depo_kapasitesi_l', 'depo_l', 'depo'], hedef_tuketim: ['hedef_tuketim', 'tuketim_hedefi'],
  mulkiyet_tipi: ['mulkiyet_tipi', 'mulkiyet'], sasi_no: ['sasi_no', 'vin'], notlar: ['notlar', 'aciklama'],
});

const foldTrAscii = (raw) =>
  String(raw ?? '').replace(/[ıİIçÇğĞöÖşŞüÜ]/g, (c) => TR_FOLD_MAP[c] || c).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const detectCsvDelimiter = (headerLine) => {
  let semi = 0, comma = 0, inQuotes = false;
  for (let i = 0; i < headerLine.length; i += 1) {
    const ch = headerLine[i];
    if (ch === '"') { if (inQuotes && headerLine[i + 1] === '"') i += 1; else inQuotes = !inQuotes; }
    else if (!inQuotes && ch === ';') semi += 1;
    else if (!inQuotes && ch === ',') comma += 1;
  }
  return (semi === 0 && comma === 0) ? null : (semi >= comma ? ';' : ',');
};

const splitRfc4180 = (text, delimiter) => {
  const out = [];
  let cells = [], cell = '', inQuotes = false, lineNo = 1, rowStart = 1;
  const flush = () => { cells.push(cell); if (cells.some((c) => c.trim() !== '')) out.push({ rowNo: rowStart, cells }); cells = []; cell = ''; };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i += 1; } else inQuotes = false; }
      else { if (ch === '\n') lineNo += 1; cell += ch; }
    } else if (ch === '"' && cell.length === 0) inQuotes = true;
    else if (ch === delimiter) { cells.push(cell); cell = ''; }
    else if (ch === '\n') { flush(); lineNo += 1; rowStart = lineNo; }
    else cell += ch;
  }
  flush();
  return out;
};

const parseDecimalStrict = (raw) => {
  const s = String(raw ?? '').trim().replace(/\s+/g, '');
  if (!s || !/^-?\d+(?:[.,]\d+)?$/.test(s)) return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

const parseOptDate = (raw) => {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: true, value: null };
  const tr = s.match(/^(\d{2})[./](\d{2})[./](\d{4})$/);
  const iso = tr ? `${tr[3]}-${tr[2]}-${tr[1]}` : (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const valid = iso ? tarihStr(iso) : null;
  return valid ? { ok: true, value: valid } : { ok: false, value: null };
};

const parseMulkiyet = (raw) => {
  const s = foldTrAscii(raw).toUpperCase().replace(/[\s\-_]+/g, '_');
  if (!s || s === 'OZMAL') return 'OZMAL';
  return (s === 'KIRALIK' || s === 'TASERON' || s === 'ALT_YUKLENICI') ? s : null;
};

const isNumFormula = (raw) => isFormulaCell(raw) && !/^\s*-\d+(?:[.,]\d+)?\s*$/.test(String(raw ?? ''));

const parseFleetOnboardingCsv = (csvText) => {
  const cleanText = String(csvText ?? '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstLine = cleanText.split('\n').find((l) => l.trim() !== '');
  const delimiter = firstLine ? detectCsvDelimiter(firstLine) : null;
  if (!delimiter) throw new AppError(400, 'CSV_EMPTY', 'CSV başlık satırı veya veri satırı bulunamadı.');

  const allRows = splitRfc4180(cleanText, delimiter);
  if (allRows.length < 2) throw new AppError(400, 'CSV_EMPTY', 'CSV başlık satırı veya veri satırı bulunamadı.');
  const dataRows = allRows.slice(1);
  if (dataRows.length > MAX_FLEET_IMPORT_ROWS) throw new AppError(413, 'CSV_ROW_LIMIT_EXCEEDED', 'Tek seferde en fazla 500 araç satırı içe aktarılabilir.');

  const colMap = {};
  allRows[0].cells.forEach((h, idx) => {
    const key = normalizeHeaderKey(h);
    for (const [canonical, aliases] of Object.entries(HEADER_ALIASES)) {
      if (aliases.includes(key)) (colMap[canonical] ||= []).push(idx);
    }
  });
  if (!colMap.plaka || !colMap.marka || !colMap.model || !colMap.yil) {
    throw new AppError(400, 'CSV_EMPTY', 'CSV başlık satırı veya veri satırı bulunamadı.');
  }

  const getCell = (cells, field) => {
    const indices = colMap[field];
    if (!indices) return '';
    const hit = indices.find((idx) => cells[idx] !== undefined && String(cells[idx]).trim() !== '');
    return String(cells[hit !== undefined ? hit : indices[0]] ?? '');
  };

  const seenValidPlates = new Set();
  const rows = dataRows.map(({ rowNo, cells }) => {
    const [rawPlaka, rawKat, rawMarka, rawModel, rawYil] = ['plaka', 'kategori', 'marka', 'model', 'yil'].map((f) => getCell(cells, f));
    const [rawTip, rawSayac, rawMuayene, rawSigorta, rawKasko] = ['sayac_tipi', 'baslangic_sayac', 'muayene_tarihi', 'sigorta_tarihi', 'kasko_tarihi'].map((f) => getCell(cells, f));
    const [rawEnlem, rawBoylam, rawDepo, rawHedef, rawMulkiyet] = ['enlem', 'boylam', 'depo_kapasitesi_l', 'hedef_tuketim', 'mulkiyet_tipi'].map((f) => getCell(cells, f));

    const kategori = sanitizeCsvTextField(rawKat, 100).value;
    const base = {
      rowNo, status: 'KABUL', code: null, reason: null, plaka: null, kategori,
      marka: sanitizeCsvTextField(rawMarka, 100).value, model: sanitizeCsvTextField(rawModel, 100).value, yil: null,
      sayacTipi: null, baslangicSayac: 0, muayeneTarihi: null, sigortaTarihi: null, kaskoTarihi: null,
      sahaAdi: sanitizeCsvTextField(getCell(cells, 'saha_adi'), 160).value, enlem: null, boylam: null,
      depoKapasitesiL: null, hedefTuketim: null, mulkiyetTipi: 'OZMAL',
      sasiNo: sanitizeCsvTextField(getCell(cells, 'sasi_no'), 40).value, notlar: sanitizeCsvTextField(getCell(cells, 'notlar'), 1000).value,
    };
    const fail = (code, reason) => ({ ...base, status: 'HATALI', code, reason });

    if ([rawPlaka, rawMuayene, rawSigorta, rawKasko, rawTip, rawMulkiyet].some(isFormulaCell)
      || [rawYil, rawSayac, rawEnlem, rawBoylam, rawDepo, rawHedef].some(isNumFormula)) {
      return fail('CSV_FORMULA_INJECTION', 'Formül ifadesi içeren hücre güvenlik nedeniyle reddedildi.');
    }

    const plaka = normalizePlakaTR(rawPlaka);
    base.plaka = plaka || null;
    if (plaka.length < 4 || plaka.length > 20) return fail('GECERSIZ_PLAKA', 'Plaka 4 ile 20 karakter arasında olmalıdır.');
    if (seenValidPlates.has(plaka)) return { ...base, status: 'ATLANDI_MUKERRER', code: 'DUPLICATE_IN_BATCH', reason: 'Aynı CSV dosyası içinde mükerrer plaka satırı.' };
    if (rawMarka.trim().length < 2 || rawMarka.trim().length > 100) return fail('GECERSIZ_MARKA', 'Marka 2 ile 100 karakter arasında olmalıdır.');
    if (rawModel.trim().length < 1 || rawModel.trim().length > 100) return fail('GECERSIZ_MODEL', 'Model 1 ile 100 karakter arasında olmalıdır.');

    const yilNum = /^\d{4}$/.test(rawYil.trim()) ? Number(rawYil.trim()) : NaN;
    if (!Number.isInteger(yilNum) || yilNum < 1950 || yilNum > 2100) return fail('GECERSIZ_YIL', 'Model yılı 1950 ile 2100 arasında tam sayı olmalıdır.');
    base.yil = yilNum;

    const foldedTip = foldTrAscii(rawTip).toUpperCase();
    if (!foldedTip) base.sayacTipi = SMH_CATEGORY_RE.test(foldTrAscii(kategori)) ? 'SMH' : 'KM';
    else if (foldedTip === 'KM') base.sayacTipi = 'KM';
    else if (foldedTip === 'SMH' || foldedTip === 'SAAT') base.sayacTipi = 'SMH';
    else return fail('GECERSIZ_SAYAC_TIPI', 'Sayaç tipi yalnızca KM veya SMH olabilir.');

    if (rawSayac.trim() !== '') {
      const sayacNum = parseDecimalStrict(rawSayac.trim().replace(/\s*(?:KM|SMH|SAAT)\.?$/i, ''));
      if (sayacNum === null || sayacNum < 0 || sayacNum > MAX_METER) return fail('GECERSIZ_SAYAC', 'Başlangıç sayacı geçerli aralıkta değil.');
      if (base.sayacTipi === 'KM' && !Number.isInteger(sayacNum)) return fail('KM_ONDALIK_YASAK', 'KM sayaç tipinde ondalık değer kullanılamaz.');
      try { base.baslangicSayac = base.sayacTipi === 'SMH' ? normalizeMeterValue(sayacNum, 'SMH') : sayacNum; }
      catch (err) { return fail('GECERSIZ_SAYAC', err.message || 'Geçersiz başlangıç sayacı.'); }
    }

    const [mP, sP, kP] = [parseOptDate(rawMuayene), parseOptDate(rawSigorta), parseOptDate(rawKasko)];
    if (!mP.ok || !sP.ok || !kP.ok) return fail('GECERSIZ_TARIH', 'Geçersiz takvim tarihi gönderildi.');
    [base.muayeneTarihi, base.sigortaTarihi, base.kaskoTarihi] = [mP.value, sP.value, kP.value];

    if ((rawEnlem.trim() !== '') !== (rawBoylam.trim() !== '')) return fail('EKSIK_KOORDINAT_CIFTI', 'Enlem ve boylam birlikte girilmelidir.');
    if (rawEnlem.trim() !== '') {
      const [lat, lon] = [parseDecimalStrict(rawEnlem), parseDecimalStrict(rawBoylam)];
      if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return fail('GECERSIZ_KOORDINAT', 'Koordinatlar geçerli coğrafi aralıkta olmalıdır.');
      const [rLat, rLon] = [Math.round(lat * 1e6) / 1e6, Math.round(lon * 1e6) / 1e6];
      if (rLat === 0 && rLon === 0) return fail('NULL_ISLAND_FORBIDDEN', 'Sıfır koordinat (0, 0) kabul edilmez.');
      [base.enlem, base.boylam] = [rLat, rLon];
    }

    if (rawDepo.trim() !== '') {
      const d = parseDecimalStrict(rawDepo);
      if (d === null || d < 0.1 || d > 99999.9) return fail('GECERSIZ_DEPO_KAPASITESI', 'Depo kapasitesi 0.1 ile 99999.9 L arasında olmalıdır.');
      base.depoKapasitesiL = Math.round(d * 10) / 10;
    }
    if (rawHedef.trim() !== '') {
      const h = parseDecimalStrict(rawHedef);
      if (h === null || h < 0.01 || h > 9999.99) return fail('GECERSIZ_HEDEF_TUKETIM', 'Hedef tüketim 0.01 ile 9999.99 arasında olmalıdır.');
      base.hedefTuketim = Math.round(h * 100) / 100;
    }

    const mulkiyet = parseMulkiyet(rawMulkiyet);
    if (!mulkiyet) return fail('GECERSIZ_MULKIYET_TIPI', 'Geçersiz mülkiyet tipi.');
    base.mulkiyetTipi = mulkiyet;
    seenValidPlates.add(plaka);
    return base;
  });

  return {
    summary: { totalRows: rows.length, validCount: rows.filter((r) => r.status === 'KABUL').length, duplicateCount: rows.filter((r) => r.status === 'ATLANDI_MUKERRER').length, errorCount: rows.filter((r) => r.status === 'HATALI').length },
    rows,
  };
};

module.exports = { MAX_FLEET_IMPORT_ROWS, parseFleetOnboardingCsv };
