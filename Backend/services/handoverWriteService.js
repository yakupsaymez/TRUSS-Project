const AppError = require('../utils/AppError');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { tarihStr, ileriTarihMi } = require('../utils/dateUtils');
const {
  CHECKLIST_LABELS,
  hasZimmetWritePermission,
  recordHandoverInspectionTx,
} = require('./handoverInspectionService');

const isMgr = (a) => a?.role === 'SYSTEM_ADMIN' || a?.role === 'FLEET_MANAGER';

const assertManagerZimmetActor = (actor) => {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (!isMgr(actor)) throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu işlem için yönetici yetkisi gereklidir.');
  if (!hasZimmetWritePermission(actor)) {
    throw new AppError(403, 'FORBIDDEN_PERMISSION', "Bu işlem için 'zimmet' yetkiniz bulunmamaktadır.");
  }
};

const lockOrgVehicle = async (client, actor, aracId) => {
  const { clause, params } = buildVehicleAccessFilter(actor, 2);
  const res = await client.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.marka, a.model, a.sayac_tipi, a.arsivlendi_mi
     FROM araclar a
     WHERE a.arac_id = $1 AND (${clause})
     FOR UPDATE OF a`,
    [aracId, ...params]
  );
  if (res.rowCount === 0) throw new AppError(403, 'FORBIDDEN_VEHICLE_ACCESS', 'Bu araç filonuza ait değil veya yetkiniz yok.');
  return res.rows[0];
};

const assignVehicleTx = async (client, actor, input) => {
  assertManagerZimmetActor(actor);
  const aracId = Number(input.arac_id);
  const soforId = Number(input.sofor_user_id);
  let atanmaTarihi = null;
  if (input.atanma_tarihi) {
    const gun = tarihStr(input.atanma_tarihi);
    if (!gun) throw new AppError(400, 'INVALID_DATE', 'Geçersiz atanma tarihi formatı.');
    if (ileriTarihMi(input.atanma_tarihi)) throw new AppError(400, 'FUTURE_DATE', 'İleri tarihli zimmet ataması yapılamaz.');
    atanmaTarihi = gun;
  }

  // Kanonik kilit sırası: users -> araclar -> arac_sofor_atamalari
  const drv = await client.query('SELECT user_id, ad_soyad, role, aktif_mi FROM users WHERE user_id = $1 AND org_id = $2 FOR UPDATE', [soforId, actor.org_id]);
  if (drv.rowCount === 0) {
    await lockOrgVehicle(client, actor, aracId);
    throw new AppError(404, 'DRIVER_NOT_FOUND', 'Şoför filonuzda bulunamadı.');
  }
  const arac = await lockOrgVehicle(client, actor, aracId);
  if (arac.arsivlendi_mi) throw new AppError(409, 'VEHICLE_ARCHIVED', 'Arşivlenmiş araca şoför zimmetlenemez.');
  if (drv.rows[0].role !== 'DRIVER') throw new AppError(422, 'ASSIGNEE_NOT_DRIVER', 'Araç yalnızca Şoför rolündeki kullanıcılara zimmetlenebilir.');
  if (drv.rows[0].aktif_mi === false) throw new AppError(409, 'DRIVER_INACTIVE', 'Pasif durumdaki şoföre araç zimmetlenemez.');

  const activeOther = await client.query(
    'SELECT atama_id, arac_id FROM arac_sofor_atamalari WHERE sofor_user_id = $1 AND aktif = TRUE AND arac_id <> $2 LIMIT 1',
    [soforId, aracId]
  );
  if (activeOther.rowCount > 0) {
    throw new AppError(409, 'DRIVER_ALREADY_ASSIGNED', 'Bu şoförün başka bir araçta aktif zimmeti bulunmaktadır.');
  }

  await client.query('UPDATE arac_sofor_atamalari SET aktif = FALSE, teslim_tarihi = GREATEST(atanma_tarihi, clock_timestamp()) WHERE arac_id = $1 AND aktif = TRUE', [aracId]);
  const ins = await client.query(
    `INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, aktif, atanma_tarihi)
     VALUES ($1, $2, TRUE, COALESCE(($3::timestamp AT TIME ZONE 'Europe/Istanbul'), NOW()))
     RETURNING *`,
    [aracId, soforId, atanmaTarihi]
  );
  const assignment = ins.rows[0];

  let muayeneOut = null;
  if (input.muayene) {
    muayeneOut = await recordHandoverInspectionTx(client, actor, {
      ...input.muayene,
      atamaId: assignment.atama_id,
      muayene_tipi: 'TESLIM_ALMA',
      kapat_zimmet: false,
    });
  }

  return {
    assignment,
    muayene: muayeneOut?.row || null,
    is_emri: muayeneOut?.is_emri || null,
    auditCtx: {
      eylem: 'ARAC_ZIMMETLENDI',
      varlik_tipi: 'zimmet',
      varlik_id: assignment.atama_id,
      org_id: arac.org_id,
      ozet: `${arac.plaka} aracı ${drv.rows[0].ad_soyad} şoförüne zimmetlendi.`,
      detay: { arac_id: aracId, plaka: arac.plaka, sofor_user_id: soforId, atama_id: assignment.atama_id },
    },
    woAuditCtx: null,
  };
};

const unassignVehicleTx = async (client, actor, input) => {
  assertManagerZimmetActor(actor);
  const aracId = Number(input.arac_id);
  const arac = await lockOrgVehicle(client, actor, aracId);

  const upd = await client.query(
    'UPDATE arac_sofor_atamalari SET aktif = FALSE, teslim_tarihi = GREATEST(atanma_tarihi, clock_timestamp()) WHERE arac_id = $1 AND aktif = TRUE RETURNING *',
    [aracId]
  );
  if (upd.rowCount === 0) throw new AppError(404, 'ACTIVE_ASSIGNMENT_NOT_FOUND', 'Bu araçta aktif zimmet bulunamadı.');
  const assignment = upd.rows[0];
  return {
    assignment,
    auditCtx: {
      eylem: 'ARAC_ZIMMET_KALDIRILDI',
      varlik_tipi: 'zimmet',
      varlik_id: assignment.atama_id,
      org_id: arac.org_id,
      ozet: `${arac.plaka} aracının aktif zimmeti kapatıldı.`,
      detay: { arac_id: aracId, plaka: arac.plaka, atama_id: assignment.atama_id },
    },
  };
};

module.exports = { CHECKLIST_LABELS, assignVehicleTx, unassignVehicleTx, recordHandoverInspectionTx };
