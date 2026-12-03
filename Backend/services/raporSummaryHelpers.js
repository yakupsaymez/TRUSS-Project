const pool = require('../db');
const AppError = require('../utils/AppError');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { parseArsivDahil, safePct, resolveReportDateWindow } = require('./raporPeriodHelpers');
const { getButceAnalizi: getButceAnaliziCore, updateOrgBudgetTx } = require('./butceService');

const buildTrendSelectSql = (monthsCte, clause, arsivSql, yDateSql, bDateSql, kDateSql) => `
  WITH ${monthsCte},
  erisebilir AS NOT MATERIALIZED (
    SELECT a.arac_id, a.sayac_tipi FROM araclar a WHERE (${clause}) ${arsivSql}
  ),
  yakit_aylik AS (
    SELECT TO_CHAR(date_trunc('month', y.tarih), 'YYYY-MM') AS ay,
           ROUND(COALESCE(SUM(y.tutar), 0), 2)::numeric AS toplam_yakit,
           ROUND(COALESCE(SUM(y.litre), 0), 2)::numeric AS toplam_litre,
           ROUND(COALESCE(SUM(y.tutar) FILTER (WHERE y.sayac_tipi <> 'SMH'), 0), 2)::numeric AS km_yakit,
           ROUND(COALESCE(SUM(y.litre) FILTER (WHERE y.sayac_tipi <> 'SMH'), 0), 2)::numeric AS km_litre,
           ROUND(COALESCE(SUM(y.tutar) FILTER (WHERE y.sayac_tipi = 'SMH'), 0), 2)::numeric AS smh_yakit,
           ROUND(COALESCE(SUM(y.litre) FILTER (WHERE y.sayac_tipi = 'SMH'), 0), 2)::numeric AS smh_litre
    FROM erisebilir ea
    CROSS JOIN LATERAL (
      SELECT y2.tarih, y2.tutar, y2.litre, ea.sayac_tipi
      FROM yakitlar y2 WHERE y2.arac_id = ea.arac_id AND ${yDateSql} OFFSET 0
    ) y
    GROUP BY 1
  ),
  bakim_aylik AS (
    SELECT TO_CHAR(date_trunc('month', b.tarih), 'YYYY-MM') AS ay,
           ROUND(COALESCE(SUM(b.maliyet), 0), 2)::numeric AS toplam_bakim,
           ROUND(COALESCE(SUM(b.maliyet) FILTER (WHERE b.sayac_tipi <> 'SMH'), 0), 2)::numeric AS km_bakim,
           ROUND(COALESCE(SUM(b.maliyet) FILTER (WHERE b.sayac_tipi = 'SMH'), 0), 2)::numeric AS smh_bakim
    FROM erisebilir ea
    CROSS JOIN LATERAL (
      SELECT b2.tarih, b2.maliyet, ea.sayac_tipi
      FROM bakimlar b2 WHERE b2.arac_id = ea.arac_id AND ${bDateSql} OFFSET 0
    ) b
    GROUP BY 1
  ),
  sayac_noktalari AS (
    SELECT ea.arac_id, ea.sayac_tipi, nokta.tarih,
           ROUND(GREATEST(0, nokta.deger - LAG(nokta.deger) OVER (PARTITION BY ea.arac_id ORDER BY nokta.tarih ASC, nokta.deger ASC)), 1)::numeric AS delta
    FROM erisebilir ea
    CROSS JOIN LATERAL (
      SELECT y3.tarih::date AS tarih, y3.km::numeric AS deger FROM yakitlar y3 WHERE y3.arac_id = ea.arac_id AND y3.km IS NOT NULL AND y3.km > 0
      UNION ALL
      SELECT b3.tarih::date AS tarih, b3.km::numeric AS deger FROM bakimlar b3 WHERE b3.arac_id = ea.arac_id AND b3.km IS NOT NULL AND b3.km > 0
      UNION ALL
      SELECT so3.okuma_tarihi::date AS tarih, so3.sayac_degeri::numeric AS deger FROM sayac_okumalari so3 WHERE so3.arac_id = ea.arac_id AND so3.sayac_degeri IS NOT NULL AND so3.sayac_degeri > 0
    ) nokta
  ),
  kullanim_aylik AS (
    SELECT TO_CHAR(date_trunc('month', sn.tarih), 'YYYY-MM') AS ay,
           ROUND(COALESCE(SUM(sn.delta) FILTER (WHERE sn.sayac_tipi <> 'SMH'), 0), 1)::numeric AS km_kullanim,
           ROUND(COALESCE(SUM(sn.delta) FILTER (WHERE sn.sayac_tipi = 'SMH'), 0), 1)::numeric AS smh_kullanim
    FROM sayac_noktalari sn
    WHERE ${kDateSql}
    GROUP BY 1
  )
  SELECT m.ay,
         COALESCE(y.toplam_yakit, 0)::numeric AS toplam_yakit,
         COALESCE(y.toplam_litre, 0)::numeric AS toplam_litre,
         COALESCE(b.toplam_bakim, 0)::numeric AS toplam_bakim,
         ROUND(COALESCE(y.toplam_yakit, 0) + COALESCE(b.toplam_bakim, 0), 2)::numeric AS toplam_harcama,
         COALESCE(y.km_yakit, 0)::numeric AS km_yakit,
         COALESCE(b.km_bakim, 0)::numeric AS km_bakim,
         COALESCE(y.km_litre, 0)::numeric AS km_litre,
         COALESCE(k.km_kullanim, 0)::numeric AS km_kullanim,
         COALESCE(y.smh_yakit, 0)::numeric AS smh_yakit,
         COALESCE(b.smh_bakim, 0)::numeric AS smh_bakim,
         COALESCE(y.smh_litre, 0)::numeric AS smh_litre,
         COALESCE(k.smh_kullanim, 0)::numeric AS smh_kullanim
  FROM months m
  LEFT JOIN yakit_aylik y ON y.ay = m.ay
  LEFT JOIN bakim_aylik b ON b.ay = m.ay
  LEFT JOIN kullanim_aylik k ON k.ay = m.ay
  ORDER BY m.ay ASC`;

