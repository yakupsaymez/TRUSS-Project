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

const extractFaturaFromNotlar = (rawNotlar) => {
  if (!rawNotlar) return null;
  const match = String(rawNotlar).match(/\[Fatura:\s*([^\]]+)\]/i);
  if (!match) return null;
  return match[1].trim().slice(0, 80) || null;
};

const resolveFaturaNo = (explicitFaturaNo, rawNotlar) => {
  if (explicitFaturaNo !== undefined) {
    return String(explicitFaturaNo || '').trim().slice(0, 80) || null;
  }
  return extractFaturaFromNotlar(rawNotlar);
};

const normalizeVaultKey = (raw) => String(raw || '').trim() || null;

const resolveNotlarAndStation = (rawIstasyon, rawNotlar) => {
  const st = typeof rawIstasyon === 'string' ? rawIstasyon.trim() : '';
  if (!st) return rawNotlar || null;
  if (!rawNotlar) return st;
  return String(rawNotlar).includes(st) ? String(rawNotlar) : `${st} · ${rawNotlar}`;
};

const validateCalendarDate = (tarih) => {
  const gun = tarihStr(tarih);
  if (!gun) throw new AppError(400, 'INVALID_DATE', 'Geçersiz tarih formatı.');
  if (ileriTarihMi(tarih)) throw new AppError(400, 'FUTURE_DATE', 'İleri tarihli kayıt girilemez.');
  return gun;
};

const createYakitTx = async (client, actor, input) => {
  const { arac_id: aracId, yakit_tipi, tarih, litre, tutar, km, notlar, istasyon } = input;
  const gun = validateCalendarDate(tarih);
  const sayisalKm = km !== undefined && km !== '' && km !== null ? Number(km) : null;
  const notlarDegeri = resolveNotlarAndStation(istasyon, notlar);
  const faturaNo = resolveFaturaNo(input.fatura_no, notlarDegeri);
  const belgeAnahtari = normalizeVaultKey(input.belge_anahtari);
  const olusturanUserId = actor?.user_id || null;

  const { clause, params } = buildVehicleAccessFilter(actor, 2);
  const lockRes = await client.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.arsivlendi_mi
     FROM araclar a WHERE a.arac_id = $1 AND (${clause}) FOR UPDATE OF a`,
    [aracId, ...params]
  );
  if (lockRes.rowCount === 0) {
    throw new AppError(403, null, 'Bu aracı duzenlemek icin yetkiniz yoktur.');
  }
  const hedefArac = lockRes.rows[0];
  assertNotArchived(hedefArac, 'yakıt kaydı');
  const normKm = sayisalKm !== null ? normalizeMeterValue(sayisalKm, hedefArac.sayac_tipi) : null;
  await assertOdometerChronology(client, {
    aracId,
    tarih: gun,
    deger: normKm,
    sayacTipi: hedefArac.sayac_tipi,
  });

  const inserted = await client.query(
    `INSERT INTO yakitlar (arac_id, yakit_tipi, tarih, litre, tutar, km, notlar, fatura_no, olusturan_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [aracId, yakit_tipi || null, gun, litre, tutar, normKm, notlarDegeri, faturaNo, olusturanUserId]
  );
  const row = inserted.rows[0];
  await bindSingleDocumentTx(client, actor, { aracId, orgId: hedefArac.org_id, varlikTipi: 'yakit', varlikId: row.yakit_id, nextKey: belgeAnahtari, prevKey: null });
  if (normKm !== null) {
    await syncVehicleMeterTx(client, actor, { aracId, sayacDegeri: normKm, okumaTarihi: gun, kaynak: 'YAKIT', notlar: notlarDegeri, lockedArac: hedefArac });
  }
  const auditCtx = {
    eylem: 'YAKIT_EKLENDI', varlik_tipi: 'yakit', varlik_id: row.yakit_id, org_id: hedefArac.org_id,
    ozet: `${hedefArac.plaka} plakalı araca ${gun} tarihli yakıt kaydı eklendi (${litre} L).`,
    detay: { plaka: hedefArac.plaka, tarih: gun, litre, tutar, km: normKm },
  };
  return { row, anomalyCtx: { yakitId: row.yakit_id, mode: 'create' }, auditCtx };
};

