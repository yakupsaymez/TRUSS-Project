const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const Joi = require('joi');
const pool = require('../db');
const AppError = require('../utils/AppError'), { formatJoiError } = require('../utils/joiTrFormatter');
const { getJwtSecret } = require('../utils/jwtSecret');
const { sendNotificationEmail, escapeHtml } = require('./emailService');
const { isSmsGatewayReady, sendSMS } = require('./smsService');
const { CANONICAL_NOTIFICATION_KEYS, normalizeNotificationMatrix, hasFinanceAccess } = require('./notificationService');
const { isOrgReadOnlySuspended } = require('./tenantProvisioningService');
const { deleteAccount } = require('./accountLifecycleService');

const ALLOWED_NOTIF_KEYS = new Set(CANONICAL_NOTIFICATION_KEYS);
const ALLOWED_CHANNEL_KEYS = new Set(['email', 'sms', 'uygulama', 'eposta']);

const preferencesSchema = Joi.object({
  dil: Joi.string().valid('TR', 'EN', 'RU').required(),
  para_birimi: Joi.string().valid('TRY', 'USD', 'EUR').required(),
  olcu_birimi: Joi.string().valid('KM', 'MI').required(),
});

const updateMeSchema = Joi.object({
  ad_soyad: Joi.string().trim().min(3).max(150).optional(),
  telefon: Joi.string().trim().max(20).allow('', null).optional(),
  dil: Joi.string().valid('TR', 'EN', 'RU').optional(),
  para_birimi: Joi.string().valid('TRY', 'USD', 'EUR').optional(),
  olcu_birimi: Joi.string().valid('KM', 'MI').optional(),
  email_bildirim_aktif: Joi.boolean().optional(),
  sms_bildirim_aktif: Joi.boolean().optional(),
}).min(1);

const passwordSchema = Joi.object({
  mevcut_sifre: Joi.string().required(),
  yeni_sifre: Joi.string().min(6).max(128).required(),
});

function validateBody(schema, input) {
  const { error, value } = schema.validate(input);
  if (error) throw new AppError(400, 'VALIDATION_ERROR', formatJoiError(error));
  return value;
}

function validateNotificationSettingsPayload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(422, 'INVALID_NOTIFICATION_PAYLOAD', 'Bildirim tercih verisi geçersiz.');
  }
  const out = {};
  if (input.telefon !== undefined) {
    if (input.telefon !== null && typeof input.telefon !== 'string') {
      throw new AppError(422, 'INVALID_PHONE', 'Telefon formatı geçersiz.');
    }
    const t = input.telefon ? input.telefon.trim() : '';
    if (t.length > 20) throw new AppError(422, 'INVALID_PHONE', 'Telefon en fazla 20 karakter olabilir.');
    out.telefon = t || null;
  }
  if (input.email_bildirim_aktif !== undefined) {
    if (typeof input.email_bildirim_aktif !== 'boolean') {
      throw new AppError(422, 'INVALID_CHANNEL_FLAG', 'E-posta bildirim tercihi mantıksal (evet/hayır) değer olmalıdır.');
    }
    out.email_bildirim_aktif = input.email_bildirim_aktif;
  }
  if (input.sms_bildirim_aktif !== undefined) {
    if (typeof input.sms_bildirim_aktif !== 'boolean') {
      throw new AppError(422, 'INVALID_CHANNEL_FLAG', 'SMS bildirim tercihi mantıksal (evet/hayır) değer olmalıdır.');
    }
    out.sms_bildirim_aktif = input.sms_bildirim_aktif;
  }
  if (input.bildirim_tercihleri !== undefined) {
    const raw = input.bildirim_tercihleri;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new AppError(422, 'INVALID_NOTIFICATION_MATRIX', 'Bildirim tercih matrisi geçerli bir nesne biçiminde olmalıdır.');
    }
    for (const [k, v] of Object.entries(raw)) {
      if (!ALLOWED_NOTIF_KEYS.has(k)) {
        throw new AppError(422, 'INVALID_NOTIFICATION_CATEGORY', `Tanımsız bildirim kategorisi: ${k}`);
      }
      if (typeof v === 'boolean') continue;
      if (!v || typeof v !== 'object' || Array.isArray(v)) {
        throw new AppError(422, 'INVALID_NOTIFICATION_CHANNEL', `${k} kategori tercihi geçersiz.`);
      }
      const chKeys = Object.keys(v);
      if (chKeys.length === 0 || chKeys.some((ck) => !ALLOWED_CHANNEL_KEYS.has(ck) || typeof v[ck] !== 'boolean')) {
        throw new AppError(422, 'INVALID_NOTIFICATION_CHANNEL', `${k} kanal tercihleri mantıksal (evet/hayır) değer olmalıdır.`);
      }
    }
    out.bildirim_tercihleri = raw;
  }
  if (Object.keys(out).length === 0) {
    throw new AppError(422, 'INVALID_NOTIFICATION_PAYLOAD', 'Güncellenecek bildirim tercihi bulunamadı.');
  }
  return out;
}

