const AppError = require('../utils/AppError');
const withTransaction = require('../utils/withTransaction');
const { resolveDocVaultConfig } = require('../utils/validateEnv');
const { deleteLocalObjectIfExists } = require('../utils/localVaultDriver');
const {
  isMgr, hasPermission, assertActor, assertNotArchivedDoc, assertVehicleAccess, lockParentEntity,
} = require('./docVaultHelpers');

const DEFAULT_UPLOADING_TTL_SECONDS = 900;

/**
 * Aktif veya yetim/yarım kalmış ('yukleniyor') belge kayıtlarını güvenli biçimde temizler.
 * Çapraz kiracı ID denemesinde sızıntısız 404 döner; kendi 'yukleniyor' taslağını fiziksel siler.
 */
const deleteDocumentTx = async (client, actor, { belgeId }) => {
  assertActor(actor);
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');

  const preQ = await client.query(
    `SELECT bk.belge_id, bk.org_id, bk.arac_id, bk.varlik_tipi, bk.varlik_id, bk.durum,
            bk.yukleyen_user_id, bk.nesne_anahtari, bk.orijinal_ad, a.plaka, a.arsivlendi_mi
     FROM belge_kasasi bk
     INNER JOIN araclar a ON a.arac_id = bk.arac_id
     WHERE bk.belge_id = $1 AND bk.org_id = $2 AND a.org_id = $2`,
    [belgeId, actor.org_id]
  );
  if (preQ.rowCount === 0 || preQ.rows[0].durum === 'silindi') {
    throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Belge bulunamadı.');
  }
  const pre = preQ.rows[0];
  const isOwnUploadingDraft =
    pre.durum === 'yukleniyor' && Number(pre.yukleyen_user_id) === Number(actor.user_id);

  if (pre.varlik_tipi === 'zimmet' && pre.durum === 'aktif' && !isMgr(actor)) {
    throw new AppError(403, 'FORBIDDEN_ROLE', 'Aktif zimmet görsellerini yalnız yöneticiler silebilir.');
  }

  if (!isOwnUploadingDraft) {
    await assertVehicleAccess(client, actor, pre.arac_id);
  }
  await client.query('SELECT arac_id FROM araclar WHERE arac_id = $1 AND org_id = $2 FOR UPDATE', [pre.arac_id, pre.org_id]);
  if (!isOwnUploadingDraft) {
    assertNotArchivedDoc(pre, 'silinemez');
  }
  const parent = pre.varlik_id
    ? await lockParentEntity(client, pre.varlik_tipi, pre.varlik_id, { aracId: pre.arac_id, orgId: pre.org_id })
    : null;

  const bkRes = await client.query('SELECT * FROM belge_kasasi WHERE belge_id = $1 AND org_id = $2 FOR UPDATE', [belgeId, actor.org_id]);
  if (bkRes.rowCount === 0 || bkRes.rows[0].durum === 'silindi') {
    throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Belge bulunamadı.');
  }
  const bk = bkRes.rows[0];

  const isDraftCleanup = bk.durum === 'yukleniyor' && (Number(bk.yukleyen_user_id) === Number(actor.user_id) || isMgr(actor));
  if (isDraftCleanup) {
    await client.query("DELETE FROM belge_kasasi WHERE belge_id = $1 AND durum = 'yukleniyor'", [belgeId]);
    if (resolveDocVaultConfig(process.env).driver === 'local') {
      await deleteLocalObjectIfExists(bk.nesne_anahtari);
    }
    return { row: bk, auditCtx: null };
  }

  if (bk.varlik_tipi === 'is_emri') {
    const driverOk = Number(bk.yukleyen_user_id) === Number(actor.user_id) && (!parent || parent.durum === 'acik');
    if (!isMgr(actor) && !driverOk) throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu belgeyi silme yetkiniz yoktur.');
  } else if (bk.varlik_tipi === 'zimmet') {
    if (!isMgr(actor)) throw new AppError(403, 'FORBIDDEN_ROLE', 'Aktif zimmet görsellerini yalnız yöneticiler silebilir.');
  } else if (bk.varlik_tipi === 'arac') {
    if (!isMgr(actor) || !hasPermission(actor, 'envanter')) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', "Bu işlem için 'envanter' yetkiniz bulunmamaktadır.");
    }
  } else if (!isMgr(actor)) {
    throw new AppError(403, 'FORBIDDEN_ROLE', 'Aktif yakıt/bakım belgelerini yalnız yöneticiler silebilir.');
  }

  await client.query("UPDATE belge_kasasi SET durum = 'silindi' WHERE belge_id = $1", [belgeId]);
  return {
    row: bk,
    auditCtx: {
      eylem: 'BELGE_SILINDI',
      varlik_tipi: 'belge',
      varlik_id: bk.belge_id,
      org_id: bk.org_id,
      ozet: `${pre.plaka} aracı için "${bk.orijinal_ad}" belgesi silindi.`,
      detay: { plaka: pre.plaka, varlik_tipi: bk.varlik_tipi, varlik_id: bk.varlik_id, nesne_anahtari: bk.nesne_anahtari },
    },
  };
};

