const pool = require('../db');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { evaluateParcaAlerts } = require('./alertEvaluators');

const toNum = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
const round1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : 0);

const buildVehicleTcoQuery = (accessClause, startIdx, endIdx) => `
  WITH erisebilir_araclar AS (
    SELECT
      a.arac_id, a.plaka, a.marka, a.model, a.sayac_tipi,
      GREATEST(
        COALESCE(CASE WHEN a.sayac_tipi = 'SMH' THEN a.guncel_calisma_saati ELSE a.guncel_km END, 0),
        COALESCE((SELECT MAX(km) FROM bakimlar WHERE arac_id = a.arac_id), 0),
        COALESCE((SELECT MAX(km) FROM yakitlar WHERE arac_id = a.arac_id), 0),
        COALESCE((SELECT MAX(sayac_degeri) FROM sayac_okumalari WHERE arac_id = a.arac_id), 0)
      )::numeric(12,1) AS guncel_km
    FROM araclar a
    WHERE (${accessClause}) AND a.arsivlendi_mi = FALSE
  ),
  yakit_donem AS (
    SELECT arac_id, ROUND(COALESCE(SUM(tutar), 0), 2)::numeric AS yakit_maliyet, ROUND(COALESCE(SUM(litre), 0), 2)::numeric AS toplam_litre
    FROM yakitlar
    WHERE tarih >= $${startIdx} AND tarih <= $${endIdx}
      AND arac_id IN (SELECT arac_id FROM erisebilir_araclar)
    GROUP BY arac_id
  ),
  bakim_donem AS (
    SELECT arac_id, ROUND(COALESCE(SUM(maliyet), 0), 2)::numeric AS bakim_maliyet
    FROM bakimlar
    WHERE tarih >= $${startIdx} AND tarih <= $${endIdx}
      AND arac_id IN (SELECT arac_id FROM erisebilir_araclar)
    GROUP BY arac_id
  ),
  parca_donem AS (
    SELECT arac_id, ROUND(COALESCE(SUM(maliyet), 0), 2)::numeric AS parca_maliyet
    FROM parca_takip
    WHERE son_degisim_tarihi >= $${startIdx} AND son_degisim_tarihi <= $${endIdx}
      AND arac_id IN (SELECT arac_id FROM erisebilir_araclar)
    GROUP BY arac_id
  ),
  sayac_noktalari AS (
    SELECT arac_id, COUNT(*)::int AS olcum_sayisi, MIN(km)::numeric(12,1) AS min_sayac, MAX(km)::numeric(12,1) AS max_sayac
    FROM (
      SELECT arac_id, km
      FROM yakitlar
      WHERE tarih >= $${startIdx} AND tarih <= $${endIdx} AND km IS NOT NULL AND km > 0
        AND arac_id IN (SELECT arac_id FROM erisebilir_araclar)
      UNION ALL
      SELECT arac_id, km
      FROM bakimlar
      WHERE tarih >= $${startIdx} AND tarih <= $${endIdx} AND km IS NOT NULL AND km > 0
        AND arac_id IN (SELECT arac_id FROM erisebilir_araclar)
      UNION ALL
      SELECT arac_id, sayac_degeri AS km
      FROM sayac_okumalari
      WHERE okuma_tarihi >= $${startIdx} AND okuma_tarihi <= $${endIdx} AND sayac_degeri IS NOT NULL AND sayac_degeri > 0
        AND arac_id IN (SELECT arac_id FROM erisebilir_araclar)
    ) s
    GROUP BY arac_id
  )
  SELECT
    ea.arac_id, ea.plaka, ea.marka, ea.model, ea.sayac_tipi, ea.guncel_km,
    COALESCE(yd.yakit_maliyet, 0)::numeric AS yakit_maliyet,
    COALESCE(yd.toplam_litre, 0)::numeric AS toplam_litre,
    COALESCE(bd.bakim_maliyet, 0)::numeric AS bakim_maliyet,
    COALESCE(pd.parca_maliyet, 0)::numeric AS parca_maliyet,
    ROUND(COALESCE(yd.yakit_maliyet, 0) + COALESCE(bd.bakim_maliyet, 0) + COALESCE(pd.parca_maliyet, 0), 2)::numeric AS toplam_maliyet,
    COALESCE(sn.olcum_sayisi, 0)::int AS olcum_sayisi,
    COALESCE(sn.min_sayac, 0)::numeric(12,1) AS min_sayac,
    COALESCE(sn.max_sayac, 0)::numeric(12,1) AS max_sayac,
    CASE WHEN COALESCE(sn.olcum_sayisi, 0) >= 2 AND COALESCE(sn.max_sayac, 0) > COALESCE(sn.min_sayac, 0)
         THEN ROUND(sn.max_sayac - sn.min_sayac, 1)::numeric
         ELSE 0::numeric END AS donem_mesafe,
    CASE WHEN COALESCE(sn.olcum_sayisi, 0) >= 2 AND COALESCE(sn.max_sayac, 0) > COALESCE(sn.min_sayac, 0)
         THEN ROUND((COALESCE(yd.yakit_maliyet, 0) + COALESCE(bd.bakim_maliyet, 0) + COALESCE(pd.parca_maliyet, 0)) / (sn.max_sayac - sn.min_sayac), 2)::numeric
         ELSE NULL END AS birim_maliyet,
    CASE WHEN COALESCE(sn.olcum_sayisi, 0) >= 2 AND COALESCE(sn.max_sayac, 0) > COALESCE(sn.min_sayac, 0) AND COALESCE(yd.toplam_litre, 0) > 0
         THEN CASE WHEN ea.sayac_tipi = 'SMH'
                   THEN ROUND(yd.toplam_litre / (sn.max_sayac - sn.min_sayac), 2)::numeric
                   ELSE ROUND((yd.toplam_litre / (sn.max_sayac - sn.min_sayac)) * 100, 2)::numeric END
         ELSE NULL END AS ort_tuketim
  FROM erisebilir_araclar ea
  LEFT JOIN yakit_donem yd ON yd.arac_id = ea.arac_id
  LEFT JOIN bakim_donem bd ON bd.arac_id = ea.arac_id
  LEFT JOIN parca_donem pd ON pd.arac_id = ea.arac_id
  LEFT JOIN sayac_noktalari sn ON sn.arac_id = ea.arac_id
`;

