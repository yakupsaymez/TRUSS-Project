const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const pool = require('../db');
const AppError = require('../utils/AppError');
const withTransaction = require('../utils/withTransaction');
const { DEFAULT_NOTIFICATION_MATRIX } = require('./notificationService');

const PROVISION_LOCK_KEY = Object.freeze([1414681939, 42]);
const SYSTEM_ADMIN_PERMISSIONS = Object.freeze({ yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true });
const READ_ONLY_CACHE_TTL_MS = 5000;
const MAX_CACHE_ORGS = 5000;
const EMAIL_RE = /^[^\s@]+@([^\s@]+\.[^\s@]{2,})$/;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const CHARSETS = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*-_=+?'];
const ALL_CHARS = CHARSETS.join('');
const readOnlyStateCache = new Map();
const optTrim = (v) => (v !== undefined && v !== null && String(v).trim() !== '' ? String(v).trim() : null);

function generateStrongAdminPassword(length = 20) {
  const bytes = crypto.randomBytes(length + 8);
  const chars = CHARSETS.map((set, idx) => set[bytes[idx] % set.length]);
  for (let i = 4; i < length; i += 1) chars.push(ALL_CHARS[bytes[i] % ALL_CHARS.length]);
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function normalizeCorporateEmail(raw, code, label) {
  const email = String(raw ?? '').trim().toLowerCase();
  const match = EMAIL_RE.exec(email);
  const domain = match ? match[1] : '';
  if (!match || email.length > 255 || email.endsWith('@anon.truss.local') || domain === 'invalid' || domain.endsWith('.invalid')) {
    throw new AppError(422, code, `Geçerli bir kurumsal ${label} girilmelidir.`);
  }
  return email;
}

function validateStrongAdminPassword(raw) {
  if (typeof raw !== 'string' || raw.length < 12 || raw.length > 128 || !/[a-z]/.test(raw) || !/[A-Z]/.test(raw) || !/\d/.test(raw) || !/[^A-Za-z0-9\s]/.test(raw)) {
    throw new AppError(422, 'WEAK_ADMIN_PASSWORD', 'Yönetici parolası 12-128 karakter olmalı; büyük/küçük harf, rakam ve sembol içermelidir.');
  }
  return raw;
}

function parseNonNegativeBudget(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 9999999999.99) throw new AppError(422, 'INVALID_BUDGET', 'Aylık bütçe 0 veya pozitif bir tutar olmalıdır.');
  return Math.round(num * 100) / 100;
}

function validateTenantProvisionInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError(422, 'INVALID_TENANT_INPUT', 'Kiracı verisi geçersiz.');
  const orgName = String(input.orgName ?? input.unvan ?? '').trim();
  if (orgName.length < 2 || orgName.length > 200) throw new AppError(422, 'INVALID_ORG_NAME', 'Kurum adı 2-200 karakter olmalıdır.');
  const slug = optTrim(input.slug)?.toLowerCase() || null;
  if (slug && !SLUG_RE.test(slug)) throw new AppError(422, 'INVALID_TENANT_SLUG', 'Kurum kısa kodu 2-63 karakter küçük harf, rakam ve tire içermelidir.');
  const vergiNo = optTrim(input.vergiNo ?? input.vergi_no ?? input.taxNo);
  if (vergiNo && (vergiNo.length < 2 || vergiNo.length > 20)) throw new AppError(422, 'INVALID_TAX_NO', 'Vergi no 2-20 karakter olmalıdır.');
  const planTipi = String(input.planTipi ?? input.plan_tipi ?? 'ENTERPRISE').trim().toUpperCase();
  if (!planTipi || planTipi.length > 30) throw new AppError(422, 'INVALID_PLAN_TYPE', 'Plan tipi 1-30 karakter olmalıdır.');
  const rawBilling = optTrim(input.faturaEposta ?? input.fatura_eposta ?? input.billingEmail);
  const faturaEposta = rawBilling ? normalizeCorporateEmail(rawBilling, 'INVALID_BILLING_EMAIL', 'fatura e-postası').slice(0, 160) : null;
  const adres = optTrim(input.adres ?? input.address);
  if (adres && adres.length > 400) throw new AppError(422, 'INVALID_ADDRESS', 'Adres en fazla 400 karakter olabilir.');

  const unified = (input.aylikButce !== undefined || input.budget !== undefined) ? parseNonNegativeBudget(input.aylikButce ?? input.budget, 50000) : null;
  const aylikYakitButcesi = parseNonNegativeBudget(input.aylikYakitButcesi ?? input.aylik_yakit_butcesi, unified ?? 50000);
  const aylikBakimButcesi = parseNonNegativeBudget(input.aylikBakimButcesi ?? input.aylik_bakim_butcesi, unified === 0 ? 0 : 25000);

  const adminName = String(input.adminName ?? input.ad_soyad ?? input.adSoyad ?? '').trim();
  if (adminName.length < 2 || adminName.length > 150) throw new AppError(422, 'INVALID_ADMIN_NAME', 'Yönetici adı 2-150 karakter olmalıdır.');
  const adminEmail = normalizeCorporateEmail(input.adminEmail ?? input.email, 'INVALID_ADMIN_EMAIL', 'yönetici e-postası');
  const telefon = optTrim(input.telefon ?? input.adminPhone);
  if (telefon && telefon.length > 20) throw new AppError(422, 'INVALID_ADMIN_PHONE', 'Telefon en fazla 20 karakter olabilir.');

  const explicitPass = input.password ?? input.adminPassword ?? input.sifre;
  const shouldGenerate = input.generatePassword === true && (explicitPass === undefined || explicitPass === null || explicitPass === '');
  const generatedPassword = shouldGenerate ? generateStrongAdminPassword(20) : null;
  const finalPassword = shouldGenerate ? generatedPassword : validateStrongAdminPassword(explicitPass);
  const actorLabel = String(input.actorLabel || 'ops-cli').trim().slice(0, 60) || 'ops-cli';
  const bcryptRounds = Number.isInteger(input.bcryptRounds) && input.bcryptRounds >= 4 ? input.bcryptRounds : 10;
  return { orgName, slug, vergiNo, planTipi, faturaEposta, adres, aylikYakitButcesi, aylikBakimButcesi, adminName, adminEmail, telefon, finalPassword, generatedPassword, actorLabel, bcryptRounds };
}

async function assertNoTenantOrAdminConflict(client, parsed) {
  await client.query('SELECT pg_advisory_xact_lock($1, $2)', PROVISION_LOCK_KEY);
  if (parsed.vergiNo && (await client.query('SELECT 1 FROM organizations WHERE vergi_no = $1 LIMIT 1', [parsed.vergiNo])).rowCount > 0) {
    throw new AppError(409, 'TENANT_OR_ADMIN_ALREADY_EXISTS', 'Vergi numarası başka bir kurumda kayıtlı.');
  }
  if (parsed.slug) {
    const slugDup = await client.query(
      `SELECT 1 FROM denetim_kayitlari dk INNER JOIN organizations o ON o.org_id = dk.org_id
       WHERE dk.varlik_tipi = 'organizations' AND dk.eylem = 'TENANT_PROVISIONED' AND dk.detay_json->>'slug' = $1 LIMIT 1`,
      [parsed.slug]
    );
    if (slugDup.rowCount > 0) throw new AppError(409, 'TENANT_OR_ADMIN_ALREADY_EXISTS', 'Kurum slug tanımlayıcısı zaten kullanımda.');
  }
  if ((await client.query('SELECT 1 FROM users WHERE email = $1 LIMIT 1', [parsed.adminEmail])).rowCount > 0) {
    throw new AppError(409, 'TENANT_OR_ADMIN_ALREADY_EXISTS', 'Yönetici e-posta adresi zaten kayıtlı.');
  }
}

