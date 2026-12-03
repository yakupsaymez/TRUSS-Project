const AppError = require('../utils/AppError');
const withTransaction = require('../utils/withTransaction');
const { resolveDocVaultConfig } = require('../utils/validateEnv');
const { deleteLocalObjectIfExists } = require('../utils/localVaultDriver');
const { createPresignedUrl } = require('../utils/s3Presigner');
const {
  isMgr, hasPermission, assertActor, assertNotArchivedDoc, assertVehicleAccess, lockParentEntity,
} = require('./docVaultHelpers');

const DEFAULT_UPLOADING_TTL_SECONDS = 900;
const ENTITY_PERM_MAP = Object.freeze({
  arac: 'envanter',
  yakit: 'yakit',
  bakim: 'bakim',
  is_emri: 'bakim',
  zimmet: 'zimmet',
});

async function purgeVaultObjectsBestEffort(keys = []) {
  const cleanKeys = keys.filter(Boolean);
  if (cleanKeys.length === 0) return 0;
  const cfg = resolveDocVaultConfig(process.env);
  let removed = 0;
  if (cfg.driver === 'local') {
    for (const key of cleanKeys) {
      if (await deleteLocalObjectIfExists(key)) removed += 1;
    }
  } else if (cfg.driver === 's3' && cfg.s3) {
    await Promise.all(cleanKeys.map(async (key) => {
      try {
        const delUrl = createPresignedUrl({ ...cfg.s3, method: 'DELETE', key, expiresIn: 60 });
        const resp = await fetch(delUrl, { method: 'DELETE' });
        if (resp.ok) removed += 1;
      } catch { /* best-effort */ }
    }));
  }
  return removed;
}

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

  const reqPerm = ENTITY_PERM_MAP[bk.varlik_tipi];
  const isDraftCleanup = bk.durum === 'yukleniyor' && (
    Number(bk.yukleyen_user_id) === Number(actor.user_id) ||
    (isMgr(actor) && (!reqPerm || hasPermission(actor, reqPerm)))
  );
  if (isDraftCleanup) {
    await client.query("DELETE FROM belge_kasasi WHERE belge_id = $1 AND durum = 'yukleniyor'", [belgeId]);
    await purgeVaultObjectsBestEffort([bk.nesne_anahtari]);
    return { row: bk, auditCtx: null };
  }

  if (bk.varlik_tipi === 'is_emri') {
    if (!isMgr(actor)) {
      const driverOk = Number(bk.yukleyen_user_id) === Number(actor.user_id) && (!parent || parent.durum === 'acik');
      if (!driverOk) throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu belgeyi silme yetkiniz yoktur.');
    } else if (!hasPermission(actor, 'bakim')) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Bu işlem için Bakım & İş Emirleri yetkiniz bulunmamaktadır.');
    }
  } else if (bk.varlik_tipi === 'arac') {
    if (!isMgr(actor) || !hasPermission(actor, 'envanter')) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Bu işlem için Envanter Yönetimi yetkiniz bulunmamaktadır.');
    }
  } else if (bk.varlik_tipi === 'zimmet') {
    if (!isMgr(actor)) throw new AppError(403, 'FORBIDDEN_ROLE', 'Aktif zimmet görsellerini yalnız yöneticiler silebilir.');
    if (!hasPermission(actor, 'zimmet')) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Bu işlem için Zimmet & Saha Muayenesi yetkiniz bulunmamaktadır.');
    }
  } else {
    if (!isMgr(actor)) throw new AppError(403, 'FORBIDDEN_ROLE', 'Aktif yakıt/bakım belgelerini yalnız yöneticiler silebilir.');
    if (reqPerm && !hasPermission(actor, reqPerm)) {
      const pLbl = reqPerm === 'yakit' ? 'Yakıt Yönetimi' : reqPerm === 'bakim' ? 'Bakım & İş Emirleri' : reqPerm;
      throw new AppError(403, 'FORBIDDEN_PERMISSION', `Bu işlem için ${pLbl} yetkiniz bulunmamaktadır.`);
    }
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

const deleteLinkedEntityDocuments = async (client, actor, { varlikTipi, varlikId }) => {
  assertActor(actor);
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (varlikTipi !== 'yakit' && varlikTipi !== 'bakim') {
    throw new AppError(400, 'INVALID_ENTITY_TYPE', 'Bağlı belge temizliği yalnızca yakıt veya bakım kayıtları için desteklenir.');
  }
  const id = Number(varlikId);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, 'INVALID_ID', 'Geçersiz kayıt kimliği.');
  if (!isMgr(actor)) throw new AppError(403, 'FORBIDDEN_ROLE', 'Bağlı yakıt/bakım belgelerini yalnız yöneticiler kaldırabilir.');
  if (!hasPermission(actor, varlikTipi)) {
    const pLbl = varlikTipi === 'yakit' ? 'Yakıt Yönetimi' : 'Bakım & İş Emirleri';
    throw new AppError(403, 'FORBIDDEN_PERMISSION', `Bu işlem için ${pLbl} yetkiniz bulunmamaktadır.`);
  }

  const tbl = varlikTipi === 'yakit' ? 'yakitlar' : 'bakimlar';
  const col = varlikTipi === 'yakit' ? 'yakit_id' : 'bakim_id';
  const preRes = await client.query(
    `SELECT p.${col} AS id, p.arac_id, a.org_id, a.plaka, a.arsivlendi_mi
     FROM ${tbl} p INNER JOIN araclar a ON a.arac_id = p.arac_id
     WHERE p.${col} = $1 AND a.org_id = $2`,
    [id, actor.org_id]
  );
  if (preRes.rowCount === 0) throw new AppError(404, 'RECORD_NOT_FOUND', 'Hedef kayıt bulunamadı.');
  const pre = preRes.rows[0];

  const vehLock = await client.query(
    'SELECT arac_id, org_id, plaka, arsivlendi_mi FROM araclar WHERE arac_id = $1 AND org_id = $2 FOR UPDATE',
    [pre.arac_id, actor.org_id]
  );
  if (vehLock.rowCount === 0) throw new AppError(404, 'RECORD_NOT_FOUND', 'Hedef kayıt bulunamadı.');
  const lockedArac = vehLock.rows[0];
  assertNotArchivedDoc(lockedArac, 'silinemez');
  await lockParentEntity(client, varlikTipi, id, { aracId: lockedArac.arac_id, orgId: lockedArac.org_id });

  const docsRes = await client.query(
    `SELECT belge_id, nesne_anahtari, durum
     FROM belge_kasasi
     WHERE org_id = $1 AND arac_id = $2 AND varlik_tipi = $3 AND varlik_id = $4 AND durum <> 'silindi'
     ORDER BY belge_id ASC FOR UPDATE`,
    [actor.org_id, lockedArac.arac_id, varlikTipi, id]
  );
  const rows = docsRes.rows;
  if (rows.length > 0) {
    const ids = rows.map((r) => r.belge_id);
    await client.query("UPDATE belge_kasasi SET durum = 'silindi' WHERE belge_id = ANY($1::int[])", [ids]);
    await purgeVaultObjectsBestEffort(rows.map((r) => r.nesne_anahtari));
  }

  return {
    silinen_sayi: rows.length,
    varlik_tipi: varlikTipi,
    varlik_id: id,
    auditCtx: {
      eylem: 'BAGLI_BELGELER_SILINDI',
      varlik_tipi: 'belge',
      varlik_id: rows[0]?.belge_id || id,
      org_id: lockedArac.org_id,
      ozet: `${lockedArac.plaka} aracı ${varlikTipi} #${id} kaydına bağlı ${rows.length} kasa belgesi kaldırıldı.`,
      detay: { plaka: lockedArac.plaka, varlik_tipi: varlikTipi, varlik_id: id, silinen_belge_sayisi: rows.length },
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
  deleteDocument: deleteDocumentTx,
  deleteDocumentTx,
  deleteLinkedEntityDocuments,
  softDeleteEntityDocumentsTx,
  cleanupExpiredUploadingDocsTx,
  cleanupExpiredUploadingDocs,
};
