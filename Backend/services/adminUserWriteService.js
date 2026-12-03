const bcrypt = require('bcrypt');
const AppError = require('../utils/AppError');
const {
  PERMISSION_KEYS,
  VALID_ROLES,
  actorHasPermission,
  assertEkipPermission,
  assertNotAnonymizedTarget,
  parseStrictPermObject,
  assertNoPermEscalation,
  buildRoleDefaultPerms,
} = require('./adminRolePermHelpers');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizeEmailStrict(raw) {
  const email = String(raw ?? '').trim().toLowerCase();
  if (!email || email.length > 255 || !EMAIL_RE.test(email) || email.endsWith('@anon.truss.local')) {
    throw new AppError(422, 'INVALID_EMAIL', 'Geçerli bir kurumsal e-posta adresi girilmelidir.');
  }
  return email;
}

function validateStrongPassword(raw) {
  if (typeof raw !== 'string' || raw.length < 8 || raw.length > 128 || !/[a-z]/.test(raw) || !/[A-Z]/.test(raw) || !/\d/.test(raw)) {
    throw new AppError(422, 'WEAK_PASSWORD', 'Parola 8-128 karakter olmalı; en az bir büyük harf, bir küçük harf ve bir rakam içermelidir.');
  }
  return raw;
}

async function lockOrgAndTargetUser(client, orgId, targetId) {
  const orgRes = await client.query('SELECT org_id FROM organizations WHERE org_id = $1 FOR UPDATE', [orgId]);
  if (orgRes.rowCount === 0) throw new AppError(404, 'ORG_NOT_FOUND', 'Yönetici organizasyonu bulunamadı.');
  if (targetId == null) return null;
  const userRes = await client.query(
    `SELECT user_id, ad_soyad, email, telefon, role, org_id, yetkiler, aktif_mi, token_version
     FROM users WHERE user_id = $1 AND org_id = $2 FOR UPDATE`,
    [targetId, orgId]
  );
  if (userRes.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı organizasyonunuzda bulunamadı.');
  return userRes.rows[0];
}

async function createUserTx(client, actor, input = {}) {
  assertEkipPermission(actor);
  const rawName = input.ad_soyad !== undefined ? String(input.ad_soyad ?? '') : `${input.ad ?? ''} ${input.soyad ?? ''}`;
  const adSoyad = rawName.trim();
  if (adSoyad.length < 3 || adSoyad.length > 150) throw new AppError(422, 'INVALID_NAME', 'Ad soyad 3 ile 150 karakter arasında olmalıdır.');
  const email = normalizeEmailStrict(input.email);
  const sifre = validateStrongPassword(input.sifre ?? input.password);
  const rawTel = input.telefon == null ? '' : String(input.telefon).trim();
  if (rawTel.length > 20) throw new AppError(422, 'INVALID_PHONE', 'Telefon numarası en fazla 20 karakter olabilir.');

  const targetRole = input.role ?? input.rol ?? 'DRIVER';
  if (!VALID_ROLES.includes(targetRole)) throw new AppError(422, 'INVALID_ROLE', 'Rol yalnızca Sürücü / Operatör, Filo Yöneticisi veya Sistem Yöneticisi olabilir.');
  if (actor.role !== 'SYSTEM_ADMIN' && targetRole === 'SYSTEM_ADMIN') {
    throw new AppError(403, 'FORBIDDEN_ROLE_ESCALATION', 'Filo Yöneticisi rolü Sistem Yöneticisi hesabı oluşturamaz.');
  }

  const reqPerms = input.yetkiler != null ? parseStrictPermObject(input.yetkiler, { allowEmpty: true }) : null;
  assertNoPermEscalation(actor, reqPerms);
  const yetkiler = buildRoleDefaultPerms(targetRole, actor, reqPerms);

  await lockOrgAndTargetUser(client, actor.org_id, null);
  const dup = await client.query('SELECT 1 FROM users WHERE email = $1 LIMIT 1', [email]);
  if (dup.rowCount > 0) throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Bu e-posta adresi zaten kayıtlı.');

  const hashed = await bcrypt.hash(sifre, 10);
  let created;
  try {
    const ins = await client.query(
      `INSERT INTO users (ad_soyad, email, sifre, telefon, org_id, role, yetkiler)
       VALUES ($1, $2, $3, $4, $5, $6::user_role_type, $7::jsonb)
       RETURNING user_id, ad_soyad, email, telefon, org_id, role, yetkiler, aktif_mi, token_version, kayit_tarihi`,
      [adSoyad, email, hashed, rawTel || null, actor.org_id, targetRole, JSON.stringify(yetkiler)]
    );
    created = ins.rows[0];
  } catch (err) {
    if (err?.code === '23505') throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'Bu e-posta adresi zaten kayıtlı.');
    throw err;
  }

  return {
    user: { ...created, zimmetli_araclar: [] },
    auditCtx: {
      eylem: 'KULLANICI_EKLENDI', varlik_tipi: 'user', varlik_id: created.user_id, org_id: actor.org_id,
      ozet: `${created.email} kullanıcısı ${created.role} rolüyle filoya eklendi.`,
      detay: { email: created.email, ad_soyad: created.ad_soyad, role: created.role, yetkiler: created.yetkiler },
    },
  };
}

