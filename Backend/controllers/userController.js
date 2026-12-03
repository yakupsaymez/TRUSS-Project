const pool = require('../db');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const Joi = require('joi');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { getJwtSecret } = require('../utils/jwtSecret');
const { hasFinanceAccess } = require('../services/docVaultHelpers');
const { isSmsGatewayReady } = require('../services/smsService');
const { isOrgReadOnlySuspended } = require('../services/tenantProvisioningService');
const { logAuditEvent } = require('../services/auditService');

// KAYIT METODU (Register - Multi-Tenant & RBAC)
const FOUNDER_PERMISSIONS = '{"yakit":true,"bakim":true,"finans":true,"zimmet":true,"envanter":true,"ekip":true}';
const SELF_REGISTER_DISABLED_MSG =
  'Kurumsal organizasyon kaydı yalnızca yetkili TRUSS kurulum süreciyle açılmaktadır. Demo veya kurulum talebi için vitrin iletişim formunu kullanınız.';

const isPublicSelfRegisterEnabled = (env = process.env) =>
  String(env?.PUBLIC_SELF_REGISTER_MODE || '').trim().toLowerCase() !== 'disabled';

const registerStatus = (_req, res) =>
  res.status(200).json({ enabled: isPublicSelfRegisterEnabled() });

const register = async (req, res) => {
  if (!isPublicSelfRegisterEnabled()) {
    return res.status(403).json({
      error: SELF_REGISTER_DISABLED_MSG,
      message: SELF_REGISTER_DISABLED_MSG,
      code: 'SELF_REGISTRATION_DISABLED',
    });
  }
  const schema = Joi.object({
    unvan: Joi.string().trim().min(2).max(200).required(),
    vergi_no: Joi.string().trim().pattern(/^\d{10,11}$/).allow('', null).optional(),
    ad_soyad: Joi.string().trim().min(3).max(120).required(),
    email: Joi.string().trim().email({ tlds: { allow: false } }).required(),
    sifre: Joi.string().min(6).max(128).required(),
  });

  const { error, value } = schema.validate(req.body || {});
  if (error) {
    return res.status(400).json({ message: formatJoiError(error) });
  }

  const { unvan, vergi_no, ad_soyad, email, sifre } = value;
  const normalizedUnvan = unvan.trim();
  const normalizedVergiNo = vergi_no ? vergi_no.trim() : null;
  let client = null;
  let settled = false;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const hashedPassword = await bcrypt.hash(sifre, 10);

    // 1. Yeni kurumu (kiracıyı) zorunlu unvan ile oluştur
    const orgResult = await client.query(
      `INSERT INTO organizations (unvan, vergi_no, plan_tipi, aktif)
       VALUES ($1, $2, 'ENTERPRISE', TRUE)
       RETURNING org_id, unvan, vergi_no`,
      [normalizedUnvan, normalizedVergiNo]
    );
    const org = orgResult.rows[0];
    const org_id = org.org_id;

    // 2. Kurucu kullanıcıyı SYSTEM_ADMIN rolü ve tam 6 yetkiyle kaydet
    const normalizedEmail = email.trim().toLowerCase();
    const userResult = await client.query(
      `INSERT INTO users (ad_soyad, email, sifre, org_id, role, yetkiler)
       VALUES ($1, $2, $3, $4, 'SYSTEM_ADMIN', $5::jsonb)
       RETURNING user_id, ad_soyad, email, org_id, role, yetkiler, aktif_mi, token_version, kayit_tarihi`,
      [ad_soyad.trim(), normalizedEmail, hashedPassword, org_id, FOUNDER_PERMISSIONS]
    );
    const createdUser = userResult.rows[0];

    await client.query('COMMIT');
    settled = true;

    await logAuditEvent(
      { user: createdUser, headers: req.headers, ip: req.ip, socket: req.socket },
      {
        eylem: 'ORGANIZASYON_KAYIT_OLUSTURULDU',
        varlik_tipi: 'organization',
        varlik_id: org_id,
        org_id,
        ozet: `"${org.unvan}" organizasyonu ve kurucu SYSTEM_ADMIN (${createdUser.email}) oluşturuldu.`,
        detay: { unvan: org.unvan, vergi_no: org.vergi_no, kurucu_user_id: createdUser.user_id, kurucu_email: createdUser.email },
      }
    );

    const payload = {
      user_id: createdUser.user_id,
      email: createdUser.email,
      org_id: createdUser.org_id,
      role: createdUser.role,
      tv: Number(createdUser.token_version ?? 0),
    };
    const token = jwt.sign(payload, getJwtSecret(), { expiresIn: process.env.JWT_EXPIRES_IN || '1h' });

    return res.status(201).json({
      message: 'Kullanıcı ve filo başarıyla kaydedildi.',
      token,
      user: {
        ...createdUser,
        org_unvan: org.unvan,
        org_vergi_no: org.vergi_no || null,
        aktif_mi: createdUser.aktif_mi !== false,
        token_version: Number(createdUser.token_version ?? 0),
        hasFinanceAccess: true,
      },
      organization: org,
    });
  } catch (err) {
    if (client && !settled) {
      await client.query('ROLLBACK').catch(() => null);
      settled = true;
    }
    if (err.code === '23505') {
      if (err.constraint === 'organizations_vergi_no_key') {
        return res.status(409).json({ code: 'TAX_NUMBER_EXISTS', message: 'Bu vergi numarası başka bir kurumda kayıtlı.' });
      }
      return res.status(409).json({ code: 'EMAIL_EXISTS', message: 'Bu e-posta adresi zaten kayıtlı.' });
    }
    console.error('Kayıt hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
  } finally {
    if (client) {
      if (!settled) await client.query('ROLLBACK').catch(() => null);
      client.release();
    }
  }
};

