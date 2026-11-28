const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const Joi = require('joi');
const pool = require('../db');
const AppError = require('../utils/AppError');
const { getJwtSecret } = require('../utils/jwtSecret');
const { sendNotificationEmail, escapeHtml } = require('./emailService');
const { sendSMS } = require('./smsService');
const { DEFAULT_NOTIFICATION_MATRIX, normalizeNotificationMatrix, hasFinanceAccess } = require('./notificationService');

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

const categoryToggleSchema = Joi.object({
  email: Joi.boolean().required(), sms: Joi.boolean().required(),
  uygulama: Joi.boolean().optional(), eposta: Joi.boolean().optional(),
});

const notificationsSchema = Joi.object({
  telefon: Joi.string().max(20).allow('', null),
  email_bildirim_aktif: Joi.boolean().required(),
  sms_bildirim_aktif: Joi.boolean().required(),
  bildirim_tercihleri: Joi.object({
    belge_vadesi: categoryToggleSchema.required(), periyodik_bakim: categoryToggleSchema.required(),
    parca_omru: categoryToggleSchema.required(), maliyet_ozeti: categoryToggleSchema.required(),
  }).optional(),
});

const passwordSchema = Joi.object({ mevcut_sifre: Joi.string().required(), yeni_sifre: Joi.string().min(6).max(128).required() });

function validateBody(schema, input) {
  const { error, value } = schema.validate(input);
  if (error) throw new AppError(400, 'VALIDATION_ERROR', error.details[0].message);
  return value;
}

function buildNotificationSettingsEmailHtml(u) {
  return `<div style="margin:0;padding:32px 16px;background:#0b0b0a;color:#e9e4d8;font-family:Arial,sans-serif;"><div style="max-width:600px;margin:0 auto;background:#111110;border:1px solid rgba(233,228,216,0.14);padding:24px;"><div style="font-size:11px;letter-spacing:0.2em;color:#ff5b14;margin-bottom:8px;">TRUSS</div><h2 style="margin:0 0 12px 0;">Bildirim Tercihleriniz Güncellendi</h2><p>Merhaba ${escapeHtml(u.ad_soyad || '')}, TRUSS bildirim ayarlarınız güncellendi.</p><p>E-posta: ${u.email_bildirim_aktif ? 'Aktif' : 'Pasif'} · SMS: ${u.sms_bildirim_aktif ? 'Aktif' : 'Pasif'}</p></div></div>`;
}