async function resetUserPasswordTx(client, actor, input = {}) {
  assertEkipPermission(actor);
  const targetId = Number(input.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) throw new AppError(400, 'INVALID_USER_ID', 'Geçersiz kullanıcı kimliği.');
  if (targetId === Number(actor.user_id)) {
    throw new AppError(403, 'SELF_PASSWORD_RESET_LOCKED', 'Kendi parolanızı Ayarlar > Güvenlik ekranından değiştirebilirsiniz.');
  }
  const yeniSifre = validateStrongPassword(input.yeni_sifre ?? input.password);
  const target = await lockOrgAndTargetUser(client, actor.org_id, targetId);
  if (actor.role !== 'SYSTEM_ADMIN' && target.role === 'SYSTEM_ADMIN') {
    throw new AppError(403, 'FORBIDDEN_SYSTEM_ADMIN_TARGET', 'Sistem Yöneticisi hesabının parolasını sıfırlama yetkiniz yok.');
  }
  assertNotAnonymizedTarget(target);
  const hashed = await bcrypt.hash(yeniSifre, 10);
  const upd = await client.query(
    `UPDATE users SET sifre = $1, token_version = token_version + 1 WHERE user_id = $2 AND org_id = $3
     RETURNING user_id, ad_soyad, email, telefon, role, org_id, yetkiler, aktif_mi, token_version`,
    [hashed, targetId, actor.org_id]
  );
  const updated = upd.rows[0];
  return {
    user: updated,
    auditCtx: {
      eylem: 'KULLANICI_SIFRE_SIFIRLANDI', varlik_tipi: 'user', varlik_id: targetId, org_id: actor.org_id,
      ozet: `${updated.email} kullanıcısının parolası yönetici tarafından sıfırlandı.`,
      detay: { hedef_user_id: targetId, email: updated.email, yeni_token_version: updated.token_version },
    },
  };
}

async function updateUserPermissionsTx(client, actor, input = {}) {
  assertEkipPermission(actor);
  const targetId = Number(input.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) throw new AppError(400, 'INVALID_USER_ID', 'Geçersiz kullanıcı kimliği.');
  if (targetId === Number(actor.user_id)) throw new AppError(403, 'SELF_PERMISSION_LOCKED', 'Kendi yetkilerinizi değiştiremezsiniz.');
  const patchPerms = parseStrictPermObject(input.yetkiler, { allowEmpty: false });
  const target = await lockOrgAndTargetUser(client, actor.org_id, targetId);
  if (actor.role !== 'SYSTEM_ADMIN' && target.role === 'SYSTEM_ADMIN') throw new AppError(403, 'FORBIDDEN_SYSTEM_ADMIN_TARGET', 'Sistem Yöneticisi hesabını yönetme yetkiniz yok.');
  assertNotAnonymizedTarget(target);
  if (target.role !== 'FLEET_MANAGER') {
    throw new AppError(422, 'INVALID_PERMISSION_TARGET_ROLE', 'Modül bazlı yetki matrisi yalnızca Filo Yöneticisi rolündeki kullanıcılara uygulanabilir.');
  }
  assertNoPermEscalation(actor, patchPerms);

  const cur = target.yetkiler && typeof target.yetkiler === 'object' && !Array.isArray(target.yetkiler) ? target.yetkiler : {};
  const nextYetkiler = PERMISSION_KEYS.reduce((acc, k) => {
    acc[k] = k in patchPerms ? Boolean(patchPerms[k]) : (k === 'finans' ? Boolean(cur.finans) : cur[k] !== false);
    return acc;
  }, {});

  const upd = await client.query(
    `UPDATE users SET yetkiler = $1::jsonb WHERE user_id = $2 AND org_id = $3
     RETURNING user_id, ad_soyad, email, telefon, role, org_id, yetkiler, aktif_mi, token_version`,
    [JSON.stringify(nextYetkiler), targetId, actor.org_id]
  );
  const updated = upd.rows[0];
  return {
    user: updated,
    auditCtx: {
      eylem: 'KULLANICI_YETKI_GUNCELLENDI', varlik_tipi: 'user', varlik_id: targetId, org_id: actor.org_id,
      ozet: `${updated.email} kullanıcısının yetkileri güncellendi.`,
      detay: { email: updated.email, degisen_yetkiler: patchPerms, guncel_yetkiler: updated.yetkiler },
    },
  };
}

