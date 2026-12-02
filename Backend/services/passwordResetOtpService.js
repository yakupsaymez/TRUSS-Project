const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const AppError = require('../utils/AppError');
const { getJwtSecret } = require('../utils/jwtSecret');
const emailService = require('./emailService');

const MAX_RESET_ENTRIES = 2000;
const RESET_TTL_MS = 15 * 60 * 1000;
const RESET_TTL_SECONDS = 900;
const MAX_RESET_ATTEMPTS = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DISPATCH_ENVELOPE = Object.freeze({
  ok: true,
  code: 'PASSWORD_RESET_DISPATCHED',
  expiresInSec: RESET_TTL_SECONDS,
  message: 'Eğer bu e-posta adresine kayıtlı aktif bir kurumsal hesap bulunuyorsa 6 haneli parola sıfırlama kodu gönderilmiştir.',
});

const resetStore = new Map();

function deriveResetKey(env = process.env) {
  const secret = typeof env?.JWT_SECRET === 'string' && env.JWT_SECRET.trim() ? env.JWT_SECRET.trim() : getJwtSecret();
  return crypto.createHmac('sha256', secret).update('truss-password-reset-otp-v1').digest();
}

function normalizeEmailInput(rawEmail) {
  const clean = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
  if (!clean || clean.length > 254 || !EMAIL_RE.test(clean)) {
    throw new AppError(400, 'INVALID_EMAIL', 'Geçerli bir kurumsal e-posta adresi girin.');
  }
  return clean;
}

function validateNewPasswordPolicy(rawPassword) {
  if (typeof rawPassword !== 'string' || rawPassword.length < 8 || rawPassword.length > 128) {
    throw new AppError(422, 'WEAK_PASSWORD', 'Yeni parola 8 ile 128 karakter arasında olmalıdır.');
  }
  if (!/[A-Z]/.test(rawPassword) || !/[a-z]/.test(rawPassword) || !/\d/.test(rawPassword)) {
    throw new AppError(422, 'WEAK_PASSWORD', 'Yeni parola en az 1 büyük harf, 1 küçük harf ve 1 rakam içermelidir.');
  }
  return rawPassword;
}

const computeUserStateFingerprint = (hmacKey, u) =>
  crypto.createHmac('sha256', hmacKey).update(`${u.user_id}:${Number(u.token_version ?? 0)}:${u.sifre}`).digest('hex');

const computeOtpDigest = (hmacKey, email, fp, otp) =>
  crypto.createHmac('sha256', hmacKey).update(`${email}:${fp}:${otp}`).digest();

function pruneResetStore(now) {
  for (const [k, e] of resetStore.entries()) if (e.expiresAt <= now) resetStore.delete(k);
  while (resetStore.size >= MAX_RESET_ENTRIES) {
    const oldest = resetStore.keys().next().value;
    if (oldest === undefined) break;
    resetStore.delete(oldest);
  }
}

async function requestPasswordResetOtp(db, input = {}, options = {}) {
  const activeEnv = options.env || process.env;
  const now = typeof options.nowFn === 'function' ? options.nowFn() : Date.now();
  const email = normalizeEmailInput(input?.email);
  if (email.endsWith('@anon.truss.local') || email.endsWith('.invalid')) return { ...DISPATCH_ENVELOPE };

  const userOut = await db.query(
    'SELECT user_id, ad_soyad, email, sifre, org_id, role, aktif_mi, token_version FROM users WHERE email = $1 LIMIT 1',
    [email]
  );
  if (userOut.rowCount === 0) return { ...DISPATCH_ENVELOPE };
  const userRow = userOut.rows[0];
  if (userRow.aktif_mi !== true || String(userRow.email || '').toLowerCase().endsWith('@anon.truss.local')) {
    return { ...DISPATCH_ENVELOPE };
  }

  pruneResetStore(now);
  const hmacKey = deriveResetKey(activeEnv);
  const fingerprint = computeUserStateFingerprint(hmacKey, userRow);
  const otp = String(crypto.randomInt(100000, 1000000));
  resetStore.set(email, {
    userId: userRow.user_id, orgId: userRow.org_id, fingerprint,
    otpMac: computeOtpDigest(hmacKey, email, fingerprint, otp),
    expiresAt: now + RESET_TTL_MS, attempts: 0,
  });

  const mailEnv = options.env || (String(activeEnv.EMAIL_TEST_OVERRIDE || '') === '1' && activeEnv.EMAIL_PROVIDER
    ? { ...activeEnv, EMAIL_PROVIDER: activeEnv.EMAIL_PROVIDER } : null);
  await emailService.sendTransactionalEmail({
    to: userRow.email,
    subject: 'TRUSS Güvenlik — Parola Sıfırlama Doğrulama Kodu',
    html: `<p>Sayın ${emailService.escapeHtml(userRow.ad_soyad || 'Kullanıcı')},</p><p>TRUSS hesabınız için 6 haneli parola sıfırlama doğrulama kodunuz:</p><p style="font-size:26px;font-weight:700;letter-spacing:0.24em;color:#ff5b14;margin:16px 0;">${otp}</p><p>Bu kod 15 dakika geçerlidir ve tek kullanımlıktır.</p>`,
    text: `TRUSS parola sıfırlama doğrulama kodunuz: ${otp} (15 dakika geçerlidir, tek kullanımlıktır).`,
    category: 'password_reset_otp',
  }, mailEnv).catch(() => null);

  return { ...DISPATCH_ENVELOPE };
}

