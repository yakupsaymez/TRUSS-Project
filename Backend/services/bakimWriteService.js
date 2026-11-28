const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { ileriTarihMi, tarihStr } = require('../utils/dateUtils');
const AppError = require('../utils/AppError');
const {
  assertNotArchived,
  assertOdometerChronology,
  aracSayaciniSenkronizeEt,
  sayacBirimi,
  normalizeMeterValue,
} = require('../utils/odometerGuard');
const { syncVehicleMeterTx, purgeShadowMeterReadingTx } = require('./meterSyncService');
const { bindSingleDocumentTx, softDeleteEntityDocumentsTx, hasFinanceAccess } = require('./docVaultService');

const PERIYODIK_SIFIRLAMA_HARITASI = {
  'Periyodik Bakım': ['Motor Yağı', 'Yağ Filtresi', 'Hava Filtresi', 'Hava Filtresi (İç/Dış)', 'Polen Filtresi', 'Polen / Kabin Filtresi'],
  'Yağ & Filtre Bakımı': ['Motor Yağı', 'Yağ Filtresi', 'Hava Filtresi', 'Hava Filtresi (İç/Dış)', 'Polen Filtresi', 'Polen / Kabin Filtresi', 'Yakıt / Su Ayırıcı Filtre'],
};

const extractFaturaFromNotlar = (rawNotlar) => {
  if (!rawNotlar) return null;
  const match = String(rawNotlar).match(/\[Fatura:\s*([^\]]+)\]/i);
  return match ? match[1].trim().slice(0, 80) || null : null;
};

const resolveFaturaNo = (explicitFaturaNo, rawNotlar) =>
  explicitFaturaNo !== undefined ? String(explicitFaturaNo || '').trim().slice(0, 80) || null : extractFaturaFromNotlar(rawNotlar);

const normalizeBelgeUrl = (raw) => String(raw || '').trim() || null;

const validateCalendarDate = (tarih) => {
  const gun = tarihStr(tarih);
  if (!gun) throw new AppError(400, 'INVALID_DATE', 'Geçersiz tarih formatı.');
  if (ileriTarihMi(tarih)) throw new AppError(400, 'FUTURE_DATE', 'İleri tarihli kayıt girilemez.');
  return gun;
};

