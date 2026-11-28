const {
  MAX_LITRE,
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
  ['tarih', ['tarih', 'islem_tarihi', 'fis_tarihi', 'alim_tarihi', 'dolum_tarihi', 'date', 'tarih_saat', 'islem_zamani', 'islem_tarihi_saati']],
  ['litre', ['litre', 'miktar', 'yakit_miktari', 'yakit_litre', 'lt', 'liter', 'liters', 'alinan_litre', 'dolum_miktari', 'yakit_miktar', 'miktar_lt']],
  ['tutar', ['tutar', 'toplam_tutar', 'odenen_tutar', 'toplam', 'net_tutar', 'kdv_dahil_tutar', 'fiyat', 'ucret', 'amount', 'total', 'tutar_tl']],
  ['km', ['km', 'sayac', 'kilometre', 'odometer', 'arac_km', 'guncel_km', 'son_km', 'sayac_degeri', 'calisma_saati', 'smh']],
  ['yakit_tipi', ['yakit_tipi', 'urun', 'urun_adi', 'yakit_cinsi', 'yakit_turu', 'yakit', 'fuel_type', 'cins']],
  ['istasyon', ['istasyon', 'istasyon_adi', 'bayi', 'bayi_adi', 'sube', 'akaryakit_istasyonu', 'station', 'aciklama']],
  ['fatura_no', ['fis_no', 'fatura_no', 'belge_no', 'fatura', 'fis', 'referans_no', 'receipt_no', 'invoice_no']],
  ['kayit_turu', ['tur', 'kayit_turu', 'hareket_turu']],
  ['bakim_sinyali', ['bakim_turu', 'bakim_tipi', 'islem', 'islem_tipi', 'maliyet', 'servis_adi', 'servis']],
];
const HEADER_ALIASES = Object.fromEntries(HEADER_GROUPS.flatMap(([k, list]) => list.map((a) => [a, k])));
const REQUIRED_HEADERS = ['plaka', 'tarih', 'litre', 'tutar'];
const ALLOWED_FUEL_TUR = new Set(['', 'yakit', 'akaryakit', 'dolum', 'mazot', 'motorin', 'dizel', 'benzin']);

const parseRowFields = (satir_no, cells, colMap, schemaMismatch = false) => {
  const getRaw = (field) => (colMap[field] !== undefined ? String(cells[colMap[field]] ?? '') : '');
  const get = (field) => getRaw(field).trim();
  const plakaHam = get('plaka');
  const plaka = isFormulaCell(plakaHam) ? '' : normalizePlate(plakaHam);
  const tarihRes = parseCsvDate(get('tarih'));
  const turKey = normalizeHeaderKey(get('kayit_turu'));
  const rowTypeMismatch = schemaMismatch || (colMap.kayit_turu !== undefined && !ALLOWED_FUEL_TUR.has(turKey));

  const istasyonSan = sanitizeCsvTextField(getRaw('istasyon'), 160);
  const faturaSan = sanitizeCsvTextField(getRaw('fatura_no'), 80);
  const yakitTipiSan = sanitizeCsvTextField(getRaw('yakit_tipi'), 50);
  const formulaFields = [
    istasyonSan.formulaNeutralized ? 'istasyon' : null,
    faturaSan.formulaNeutralized ? 'fatura_no' : null,
    yakitTipiSan.formulaNeutralized ? 'yakit_tipi' : null,
  ].filter(Boolean);

  const litreNum = parseLocaleNumber(getRaw('litre'));
  const tutarNum = parseLocaleNumber(getRaw('tutar'));
  const kmRes = parseMeterCell(getRaw('km'), { required: false });
  const litreOk = litreNum !== null && litreNum > 0 && litreNum <= MAX_LITRE;
  const tutarOk = tutarNum !== null && tutarNum > 0 && tutarNum <= MAX_TUTAR;

  let neden_kodu = null;
  let neden_mesaj = null;
  if (rowTypeMismatch) {
    neden_kodu = 'TUR_UYUSMAZLIGI';
    neden_mesaj = schemaMismatch
      ? 'YAKIT moduna BAKIM şemalı CSV yüklendi; lütfen BAKIM sekmesini kullanın.'
      : `YAKIT aktarımında "${get('kayit_turu')}" türündeki satır kabul edilmez; satır sessizce yutulmadı.`;
  } else if (!plaka) {
    neden_kodu = 'GECERSIZ_PLAKA';
    neden_mesaj = 'Plaka alanı boş, formül içeriyor veya geçersiz.';
  } else if (tarihRes.error) {
    neden_kodu = tarihRes.error;
    neden_mesaj = tarihRes.error === 'GELECEK_TARIH' ? 'Gelecek tarihli yakıt kaydı girilemez.' : 'Geçersiz tarih formatı.';
  } else if (!litreOk) {
    neden_kodu = 'GECERSIZ_SAYI';
    neden_mesaj = 'Litre değeri geçerli bir pozitif sayı olmalıdır.';
  } else if (!tutarOk) {
    neden_kodu = 'GECERSIZ_SAYI';
    neden_mesaj = 'Tutar değeri geçerli bir pozitif sayı olmalıdır.';
  } else if (kmRes.error) {
    neden_kodu = 'GECERSIZ_SAYI';
    neden_mesaj = 'Sayaç (KM/SMH) değeri geçerli bir sayı olmalıdır.';
  }

  return {
    satir_no,
    plaka_ham: plakaHam,
    plaka,
    tarih: tarihRes.value,
    litre: litreOk ? litreNum : null,
    tutar: tutarOk ? tutarNum : null,
    km: kmRes.value,
    sayac: kmRes.value,
    yakit_tipi: yakitTipiSan.value,
    istasyon: istasyonSan.value,
    fatura_no: faturaSan.value,
    formul_notrlendi: formulaFields,
    neden_kodu,
    neden_mesaj,
  };
};

const parseFuelCsv = (csvText) => {
  const { headerCells, dataRecords } = extractCsvRecords(csvText);
  const colMap = {};
  headerCells.forEach((h, idx) => {
    const norm = normalizeHeaderKey(h);
    // 'istasyon' ve 'aciklama' ikisi birden varsa gerçek 'istasyon' sütunu önceliklidir
    if (norm === 'aciklama' && colMap.istasyon !== undefined) return;
    const canonical = HEADER_ALIASES[norm];
    if (canonical === 'istasyon' && norm !== 'aciklama') {
      colMap.istasyon = idx;
      return;
    }
    if (canonical && colMap[canonical] === undefined) colMap[canonical] = idx;
  });

  const eksik = REQUIRED_HEADERS.filter((k) => colMap[k] === undefined);
  if (eksik.length > 0) {
    if (colMap.bakim_sinyali !== undefined && colMap.plaka !== undefined && colMap.tarih !== undefined) {
      return dataRecords.map(({ satir_no, cells }) => parseRowFields(satir_no, cells, colMap, true));
    }
    throw createCsvError(400, 'CSV_MISSING_HEADERS', `Eksik zorunlu başlıklar: ${eksik.join(', ')}`, { eksik_basliklar: eksik });
  }

  return dataRecords.map(({ satir_no, cells }) => parseRowFields(satir_no, cells, colMap, false));
};

module.exports = { parseFuelCsv, normalizePlate, createCsvError };