const queryAylikTrend = async (actor, { monthsCount = 6, arsivDahil = false, baslangic = null, bitis = null } = {}, db = pool) => {
  const { clause, params } = buildVehicleAccessFilter(actor, 1);
  const arsivSql = arsivDahil ? '' : 'AND a.arsivlendi_mi = FALSE';
  if (baslangic && bitis) {
    const sIdx = params.length + 1;
    const eIdx = sIdx + 1;
    const sql = buildTrendSelectSql(
      `months AS (SELECT TO_CHAR(gs, 'YYYY-MM') AS ay FROM generate_series(date_trunc('month', $${sIdx}::date), date_trunc('month', $${eIdx}::date), interval '1 month') AS gs)`,
      clause, arsivSql,
      `y2.tarih >= $${sIdx}::date AND y2.tarih <= $${eIdx}::date`,
      `b2.tarih >= $${sIdx}::date AND b2.tarih <= $${eIdx}::date`,
      `sn.tarih >= $${sIdx}::date AND sn.tarih <= $${eIdx}::date`
    );
    return (await db.query(sql, [...params, baslangic, bitis])).rows;
  }
  const safeMonths = Math.min(36, Math.max(1, Number(monthsCount) || 6));
  const lookback = safeMonths - 1;
  const lbIdx = params.length + 1;
  const cutoff = `date_trunc('month', (NOW() AT TIME ZONE 'Europe/Istanbul')::date - ($${lbIdx} || ' months')::interval)::date`;
  const sql = buildTrendSelectSql(
    `months AS (SELECT TO_CHAR(date_trunc('month', (NOW() AT TIME ZONE 'Europe/Istanbul')::date - (n || ' months')::interval), 'YYYY-MM') AS ay FROM generate_series(0, $${lbIdx}::int) AS n)`,
    clause, arsivSql, `y2.tarih >= ${cutoff}`, `b2.tarih >= ${cutoff}`, `sn.tarih >= ${cutoff}`
  );
  return (await db.query(sql, [...params, lookback])).rows;
};

