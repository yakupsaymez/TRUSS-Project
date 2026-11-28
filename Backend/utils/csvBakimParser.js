const {
  MAX_TUTAR,
  createCsvError,
  normalizeHeaderKey,
  normalizePlate,
  isFormulaCell,
  sanitizeCsvTextField,
  extractCsvRecords,
  parseCsvDate,
  parseLocaleNumber,
  parseMeterCell,
} = require('./csvTrHelpers');

const HEADER_GROUPS = [
  ['plaka', ['plaka', 'arac_kodu', 'arac_plakasi', 'arac_plaka', 'plate', 'plaka_no', 'arac']],
  ['tarih', ['tarih', 'bakim_tarihi', 'islem_tarihi', 'servis_tarihi', 'fatura_tarihi', 'date']],
  ['bakim_turu', ['bakim_turu', 'bakim_tipi', 'islem', 'islem_tipi', 'islem_adi']],
  ['tur_generic', ['tur', 'kayit_turu', 'hareket_turu']],
  ['maliyet', ['maliyet', 'tutar', 'toplam_tutar', 'toplam', 'ucret', 'fiyat', 'amount', 'tutar_tl']],
  ['sayac', ['sayac', 'km', 'kilometre', 'calisma_saati', 'smh', 'sayac_degeri', 'odometer', 'arac_km', 'guncel_km']],
  ['servis_adi', ['servis_adi', 'servis', 'atolye', 'yetkili_servis', 'tedarikci', 'bayi']],
  ['fatura_no', ['fatura_no', 'fis_no', 'belge_no', 'fatura', 'fis', 'referans_no', 'invoice_no']],
  ['aciklama', ['aciklama', 'notlar', 'not', 'detay', 'islem_detayi']],
  ['yakit_sinyali', ['litre', 'yakit_miktari', 'yakit_litre', 'istasyon', 'istasyon_adi', 'yakit_tipi']],
];
const HEADER_ALIASES = Object.fromEntries(HEADER_GROUPS.flatMap(([k, list]) => list.map((a) => [a, k])));
const FUEL_ROW_TYPES = new Set(['yakit', 'akaryakit', 'dolum', 'mazot', 'motorin', 'dizel', 'benzin', 'sayac', 'zimmet']);

