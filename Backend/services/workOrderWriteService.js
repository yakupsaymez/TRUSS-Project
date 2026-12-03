const AppError = require('../utils/AppError');
const { tarihStr, ileriTarihMi, bugunTR } = require('../utils/dateUtils');
const { araclariKilitle, assertNotArchived, normalizeMeterValue } = require('../utils/odometerGuard');
const { createBakimTx } = require('./bakimWriteService');
const { bindWorkOrderKeysTx } = require('./docVaultService');
const { hasFinanceAccess, hasPermission } = require('./docVaultHelpers');
const {
  WORKORDER_COLS,
  normalizeWorkOrderItems,
  computeItemsTotal,
  maskWorkOrderRow,
  resolveActorNameTx,
  buildHistoryEntry,
  normalizeBelgeAnahtari,
  assertOpenWorkOrderLocksTx,
  buildNotifyCtx,
  notifyWorkOrderRequester,
} = require('./workOrderItemsService');

const UPDATABLE = ['baslik', 'aciklama', 'kategori', 'oncelik', 'durum', 'bildirilen_sayac', 'servis_adi', 'atanan', 'tahmini_maliyet', 'planlanan_tarih', 'termin_tarihi', 'kalemler'];
const isMgr = (a) => a?.role === 'SYSTEM_ADMIN' || a?.role === 'FLEET_MANAGER';
const cleanStr = (v, max) => { const s = String(v || '').trim(); return s ? (max ? s.slice(0, max) : s) : null; };
const numOrNull = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

const assertActor = (actor, requireMgr = false) => {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (requireMgr && !isMgr(actor)) throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu işlem için yönetici yetkisi gereklidir.');
  if (isMgr(actor) && requireMgr && !hasPermission(actor, 'bakim')) {
    throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Bu işlem için Bakım & İş Emirleri yetkiniz bulunmamaktadır.');
  }
};

const parseOptDate = (raw) => {
  if (raw === undefined || raw === null || raw === '') return null;
  const gun = tarihStr(raw);
  if (!gun) throw new AppError(400, 'INVALID_DATE', 'Geçersiz tarih formatı.');
  return gun;
};

const assertDriverAssigned = async (client, aracId, userId) => {
  const r = await client.query('SELECT 1 FROM arac_sofor_atamalari WHERE arac_id = $1 AND sofor_user_id = $2 AND aktif = TRUE LIMIT 1', [aracId, userId]);
  if (r.rowCount === 0) throw new AppError(403, 'FORBIDDEN_VEHICLE_ACCESS', 'Bu araca erişim yetkiniz yoktur.');
};

const findPreLock = async (client, actor, id) => {
  const r = await client.query(
    `SELECT ie.is_emri_id, ie.org_id, ie.arac_id, ie.acan_user_id, ie.durum, a.plaka
     FROM is_emirleri ie LEFT JOIN araclar a ON a.arac_id = ie.arac_id WHERE ie.is_emri_id = $1`,
    [id]
  );
  const f = r.rows[0];
  if (!f || Number(f.org_id) !== Number(actor.org_id)) throw new AppError(404, 'WORKORDER_NOT_FOUND', 'İş emri bulunamadı.');
  return f;
};

const lockVehicleAndWo = async (client, id, aracId, verb) => {
  const [arac] = await araclariKilitle(client, [aracId]);
  if (!arac) throw new AppError(404, 'VEHICLE_NOT_FOUND', 'Araç bulunamadı.');
  assertNotArchived(arac, 'iş emri', verb);
  const woRes = await client.query(`SELECT ${WORKORDER_COLS} FROM is_emirleri WHERE is_emri_id = $1 AND arac_id = $2 AND org_id = $3 FOR UPDATE`, [id, aracId, arac.org_id]);
  if (woRes.rowCount === 0) throw new AppError(404, 'WORKORDER_NOT_FOUND', 'İş emri bulunamadı.');
  const wo = woRes.rows[0];
  if (wo.durum === 'tamamlandi' || wo.durum === 'iptal') throw new AppError(409, 'WORKORDER_ALREADY_CLOSED', 'Bu iş emri zaten kapatılmış.');
  return { arac, wo };
};

