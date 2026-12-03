const AppError = require('../utils/AppError');

const PERMISSION_KEYS = Object.freeze(['yakit', 'bakim', 'finans', 'zimmet', 'envanter', 'ekip']);
const PERMISSION_LABELS_TR = Object.freeze({
  envanter: 'Envanter Yönetimi', yakit: 'Yakıt Yönetimi', bakim: 'Bakım & İş Emirleri',
  zimmet: 'Zimmet & Saha Muayenesi', finans: 'Finans & Raporlar', ekip: 'Ekip & Yetki Yönetimi',
});
const VALID_ROLES = Object.freeze(['DRIVER', 'FLEET_MANAGER', 'SYSTEM_ADMIN']);
const ALL_TRUE_PERMS = Object.freeze({ yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true });
const DRIVER_DEFAULT_PERMS = Object.freeze({ yakit: true, bakim: false, finans: false, zimmet: false, envanter: false, ekip: false });
const FLEET_MANAGER_DEFAULT_PERMS = Object.freeze({ yakit: true, bakim: true, finans: false, zimmet: true, envanter: true, ekip: true });

function actorHasPermission(actor, key) {
  if (!actor) return false;
  if (actor.role === 'SYSTEM_ADMIN') return true;
  const y = actor.yetkiler && typeof actor.yetkiler === 'object' && !Array.isArray(actor.yetkiler) ? actor.yetkiler : {};
  return actor.role === 'FLEET_MANAGER' ? (key === 'finans' ? y.finans === true : y[key] !== false) : y[key] === true;
}

function assertEkipPermission(actor) {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor?.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (actor.role !== 'SYSTEM_ADMIN' && !(actor.role === 'FLEET_MANAGER' && actorHasPermission(actor, 'ekip'))) {
    throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Bu işlem için Ekip & Yetki Yönetimi yetkiniz bulunmamaktadır.');
  }
}

function isAnonymizedEmail(email) {
  return String(email || '').trim().toLowerCase().endsWith('@anon.truss.local');
}

function assertNotAnonymizedTarget(targetUser) {
  if (isAnonymizedEmail(targetUser?.email)) {
    throw new AppError(409, 'ACCOUNT_ANONYMIZED', 'KVKK kapsamında anonimleştirilmiş hesap üzerinde işlem yapılamaz.');
  }
}

function parseStrictPermObject(raw, { allowEmpty = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError(422, 'INVALID_PERMISSIONS', 'Yetki matrisi geçerli bir nesne biçiminde olmalıdır.');
  }
  const entries = Object.entries(raw);
  if (!allowEmpty && entries.length === 0) {
    throw new AppError(422, 'INVALID_PERMISSIONS', 'En az bir yetki tercihi gönderilmelidir.');
  }
  const out = {};
  for (const [k, v] of entries) {
    if (!PERMISSION_KEYS.includes(k) || typeof v !== 'boolean') {
      throw new AppError(422, 'INVALID_PERMISSIONS', 'Yetki matrisi yalnızca tanımlı modül yetkileri için mantıksal (evet/hayır) değerler içerebilir.');
    }
    out[k] = Boolean(v);
  }
  return out;
}

function assertNoPermEscalation(actor, perms) {
  if (!perms || actor?.role === 'SYSTEM_ADMIN') return;
  for (const [k, v] of Object.entries(perms)) {
    if (v === true && !actorHasPermission(actor, k)) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION_ESCALATION', `Sahip olmadığınız ${PERMISSION_LABELS_TR[k] || k} yetkisini başka bir kullanıcıya atayamazsınız.`);
    }
  }
}

function buildRoleDefaultPerms(targetRole, actor = null, reqPerms = null) {
  if (targetRole === 'SYSTEM_ADMIN') return { ...ALL_TRUE_PERMS };
  if (targetRole === 'FLEET_MANAGER') {
    return PERMISSION_KEYS.reduce((acc, k) => {
      const base = FLEET_MANAGER_DEFAULT_PERMS[k];
      const allowed = actor ? (base && actorHasPermission(actor, k)) : base;
      acc[k] = reqPerms && k in reqPerms ? Boolean(reqPerms[k]) : Boolean(allowed);
      return acc;
    }, {});
  }
  return {
    ...DRIVER_DEFAULT_PERMS,
    yakit: reqPerms && 'yakit' in reqPerms ? Boolean(reqPerms.yakit) : (actor ? actorHasPermission(actor, 'yakit') : true),
  };
}

module.exports = {
  PERMISSION_KEYS,
  VALID_ROLES,
  ALL_TRUE_PERMS,
  DRIVER_DEFAULT_PERMS,
  FLEET_MANAGER_DEFAULT_PERMS,
  actorHasPermission,
  assertEkipPermission,
  isAnonymizedEmail,
  assertNotAnonymizedTarget,
  parseStrictPermObject,
  assertNoPermEscalation,
  buildRoleDefaultPerms,
};