const parseBakimRow = (satir_no, cells, colMap, schemaMismatch = false) => {
  const getRaw = (field) => (colMap[field] !== undefined ? String(cells[colMap[field]] ?? '') : '');
  const get = (field) => getRaw(field).trim();

  const plakaHam = get('plaka');
  const plaka = isFormulaCell(plakaHam) ? '' : normalizePlate(plakaHam);
  const tarihRes = parseCsvDate(get('tarih'));

  const genericTurRaw = get('tur_generic');
  const genericTurNorm = normalizeHeaderKey(genericTurRaw);
  const explicitBakimRaw = getRaw('bakim_turu');
  const explicitBakimNorm = normalizeHeaderKey(explicitBakimRaw);

  let rowTypeMismatch = schemaMismatch;
  if (!rowTypeMismatch) {
    if (colMap.tur_generic !== undefined && colMap.bakim_turu !== undefined) {
      if (genericTurNorm && genericTurNorm !== 'bakim' && genericTurNorm !== 'servis' && genericTurNorm !== 'onarim') {
        rowTypeMismatch = true;
      }
    } else if (colMap.bakim_turu === undefined && colMap.tur_generic !== undefined) {
      if (FUEL_ROW_TYPES.has(genericTurNorm)) rowTypeMismatch = true;
    } else if (FUEL_ROW_TYPES.has(explicitBakimNorm)) {
      rowTypeMismatch = true;
    }
  }

  let rawBakimLabel = explicitBakimRaw;
  if (!rawBakimLabel.trim() && colMap.tur_generic !== undefined) {
    rawBakimLabel = genericTurNorm === 'bakim' && getRaw('aciklama').trim() ? getRaw('aciklama') : genericTurRaw;
  }

  const bakimTuruSan = sanitizeCsvTextField(rawBakimLabel, 150);
  const servisSan = sanitizeCsvTextField(getRaw('servis_adi'), 120);
  const faturaSan = sanitizeCsvTextField(getRaw('fatura_no'), 80);
  const aciklamaSan = sanitizeCsvTextField(getRaw('aciklama'), 1000);
  const formulaFields = [
    bakimTuruSan.formulaNeutralized ? 'bakim_turu' : null,
    servisSan.formulaNeutralized ? 'servis_adi' : null,
    faturaSan.formulaNeutralized ? 'fatura_no' : null,
    aciklamaSan.formulaNeutralized ? 'aciklama' : null,
  ].filter(Boolean);

  const rawMaliyet = getRaw('maliyet');
  const maliyetNum = rawMaliyet.trim() === '' ? 0 : parseLocaleNumber(rawMaliyet);
  const maliyetOk = maliyetNum !== null && maliyetNum >= 0 && maliyetNum <= MAX_TUTAR;
  const sayacRes = parseMeterCell(getRaw('sayac'), { required: true });

  let neden_kodu = null;
  let neden_mesaj = null;
  if (rowTypeMismatch) {
    neden_kodu = 'TUR_UYUSMAZLIGI';
    neden_mesaj = schemaMismatch
      ? 'BAKIM moduna YAKIT şemalı CSV yüklendi; lütfen YAKIT sekmesini kullanın.'
      : `BAKIM aktarımında karşı tür ("${genericTurRaw || explicitBakimRaw.trim()}") satırı kabul edilmez; satır sessizce yutulmadı.`;
  } else if (!plaka) {
    neden_kodu = 'GECERSIZ_PLAKA';
    neden_mesaj = 'Plaka alanı boş, formül içeriyor veya geçersiz.';
  } else if (tarihRes.error) {
    neden_kodu = tarihRes.error;
    neden_mesaj = tarihRes.error === 'GELECEK_TARIH' ? 'Gelecek tarihli bakım kaydı girilemez.' : 'Geçersiz tarih formatı.';
  } else if (!bakimTuruSan.value) {
    neden_kodu = 'GECERSIZ_BAKIM_TURU';
    neden_mesaj = 'Bakım türü / işlem alanı boş olamaz.';
  } else if (!maliyetOk) {
    neden_kodu = 'GECERSIZ_SAYI';
    neden_mesaj = 'Maliyet / tutar değeri geçerli bir pozitif sayı olmalıdır.';
  } else if (sayacRes.error || sayacRes.value === null) {
    neden_kodu = 'GECERSIZ_SAYI';
    neden_mesaj = 'Sayaç (KM / çalışma saati) değeri geçerli bir sayı olmalıdır.';
  }

  return {
    satir_no,
    plaka_ham: plakaHam,
    plaka,
    tarih: tarihRes.value,
    bakim_turu: bakimTuruSan.value,
    maliyet: maliyetOk ? maliyetNum : null,
    tutar: maliyetOk ? maliyetNum : null,
    sayac: sayacRes.value,
    km: sayacRes.value,
    servis_adi: servisSan.value,
    fatura_no: faturaSan.value,
    aciklama: aciklamaSan.value,
    formul_notrlendi: formulaFields,
    neden_kodu,
    neden_mesaj,
  };
};

const parseBakimCsv = (csvText) => {
  const { headerCells, dataRecords } = extractCsvRecords(csvText);
  const colMap = {};
  headerCells.forEach((h, idx) => {
    const canonical = HEADER_ALIASES[normalizeHeaderKey(h)];
    if (canonical && colMap[canonical] === undefined) colMap[canonical] = idx;
  });

  const hasBakimType = colMap.bakim_turu !== undefined || colMap.tur_generic !== undefined;
  const eksik = [
    colMap.plaka === undefined ? 'plaka' : null,
    colMap.tarih === undefined ? 'tarih' : null,
    !hasBakimType ? 'bakim_turu' : null,
    colMap.sayac === undefined ? 'sayac' : null,
  ].filter(Boolean);

  if (eksik.length > 0) {
    if (colMap.yakit_sinyali !== undefined && colMap.plaka !== undefined && colMap.tarih !== undefined) {
      return dataRecords.map(({ satir_no, cells }) => parseBakimRow(satir_no, cells, colMap, true));
    }
    throw createCsvError(400, 'CSV_MISSING_HEADERS', `Eksik zorunlu başlıklar: ${eksik.join(', ')}`, { eksik_basliklar: eksik });
  }

  return dataRecords.map(({ satir_no, cells }) => parseBakimRow(satir_no, cells, colMap, false));
};

module.exports = { parseBakimCsv };
