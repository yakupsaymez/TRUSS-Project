const AppError = require('../utils/AppError');
const { bugunTR, tarihStr, ileriTarihMi } = require('../utils/dateUtils');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');

const SAYAC_KAYNAKLARI = Object.freeze({
  bakimlar: 'bakim_id', yakitlar: 'yakit_id', zimmet_muayeneleri: 'muayene_id', sayac_okumalari: 'okuma_id',
});
const VALID_LOG_SOURCES = new Set(['MANUEL', 'YAKIT', 'BAKIM', 'MUAYENE', 'IS_EMRI']);
const MAX_METER_VALUE = 99999999999.9;
const sayacBirimi = (sayacTipi) => (sayacTipi === 'SMH' ? 'saat' : 'km');

const normalizeMeterValue = (raw, sayacTipi = 'KM') => {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > MAX_METER_VALUE) throw new AppError(400, 'INVALID_ODOMETER', 'Geçersiz sayaç değeri.');
  if (sayacTipi === 'SMH') {
    const scaled = Math.round(num * 10);
    if (Math.abs(num * 10 - scaled) > 1e-6) throw new AppError(400, 'INVALID_ODOMETER', 'SMH çalışma saati en fazla 1 ondalık basamak içerebilir.');
    return scaled / 10;
  }
  if (!Number.isInteger(num)) throw new AppError(400, 'INVALID_ODOMETER', 'KM sayaçlı araçlarda sayaç değeri tam sayı olmalıdır.');
  return num;
};

const buildChronology422Body = (deger, sinirlar, sayacTipi) => {
  const birim = sayacBirimi(sayacTipi);
  const fmt = (n) => Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 1 });
  const aralik = sinirlar.ust_sinir === null
    ? `en az ${fmt(sinirlar.alt_sinir)} ${birim}`
    : `${fmt(sinirlar.alt_sinir)} – ${fmt(sinirlar.ust_sinir)} ${birim}`;
  return {
    code: 'SAYAC_KRONOLOJI_IHLALI',
    message: `Girilen sayaç (${fmt(deger)} ${birim}) bu tarih için izin verilen aralığın dışında (${aralik}).`,
    alt_sinir: Number(sinirlar.alt_sinir),
    ust_sinir: sinirlar.ust_sinir === null || sinirlar.ust_sinir === undefined ? null : Number(sinirlar.ust_sinir),
    sayac_tipi: sayacTipi, birim,
  };
};

const computeMeterBoundsTx = async (client, { aracId, tarih, haricTablo = null, haricId = null }) => {
  if (haricTablo !== null && !Object.prototype.hasOwnProperty.call(SAYAC_KAYNAKLARI, haricTablo)) {
    throw new Error(`Geçersiz sayaç kaynağı: ${haricTablo}`);
  }
  const haricFiltre = (tablo) =>
    `AND ($3::text IS DISTINCT FROM '${tablo}' OR ${SAYAC_KAYNAKLARI[tablo]} <> $4::bigint)`;

  const res = await client.query(
    `WITH kayitlar AS (
       SELECT tarih, km::numeric(12,1) AS km FROM yakitlar WHERE arac_id = $1 AND km IS NOT NULL ${haricFiltre('yakitlar')}
       UNION ALL
       SELECT tarih, km::numeric(12,1) AS km FROM bakimlar WHERE arac_id = $1 AND km IS NOT NULL ${haricFiltre('bakimlar')}
       UNION ALL
       SELECT muayene_tarihi AS tarih, sayac_degeri::numeric(12,1) AS km FROM zimmet_muayeneleri WHERE arac_id = $1 AND sayac_degeri IS NOT NULL ${haricFiltre('zimmet_muayeneleri')}
       UNION ALL
       SELECT okuma_tarihi AS tarih, sayac_degeri::numeric(12,1) AS km FROM sayac_okumalari WHERE arac_id = $1 AND sayac_degeri IS NOT NULL ${haricFiltre('sayac_okumalari')}
     )
     SELECT
       COALESCE(MAX(km) FILTER (WHERE tarih <= $2::date), 0)::numeric(12,1) AS alt_sinir,
       MIN(km) FILTER (WHERE tarih > $2::date)::numeric(12,1) AS ust_sinir,
       COUNT(*)::int AS kayit_sayisi
     FROM kayitlar`,
    [aracId, tarih, haricTablo, haricId]
  );

  const row = res.rows[0] || {};
  let altSinir = Number(row.alt_sinir || 0);
  let ustSinir = row.ust_sinir === null || row.ust_sinir === undefined ? null : Number(row.ust_sinir);
  const kayitSayisi = Number(row.kayit_sayisi || 0);

  if (haricTablo === null && tarih >= bugunTR()) {
    const aracRes = await client.query(
      `SELECT sayac_tipi, COALESCE(guncel_km, 0)::numeric(12,1) AS guncel_km,
              COALESCE(guncel_calisma_saati, 0)::numeric(12,1) AS guncel_calisma_saati
       FROM araclar WHERE arac_id = $1`,
      [aracId]
    );
    if (aracRes.rowCount > 0) {
      const a = aracRes.rows[0];
      const mevcutSayac = Number(a.sayac_tipi === 'SMH' ? a.guncel_calisma_saati : a.guncel_km);
      altSinir = Math.max(altSinir, mevcutSayac);
    }
  }
  void kayitSayisi;
  return { alt_sinir: altSinir, ust_sinir: ustSinir };
};

