const emailService = require('./emailService');

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WEBHOOK_TIMEOUT_MS = 3500;
const CTRL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

const cleanLine = (val, maxLen = 2000) => (val == null ? '' : String(val).replace(CTRL_RE, '').trim().slice(0, maxLen));

function isReplyableFounderEmail(rawContact) {
  const trimmed = cleanLine(rawContact, 254);
  if (!trimmed || !SIMPLE_EMAIL_RE.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  return !lower.endsWith('@anon.truss.local') && !lower.endsWith('.invalid');
}

const extractReplyToEmail = (rawContact) => (isReplyableFounderEmail(rawContact) ? cleanLine(rawContact, 254) : '');

function summarizeTitle(baslik, kategori) {
  const stripped = cleanLine(baslik, 140).replace(/^\[DEV_DIRECT\]\s*/i, '').replace(/^\[[A-Z_]+\]\s*/, '').trim();
  return (stripped || kategori || 'Bildirim').slice(0, 80);
}

function buildFounderAlertEnvelope(payload = {}) {
  const channel = payload.channel === 'DEV_DIRECT' ? 'DEV_DIRECT' : 'VITRIN';
  const id = Number(payload.id) || null;
  const ref = cleanLine(payload.ref || (id ? `TRS-${String(id).padStart(5, '0')}` : 'TRS-00000'), 32);
  const kategori = cleanLine(payload.kategori || 'DESTEK', 24).toUpperCase();
  const baslik = cleanLine(payload.baslik || kategori, 140);
  const baslikOzeti = summarizeTitle(baslik, kategori);
  const mesaj = cleanLine(payload.mesaj, 2000);
  const contact = cleanLine(payload.contact, 160);
  const replyTo = extractReplyToEmail(contact);
  const phoneOrAltContact = !replyTo && contact ? contact : cleanLine(payload.phone, 60);
  const senderName = cleanLine(payload.senderName, 120) || (channel === 'VITRIN' ? 'Ziyaretçi' : 'Kullanıcı');
  const orgName = cleanLine(payload.orgName || payload.senderCompany, 160) || null;
  const orgId = Number.isInteger(Number(payload.orgId)) && Number(payload.orgId) > 0 ? Number(payload.orgId) : null;
  const userId = Number.isInteger(Number(payload.userId)) && Number(payload.userId) > 0 ? Number(payload.userId) : null;
  const senderRole = cleanLine(payload.senderRole, 32) || (channel === 'VITRIN' ? 'VISITOR' : 'DEV_DIRECT');
  const pagePath = cleanLine(payload.pagePath || '/', 160) || '/';
  const sonIstekId = cleanLine(payload.son_istek_id ?? payload.sonIstekId, 64) || null;
  const aciliyet = cleanLine(payload.aciliyet, 24).toUpperCase() || null;
  const isUrgent = aciliyet === 'SAHA_DURUSU';
  const createdAt = payload.createdAt ? new Date(payload.createdAt).toISOString() : new Date().toISOString();
  const subject = `${isUrgent ? '[ACİL · SAHA DURUŞU] ' : ''}[TRUSS ${channel}] ${ref} · ${kategori} — ${baslikOzeti}`;

  const text = [
    subject,
    `Kanal: ${channel} | Referans: ${ref} | Kategori: ${kategori}${aciliyet ? ` | Aciliyet: ${aciliyet}` : ''}`,
    `Gönderen: ${senderName}${senderRole ? ` (${senderRole})` : ''}`,
    orgName || orgId ? `Kurum: ${orgName || '-'}${orgId ? ` (#${orgId})` : ''}` : null,
    replyTo ? `E-posta (Reply-To): ${replyTo}` : null,
    phoneOrAltContact ? `Telefon / İletişim: ${phoneOrAltContact}` : null,
    `Sayfa: ${pagePath}${sonIstekId ? ` | X-Request-Id: ${sonIstekId}` : ''} | Tarih: ${createdAt}`,
    '',
    mesaj,
  ].filter((x) => x !== null).join('\n');

  const esc = emailService.escapeHtml;
  const html = [
    isUrgent ? '<div style="margin:0 0 12px;padding:8px 12px;border:1px solid #ef4444;background:#2a1212;color:#fecaca;font-weight:700;">[ACİL · SAHA DURUŞU] Öncelikli Saha Müdahale Bildirimi</div>' : '',
    `<p style="margin:0 0 12px;"><strong>Kanal:</strong> ${esc(channel)} | <strong>Ref:</strong> ${esc(ref)} | <strong>Kategori:</strong> ${esc(kategori)}${aciliyet ? ` | <strong>Aciliyet:</strong> ${esc(aciliyet)}` : ''}</p>`,
    `<p style="margin:0 0 8px;"><strong>Gönderen:</strong> ${esc(senderName)} (${esc(senderRole)})${userId ? ` · user_id=${userId}` : ''}</p>`,
    orgName || orgId ? `<p style="margin:0 0 8px;"><strong>Kurum:</strong> ${esc(orgName || '-')}${orgId ? ` (org_id=${orgId})` : ''}</p>` : '',
    replyTo ? `<p style="margin:0 0 8px;"><strong>E-posta (Yanıtla):</strong> ${esc(replyTo)}</p>` : '',
    phoneOrAltContact ? `<div style="margin:12px 0;padding:10px 14px;border:1px solid #ff5b14;background:#191714;color:#e9e4d8;"><strong>TELEFON / DOĞRUDAN İLETİŞİM:</strong> ${esc(phoneOrAltContact)}</div>` : '',
    `<p style="margin:0 0 12px;font-size:13px;color:#a8a296;"><strong>Sayfa:</strong> ${esc(pagePath)}${sonIstekId ? ` | <strong>X-Request-Id:</strong> ${esc(sonIstekId)}` : ''} | <strong>Zaman:</strong> ${esc(createdAt)}</p>`,
    `<div style="padding:14px;background:#0b0b0a;border:1px solid rgba(233,228,216,0.14);white-space:pre-wrap;">${esc(mesaj)}</div>`,
  ].filter(Boolean).join('');

  return {
    subject,
    replyTo: replyTo || null,
    phoneOrAltContact: phoneOrAltContact || null,
    html,
    text,
    webhookBody: {
      event: 'TRUSS_FOUNDER_INBOX', channel, id, ref, kategori, aciliyet, baslik, mesaj, subject,
      sender: { name: senderName, contact: contact || null, replyTo: replyTo || null, phone: phoneOrAltContact || null, role: senderRole, userId },
      org: orgId || orgName ? { orgId, name: orgName } : null,
      pagePath, sonIstekId, createdAt, text,
    },
  };
}

async function dispatchFounderAlert(payload = {}, envOverride = null) {
  const env = envOverride || process.env;
  const envelope = buildFounderAlertEnvelope(payload);
  const inboxEmail = cleanLine(env.DEVELOPER_INBOX_EMAIL, 254);
  const webhookUrl = cleanLine(env.DEVELOPER_WEBHOOK_URL, 500);
  const result = { subject: envelope.subject, replyTo: envelope.replyTo, emailSent: false, emailReason: 'not_configured', webhookSent: false, webhookStatus: null };

  if (inboxEmail) {
    try {
      const mailEnv = envOverride || (String(env.EMAIL_TEST_OVERRIDE || '') === '1' && env.EMAIL_PROVIDER ? { ...env, EMAIL_PROVIDER: env.EMAIL_PROVIDER } : null);
      const cleanMailEnv = mailEnv ? { ...mailEnv, EMAIL_REPLY_TO: '' } : { ...env, EMAIL_REPLY_TO: '' };
      if (!envOverride && String(env.NODE_ENV || '') === 'test' && String(env.EMAIL_TEST_OVERRIDE || '') !== '1') delete cleanMailEnv.EMAIL_PROVIDER;
      const out = await emailService.sendTransactionalEmail({
        to: inboxEmail, subject: envelope.subject, html: envelope.html, text: envelope.text,
        ...(envelope.replyTo ? { replyTo: envelope.replyTo } : {}), category: 'founder_inbox',
      }, cleanMailEnv);
      result.emailSent = Boolean(out?.sent);
      result.emailReason = out?.sent ? out.provider : (out?.reason || out?.provider || 'skipped');
    } catch {
      result.emailReason = 'dispatch_error';
    }
  }

  if (webhookUrl && /^https?:\/\/\S+/i.test(webhookUrl)) {
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(envelope.webhookBody), signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });
      result.webhookStatus = resp.status;
      result.webhookSent = resp.ok;
    } catch {
      result.webhookStatus = 0;
    }
  }
  return result;
}

function fireFounderAlertAsync(payload = {}, envOverride = null) {
  setImmediate(() => { dispatchFounderAlert(payload, envOverride).catch(() => null); });
}

module.exports = { isReplyableFounderEmail, extractReplyToEmail, buildFounderAlertEnvelope, dispatchFounderAlert, fireFounderAlertAsync };
