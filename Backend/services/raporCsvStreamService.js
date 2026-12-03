const AppError = require('../utils/AppError');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { bugunTR, tarihStr } = require('../utils/dateUtils');
const { serializeCsvChunk } = require('../utils/csvSerializer');
const { buildUnifiedTcoCteQuery, mapTcoVehicleRow, computeAlertCountsForRow, scoreVehicle, sortTcoVehicles } = require('./tcoService');
const { parseArsivDahil, resolveActorHasFinance, ALLOWED_DONEM_GUN, DONEM_CODE_DAYS, resolveReportDateWindow } = require('./raporPeriodHelpers');

const MAX_EXPORT_ROWS = 50000;
const CURSOR_BATCH_SIZE = 2000;
const STATEMENT_TIMEOUT_MS = 15000;
const ALLOWED_TIPS = new Set(['TUMU', 'YAKIT', 'BAKIM']);
const ALLOWED_WO_DURUM = new Set(['TUMU', 'acik', 'serviste', 'tamamlandi', 'iptal']);
const SKOR_DURUM_TR = Object.freeze({ optimal: 'Optimal', izle: 'İzlenmeli', yenileme_adayi: 'Yenileme Adayı', yetersiz_veri: 'Yetersiz Veri' });
const WO_KAT_TR = Object.freeze({ ariza: 'Arıza', periyodik_bakim: 'Periyodik Bakım', lastik: 'Lastik', hasar: 'Hasar', diger: 'Diğer' });
const WO_ONC_TR = Object.freeze({ dusuk: 'Düşük', normal: 'Normal', yuksek: 'Yüksek', kritik: 'Kritik' });
const WO_DUR_TR = Object.freeze({ acik: 'Açık', serviste: 'Serviste', tamamlandi: 'Tamamlandı', iptal: 'İptal' });

const parseOptionalDate = (raw, field) => {
  if (raw === undefined || raw === null || raw === '') return null;
  const str = String(raw).trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(str) ? tarihStr(str) : null;
  const lbl = field === 'baslangic' ? 'başlangıç' : field === 'bitis' ? 'bitiş' : field;
  if (!parsed) throw new AppError(400, 'INVALID_EXPORT_PARAMS', `Geçersiz ${lbl} tarihi (YYYY-MM-DD beklenir).`);
  return parsed;
};

const parseCommonExportFilters = ({ baslangic, bitis, arac_id }) => {
  const start = parseOptionalDate(baslangic, 'baslangic');
  const end = parseOptionalDate(bitis, 'bitis');
  if (start && end && start > end) throw new AppError(422, 'INVALID_DATE_RANGE', 'Başlangıç tarihi bitiş tarihinden büyük olamaz.');
  let aracId = null;
  if (arac_id !== undefined && arac_id !== null && arac_id !== '') {
    const n = Number(arac_id);
    if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'INVALID_EXPORT_PARAMS', 'Geçersiz araç kimliği filtresi.');
    aracId = n;
  }
  return { start, end, aracId };
};

async function* streamCursorCsvChunks(client, actor, spec) {
  const { cursorName, selectSql, params, columns, transformBatch, batchSize = CURSOR_BATCH_SIZE, shouldStop } = spec;
  await client.query(`DECLARE ${cursorName} NO SCROLL CURSOR FOR ${selectSql}`, params);
  try {
    while (!shouldStop?.()) {
      const batch = await client.query(`FETCH ${batchSize} FROM ${cursorName}`);
      if (batch.rows.length === 0) break;
      const rows = transformBatch ? transformBatch(batch.rows, actor) : batch.rows;
      const chunk = serializeCsvChunk(columns, rows);
      if (chunk) yield chunk;
    }
  } finally {
    await client.query(`CLOSE ${cursorName}`).catch(() => null);
  }
}