const buildParcaAlertCounts = (parcaRows, vehicleMap, bugun) => {
  const countsMap = new Map();
  for (const p of parcaRows) {
    const vehicle = vehicleMap.get(p.arac_id);
    if (!vehicle) continue;
    const alerts = evaluateParcaAlerts(
      { ...p, plaka: vehicle.plaka, sayac_tipi: vehicle.sayac_tipi, guncel_km: vehicle.guncel_km },
      bugun
    );
    if (alerts.length === 0) continue;
    const entry = countsMap.get(p.arac_id) || { kritik: 0, uyari: 0 };
    for (const alert of alerts) {
      if (alert.seviye === 'kritik') entry.kritik += 1;
      else if (alert.seviye === 'uyari') entry.uyari += 1;
    }
    countsMap.set(p.arac_id, entry);
  }
  return countsMap;
};

const scoreVehicle = (item, grupOrt, alertCounts) => {
  if (!item.veri_yeterli) {
    return {
      ...item,
      filo_sapma_yuzde: null,
      verimlilik_skoru: null,
      skor_durum: 'yetersiz_veri',
      nedenler: ['Dönem içi yeterli sayaç ölçümü yok'],
    };
  }

  const filo_sapma_yuzde =
    grupOrt !== null && grupOrt > 0 ? round1(((item.birim_maliyet - grupOrt) / grupOrt) * 100) : 0;
  const bakimOrani =
    item.toplam_maliyet > 0 ? (item.bakim_maliyet + item.parca_maliyet) / item.toplam_maliyet : 0;

  const kritikParcaSayisi = alertCounts?.kritik || 0;
  const uyariParcaSayisi = alertCounts?.uyari || 0;

  const penaltyCost = filo_sapma_yuzde > 0 ? Math.min(45, Math.round(filo_sapma_yuzde * 0.75)) : 0;
  const penaltyMaint = bakimOrani > 0.3 ? Math.min(30, Math.round((bakimOrani - 0.3) * 60)) : 0;
  const penaltyParts = Math.min(25, kritikParcaSayisi * 10 + uyariParcaSayisi * 4);

  const verimlilik_skoru = Math.max(0, Math.min(100, Math.round(100 - penaltyCost - penaltyMaint - penaltyParts)));
  const skor_durum = verimlilik_skoru >= 75 ? 'optimal' : verimlilik_skoru >= 50 ? 'izle' : 'yenileme_adayi';

  const nedenler = [];
  if (filo_sapma_yuzde >= 15) {
    nedenler.push(`Filo ortalamasının +%${Math.round(filo_sapma_yuzde)} üzerinde birim maliyet`);
  }
  if (bakimOrani >= 0.4) {
    nedenler.push(`Bakım ve parça gideri toplamın %${Math.round(bakimOrani * 100)}'i`);
  }
  if (kritikParcaSayisi > 0) {
    nedenler.push(`${kritikParcaSayisi} gecikmiş kritik parça`);
  } else if (uyariParcaSayisi > 0) {
    nedenler.push(`${uyariParcaSayisi} yaklaşan parça değişimi`);
  }
  if (nedenler.length === 0) {
    nedenler.push('Birim maliyet ve bakım yükü filo dengesinde');
  }

  return { ...item, filo_sapma_yuzde, verimlilik_skoru, skor_durum, nedenler };
};

