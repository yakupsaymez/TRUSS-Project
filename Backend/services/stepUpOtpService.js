const crypto = require('node:crypto');
const AppError = require('../utils/AppError');
const { getJwtSecret } = require('../utils/jwtSecret');
const emailService = require('./emailService');

const STEP_UP_MODES = new Set(['disabled', 'optional', 'enforced']);
const MAX_STEP_UP_CHALLENGES = 10_000;
const CHALLENGE_TTL_MS = 300_000;
const RATE_WINDOW_MS = 600_000;
const MAX_CHALLENGES_PER_WINDOW = 5;
const MAX_VERIFY_ATTEMPTS = 5;
const DEFAULT_STEP_UP_TTL_SECONDS = 900;
const TOKEN_PREFIX = 'st1';

const challengeStore = new Map();
const rateLimitStore = new Map();

function resolveStepUpMode(env = process.env) {
  const raw = String(env?.STEP_UP_OTP_MODE || 'disabled').trim().toLowerCase();
  return STEP_UP_MODES.has(raw) ? raw : 'disabled';
}

function resolveStepUpTtlSeconds(env = process.env) {
  const parsed = Number.parseInt(String(env?.STEP_UP_TTL_SECONDS ?? DEFAULT_STEP_UP_TTL_SECONDS), 10);
  return Number.isInteger(parsed) && parsed >= 30 && parsed <= 86_400 ? parsed : DEFAULT_STEP_UP_TTL_SECONDS;
}

function deriveStepUpKey(env = process.env) {
  const rawSecret = typeof env?.JWT_SECRET === 'string' && env.JWT_SECRET.trim() ? env.JWT_SECRET.trim() : getJwtSecret();
  return crypto.createHmac('sha256', rawSecret).update('truss-stepup-v1').digest();
}

function normalizeActor(actor) {
  const userId = Number(actor?.id ?? actor?.user_id);
  const orgId = Number(actor?.org_id ?? actor?.orgId);
  const role = String(actor?.rol || actor?.role || '').trim();
  const tokenVersion = Number(actor?.token_version ?? actor?.tv ?? 0);
  const email = typeof actor?.email === 'string' ? actor.email.trim().toLowerCase() : '';
  if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(orgId) || orgId <= 0 || !role || !Number.isInteger(tokenVersion) || tokenVersion < 0) {
    throw new AppError(401, 'TOKEN_MISSING', 'Geçerli oturum kimliği bulunamadı.');
  }
  return { userId, orgId, role, tokenVersion, email };
}

function maskEmailAddress(email) {
  const [localPart = '', domain = ''] = String(email || '').split('@');
  if (!localPart || !domain) return '***';
  const head = localPart.slice(0, Math.min(2, localPart.length));
  return `${head}${'*'.repeat(Math.max(2, localPart.length - head.length))}@${domain}`;
}

const computeOtpHash = (hmacKey, challengeId, userId, orgId, code) =>
  crypto.createHmac('sha256', hmacKey).update(`${challengeId}:${userId}:${orgId}:${code}`).digest();

function pruneChallengeStore(now) {
  for (const [id, entry] of challengeStore.entries()) {
    if (entry.expiresAt <= now) challengeStore.delete(id);
  }
  while (challengeStore.size >= MAX_STEP_UP_CHALLENGES) {
    const oldestKey = challengeStore.keys().next().value;
    if (oldestKey === undefined) break;
    challengeStore.delete(oldestKey);
  }
}