const createWorkOrderTx = async (client, actor, input, options = {}) => {
  assertActor(actor);
  const isDriver = actor.role === 'DRIVER';
  const aracId = Number(input.arac_id);
  const planTarih = isDriver ? null : parseOptDate(input.planlanan_tarih ?? input.termin_tarihi);

  let arac = options.lockedArac || null;
  if (!arac) {
    const aracQ = await client.query('SELECT arac_id, org_id, plaka, sayac_tipi, arsivlendi_mi FROM araclar WHERE arac_id = $1', [aracId]);
    arac = aracQ.rows[0];
  }
  if (!arac || Number(arac.org_id) !== Number(actor.org_id)) throw new AppError(404, 'VEHICLE_NOT_FOUND', 'Araç bulunamadı.');
  if (!arac.org_id) throw new AppError(409, 'VEHICLE_ORG_MISSING', 'Aracın organizasyon bilgisi eksik.');
  if (!options.lockedArac && isDriver) await assertDriverAssigned(client, aracId, actor.user_id);

  const hedef = options.lockedArac || (await araclariKilitle(client, [aracId]))[0];
  if (!hedef) throw new AppError(404, 'VEHICLE_NOT_FOUND', 'Araç bulunamadı.');
  assertNotArchived(hedef, 'iş emri', 'açılamaz');

  const parcaId = input.parca_id !== undefined && input.parca_id !== null && input.parca_id !== '' ? Number(input.parca_id) : null;
  const kaynakBelgeAnahtari = normalizeBelgeAnahtari(input.kaynak_belge_anahtari, aracId);
  await assertOpenWorkOrderLocksTx(client, { orgId: arac.org_id, aracId, parcaId, kaynakBelgeAnahtari });

  const canFinance = !isDriver && hasFinanceAccess(actor);
  const kalemler = Array.isArray(options.trustedKalemler) ? options.trustedKalemler : (!isDriver && input.kalemler !== undefined ? normalizeWorkOrderItems(input.kalemler, [], canFinance) : []);
  const servisAdi = isDriver ? null : cleanStr(input.servis_adi ?? input.atanan, 120);
  const tahminiMaliyet = isDriver
    ? null
    : kalemler.length > 0 && canFinance
      ? computeItemsTotal(kalemler)
      : (canFinance && input.tahmini_maliyet !== undefined ? numOrNull(input.tahmini_maliyet) : null);

  const adSoyad = await resolveActorNameTx(client, actor);
  const ilkGecmis = [buildHistoryEntry({ durum: 'acik', userId: actor.user_id, adSoyad, aciklama: 'İş emri açıldı' })];

  const ins = await client.query(
    `INSERT INTO is_emirleri (org_id, arac_id, acan_user_id, baslik, aciklama, kategori, oncelik, bildirilen_sayac, servis_adi, tahmini_maliyet, planlanan_tarih, kalemler, durum_gecmisi, parca_id, kaynak_belge_anahtari)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14,$15) RETURNING ${WORKORDER_COLS}`,
    [
      arac.org_id, aracId, actor.user_id, String(input.baslik).trim().slice(0, 160), cleanStr(input.aciklama),
      input.kategori || 'ariza', input.oncelik || 'normal',
      input.bildirilen_sayac !== undefined ? numOrNull(input.bildirilen_sayac) : null,
      servisAdi, tahminiMaliyet, planTarih,
      JSON.stringify(kalemler), JSON.stringify(ilkGecmis), parcaId, kaynakBelgeAnahtari,
    ]
  );
  const row = ins.rows[0];
  row.belgeler = await bindWorkOrderKeysTx(client, actor, { isEmriId: row.is_emri_id, aracId, orgId: arac.org_id, keys: input.belge_anahtarlari });
  return {
    row: maskWorkOrderRow(row, canFinance), notifyCtx: null,
    auditCtx: { eylem: 'IS_EMRI_ACILDI', varlik_tipi: 'is_emri', varlik_id: row.is_emri_id, org_id: row.org_id, ozet: `${arac.plaka} aracı için "${row.baslik}" iş emri açıldı.`, detay: { plaka: arac.plaka, kategori: row.kategori, oncelik: row.oncelik, parca_id: parcaId, kaynak_belge_anahtari: kaynakBelgeAnahtari } },
  };
};

