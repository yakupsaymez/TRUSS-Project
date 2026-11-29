const pool = require('../db');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { bugunTR } = require('../utils/dateUtils');
const { evaluateParcaAlerts } = require('./alertEvaluators');
const { parseArsivDahil, safePct, resolveReportDateWindow } = require('./raporPeriodHelpers');

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
const round1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : 0);

const buildUnifiedTcoCteQuery = (accessClause, startIdx, endIdx, arsivDahil = false) => `
  WITH erisebilir_araclar AS NOT MATERIALIZED (
    SELECT a.arac_id, a.plaka, a.kategori, a.marka, a.model, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.arsivlendi_mi
    FROM araclar a
    WHERE (${accessClause}) ${arsivDahil ? '' : 'AND a.arsivlendi_mi = FALSE'}
  ),
  birlesik AS (
    SELECT
      ea.arac_id, ea.plaka, ea.kategori, ea.marka, ea.model, ea.sayac_tipi, ea.arsivlendi_mi,
      GREATEST(
        COALESCE(CASE WHEN ea.sayac_tipi = 'SMH' THEN ea.guncel_calisma_saati ELSE ea.guncel_km END, 0),
        COALESCE(ya.tum_max_km, 0), COALESCE(ba.tum_max_km, 0), COALESCE(oa.tum_max_km, 0)
      )::numeric(12,1) AS guncel_km,
      COALESCE(ya.yakit_maliyet, 0)::numeric AS yakit_maliyet,
      COALESCE(ya.toplam_litre, 0)::numeric AS toplam_litre,
      COALESCE(ba.bakim_maliyet, 0)::numeric AS bakim_maliyet,
      COALESCE(pa.parca_maliyet, 0)::numeric AS parca_maliyet,
      COALESCE(pa.parcalar_json, '[]'::jsonb) AS parcalar_json,
      (COALESCE(ya.olcum_adedi, 0) + COALESCE(ba.olcum_adedi, 0) + COALESCE(oa.olcum_adedi, 0))::int AS olcum_sayisi,
      LEAST(ya.min_km, ba.min_km, oa.min_km)::numeric(12,1) AS min_sayac,
      GREATEST(ya.max_km, ba.max_km, oa.max_km)::numeric(12,1) AS max_sayac
    FROM erisebilir_araclar ea
    LEFT JOIN LATERAL (
      SELECT
        MAX(y.km) AS tum_max_km,
        ROUND(COALESCE(SUM(y.tutar) FILTER (WHERE y.tarih >= $${startIdx}::date AND y.tarih <= $${endIdx}::date), 0), 2)::numeric AS yakit_maliyet,
        ROUND(COALESCE(SUM(y.litre) FILTER (WHERE y.tarih >= $${startIdx}::date AND y.tarih <= $${endIdx}::date), 0), 2)::numeric AS toplam_litre,
        COUNT(*) FILTER (WHERE y.tarih >= $${startIdx}::date AND y.tarih <= $${endIdx}::date AND y.km IS NOT NULL AND y.km > 0)::int AS olcum_adedi,
        MIN(y.km) FILTER (WHERE y.tarih >= $${startIdx}::date AND y.tarih <= $${endIdx}::date AND y.km IS NOT NULL AND y.km > 0) AS min_km,
        MAX(y.km) FILTER (WHERE y.tarih >= $${startIdx}::date AND y.tarih <= $${endIdx}::date AND y.km IS NOT NULL AND y.km > 0) AS max_km
      FROM yakitlar y
      WHERE y.arac_id = ea.arac_id
    ) ya ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        MAX(b.km) AS tum_max_km,
        ROUND(COALESCE(SUM(b.maliyet) FILTER (WHERE b.tarih >= $${startIdx}::date AND b.tarih <= $${endIdx}::date), 0), 2)::numeric AS bakim_maliyet,
        COUNT(*) FILTER (WHERE b.tarih >= $${startIdx}::date AND b.tarih <= $${endIdx}::date AND b.km IS NOT NULL AND b.km > 0)::int AS olcum_adedi,
        MIN(b.km) FILTER (WHERE b.tarih >= $${startIdx}::date AND b.tarih <= $${endIdx}::date AND b.km IS NOT NULL AND b.km > 0) AS min_km,
        MAX(b.km) FILTER (WHERE b.tarih >= $${startIdx}::date AND b.tarih <= $${endIdx}::date AND b.km IS NOT NULL AND b.km > 0) AS max_km
      FROM bakimlar b
      WHERE b.arac_id = ea.arac_id
    ) ba ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        MAX(so.sayac_degeri) AS tum_max_km,
        COUNT(*) FILTER (WHERE so.okuma_tarihi >= $${startIdx}::date AND so.okuma_tarihi <= $${endIdx}::date AND so.sayac_degeri IS NOT NULL AND so.sayac_degeri > 0)::int AS olcum_adedi,
        MIN(so.sayac_degeri) FILTER (WHERE so.okuma_tarihi >= $${startIdx}::date AND so.okuma_tarihi <= $${endIdx}::date AND so.sayac_degeri IS NOT NULL AND so.sayac_degeri > 0) AS min_km,
        MAX(so.sayac_degeri) FILTER (WHERE so.okuma_tarihi >= $${startIdx}::date AND so.okuma_tarihi <= $${endIdx}::date AND so.sayac_degeri IS NOT NULL AND so.sayac_degeri > 0) AS max_km
      FROM sayac_okumalari so
      WHERE so.arac_id = ea.arac_id
    ) oa ON TRUE
    LEFT JOIN LATERAL (
      SELECT
        ROUND(COALESCE(SUM(p.maliyet) FILTER (WHERE p.son_degisim_tarihi >= $${startIdx}::date AND p.son_degisim_tarihi <= $${endIdx}::date), 0), 2)::numeric AS parca_maliyet,
        COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'parca_id', p.parca_id, 'arac_id', p.arac_id, 'parca_adi', p.parca_adi,
              'son_degisim_km', p.son_degisim_km, 'degisim_araligi_km', p.degisim_araligi_km, 'son_degisim_tarihi', p.son_degisim_tarihi::text
            )
          ),
          '[]'::jsonb
        ) AS parcalar_json
      FROM parca_takip p
      WHERE p.arac_id = ea.arac_id
    ) pa ON TRUE
  )
  SELECT
    b.arac_id, b.plaka, b.kategori, b.marka, b.model, b.sayac_tipi, b.arsivlendi_mi, b.guncel_km,
    b.yakit_maliyet, b.toplam_litre, b.bakim_maliyet, b.parca_maliyet, b.parcalar_json,
    ROUND(b.yakit_maliyet + b.bakim_maliyet + b.parca_maliyet, 2)::numeric AS toplam_maliyet,
    b.olcum_sayisi,
    COALESCE(b.min_sayac, 0)::numeric(12,1) AS min_sayac,
    COALESCE(b.max_sayac, 0)::numeric(12,1) AS max_sayac,
    CASE WHEN b.olcum_sayisi >= 2 AND COALESCE(b.max_sayac, 0) > COALESCE(b.min_sayac, 0)
         THEN ROUND(b.max_sayac - b.min_sayac, 1)::numeric ELSE 0::numeric END AS donem_mesafe,
    CASE WHEN b.olcum_sayisi >= 2 AND COALESCE(b.max_sayac, 0) > COALESCE(b.min_sayac, 0)
         THEN ROUND((b.yakit_maliyet + b.bakim_maliyet + b.parca_maliyet) / (b.max_sayac - b.min_sayac), 2)::numeric ELSE NULL END AS birim_maliyet,
    CASE WHEN b.olcum_sayisi >= 2 AND COALESCE(b.max_sayac, 0) > COALESCE(b.min_sayac, 0) AND b.toplam_litre > 0
         THEN CASE WHEN b.sayac_tipi = 'SMH' THEN ROUND(b.toplam_litre / (b.max_sayac - b.min_sayac), 2)::numeric
                   ELSE ROUND((b.toplam_litre / (b.max_sayac - b.min_sayac)) * 100, 2)::numeric END
         ELSE NULL END AS ort_tuketim
  FROM birlesik b
`;