const assertMeterChronologyTx = async (client, { aracId, tarih, deger, sayacTipi, haricTablo = null, haricId = null }) => {
  if (deger === null || deger === undefined) return;
  const normalized = normalizeMeterValue(deger, sayacTipi);
  const sinirlar = await computeMeterBoundsTx(client, { aracId, tarih, haricTablo, haricId });
  if (normalized < sinirlar.alt_sinir || (sinirlar.ust_sinir !== null && normalized > sinirlar.ust_sinir)) {
    const body = buildChronology422Body(normalized, sinirlar, sayacTipi);
    throw new AppError(422, body.code, body.message, {
      alt_sinir: body.alt_sinir, ust_sinir: body.ust_sinir, sayac_tipi: body.sayac_tipi, birim: body.birim,
    });
  }
};

const assertVehicleScalarNotRolledBackTx = async (client, mevcutArac, hedefSayac, sayacTipi) => {
  const normalized = normalizeMeterValue(hedefSayac, sayacTipi);
  const aracId = Number(mevcutArac.arac_id);
  const res = await client.query(
    `SELECT GREATEST(
       COALESCE((SELECT MAX(km) FROM yakitlar WHERE arac_id = $1), 0),
       COALESCE((SELECT MAX(km) FROM bakimlar WHERE arac_id = $1), 0),
       COALESCE((SELECT MAX(sayac_degeri) FROM zimmet_muayeneleri WHERE arac_id = $1), 0),
       COALESCE((SELECT MAX(sayac_degeri) FROM sayac_okumalari WHERE arac_id = $1), 0)
     )::numeric(12,1) AS max_tarihce`,
    [aracId]
  );
  const mevcutSkaler = sayacTipi === mevcutArac.sayac_tipi
    ? Number(sayacTipi === 'SMH' ? mevcutArac.guncel_calisma_saati || 0 : mevcutArac.guncel_km || 0)
    : 0;
  const altSinir = Math.max(mevcutSkaler, Number(res.rows[0]?.max_tarihce || 0));
  if (normalized < altSinir) {
    const body = buildChronology422Body(normalized, { alt_sinir: altSinir, ust_sinir: null }, sayacTipi);
    throw new AppError(422, body.code, body.message, {
      alt_sinir: body.alt_sinir, ust_sinir: null, sayac_tipi: body.sayac_tipi, birim: body.birim, max_kayitli_sayac: body.alt_sinir,
    });
  }
  return normalized;
};

