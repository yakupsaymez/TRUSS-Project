const pool = require('../db');
const AppError = require('../utils/AppError');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { bugunTR, tarihStr } = require('../utils/dateUtils');
const { computeTcoAnalysis } = require('./tcoService');
const { serializeCsv } = require('../utils/csvSerializer');
const { resolveActorHasFinance, ALLOWED_DONEM_GUN, DONEM_CODE_DAYS } = require('./raporPeriodHelpers');
const {
  parseArsivDahil,
  getGenelOzet,
  getAylikHarcamaTrendi,
  getAracMaliyetDagilimi,
  getButceAnalizi,
  updateButceHedefiTx,
} = require('./raporSummaryHelpers');

const MAX_EXPORT_ROWS = 10000;
const ALLOWED_TIPS = new Set(['TUMU', 'YAKIT', 'BAKIM']);
const ALLOWED_WO_DURUM = new Set(['TUMU', 'acik', 'serviste', 'tamamlandi', 'iptal']);

const toCols = (defs) => defs.map(([header, key, type]) => ({ header, key, type }));

const FILO_COLS = toCols([
  ['Plaka', 'plaka', 'string'], ['Kategori', 'kategori', 'string'], ['Marka / Model', 'marka_model', 'string'],
  ['Sayaç Tipi', 'sayac_tipi', 'string'], ['Birim Maliyet Birimi', 'birim_etiket', 'string'],
  ['Veri Yeterli', 'veri_yeterli_text', 'string'], ['Yakıt Maliyeti (TL)', 'yakit_maliyet', 'number'],
  ['Bakım Maliyeti (TL)', 'bakim_maliyet', 'number'], ['Parça Maliyeti (TL)', 'parca_maliyet', 'number'],
  ['Toplam Maliyet (TL)', 'toplam_maliyet', 'number'], ['Toplam Yakıt (L)', 'toplam_litre', 'number'],
  ['Dönem Mesafe', 'donem_mesafe', 'number'], ['Birim Maliyet', 'birim_maliyet', 'number'],
  ['Ort. Tüketim', 'ort_tuketim', 'number'], ['Filo Sapma (%)', 'filo_sapma_yuzde', 'number'],
  ['Verimlilik Skoru', 'verimlilik_skoru', 'number'], ['Skor Durumu', 'skor_durum', 'string'],
  ['Değerlendirme Nedenleri', 'nedenler_text', 'string'],
]);

const HAREKET_COLS = toCols([
  ['Kayıt Tipi', 'kayit_tipi', 'string'], ['Kayıt ID', 'kayit_id', 'number'], ['Plaka', 'plaka', 'string'],
  ['Marka / Model', 'marka_model', 'string'], ['Sayaç Tipi', 'sayac_tipi', 'string'], ['Tarih', 'tarih', 'string'],
  ['Sayaç', 'km', 'number'], ['İşlem / Yakıt Tipi', 'islem_detayi', 'string'], ['Litre', 'litre', 'number'],
  ['Tutar (TL)', 'tutar', 'number'], ['Fatura No', 'fatura_no', 'string'], ['Notlar', 'notlar', 'string'],
]);

const IS_EMRI_COLS = toCols([
  ['İş Emri ID', 'is_emri_id', 'number'], ['Plaka', 'plaka', 'string'], ['Marka / Model', 'marka_model', 'string'],
  ['Başlık', 'baslik', 'string'], ['Kategori', 'kategori', 'string'], ['Öncelik', 'oncelik', 'string'],
  ['Durum', 'durum', 'string'], ['Servis Adı', 'servis_adi', 'string'], ['Bildirilen Sayaç', 'bildirilen_sayac', 'number'],
  ['Tahmini Maliyet (TL)', 'tahmini_maliyet', 'number'], ['Gerçekleşen Maliyet (TL)', 'gerceklesen_maliyet', 'number'], ['Planlanan Tarih', 'planlanan_tarih', 'string'],
  ['Oluşturma Tarihi', 'olusturma_tarihi', 'string'], ['Kapanış Tarihi', 'kapanis_tarihi', 'string'], ['Açan Kullanıcı', 'acan_ad_soyad', 'string'],
  ['Onaylayan Kullanıcı', 'onaylayan_ad_soyad', 'string'], ['Red / İptal Nedeni', 'red_iptal_nedeni', 'string'],
]);

const parseOptionalDate = (raw, field) => {
  if (raw === undefined || raw === null || raw === '') return null;
  const str = String(raw).trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(str) ? tarihStr(str) : null;
  if (!parsed) throw new AppError(400, 'INVALID_EXPORT_PARAMS', `Geçersiz ${field} tarihi (YYYY-MM-DD beklenir).`);
  return parsed;
};