const getGenelOzet = async (actor, queryParams = {}, db = pool) => {
  const arsivDahil = parseArsivDahil(queryParams?.arsiv_dahil);
  const win = resolveReportDateWindow(queryParams, { defaultDays: null });
  const arsivSql = arsivDahil ? '' : 'AND a.arsivlendi_mi = FALSE';
  const { clause, params } = buildVehicleAccessFilter(actor, 1);
  const qParams = [...params];
  let yF = '', bF = '', soF = '';
  if (win.hasDateFilter) {
    const sIdx = qParams.push(win.start), eIdx = qParams.push(win.end);
    yF = `AND y.tarih >= $${sIdx}::date AND y.tarih <= $${eIdx}::date`;
    bF = `AND b.tarih >= $${sIdx}::date AND b.tarih <= $${eIdx}::date`;
    soF = `AND so.okuma_tarihi >= $${sIdx}::date AND so.okuma_tarihi <= $${eIdx}::date`;
  }
  const query = `
    WITH kullanici_araclari AS (
      SELECT a.arac_id, CASE WHEN a.sayac_tipi = 'SMH' THEN 'SMH' ELSE 'KM' END AS havuz_tipi, a.arsivlendi_mi,
        GREATEST(COALESCE(CASE WHEN a.sayac_tipi = 'SMH' THEN a.guncel_calisma_saati ELSE a.guncel_km END, 0),
          COALESCE(ba.tum_max_km, 0), COALESCE(ya.tum_max_km, 0), COALESCE(oa.tum_max_km, 0)) AS guncel_km,
        COALESCE(ya.yakit_tutar, 0) AS yakit_tutar, COALESCE(ya.litre, 0) AS litre,
        COALESCE(ba.bakim_tutar, 0) AS bakim_tutar, COALESCE(ba.bakim_adedi, 0)::int AS bakim_adedi,
        CASE WHEN (ya.cnt + ba.cnt + oa.cnt) >= 2 AND GREATEST(ya.max_v, ba.max_v, oa.max_v) > LEAST(ya.min_v, ba.min_v, oa.min_v)
             THEN (GREATEST(ya.max_v, ba.max_v, oa.max_v) - LEAST(ya.min_v, ba.min_v, oa.min_v))::numeric ELSE 0::numeric END AS kullanim
      FROM araclar a
      LEFT JOIN LATERAL (
        SELECT MAX(y.km) AS tum_max_km, COALESCE(SUM(y.tutar) FILTER (WHERE TRUE ${yF}), 0) AS yakit_tutar,
               COALESCE(SUM(y.litre) FILTER (WHERE TRUE ${yF}), 0) AS litre,
               COUNT(*) FILTER (WHERE y.km IS NOT NULL AND y.km > 0 ${yF})::int AS cnt,
               MIN(y.km) FILTER (WHERE y.km IS NOT NULL AND y.km > 0 ${yF}) AS min_v,
               MAX(y.km) FILTER (WHERE y.km IS NOT NULL AND y.km > 0 ${yF}) AS max_v
        FROM yakitlar y WHERE y.arac_id = a.arac_id
      ) ya ON TRUE
      LEFT JOIN LATERAL (
        SELECT MAX(b.km) AS tum_max_km, COALESCE(SUM(b.maliyet) FILTER (WHERE TRUE ${bF}), 0) AS bakim_tutar,
               COUNT(b.bakim_id) FILTER (WHERE TRUE ${bF})::int AS bakim_adedi,
               COUNT(*) FILTER (WHERE b.km IS NOT NULL AND b.km > 0 ${bF})::int AS cnt,
               MIN(b.km) FILTER (WHERE b.km IS NOT NULL AND b.km > 0 ${bF}) AS min_v,
               MAX(b.km) FILTER (WHERE b.km IS NOT NULL AND b.km > 0 ${bF}) AS max_v
        FROM bakimlar b WHERE b.arac_id = a.arac_id
      ) ba ON TRUE
      LEFT JOIN LATERAL (
        SELECT MAX(so.sayac_degeri) AS tum_max_km,
               COUNT(*) FILTER (WHERE so.sayac_degeri IS NOT NULL AND so.sayac_degeri > 0 ${soF})::int AS cnt,
               MIN(so.sayac_degeri) FILTER (WHERE so.sayac_degeri IS NOT NULL AND so.sayac_degeri > 0 ${soF}) AS min_v,
               MAX(so.sayac_degeri) FILTER (WHERE so.sayac_degeri IS NOT NULL AND so.sayac_degeri > 0 ${soF}) AS max_v
        FROM sayac_okumalari so WHERE so.arac_id = a.arac_id
      ) oa ON TRUE
      WHERE (${clause}) ${arsivSql}
    ),
    havuz_ozet AS (
      SELECT ka.havuz_tipi, COUNT(*)::int AS arac_sayisi,
        ROUND(COALESCE(SUM(ka.yakit_tutar), 0), 2)::numeric AS yakit_gideri,
        ROUND(COALESCE(SUM(ka.bakim_tutar), 0), 2)::numeric AS bakim_gideri,
        ROUND(COALESCE(SUM(ka.yakit_tutar + ka.bakim_tutar), 0), 2)::numeric AS toplam_gider,
        ROUND(COALESCE(SUM(ka.litre), 0), 2)::numeric AS toplam_litre,
        COALESCE(SUM(ka.bakim_adedi), 0)::int AS bakim_sayisi,
        ROUND(COALESCE(SUM(ka.kullanim), 0), 1)::numeric AS toplam_kullanim
      FROM kullanici_araclari ka
      GROUP BY ka.havuz_tipi
    ),
    parca_uyari AS (
      SELECT COALESCE(SUM(pu.c), 0)::int AS yaklasan_parca_sayisi
      FROM kullanici_araclari ka
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS c FROM parca_takip p
        WHERE p.arac_id = ka.arac_id AND p.degisim_araligi_km IS NOT NULL AND p.degisim_araligi_km > 0
          AND ROUND(((COALESCE(p.son_degisim_km, 0) + p.degisim_araligi_km) - GREATEST(ka.guncel_km, COALESCE(p.son_degisim_km, 0)))::numeric, 1) <=
              CASE WHEN ka.havuz_tipi = 'SMH'
                   THEN GREATEST(25, ROUND(p.degisim_araligi_km * 0.15))
                   ELSE LEAST(1500, COALESCE(NULLIF(ROUND(p.degisim_araligi_km * 0.15), 0), 1500))
              END
      ) pu ON ka.arsivlendi_mi = FALSE
    )
    SELECT
      (SELECT COUNT(*)::int FROM kullanici_araclari WHERE arsivlendi_mi = FALSE) AS toplam_arac,
      (SELECT COUNT(*)::int FROM kullanici_araclari) AS kapsam_arac_sayisi,
      COALESCE((SELECT SUM(yakit_gideri) FROM havuz_ozet), 0)::numeric AS toplam_yakit_gideri,
      COALESCE((SELECT SUM(toplam_litre) FROM havuz_ozet), 0)::numeric AS toplam_litre,
      COALESCE((SELECT SUM(bakim_gideri) FROM havuz_ozet), 0)::numeric AS toplam_bakim_gideri,
      COALESCE((SELECT SUM(bakim_sayisi) FROM havuz_ozet), 0)::int AS toplam_bakim_sayisi,
      COALESCE((SELECT SUM(toplam_gider) FROM havuz_ozet), 0)::numeric AS toplam_gider,
      (SELECT yaklasan_parca_sayisi FROM parca_uyari)::int AS yaklasan_parca_sayisi,
      COALESCE((SELECT arac_sayisi FROM havuz_ozet WHERE havuz_tipi = 'KM'), 0)::int AS km_arac_sayisi,
      COALESCE((SELECT toplam_gider FROM havuz_ozet WHERE havuz_tipi = 'KM'), 0)::numeric AS km_toplam_gider,
      COALESCE((SELECT toplam_kullanim FROM havuz_ozet WHERE havuz_tipi = 'KM'), 0)::numeric AS km_toplam_mesafe,
      (SELECT CASE WHEN toplam_kullanim > 0 THEN ROUND(toplam_gider / toplam_kullanim, 2)::numeric ELSE NULL END FROM havuz_ozet WHERE havuz_tipi = 'KM') AS km_birim_maliyet,
      COALESCE((SELECT arac_sayisi FROM havuz_ozet WHERE havuz_tipi = 'SMH'), 0)::int AS smh_arac_sayisi,
      COALESCE((SELECT toplam_gider FROM havuz_ozet WHERE havuz_tipi = 'SMH'), 0)::numeric AS smh_toplam_gider,
      COALESCE((SELECT toplam_kullanim FROM havuz_ozet WHERE havuz_tipi = 'SMH'), 0)::numeric AS smh_toplam_saat,
      (SELECT CASE WHEN toplam_kullanim > 0 THEN ROUND(toplam_gider / toplam_kullanim, 2)::numeric ELSE NULL END FROM havuz_ozet WHERE havuz_tipi = 'SMH') AS smh_birim_maliyet`;
  const r = (await db.query(query, qParams)).rows[0];
  return {
    ...r, arsiv_dahil: arsivDahil, baslangic: win.start, bitis: win.end,
    km_havuzu: { arac_sayisi: r.km_arac_sayisi, toplam_gider: r.km_toplam_gider, toplam_mesafe: r.km_toplam_mesafe, birim_maliyet: r.km_birim_maliyet },
    smh_havuzu: { arac_sayisi: r.smh_arac_sayisi, toplam_gider: r.smh_toplam_gider, toplam_saat: r.smh_toplam_saat, birim_maliyet: r.smh_birim_maliyet },
  };
};