const createBakimTx = async (client, actor, input, options = {}) => {
  const { arac_id: aracId, bakim_tipi, tarih, km, maliyet, notlar, aciklama, sifirla_parcalar } = input;
  const gun = validateCalendarDate(tarih);
  const notlarDegeri = notlar || aciklama || null;
  const canFinance = hasFinanceAccess(actor);
  let nextMaliyet = 0;
  if (options.trustedMaliyet !== undefined) {
    nextMaliyet = Number(options.trustedMaliyet);
  } else if (canFinance) {
    if (maliyet === undefined || maliyet === null || !Number.isFinite(Number(maliyet)) || Number(maliyet) < 0) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Geçerli bir bakım maliyeti belirtilmelidir.');
    }
    nextMaliyet = Number(maliyet);
  }
  const allowDoc = canFinance || options.trustedMaliyet !== undefined;
  const faturaNo = allowDoc ? resolveFaturaNo(input.fatura_no, notlarDegeri) : null;
  const belgeUrl = allowDoc ? normalizeBelgeUrl(input.belge_url) : null;
  const olusturanUserId = actor?.user_id || null;

  const { clause, params } = buildVehicleAccessFilter(actor, 2);
  const lockRes = await client.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.arsivlendi_mi
     FROM araclar a WHERE a.arac_id = $1 AND (${clause}) FOR UPDATE OF a`,
    [aracId, ...params]
  );
  if (lockRes.rowCount === 0) throw new AppError(403, null, 'Bu aracı duzenlemek icin yetkiniz yoktur.');
  const hedefArac = lockRes.rows[0];
  assertNotArchived(hedefArac, 'bakım kaydı');
  const normKm = normalizeMeterValue(km, hedefArac.sayac_tipi);
  await assertOdometerChronology(client, { aracId, tarih: gun, deger: normKm, sayacTipi: hedefArac.sayac_tipi });

  const inserted = await client.query(
    `INSERT INTO bakimlar (arac_id, bakim_tipi, tarih, km, maliyet, notlar, fatura_no, belge_url, olusturan_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [aracId, bakim_tipi, gun, normKm, nextMaliyet, notlarDegeri, faturaNo, belgeUrl, olusturanUserId]
  );
  const row = inserted.rows[0];
  await bindSingleDocumentTx(client, actor, { aracId, orgId: hedefArac.org_id, varlikTipi: 'bakim', varlikId: row.bakim_id, nextKey: belgeUrl, prevKey: null });

  const sifirlanacakParcalar = PERIYODIK_SIFIRLAMA_HARITASI[bakim_tipi] || null;
  if (sifirla_parcalar !== false && sifirlanacakParcalar) {
    await client.query(
      `UPDATE parca_takip SET son_degisim_km = $1, son_degisim_tarihi = $2
       WHERE arac_id = $3 AND COALESCE(son_degisim_km, 0) <= $1 AND parca_adi = ANY($4::text[])`,
      [normKm, gun, aracId, sifirlanacakParcalar]
    );
  }
  await syncVehicleMeterTx(client, actor, {
    aracId, sayacDegeri: normKm, okumaTarihi: gun, kaynak: options.meterKaynak || 'BAKIM', notlar: bakim_tipi, lockedArac: hedefArac,
  });
  const auditCtx = {
    eylem: 'BAKIM_EKLENDI', varlik_tipi: 'bakim', varlik_id: row.bakim_id, org_id: hedefArac.org_id,
    ozet: `${hedefArac.plaka} plakalı araca ${gun} tarihli "${bakim_tipi}" bakımı eklendi.`,
    detay: { plaka: hedefArac.plaka, bakim_tipi, tarih: gun, km: normKm, maliyet: nextMaliyet },
  };
  return { row, anomalyCtx: null, auditCtx };
};