function enforceChallengeRateLimit(orgId, userId, now) {
  const bucketKey = `${orgId}:${userId}`;
  const cutoff = now - RATE_WINDOW_MS;
  const recent = (rateLimitStore.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (recent.length >= MAX_CHALLENGES_PER_WINDOW) {
    rateLimitStore.set(bucketKey, recent);
    throw new AppError(429, 'STEP_UP_RATE_LIMITED', '10 dakika içinde en fazla 5 doğrulama kodu talep edilebilir.');
  }
  if (rateLimitStore.size >= MAX_STEP_UP_CHALLENGES && !rateLimitStore.has(bucketKey)) {
    for (const [k, list] of rateLimitStore.entries()) if (list.every((ts) => ts <= cutoff)) rateLimitStore.delete(k);
    if (rateLimitStore.size >= MAX_STEP_UP_CHALLENGES) rateLimitStore.delete(rateLimitStore.keys().next().value);
  }
  recent.push(now);
  rateLimitStore.set(bucketKey, recent);
}

async function issueStepUpChallenge(actor, options = {}) {
  const activeEnv = options.env || process.env;
  const now = typeof options.nowFn === 'function' ? options.nowFn() : Date.now();
  const norm = normalizeActor(actor);
  if (!emailService.validateRecipientAddress(norm.email, activeEnv, { enforceDemoBlock: false }).ok) {
    throw new AppError(403, 'STEP_UP_RECIPIENT_BLOCKED', 'Bu hesaba güvenlik doğrulama kodu gönderilemez.');
  }

  enforceChallengeRateLimit(norm.orgId, norm.userId, now);
  pruneChallengeStore(now);

  const code = String(crypto.randomInt(100000, 1000000));
  const challengeId = crypto.randomUUID();
  const hmacKey = deriveStepUpKey(activeEnv);
  challengeStore.set(challengeId, {
    otpHash: computeOtpHash(hmacKey, challengeId, norm.userId, norm.orgId, code),
    userId: norm.userId, orgId: norm.orgId, role: norm.role, tokenVersion: norm.tokenVersion,
    expiresAt: now + CHALLENGE_TTL_MS, attempts: 0,
  });

  const explicitEnv = options.env || (activeEnv.EMAIL_PROVIDER ? { ...activeEnv, EMAIL_PROVIDER: activeEnv.EMAIL_PROVIDER } : null);
  const SCOPE_TR_LABELS = { 'admin.user.role': 'Kullanıcı Rolü Güncelleme', 'admin.user.status': 'Hesap Durumu Değişikliği', 'admin.user.password': 'Kullanıcı Parolası Sıfırlama', 'admin.user.permissions': 'Yetki Matrisi Güncelleme', 'admin.organization.update': 'Kurum Profili Güncelleme', 'account.kvkk.delete': 'KVKK Hesap Kapatma', TELEMATICS_CONFIG: 'Telematik Yapılandırma Erişimi', critical_action: 'Kritik Yönetici İşlemi' };
  const rawScope = options.scope ? String(options.scope).trim().slice(0, 64) : '';
  const scopeLabel = SCOPE_TR_LABELS[rawScope] || rawScope || 'Kritik Yönetici İşlemi';
  const mailOut = await emailService.sendTransactionalEmail({
    to: norm.email,
    subject: 'TRUSS Güvenlik — 2FA Doğrulama Kodu',
    html: `<p>TRUSS (${emailService.escapeHtml(scopeLabel)}) için tek kullanımlık 2FA doğrulama kodunuz:</p><p style="font-size:26px;font-weight:700;letter-spacing:0.24em;color:#ff5b14;margin:16px 0;">${code}</p><p>Bu kod 5 dakika geçerlidir ve tek kullanımlıktır.</p>`,
    text: `TRUSS 2FA doğrulama kodunuz: ${code} (5 dakika geçerlidir).`,
    category: 'step_up_otp',
  }, explicitEnv);

  const configuredProv = String(activeEnv?.EMAIL_PROVIDER || '').trim().toLowerCase();
  if (resolveStepUpMode(activeEnv) === 'enforced' && configuredProv && configuredProv !== 'noop' && String(activeEnv?.NOTIFY_DRY_RUN || '') !== 'true' && !mailOut?.sent) {
    challengeStore.delete(challengeId);
    throw new AppError(422, 'STEP_UP_EMAIL_UNROUTABLE', '2FA doğrulama kodu alıcı e-posta adresine yönlendirilemedi.');
  }

  return {
    challengeId,
    expiresInSeconds: Math.floor(CHALLENGE_TTL_MS / 1000),
    maskedEmail: maskEmailAddress(norm.email),
    delivery: mailOut?.sent ? mailOut.provider : 'noop',
  };
}

function signStepUpPayload(payload, hmacKey) {
  const payloadB64Url = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64Url = crypto.createHmac('sha256', hmacKey).update(`${TOKEN_PREFIX}.${payloadB64Url}`).digest('base64url');
  return `${TOKEN_PREFIX}.${payloadB64Url}.${sigB64Url}`;
}

function verifyStepUpChallenge(actor, input = {}, options = {}) {
  const activeEnv = options.env || process.env;
  const now = typeof options.nowFn === 'function' ? options.nowFn() : Date.now();
  const norm = normalizeActor(actor);
  const challengeId = typeof input?.challengeId === 'string' ? input.challengeId.trim() : '';
  const cleanCode = String(input?.code ?? '').trim();

  if (!challengeId) throw new AppError(400, 'STEP_UP_CHALLENGE_MISSING', 'Doğrulama oturumu kimliği zorunludur.');
  const entry = challengeStore.get(challengeId);
  if (!entry || entry.expiresAt <= now) {
    if (entry) challengeStore.delete(challengeId);
    throw new AppError(401, 'STEP_UP_INVALID_CODE', 'Doğrulama kodu geçersiz veya süresi dolmuş.');
  }
  if (entry.userId !== norm.userId || entry.orgId !== norm.orgId || entry.tokenVersion !== norm.tokenVersion) {
    throw new AppError(403, 'STEP_UP_ACTOR_MISMATCH', 'Doğrulama kaydı mevcut oturumla eşleşmiyor.');
  }
  if (entry.attempts >= MAX_VERIFY_ATTEMPTS) {
    challengeStore.delete(challengeId);
    throw new AppError(403, 'STEP_UP_MAX_ATTEMPTS', 'Maksimum doğrulama denemesi aşıldı. Yeni kod talep edin.');
  }

  const hmacKey = deriveStepUpKey(activeEnv);
  const candidateHash = computeOtpHash(hmacKey, challengeId, entry.userId, entry.orgId, cleanCode);
  const matched = /^\d{6}$/.test(cleanCode) && candidateHash.length === entry.otpHash.length && crypto.timingSafeEqual(candidateHash, entry.otpHash);

  if (!matched) {
    entry.attempts += 1;
    if (entry.attempts >= MAX_VERIFY_ATTEMPTS) {
      challengeStore.delete(challengeId);
      throw new AppError(403, 'STEP_UP_MAX_ATTEMPTS', 'Maksimum doğrulama denemesi aşıldı. Yeni kod talep edin.');
    }
    throw new AppError(401, 'STEP_UP_INVALID_CODE', 'Doğrulama kodu hatalı.');
  }

  challengeStore.delete(challengeId);
  const ttlSeconds = resolveStepUpTtlSeconds(activeEnv);
  const exp = Math.floor(now / 1000) + ttlSeconds;
  const jti = crypto.randomUUID();
  const payload = { sub: norm.userId, org: norm.orgId, role: norm.role, tv: norm.tokenVersion, jti, exp };
  return { stepUpToken: signStepUpPayload(payload, hmacKey), expiresAt: new Date(exp * 1000).toISOString(), expiresInSeconds: ttlSeconds, jti };
}

function verifyStepUpToken(actor, rawToken, options = {}) {
  try {
    const activeEnv = options.env || process.env;
    const now = typeof options.nowFn === 'function' ? options.nowFn() : Date.now();
    const norm = normalizeActor(actor);
    if (typeof rawToken !== 'string' || !rawToken.trim()) return { ok: false, reason: 'missing_token' };
    const parts = rawToken.trim().split('.');
    if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX || !parts[1] || !parts[2]) return { ok: false, reason: 'malformed_token' };

    const hmacKey = deriveStepUpKey(activeEnv);
    const expectedSig = crypto.createHmac('sha256', hmacKey).update(`${TOKEN_PREFIX}.${parts[1]}`).digest();
    const actualSig = Buffer.from(parts[2], 'base64url');
    if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) return { ok: false, reason: 'invalid_signature' };

    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object' || !Number.isInteger(payload.exp) || payload.exp <= Math.floor(now / 1000)) return { ok: false, reason: 'expired' };
    if (Number(payload.sub) !== norm.userId || Number(payload.org) !== norm.orgId || Number(payload.tv) !== norm.tokenVersion || !payload.jti) return { ok: false, reason: 'claim_mismatch' };
    return { ok: true, payload };
  } catch {
    return { ok: false, reason: 'verify_error' };
  }
}

function resetStepUpStore() { challengeStore.clear(); rateLimitStore.clear(); }

module.exports = {
  MAX_STEP_UP_CHALLENGES, CHALLENGE_TTL_MS, RATE_WINDOW_MS, MAX_CHALLENGES_PER_WINDOW, MAX_VERIFY_ATTEMPTS, DEFAULT_STEP_UP_TTL_SECONDS,
  resolveStepUpMode, resolveStepUpTtlSeconds, deriveStepUpKey, issueStepUpChallenge, verifyStepUpChallenge, verifyStepUpToken, resetStepUpStore,
};