const sortTcoVehicles = (a, b) => {
  if (a.veri_yeterli !== b.veri_yeterli) return a.veri_yeterli ? -1 : 1;
  if (a.veri_yeterli) {
    if (a.verimlilik_skoru !== b.verimlilik_skoru) return a.verimlilik_skoru - b.verimlilik_skoru;
    if (a.birim_maliyet !== b.birim_maliyet) return b.birim_maliyet - a.birim_maliyet;
  } else if (a.toplam_maliyet !== b.toplam_maliyet) {
    return b.toplam_maliyet - a.toplam_maliyet;
  }
  return String(a.plaka || '').localeCompare(String(b.plaka || ''), 'tr');
};

const computeTcoAnalysis = async (user, donemGun = 90) => {
  const bugun = bugunTR();
  const baslangicTarihi = gunEkleTR(bugun, -donemGun);
  const access = buildVehicleAccessFilter(user, 1);
  const startIdx = access.params.length + 1;
  const endIdx = startIdx + 1;
  const queryParams = [...access.params, baslangicTarihi, bugun];

  const vehicleSql = buildVehicleTcoQuery(access.clause, startIdx, endIdx);
  const parcaSql = `
    SELECT p.parca_id, p.arac_id, p.parca_adi, p.son_degisim_km, p.degisim_araligi_km, p.son_degisim_tarihi
    FROM parca_takip p
    INNER JOIN araclar a ON a.arac_id = p.arac_id
    WHERE (${access.clause}) AND a.arsivlendi_mi = FALSE
  `;

  const [vehicleRes, parcaRes] = await Promise.all([
    pool.query(vehicleSql, queryParams),
    pool.query(parcaSql, access.params),
  ]);

  const vehicleMap = new Map();
  const baseItems = vehicleRes.rows.map((row) => {
    vehicleMap.set(row.arac_id, row);
    const sayac_tipi = row.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
    const yakit_maliyet = toNum(row.yakit_maliyet);
    const bakim_maliyet = toNum(row.bakim_maliyet);
    const parca_maliyet = toNum(row.parca_maliyet);
    const toplam_litre = toNum(row.toplam_litre);
    const toplam_maliyet = toNum(row.toplam_maliyet);
    const donem_mesafe = toNum(row.donem_mesafe);
    const veri_yeterli = toNum(row.olcum_sayisi) >= 2 && donem_mesafe > 0;
    const birim_maliyet = row.birim_maliyet !== null && row.birim_maliyet !== undefined ? toNum(row.birim_maliyet) : null;
    const ort_tuketim = row.ort_tuketim !== null && row.ort_tuketim !== undefined ? toNum(row.ort_tuketim) : null;

    return {
      arac_id: row.arac_id,
      plaka: row.plaka,
      marka_model: [row.marka, row.model].filter(Boolean).join(' '),
      sayac_tipi,
      veri_yeterli,
      toplam_maliyet,
      yakit_maliyet,
      bakim_maliyet,
      parca_maliyet,
      toplam_litre,
      donem_mesafe,
      birim_maliyet,
      ort_tuketim,
    };
  });

  const kmValid = baseItems.filter((v) => v.veri_yeterli && v.sayac_tipi === 'KM');
  const smhValid = baseItems.filter((v) => v.veri_yeterli && v.sayac_tipi === 'SMH');
  const km_ort_birim_maliyet =
    kmValid.length > 0 ? round2(kmValid.reduce((acc, v) => acc + v.birim_maliyet, 0) / kmValid.length) : null;
  const smh_ort_birim_maliyet =
    smhValid.length > 0 ? round2(smhValid.reduce((acc, v) => acc + v.birim_maliyet, 0) / smhValid.length) : null;

  const parcaAlertCounts = buildParcaAlertCounts(parcaRes.rows, vehicleMap, bugun);
  const araclar = baseItems
    .map((item) => {
      const grupOrt = item.sayac_tipi === 'SMH' ? smh_ort_birim_maliyet : km_ort_birim_maliyet;
      return scoreVehicle(item, grupOrt, parcaAlertCounts.get(item.arac_id));
    })
    .sort(sortTcoVehicles);

  return {
    donem_gun: donemGun,
    ozet: {
      km_ort_birim_maliyet,
      smh_ort_birim_maliyet,
      yenileme_adayi_sayisi: araclar.filter((v) => v.skor_durum === 'yenileme_adayi').length,
      izle_sayisi: araclar.filter((v) => v.skor_durum === 'izle').length,
      yetersiz_veri_sayisi: araclar.filter((v) => v.skor_durum === 'yetersiz_veri').length,
    },
    araclar,
  };
};

module.exports = { computeTcoAnalysis };