const softDeleteEntityDocumentsTx = async (client, { varlikTipi, varlikId }) => {
  await client.query(
    "UPDATE belge_kasasi SET durum = 'silindi' WHERE varlik_tipi = $1 AND varlik_id = $2 AND durum <> 'silindi'",
    [varlikTipi, varlikId]
  );
};

/**
 * TTL süresi dolmuş yarıda kalan ('yukleniyor') kasa kayıtlarını SKIP LOCKED ile atomik temizler;
 * taze ('yukleniyor') ve 'aktif' belgelere dokunmaz.
 */
const cleanupExpiredUploadingDocsTx = async (client, { ttlSeconds = DEFAULT_UPLOADING_TTL_SECONDS, orgId = null, now = null } = {}) => {
  const safeTtl = Math.max(1, Number(ttlSeconds) || DEFAULT_UPLOADING_TTL_SECONDS);
  const refNow = now instanceof Date ? now.toISOString() : (typeof now === 'string' && now.trim() ? now.trim() : null);
  const params = [safeTtl];
  let orgClause = '';
  if (orgId != null) {
    params.push(Number(orgId));
    orgClause = ` AND org_id = $${params.length}`;
  }
  let timeExpr = 'NOW()';
  if (refNow) {
    params.push(refNow);
    timeExpr = `$${params.length}::timestamptz`;
  }
  const expiredRes = await client.query(
    `SELECT belge_id, org_id, arac_id, nesne_anahtari
     FROM belge_kasasi
     WHERE durum = 'yukleniyor'
       AND olusturma_tarihi < (${timeExpr} - make_interval(secs => $1))${orgClause}
     ORDER BY belge_id ASC
     FOR UPDATE SKIP LOCKED`,
    params
  );
  if (expiredRes.rowCount === 0) {
    return { silinen_satir: 0, silinen_dosya: 0, belge_idler: [], anahtarlar: [] };
  }
  const ids = expiredRes.rows.map((r) => r.belge_id);
  const keys = expiredRes.rows.map((r) => r.nesne_anahtari).filter(Boolean);
  await client.query(
    "DELETE FROM belge_kasasi WHERE belge_id = ANY($1::int[]) AND durum = 'yukleniyor'",
    [ids]
  );
  return { silinen_satir: ids.length, silinen_dosya: 0, belge_idler: ids, anahtarlar: keys };
};

const cleanupExpiredUploadingDocs = async (options = {}) => {
  const out = await withTransaction((client) => cleanupExpiredUploadingDocsTx(client, options));
  let removedFiles = 0;
  if (out.anahtarlar.length > 0 && resolveDocVaultConfig(process.env).driver === 'local') {
    for (const key of out.anahtarlar) {
      if (await deleteLocalObjectIfExists(key)) removedFiles += 1;
    }
  }
  return { ...out, silinen_dosya: removedFiles };
};

module.exports = {
  DEFAULT_UPLOADING_TTL_SECONDS,
  deleteDocumentTx,
  softDeleteEntityDocumentsTx,
  cleanupExpiredUploadingDocsTx,
  cleanupExpiredUploadingDocs,
};
