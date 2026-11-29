const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { ileriTarihMi, tarihStr, bugunTR } = require('../utils/dateUtils');
const AppError = require('../utils/AppError');
const {
  assertNotArchived, assertOdometerChronology, aracSayaciniSenkronizeEt, sayacBirimi, normalizeMeterValue,
} = require('../utils/odometerGuard');
const { syncVehicleMeterTx, purgeShadowMeterReadingTx } = require('./meterSyncService');
const { bindSingleDocumentTx, softDeleteEntityDocumentsTx, hasFinanceAccess } = require('./docVaultService');

const PERIYODIK_SIFIRLAMA_HARITASI = {
  'Periyodik Bakım': ['Motor Yağı', 'Yağ Filtresi', 'Hava Filtresi', 'Hava Filtresi (İç/Dış)', 'Polen Filtresi', 'Polen / Kabin Filtresi'],
  'Yağ & Filtre Bakımı': ['Motor Yağı', 'Yağ Filtresi', 'Hava Filtresi', 'Hava Filtresi (İç/Dış)', 'Polen Filtresi', 'Polen / Kabin Filtresi', 'Yakıt / Su Ayırıcı Filtre'],
};

const extractFaturaFromNotlar = (rawNotlar) => {
  const m = rawNotlar ? String(rawNotlar).match(/\[Fatura:\s*([^\]]+)\]/i) : null;
  return m ? m[1].trim().slice(0, 80) || null : null;
};
const resolveFaturaNo = (explicit, rawNotlar) =>
  explicit !== undefined ? String(explicit || '').trim().slice(0, 80) || null : extractFaturaFromNotlar(rawNotlar);
const normalizeVaultKey = (raw) => String(raw || '').trim() || null;

const composeBakimNotlar = (servisAdi, rawNotlar, rawAciklama) => {
  const srv = typeof servisAdi === 'string' ? servisAdi.trim().slice(0, 120) : '';
  const body = String(rawNotlar ?? rawAciklama ?? '').trim();
  if (!srv) return body ? body.slice(0, 2000) : null;
  const prefix = `Servis: ${srv}`;
  if (!body) return prefix;
  return (body.includes(prefix) ? body : `${prefix} · ${body}`).slice(0, 2000);
};

const validateCalendarDate = (tarih) => {
  const gun = tarihStr(tarih || bugunTR());
  if (!gun) throw new AppError(400, 'INVALID_DATE', 'Geçersiz tarih formatı.');
  if (ileriTarihMi(gun)) throw new AppError(400, 'FUTURE_DATE', 'İleri tarihli kayıt girilemez.');
  return gun;
};