const parseCommonExportFilters = ({ baslangic, bitis, arac_id }) => {
  const start = parseOptionalDate(baslangic, 'baslangic');
  const end = parseOptionalDate(bitis, 'bitis');
  if (start && end && start > end) {
    throw new AppError(422, 'INVALID_DATE_RANGE', 'Başlangıç tarihi bitiş tarihinden büyük olamaz.');
  }
  let aracId = null;
  if (arac_id !== undefined && arac_id !== null && arac_id !== '') {
    const n = Number(arac_id);
    if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'INVALID_EXPORT_PARAMS', 'Geçersiz arac_id parametresi.');
    aracId = n;
  }
  return { start, end, aracId };
};

const buildCsvPayload = (filename, columns, allRows) => {
  const truncated = allRows.length > MAX_EXPORT_ROWS;
  const rows = truncated ? allRows.slice(0, MAX_EXPORT_ROWS) : allRows;
  return { filename, csv: serializeCsv(columns, rows), count: rows.length, limit: MAX_EXPORT_ROWS, truncated };
};

const exportFiloMaliyetCsv = async (actor, filters = {}) => {
  const { start, end } = parseCommonExportFilters(filters);
  let rawPeriod = 90;
  if (filters.donem_gun !== undefined && filters.donem_gun !== null && filters.donem_gun !== '') {
    rawPeriod = Number(filters.donem_gun);
    if (!Number.isInteger(rawPeriod) || !ALLOWED_DONEM_GUN.has(rawPeriod)) {
      throw new AppError(400, 'INVALID_PERIOD', 'donem_gun 30, 90, 180 veya 365 olmalıdır.');
    }
  } else if (filters.donem !== undefined && filters.donem !== null && filters.donem !== '') {
    const code = String(filters.donem).trim().toUpperCase();
    if (code !== 'OZEL' && code !== 'ÖZEL') {
      if (!DONEM_CODE_DAYS[code]) throw new AppError(400, 'INVALID_PERIOD', 'Geçersiz dönem parametresi.');
      rawPeriod = DONEM_CODE_DAYS[code];
    }
  }
  const analysis = await computeTcoAnalysis(actor, rawPeriod, {
    arsivDahil: parseArsivDahil(filters.arsiv_dahil),
    baslangic: start,
    bitis: end,
  });
  const mapped = (analysis.araclar || []).map((r) => ({
    ...r,
    veri_yeterli_text: r.veri_yeterli ? 'Evet' : 'Hayır',
    nedenler_text: Array.isArray(r.nedenler) ? r.nedenler.join(' | ') : '',
  }));
  const suffix = start || end ? `${analysis.baslangic}-${analysis.bitis}` : `${rawPeriod}g-${bugunTR()}`;
  return buildCsvPayload(`filo-maliyet-${suffix}.csv`, FILO_COLS, mapped);
};

const exportHareketlerCsv = async (actor, filters = {}) => {
  const tip = filters.tip === undefined || filters.tip === null || filters.tip === ''
    ? 'TUMU' : String(filters.tip).trim().toUpperCase();
  if (!ALLOWED_TIPS.has(tip)) throw new AppError(400, 'INVALID_EXPORT_PARAMS', 'tip TUMU, YAKIT veya BAKIM olmalıdır.');
  const { start, end, aracId } = parseCommonExportFilters(filters);
  const arsivDahil = parseArsivDahil(filters.arsiv_dahil);
  const hasFin = resolveActorHasFinance(actor);
  const access = buildVehicleAccessFilter(actor, 1);
  const params = [...access.params];
  const aracIdx = aracId ? params.push(aracId) : null;
  const startIdx = start ? params.push(start) : null;
  const endIdx = end ? params.push(end) : null;
  const buildConds = (alias) => {
    const conds = [`(${access.clause})`];
    if (!arsivDahil) conds.push('a.arsivlendi_mi = FALSE');
    if (aracIdx) conds.push(`${alias}.arac_id = $${aracIdx}`);
    if (startIdx) conds.push(`${alias}.tarih >= $${startIdx}`);
    if (endIdx) conds.push(`${alias}.tarih <= $${endIdx}`);
    return conds.join(' AND ');
  };
  const yakitSql = `SELECT 'YAKIT'::text AS kayit_tipi, y.yakit_id AS kayit_id, a.plaka,
    CONCAT_WS(' ', a.marka, a.model) AS marka_model, a.sayac_tipi, y.tarih::text AS tarih,
    y.km, y.yakit_tipi AS islem_detayi, y.litre, y.tutar, y.fatura_no, y.notlar
    FROM yakitlar y INNER JOIN araclar a ON a.arac_id = y.arac_id WHERE ${buildConds('y')}`;
  const bakimSql = `SELECT 'BAKIM'::text AS kayit_tipi, b.bakim_id AS kayit_id, a.plaka,
    CONCAT_WS(' ', a.marka, a.model) AS marka_model, a.sayac_tipi, b.tarih::text AS tarih,
    b.km, b.bakim_tipi AS islem_detayi, NULL::numeric AS litre, b.maliyet AS tutar, b.fatura_no, b.notlar
    FROM bakimlar b INNER JOIN araclar a ON a.arac_id = b.arac_id WHERE ${buildConds('b')}`;
  const bodySql = tip === 'YAKIT' ? yakitSql : tip === 'BAKIM' ? bakimSql : `${yakitSql} UNION ALL ${bakimSql}`;
  params.push(MAX_EXPORT_ROWS + 1);
  const res = await pool.query(
    `SELECT * FROM (${bodySql}) h ORDER BY tarih DESC, km DESC NULLS LAST, kayit_tipi ASC, kayit_id DESC LIMIT $${params.length}`,
    params
  );
  const rows = hasFin ? res.rows : res.rows.map((r) => ({ ...r, tutar: null }));
  return buildCsvPayload(`hareketler-${bugunTR()}.csv`, HAREKET_COLS, rows);
};

