const pool = require('../db');
const { escapeHtml, sendNotificationEmail } = require('./emailService');

const DEFAULT_NOTIFICATION_MATRIX = Object.freeze({
  muayene_yaklasan: { email: true, sms: true, uygulama: true },
  sigorta_yaklasan: { email: true, sms: true, uygulama: true },
  kasko_yaklasan: { email: true, sms: true, uygulama: true },
  periyodik_bakim: { email: true, sms: true, uygulama: true },
  parca_omru: { email: true, sms: false, uygulama: true },
  yakit_anomali: { email: true, sms: false, uygulama: true },
  is_emri: { email: true, sms: false, uygulama: true },
});

const CANONICAL_NOTIFICATION_KEYS = Object.freeze(Object.keys(DEFAULT_NOTIFICATION_MATRIX));

const LEGACY_FALLBACK_KEY = {
  muayene_yaklasan: 'belge_vadesi',
  sigorta_yaklasan: 'belge_vadesi',
  kasko_yaklasan: 'belge_vadesi',
  yakit_anomali: 'maliyet_ozeti',
};

const normalizeCategoryEntry = (rawEntry, def) => {
  if (typeof rawEntry === 'boolean') {
    return { email: rawEntry, sms: rawEntry ? def.sms : false, uygulama: rawEntry };
  }
  const item = rawEntry && typeof rawEntry === 'object' ? rawEntry : {};
  const email = typeof item.email === 'boolean'
    ? item.email
    : (typeof item.eposta === 'boolean' ? item.eposta : def.email);
  const sms = typeof item.sms === 'boolean' ? item.sms : def.sms;
  const uygulama = typeof item.uygulama === 'boolean' ? item.uygulama : (email || sms);
  return { email, sms, uygulama };
};

const normalizeNotificationMatrix = (raw) => {
  const src = raw && typeof raw === 'object' ? raw : {};
  return CANONICAL_NOTIFICATION_KEYS.reduce((acc, key) => {
    const def = DEFAULT_NOTIFICATION_MATRIX[key];
    const legacyKey = LEGACY_FALLBACK_KEY[key];
    const rawVal = src[key] !== undefined ? src[key] : (legacyKey ? src[legacyKey] : undefined);
    acc[key] = normalizeCategoryEntry(rawVal, def);
    return acc;
  }, {});
};

const hasFinanceAccess = (user) => {
  if (!user) return false;
  if (user.role === 'SYSTEM_ADMIN') return true;
  const yetkiler = user.yetkiler && typeof user.yetkiler === 'object' ? user.yetkiler : {};
  if (typeof yetkiler.finans === 'boolean') return yetkiler.finans;
  return user.role === 'FLEET_MANAGER';
};

const resolvePrefKeyForEvent = (kategori, meta = null) => {
  if (kategori === 'belge' || kategori === 'belge_vadesi') {
    const tur = String(meta?.tur || '').toLowerCase();
    if (tur === 'sigorta') return 'sigorta_yaklasan';
    if (tur === 'kasko') return 'kasko_yaklasan';
    return 'muayene_yaklasan';
  }
  if (kategori === 'bakim' || kategori === 'periyodik_bakim') return 'periyodik_bakim';
  if (kategori === 'parca' || kategori === 'parca_omru') return 'parca_omru';
  if (kategori === 'maliyet_ozeti' || kategori === 'yakit_anomali') return 'yakit_anomali';
  if (kategori === 'sistem' || kategori === 'is_emri') return 'is_emri';
  return kategori;
};

const resolveUserNotificationChannels = (user, kategori, meta = null) => {
  if ((kategori === 'maliyet_ozeti' || kategori === 'yakit_anomali') && !hasFinanceAccess(user)) {
    return { uygulamaAcik: false, emailAcik: false, smsAcik: false, blockedByRbac: true };
  }

  const prefKey = resolvePrefKeyForEvent(kategori, meta);
  const defaultPref = DEFAULT_NOTIFICATION_MATRIX[prefKey];
  if (!defaultPref) {
    return {
      uygulamaAcik: true,
      emailAcik: user?.email_bildirim_aktif !== false && Boolean(user?.email),
      smsAcik: user?.sms_bildirim_aktif === true && Boolean(user?.telefon),
      blockedByRbac: false,
    };
  }

  const normalized = normalizeNotificationMatrix(user?.bildirim_tercihleri);
  const pref = normalized[prefKey] || defaultPref;
  const kategoriAcik = Boolean(pref.uygulama || pref.email || pref.sms);

  return {
    uygulamaAcik: kategoriAcik && pref.uygulama,
    emailAcik: kategoriAcik && user?.email_bildirim_aktif !== false && pref.email && Boolean(user?.email),
    smsAcik: kategoriAcik && user?.sms_bildirim_aktif === true && pref.sms && Boolean(user?.telefon),
    blockedByRbac: false,
  };
};

const deduplicateUsers = (rows) => {
  const seen = new Set();
  return rows.filter((r) => {
    if (!r?.user_id || seen.has(r.user_id)) return false;
    seen.add(r.user_id);
    return true;
  });
};