const updateYakitTx = async (client, actor, input) => {
  const yakitId = Number(input.yakitId ?? input.yakit_id);
  const { arac_id, yakit_tipi, tarih, litre, tutar, km, notlar } = input;
  const gun = validateCalendarDate(tarih);
  const sayisalKm = km !== undefined && km !== '' && km !== null ? Number(km) : null;

  // İki Adımlı Kilit İdiyomu: 1) Kilitsiz ön-okuma -> 2) Sıralı araclar FOR UPDATE -> 3) yakitlar FOR UPDATE
  const { clause, params } = buildVehicleAccessFilter(actor, 2);
  const preQ = await client.query(
    `SELECT y.yakit_id, y.arac_id, a.org_id AS kaynak_org_id
     FROM yakitlar y
     INNER JOIN araclar a ON y.arac_id = a.arac_id
     WHERE y.yakit_id = $1 AND (${clause})`,
    [yakitId, ...params]
  );
  if (preQ.rowCount === 0) {
    throw new AppError(404, null, 'Yakit kaydi bulunamadi veya yetkiniz yok.');
  }

  const pre = preQ.rows[0];
  const kaynakAracId = Number(pre.arac_id);
  const hedefAracId = Number(arac_id || kaynakAracId);
  if (!Number.isInteger(hedefAracId) || hedefAracId <= 0) {
    throw new AppError(400, null, 'Geçersiz araç kimliği.');
  }

  const lockIds = [...new Set([kaynakAracId, hedefAracId])].sort((a, b) => a - b);
  const kilitRes = await client.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.arsivlendi_mi
     FROM araclar a WHERE a.arac_id = ANY($1::int[]) AND (${clause}) ORDER BY a.arac_id ASC FOR UPDATE OF a`,
    [lockIds, ...params]
  );
  const kilitler = kilitRes.rows;
  const kaynakArac = kilitler.find((a) => Number(a.arac_id) === kaynakAracId);
  const hedefArac = kilitler.find((a) => Number(a.arac_id) === hedefAracId);
  if (!kaynakArac) {
    throw new AppError(404, null, 'Yakit kaydi bulunamadi veya yetkiniz yok.');
  }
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
  assertNotArchived(kilitler, 'yakıt kaydı', 'güncellenemez');

  const childLockQ = await client.query(
    `SELECT * FROM yakitlar WHERE yakit_id = $1 AND arac_id = $2 FOR UPDATE`,
    [yakitId, kaynakAracId]
  );
  if (childLockQ.rowCount === 0) {
    throw new AppError(404, null, 'Yakit kaydi bulunamadi veya yetkiniz yok.');
  }
  const existing = childLockQ.rows[0];
  const eskiKm = existing.km;
  const mevcutFaturaNo = existing.fatura_no || null;

  if (kaynakAracId !== hedefAracId && kaynakArac.sayac_tipi !== hedefArac.sayac_tipi) {
    throw new AppError(
      422,
      'SAYAC_TIPI_UYUSMAZ',
      'Kayıt farklı sayaç tipindeki (KM/SMH) bir araca taşınamaz.',
      { sayac_tipi: hedefArac.sayac_tipi, birim: sayacBirimi(hedefArac.sayac_tipi) }
    );
  }

  await purgeShadowMeterReadingTx(client, { aracId: kaynakAracId, kaynak: 'YAKIT', okumaTarihi: existing.tarih, sayacDegeri: eskiKm });
  const normKm = sayisalKm !== null ? normalizeMeterValue(sayisalKm, hedefArac.sayac_tipi) : null;
  await assertOdometerChronology(client, {
    aracId: hedefAracId,
    tarih: gun,
    deger: normKm,
    sayacTipi: hedefArac.sayac_tipi,
    haricTablo: 'yakitlar',
    haricId: yakitId,
  });

  const canFinance = hasFinanceAccess(actor);
  if (canFinance && (tutar === undefined || tutar === null || tutar === '' || !Number.isFinite(Number(tutar)) || Number(tutar) <= 0)) {
    throw new AppError(400, 'INVALID_AMOUNT', 'Geçerli bir tutar belirtilmelidir.');
  }
  const nextTutar = canFinance ? Number(tutar) : existing.tutar;
  const notlarDegeri = resolveNotlarAndStation(input.istasyon, notlar);
  const faturaNo = canFinance
    ? (input.fatura_no !== undefined ? resolveFaturaNo(input.fatura_no, notlarDegeri) : (extractFaturaFromNotlar(notlarDegeri) ?? mevcutFaturaNo))
    : mevcutFaturaNo;

  const updated = await client.query(
    `UPDATE yakitlar
     SET arac_id = $1, yakit_tipi = $2, tarih = $3, litre = $4, tutar = $5,
         km = $6, notlar = $7, fatura_no = $8
     WHERE yakit_id = $9 RETURNING *`,
    [hedefAracId, yakit_tipi || null, gun, litre, nextTutar, normKm, notlarDegeri, faturaNo, yakitId]
  );

  if (normKm !== null) {
    await syncVehicleMeterTx(client, actor, { aracId: hedefAracId, sayacDegeri: normKm, okumaTarihi: gun, kaynak: 'YAKIT', notlar: notlarDegeri, lockedArac: hedefArac });
  }
  await aracSayaciniSenkronizeEt(client, { aracId: hedefAracId, eskiKm: kaynakAracId === hedefAracId ? eskiKm : null });
  if (kaynakAracId !== hedefAracId) await aracSayaciniSenkronizeEt(client, { aracId: kaynakAracId, eskiKm });

  const prevDocRes = await client.query(
    "SELECT nesne_anahtari FROM belge_kasasi WHERE varlik_tipi = 'yakit' AND varlik_id = $1 AND durum = 'aktif' ORDER BY belge_id DESC LIMIT 1",
    [yakitId]
  );
  const prevVaultKey = prevDocRes.rows[0]?.nesne_anahtari || null;
  const nextVaultKey = canFinance && input.belge_anahtari !== undefined ? normalizeVaultKey(input.belge_anahtari) : prevVaultKey;
  await bindSingleDocumentTx(client, actor, {
    aracId: hedefAracId, orgId: hedefArac.org_id, varlikTipi: 'yakit', varlikId: yakitId,
    nextKey: nextVaultKey, prevKey: prevVaultKey, kaynakAracId,
  });

  const auditCtx = {
    eylem: 'YAKIT_GUNCELLENDI', varlik_tipi: 'yakit', varlik_id: yakitId, org_id: hedefArac.org_id,
    ozet: `${hedefArac.plaka} plakalı aracın ${gun} tarihli yakıt kaydı güncellendi.`,
    detay: { plaka: hedefArac.plaka, tarih: gun, litre, tutar: nextTutar, km: normKm },
  };
  return { row: updated.rows[0], anomalyCtx: { yakitId, mode: 'update' }, auditCtx };
};

const deleteYakitTx = async (client, actor, input) => {
  const yakitId = Number(input.yakitId ?? input.yakit_id);
  const { clause, params } = buildVehicleAccessFilter(actor, 2);
  const preQ = await client.query(
    `SELECT y.yakit_id, y.arac_id FROM yakitlar y INNER JOIN araclar a ON y.arac_id = a.arac_id WHERE y.yakit_id = $1 AND (${clause})`,
    [yakitId, ...params]
  );
  if (preQ.rowCount === 0) throw new AppError(404, null, 'Yakit kaydi bulunamadi');

  const aracId = Number(preQ.rows[0].arac_id);
  const aracLockQ = await client.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.arsivlendi_mi FROM araclar a WHERE a.arac_id = $1 AND (${clause}) FOR UPDATE OF a`,
    [aracId, ...params]
  );
  if (aracLockQ.rowCount === 0) throw new AppError(404, null, 'Yakit kaydi bulunamadi');
  const hedefArac = aracLockQ.rows[0];
  assertNotArchived(hedefArac, 'yakıt kaydı', 'silinemez');

  const yakitLockQ = await client.query(
    `SELECT y.yakit_id, y.arac_id, y.km, y.tarih, y.litre, y.tutar FROM yakitlar y WHERE y.yakit_id = $1 AND y.arac_id = $2 FOR UPDATE`,
    [yakitId, aracId]
  );
  if (yakitLockQ.rowCount === 0) throw new AppError(404, null, 'Yakit kaydi bulunamadi');
  const row = { ...yakitLockQ.rows[0], plaka: hedefArac.plaka, org_id: hedefArac.org_id };

  const linkedQ = await client.query(
    `SELECT
       (SELECT COUNT(*)::int FROM belge_kasasi WHERE varlik_tipi = 'yakit' AND varlik_id = $1 AND durum = 'aktif') AS aktif_belge,
       (SELECT COUNT(*)::int FROM yakit_anomalileri WHERE yakit_id = $1 AND durum IN ('incelendi', 'yoksayildi')) AS denetlenmis_anomali`,
    [yakitId]
  );
  const aktifBelge = Number(linkedQ.rows[0]?.aktif_belge || 0);
  const denetlenmisAnomali = Number(linkedQ.rows[0]?.denetlenmis_anomali || 0);
  if (aktifBelge > 0 || denetlenmisAnomali > 0) {
    const msg = aktifBelge > 0
      ? 'Bu yakıt fişine bağlı aktif kasa belgesi bulunduğu için silinemez. Önce bağlı kasa fişini kaldırın.'
      : 'Resmi inceleme veya yoksayma kararı bulunan yakıt fişi silinemez.';
    throw new AppError(409, 'FUEL_HAS_LINKED_RECORDS', msg, {
      aktif_belge_sayisi: aktifBelge,
      denetlenmis_anomali_sayisi: denetlenmisAnomali,
    });
  }

  await client.query("DELETE FROM yakit_anomalileri WHERE yakit_id = $1 AND durum = 'acik'", [yakitId]);
  await purgeShadowMeterReadingTx(client, { aracId, kaynak: 'YAKIT', okumaTarihi: row.tarih, sayacDegeri: row.km });
  await softDeleteEntityDocumentsTx(client, { varlikTipi: 'yakit', varlikId: yakitId });
  await client.query('DELETE FROM yakitlar WHERE yakit_id = $1', [yakitId]);
  await aracSayaciniSenkronizeEt(client, { aracId, eskiKm: row.km });

  return {
    row,
    anomalyCtx: null,
    auditCtx: {
      eylem: 'YAKIT_SILINDI', varlik_tipi: 'yakit', varlik_id: yakitId, org_id: row.org_id,
      ozet: `${row.plaka} plakalı aracın ${row.tarih} tarihli yakıt kaydı silindi.`,
      detay: { plaka: row.plaka, tarih: row.tarih, litre: row.litre, tutar: row.tutar },
    },
  };
};

module.exports = { createYakitTx, updateYakitTx, deleteYakitTx };