const buildFiloPlan = (actor, filters, columns) => {
  const { start, end } = parseCommonExportFilters(filters);
  let rawPeriod = 90;
  if (filters.donem_gun !== undefined && filters.donem_gun !== null && filters.donem_gun !== '') {
    rawPeriod = Number(filters.donem_gun);
    if (!Number.isInteger(rawPeriod) || !ALLOWED_DONEM_GUN.has(rawPeriod)) {
      throw new AppError(400, 'INVALID_PERIOD', 'Dönem gün sayısı 30, 90, 180 veya 365 olmalıdır.');
    }
  } else if (filters.donem !== undefined && filters.donem !== null && filters.donem !== '') {
    const code = String(filters.donem).trim().toUpperCase();
    if (code !== 'OZEL' && code !== 'ÖZEL') {
      if (!DONEM_CODE_DAYS[code]) throw new AppError(400, 'INVALID_PERIOD', 'Geçersiz dönem parametresi.');
      rawPeriod = DONEM_CODE_DAYS[code];
    }
  }
  const arsivDahil = parseArsivDahil(filters.arsiv_dahil);
  const win = resolveReportDateWindow(
    { baslangic: start, bitis: end, donem_gun: start || end ? undefined : rawPeriod },
    { defaultDays: rawPeriod }
  );
  const access = buildVehicleAccessFilter(actor, 1);
  const arsivSql = arsivDahil ? '' : 'AND a.arsivlendi_mi = FALSE';
  const tcoSql = buildUnifiedTcoCteQuery(access.clause, access.params.length + 1, access.params.length + 2, arsivDahil);
  const baseParams = [...access.params, win.start, win.end];
  const bugun = bugunTR();
  const suffix = start || end ? `${win.start}-${win.end}` : `${rawPeriod}g-${bugun}`;

  return {
    filename: `filo-maliyet-${suffix}.csv`,
    columns,
    countParams: access.params,
    countSql: `SELECT COUNT(*)::int AS cnt FROM (SELECT 1 FROM araclar a WHERE (${access.clause}) ${arsivSql} LIMIT $${access.params.length + 1}) capped`,
    baseParams,
    selectSql: `SELECT * FROM (${tcoSql}) t ORDER BY (t.olcum_sayisi >= 2 AND t.donem_mesafe > 0) DESC, t.birim_maliyet DESC NULLS LAST, t.toplam_maliyet DESC, t.plaka ASC`,
    prepareContext: async (client, count) => {
      if (count === 0) return { donemButceHedefi: 0, kmOrt: null, smhOrt: null };
      const [orgRes, avgRes] = await Promise.all([
        actor?.org_id
          ? client.query('SELECT aylik_yakit_butcesi, aylik_bakim_butcesi FROM organizations WHERE org_id = $1 LIMIT 1', [actor.org_id])
          : Promise.resolve({ rows: [] }),
        client.query(
          `SELECT ROUND(AVG(t.birim_maliyet) FILTER (WHERE t.sayac_tipi <> 'SMH' AND t.birim_maliyet IS NOT NULL), 2)::numeric AS km_ort,
                  ROUND(AVG(t.birim_maliyet) FILTER (WHERE t.sayac_tipi = 'SMH' AND t.birim_maliyet IS NOT NULL), 2)::numeric AS smh_ort
           FROM (${tcoSql}) t`,
          baseParams
        ),
      ]);
      const aylik = (Number(orgRes.rows[0]?.aylik_yakit_butcesi) || 0) + (Number(orgRes.rows[0]?.aylik_bakim_butcesi) || 0);
      const donemButceHedefi = Math.round(aylik * (Math.max(1, win.donemGun) / 30) * 100) / 100;
      const kmOrt = avgRes.rows[0]?.km_ort != null ? Number(avgRes.rows[0].km_ort) : null;
      const smhOrt = avgRes.rows[0]?.smh_ort != null ? Number(avgRes.rows[0].smh_ort) : null;
      return { donemButceHedefi, kmOrt, smhOrt };
    },
    transformBatch: (rows, ctx, totalCount, batchSize) => {
      const scored = rows.map((row) => {
        const base = mapTcoVehicleRow(row, ctx.donemButceHedefi);
        return scoreVehicle(base, base.sayac_tipi === 'SMH' ? ctx.smhOrt : ctx.kmOrt, computeAlertCountsForRow(row, bugun));
      });
      if (totalCount <= batchSize) scored.sort(sortTcoVehicles);
      return scored.map((r) => ({
        ...r,
        skor_durum: SKOR_DURUM_TR[r.skor_durum] || r.skor_durum,
        veri_yeterli_text: r.veri_yeterli ? 'Evet' : 'Hayır',
        nedenler_text: Array.isArray(r.nedenler) ? r.nedenler.join(' | ') : '',
      }));
    },
  };
};