async function createTenantWithAdminTx(client, input = {}) {
  const parsed = validateTenantProvisionInput(input);
  await assertNoTenantOrAdminConflict(client, parsed);
  const passwordHash = await bcrypt.hash(parsed.finalPassword, parsed.bcryptRounds);
  try {
    const orgOut = await client.query(
      `INSERT INTO organizations (unvan, vergi_no, plan_tipi, aktif, aylik_yakit_butcesi, aylik_bakim_butcesi) VALUES ($1, $2, $3, TRUE, $4, $5) RETURNING *`,
      [parsed.orgName, parsed.vergiNo, parsed.planTipi, parsed.aylikYakitButcesi, parsed.aylikBakimButcesi]
    );
    const organization = orgOut.rows[0];
    const userOut = await client.query(
      `INSERT INTO users (ad_soyad, email, sifre, telefon, org_id, role, yetkiler, bildirim_tercihleri, aktif_mi)
       VALUES ($1, $2, $3, $4, $5, 'SYSTEM_ADMIN'::user_role_type, $6::jsonb, $7::jsonb, TRUE)
       RETURNING user_id, ad_soyad, email, telefon, org_id, role, yetkiler, bildirim_tercihleri, aktif_mi, token_version, kayit_tarihi`,
      [parsed.adminName, parsed.adminEmail, passwordHash, parsed.telefon, organization.org_id, JSON.stringify(SYSTEM_ADMIN_PERMISSIONS), JSON.stringify(DEFAULT_NOTIFICATION_MATRIX)]
    );
    const adminUser = userOut.rows[0];
    const auditDetail = {
      slug: parsed.slug, plan_tipi: organization.plan_tipi, fatura_eposta: parsed.faturaEposta, adres: parsed.adres,
      aylik_yakit_butcesi: Number(organization.aylik_yakit_butcesi), aylik_bakim_butcesi: Number(organization.aylik_bakim_butcesi),
      admin_user_id: adminUser.user_id, actor_label: parsed.actorLabel,
    };
    await client.query(
      `INSERT INTO denetim_kayitlari (org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json)
       VALUES ($1, $2, $3, 'SYSTEM_ADMIN', 'TENANT_PROVISIONED', 'organizations', $1, $4, $5::jsonb)`,
      [organization.org_id, adminUser.user_id, adminUser.email.slice(0, 160), `"${organization.unvan}" kurumu ve ilk SYSTEM_ADMIN hesabı oluşturuldu.`, JSON.stringify(auditDetail)]
    );
    invalidateTenantReadOnlyCache(organization.org_id);
    return { organization, adminUser, generatedPassword: parsed.generatedPassword };
  } catch (err) {
    if (err?.code === '23505') throw new AppError(409, 'TENANT_OR_ADMIN_ALREADY_EXISTS', 'Kurum veya yönetici e-postası zaten kayıtlı.');
    throw err;
  }
}

function parseSuspendedEnvOrgIds(envOverride) {
  const raw = String((envOverride || process.env)?.SUSPENDED_READ_ONLY_ORG_IDS ?? '').trim();
  const ids = new Set();
  for (const part of raw ? raw.split(',') : []) {
    const n = Number(part.trim());
    if (Number.isInteger(n) && n > 0) ids.add(n);
  }
  return ids;
}

const invalidateTenantReadOnlyCache = (orgId = null) => (orgId == null ? readOnlyStateCache.clear() : readOnlyStateCache.delete(Number(orgId)));

async function setTenantReadOnlyStateTx(client, { orgId, suspended, reason, actorLabel } = {}) {
  const parsedOrgId = Number(orgId);
  if (!Number.isInteger(parsedOrgId) || parsedOrgId <= 0) throw new AppError(422, 'INVALID_ORG_ID', 'Geçerli pozitif kurum kimliği zorunludur.');
  if (typeof suspended !== 'boolean') throw new AppError(422, 'INVALID_SUSPENSION_STATE', 'Askıya alma durumu mantıksal (evet/hayır) değer olmalıdır.');
  const lockOut = await client.query('SELECT org_id, unvan FROM organizations WHERE org_id = $1 FOR UPDATE', [parsedOrgId]);
  if (lockOut.rowCount === 0) throw new AppError(404, 'ORGANIZATION_NOT_FOUND', 'Kurum bulunamadı.');
  const accessMode = suspended ? 'READ_ONLY_SUSPENDED' : 'ACTIVE';
  const cleanReason = optTrim(reason)?.slice(0, 300) || (suspended ? 'Abonelik salt-okunur askıya alındı.' : 'Abonelik yeniden aktifleştirildi.');
  const cleanActor = String(actorLabel || 'ops-cli').trim().slice(0, 60) || 'ops-cli';
  const updatedAt = new Date().toISOString();
  const detail = { tenant_access_mode: accessMode, read_only_suspended: suspended, reason: cleanReason, actor_label: cleanActor, updated_at: updatedAt };
  await client.query(
    `INSERT INTO denetim_kayitlari (org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json)
     VALUES ($1, NULL, NULL, 'OPS_CLI', $2, 'organizations', $1, $3, $4::jsonb)`,
    [parsedOrgId, suspended ? 'TENANT_SUSPENDED_READ_ONLY' : 'TENANT_RESUMED_ACTIVE', `"${lockOut.rows[0].unvan}" erişim modu ${accessMode} olarak güncellendi.`, JSON.stringify(detail)]
  );
  invalidateTenantReadOnlyCache(parsedOrgId);
  return { orgId: parsedOrgId, orgName: lockOut.rows[0].unvan, suspended, accessMode, reason: cleanReason, updatedAt };
}

