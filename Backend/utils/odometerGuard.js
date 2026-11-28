const AppError = require('./AppError');
const {
  SAYAC_KAYNAKLARI,
  sayacBirimi,
  normalizeMeterValue,
  buildChronology422Body,
  computeMeterBoundsTx,
  assertMeterChronologyTx,
} = require('../services/meterSyncService');

// Araç satırlarını id sırasıyla kilitler (sıralı kilit = deadlock koruması)
const araclariKilitle = async (client, aracIdler) => {
  const idler = [...new Set((aracIdler || []).map(Number))]
    .filter((id) => Number.isInteger(id) && id > 0)
    .sort((a, b) => a - b);
  if (idler.length === 0) return [];
  const result = await client.query(
    `SELECT arac_id, org_id, plaka, marka, model, sayac_tipi, guncel_km, guncel_calisma_saati, arsivlendi_mi
     FROM araclar
     WHERE arac_id = ANY($1::int[])
     ORDER BY arac_id
     FOR UPDATE`,
    [idler]
  );
  return result.rows;
};

const assertNotArchived = (aracOrList, tur = 'kayıt', islem = 'eklenemez') => {
  const list = Array.isArray(aracOrList) ? aracOrList : [aracOrList];
  if (list.some((a) => a?.arsivlendi_mi)) {
    throw new AppError(409, 'VEHICLE_ARCHIVED', `Arşivlenmiş araca ${tur} ${islem}.`);
  }
};

const arsivliAracEngelle = async (client, res, aracOrList, tur = 'kayıt', islem = 'eklenemez') => {
  try {
    assertNotArchived(aracOrList, tur, islem);
    return false;
  } catch (err) {
    if (err instanceof AppError && err.statusCode === 409) {
      await client.query('ROLLBACK');
      res.status(err.statusCode).json(err.toBody());
      return true;
    }
    throw err;
  }
};

const sayacSinirlari = (client, opts) => computeMeterBoundsTx(client, opts);

const sayacIhlaliMi = (deger, { alt_sinir, ust_sinir }) =>
  deger < alt_sinir || (ust_sinir !== null && deger > ust_sinir);

const sayac422Govdesi = (deger, sinirlar, sayacTipi) => buildChronology422Body(deger, sinirlar, sayacTipi);

const assertOdometerChronology = (client, opts) => assertMeterChronologyTx(client, opts);

const syncVehicleOdometer = async (client, { aracId, sayacTipi, km }) => {
  if (km === null || km === undefined) return;
  const val = normalizeMeterValue(km, sayacTipi);
  const col = sayacTipi === 'SMH' ? 'guncel_calisma_saati' : 'guncel_km';
  await client.query(
    `UPDATE araclar SET ${col} = GREATEST(COALESCE(${col}, 0), $1::numeric(12,1)) WHERE arac_id = $2`,
    [val, aracId]
  );
};

// Güncelleme/silme sonrası araclar.guncel_km veya guncel_calisma_saati değerini ondalık kaybı olmadan senkronize eder
const aracSayaciniSenkronizeEt = async (client, { aracId, eskiKm = null }) => {
  const aracRes = await client.query(
    `SELECT sayac_tipi, COALESCE(guncel_km, 0)::numeric(12,1) AS guncel_km,
            COALESCE(guncel_calisma_saati, 0)::numeric(12,1) AS guncel_calisma_saati
     FROM araclar WHERE arac_id = $1`,
    [aracId]
  );
  if (aracRes.rowCount === 0) return;

  const ozetRes = await client.query(
    `SELECT COUNT(*)::int AS kayit_sayisi, COALESCE(MAX(km), 0)::numeric(12,1) AS max_kayit
     FROM (
       SELECT km::numeric(12,1) AS km FROM yakitlar WHERE arac_id = $1 AND km IS NOT NULL
       UNION ALL
       SELECT km::numeric(12,1) AS km FROM bakimlar WHERE arac_id = $1 AND km IS NOT NULL
       UNION ALL
       SELECT sayac_degeri::numeric(12,1) AS km FROM zimmet_muayeneleri WHERE arac_id = $1 AND sayac_degeri IS NOT NULL
       UNION ALL
       SELECT sayac_degeri::numeric(12,1) AS km FROM sayac_okumalari WHERE arac_id = $1 AND sayac_degeri IS NOT NULL
     ) t`,
    [aracId]
  );

  const arac = aracRes.rows[0];
  const isSmh = arac.sayac_tipi === 'SMH';
  const mevcutSayac = Number(isSmh ? arac.guncel_calisma_saati : arac.guncel_km);
  const eski = eskiKm != null ? Number(eskiKm) : null;
  const kayitSayisi = Number(ozetRes.rows[0]?.kayit_sayisi || 0);
  const maxKayit = Number(ozetRes.rows[0]?.max_kayit || 0);

  let yeniSayac;
  if (eski !== null && Math.abs(mevcutSayac - eski) < 1e-6) {
    if (kayitSayisi > 0) {
      yeniSayac = maxKayit;
    } else {
      const parcaRes = await client.query(
        `SELECT COALESCE(MAX(son_degisim_km), 0)::numeric(12,1) AS max_parca
         FROM parca_takip WHERE arac_id = $1 AND son_degisim_km IS NOT NULL`,
        [aracId]
      );
      const maxParca = Number(parcaRes.rows[0]?.max_parca || 0);
      yeniSayac = maxParca > 0 ? maxParca : mevcutSayac;
    }
  } else {
    yeniSayac = Math.max(mevcutSayac, maxKayit);
  }

  if (Math.abs(yeniSayac - mevcutSayac) >= 1e-6) {
    const col = isSmh ? 'guncel_calisma_saati' : 'guncel_km';
    await client.query(`UPDATE araclar SET ${col} = $1::numeric(12,1) WHERE arac_id = $2`, [yeniSayac, aracId]);
  }
};

module.exports = {
  SAYAC_KAYNAKLARI, sayacBirimi, normalizeMeterValue, araclariKilitle,
  assertNotArchived, arsivliAracEngelle, assertOdometerChronology,
  syncVehicleOdometer, aracSayaciniSenkronizeEt, sayacSinirlari, sayacIhlaliMi, sayac422Govdesi,
};