const computeAlertCountsForRow = (row, bugun) => {
  if (row.arsivlendi_mi) return { kritik: 0, uyari: 0 };
  const counts = { kritik: 0, uyari: 0 };
  for (const p of Array.isArray(row.parcalar_json) ? row.parcalar_json : []) {
    for (const alert of evaluateParcaAlerts({ ...p, plaka: row.plaka, sayac_tipi: row.sayac_tipi, guncel_km: row.guncel_km }, bugun)) {
      if (alert.seviye === 'kritik') counts.kritik += 1;
      else if (alert.seviye === 'uyari') counts.uyari += 1;
    }
  }
  return counts;
};

const scoreVehicle = (item, grupOrt, alertCounts) => {
  if (!item.veri_yeterli) {
    return { ...item, filo_sapma_yuzde: null, verimlilik_skoru: null, skor_durum: 'yetersiz_veri', nedenler: ['Dönem içi yeterli sayaç ölçümü yok'] };
  }
  const filo_sapma_yuzde = grupOrt !== null && grupOrt > 0 ? round1(((item.birim_maliyet - grupOrt) / grupOrt) * 100) : 0;
  const bakimOrani = item.toplam_maliyet > 0 ? (item.bakim_maliyet + item.parca_maliyet) / item.toplam_maliyet : 0;
  const kritikParca = alertCounts?.kritik || 0;
  const uyariParca = alertCounts?.uyari || 0;
  const verimlilik_skoru = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        100 -
          (filo_sapma_yuzde > 0 ? Math.min(45, Math.round(filo_sapma_yuzde * 0.75)) : 0) -
          (bakimOrani > 0.3 ? Math.min(30, Math.round((bakimOrani - 0.3) * 60)) : 0) -
          Math.min(25, kritikParca * 10 + uyariParca * 4)
      )
    )
  );
  const skor_durum = verimlilik_skoru >= 75 ? 'optimal' : verimlilik_skoru >= 50 ? 'izle' : 'yenileme_adayi';
  const nedenler = [];
  if (filo_sapma_yuzde >= 15) nedenler.push(`Filo ortalamasının +%${Math.round(filo_sapma_yuzde)} üzerinde birim maliyet`);
  if (bakimOrani >= 0.4) nedenler.push(`Bakım ve parça gideri toplamın %${Math.round(bakimOrani * 100)}'i`);
  if (kritikParca > 0) nedenler.push(`${kritikParca} gecikmiş kritik parça`);
  else if (uyariParca > 0) nedenler.push(`${uyariParca} yaklaşan parça değişimi`);
  if (nedenler.length === 0) nedenler.push('Birim maliyet ve bakım yükü filo dengesinde');
  return { ...item, filo_sapma_yuzde, verimlilik_skoru, skor_durum, nedenler };
};