function buildNotificationSettingsEmailHtml(u) {
  return `<div style="margin:0;padding:32px 16px;background:#0b0b0a;color:#e9e4d8;font-family:Arial,sans-serif;"><div style="max-width:600px;margin:0 auto;background:#111110;border:1px solid rgba(233,228,216,0.14);padding:24px;"><div style="font-size:11px;letter-spacing:0.2em;color:#ff5b14;margin-bottom:8px;">TRUSS</div><h2 style="margin:0 0 12px 0;">Bildirim Tercihleriniz Güncellendi</h2><p>Merhaba ${escapeHtml(u.ad_soyad || '')}, TRUSS 7 kategorili bildirim ayarlarınız güncellendi.</p><p>E-posta: ${u.email_bildirim_aktif ? 'Aktif' : 'Pasif'} · SMS: ${u.sms_bildirim_aktif ? 'Aktif' : 'Pasif'}</p></div></div>`;
}

async function getMe(actor) {
  const result = await pool.query(
    `SELECT u.user_id, u.ad_soyad, u.email, u.telefon, u.dil, u.para_birimi, u.olcu_birimi,
            u.email_bildirim_aktif, u.sms_bildirim_aktif, u.bildirim_tercihleri,
            u.org_id, u.role, u.yetkiler, u.aktif_mi, u.token_version,
            o.unvan AS org_unvan, o.vergi_no AS org_vergi_no, o.aktif AS org_aktif_db,
            meta.detay_json->>'fatura_eposta' AS org_fatura_eposta,
            meta.detay_json->>'adres' AS org_adres
     FROM users u
     LEFT JOIN organizations o ON o.org_id = u.org_id
     LEFT JOIN LATERAL (
       SELECT dk.detay_json FROM denetim_kayitlari dk
       WHERE dk.org_id = u.org_id AND dk.eylem IN ('ORGANIZASYON_GUNCELLENDI', 'TENANT_PROVISIONED') AND dk.detay_json IS NOT NULL
         AND (dk.detay_json ? 'fatura_eposta' OR dk.detay_json ? 'adres')
       ORDER BY dk.olusturma_tarihi DESC, dk.denetim_id DESC LIMIT 1
     ) meta ON TRUE
     WHERE u.user_id = $1 LIMIT 1`,
    [actor.user_id]
  );
  if (result.rowCount === 0) throw new AppError(401, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı');
  const row = result.rows[0];
  const orgSuspended = row.org_id ? await isOrgReadOnlySuspended(row.org_id) : false;
  return {
    user: {
      user_id: row.user_id, ad_soyad: row.ad_soyad, email: row.email, telefon: row.telefon || null,
      dil: row.dil || 'TR', para_birimi: row.para_birimi || 'TRY', olcu_birimi: row.olcu_birimi || 'KM',
      email_bildirim_aktif: row.email_bildirim_aktif !== false, sms_bildirim_aktif: row.sms_bildirim_aktif !== false,
      sms_gateway_ready: isSmsGatewayReady(),
      bildirim_tercihleri: normalizeNotificationMatrix(row.bildirim_tercihleri),
      org_id: row.org_id || null, org_unvan: row.org_unvan || null, org_vergi_no: row.org_vergi_no || null,
      org_fatura_eposta: row.org_fatura_eposta || null, org_adres: row.org_adres || null,
      org_aktif: Boolean(row.org_aktif_db !== false && !orgSuspended),
      role: row.role || 'FLEET_MANAGER', yetkiler: row.yetkiler || {},
      aktif_mi: row.aktif_mi !== false, token_version: Number(row.token_version ?? 0), hasFinanceAccess: hasFinanceAccess(row),
    },
  };
}

async function updateMe(actor, input) {
  const { error, value } = updateMeSchema.validate(input || {}, { stripUnknown: true });
  if (error) throw new AppError(400, 'VALIDATION_ERROR', formatJoiError(error));
  const curRes = await pool.query(
    'SELECT ad_soyad, telefon, dil, para_birimi, olcu_birimi, email_bildirim_aktif, sms_bildirim_aktif FROM users WHERE user_id = $1 LIMIT 1',
    [actor.user_id]
  );
  if (curRes.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
  const cur = curRes.rows[0];
  await pool.query(
    `UPDATE users SET ad_soyad = $1, telefon = $2, dil = $3, para_birimi = $4, olcu_birimi = $5,
         email_bildirim_aktif = $6, sms_bildirim_aktif = $7 WHERE user_id = $8`,
    [
      value.ad_soyad !== undefined ? value.ad_soyad.trim() : cur.ad_soyad,
      value.telefon !== undefined ? (value.telefon ? value.telefon.trim() : null) : cur.telefon,
      value.dil ?? cur.dil ?? 'TR', value.para_birimi ?? cur.para_birimi ?? 'TRY', value.olcu_birimi ?? cur.olcu_birimi ?? 'KM',
      value.email_bildirim_aktif !== undefined ? value.email_bildirim_aktif : cur.email_bildirim_aktif,
      value.sms_bildirim_aktif !== undefined ? value.sms_bildirim_aktif : cur.sms_bildirim_aktif,
      actor.user_id,
    ]
  );
  return { message: 'Profil bilgileri güncellendi.', ...(await getMe(actor)) };
}

async function getNotificationSettings(actor) {
  const result = await pool.query(
    `SELECT user_id, ad_soyad, email, telefon, email_bildirim_aktif, sms_bildirim_aktif, bildirim_tercihleri
     FROM users WHERE user_id = $1 LIMIT 1`,
    [actor.user_id]
  );
  if (result.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
  const row = result.rows[0];
  const matrix = normalizeNotificationMatrix(row.bildirim_tercihleri);
  const smsGatewayReady = isSmsGatewayReady();
  return {
    message: 'Bildirim ayarları alındı.',
    kategoriler: CANONICAL_NOTIFICATION_KEYS,
    sms_gateway_ready: smsGatewayReady,
    bildirim_tercihleri: matrix,
    user: { ...row, sms_gateway_ready: smsGatewayReady, bildirim_tercihleri: matrix },
  };
}

async function updateNotificationSettings(actor, input) {
  const value = validateNotificationSettingsPayload(input);
  const curRes = await pool.query(
    'SELECT user_id, org_id, ad_soyad, email, telefon, email_bildirim_aktif, sms_bildirim_aktif, bildirim_tercihleri FROM users WHERE user_id = $1 LIMIT 1',
    [actor.user_id]
  );
  if (curRes.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
  const cur = curRes.rows[0];
  const baseMatrix = normalizeNotificationMatrix(cur.bildirim_tercihleri);
  const mergedRaw = value.bildirim_tercihleri ? { ...baseMatrix, ...value.bildirim_tercihleri } : baseMatrix;
  const nextMatrix = normalizeNotificationMatrix(mergedRaw);

  const nextTelefon = value.telefon !== undefined ? value.telefon : cur.telefon;
  const nextEmailOn = value.email_bildirim_aktif !== undefined ? value.email_bildirim_aktif : cur.email_bildirim_aktif;
  const nextSmsOn = value.sms_bildirim_aktif !== undefined ? value.sms_bildirim_aktif : cur.sms_bildirim_aktif;

  const result = await pool.query(
    `UPDATE users
     SET telefon = $1, email_bildirim_aktif = $2, sms_bildirim_aktif = $3, bildirim_tercihleri = $4::jsonb
     WHERE user_id = $5
     RETURNING user_id, org_id, ad_soyad, email, telefon, email_bildirim_aktif, sms_bildirim_aktif, bildirim_tercihleri`,
    [nextTelefon || null, nextEmailOn, nextSmsOn, JSON.stringify(nextMatrix), actor.user_id]
  );

  const row = result.rows[0];
  const normalized = normalizeNotificationMatrix(row.bildirim_tercihleri);
  const updatedUser = { ...row, bildirim_tercihleri: normalized };

  const notificationTasks = [];
  if (updatedUser.email_bildirim_aktif && updatedUser.email) {
    notificationTasks.push(sendNotificationEmail(updatedUser.email, 'TRUSS: Bildirim Tercihleriniz Güncellendi', buildNotificationSettingsEmailHtml(updatedUser)));
  }
  if (updatedUser.sms_bildirim_aktif && updatedUser.telefon) {
    notificationTasks.push(sendSMS(updatedUser.telefon, 'TRUSS: Bildirim Tercihleriniz Güncellendi'));
  }
  if (notificationTasks.length) await Promise.allSettled(notificationTasks);

  const auditCtx = row.org_id ? {
    eylem: 'BILDIRIM_TERCIHLERI_GUNCELLENDI',
    varlik_tipi: 'user',
    varlik_id: row.user_id,
    org_id: row.org_id,
    ozet: `${row.email} kullanıcısı 7 kategorili bildirim tercih matrisini güncelledi.`,
    detay: { email_bildirim_aktif: nextEmailOn, sms_bildirim_aktif: nextSmsOn, bildirim_tercihleri: normalized },
  } : null;

  return { message: 'Bildirim tercihleri güncellendi.', kategoriler: CANONICAL_NOTIFICATION_KEYS, bildirim_tercihleri: normalized, user: updatedUser, auditCtx };
}

async function getPreferences(actor) {
  const result = await pool.query('SELECT user_id, dil, para_birimi, olcu_birimi FROM users WHERE user_id = $1 LIMIT 1', [actor.user_id]);
  if (result.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
  return { message: 'Tercih ayarları alındı.', preferences: result.rows[0] };
}

async function updatePreferences(actor, input) {
  const value = validateBody(preferencesSchema, input);
  const result = await pool.query(
    `UPDATE users SET dil = $1, para_birimi = $2, olcu_birimi = $3 WHERE user_id = $4 RETURNING user_id, dil, para_birimi, olcu_birimi`,
    [value.dil, value.para_birimi, value.olcu_birimi, actor.user_id]
  );
  if (result.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
  return { message: 'Tercih ayarları güncellendi.', preferences: result.rows[0] };
}

async function changePassword(actor, input) {
  const value = validateBody(passwordSchema, input);
  if (value.mevcut_sifre === value.yeni_sifre) throw new AppError(400, 'PASSWORD_SAME_AS_OLD', 'Yeni parola mevcut parolanızla aynı olamaz.');
  const userRes = await pool.query('SELECT user_id, sifre FROM users WHERE user_id = $1 LIMIT 1', [actor.user_id]);
  if (userRes.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
  const isMatch = await bcrypt.compare(value.mevcut_sifre, userRes.rows[0].sifre);
  if (!isMatch) throw new AppError(401, 'CURRENT_PASSWORD_INVALID', 'Mevcut parolanız hatalı.');

  const hashed = await bcrypt.hash(value.yeni_sifre, 10);
  const upd = await pool.query(
    'UPDATE users SET sifre = $1, token_version = token_version + 1 WHERE user_id = $2 RETURNING user_id, email, org_id, role, token_version',
    [hashed, actor.user_id]
  );
  const row = upd.rows[0];
  const tv = Number(row.token_version ?? 0);
  const token = jwt.sign(
    { user_id: row.user_id, email: row.email, org_id: row.org_id || null, role: row.role || 'FLEET_MANAGER', tv },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || '1h' }
  );
  const auditCtx = {
    eylem: 'KULLANICI_SIFRE_DEGISTIRDI', varlik_tipi: 'user', varlik_id: row.user_id, org_id: row.org_id,
    ozet: `${row.email} kullanıcısı parolasını değiştirdi.`, detay: { user_id: row.user_id, email: row.email, token_version: tv },
  };
  return { message: 'Parolanız başarıyla güncellendi.', token, token_version: tv, auditCtx };
}

module.exports = { getMe, updateMe, getNotificationSettings, updateNotificationSettings, getPreferences, updatePreferences, changePassword, deleteAccount };
