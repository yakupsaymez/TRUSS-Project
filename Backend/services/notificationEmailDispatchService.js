const pool = require('../db');
const { escapeHtml, resolveEmailProvider, validateRecipientAddress, sendTransactionalEmail } = require('./emailService');
const { hasFinanceAccess, resolveUserNotificationChannels } = require('./notificationService');
const { scrubPiiText } = require('./opsTelemetryService');

const DEFAULT_MAX_EMAILS_PER_RUN = 100;

const parseMaxPerRun = (env) => {
  const parsed = parseInt(env?.EMAIL_MAX_PER_RUN, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_EMAILS_PER_RUN;
};

const buildScheduledEmailBody = (recipient, event, origin) => {
  const safeName = escapeHtml(recipient?.ad_soyad || 'Kullanıcı');
  const safeTitle = escapeHtml(event?.baslik || 'Filo Bildirimi');
  const safeMsg = escapeHtml(event?.mesaj || '');
  const linkPath = typeof event?.link_url === 'string' && event.link_url.startsWith('/') ? event.link_url : '/app';
  const actionHref = escapeHtml(`${origin}${linkPath}`);
  return `
    <p style="margin:0 0 12px 0;">Merhaba ${safeName},</p>
    <p style="margin:0 0 12px 0;font-weight:600;color:#e9e4d8;">${safeTitle}</p>
    <p style="margin:0 0 18px 0;color:#d6d0c4;">${safeMsg}</p>
    <p style="margin:0;"><a href="${actionHref}" style="color:#ff5b14;text-decoration:none;font-weight:600;">TRUSS Komuta Merkezinde İncele &rarr;</a></p>
  `;
};

const loadTenantActiveUsers = async (db, orgId) => {
  const queryOut = await db.query(
    `SELECT u.user_id, u.ad_soyad, u.email, u.telefon, u.role, u.yetkiler,
            u.org_id, u.aktif_mi, u.email_bildirim_aktif, u.sms_bildirim_aktif, u.bildirim_tercihleri
     FROM users u
     WHERE u.org_id = $1
       AND u.aktif_mi = TRUE
       AND BTRIM(u.email) <> ''
       AND LOWER(u.email) NOT LIKE '%@anon.truss.local'
     ORDER BY u.user_id ASC`,
    [orgId]
  );
  return queryOut.rows;
};

const loadVehicleDriverIdsForTenant = async (db, orgId, aracId) => {
  const queryOut = await db.query(
    `SELECT asa.sofor_user_id
     FROM arac_sofor_atamalari asa
     INNER JOIN araclar a ON a.arac_id = asa.arac_id
     INNER JOIN users u ON u.user_id = asa.sofor_user_id
     WHERE asa.arac_id = $1
       AND a.org_id = $2
       AND u.org_id = $2
       AND asa.aktif = TRUE
       AND u.aktif_mi = TRUE
       AND LOWER(u.email) NOT LIKE '%@anon.truss.local'`,
    [aracId, orgId]
  );
  return new Set(queryOut.rows.map((r) => Number(r.sofor_user_id)));
};

const selectCandidatesForEvent = async (db, event, orgId, orgUserCache, vehicleDriverCache) => {
  if (!orgUserCache.has(orgId)) {
    orgUserCache.set(orgId, await loadTenantActiveUsers(db, orgId));
  }
  const tenantUsers = orgUserCache.get(orgId);

  if (event.user_id !== null && event.user_id !== undefined) {
    const targetId = Number(event.user_id);
    const match = tenantUsers.find((u) => Number(u.user_id) === targetId && Number(u.org_id) === orgId);
    return match ? [match] : [];
  }

  if (event.kategori === 'maliyet_ozeti' || event.kategori === 'yakit_anomali') {
    return tenantUsers.filter((u) => hasFinanceAccess(u));
  }

  if (event.arac_id !== null && event.arac_id !== undefined) {
    const cacheKey = `${orgId}:${Number(event.arac_id)}`;
    if (!vehicleDriverCache.has(cacheKey)) {
      vehicleDriverCache.set(cacheKey, await loadVehicleDriverIdsForTenant(db, orgId, Number(event.arac_id)));
    }
    const driverIds = vehicleDriverCache.get(cacheKey);
    return tenantUsers.filter(
      (u) => u.role === 'SYSTEM_ADMIN' || u.role === 'FLEET_MANAGER' || driverIds.has(Number(u.user_id))
    );
  }

  if (event.target_role) {
    return tenantUsers.filter((u) => u.role === event.target_role);
  }
  return tenantUsers;
};

/**
 * Sıfır-şema, kiracı izole (org_id duvarı), KVKK ve 7-kategori matris uyumlu
 * zamanlayıcı dış e-posta dağıtıcısı (Functional Core — Express HTTP bağımsız).
 */
const dispatchScheduledNotificationEmails = async (client, newlyInsertedEvents, options = {}) => {
  const envOverride = options.env || null;
  const env = envOverride || process.env;
  const provider = resolveEmailProvider(envOverride);

  if (!Array.isArray(newlyInsertedEvents) || newlyInsertedEvents.length === 0 || provider === 'noop' || options.skipEmail === true) {
    return { attempted: 0, sent: 0, skipped: 0 };
  }

  const db = client || pool;
  const maxPerRun = parseMaxPerRun(env);
  const origin = String(env.CORS_ORIGIN || 'https://app.trussfleet.com').split(',')[0].trim().replace(/\/+$/, '');
  const orgUserCache = new Map();
  const vehicleDriverCache = new Map();
  const sentDedupeKeys = new Set();

  let attempted = 0;
  let sent = 0;
  let skipped = 0;
  const errors = [];

  try {
    for (const event of newlyInsertedEvents) {
      if (!event || event.eposta_gonderildi === true) {
        skipped += 1;
        continue;
      }
      const orgId = Number(event.org_id);
      if (!Number.isInteger(orgId) || orgId <= 0 || !event.kategori) {
        skipped += 1;
        continue;
      }

      const candidates = await selectCandidatesForEvent(db, event, orgId, orgUserCache, vehicleDriverCache);
      if (candidates.length === 0) {
        skipped += 1;
        continue;
      }

      for (const recipient of candidates) {
        if (Number(recipient.org_id) !== orgId || recipient.aktif_mi === false) {
          skipped += 1;
          continue;
        }
        const dedupeKey = `${recipient.user_id}:${event.kategori}:${event.referans_anahtar || event.bildirim_id || ''}`;
        if (sentDedupeKeys.has(dedupeKey)) {
          skipped += 1;
          continue;
        }

        const channels = resolveUserNotificationChannels(recipient, event.kategori, event.meta_json || null);
        if (channels.blockedByRbac || !channels.emailAcik) {
          skipped += 1;
          continue;
        }

        const addrCheck = validateRecipientAddress(recipient.email, env, { enforceDemoBlock: true });
        if (!addrCheck.ok) {
          skipped += 1;
          continue;
        }

        if (attempted >= maxPerRun) {
          skipped += 1;
          continue;
        }

        attempted += 1;
        sentDedupeKeys.add(dedupeKey);
        const subject = `TRUSS — ${String(event.baslik || 'Filo Bildirimi')}`;
        const html = buildScheduledEmailBody(recipient, event, origin);
        const delivery = await sendTransactionalEmail({
          to: addrCheck.email,
          subject,
          html,
          category: event.kategori,
          unsubscribeUrl: env.EMAIL_UNSUBSCRIBE_URL || `${origin}/app/ayarlar`,
          metadata: {
            org_id: orgId,
            bildirim_id: event.bildirim_id ?? null,
            kategori: event.kategori,
            seviye: event.seviye || 'uyari',
            referans_anahtar: event.referans_anahtar || null,
          },
        }, envOverride || env);

        if (delivery.sent === true) {
          sent += 1;
          if (event.bildirim_id) {
            await db.query(
              'UPDATE bildirim_olaylari SET eposta_gonderildi = TRUE WHERE bildirim_id = $1 AND org_id = $2',
              [event.bildirim_id, orgId]
            ).catch(() => null);
          }
        } else {
          errors.push(scrubPiiText(delivery.error || delivery.reason || 'delivery_failed'));
        }
      }
    }
  } catch (err) {
    errors.push(scrubPiiText(err?.message || 'dispatch_failed'));
  }

  return errors.length > 0 ? { attempted, sent, skipped, errors } : { attempted, sent, skipped };
};

module.exports = {
  DEFAULT_MAX_EMAILS_PER_RUN,
  dispatchScheduledNotificationEmails,
};