const sortTcoVehicles = (a, b) => {
  if (a.veri_yeterli !== b.veri_yeterli) return a.veri_yeterli ? -1 : 1;
  if (a.veri_yeterli) {
    if (a.verimlilik_skoru !== b.verimlilik_skoru) return a.verimlilik_skoru - b.verimlilik_skoru;
    if (a.birim_maliyet !== b.birim_maliyet) return b.birim_maliyet - a.birim_maliyet;
  } else if (a.toplam_maliyet !== b.toplam_maliyet) return b.toplam_maliyet - a.toplam_maliyet;
  return String(a.plaka || '').localeCompare(String(b.plaka || ''), 'tr');
};

const summarizePool = (items, validItems, ortBirim, distanceKey) => {
  const toplam_maliyet = round2(items.reduce((s, v) => s + v.toplam_maliyet, 0));
  const toplam_kullanim = round1(validItems.reduce((s, v) => s + v.donem_mesafe, 0));
  const valid_maliyet = round2(validItems.reduce((s, v) => s + v.toplam_maliyet, 0));
  return {
    arac_sayisi: items.length,
    toplam_maliyet,
    [distanceKey]: toplam_kullanim,
    birim_maliyet: toplam_kullanim > 0 ? round2(valid_maliyet / toplam_kullanim) : ortBirim,
    ort_birim_maliyet: ortBirim,
  };
};

const mapTcoVehicleRow = (row, donemButceHedefi) => {
  const sayac_tipi = row.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
  const donem_mesafe = toNum(row.donem_mesafe);
  const toplam_maliyet = toNum(row.toplam_maliyet);
  return {
    arac_id: row.arac_id,
    plaka: row.plaka,
    kategori: row.kategori || (sayac_tipi === 'SMH' ? 'İş Makinesi' : 'Otomobil'),
    marka_model: [row.marka, row.model].filter(Boolean).join(' '),
    sayac_tipi,
    birim_etiket: sayac_tipi === 'SMH' ? '₺/Saat' : '₺/KM',
    arsivlendi_mi: Boolean(row.arsivlendi_mi),
    veri_yeterli: toNum(row.olcum_sayisi) >= 2 && donem_mesafe > 0,
    toplam_maliyet,
    yakit_maliyet: toNum(row.yakit_maliyet),
    bakim_maliyet: toNum(row.bakim_maliyet),
    parca_maliyet: toNum(row.parca_maliyet),
    toplam_litre: toNum(row.toplam_litre),
    donem_mesafe,
    birim_maliyet: row.birim_maliyet !== null && row.birim_maliyet !== undefined ? toNum(row.birim_maliyet) : null,
    ort_tuketim: row.ort_tuketim !== null && row.ort_tuketim !== undefined ? toNum(row.ort_tuketim) : null,
    butce_payi_yuzde: safePct(toplam_maliyet, donemButceHedefi),
  };
};