// DİKİŞ-4: Çoklu parca_takip sıfırlamasında her zaman ORDER BY parca_id ASC FOR UPDATE kullanılır.
const resetPartsLockedTx = async (client, { aracId, normKm, gun, sifirlaParcalar, bakimTipi, defaultParcaIds = [] }) => {
  if (Array.isArray(sifirlaParcalar)) {
    const ids = [...new Set(sifirlaParcalar.map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
    if (ids.length === 0) return 0;
    const lockQ = await client.query(
      'SELECT parca_id FROM parca_takip WHERE arac_id = $1 AND parca_id = ANY($2::int[]) ORDER BY parca_id ASC FOR UPDATE',
      [aracId, ids]
    );
    if (lockQ.rowCount !== ids.length) {
      throw new AppError(422, 'INVALID_PART_SELECTION', 'Seçilen parçalardan en az biri bu araca ait değil.');
    }
    await client.query(
      'UPDATE parca_takip SET son_degisim_km = $1, son_degisim_tarihi = $2::date WHERE arac_id = $3 AND parca_id = ANY($4::int[])',
      [normKm, gun, aracId, ids]
    );
    return ids.length;
  }
  if (sifirlaParcalar === false) return 0;
  const names = PERIYODIK_SIFIRLAMA_HARITASI[bakimTipi] || [];
  const extraIds = [...new Set(defaultParcaIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (names.length === 0 && extraIds.length === 0) return 0;

  const lockQ = await client.query(
    `SELECT parca_id FROM parca_takip WHERE arac_id = $1
       AND (parca_id = ANY($2::int[]) OR (COALESCE(son_degisim_km, 0) <= $3 AND parca_adi = ANY($4::text[])))
     ORDER BY parca_id ASC FOR UPDATE`,
    [aracId, extraIds, normKm, names]
  );
  if (lockQ.rowCount === 0) return 0;
  const targetIds = lockQ.rows.map((r) => r.parca_id);
  await client.query(
    'UPDATE parca_takip SET son_degisim_km = $1, son_degisim_tarihi = $2::date WHERE arac_id = $3 AND parca_id = ANY($4::int[])',
    [normKm, gun, aracId, targetIds]
  );
  return targetIds.length;
};

const createBakimTx = async (client, actor, input, options = {}) => {
  const aracId = Number(input.arac_id);
  const bakimTipi = String(input.bakim_tipi || input.bakim_turu || '').trim();
  const kmRaw = input.km !== undefined ? input.km : input.sayac;
  const maliyetRaw = input.maliyet !== undefined ? input.maliyet : input.tutar;
  const gun = validateCalendarDate(input.tarih);
  const notlarDegeri = composeBakimNotlar(input.servis_adi, input.notlar, input.aciklama);
  const canFinance = hasFinanceAccess(actor);
  let nextMaliyet = 0;
  if (options.trustedMaliyet !== undefined) {
    nextMaliyet = Number(options.trustedMaliyet);
  } else if (canFinance) {
    if (maliyetRaw === undefined || maliyetRaw === null || !Number.isFinite(Number(maliyetRaw)) || Number(maliyetRaw) < 0) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Geçerli bir bakım maliyeti belirtilmelidir.');
    }
    nextMaliyet = Number(maliyetRaw);
  }
  const allowDoc = canFinance || options.trustedMaliyet !== undefined;
  const faturaNo = allowDoc ? resolveFaturaNo(input.fatura_no, notlarDegeri) : null;
  const belgeAnahtari = allowDoc ? normalizeVaultKey(input.belge_anahtari) : null;

  let hedefArac = options.lockedArac || null;
  if (!hedefArac) {
    const { clause, params } = buildVehicleAccessFilter(actor, 2);
    const lockRes = await client.query(
      `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.arsivlendi_mi
       FROM araclar a WHERE a.arac_id = $1 AND (${clause}) FOR UPDATE OF a`,
      [aracId, ...params]
    );
    if (lockRes.rowCount === 0) throw new AppError(403, null, 'Bu aracı duzenlemek icin yetkiniz yoktur.');
    hedefArac = lockRes.rows[0];
  }
  assertNotArchived(hedefArac, 'bakım kaydı');
  const normKm = normalizeMeterValue(kmRaw, hedefArac.sayac_tipi);
  await assertOdometerChronology(client, { aracId, tarih: gun, deger: normKm, sayacTipi: hedefArac.sayac_tipi });

  const inserted = await client.query(
    `INSERT INTO bakimlar (arac_id, bakim_tipi, tarih, km, maliyet, notlar, fatura_no, olusturan_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [aracId, bakimTipi, gun, normKm, nextMaliyet, notlarDegeri, faturaNo, actor?.user_id || null]
  );
  const row = inserted.rows[0];
  await bindSingleDocumentTx(client, actor, { aracId, orgId: hedefArac.org_id, varlikTipi: 'bakim', varlikId: row.bakim_id, nextKey: belgeAnahtari, prevKey: null });

  const resetCount = await resetPartsLockedTx(client, {
    aracId, normKm, gun, sifirlaParcalar: input.sifirla_parcalar, bakimTipi, defaultParcaIds: options.defaultParcaIds || [],
  });
  await syncVehicleMeterTx(client, actor, {
    aracId, sayacDegeri: normKm, okumaTarihi: gun, kaynak: options.meterKaynak || 'BAKIM', notlar: bakimTipi, lockedArac: hedefArac,
  });
  return {
    row, resetCount, anomalyCtx: null,
    auditCtx: {
      eylem: 'BAKIM_EKLENDI', varlik_tipi: 'bakim', varlik_id: row.bakim_id, org_id: hedefArac.org_id,
      ozet: `${hedefArac.plaka} plakalı araca ${gun} tarihli "${bakimTipi}" bakımı eklendi.`,
      detay: { plaka: hedefArac.plaka, bakim_tipi: bakimTipi, tarih: gun, km: normKm, maliyet: nextMaliyet, sifirlanan_parca_sayisi: resetCount },
    },
  };
};

const updateBakimTx = async (client, actor, input) => {
  const bakimId = Number(input.bakimId ?? input.bakim_id);
  const bakimTipi = String(input.bakim_tipi || input.bakim_turu || '').trim();
  const kmRaw = input.km !== undefined ? input.km : input.sayac;
  const maliyetRaw = input.maliyet !== undefined ? input.maliyet : input.tutar;
  const gun = validateCalendarDate(input.tarih);

  const { clause, params } = buildVehicleAccessFilter(actor, 2);
  const preQ = await client.query(
    `SELECT b.bakim_id, b.arac_id FROM bakimlar b INNER JOIN araclar a ON b.arac_id = a.arac_id WHERE b.bakim_id = $1 AND (${clause})`,
    [bakimId, ...params]
  );
  if (preQ.rowCount === 0) throw new AppError(404, null, 'Bakim kaydi bulunamadi veya yetkiniz yok.');

  const kaynakAracId = Number(preQ.rows[0].arac_id);
  const hedefAracId = Number(input.arac_id || kaynakAracId);
  if (!Number.isInteger(hedefAracId) || hedefAracId <= 0) throw new AppError(400, null, 'Geçersiz araç kimliği.');

  const lockIds = [...new Set([kaynakAracId, hedefAracId])].sort((a, b) => a - b);
  const kilitler = (await client.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.arsivlendi_mi
     FROM araclar a WHERE a.arac_id = ANY($1::int[]) AND (${clause}) ORDER BY a.arac_id ASC FOR UPDATE OF a`,
    [lockIds, ...params]
  )).rows;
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

  if (kaynakAracId !== hedefAracId && kaynakArac.sayac_tipi !== hedefArac.sayac_tipi) {
    throw new AppError(422, 'SAYAC_TIPI_UYUSMAZ', 'Kayıt farklı sayaç tipindeki (KM/SMH) bir araca taşınamaz.', {
      sayac_tipi: hedefArac.sayac_tipi, birim: sayacBirimi(hedefArac.sayac_tipi),
    });
  }
  await purgeShadowMeterReadingTx(client, { aracId: kaynakAracId, kaynak: 'BAKIM', okumaTarihi: existing.tarih, sayacDegeri: eskiKm });
  await purgeShadowMeterReadingTx(client, { aracId: kaynakAracId, kaynak: 'IS_EMRI', okumaTarihi: existing.tarih, sayacDegeri: eskiKm });
  const normKm = normalizeMeterValue(kmRaw, hedefArac.sayac_tipi);
  await assertOdometerChronology(client, { aracId: hedefAracId, tarih: gun, deger: normKm, sayacTipi: hedefArac.sayac_tipi, haricTablo: 'bakimlar', haricId: bakimId });

  const canFinance = hasFinanceAccess(actor);
  if (canFinance && (maliyetRaw === undefined || maliyetRaw === null || !Number.isFinite(Number(maliyetRaw)) || Number(maliyetRaw) < 0)) {
    throw new AppError(400, 'INVALID_AMOUNT', 'Geçerli bir bakım maliyeti belirtilmelidir.');
  }
  const nextMaliyet = canFinance ? Number(maliyetRaw) : existing.maliyet;
  const notlarDegeri = composeBakimNotlar(input.servis_adi, input.notlar, input.aciklama);
  const faturaNo = canFinance
    ? (input.fatura_no !== undefined ? resolveFaturaNo(input.fatura_no, notlarDegeri) : (extractFaturaFromNotlar(notlarDegeri) ?? mevcutFaturaNo))
    : mevcutFaturaNo;

  const updated = await client.query(
    `UPDATE bakimlar SET arac_id = $1, bakim_tipi = $2, tarih = $3, km = $4, maliyet = $5, notlar = $6, fatura_no = $7
     WHERE bakim_id = $8 RETURNING *`,
    [hedefAracId, bakimTipi, gun, normKm, nextMaliyet, notlarDegeri, faturaNo, bakimId]
  );

  const resetCount = input.sifirla_parcalar !== undefined && input.sifirla_parcalar !== false
    ? await resetPartsLockedTx(client, { aracId: hedefAracId, normKm, gun, sifirlaParcalar: input.sifirla_parcalar, bakimTipi })
    : 0;

  await syncVehicleMeterTx(client, actor, { aracId: hedefAracId, sayacDegeri: normKm, okumaTarihi: gun, kaynak: 'BAKIM', notlar: bakimTipi, lockedArac: hedefArac });
  await aracSayaciniSenkronizeEt(client, { aracId: hedefAracId, eskiKm: kaynakAracId === hedefAracId ? eskiKm : null });
  if (kaynakAracId !== hedefAracId) await aracSayaciniSenkronizeEt(client, { aracId: kaynakAracId, eskiKm });
  const prevVaultKey = (await client.query("SELECT nesne_anahtari FROM belge_kasasi WHERE varlik_tipi = 'bakim' AND varlik_id = $1 AND durum = 'aktif' ORDER BY belge_id DESC LIMIT 1", [bakimId])).rows[0]?.nesne_anahtari || null;
  const nextVaultKey = canFinance && input.belge_anahtari !== undefined ? normalizeVaultKey(input.belge_anahtari) : prevVaultKey;
  await bindSingleDocumentTx(client, actor, { aracId: hedefAracId, orgId: hedefArac.org_id, varlikTipi: 'bakim', varlikId: bakimId, nextKey: nextVaultKey, prevKey: prevVaultKey, kaynakAracId });
  return {
    row: updated.rows[0], resetCount, anomalyCtx: null,
    auditCtx: {
      eylem: 'BAKIM_GUNCELLENDI', varlik_tipi: 'bakim', varlik_id: bakimId, org_id: hedefArac.org_id,
      ozet: `${hedefArac.plaka} plakalı aracın ${gun} tarihli bakım kaydı güncellendi.`,
      detay: { plaka: hedefArac.plaka, bakim_tipi: bakimTipi, tarih: gun, km: normKm, maliyet: nextMaliyet, sifirlanan_parca_sayisi: resetCount },
    },
  };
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

  const woLinkQ = await client.query('SELECT is_emri_id FROM is_emirleri WHERE olusulan_bakim_id = $1 AND arac_id = $2 ORDER BY is_emri_id ASC FOR SHARE', [bakimId, aracId]);
  const bakimLockQ = await client.query(
    'SELECT b.bakim_id, b.arac_id, b.km, b.bakim_tipi, b.tarih, b.maliyet FROM bakimlar b WHERE b.bakim_id = $1 AND b.arac_id = $2 FOR UPDATE',
    [bakimId, aracId]
  );
  if (bakimLockQ.rowCount === 0) throw new AppError(404, null, 'Bakim kaydi bulunamadi');
  const row = { ...bakimLockQ.rows[0], plaka: hedefArac.plaka, org_id: hedefArac.org_id };

  const docLinkQ = await client.query(
    "SELECT COUNT(*)::int AS aktif_belge FROM belge_kasasi WHERE durum = 'aktif' AND varlik_tipi = 'bakim' AND varlik_id = $1",
    [bakimId]
  );
  const aktifBelge = Number(docLinkQ.rows[0]?.aktif_belge || 0);
  if (aktifBelge > 0 || woLinkQ.rowCount > 0) {
    const msg = woLinkQ.rowCount > 0
      ? 'Tamamlanmış bir iş emrine bağlı olan bakım kaydı silinemez.'
      : 'Bu bakım kaydına bağlı aktif kasa faturası bulunduğu için silinemez. Önce bağlı kasa belgesini kaldırın.';
    throw new AppError(409, 'MAINTENANCE_HAS_LINKED_RECORDS', msg, { aktif_belge_sayisi: aktifBelge, bagli_is_emri_sayisi: woLinkQ.rowCount });
  }

  await purgeShadowMeterReadingTx(client, { aracId, kaynak: 'BAKIM', okumaTarihi: row.tarih, sayacDegeri: row.km });
  await purgeShadowMeterReadingTx(client, { aracId, kaynak: 'IS_EMRI', okumaTarihi: row.tarih, sayacDegeri: row.km });
  await softDeleteEntityDocumentsTx(client, { varlikTipi: 'bakim', varlikId: bakimId });
  await client.query('DELETE FROM bakimlar WHERE bakim_id = $1', [bakimId]);
  await aracSayaciniSenkronizeEt(client, { aracId, eskiKm: row.km });

  return {
    row, anomalyCtx: null,
    auditCtx: {
      eylem: 'BAKIM_SILINDI', varlik_tipi: 'bakim', varlik_id: bakimId, org_id: row.org_id,
      ozet: `${row.plaka} plakalı aracın ${row.tarih} tarihli bakım kaydı silindi.`,
      detay: { plaka: row.plaka, bakim_tipi: row.bakim_tipi, tarih: row.tarih, maliyet: row.maliyet },
    },
  };
};

module.exports = { PERIYODIK_SIFIRLAMA_HARITASI, composeBakimNotlar, resetPartsLockedTx, createBakimTx, updateBakimTx, deleteBakimTx };