async function getMe(actor) {
  const result = await pool.query(
    `SELECT u.user_id, u.ad_soyad, u.email, u.telefon, u.dil, u.para_birimi, u.olcu_birimi,
            u.email_bildirim_aktif, u.sms_bildirim_aktif, u.bildirim_tercihleri,
            u.org_id, u.role, u.yetkiler, u.aktif_mi, u.token_version,
            o.unvan AS org_unvan, o.vergi_no AS org_vergi_no
     FROM users u LEFT JOIN organizations o ON o.org_id = u.org_id WHERE u.user_id = $1 LIMIT 1`,
    [actor.user_id]
  );
  if (result.rowCount === 0) throw new AppError(401, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı');
  const row = result.rows[0];
  return {
    user: {
      user_id: row.user_id, ad_soyad: row.ad_soyad, email: row.email, telefon: row.telefon || null,
      dil: row.dil || 'TR', para_birimi: row.para_birimi || 'TRY', olcu_birimi: row.olcu_birimi || 'KM',
      email_bildirim_aktif: row.email_bildirim_aktif !== false, sms_bildirim_aktif: row.sms_bildirim_aktif !== false,
      bildirim_tercihleri: normalizeNotificationMatrix(row.bildirim_tercihleri),
      org_id: row.org_id || null, org_unvan: row.org_unvan || null, org_vergi_no: row.org_vergi_no || null,
      role: row.role || 'FLEET_MANAGER', yetkiler: row.yetkiler || {},
      aktif_mi: row.aktif_mi !== false, token_version: Number(row.token_version ?? 0), hasFinanceAccess: hasFinanceAccess(row),
    },
  };
}

async function updateMe(actor, input) {
  const { error, value } = updateMeSchema.validate(input || {}, { stripUnknown: true });
  if (error) throw new AppError(400, 'VALIDATION_ERROR', error.details[0].message);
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
  if (result.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanici bulunamadi.');
  const row = result.rows[0];
  return {
    message: 'Bildirim ayarlari alindi',
    user: { ...row, bildirim_tercihleri: normalizeNotificationMatrix(row.bildirim_tercihleri) },
  };
}

async function updateNotificationSettings(actor, input) {
  const value = validateBody(notificationsSchema, input);
  const hasMatrix = value.bildirim_tercihleri !== undefined;
  const matrixPayload = JSON.stringify(
    hasMatrix ? normalizeNotificationMatrix(value.bildirim_tercihleri) : DEFAULT_NOTIFICATION_MATRIX
  );

  const result = await pool.query(
    `UPDATE users
     SET telefon = $1, email_bildirim_aktif = $2, sms_bildirim_aktif = $3,
         bildirim_tercihleri = ${hasMatrix ? '$4::jsonb' : 'COALESCE(bildirim_tercihleri, $4::jsonb)'}
     WHERE user_id = $5
     RETURNING user_id, ad_soyad, email, telefon, email_bildirim_aktif, sms_bildirim_aktif, bildirim_tercihleri`,
    [value.telefon || null, value.email_bildirim_aktif, value.sms_bildirim_aktif, matrixPayload, actor.user_id]
  );

  const updatedUser = result.rows[0]
    ? { ...result.rows[0], bildirim_tercihleri: normalizeNotificationMatrix(result.rows[0].bildirim_tercihleri) }
    : null;

  const notificationTasks = [];
  if (updatedUser?.email_bildirim_aktif && updatedUser?.email) {
    notificationTasks.push(sendNotificationEmail(updatedUser.email, 'TRUSS: Bildirim Tercihleriniz Güncellendi', buildNotificationSettingsEmailHtml(updatedUser)));
  }
  if (updatedUser?.sms_bildirim_aktif && updatedUser?.telefon) {
    notificationTasks.push(sendSMS(updatedUser.telefon, 'TRUSS: Bildirim Tercihleriniz Güncellendi'));
  }
  if (notificationTasks.length) {
    const results = await Promise.allSettled(notificationTasks);
    results.filter((i) => i.status === 'rejected').forEach((i) => console.error('Bildirim testi gönderilirken hata:', i.reason?.message || i.reason));
  }

  return { message: 'Bildirim ayarlari guncellendi', user: updatedUser };
}

async function getPreferences(actor) {
  const result = await pool.query(
    'SELECT user_id, dil, para_birimi, olcu_birimi FROM users WHERE user_id = $1 LIMIT 1',
    [actor.user_id]
  );
  if (result.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanici bulunamadi.');
  return { message: 'Tercih ayarlari alindi', preferences: result.rows[0] };
}

async function updatePreferences(actor, input) {
  const value = validateBody(preferencesSchema, input);
  const result = await pool.query(
    `UPDATE users SET dil = $1, para_birimi = $2, olcu_birimi = $3
     WHERE user_id = $4
     RETURNING user_id, dil, para_birimi, olcu_birimi`,
    [value.dil, value.para_birimi, value.olcu_birimi, actor.user_id]
  );
  if (result.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanici bulunamadi.');
  return { message: 'Tercih ayarlari guncellendi', preferences: result.rows[0] };
}

async function changePassword(actor, input) {
  const value = validateBody(passwordSchema, input);
  if (value.mevcut_sifre === value.yeni_sifre) {
    throw new AppError(400, 'PASSWORD_SAME_AS_OLD', 'Yeni şifre mevcut şifrenizle aynı olamaz.');
  }
  const userRes = await pool.query('SELECT user_id, sifre FROM users WHERE user_id = $1 LIMIT 1', [actor.user_id]);
  if (userRes.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');

  const isMatch = await bcrypt.compare(value.mevcut_sifre, userRes.rows[0].sifre);
  if (!isMatch) throw new AppError(401, 'CURRENT_PASSWORD_INVALID', 'Mevcut şifreniz hatalı.');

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
  return { message: 'Şifreniz başarıyla güncellendi.', token, token_version: tv, auditCtx };
}

async function deleteAccount(actor) {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');

  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    // 1. Kiracı kilidi (ilk satır): aynı kiracıda eşzamanlı SYSTEM_ADMIN hesap silme yarışını serileştirir
    const orgLock = await client.query('SELECT org_id FROM organizations WHERE org_id = $1 FOR UPDATE', [actor.org_id]);
    if (orgLock.rowCount === 0) throw new AppError(404, 'ORG_NOT_FOUND', 'Organizasyon bulunamadı.');

    // 2. Kullanıcı kilidi ve LAST_SYSTEM_ADMIN kontrolü
    const userLock = await client.query(
      'SELECT user_id, org_id, role, aktif_mi, email, ad_soyad FROM users WHERE user_id = $1 AND org_id = $2 FOR UPDATE',
      [actor.user_id, actor.org_id]
    );
    if (userLock.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
    const curUser = userLock.rows[0];

    if (curUser.role === 'SYSTEM_ADMIN') {
      const peerAdmins = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM users
         WHERE org_id = $1 AND role = 'SYSTEM_ADMIN' AND aktif_mi = TRUE AND user_id <> $2`,
        [actor.org_id, curUser.user_id]
      );
      if ((peerAdmins.rows[0]?.cnt || 0) === 0) {
        throw new AppError(409, 'LAST_SYSTEM_ADMIN', 'Organizasyondaki son aktif SYSTEM_ADMIN hesabı kapatılamaz.');
      }
    }

    // Atıl kullanici_id referansını aktif yöneticiye devret (veya NULL yap) ve açık zimmeti güvenli kapat
    const adayRes = await client.query(
      `SELECT user_id FROM users
       WHERE org_id = $1 AND user_id <> $2 AND aktif_mi = TRUE AND role IN ('SYSTEM_ADMIN', 'FLEET_MANAGER')
       ORDER BY CASE WHEN role = 'SYSTEM_ADMIN' THEN 0 ELSE 1 END, user_id ASC LIMIT 1`,
      [actor.org_id, curUser.user_id]
    );
    await client.query('UPDATE araclar SET kullanici_id = $1 WHERE kullanici_id = $2', [adayRes.rows[0]?.user_id || null, curUser.user_id]);
    await client.query('UPDATE arac_sofor_atamalari SET aktif = FALSE, teslim_tarihi = GREATEST(atanma_tarihi, clock_timestamp()) WHERE sofor_user_id = $1 AND aktif = TRUE', [curUser.user_id]);

    // 3. 9+1 ilişkili tabloda geçmiş kontrolü -> varsa KVKK PII Anonimleştirme, yoksa fiziksel DELETE
    const histRes = await client.query(
      `SELECT (
         EXISTS (SELECT 1 FROM arac_sofor_atamalari WHERE sofor_user_id = $1) OR
         EXISTS (SELECT 1 FROM zimmet_muayeneleri WHERE sofor_user_id = $1 OR yapan_user_id = $1) OR
         EXISTS (SELECT 1 FROM yakitlar WHERE olusturan_user_id = $1) OR
         EXISTS (SELECT 1 FROM bakimlar WHERE olusturan_user_id = $1) OR
         EXISTS (SELECT 1 FROM is_emirleri WHERE acan_user_id = $1 OR onaylayan_user_id = $1) OR
         EXISTS (SELECT 1 FROM belge_kasasi WHERE yukleyen_user_id = $1) OR
         EXISTS (SELECT 1 FROM sayac_okumalari WHERE okuyan_user_id = $1) OR
         EXISTS (SELECT 1 FROM geri_bildirimler WHERE user_id = $1) OR
         EXISTS (SELECT 1 FROM denetim_kayitlari WHERE user_id = $1) OR
         EXISTS (SELECT 1 FROM yakit_anomalileri WHERE inceleyen_user_id = $1)
       ) AS has_history`,
      [curUser.user_id]
    );

    if (histRes.rows[0]?.has_history) {
      const randomHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
      const anonRes = await client.query(
        `UPDATE users SET ad_soyad = 'Anonim Kullanıcı #' || user_id, email = 'deleted.' || user_id || '@anon.truss.local',
             telefon = NULL, sifre = $2, aktif_mi = FALSE, email_bildirim_aktif = FALSE, sms_bildirim_aktif = FALSE,
             yetkiler = '{}'::jsonb, token_version = token_version + 1
         WHERE user_id = $1 RETURNING user_id, email, ad_soyad, aktif_mi, token_version`,
        [curUser.user_id, randomHash]
      );
      await client.query('COMMIT');
      const auditCtx = {
        eylem: 'HESAP_KAPATILDI', varlik_tipi: 'user', varlik_id: curUser.user_id, org_id: actor.org_id, silindi: false,
        ozet: `${curUser.email} hesabı KVKK kapsamında anonimleştirilerek kapatıldı.`, detay: { islem: 'anonimlestirildi', eski_user_id: curUser.user_id },
      };
      return { message: 'Hesabınız KVKK kapsamında anonimleştirilerek kapatıldı.', islem: 'anonimlestirildi', user: anonRes.rows[0], auditCtx };
    }

    await client.query('DELETE FROM bildirim_olaylari WHERE user_id = $1', [curUser.user_id]);
    await client.query('DELETE FROM users WHERE user_id = $1', [curUser.user_id]);
    await client.query('COMMIT');
    const auditCtx = {
      eylem: 'HESAP_KAPATILDI', varlik_tipi: 'user', varlik_id: curUser.user_id, org_id: actor.org_id,
      silindi: true, actor_email: curUser.email, actor_role: curUser.role,
      ozet: `${curUser.email} hesabı kalıcı olarak silindi.`, detay: { islem: 'silindi', eski_user_id: curUser.user_id },
    };
    return { message: 'Hesabınız silindi.', islem: 'silindi', auditCtx };
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => null);
    throw err;
  } finally {
    if (client) client.release();
  }
}

module.exports = { getMe, updateMe, getNotificationSettings, updateNotificationSettings, getPreferences, updatePreferences, changePassword, deleteAccount };