async function getTenantReadOnlyState(dbOrClient, orgId, envOverride) {
  const parsedOrgId = Number(orgId);
  if (!Number.isInteger(parsedOrgId) || parsedOrgId <= 0) throw new AppError(422, 'INVALID_ORG_ID', 'Geçerli pozitif kurum kimliği zorunludur.');
  const envSuspended = parseSuspendedEnvOrgIds(envOverride).has(parsedOrgId);
  const stateOut = await (dbOrClient || pool).query(
    `SELECT o.aktif, dk.denetim_id, dk.detay_json, dk.olusturma_tarihi FROM organizations o
     LEFT JOIN LATERAL (SELECT denetim_id, detay_json, olusturma_tarihi FROM denetim_kayitlari
       WHERE org_id = o.org_id AND varlik_tipi = 'organizations' AND detay_json IS NOT NULL AND detay_json ? 'tenant_access_mode'
       ORDER BY denetim_id DESC LIMIT 1) dk ON TRUE WHERE o.org_id = $1`,
    [parsedOrgId]
  );
  const row = stateOut.rows[0] || null;
  const dbSuspended = row?.aktif === false || row?.detay_json?.tenant_access_mode === 'READ_ONLY_SUSPENDED';
  const suspended = envSuspended || dbSuspended;
  return {
    orgId: parsedOrgId, suspended, accessMode: suspended ? 'READ_ONLY_SUSPENDED' : 'ACTIVE',
    dbAccessMode: dbSuspended ? 'READ_ONLY_SUSPENDED' : 'ACTIVE', envSuspended,
    reason: row?.detay_json?.reason || (row?.aktif === false ? 'ORGANIZATION_INACTIVE' : envSuspended ? 'SUSPENDED_READ_ONLY_ORG_IDS' : null),
    updatedAt: row?.detay_json?.updated_at || (row?.olusturma_tarihi ? new Date(row.olusturma_tarihi).toISOString() : null),
  };
}

async function isOrgReadOnlySuspended(orgId, { dbPool = pool, env = process.env } = {}) {
  const parsedOrgId = Number(orgId);
  if (!Number.isInteger(parsedOrgId) || parsedOrgId <= 0) return false;
  if (parseSuspendedEnvOrgIds(env).has(parsedOrgId)) return true;
  const now = Date.now();
  const cached = readOnlyStateCache.get(parsedOrgId);
  if (cached && now < cached.expiresAt) return cached.suspended;
  const state = await getTenantReadOnlyState(dbPool, parsedOrgId, env);
  if (readOnlyStateCache.size >= MAX_CACHE_ORGS) {
    for (const [k, v] of readOnlyStateCache.entries()) { if (now >= v.expiresAt) readOnlyStateCache.delete(k); }
    if (readOnlyStateCache.size >= MAX_CACHE_ORGS) readOnlyStateCache.delete(readOnlyStateCache.keys().next().value);
  }
  readOnlyStateCache.set(parsedOrgId, { suspended: state.suspended, expiresAt: now + READ_ONLY_CACHE_TTL_MS });
  return state.suspended;
}

module.exports = {
  READ_ONLY_CACHE_TTL_MS, MAX_CACHE_ORGS, SYSTEM_ADMIN_PERMISSIONS, validateTenantProvisionInput, assertNoTenantOrAdminConflict,
  createTenantWithAdminTx, createTenantWithAdmin: (inp, db = pool) => withTransaction((c) => createTenantWithAdminTx(c, inp), db),
  setTenantReadOnlyStateTx, setTenantReadOnlyState: (inp, db = pool) => withTransaction((c) => setTenantReadOnlyStateTx(c, inp), db),
  getTenantReadOnlyState, isOrgReadOnlySuspended, parseSuspendedEnvOrgIds, invalidateTenantReadOnlyCache,
};