const getAylikHarcamaTrendi = async (actor, query = {}) => {
  const arsivDahil = parseArsivDahil(query?.arsiv_dahil);
  if (query?.baslangic || query?.bitis || query?.donem || query?.donem_gun) {
    const win = resolveReportDateWindow(query, { defaultDays: 365 });
    return queryAylikTrend(actor, { arsivDahil, baslangic: win.start, bitis: win.end });
  }
  const rawMonths = query?.ay_sayisi ?? query?.ay;
  if (rawMonths !== undefined && rawMonths !== null && rawMonths !== '') {
    const m = Number(rawMonths);
    if (!Number.isInteger(m) || m < 1 || m > 36) throw new AppError(422, 'INVALID_DATE_RANGE', 'Ay sayısı 1 ile 36 arasında tam sayı olmalıdır.');
    return queryAylikTrend(actor, { monthsCount: m, arsivDahil });
  }
  return queryAylikTrend(actor, { monthsCount: 6, arsivDahil });
};

const getAracMaliyetDagilimi = async (actor, queryParams = {}) => {
  const arsivDahil = parseArsivDahil(queryParams?.arsiv_dahil);
  const win = resolveReportDateWindow(queryParams, { defaultDays: null });
  const arsivSql = arsivDahil ? '' : 'AND a.arsivlendi_mi = FALSE';
  const { clause, params } = buildVehicleAccessFilter(actor, 1);
  const qParams = [...params];
  let yWhere = '', bWhere = '', soWhere = '';
  if (win.hasDateFilter) {
    const sIdx = qParams.push(win.start), eIdx = qParams.push(win.end);
    yWhere = `AND y.tarih >= $${sIdx}::date AND y.tarih <= $${eIdx}::date`;
    bWhere = `AND b.tarih >= $${sIdx}::date AND b.tarih <= $${eIdx}::date`;
    soWhere = `AND so.okuma_tarihi >= $${sIdx}::date AND so.okuma_tarihi <= $${eIdx}::date`;
  }
  const query = `
    WITH erisebilir_araclar AS NOT MATERIALIZED (
      SELECT a.arac_id, a.plaka, COALESCE(a.kategori, 'Otomobil') AS kategori, a.marka, a.model, a.yil,
             CASE WHEN a.sayac_tipi = 'SMH' THEN 'SMH' ELSE 'KM' END AS sayac_tipi, a.arsivlendi_mi
      FROM araclar a WHERE (${clause}) ${arsivSql}
    ),
    hesap AS (
      SELECT ea.*, CONCAT_WS(' ', ea.marka, ea.model) AS marka_model,
        COALESCE(y.toplam_yakit, 0)::numeric AS toplam_yakit, COALESCE(y.toplam_litre, 0)::numeric AS toplam_litre,
        COALESCE(b.toplam_bakim, 0)::numeric AS toplam_bakim, ROUND(COALESCE(y.toplam_yakit, 0) + COALESCE(b.toplam_bakim, 0), 2)::numeric AS toplam_maliyet,
        (COALESCE(y.cnt, 0) + COALESCE(b.cnt, 0) + COALESCE(o.cnt, 0))::int AS olcum_sayisi,
        LEAST(y.min_s, b.min_s, o.min_s)::numeric(12,1) AS min_sayac, GREATEST(y.max_s, b.max_s, o.max_s)::numeric(12,1) AS max_sayac
      FROM erisebilir_araclar ea
      LEFT JOIN LATERAL (
        SELECT ROUND(COALESCE(SUM(y.tutar), 0), 2)::numeric AS toplam_yakit, ROUND(COALESCE(SUM(y.litre), 0), 2)::numeric AS toplam_litre,
               COUNT(*) FILTER (WHERE y.km IS NOT NULL AND y.km > 0)::int AS cnt,
               MIN(y.km) FILTER (WHERE y.km IS NOT NULL AND y.km > 0) AS min_s,
               MAX(y.km) FILTER (WHERE y.km IS NOT NULL AND y.km > 0) AS max_s
        FROM yakitlar y WHERE y.arac_id = ea.arac_id ${yWhere}
      ) y ON TRUE
      LEFT JOIN LATERAL (
        SELECT ROUND(COALESCE(SUM(b.maliyet), 0), 2)::numeric AS toplam_bakim,
               COUNT(*) FILTER (WHERE b.km IS NOT NULL AND b.km > 0)::int AS cnt,
               MIN(b.km) FILTER (WHERE b.km IS NOT NULL AND b.km > 0) AS min_s,
               MAX(b.km) FILTER (WHERE b.km IS NOT NULL AND b.km > 0) AS max_s
        FROM bakimlar b WHERE b.arac_id = ea.arac_id ${bWhere}
      ) b ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*) FILTER (WHERE so.sayac_degeri IS NOT NULL AND so.sayac_degeri > 0)::int AS cnt,
               MIN(so.sayac_degeri) FILTER (WHERE so.sayac_degeri IS NOT NULL AND so.sayac_degeri > 0) AS min_s,
               MAX(so.sayac_degeri) FILTER (WHERE so.sayac_degeri IS NOT NULL AND so.sayac_degeri > 0) AS max_s
        FROM sayac_okumalari so WHERE so.arac_id = ea.arac_id ${soWhere}
      ) o ON TRUE
    )
    SELECT h.arac_id, h.plaka, h.kategori, h.marka, h.model, h.marka_model, h.yil, h.sayac_tipi, h.arsivlendi_mi,
      h.toplam_yakit, h.toplam_litre, h.toplam_bakim, h.toplam_maliyet,
      CASE WHEN h.olcum_sayisi >= 2 AND COALESCE(h.max_sayac, 0) > COALESCE(h.min_sayac, 0) THEN ROUND(h.max_sayac - h.min_sayac, 1)::numeric ELSE 0::numeric END AS donem_mesafe,
      CASE WHEN h.olcum_sayisi >= 2 AND COALESCE(h.max_sayac, 0) > COALESCE(h.min_sayac, 0) THEN ROUND(h.toplam_maliyet / (h.max_sayac - h.min_sayac), 2)::numeric ELSE NULL END AS birim_maliyet,
      CASE WHEN h.sayac_tipi = 'SMH' THEN '₺/Saat' ELSE '₺/KM' END AS birim_etiket
    FROM hesap h ORDER BY h.toplam_maliyet DESC, h.plaka ASC`;
  const [rowsRes, orgRes] = await Promise.all([
    pool.query(query, qParams),
    actor?.org_id ? pool.query('SELECT aylik_yakit_butcesi, aylik_bakim_butcesi FROM organizations WHERE org_id = $1 LIMIT 1', [actor.org_id]) : Promise.resolve({ rows: [] }),
  ]);
  const aylikButce = Number(orgRes.rows[0]?.aylik_yakit_butcesi || 0) + Number(orgRes.rows[0]?.aylik_bakim_butcesi || 0);
  const donemButce = Math.round(aylikButce * ((win.donemGun ? Math.max(1, win.donemGun) : 360) / 30) * 100) / 100;
  return rowsRes.rows.map((r) => ({ ...r, butce_orani_yuzde: safePct(r.toplam_maliyet, donemButce) }));
};

const getButceAnalizi = (actor, queryParams = {}) => getButceAnaliziCore(actor, queryParams, queryAylikTrend);
const updateButceHedefiTx = (client, actor, input, meta = {}) => updateOrgBudgetTx(client, actor, input, meta, queryAylikTrend);

module.exports = {
  parseArsivDahil, queryAylikTrend, getGenelOzet, getAylikHarcamaTrendi, getAracMaliyetDagilimi, getButceAnalizi, updateButceHedefiTx,
};