async function updateUserRoleTx(client, actor, input = {}) {
  assertEkipPermission(actor);
  const targetId = Number(input.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) throw new AppError(400, 'INVALID_USER_ID', 'Geçersiz kullanıcı kimliği.');
  const targetRole = input.role;
  if (!VALID_ROLES.includes(targetRole)) {
    throw new AppError(400, 'INVALID_ROLE', 'Rol yalnızca Sürücü / Operatör, Filo Yöneticisi veya Sistem Yöneticisi olabilir.');
  }
  if (actor.role !== 'SYSTEM_ADMIN' && targetRole === 'SYSTEM_ADMIN') {
    throw new AppError(403, 'FORBIDDEN_ROLE_ESCALATION', 'Sistem Yöneticisi rolünü yalnızca Sistem Yöneticisi atayabilir.');
  }

  // DİKİŞ-4 kanonik kilit sırası: organizations FOR UPDATE -> users FOR UPDATE
  const lockedTarget = await lockOrgAndTargetUser(client, actor.org_id, targetId);
  if (actor.role !== 'SYSTEM_ADMIN' && lockedTarget.role === 'SYSTEM_ADMIN') {
    throw new AppError(403, 'FORBIDDEN_SYSTEM_ADMIN_TARGET', 'Sistem Yöneticisi hesabını yönetme yetkiniz yok.');
  }
  assertNotAnonymizedTarget(lockedTarget);

  const eskiRol = lockedTarget.role;
  if (eskiRol === 'SYSTEM_ADMIN' && lockedTarget.aktif_mi !== false && targetRole !== 'SYSTEM_ADMIN') {
    const peerAdmins = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM users WHERE org_id = $1 AND role = 'SYSTEM_ADMIN' AND aktif_mi = TRUE AND user_id <> $2`,
      [actor.org_id, targetId]
    );
    if ((peerAdmins.rows[0]?.cnt || 0) === 0) {
      throw new AppError(409, 'LAST_SYSTEM_ADMIN', 'Organizasyondaki son aktif Sistem Yöneticisi hesabının rolü düşürülemez.');
    }
  }
  if (targetId === Number(actor.user_id)) {
    throw new AppError(403, 'SELF_ROLE_CHANGE_FORBIDDEN', 'Kendi rolünüzü değiştiremezsiniz.');
  }
  if (eskiRol === targetRole) {
    return { alreadyCurrent: true, user: lockedTarget, kapatilan_zimmet_sayisi: 0, auditCtx: null };
  }

  const nextYetkiler = buildRoleDefaultPerms(targetRole, actor, null);
  const upd = await client.query(
    `UPDATE users
     SET role = $1::user_role_type,
         yetkiler = $2::jsonb,
         token_version = token_version + 1
     WHERE user_id = $3 AND org_id = $4
     RETURNING user_id, ad_soyad, email, telefon, role, org_id, yetkiler, aktif_mi, token_version`,
    [targetRole, JSON.stringify(nextYetkiler), targetId, actor.org_id]
  );
  const updated = upd.rows[0];
  let kapatilanZimmetSayisi = 0;
  if (eskiRol === 'DRIVER' && targetRole !== 'DRIVER') {
    const zimmetRes = await client.query(
      `UPDATE arac_sofor_atamalari SET aktif = FALSE, teslim_tarihi = GREATEST(atanma_tarihi, clock_timestamp())
       WHERE sofor_user_id = $1 AND aktif = TRUE`,
      [targetId]
    );
    kapatilanZimmetSayisi = zimmetRes.rowCount;
  }
  return {
    alreadyCurrent: false,
    user: updated,
    kapatilan_zimmet_sayisi: kapatilanZimmetSayisi,
    auditCtx: {
      eylem: 'KULLANICI_ROL_GUNCELLENDI', varlik_tipi: 'user', varlik_id: targetId, org_id: actor.org_id,
      ozet: `${updated.email} kullanıcısının rolü ${eskiRol} -> ${targetRole} olarak güncellendi.`,
      detay: { email: updated.email, eski_rol: eskiRol, yeni_rol: targetRole, kapatilan_zimmet_sayisi: kapatilanZimmetSayisi },
    },
  };
}

module.exports = { PERMISSION_KEYS, actorHasPermission, createUserTx, resetUserPasswordTx, updateUserPermissionsTx, updateUserRoleTx };
