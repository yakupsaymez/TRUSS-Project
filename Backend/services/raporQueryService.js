const pool = require('../db');
const AppError = require('../utils/AppError');
const { serializeCsvHeader } = require('../utils/csvSerializer');
const {
  MAX_EXPORT_ROWS,
  CURSOR_BATCH_SIZE,
  STATEMENT_TIMEOUT_MS,
  ALLOWED_WO_DURUM,
  streamCursorCsvChunks,
  buildFiloPlan,
  buildHareketlerPlan,
  buildIsEmirleriPlan,
} = require('./raporCsvStreamService');
const {
  parseArsivDahil,
  getGenelOzet,
  getAylikHarcamaTrendi,
  getAracMaliyetDagilimi,
  getButceAnalizi,
  updateButceHedefiTx,
} = require('./raporSummaryHelpers');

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

const PLAN_BUILDERS = Object.freeze({
  'filo-maliyet': (actor, filters) => buildFiloPlan(actor, filters, FILO_COLS),
  hareketler: (actor, filters) => buildHareketlerPlan(actor, filters, HAREKET_COLS),
  'is-emirleri': (actor, filters) => buildIsEmirleriPlan(actor, filters, IS_EMRI_COLS),
});

const prepareCsvExportStream = async (actor, kind, filters = {}, options = {}) => {
  const builder = PLAN_BUILDERS[kind];
  if (!builder) throw new AppError(400, 'INVALID_EXPORT_PARAMS', 'Geçersiz CSV ihraç türü.');
  const plan = builder(actor, filters);
  const dbPool = options.dbPool || pool;
  const batchSize = Math.max(1, Math.min(5000, Number(options.batchSize) || CURSOR_BATCH_SIZE));

  const client = await dbPool.connect();
  let released = false;
  const close = async (commitOk = false) => {
    if (released) return;
    released = true;
    let destroyConn = false;
    try {
      await client.query(commitOk ? 'COMMIT' : 'ROLLBACK');
    } catch {
      destroyConn = true;
    }
    client.release(destroyConn);
  };

  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT_MS}'`);
    const capRes = await client.query(plan.countSql, [...plan.countParams, MAX_EXPORT_ROWS + 1]);
    const count = Number(capRes.rows[0]?.cnt || 0);
    if (count > MAX_EXPORT_ROWS) {
      await close(false);
      throw new AppError(
        422,
        'EXPORT_ROW_LIMIT_EXCEEDED',
        'İhraç satır sınırı (50.000) aşıldı; lütfen tarih aralığını daraltın.',
        { limit: MAX_EXPORT_ROWS }
      );
    }
    const ctx = plan.prepareContext ? await plan.prepareContext(client, count) : null;
    const headerLine = serializeCsvHeader(plan.columns);
    const iterateChunks = async function* (shouldStop) {
      let cleanEnd = false;
      try {
        if (count > 0) {
          yield* streamCursorCsvChunks(client, actor, {
            cursorName: 'truss_csv_export_cur',
            selectSql: plan.selectSql,
            params: plan.baseParams,
            columns: plan.columns,
            transformBatch: (rows) => plan.transformBatch(rows, ctx, count, batchSize),
            batchSize,
            shouldStop,
          });
        }
        cleanEnd = !shouldStop?.();
      } finally {
        await close(cleanEnd);
      }
    };
    return {
      filename: plan.filename,
      columns: plan.columns,
      headerLine,
      count,
      limit: MAX_EXPORT_ROWS,
      truncated: false,
      iterateChunks,
      close: () => close(false),
    };
  } catch (err) {
    await close(false);
    throw err;
  }
};

const collectCsvExport = async (actor, kind, filters = {}, options = {}) => {
  const session = await prepareCsvExportStream(actor, kind, filters, options);
  const parts = [`\uFEFF${session.headerLine}`];
  try {
    for await (const chunk of session.iterateChunks()) {
      if (chunk) parts.push(`\r\n${chunk}`);
    }
    return {
      filename: session.filename,
      csv: parts.join(''),
      count: session.count,
      limit: session.limit,
      truncated: session.truncated,
    };
  } finally {
    await session.close();
  }
};

const exportFiloMaliyetCsv = (actor, filters = {}, options = {}) => collectCsvExport(actor, 'filo-maliyet', filters, options);
const exportHareketlerCsv = (actor, filters = {}, options = {}) => collectCsvExport(actor, 'hareketler', filters, options);
const exportIsEmirleriCsv = (actor, filters = {}, options = {}) => collectCsvExport(actor, 'is-emirleri', filters, options);

module.exports = {
  MAX_EXPORT_ROWS,
  ALLOWED_WO_DURUM,
  parseArsivDahil,
  getGenelOzet,
  getAylikHarcamaTrendi,
  getAracMaliyetDagilimi,
  getButceAnalizi,
  updateButceHedefiTx,
  prepareCsvExportStream,
  exportFiloMaliyetCsv,
  exportHareketlerCsv,
  exportIsEmirleriCsv,
};