const getVehicleRecipients = async (arac) => {
  if (!arac?.arac_id) return [];

  if (!arac.org_id) {
    const res = await pool.query(
      `SELECT u.user_id, u.ad_soyad, u.email, u.telefon, u.role, u.yetkiler, u.org_id, u.aktif_mi,
              u.email_bildirim_aktif, u.sms_bildirim_aktif, u.bildirim_tercihleri
       FROM arac_sofor_atamalari asa
       INNER JOIN users u ON u.user_id = asa.sofor_user_id
       WHERE asa.arac_id = $1 AND asa.aktif = TRUE AND u.aktif_mi = TRUE
       ORDER BY u.user_id ASC`,
      [arac.arac_id]
    );
    return deduplicateUsers(res.rows);
  }

  const res = await pool.query(
    `SELECT DISTINCT ON (u.user_id)
       u.user_id, u.ad_soyad, u.email, u.telefon, u.role, u.yetkiler, u.org_id, u.aktif_mi,
       u.email_bildirim_aktif, u.sms_bildirim_aktif, u.bildirim_tercihleri
     FROM users u
     WHERE u.aktif_mi = TRUE
       AND (
         (u.org_id = $2 AND u.role IN ('SYSTEM_ADMIN', 'FLEET_MANAGER'))
         OR EXISTS (
           SELECT 1 FROM arac_sofor_atamalari asa
           WHERE asa.arac_id = $1 AND asa.sofor_user_id = u.user_id AND asa.aktif = TRUE
         )
       )
     ORDER BY u.user_id ASC`,
    [arac.arac_id, arac.org_id]
  );
  return deduplicateUsers(res.rows);
};

const getOrgFinanceRecipients = async (orgId) => {
  if (!orgId) return [];
  const res = await pool.query(
    `SELECT u.user_id, u.ad_soyad, u.email, u.telefon, u.role, u.yetkiler, u.org_id, u.aktif_mi,
            u.email_bildirim_aktif, u.sms_bildirim_aktif, u.bildirim_tercihleri
     FROM users u
     WHERE u.org_id = $1
       AND u.aktif_mi = TRUE
       AND (u.role = 'SYSTEM_ADMIN' OR (u.role = 'FLEET_MANAGER' AND COALESCE((u.yetkiler->>'finans')::boolean, TRUE) = TRUE) OR COALESCE((u.yetkiler->>'finans')::boolean, FALSE) = TRUE)
     ORDER BY u.user_id ASC`,
    [orgId]
  );
  return deduplicateUsers(res.rows);
};

const buildDefaultEmailHtml = (user, payload) => `
  <p style="margin:0 0 12px 0;color:#d6d0c4;">Merhaba ${escapeHtml(user?.ad_soyad || 'Kullanıcı')},</p>
  <p style="margin:0 0 12px 0;font-weight:600;color:#e9e4d8;">${escapeHtml(payload.baslik)}</p>
  <p style="margin:0;color:#d6d0c4;">${escapeHtml(payload.mesaj)}</p>
`;

const dispatchNotificationToUser = async (user, payload, options = {}) => {
  const rawEmail = String(user?.email || '').trim().toLowerCase();
  if (!user?.user_id || user.aktif_mi === false || rawEmail.endsWith('@anon.truss.local') || !payload?.kategori || !payload?.referans_anahtar) {
    return { created: false, deduplicated: false, emailSent: false, skipped: true };
  }

  const channels = resolveUserNotificationChannels(user, payload.kategori, payload.meta_json);
  if (channels.blockedByRbac || (!channels.uygulamaAcik && !channels.emailAcik)) {
    return { created: false, deduplicated: false, emailSent: false, skipped: true, blockedByRbac: channels.blockedByRbac };
  }

  const db = options.db || pool;
  const uygulamaGizli = !channels.uygulamaAcik;
  const metaJson = uygulamaGizli
    ? { ...(payload.meta_json || {}), uygulama_gizli: true }
    : (payload.meta_json || {});

  const insertRes = await db.query(
    `INSERT INTO bildirim_olaylari (
       org_id, user_id, arac_id, kategori, seviye,
       referans_anahtar, baslik, mesaj, link_url, okundu_mu, okunma_tarihi, meta_json
     )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $10 THEN NOW() ELSE NULL END, $11::jsonb
     )
     ON CONFLICT (user_id, kategori, referans_anahtar) DO NOTHING
     RETURNING bildirim_id, org_id, user_id, arac_id, kategori, seviye, referans_anahtar, baslik, mesaj, link_url, meta_json`,
    [
      payload.org_id ?? user.org_id ?? null,
      user.user_id,
      payload.arac_id ?? null,
      payload.kategori,
      payload.seviye || 'uyari',
      String(payload.referans_anahtar).slice(0, 120),
      String(payload.baslik || '').slice(0, 200),
      String(payload.mesaj || ''),
      payload.link_url ? String(payload.link_url).slice(0, 255) : null,
      uygulamaGizli,
      JSON.stringify(metaJson),
    ]
  );

  if (insertRes.rowCount === 0) {
    return { created: false, deduplicated: true, emailSent: false };
  }
  const insertedRow = insertRes.rows[0];
  const bildirimId = insertedRow.bildirim_id;

  let emailSent = false;
  if (channels.emailAcik && !options.skipEmail) {
    const subject = payload.emailSubject || `TRUSS — ${payload.baslik}`;
    const htmlBody = payload.emailHtml || buildDefaultEmailHtml(user, payload);
    const emailResult = await sendNotificationEmail(user.email, subject, htmlBody, options);
    if (emailResult?.sent === true) {
      emailSent = true;
      if (bildirimId) {
        await db.query('UPDATE bildirim_olaylari SET eposta_gonderildi = TRUE WHERE bildirim_id = $1', [bildirimId]);
      }
    }
  }

  return {
    created: channels.uygulamaAcik && Boolean(bildirimId),
    deduplicated: false,
    bildirimId,
    emailSent,
    event: insertedRow,
  };
};

module.exports = {
  DEFAULT_NOTIFICATION_MATRIX,
  CANONICAL_NOTIFICATION_KEYS,
  normalizeNotificationMatrix,
  hasFinanceAccess,
  resolvePrefKeyForEvent,
  resolveUserNotificationChannels,
  getVehicleRecipients,
  getOrgFinanceRecipients,
  dispatchNotificationToUser,
};