async function confirmPasswordResetOtp(db, input = {}, options = {}) {
  const activeEnv = options.env || process.env;
  const now = typeof options.nowFn === 'function' ? options.nowFn() : Date.now();
  const email = normalizeEmailInput(input?.email);
  const otp = typeof input?.otp === 'string' || typeof input?.otp === 'number' ? String(input.otp).trim() : '';
  if (!/^\d{6}$/.test(otp)) throw new AppError(400, 'INVALID_OR_EXPIRED_OTP', '6 haneli doğrulama kodu geçersiz veya süresi dolmuş.');
  const yeniSifre = validateNewPasswordPolicy(input?.yeni_sifre);

  const entry = resetStore.get(email);
  if (!entry || entry.expiresAt <= now) {
    if (entry) resetStore.delete(email);
    throw new AppError(400, 'INVALID_OR_EXPIRED_OTP', 'Doğrulama kodu geçersiz veya süresi dolmuş.');
  }
  if (entry.attempts >= MAX_RESET_ATTEMPTS) {
    resetStore.delete(email);
    throw new AppError(422, 'OTP_MAX_ATTEMPTS', 'Maksimum doğrulama denemesi aşıldı. Yeni kod talep edin.');
  }

  const hmacKey = deriveResetKey(activeEnv);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const lockOut = await client.query(
      'SELECT user_id, email, sifre, org_id, role, aktif_mi, token_version FROM users WHERE user_id = $1 AND email = $2 FOR UPDATE',
      [entry.userId, email]
    );
    if (lockOut.rowCount === 0 || lockOut.rows[0].aktif_mi !== true || String(lockOut.rows[0].email).endsWith('@anon.truss.local')) {
      resetStore.delete(email);
      throw new AppError(400, 'INVALID_OR_EXPIRED_OTP', 'Doğrulama kodu geçersiz veya süresi dolmuş.');
    }
    const lockedUser = lockOut.rows[0];
    const liveFp = computeUserStateFingerprint(hmacKey, lockedUser);
    if (liveFp !== entry.fingerprint) {
      resetStore.delete(email);
      throw new AppError(400, 'INVALID_OR_EXPIRED_OTP', 'Doğrulama kodu geçersiz veya süresi dolmuş.');
    }

    const candidateMac = computeOtpDigest(hmacKey, email, liveFp, otp);
    if (candidateMac.length !== entry.otpMac.length || !crypto.timingSafeEqual(candidateMac, entry.otpMac)) {
      entry.attempts += 1;
      if (entry.attempts >= MAX_RESET_ATTEMPTS) {
        resetStore.delete(email);
        throw new AppError(422, 'OTP_MAX_ATTEMPTS', 'Maksimum doğrulama denemesi aşıldı. Yeni kod talep edin.');
      }
      throw new AppError(400, 'INVALID_OR_EXPIRED_OTP', 'Doğrulama kodu geçersiz veya süresi dolmuş.');
    }

    if (await bcrypt.compare(yeniSifre, lockedUser.sifre)) {
      throw new AppError(422, 'PASSWORD_UNCHANGED', 'Yeni parolanız mevcut parolanızdan farklı olmalıdır.');
    }

    const newHash = await bcrypt.hash(yeniSifre, Number.isInteger(options.bcryptRounds) ? options.bcryptRounds : 10);
    const updOut = await client.query(
      'UPDATE users SET sifre = $2, token_version = token_version + 1 WHERE user_id = $1 RETURNING token_version',
      [lockedUser.user_id, newHash]
    );
    const nextTv = Number(updOut.rows[0]?.token_version ?? 0);
    await client.query(
      `INSERT INTO denetim_kayitlari (org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json, ip_adresi)
       VALUES ($1, $2, $3, $4, 'PAROLA_SIFIRLAMA_OTP', 'user', $2, $5, $6::jsonb, $7)`,
      [
        lockedUser.org_id, lockedUser.user_id, lockedUser.email.slice(0, 160), String(lockedUser.role || 'DRIVER').slice(0, 40),
        `${lockedUser.email} parolası tek kullanımlık OTP doğrulamasıyla yenilendi (token_version=${nextTv}).`,
        JSON.stringify({ yontem: 'HMAC_OTP_6', yeni_token_version: nextTv }),
        options.ipAddress ? String(options.ipAddress).slice(0, 64) : null,
      ]
    );
    await client.query('COMMIT');
    resetStore.delete(email);
    return { ok: true, code: 'PASSWORD_RESET_COMPLETED', message: 'Parolanız güncellendi ve önceki tüm açık oturumlarınız sonlandırıldı.' };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null);
    throw err;
  } finally {
    client.release();
  }
}

const resetPasswordOtpStore = () => resetStore.clear();

module.exports = {
  MAX_RESET_ENTRIES, RESET_TTL_SECONDS, MAX_RESET_ATTEMPTS, DISPATCH_ENVELOPE,
  requestPasswordResetOtp, confirmPasswordResetOtp, resetPasswordOtpStore,
};