const buildHareketlerPlan = (actor, filters, columns) => {
  const tip = filters.tip === undefined || filters.tip === null || filters.tip === '' ? 'TUMU' : String(filters.tip).trim().toUpperCase();
  if (!ALLOWED_TIPS.has(tip)) throw new AppError(400, 'INVALID_EXPORT_PARAMS', 'Kayıt türü filtresi Tüm Kayıtlar, Yakıt veya Bakım olmalıdır.');
  const { start, end, aracId } = parseCommonExportFilters(filters);
  const arsivDahil = parseArsivDahil(filters.arsiv_dahil);
  const hasFin = resolveActorHasFinance(actor);
  const access = buildVehicleAccessFilter(actor, 1);
  const params = [...access.params];
  const vehConds = [`(${access.clause})`];
  if (!arsivDahil) vehConds.push('a.arsivlendi_mi = FALSE');
  if (aracId) { params.push(aracId); vehConds.push(`a.arac_id = $${params.length}`); }
  const startIdx = start ? params.push(start) : null;
  const endIdx = end ? params.push(end) : null;
  const dateCond = (col) => [startIdx ? `${col} >= $${startIdx}::date` : '', endIdx ? `${col} <= $${endIdx}::date` : ''].filter(Boolean).join(' AND ');
  const yDate = dateCond('y.tarih');
  const bDate = dateCond('b.tarih');
  const vWhere = vehConds.join(' AND ');

  const yakitSql = `SELECT 'YAKIT'::text AS kayit_tipi, y.yakit_id AS kayit_id, a.plaka,
    CONCAT_WS(' ', a.marka, a.model) AS marka_model, a.sayac_tipi, y.tarih::text AS tarih,
    y.km, y.yakit_tipi AS islem_detayi, y.litre, y.tutar, y.fatura_no, y.notlar
    FROM araclar a CROSS JOIN LATERAL (SELECT * FROM yakitlar y WHERE y.arac_id = a.arac_id ${yDate ? `AND ${yDate}` : ''} OFFSET 0) y WHERE ${vWhere}`;
  const bakimSql = `SELECT 'BAKIM'::text AS kayit_tipi, b.bakim_id AS kayit_id, a.plaka,
    CONCAT_WS(' ', a.marka, a.model) AS marka_model, a.sayac_tipi, b.tarih::text AS tarih,
    b.km, b.bakim_tipi AS islem_detayi, NULL::numeric AS litre, b.maliyet AS tutar, b.fatura_no, b.notlar
    FROM araclar a CROSS JOIN LATERAL (SELECT * FROM bakimlar b WHERE b.arac_id = a.arac_id ${bDate ? `AND ${bDate}` : ''} OFFSET 0) b WHERE ${vWhere}`;
  const bodySql = tip === 'YAKIT' ? yakitSql : tip === 'BAKIM' ? bakimSql : `${yakitSql} UNION ALL ${bakimSql}`;

  return {
    filename: `hareketler-${bugunTR()}.csv`,
    columns,
    countParams: params,
    countSql: `SELECT COUNT(*)::int AS cnt FROM (SELECT 1 FROM (${bodySql}) c LIMIT $${params.length + 1}) capped`,
    baseParams: params,
    selectSql: `SELECT * FROM (${bodySql}) h ORDER BY tarih DESC, km DESC NULLS LAST, kayit_tipi ASC, kayit_id DESC`,
    transformBatch: (rows) => (hasFin ? rows : rows.map((r) => ({ ...r, tutar: null }))),
  };
};

