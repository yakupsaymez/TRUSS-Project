const pool = require('../../db');
const Joi = require('joi');
const withTransaction = require('../../utils/withTransaction');
const AppError = require('../../utils/AppError');
const { formatJoiError } = require('../../utils/joiTrFormatter');
const { USER_ID_PARAM_SCHEMA, ensureManagerOrgId } = require('./adminHelpers');
const { logAuditEvent } = require('../../services/auditService');
const {
  createUserTx,
  resetUserPasswordTx,
  updateUserPermissionsTx,
  updateUserRoleTx,
} = require('../../services/adminUserWriteService');

async function resolveActorWithOrg(req) {
  const orgId = req.user?.org_id || (await ensureManagerOrgId(req.user?.user_id));
  if (!orgId) throw new AppError(404, 'ORG_NOT_FOUND', 'Yönetici organizasyonu bulunamadı.');
  return { ...req.user, org_id: orgId };
}

// 1. GET /api/admin/users — Yöneticiyle aynı org_id'ye sahip kullanıcıları ve zimmetli araçlarını listele
const getOrgUsers = async (req, res) => {
  try {
    const orgId = await ensureManagerOrgId(req.user?.user_id);
    if (!orgId) {
      return res.status(404).json({ message: 'Yönetici organizasyonu bulunamadı.' });
    }
    const query = `
      SELECT
        u.user_id, u.ad_soyad, u.email, u.telefon, u.role, u.yetkiler, u.org_id, u.aktif_mi, u.token_version, u.kayit_tarihi,
        COALESCE(
          json_agg(
            json_build_object(
              'atama_id', asa.atama_id, 'arac_id', a.arac_id, 'plaka', a.plaka,
              'marka', a.marka, 'model', a.model, 'atanma_tarihi', asa.atanma_tarihi
            )
          ) FILTER (WHERE asa.atama_id IS NOT NULL AND asa.aktif = TRUE),
          '[]'::json
        ) AS zimmetli_araclar
      FROM users u
      LEFT JOIN arac_sofor_atamalari asa ON asa.sofor_user_id = u.user_id AND asa.aktif = TRUE
      LEFT JOIN araclar a ON a.arac_id = asa.arac_id
      WHERE u.org_id = $1
      GROUP BY u.user_id
      ORDER BY
        CASE WHEN u.role = 'FLEET_MANAGER' THEN 1
             WHEN u.role = 'SYSTEM_ADMIN' THEN 0
             ELSE 2 END,
        u.kayit_tarihi DESC
    `;
    const result = await pool.query(query, [orgId]);
    return res.status(200).json({ message: 'Ekip üyeleri listelendi.', users: result.rows });
  } catch (err) {
    console.error('Ekip listeleme hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
  }
};

// 2. POST /api/admin/users — Organizasyona yeni sürücü veya yönetici ekle (ADD-14)
const createDriver = async (req, res, next) => {
  try {
    const actor = await resolveActorWithOrg(req);
    const out = await withTransaction((client) => createUserTx(client, actor, req.body || {}));
    await logAuditEvent(req, out.auditCtx);
    return res.status(201).json({ message: 'Kullanıcı başarıyla filoya eklendi.', user: out.user });
  } catch (err) {
    return next(err);
  }
};

// 4. PUT /api/admin/users/:id/role — Kullanıcı rolünü güncelle (organizations -> users FOR UPDATE)
const updateUserRole = async (req, res, next) => {
  const paramCheck = USER_ID_PARAM_SCHEMA.validate(req.params);
  if (paramCheck.error) {
    return res.status(400).json({ message: formatJoiError(paramCheck.error) });
  }
  const { error, value } = Joi.object({
    role: Joi.string().valid('SYSTEM_ADMIN', 'FLEET_MANAGER', 'DRIVER').required(),
  }).validate(req.body);
  if (error) {
    return res.status(400).json({ message: formatJoiError(error) });
  }
  try {
    const actor = await resolveActorWithOrg(req);
    const out = await withTransaction((client) =>
      updateUserRoleTx(client, actor, { targetId: paramCheck.value.id, role: value.role })
    );
    if (out.auditCtx) await logAuditEvent(req, out.auditCtx);
    return res.status(200).json({
      message: out.alreadyCurrent ? 'Rol zaten güncel.' : 'Kullanıcı rolü güncellendi.',
      user: out.user,
      kapatilan_zimmet_sayisi: out.kapatilan_zimmet_sayisi,
    });
  } catch (err) {
    return next(err);
  }
};

// 5. PUT /api/admin/users/:id/permissions — FLEET_MANAGER 6'lı granüler yetki matrisi (ADD-16)
const updateUserPermissions = async (req, res, next) => {
  try {
    const actor = await resolveActorWithOrg(req);
    const out = await withTransaction((client) =>
      updateUserPermissionsTx(client, actor, { targetId: req.params?.id, yetkiler: req.body?.yetkiler })
    );
    await logAuditEvent(req, out.auditCtx);
    return res.status(200).json({ message: 'Kullanıcı yetkileri güncellendi.', user: out.user });
  } catch (err) {
    return next(err);
  }
};

// 6. PUT /api/admin/users/:id/password — Yönetici parola sıfırlama ve token_version++ (ADD-15 / BUG-15)
const resetUserPassword = async (req, res, next) => {
  try {
    const actor = await resolveActorWithOrg(req);
    const out = await withTransaction((client) =>
      resetUserPasswordTx(client, actor, { targetId: req.params?.id, yeni_sifre: req.body?.yeni_sifre })
    );
    await logAuditEvent(req, out.auditCtx);
    return res.status(200).json({ message: 'Kullanıcı şifresi sıfırlandı.', user: out.user });
  } catch (err) {
    return next(err);
  }
};

module.exports = {
  getOrgUsers,
  createDriver,
  updateUserRole,
  updateUserPermissions,
  resetUserPassword,
};
