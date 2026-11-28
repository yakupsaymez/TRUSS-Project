const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { tarihStr, bugunTR } = require('./dateUtils');
const { sayacBirimi } = require('./odometerGuard');
const { normalizePlate } = require('./csvTrHelpers');

const round2 = (n) => Math.round(n * 100) / 100;

const loadAccessibleVehicles = async (db, user) => {
  const { clause, params } = buildVehicleAccessFilter(user, 1);
  const res = await db.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.arsivlendi_mi,
            COALESCE(a.guncel_km, 0)::numeric(12,1) AS guncel_km,
            COALESCE(a.guncel_calisma_saati, 0)::numeric(12,1) AS guncel_calisma_saati,
            a.depo_kapasitesi_l, a.hedef_tuketim, v.yakit_tipi AS arac_yakit_tipi
     FROM araclar a LEFT JOIN ref_arac_varyantlari v ON v.varyant_id = a.varyant_id
     WHERE (${clause})`,
    params
  );
  return new Map(res.rows.map((r) => [normalizePlate(r.plaka), r]));
};

const loadUnifiedOdometerPoints = async (db, aracIds) => {
  const allPoints = new Map();
  const fuelPoints = new Map();
  if (aracIds.length === 0) return { allPoints, fuelPoints };
  const res = await db.query(
    `SELECT arac_id, tarih, km::numeric(12,1) AS km, 'yakit' AS kaynak FROM yakitlar WHERE arac_id = ANY($1::int[]) AND km IS NOT NULL
     UNION ALL
     SELECT arac_id, tarih, km::numeric(12,1) AS km, 'bakim' AS kaynak FROM bakimlar WHERE arac_id = ANY($1::int[]) AND km IS NOT NULL
     UNION ALL
     SELECT arac_id, muayene_tarihi AS tarih, sayac_degeri::numeric(12,1) AS km, 'muayene' AS kaynak FROM zimmet_muayeneleri WHERE arac_id = ANY($1::int[]) AND sayac_degeri IS NOT NULL
     UNION ALL
     SELECT arac_id, okuma_tarihi AS tarih, sayac_degeri::numeric(12,1) AS km, 'sayac' AS kaynak FROM sayac_okumalari WHERE arac_id = ANY($1::int[]) AND sayac_degeri IS NOT NULL`,
    [aracIds]
  );
  for (const r of res.rows) {
    const pt = { tarih: tarihStr(r.tarih), km: Number(r.km) };
    if (!allPoints.has(r.arac_id)) allPoints.set(r.arac_id, []);
    allPoints.get(r.arac_id).push(pt);
    if (r.kaynak === 'yakit' && pt.km > 0) {
      if (!fuelPoints.has(r.arac_id)) fuelPoints.set(r.arac_id, []);
      fuelPoints.get(r.arac_id).push(pt);
    }
  }
  return { allPoints, fuelPoints };
};

const checkChronologyPoint = (pts, vehicle, tarih, sayacVal, todayTR = bugunTR()) => {
  const sayacTipi = vehicle.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
  let alt = 0;
  let ust = null;
  for (const p of pts) {
    if (p.tarih <= tarih && p.km > alt) alt = p.km;
    if (p.tarih > tarih && (ust === null || p.km < ust)) ust = p.km;
  }
  if (tarih >= todayTR) {
    alt = Math.max(alt, Number(sayacTipi === 'SMH' ? vehicle.guncel_calisma_saati : vehicle.guncel_km));
  }
  if (sayacVal < alt || (ust !== null && sayacVal > ust)) {
    const aralik = ust === null ? `en az ${alt} ${sayacBirimi(sayacTipi)}` : `${alt} - ${ust} ${sayacBirimi(sayacTipi)}`;
    return { ok: false, neden_kodu: 'SAYAC_KRONOLOJI_IHLALI', neden_mesaj: `Sayaç (${sayacVal}) izin verilen aralığın dışında (${aralik}).` };
  }
  return { ok: true };
};

const applyLockedVehicles = (byPlate, lockMap) => {
  for (const v of byPlate.values()) {
    const l = lockMap.get(v.arac_id);
    if (l) Object.assign(v, { sayac_tipi: l.sayac_tipi, guncel_km: Number(l.guncel_km || 0), guncel_calisma_saati: Number(l.guncel_calisma_saati || 0), arsivlendi_mi: Boolean(l.arsivlendi_mi) });
  }
};

module.exports = {
  round2,
  loadAccessibleVehicles,
  loadUnifiedOdometerPoints,
  checkChronologyPoint,
  applyLockedVehicles,
};