const buildIsEmirleriPlan = (actor, filters, columns) => {
  const durum = filters.durum === undefined || filters.durum === null || filters.durum === '' ? 'TUMU' : String(filters.durum).trim();
  if (!ALLOWED_WO_DURUM.has(durum)) throw new AppError(400, 'INVALID_EXPORT_PARAMS', 'Geçersiz durum filtresi.');
  const { start, end, aracId } = parseCommonExportFilters(filters);
  const arsivDahil = parseArsivDahil(filters.arsiv_dahil);
  const hasFin = resolveActorHasFinance(actor);
  const access = buildVehicleAccessFilter(actor, 1);
  const params = [...access.params];
  const conds = [`(${access.clause})`];
  if (actor?.org_id) { params.push(Number(actor.org_id)); conds.push(`ie.org_id = $${params.length}`); }
  if (!arsivDahil) conds.push('a.arsivlendi_mi = FALSE');
  if (aracId) { params.push(aracId); conds.push(`ie.arac_id = $${params.length}`); }
  if (durum !== 'TUMU') { params.push(durum); conds.push(`ie.durum = $${params.length}`); }
  if (start) { params.push(start); conds.push(`ie.olusturma_tarihi >= ($${params.length}::timestamp AT TIME ZONE 'Europe/Istanbul')`); }
  if (end) { params.push(end); conds.push(`ie.olusturma_tarihi < (($${params.length}::timestamp + INTERVAL '1 day') AT TIME ZONE 'Europe/Istanbul')`); }
  const whereSql = conds.join(' AND ');

  return {
    filename: `is-emirleri-${bugunTR()}.csv`,
    columns,
    countParams: params,
    countSql: `SELECT COUNT(*)::int AS cnt FROM (SELECT 1 FROM is_emirleri ie INNER JOIN araclar a ON a.arac_id = ie.arac_id WHERE ${whereSql} LIMIT $${params.length + 1}) capped`,
    baseParams: params,
    selectSql: `SELECT ie.is_emri_id, a.plaka, CONCAT_WS(' ', a.marka, a.model) AS marka_model,
      ie.baslik, ie.kategori, ie.oncelik, ie.durum, ie.servis_adi,
      ie.bildirilen_sayac, ie.tahmini_maliyet, ie.gerceklesen_maliyet,
      ie.planlanan_tarih::text AS planlanan_tarih,
      TO_CHAR(ie.olusturma_tarihi AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS olusturma_tarihi,
      TO_CHAR(ie.kapanis_tarihi AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS kapanis_tarihi,
      au.ad_soyad AS acan_ad_soyad, ou.ad_soyad AS onaylayan_ad_soyad, ie.red_iptal_nedeni
      FROM is_emirleri ie INNER JOIN araclar a ON a.arac_id = ie.arac_id
      LEFT JOIN users au ON au.user_id = ie.acan_user_id LEFT JOIN users ou ON ou.user_id = ie.onaylayan_user_id
      WHERE ${whereSql} ORDER BY ie.olusturma_tarihi DESC, ie.is_emri_id DESC`,
    transformBatch: (rows) => rows.map((r) => ({
      ...r,
      kategori: WO_KAT_TR[r.kategori] || r.kategori,
      oncelik: WO_ONC_TR[r.oncelik] || r.oncelik,
      durum: WO_DUR_TR[r.durum] || r.durum,
      ...(hasFin ? {} : { tahmini_maliyet: null, gerceklesen_maliyet: null }),
    })),
  };
};

module.exports = {
  MAX_EXPORT_ROWS, CURSOR_BATCH_SIZE, STATEMENT_TIMEOUT_MS, ALLOWED_TIPS, ALLOWED_WO_DURUM,
  parseCommonExportFilters, streamCursorCsvChunks, buildFiloPlan, buildHareketlerPlan, buildIsEmirleriPlan,
};