const updateBakimTx = async (client, actor, input) => {
  const bakimId = Number(input.bakimId ?? input.bakim_id);
  const { arac_id, bakim_tipi, tarih, km, maliyet, notlar, aciklama } = input;
  const gun = validateCalendarDate(tarih);

  // İki Adımlı Kilit İdiyomu: 1) Kilitsiz ön-okuma -> 2) Sıralı araclar FOR UPDATE -> 3) bakimlar FOR UPDATE
  const { clause, params } = buildVehicleAccessFilter(actor, 2);
  const preQ = await client.query(
    `SELECT b.bakim_id, b.arac_id, a.org_id AS kaynak_org_id
     FROM bakimlar b INNER JOIN araclar a ON b.arac_id = a.arac_id WHERE b.bakim_id = $1 AND (${clause})`,
    [bakimId, ...params]
  );
  if (preQ.rowCount === 0) throw new AppError(404, null, 'Bakim kaydi bulunamadi veya yetkiniz yok.');

  const kaynakAracId = Number(preQ.rows[0].arac_id);
  const hedefAracId = Number(arac_id || kaynakAracId);
  if (!Number.isInteger(hedefAracId) || hedefAracId <= 0) throw new AppError(400, null, 'Geçersiz araç kimliği.');

  const lockIds = [...new Set([kaynakAracId, hedefAracId])].sort((a, b) => a - b);
  const kilitRes = await client.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.arsivlendi_mi
     FROM araclar a WHERE a.arac_id = ANY($1::int[]) AND (${clause}) ORDER BY a.arac_id ASC FOR UPDATE OF a`,
    [lockIds, ...params]
  );
  const kilitler = kilitRes.rows;
  const kaynakArac = kilitler.find((a) => Number(a.arac_id) === kaynakAracId);
  const hedefArac = kilitler.find((a) => Number(a.arac_id) === hedefAracId);
  if (!kaynakArac) throw new AppError(404, null, 'Bakim kaydi bulunamadi veya yetkiniz yok.');
  if (!hedefArac) {
    const crossQ = await client.query('SELECT org_id FROM araclar WHERE arac_id = $1', [hedefAracId]);
    if (crossQ.rowCount > 0 && Number(crossQ.rows[0].org_id) !== Number(kaynakArac.org_id)) {
      throw new AppError(403, 'CROSS_TENANT_FORBIDDEN', 'Kayıt farklı bir organizasyonun aracına taşınamaz.');
    }
    throw new AppError(403, 'FORBIDDEN_VEHICLE_ACCESS', 'Hedef araca erişim yetkiniz yoktur.');
  }
  if (kaynakAracId !== hedefAracId && Number(kaynakArac.org_id) !== Number(hedefArac.org_id)) {
    throw new AppError(403, 'CROSS_TENANT_FORBIDDEN', 'Kayıt farklı bir organizasyonun aracına taşınamaz.');
  }
  assertNotArchived(kilitler, 'bakım kaydı', 'güncellenemez');

  const childLockQ = await client.query('SELECT * FROM bakimlar WHERE bakim_id = $1 AND arac_id = $2 FOR UPDATE', [bakimId, kaynakAracId]);
  if (childLockQ.rowCount === 0) throw new AppError(404, null, 'Bakim kaydi bulunamadi veya yetkiniz yok.');
  const existing = childLockQ.rows[0];
  const eskiKm = existing.km;
  const mevcutFaturaNo = existing.fatura_no || null;
  const mevcutBelgeUrl = existing.belge_url || null;

  if (kaynakAracId !== hedefAracId && kaynakArac.sayac_tipi !== hedefArac.sayac_tipi) {
    throw new AppError(422, 'SAYAC_TIPI_UYUSMAZ', 'Kayıt farklı sayaç tipindeki (KM/SMH) bir araca taşınamaz.', {
      sayac_tipi: hedefArac.sayac_tipi, birim: sayacBirimi(hedefArac.sayac_tipi),
    });
  }
  await purgeShadowMeterReadingTx(client, { aracId: kaynakAracId, kaynak: 'BAKIM', okumaTarihi: existing.tarih, sayacDegeri: eskiKm });
  await purgeShadowMeterReadingTx(client, { aracId: kaynakAracId, kaynak: 'IS_EMRI', okumaTarihi: existing.tarih, sayacDegeri: eskiKm });
  const normKm = normalizeMeterValue(km, hedefArac.sayac_tipi);
  await assertOdometerChronology(client, { aracId: hedefAracId, tarih: gun, deger: normKm, sayacTipi: hedefArac.sayac_tipi, haricTablo: 'bakimlar', haricId: bakimId });

  const canFinance = hasFinanceAccess(actor);
  if (canFinance && (maliyet === undefined || maliyet === null || !Number.isFinite(Number(maliyet)) || Number(maliyet) < 0)) {
    throw new AppError(400, 'INVALID_AMOUNT', 'Geçerli bir bakım maliyeti belirtilmelidir.');
  }
  const nextMaliyet = canFinance ? Number(maliyet) : existing.maliyet;
  const notlarDegeri = notlar || aciklama || null;
  const faturaNo = canFinance
    ? (input.fatura_no !== undefined ? resolveFaturaNo(input.fatura_no, notlarDegeri) : (extractFaturaFromNotlar(notlarDegeri) ?? mevcutFaturaNo))
    : mevcutFaturaNo;
  const belgeUrl = canFinance ? (input.belge_url !== undefined ? normalizeBelgeUrl(input.belge_url) : mevcutBelgeUrl) : mevcutBelgeUrl;

  const updated = await client.query(
    `UPDATE bakimlar SET arac_id = $1, bakim_tipi = $2, tarih = $3, km = $4, maliyet = $5, notlar = $6, fatura_no = $7, belge_url = $8
     WHERE bakim_id = $9 RETURNING *`,
    [hedefAracId, bakim_tipi, gun, normKm, nextMaliyet, notlarDegeri, faturaNo, belgeUrl, bakimId]
  );

  await syncVehicleMeterTx(client, actor, { aracId: hedefAracId, sayacDegeri: normKm, okumaTarihi: gun, kaynak: 'BAKIM', notlar: bakim_tipi, lockedArac: hedefArac });
  await aracSayaciniSenkronizeEt(client, { aracId: hedefAracId, eskiKm: kaynakAracId === hedefAracId ? eskiKm : null });
  if (kaynakAracId !== hedefAracId) await aracSayaciniSenkronizeEt(client, { aracId: kaynakAracId, eskiKm });
  await bindSingleDocumentTx(client, actor, {
    aracId: hedefAracId, orgId: hedefArac.org_id, varlikTipi: 'bakim', varlikId: bakimId, nextKey: belgeUrl, prevKey: mevcutBelgeUrl, kaynakAracId,
  });
  const auditCtx = {
    eylem: 'BAKIM_GUNCELLENDI', varlik_tipi: 'bakim', varlik_id: bakimId, org_id: hedefArac.org_id,
    ozet: `${hedefArac.plaka} plakalı aracın ${gun} tarihli bakım kaydı güncellendi.`,
    detay: { plaka: hedefArac.plaka, bakim_tipi, tarih: gun, km: normKm, maliyet: nextMaliyet },
  };
  return { row: updated.rows[0], anomalyCtx: null, auditCtx };
};

const deleteBakimTx = async (client, actor, input) => {
  const bakimId = Number(input.bakimId ?? input.bakim_id);
  const { clause, params } = buildVehicleAccessFilter(actor, 2);
  const preQ = await client.query(
    `SELECT b.bakim_id, b.arac_id FROM bakimlar b INNER JOIN araclar a ON b.arac_id = a.arac_id WHERE b.bakim_id = $1 AND (${clause})`,
    [bakimId, ...params]
  );
  if (preQ.rowCount === 0) throw new AppError(404, null, 'Bakim kaydi bulunamadi');

  const aracId = Number(preQ.rows[0].arac_id);
  const aracLockQ = await client.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.arsivlendi_mi FROM araclar a WHERE a.arac_id = $1 AND (${clause}) FOR UPDATE OF a`,
    [aracId, ...params]
  );
  if (aracLockQ.rowCount === 0) throw new AppError(404, null, 'Bakim kaydi bulunamadi');
  const hedefArac = aracLockQ.rows[0];
  assertNotArchived(hedefArac, 'bakım kaydı', 'silinemez');

  const bakimLockQ = await client.query(
    'SELECT b.bakim_id, b.arac_id, b.km, b.bakim_tipi, b.tarih, b.maliyet FROM bakimlar b WHERE b.bakim_id = $1 AND b.arac_id = $2 FOR UPDATE',
    [bakimId, aracId]
  );
  if (bakimLockQ.rowCount === 0) throw new AppError(404, null, 'Bakim kaydi bulunamadi');
  const row = { ...bakimLockQ.rows[0], plaka: hedefArac.plaka, org_id: hedefArac.org_id };
  await purgeShadowMeterReadingTx(client, { aracId, kaynak: 'BAKIM', okumaTarihi: row.tarih, sayacDegeri: row.km });
  await purgeShadowMeterReadingTx(client, { aracId, kaynak: 'IS_EMRI', okumaTarihi: row.tarih, sayacDegeri: row.km });
  await softDeleteEntityDocumentsTx(client, { varlikTipi: 'bakim', varlikId: bakimId });
  await client.query('DELETE FROM bakimlar WHERE bakim_id = $1', [bakimId]);
  await aracSayaciniSenkronizeEt(client, { aracId, eskiKm: row.km });

  return {
    row,
    anomalyCtx: null,
    auditCtx: {
      eylem: 'BAKIM_SILINDI',
      varlik_tipi: 'bakim',
      varlik_id: bakimId,
      org_id: row.org_id,
      ozet: `${row.plaka} plakalı aracın ${row.tarih} tarihli bakım kaydı silindi.`,
      detay: { plaka: row.plaka, bakim_tipi: row.bakim_tipi, tarih: row.tarih, maliyet: row.maliyet },
    },
  };
};

module.exports = {
  PERIYODIK_SIFIRLAMA_HARITASI,
  createBakimTx,
  updateBakimTx,
  deleteBakimTx,
};