const purgeShadowMeterReadingTx = async (client, { aracId, kaynak, okumaTarihi, sayacDegeri }) => {
  if (!aracId || !kaynak || !okumaTarihi || sayacDegeri === null || sayacDegeri === undefined) return;
  await client.query(
    `DELETE FROM sayac_okumalari
     WHERE okuma_id = (
       SELECT okuma_id FROM sayac_okumalari
       WHERE arac_id = $1 AND kaynak = $2 AND okuma_tarihi = $3::date AND sayac_degeri = $4::numeric(12,1)
       ORDER BY okuma_id DESC LIMIT 1
     )`,
    [aracId, kaynak, okumaTarihi, Number(sayacDegeri)]
  );
};

const syncVehicleMeterTx = async (client, actor, { aracId, sayacDegeri, okumaTarihi, kaynak = 'MANUEL', notlar = null, lockedArac = null }) => {
  if (sayacDegeri === null || sayacDegeri === undefined) return null;
  const src = VALID_LOG_SOURCES.has(kaynak) ? kaynak : 'MANUEL';
  const gun = tarihStr(okumaTarihi || bugunTR());
  if (!gun) throw new AppError(400, 'INVALID_DATE', 'Geçersiz okuma tarihi.');
  if (ileriTarihMi(gun)) throw new AppError(422, 'FUTURE_DATE', 'İleri tarihli sayaç okuması kaydedilemez.');

  let arac = lockedArac;
  if (!arac) {
    const { clause, params } = buildVehicleAccessFilter(actor, 2);
    const lockQ = await client.query(
      `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.arsivlendi_mi
       FROM araclar a WHERE a.arac_id = $1 AND (${clause}) FOR UPDATE OF a`,
      [Number(aracId), ...params]
    );
    if (lockQ.rowCount === 0) throw new AppError(403, 'FORBIDDEN_VEHICLE_ACCESS', 'Bu araca sayaç kaydetme yetkiniz yoktur.');
    arac = lockQ.rows[0];
  }
  if (arac.arsivlendi_mi) throw new AppError(409, 'VEHICLE_ARCHIVED', 'Arşivlenmiş araca sayaç okuması eklenemez.');

  const sayacTipi = arac.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
  const normalized = normalizeMeterValue(sayacDegeri, sayacTipi);
  if (!lockedArac) {
    await assertMeterChronologyTx(client, { aracId: arac.arac_id, tarih: gun, deger: normalized, sayacTipi });
  }

  const onceki = Number(sayacTipi === 'SMH' ? arac.guncel_calisma_saati || 0 : arac.guncel_km || 0);
  const cleanNot = notlar ? String(notlar).trim().slice(0, 500) || null : null;
  const ins = await client.query(
    `INSERT INTO sayac_okumalari (org_id, arac_id, okuyan_user_id, sayac_tipi, sayac_degeri, onceki_deger, kaynak, okuma_tarihi, notlar)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9)
     RETURNING *, okuma_tarihi::text AS okuma_tarihi`,
    [arac.org_id, arac.arac_id, actor?.user_id || null, sayacTipi, normalized, onceki, src, gun, cleanNot]
  );

  const col = sayacTipi === 'SMH' ? 'guncel_calisma_saati' : 'guncel_km';
  const updArac = await client.query(
    `UPDATE araclar SET ${col} = GREATEST(COALESCE(${col}, 0), $1::numeric(12,1)) WHERE arac_id = $2
     RETURNING arac_id, plaka, sayac_tipi, guncel_km, guncel_calisma_saati`,
    [normalized, arac.arac_id]
  );
  return { okuma: ins.rows[0], arac: updArac.rows[0] };
};