const computeTcoAnalysis = async (user, donemGunOrQuery = 90, options = {}) => {
  const isObj = typeof donemGunOrQuery === 'object' && donemGunOrQuery !== null;
  const fallbackDays = isObj ? 90 : Number(donemGunOrQuery) || 90;
  const queryObj = isObj
    ? donemGunOrQuery
    : {
        donem_gun: options.baslangic || options.bitis ? undefined : fallbackDays,
        baslangic: options.baslangic,
        bitis: options.bitis,
        arsiv_dahil: options.arsivDahil ?? options.arsiv_dahil,
      };

  const arsivDahil = parseArsivDahil(queryObj.arsiv_dahil ?? queryObj.arsivDahil);
  const { start, end, donemGun } = resolveReportDateWindow(queryObj, { defaultDays: fallbackDays });
  const bugun = bugunTR();
  const access = buildVehicleAccessFilter(user, 1);
  const startIdx = access.params.length + 1;
  const endIdx = startIdx + 1;
  const sql = buildUnifiedTcoCteQuery(access.clause, startIdx, endIdx, arsivDahil);
  const db = options.db || pool;

  const [vehicleRes, orgBudgetRes] = await Promise.all([
    db.query(sql, [...access.params, start, end]),
    user?.org_id
      ? db.query('SELECT aylik_yakit_butcesi, aylik_bakim_butcesi FROM organizations WHERE org_id = $1 LIMIT 1', [user.org_id])
      : Promise.resolve({ rows: [] }),
  ]);

  const aylikToplamButce = round2(
    toNum(orgBudgetRes.rows[0]?.aylik_yakit_butcesi) + toNum(orgBudgetRes.rows[0]?.aylik_bakim_butcesi)
  );
  const donemButceHedefi = round2(aylikToplamButce * (Math.max(1, donemGun) / 30));

  const alertMap = new Map();
  const baseItems = vehicleRes.rows.map((row) => {
    alertMap.set(row.arac_id, computeAlertCountsForRow(row, bugun));
    return mapTcoVehicleRow(row, donemButceHedefi);
  });

  const kmAll = baseItems.filter((v) => v.sayac_tipi === 'KM');
  const smhAll = baseItems.filter((v) => v.sayac_tipi === 'SMH');
  const kmValid = kmAll.filter((v) => v.veri_yeterli);
  const smhValid = smhAll.filter((v) => v.veri_yeterli);
  const km_ort_birim_maliyet = kmValid.length > 0 ? round2(kmValid.reduce((acc, v) => acc + v.birim_maliyet, 0) / kmValid.length) : null;
  const smh_ort_birim_maliyet = smhValid.length > 0 ? round2(smhValid.reduce((acc, v) => acc + v.birim_maliyet, 0) / smhValid.length) : null;

  const araclar = baseItems
    .map((item) => scoreVehicle(item, item.sayac_tipi === 'SMH' ? smh_ort_birim_maliyet : km_ort_birim_maliyet, alertMap.get(item.arac_id)))
    .sort(sortTcoVehicles);

  const toplam_filo_maliyet = round2(baseItems.reduce((s, v) => s + v.toplam_maliyet, 0));

  return {
    donem_gun: donemGun,
    baslangic: start,
    bitis: end,
    arsiv_dahil: arsivDahil,
    ozet: {
      toplam_filo_maliyet,
      km_ort_birim_maliyet,
      smh_ort_birim_maliyet,
      km_havuzu: summarizePool(kmAll, kmValid, km_ort_birim_maliyet, 'toplam_mesafe'),
      smh_havuzu: summarizePool(smhAll, smhValid, smh_ort_birim_maliyet, 'toplam_saat'),
      butce_karsilastirma: {
        aylik_toplam_butce: aylikToplamButce,
        donem_butce_hedefi: donemButceHedefi,
        donem_gerceklesen: toplam_filo_maliyet,
        kullanim_yuzdesi: safePct(toplam_filo_maliyet, donemButceHedefi),
      },
      yenileme_adayi_sayisi: araclar.filter((v) => v.skor_durum === 'yenileme_adayi').length,
      izle_sayisi: araclar.filter((v) => v.skor_durum === 'izle').length,
      yetersiz_veri_sayisi: araclar.filter((v) => v.skor_durum === 'yetersiz_veri').length,
    },
    araclar,
  };
};

module.exports = {
  computeTcoAnalysis,
  buildUnifiedTcoCteQuery,
  mapTcoVehicleRow,
  computeAlertCountsForRow,
  scoreVehicle,
  sortTcoVehicles,
};