const exportIsEmirleriCsv = async (actor, filters = {}) => {
  const durum = filters.durum === undefined || filters.durum === null || filters.durum === ''
    ? 'TUMU' : String(filters.durum).trim();
  if (!ALLOWED_WO_DURUM.has(durum)) throw new AppError(400, 'INVALID_EXPORT_PARAMS', 'Geçersiz durum filtresi.');
  const { start, end, aracId } = parseCommonExportFilters(filters);
  const arsivDahil = parseArsivDahil(filters.arsiv_dahil);
  const hasFin = resolveActorHasFinance(actor);
  const access = buildVehicleAccessFilter(actor, 1);
  const params = [...access.params];
  const conds = [`(${access.clause})`];
  if (!arsivDahil) conds.push('a.arsivlendi_mi = FALSE');
  if (aracId) { params.push(aracId); conds.push(`ie.arac_id = $${params.length}`); }
  if (durum !== 'TUMU') { params.push(durum); conds.push(`ie.durum = $${params.length}`); }
  if (start) { params.push(start); conds.push(`ie.olusturma_tarihi >= ($${params.length}::text || ' 00:00:00+03')::timestamptz`); }
  if (end) { params.push(end); conds.push(`ie.olusturma_tarihi < (($${params.length}::date + 1)::text || ' 00:00:00+03')::timestamptz`); }
  params.push(MAX_EXPORT_ROWS + 1);
  const res = await pool.query(
    `SELECT ie.is_emri_id, a.plaka, CONCAT_WS(' ', a.marka, a.model) AS marka_model,
            ie.baslik, ie.kategori, ie.oncelik, ie.durum, ie.servis_adi,
            ie.bildirilen_sayac, ie.tahmini_maliyet, ie.gerceklesen_maliyet,
            ie.planlanan_tarih::text AS planlanan_tarih,
            TO_CHAR(ie.olusturma_tarihi AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS olusturma_tarihi,
            TO_CHAR(ie.kapanis_tarihi AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS kapanis_tarihi,
            au.ad_soyad AS acan_ad_soyad, ou.ad_soyad AS onaylayan_ad_soyad, ie.red_iptal_nedeni
     FROM is_emirleri ie
     INNER JOIN araclar a ON a.arac_id = ie.arac_id
     LEFT JOIN users au ON au.user_id = ie.acan_user_id
     LEFT JOIN users ou ON ou.user_id = ie.onaylayan_user_id
     WHERE ${conds.join(' AND ')}
     ORDER BY ie.olusturma_tarihi DESC, ie.is_emri_id DESC
     LIMIT $${params.length}`,
    params
  );
  const rows = hasFin ? res.rows : res.rows.map((r) => ({ ...r, tahmini_maliyet: null, gerceklesen_maliyet: null }));
  return buildCsvPayload(`is-emirleri-${bugunTR()}.csv`, IS_EMRI_COLS, rows);
};

module.exports = {
  MAX_EXPORT_ROWS, ALLOWED_WO_DURUM, parseArsivDahil,
  getGenelOzet, getAylikHarcamaTrendi, getAracMaliyetDagilimi,
  getButceAnalizi, updateButceHedefiTx, exportFiloMaliyetCsv, exportHareketlerCsv, exportIsEmirleriCsv,
};