// GİRİŞ METODU (Login - RBAC JWT Payload)
const login = async (req, res) => {
  const schema = Joi.object({
    email: Joi.string().email({ tlds: { allow: false } }).required(),
    sifre: Joi.string().required(),
  });

  const { error, value } = schema.validate(req.body);
  if (error) {
    return res.status(400).json({ message: formatJoiError(error) });
  }

  const { email, sifre } = value;
  const normalizedEmail = email.trim().toLowerCase();

  try {
    const result = await pool.query(
      `SELECT u.*, o.unvan AS org_unvan, o.vergi_no AS org_vergi_no, o.aktif AS org_aktif_db,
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
       WHERE u.email = $1
       LIMIT 1`,
      [normalizedEmail]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({ message: 'Hatalı e-posta adresi veya parola.' });
    }

    const user = result.rows[0];
    const passwordMatch = await bcrypt.compare(sifre, user.sifre);

    if (!passwordMatch) {
      return res.status(401).json({ message: 'Hatalı e-posta adresi veya parola.' });
    }
    if (user.aktif_mi === false) {
      return res.status(403).json({
        code: 'ACCOUNT_DISABLED',
        message: 'Hesabınız pasif duruma alınmıştır. Yöneticinizle iletişime geçin.',
      });
    }

    const orgSuspended = user.org_id ? await isOrgReadOnlySuspended(user.org_id) : false;
    const payload = {
      user_id: user.user_id,
      email: user.email,
      org_id: user.org_id || null,
      role: user.role || 'FLEET_MANAGER',
      tv: Number(user.token_version ?? 0),
    };
    const secret = getJwtSecret();
    const token = jwt.sign(payload, secret, { expiresIn: process.env.JWT_EXPIRES_IN || '1h' });

    return res.status(200).json({
      message: `Hoş geldiniz, ${user.ad_soyad}`,
      token,
      user: {
        user_id: user.user_id,
        ad_soyad: user.ad_soyad,
        email: user.email,
        telefon: user.telefon || null,
        email_bildirim_aktif: user.email_bildirim_aktif !== false,
        sms_bildirim_aktif: user.sms_bildirim_aktif !== false,
        sms_gateway_ready: isSmsGatewayReady(),
        org_id: user.org_id || null,
        org_unvan: user.org_unvan || null,
        org_vergi_no: user.org_vergi_no || null,
        org_fatura_eposta: user.org_fatura_eposta || null,
        org_adres: user.org_adres || null,
        org_aktif: Boolean(user.org_aktif_db !== false && !orgSuspended),
        role: user.role || 'FLEET_MANAGER',
        yetkiler: user.yetkiler || {},
        aktif_mi: user.aktif_mi !== false,
        token_version: Number(user.token_version ?? 0),
        hasFinanceAccess: hasFinanceAccess(user),
      },
    });
  } catch (err) {
    console.error('Giriş hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
  }
};

const logout = (_req, res) => res.status(200).json({ ok: true, message: 'Oturum güvenli şekilde kapatıldı.' });

module.exports = {
  isPublicSelfRegisterEnabled,
  registerStatus,
  register,
  login,
  logout,
};
