const pool = require('../db');
const AppError = require('../utils/AppError');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { ensureManagerOrgId } = require('../controllers/admin/adminHelpers');
const { bugunTR } = require('../utils/dateUtils');

const parseArsivDahil = (raw) => {
  if (raw === true || raw === 1) return true;
  const s = String(raw ?? '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'evet';
};

const queryAylikTrend = async (actor, { monthsCount = 6, arsivDahil = false } = {}) => {
  const safeMonths = Math.min(24, Math.max(1, Number(monthsCount) || 6));
  const lookback = safeMonths - 1;
  const { clause, params } = buildVehicleAccessFilter(actor, 1);
  const arsivSql = arsivDahil ? '' : 'AND a.arsivlendi_mi = FALSE';
  const lbIdx = params.length + 1;
  const query = `
    WITH months AS (
      SELECT TO_CHAR(date_trunc('month', (NOW() AT TIME ZONE 'Europe/Istanbul')::date - (n || ' months')::interval), 'YYYY-MM') AS ay
      FROM generate_series(0, $${lbIdx}::int) AS n
    ),
    yakit_aylik AS (
      SELECT TO_CHAR(date_trunc('month', y.tarih), 'YYYY-MM') AS ay,
             ROUND(COALESCE(SUM(y.tutar), 0), 2)::numeric AS toplam_yakit,
             ROUND(COALESCE(SUM(y.litre), 0), 2)::numeric AS toplam_litre,
             ROUND(COALESCE(SUM(y.tutar) FILTER (WHERE a.sayac_tipi <> 'SMH'), 0), 2)::numeric AS km_yakit,
             ROUND(COALESCE(SUM(y.litre) FILTER (WHERE a.sayac_tipi <> 'SMH'), 0), 2)::numeric AS km_litre,
             ROUND(COALESCE(SUM(y.tutar) FILTER (WHERE a.sayac_tipi = 'SMH'), 0), 2)::numeric AS smh_yakit,
             ROUND(COALESCE(SUM(y.litre) FILTER (WHERE a.sayac_tipi = 'SMH'), 0), 2)::numeric AS smh_litre
      FROM yakitlar y JOIN araclar a ON a.arac_id = y.arac_id
      WHERE (${clause}) ${arsivSql}
        AND y.tarih >= date_trunc('month', (NOW() AT TIME ZONE 'Europe/Istanbul')::date - ($${lbIdx} || ' months')::interval)
      GROUP BY 1
    ),
    bakim_aylik AS (
      SELECT TO_CHAR(date_trunc('month', b.tarih), 'YYYY-MM') AS ay,
             ROUND(COALESCE(SUM(b.maliyet), 0), 2)::numeric AS toplam_bakim,
             ROUND(COALESCE(SUM(b.maliyet) FILTER (WHERE a.sayac_tipi <> 'SMH'), 0), 2)::numeric AS km_bakim,
             ROUND(COALESCE(SUM(b.maliyet) FILTER (WHERE a.sayac_tipi = 'SMH'), 0), 2)::numeric AS smh_bakim
      FROM bakimlar b JOIN araclar a ON a.arac_id = b.arac_id
      WHERE (${clause}) ${arsivSql}
        AND b.tarih >= date_trunc('month', (NOW() AT TIME ZONE 'Europe/Istanbul')::date - ($${lbIdx} || ' months')::interval)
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
           COALESCE(y.smh_yakit, 0)::numeric AS smh_yakit,
           COALESCE(b.smh_bakim, 0)::numeric AS smh_bakim,
           COALESCE(y.smh_litre, 0)::numeric AS smh_litre
    FROM months m LEFT JOIN yakit_aylik y ON y.ay = m.ay LEFT JOIN bakim_aylik b ON b.ay = m.ay ORDER BY m.ay ASC`;
  return (await pool.query(query, [...params, lookback])).rows;
};

const getGenelOzet = async (actor, queryParams = {}) => {
  const arsivDahil = parseArsivDahil(queryParams?.arsiv_dahil);
  const arsivSql = arsivDahil ? '' : 'AND a.arsivlendi_mi = FALSE';
  const { clause, params } = buildVehicleAccessFilter(actor, 1);
  const query = `
    WITH kullanici_araclari AS (
      SELECT a.arac_id, CASE WHEN a.sayac_tipi = 'SMH' THEN 'SMH' ELSE 'KM' END AS havuz_tipi, a.arsivlendi_mi,
        GREATEST(COALESCE(CASE WHEN a.sayac_tipi = 'SMH' THEN a.guncel_calisma_saati ELSE a.guncel_km END, 0),
          COALESCE((SELECT MAX(km) FROM bakimlar WHERE arac_id = a.arac_id), 0),
          COALESCE((SELECT MAX(km) FROM yakitlar WHERE arac_id = a.arac_id), 0),
          COALESCE((SELECT MAX(sayac_degeri) FROM sayac_okumalari WHERE arac_id = a.arac_id), 0)) AS guncel_km
      FROM araclar a WHERE (${clause}) ${arsivSql}
    ),
    yakit_arac AS (
      SELECT ka.arac_id, ka.havuz_tipi, COALESCE(SUM(y.tutar), 0) AS yakit_tutar, COALESCE(SUM(y.litre), 0) AS litre
      FROM kullanici_araclari ka LEFT JOIN yakitlar y ON y.arac_id = ka.arac_id GROUP BY ka.arac_id, ka.havuz_tipi
    ),
    bakim_arac AS (
      SELECT ka.arac_id, ka.havuz_tipi, COALESCE(SUM(b.maliyet), 0) AS bakim_tutar, COUNT(b.bakim_id)::int AS bakim_adedi
      FROM kullanici_araclari ka LEFT JOIN bakimlar b ON b.arac_id = ka.arac_id GROUP BY ka.arac_id, ka.havuz_tipi
    ),
    sayac_delta AS (
      SELECT ka.arac_id, ka.havuz_tipi,
        CASE WHEN COUNT(s.val) >= 2 AND MAX(s.val) > MIN(s.val) THEN (MAX(s.val) - MIN(s.val))::numeric ELSE 0::numeric END AS kullanim
      FROM kullanici_araclari ka
      LEFT JOIN (
        SELECT arac_id, km AS val FROM yakitlar WHERE km IS NOT NULL AND km > 0
        UNION ALL SELECT arac_id, km AS val FROM bakimlar WHERE km IS NOT NULL AND km > 0
        UNION ALL SELECT arac_id, sayac_degeri AS val FROM sayac_okumalari WHERE sayac_degeri IS NOT NULL AND sayac_degeri > 0
      ) s ON s.arac_id = ka.arac_id
      GROUP BY ka.arac_id, ka.havuz_tipi
    ),
    havuz_ozet AS (
      SELECT ka.havuz_tipi, COUNT(*)::int AS arac_sayisi,
        ROUND(COALESCE(SUM(ya.yakit_tutar), 0), 2)::numeric AS yakit_gideri,
        ROUND(COALESCE(SUM(ba.bakim_tutar), 0), 2)::numeric AS bakim_gideri,
        ROUND(COALESCE(SUM(ya.yakit_tutar + ba.bakim_tutar), 0), 2)::numeric AS toplam_gider,
        ROUND(COALESCE(SUM(ya.litre), 0), 2)::numeric AS toplam_litre,
        COALESCE(SUM(ba.bakim_adedi), 0)::int AS bakim_sayisi,
        ROUND(COALESCE(SUM(sd.kullanim), 0), 1)::numeric AS toplam_kullanim
      FROM kullanici_araclari ka
      LEFT JOIN yakit_arac ya ON ya.arac_id = ka.arac_id
      LEFT JOIN bakim_arac ba ON ba.arac_id = ka.arac_id
      LEFT JOIN sayac_delta sd ON sd.arac_id = ka.arac_id
      GROUP BY ka.havuz_tipi
    ),
    parca_uyari AS (
      SELECT COUNT(*)::int AS yaklasan_parca_sayisi FROM parca_takip p INNER JOIN kullanici_araclari ka ON ka.arac_id = p.arac_id
      WHERE ka.arsivlendi_mi = FALSE AND p.degisim_araligi_km IS NOT NULL AND p.degisim_araligi_km > 0
        AND ((COALESCE(p.son_degisim_km, 0) + p.degisim_araligi_km) - GREATEST(ka.guncel_km, COALESCE(p.son_degisim_km, 0))) <= LEAST(1500, ROUND(p.degisim_araligi_km * 0.15))
    )
    SELECT
      (SELECT COUNT(*)::int FROM kullanici_araclari WHERE arsivlendi_mi = FALSE) AS toplam_arac,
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
  const r = (await pool.query(query, params)).rows[0];
  return {
    ...r,
    arsiv_dahil: arsivDahil,
    km_havuzu: { arac_sayisi: r.km_arac_sayisi, toplam_gider: r.km_toplam_gider, toplam_mesafe: r.km_toplam_mesafe, birim_maliyet: r.km_birim_maliyet },
    smh_havuzu: { arac_sayisi: r.smh_arac_sayisi, toplam_gider: r.smh_toplam_gider, toplam_saat: r.smh_toplam_saat, birim_maliyet: r.smh_birim_maliyet },
  };
};

const getAylikHarcamaTrendi = (actor, query = {}) =>
  queryAylikTrend(actor, { monthsCount: query?.ay || 6, arsivDahil: parseArsivDahil(query?.arsiv_dahil) });

const getAracMaliyetDagilimi = async (actor, queryParams = {}) => {
  const arsivDahil = parseArsivDahil(queryParams?.arsiv_dahil);
  const arsivSql = arsivDahil ? '' : 'AND a.arsivlendi_mi = FALSE';
  const { clause, params } = buildVehicleAccessFilter(actor, 1);
  const query = `
    WITH erisebilir_araclar AS (
      SELECT a.arac_id, a.plaka, a.marka, a.model, a.yil, a.sayac_tipi
      FROM araclar a WHERE (${clause}) ${arsivSql}
    ),
    yakit_ozet AS (SELECT y.arac_id, SUM(y.tutar) AS toplam_yakit FROM yakitlar y INNER JOIN erisebilir_araclar ea ON ea.arac_id = y.arac_id GROUP BY y.arac_id),
    bakim_ozet AS (SELECT b.arac_id, SUM(b.maliyet) AS toplam_bakim FROM bakimlar b INNER JOIN erisebilir_araclar ea ON ea.arac_id = b.arac_id GROUP BY b.arac_id)
    SELECT ea.arac_id, ea.plaka, ea.marka, ea.model, ea.yil, ea.sayac_tipi,
      COALESCE(y.toplam_yakit, 0)::numeric AS toplam_yakit, COALESCE(b.toplam_bakim, 0)::numeric AS toplam_bakim,
      (COALESCE(y.toplam_yakit, 0) + COALESCE(b.toplam_bakim, 0))::numeric AS toplam_maliyet
    FROM erisebilir_araclar ea LEFT JOIN yakit_ozet y ON y.arac_id = ea.arac_id LEFT JOIN bakim_ozet b ON b.arac_id = ea.arac_id
    ORDER BY toplam_maliyet DESC, ea.plaka ASC`;
  return (await pool.query(query, params)).rows;
};

const getButceAnalizi = async (actor, queryParams = {}) => {
  const arsivDahil = parseArsivDahil(queryParams?.arsiv_dahil);
  let aylikYakitButcesi = 50000;
  let aylikBakimButcesi = 25000;
  const userRes = await pool.query('SELECT org_id FROM users WHERE user_id = $1 LIMIT 1', [actor.user_id]);
  const orgId = userRes.rows[0]?.org_id || null;
  if (orgId) {
    const orgRes = await pool.query('SELECT aylik_yakit_butcesi, aylik_bakim_butcesi FROM organizations WHERE org_id = $1 LIMIT 1', [orgId]);
    if (orgRes.rowCount > 0) {
      aylikYakitButcesi = Number(orgRes.rows[0].aylik_yakit_butcesi ?? 50000);
      aylikBakimButcesi = Number(orgRes.rows[0].aylik_bakim_butcesi ?? 25000);
    }
  }
  const toplamButce = aylikYakitButcesi + aylikBakimButcesi;
  const mapRow = (ay, yakit, bakim, toplam) => {
    const kullanim = toplamButce > 0 ? Math.round((toplam / toplamButce) * 100) : toplam > 0 ? 101 : 0;
    const durum = toplam > toplamButce ? 'ASIM' : toplamButce > 0 && toplam / toplamButce >= 0.8 ? 'RISK' : 'NORMAL';
    return {
      ay, yakit_butce: aylikYakitButcesi, bakim_butce: aylikBakimButcesi, toplam_butce: toplamButce,
      yakit_gerceklesen: yakit, bakim_gerceklesen: bakim, toplam_gerceklesen: toplam,
      kullanim_yuzdesi: kullanim, durum, asim: durum === 'ASIM',
    };
  };
  const aylikSerisi = (await queryAylikTrend(actor, { arsivDahil })).map((r) =>
    mapRow(r.ay, Number(r.toplam_yakit || 0), Number(r.toplam_bakim || 0), Number(r.toplam_harcama || 0))
  );
  return {
    butce: { aylik_yakit_butcesi: aylikYakitButcesi, aylik_bakim_butcesi: aylikBakimButcesi, toplam_butce: toplamButce },
    mevcut_ay: aylikSerisi[aylikSerisi.length - 1] || mapRow(bugunTR().slice(0, 7), 0, 0, 0),
    aylik_serisi: aylikSerisi,
  };
};

const updateButceHedefi = async (actor, { aylik_yakit_butcesi, aylik_bakim_butcesi }) => {
  const orgId = actor?.org_id || (await ensureManagerOrgId(actor.user_id));
  if (!orgId) throw new AppError(404, null, 'Organizasyon bulunamadı.');
  const result = await pool.query(
    `UPDATE organizations SET aylik_yakit_butcesi = $1, aylik_bakim_butcesi = $2
     WHERE org_id = $3 RETURNING org_id, aylik_yakit_butcesi, aylik_bakim_butcesi`,
    [aylik_yakit_butcesi, aylik_bakim_butcesi, orgId]
  );
  if (result.rowCount === 0) throw new AppError(404, null, 'Organizasyon bulunamadı.');
  const yakit = Number(result.rows[0].aylik_yakit_butcesi);
  const bakim = Number(result.rows[0].aylik_bakim_butcesi);
  const toplam = yakit + bakim;
  return {
    message: 'Aylık bütçe hedefleri güncellendi.',
    butce: { aylik_yakit_butcesi: yakit, aylik_bakim_butcesi: bakim, toplam_butce: toplam },
    auditCtx: {
      eylem: 'BUTCE_GUNCELLENDI',
      varlik_tipi: 'organization',
      varlik_id: orgId,
      org_id: orgId,
      ozet: `Aylık bütçe hedefleri güncellendi (Yakıt: ${yakit} ₺, Bakım: ${bakim} ₺).`,
      detay: { aylik_yakit_butcesi: yakit, aylik_bakim_butcesi: bakim, toplam_butce: toplam },
    },
  };
};

module.exports = {
  parseArsivDahil,
  queryAylikTrend,
  getGenelOzet,
  getAylikHarcamaTrendi,
  getAracMaliyetDagilimi,
  getButceAnalizi,
  updateButceHedefi,
};
