const bcrypt = require('bcrypt');
const AppError = require('../utils/AppError');

const PERMISSION_KEYS = Object.freeze(['yakit', 'bakim', 'finans', 'zimmet', 'envanter', 'ekip']);
const VALID_ROLES = Object.freeze(['DRIVER', 'FLEET_MANAGER', 'SYSTEM_ADMIN']);
const ALL_TRUE_PERMS = Object.freeze({ yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function actorHasPermission(actor, key) {
  if (!actor) return false;
  if (actor.role === 'SYSTEM_ADMIN') return true;
  const y = actor.yetkiler && typeof actor.yetkiler === 'object' && !Array.isArray(actor.yetkiler) ? actor.yetkiler : {};
  return actor.role === 'FLEET_MANAGER' ? (key === 'finans' ? y.finans === true : y[key] !== false) : y[key] === true;
}

function assertTeamManager(actor) {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor?.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (actor.role !== 'SYSTEM_ADMIN' && !(actor.role === 'FLEET_MANAGER' && actorHasPermission(actor, 'ekip'))) {
    throw new AppError(403, 'FORBIDDEN_PERMISSION', "Bu işlem için 'ekip' yönetim yetkiniz bulunmamaktadır.");
  }
}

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

function parseStrictPermObject(raw, { allowEmpty = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AppError(422, 'INVALID_PERMISSIONS', 'yetkiler alanı geçerli bir nesne olmalıdır.');
  const entries = Object.entries(raw);
  if (!allowEmpty && entries.length === 0) throw new AppError(422, 'INVALID_PERMISSIONS', 'En az bir yetki anahtarı gönderilmelidir.');
  const out = {};
  for (const [k, v] of entries) {
    if (!PERMISSION_KEYS.includes(k) || typeof v !== 'boolean') {
      throw new AppError(422, 'INVALID_PERMISSIONS', 'Yetkiler yalnızca yakit, bakim, finans, zimmet, envanter, ekip boolean anahtarlarını içerebilir.');
    }
    out[k] = Boolean(v);
  }
  return out;
}

function assertNoPermEscalation(actor, perms) {
  if (!perms || actor.role === 'SYSTEM_ADMIN') return;
  for (const [k, v] of Object.entries(perms)) {
    if (v === true && !actorHasPermission(actor, k)) throw new AppError(403, 'FORBIDDEN_PERMISSION_ESCALATION', `Sahip olmadığınız '${k}' yetkisini başka bir kullanıcıya atayamazsınız.`);
  }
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
  assertTeamManager(actor);
  const rawName = input.ad_soyad !== undefined ? String(input.ad_soyad ?? '') : `${input.ad ?? ''} ${input.soyad ?? ''}`;
  const adSoyad = rawName.trim();
  if (adSoyad.length < 3 || adSoyad.length > 150) throw new AppError(422, 'INVALID_NAME', 'Ad soyad 3 ile 150 karakter arasında olmalıdır.');
  const email = normalizeEmailStrict(input.email);
  const sifre = validateStrongPassword(input.sifre ?? input.password);
  const rawTel = input.telefon == null ? '' : String(input.telefon).trim();
  if (rawTel.length > 20) throw new AppError(422, 'INVALID_PHONE', 'Telefon numarası en fazla 20 karakter olabilir.');

  const targetRole = input.role ?? input.rol ?? 'DRIVER';
  if (!VALID_ROLES.includes(targetRole)) throw new AppError(422, 'INVALID_ROLE', 'Rol yalnızca DRIVER, FLEET_MANAGER veya SYSTEM_ADMIN olabilir.');
  if (actor.role !== 'SYSTEM_ADMIN' && targetRole === 'SYSTEM_ADMIN') {
    throw new AppError(403, 'FORBIDDEN_ROLE_ESCALATION', 'FLEET_MANAGER rolü SYSTEM_ADMIN hesabı oluşturamaz.');
  }

  const reqPerms = input.yetkiler != null ? parseStrictPermObject(input.yetkiler, { allowEmpty: true }) : null;
  assertNoPermEscalation(actor, reqPerms);

  const yetkiler = targetRole === 'SYSTEM_ADMIN'
    ? { ...ALL_TRUE_PERMS }
    : targetRole === 'FLEET_MANAGER'
      ? PERMISSION_KEYS.reduce((acc, k) => {
          acc[k] = reqPerms && k in reqPerms ? Boolean(reqPerms[k]) : (k === 'finans' ? false : actorHasPermission(actor, k));
          return acc;
        }, {})
      : { yakit: reqPerms && 'yakit' in reqPerms ? Boolean(reqPerms.yakit) : actorHasPermission(actor, 'yakit'), bakim: false, finans: false };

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
  assertTeamManager(actor);
  const targetId = Number(input.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) throw new AppError(400, 'INVALID_USER_ID', 'Geçersiz kullanıcı kimliği.');
  if (targetId === Number(actor.user_id)) {
    throw new AppError(403, 'SELF_PASSWORD_RESET_LOCKED', 'Kendi şifrenizi Ayarlar > Güvenlik ekranından değiştirebilirsiniz.');
  }
  const yeniSifre = validateStrongPassword(input.yeni_sifre ?? input.password);
  const target = await lockOrgAndTargetUser(client, actor.org_id, targetId);
  if (actor.role !== 'SYSTEM_ADMIN' && target.role === 'SYSTEM_ADMIN') {
    throw new AppError(403, 'FORBIDDEN_SYSTEM_ADMIN_TARGET', 'SYSTEM_ADMIN hesabının parolasını sıfırlama yetkiniz yok.');
  }
  if (String(target.email || '').endsWith('@anon.truss.local')) {
    throw new AppError(409, 'ANONYMIZED_USER_LOCKED', 'KVKK kapsamında anonimleştirilmiş hesabın parolası sıfırlanamaz.');
  }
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
  assertTeamManager(actor);
  const targetId = Number(input.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) throw new AppError(400, 'INVALID_USER_ID', 'Geçersiz kullanıcı kimliği.');
  if (targetId === Number(actor.user_id)) throw new AppError(403, 'SELF_PERMISSION_LOCKED', 'Kendi yetkilerinizi değiştiremezsiniz.');
  const patchPerms = parseStrictPermObject(input.yetkiler, { allowEmpty: false });
  const target = await lockOrgAndTargetUser(client, actor.org_id, targetId);
  if (actor.role !== 'SYSTEM_ADMIN' && target.role === 'SYSTEM_ADMIN') throw new AppError(403, 'FORBIDDEN_SYSTEM_ADMIN_TARGET', 'SYSTEM_ADMIN hesabını yönetme yetkiniz yok.');
  if (String(target.email || '').endsWith('@anon.truss.local')) throw new AppError(409, 'ANONYMIZED_USER_LOCKED', 'Anonimleştirilmiş hesabın yetkileri değiştirilemez.');
  if (target.role !== 'FLEET_MANAGER') {
    throw new AppError(422, 'INVALID_PERMISSION_TARGET_ROLE', "6'lı granüler yetki matrisi yalnızca FLEET_MANAGER rolündeki kullanıcılara uygulanabilir.");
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
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor?.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (actor.role !== 'SYSTEM_ADMIN' && actor.role !== 'FLEET_MANAGER') {
    throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu işlem için yönetici yetkisi gereklidir.');
  }
  const targetId = Number(input.targetId);
  if (!Number.isInteger(targetId) || targetId <= 0) throw new AppError(400, 'INVALID_USER_ID', 'Geçersiz kullanıcı kimliği.');
  const targetRole = input.role;
  if (!VALID_ROLES.includes(targetRole)) {
    throw new AppError(400, 'INVALID_ROLE', 'Rol yalnızca DRIVER, FLEET_MANAGER veya SYSTEM_ADMIN olabilir.');
  }
  if (actor.role !== 'SYSTEM_ADMIN' && targetRole === 'SYSTEM_ADMIN') {
    throw new AppError(403, 'FORBIDDEN_ROLE_ESCALATION', 'SYSTEM_ADMIN rolünü yalnızca SYSTEM_ADMIN atayabilir.');
  }

  // DİKİŞ-4 kanonik kilit sırası: organizations FOR UPDATE -> users FOR UPDATE
  const lockedTarget = await lockOrgAndTargetUser(client, actor.org_id, targetId);
  if (actor.role !== 'SYSTEM_ADMIN' && lockedTarget.role === 'SYSTEM_ADMIN') {
    throw new AppError(403, 'FORBIDDEN_SYSTEM_ADMIN_TARGET', 'SYSTEM_ADMIN hesabını yönetme yetkiniz yok.');
  }
  if (String(lockedTarget.email || '').endsWith('@anon.truss.local')) {
    throw new AppError(409, 'ANONYMIZED_USER_LOCKED', 'KVKK kapsamında anonimleştirilmiş hesabın rolü değiştirilemez.');
  }

  const eskiRol = lockedTarget.role;
  if (eskiRol === 'SYSTEM_ADMIN' && lockedTarget.aktif_mi !== false && targetRole !== 'SYSTEM_ADMIN') {
    const peerAdmins = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM users WHERE org_id = $1 AND role = 'SYSTEM_ADMIN' AND aktif_mi = TRUE AND user_id <> $2`,
      [actor.org_id, targetId]
    );
    if ((peerAdmins.rows[0]?.cnt || 0) === 0) {
      throw new AppError(409, 'LAST_SYSTEM_ADMIN', 'Organizasyondaki son aktif SYSTEM_ADMIN hesabının rolü düşürülemez.');
    }
  }
  if (targetId === Number(actor.user_id)) {
    throw new AppError(403, 'SELF_ROLE_CHANGE_FORBIDDEN', 'Kendi rolünüzü değiştiremezsiniz.');
  }
  if (eskiRol === targetRole) {
    return { alreadyCurrent: true, user: lockedTarget, kapatilan_zimmet_sayisi: 0, auditCtx: null };
  }

  const upd = await client.query(
    `UPDATE users
     SET role = $1::user_role_type,
         yetkiler = CASE WHEN $1::user_role_type = 'DRIVER' THEN '{}'::jsonb ELSE yetkiler END,
         token_version = token_version + 1
     WHERE user_id = $2 AND org_id = $3
     RETURNING user_id, ad_soyad, email, telefon, role, org_id, yetkiler, aktif_mi, token_version`,
    [targetRole, targetId, actor.org_id]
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