const updateWorkOrderTx = async (client, actor, input) => {
  assertActor(actor, true);
  if (!UPDATABLE.some((k) => input[k] !== undefined)) throw new AppError(400, 'EMPTY_UPDATE', 'Güncellenecek en az bir alan gönderilmelidir.');
  if (input.durum !== undefined && input.durum !== 'serviste' && input.durum !== 'acik') {
    throw new AppError(400, 'INVALID_TRANSITION', 'Geçersiz durum geçişi. Yalnızca açık veya serviste durumuna geçilebilir.');
  }
  const id = Number(input.isEmriId ?? input.is_emri_id);
  const rawPlan = input.planlanan_tarih !== undefined ? input.planlanan_tarih : input.termin_tarihi;
  const planTarih = rawPlan !== undefined ? parseOptDate(rawPlan) : undefined;
  const rawServis = input.servis_adi !== undefined ? input.servis_adi : input.atanan;
  const found = await findPreLock(client, actor, id);
  const { wo } = await lockVehicleAndWo(client, id, found.arac_id, 'güncellenemez');
  const nextDurum = input.durum !== undefined ? input.durum : wo.durum;

  const canFinance = hasFinanceAccess(actor);
  const existingKalemler = Array.isArray(wo.kalemler) ? wo.kalemler : [];
  const nextKalemler = input.kalemler !== undefined ? normalizeWorkOrderItems(input.kalemler, existingKalemler, canFinance) : existingKalemler;

  let nextTahminiMaliyet = wo.tahmini_maliyet;
  if (canFinance) {
    if (input.kalemler !== undefined) nextTahminiMaliyet = nextKalemler.length > 0 ? computeItemsTotal(nextKalemler) : (input.tahmini_maliyet !== undefined ? numOrNull(input.tahmini_maliyet) : 0);
    else if (input.tahmini_maliyet !== undefined) nextTahminiMaliyet = numOrNull(input.tahmini_maliyet);
  } else if (input.kalemler !== undefined) {
    const preservedSum = computeItemsTotal(nextKalemler);
    if (preservedSum > 0) nextTahminiMaliyet = preservedSum;
  }

  let historyAppendJson = null;
  if (nextDurum !== wo.durum) {
    const adSoyad = await resolveActorNameTx(client, actor);
    const aciklama = nextDurum === 'serviste' ? 'İş emri servise alındı' : 'İş emri açık duruma alındı';
    historyAppendJson = JSON.stringify(buildHistoryEntry({ durum: nextDurum, userId: actor.user_id, adSoyad, aciklama }));
  }

  const upd = await client.query(
    `UPDATE is_emirleri
     SET baslik=$2, aciklama=$3, kategori=$4, oncelik=$5, durum=$6, bildirilen_sayac=$7, servis_adi=$8,
         tahmini_maliyet=$9, planlanan_tarih=$10, onaylayan_user_id=$11, kalemler=$12::jsonb,
         durum_gecmisi = CASE WHEN $13::jsonb IS NULL THEN durum_gecmisi ELSE COALESCE(durum_gecmisi, '[]'::jsonb) || jsonb_build_array($13::jsonb) END,
         guncelleme_tarihi=NOW()
     WHERE is_emri_id=$1 RETURNING ${WORKORDER_COLS}`,
    [
      id,
      input.baslik !== undefined ? String(input.baslik).trim().slice(0, 160) : wo.baslik,
      input.aciklama !== undefined ? cleanStr(input.aciklama) : wo.aciklama,
      input.kategori ?? wo.kategori, input.oncelik ?? wo.oncelik, nextDurum,
      input.bildirilen_sayac !== undefined ? numOrNull(input.bildirilen_sayac) : wo.bildirilen_sayac,
      rawServis !== undefined ? cleanStr(rawServis, 120) : wo.servis_adi,
      nextTahminiMaliyet, planTarih !== undefined ? planTarih : wo.planlanan_tarih,
      nextDurum === 'serviste' ? actor.user_id : wo.onaylayan_user_id,
      JSON.stringify(nextKalemler), historyAppendJson,
    ]
  );
  const row = upd.rows[0];
  return {
    row: maskWorkOrderRow(row, canFinance), notifyCtx: null,
    auditCtx: { eylem: 'IS_EMRI_GUNCELLENDI', varlik_tipi: 'is_emri', varlik_id: row.is_emri_id, org_id: row.org_id, ozet: `${found.plaka || `#${row.arac_id}`} iş emri güncellendi (${row.durum}).`, detay: { plaka: found.plaka, durum: row.durum, servis_adi: row.servis_adi, kalem_sayisi: nextKalemler.length } },
  };
};

const completeWorkOrderTx = async (client, actor, input) => {
  assertActor(actor, true);
  const rawTarih = input.tarih !== undefined ? input.tarih : bugunTR();
  const gun = tarihStr(rawTarih);
  if (!gun) throw new AppError(400, 'INVALID_DATE', 'Geçersiz tarih formatı.');
  if (ileriTarihMi(rawTarih)) throw new AppError(400, 'FUTURE_DATE', 'İleri tarihli kayıt girilemez.');
  const sayac = Number(input.sayac_degeri);
  if (!Number.isFinite(sayac) || sayac < 0) throw new AppError(400, 'INVALID_ODOMETER', 'Geçersiz sayaç değeri.');

  const id = Number(input.isEmriId ?? input.is_emri_id);
  const found = await findPreLock(client, actor, id);
  const { arac, wo } = await lockVehicleAndWo(client, id, found.arac_id, 'tamamlanamaz');

  const normSayac = normalizeMeterValue(sayac, arac.sayac_tipi);
  const rawNotlar = cleanStr(input.notlar) || null;
  const effectiveServis = cleanStr(input.servis_adi, 120) || wo.servis_adi || null;
  const kalemOzeti = Array.isArray(wo.kalemler) && wo.kalemler.length > 0
    ? `Kalemler: ${wo.kalemler.map((k) => `${k.ad || k.aciklama} x${k.miktar ?? 1}`).join(', ')}`
    : null;
  const bakimNotlar = [rawNotlar, kalemOzeti].filter(Boolean).join(' · ').slice(0, 1850) || cleanStr(wo.aciklama, 1850);
  const bakimTipi = cleanStr(input.islem_tipi, 150) || (wo.kategori === 'periyodik_bakim' ? 'Periyodik Bakım' : wo.baslik.slice(0, 150));
  const canFinance = hasFinanceAccess(actor);
  const itemsTotal = computeItemsTotal(wo.kalemler);
  const preservedCost = wo.gerceklesen_maliyet != null ? Number(wo.gerceklesen_maliyet) : (wo.tahmini_maliyet != null ? Number(wo.tahmini_maliyet) : itemsTotal);

  let tutar;
  if (canFinance) {
    if (input.tutar === undefined || input.tutar === null || !Number.isFinite(Number(input.tutar)) || Number(input.tutar) < 0) {
      throw new AppError(400, 'INVALID_AMOUNT', 'Geçerli bir tutar belirtilmelidir.');
    }
    tutar = Number(input.tutar);
  } else {
    tutar = preservedCost;
  }

  await bindWorkOrderKeysTx(client, actor, { isEmriId: id, aracId: wo.arac_id, orgId: wo.org_id, keys: input.belge_anahtarlari });
  const { row: bakim, resetCount } = await createBakimTx(client, actor, {
    arac_id: wo.arac_id, bakim_tipi: bakimTipi, servis_adi: effectiveServis, tarih: gun, km: normSayac,
    maliyet: tutar, fatura_no: input.fatura_no, belge_anahtari: input.belge_anahtari, notlar: bakimNotlar, sifirla_parcalar: input.sifirla_parcalar,
  }, { trustedMaliyet: tutar, meterKaynak: 'IS_EMRI', lockedArac: arac, defaultParcaIds: wo.parca_id ? [Number(wo.parca_id)] : [] });

  const adSoyad = await resolveActorNameTx(client, actor);
  const gecmisEntry = JSON.stringify(buildHistoryEntry({ durum: 'tamamlandi', userId: actor.user_id, adSoyad, aciklama: rawNotlar || `Tamamlandı (Bakım #${bakim.bakim_id})` }));
  const upd = await client.query(
    `UPDATE is_emirleri
     SET durum='tamamlandi', olusulan_bakim_id=$2, gerceklesen_maliyet=$3, servis_adi=COALESCE($4, servis_adi),
         onaylayan_user_id=$5, durum_gecmisi = COALESCE(durum_gecmisi, '[]'::jsonb) || jsonb_build_array($6::jsonb),
         kapanis_tarihi=NOW(), guncelleme_tarihi=NOW()
     WHERE is_emri_id=$1 RETURNING ${WORKORDER_COLS}`,
    [id, bakim.bakim_id, tutar, cleanStr(input.servis_adi, 120), actor.user_id, gecmisEntry]
  );
  const row = upd.rows[0];
  return {
    row: maskWorkOrderRow(row, canFinance),
    bakim: canFinance ? bakim : { ...bakim, maliyet: null, fatura_no: null },
    notifyCtx: buildNotifyCtx(wo, row, actor, found.plaka),
    auditCtx: { eylem: 'IS_EMRI_TAMAMLANDI', varlik_tipi: 'is_emri', varlik_id: row.is_emri_id, org_id: row.org_id, ozet: `${found.plaka || `#${row.arac_id}`} iş emri tamamlandı (Bakım #${bakim.bakim_id}).`, detay: { plaka: found.plaka, bakim_id: bakim.bakim_id, sifirlanan_parca_sayisi: resetCount, ...(canFinance ? { tutar } : {}), sayac_degeri: normSayac } },
  };
};

const cancelWorkOrderTx = async (client, actor, input) => {
  assertActor(actor);
  if (isMgr(actor) && !hasPermission(actor, 'bakim')) {
    throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Bu işlem için Bakım & İş Emirleri yetkiniz bulunmamaktadır.');
  }
  const id = Number(input.isEmriId ?? input.is_emri_id);
  const found = await findPreLock(client, actor, id);
  if (actor.role === 'DRIVER') await assertDriverAssigned(client, found.arac_id, actor.user_id);

  const { wo } = await lockVehicleAndWo(client, id, found.arac_id, 'iptal edilemez');
  if (actor.role === 'DRIVER' && (Number(wo.acan_user_id) !== Number(actor.user_id) || wo.durum !== 'acik')) {
    throw new AppError(403, 'FORBIDDEN_ROLE', 'Şoförler yalnızca kendi açtıkları açık iş emirlerini iptal edebilir.');
  }

  const neden = cleanStr(input.red_iptal_nedeni, 240);
  if (!neden || neden.length < 3) {
    throw new AppError(422, 'IPTAL_NEDENI_ZORUNLU', 'İş emri iptali için en az 3 karakterlik geçerli bir iptal nedeni girilmelidir.');
  }

  const canFinance = hasFinanceAccess(actor);
  const adSoyad = await resolveActorNameTx(client, actor);
  const gecmisEntry = JSON.stringify(buildHistoryEntry({ durum: 'iptal', userId: actor.user_id, adSoyad, aciklama: neden }));
  const upd = await client.query(
    `UPDATE is_emirleri
     SET durum='iptal', red_iptal_nedeni=$2, onaylayan_user_id=COALESCE($3, onaylayan_user_id),
         durum_gecmisi = COALESCE(durum_gecmisi, '[]'::jsonb) || jsonb_build_array($4::jsonb),
         kapanis_tarihi=NOW(), guncelleme_tarihi=NOW()
     WHERE is_emri_id=$1 RETURNING ${WORKORDER_COLS}`,
    [id, neden, isMgr(actor) ? actor.user_id : null, gecmisEntry]
  );
  const row = upd.rows[0];
  return {
    row: maskWorkOrderRow(row, canFinance), notifyCtx: buildNotifyCtx(wo, row, actor, found.plaka),
    auditCtx: { eylem: 'IS_EMRI_IPTAL', varlik_tipi: 'is_emri', varlik_id: row.is_emri_id, org_id: row.org_id, ozet: `${found.plaka || `#${row.arac_id}`} iş emri iptal edildi.`, detay: { plaka: found.plaka, red_iptal_nedeni: neden } },
  };
};

module.exports = { createWorkOrderTx, updateWorkOrderTx, completeWorkOrderTx, cancelWorkOrderTx, notifyWorkOrderRequester };