const listVehicleMeterHistory = async (db, actor, aracId, { limit = 100 } = {}) => {
  const { clause, params } = buildVehicleAccessFilter(actor, 2);
  const aracRes = await db.query(
    `SELECT a.arac_id, a.plaka, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati
     FROM araclar a WHERE a.arac_id = $1 AND (${clause})`,
    [Number(aracId), ...params]
  );
  if (aracRes.rowCount === 0) {
    if (actor?.role === 'DRIVER') {
      throw new AppError(403, 'FORBIDDEN_VEHICLE_ACCESS', 'Bu araca erişim yetkiniz yoktur.');
    }
    throw new AppError(404, 'VEHICLE_NOT_FOUND', 'Araç bulunamadı.');
  }
  const arac = aracRes.rows[0];
  const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));

  const histRes = await db.query(
    `WITH birlesik AS (
       SELECT so.okuma_id::bigint AS ref_id, so.okuma_tarihi::text AS okuma_tarihi, so.sayac_degeri, so.onceki_deger, so.kaynak, so.notlar, so.olusturma_tarihi, u.ad_soyad AS okuyan_ad
       FROM sayac_okumalari so LEFT JOIN users u ON u.user_id = so.okuyan_user_id WHERE so.arac_id = $1
       UNION ALL
       SELECT y.yakit_id::bigint AS ref_id, y.tarih::text AS okuma_tarihi, y.km AS sayac_degeri, NULL::numeric AS onceki_deger, 'YAKIT'::varchar AS kaynak, y.notlar, (y.tarih::timestamp AT TIME ZONE 'Europe/Istanbul') AS olusturma_tarihi, u.ad_soyad AS okuyan_ad
       FROM yakitlar y LEFT JOIN users u ON u.user_id = y.olusturan_user_id
       WHERE y.arac_id = $1 AND y.km IS NOT NULL AND y.km > 0
         AND NOT EXISTS (SELECT 1 FROM sayac_okumalari s2 WHERE s2.arac_id = $1 AND s2.kaynak = 'YAKIT' AND s2.okuma_tarihi = y.tarih AND s2.sayac_degeri = y.km)
       UNION ALL
       SELECT b.bakim_id::bigint AS ref_id, b.tarih::text AS okuma_tarihi, b.km AS sayac_degeri, NULL::numeric AS onceki_deger, 'BAKIM'::varchar AS kaynak, b.bakim_tipi AS notlar, (b.tarih::timestamp AT TIME ZONE 'Europe/Istanbul') AS olusturma_tarihi, u.ad_soyad AS okuyan_ad
       FROM bakimlar b LEFT JOIN users u ON u.user_id = b.olusturan_user_id
       WHERE b.arac_id = $1 AND b.km IS NOT NULL AND b.km > 0
         AND NOT EXISTS (SELECT 1 FROM sayac_okumalari s2 WHERE s2.arac_id = $1 AND s2.kaynak IN ('BAKIM', 'IS_EMRI') AND s2.okuma_tarihi = b.tarih AND s2.sayac_degeri = b.km)
       UNION ALL
       SELECT zm.muayene_id::bigint AS ref_id, zm.muayene_tarihi::text AS okuma_tarihi, zm.sayac_degeri, NULL::numeric AS onceki_deger, 'MUAYENE'::varchar AS kaynak, zm.notlar, zm.olusturma_tarihi, u.ad_soyad AS okuyan_ad
       FROM zimmet_muayeneleri zm LEFT JOIN users u ON u.user_id = zm.yapan_user_id
       WHERE zm.arac_id = $1 AND zm.sayac_degeri IS NOT NULL AND zm.sayac_degeri > 0
         AND NOT EXISTS (SELECT 1 FROM sayac_okumalari s2 WHERE s2.arac_id = $1 AND s2.kaynak = 'MUAYENE' AND s2.okuma_tarihi = zm.muayene_tarihi AND s2.sayac_degeri = zm.sayac_degeri)
     )
     SELECT * FROM birlesik ORDER BY okuma_tarihi DESC, sayac_degeri DESC, ref_id DESC LIMIT $2`,
    [arac.arac_id, safeLimit]
  );

  const isSmh = arac.sayac_tipi === 'SMH';
  return {
    arac_id: arac.arac_id, plaka: arac.plaka, sayac_tipi: isSmh ? 'SMH' : 'KM',
    guncel_sayac: Number(isSmh ? arac.guncel_calisma_saati || 0 : arac.guncel_km || 0), okumalar: histRes.rows,
  };
};

module.exports = {
  SAYAC_KAYNAKLARI, sayacBirimi, normalizeMeterValue, buildChronology422Body,
  computeMeterBoundsTx, assertMeterChronologyTx, assertVehicleScalarNotRolledBackTx,
  purgeShadowMeterReadingTx, syncVehicleMeterTx, listVehicleMeterHistory,
};
