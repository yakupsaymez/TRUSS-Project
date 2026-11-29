const pool = require('../../db');
const Joi = require('joi');
const withTransaction = require('../../utils/withTransaction');
const AppError = require('../../utils/AppError');
const {
  USER_ID_PARAM_SCHEMA,
  ensureManagerOrgId,
  resolveManageableUser,
} = require('./adminHelpers');
const { logAuditEvent } = require('../../services/auditService');
const {
  createUserTx,
  resetUserPasswordTx,
  updateUserPermissionsTx,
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

// 4. PUT /api/admin/users/:id/role — Kullanıcı rolünü güncelle
const updateUserRole = async (req, res) => {
  const paramCheck = USER_ID_PARAM_SCHEMA.validate(req.params);
  if (paramCheck.error) {
    return res.status(400).json({ message: paramCheck.error.details[0].message });
  }
  const { error, value } = Joi.object({
    role: Joi.string().valid('SYSTEM_ADMIN', 'FLEET_MANAGER', 'DRIVER').required(),
  }).validate(req.body);
  if (error) {
    return res.status(400).json({ message: error.details[0].message });
  }

  const targetId = paramCheck.value.id;
  let client = null;
  try {
    if (req.user.role !== 'SYSTEM_ADMIN' && value.role === 'SYSTEM_ADMIN') {
      return res.status(403).json({ message: 'SYSTEM_ADMIN rolünü yalnızca SYSTEM_ADMIN atayabilir.' });
    }
    const ctx = await resolveManageableUser(req, res, targetId);
    if (!ctx) return;

    client = await pool.connect();
    await client.query('BEGIN');

    const lockRes = await client.query(
      `SELECT user_id, ad_soyad, email, telefon, role, org_id, yetkiler, aktif_mi, token_version
       FROM users WHERE user_id = $1 AND org_id = $2 FOR UPDATE`,
      [targetId, ctx.orgId]
    );
    if (lockRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ code: 'USER_NOT_FOUND', message: 'Kullanıcı organizasyonunuzda bulunamadı.' });
    }

    const lockedTarget = lockRes.rows[0];
    const eskiRol = lockedTarget.role;
    if (eskiRol === 'SYSTEM_ADMIN' && lockedTarget.aktif_mi !== false && value.role !== 'SYSTEM_ADMIN') {
      const adminLocks = await client.query(
        `SELECT user_id FROM users WHERE role = 'SYSTEM_ADMIN' AND aktif_mi = TRUE AND org_id = $1 ORDER BY user_id ASC FOR UPDATE`,
        [ctx.orgId]
      );
      if (adminLocks.rowCount <= 1) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          code: 'LAST_SYSTEM_ADMIN',
          message: 'Organizasyondaki son aktif SYSTEM_ADMIN hesabının rolü düşürülemez.',
        });
      }
    }
    if (targetId === req.user?.user_id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ code: 'SELF_ROLE_CHANGE_FORBIDDEN', message: 'Kendi rolünüzü değiştiremezsiniz.' });
    }
    if (eskiRol === value.role) {
      await client.query('COMMIT');
      return res.status(200).json({ message: 'Rol zaten güncel.', user: lockedTarget, kapatilan_zimmet_sayisi: 0 });
    }

    const result = await client.query(
      `UPDATE users
       SET role = $1::user_role_type,
           yetkiler = CASE WHEN $1::user_role_type = 'DRIVER' THEN '{}'::jsonb ELSE yetkiler END,
           token_version = token_version + 1
       WHERE user_id = $2 AND org_id = $3
       RETURNING user_id, ad_soyad, email, telefon, role, org_id, yetkiler, aktif_mi, token_version`,
      [value.role, targetId, ctx.orgId]
    );

    let kapatilanZimmetSayisi = 0;
    if (eskiRol === 'DRIVER' && value.role !== 'DRIVER') {
      const zimmetRes = await client.query(
        `UPDATE arac_sofor_atamalari SET aktif = FALSE, teslim_tarihi = GREATEST(atanma_tarihi, clock_timestamp())
         WHERE sofor_user_id = $1 AND aktif = TRUE`,
        [targetId]
      );
      kapatilanZimmetSayisi = zimmetRes.rowCount;
    }

    await client.query('COMMIT');
    await logAuditEvent(req, {
      eylem: 'KULLANICI_ROL_GUNCELLENDI',
      varlik_tipi: 'user',
      varlik_id: targetId,
      org_id: ctx.orgId,
      ozet: `${result.rows[0].email} kullanıcısının rolü ${eskiRol} -> ${value.role} olarak güncellendi.`,
      detay: { email: result.rows[0].email, eski_rol: eskiRol, yeni_rol: value.role, kapatilan_zimmet_sayisi: kapatilanZimmetSayisi },
    });
    return res.status(200).json({
      message: 'Kullanıcı rolü güncellendi.',
      user: result.rows[0],
      kapatilan_zimmet_sayisi: kapatilanZimmetSayisi,
    });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => null);
    console.error('Rol güncelleme hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
  } finally {
    if (client) client.release();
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
