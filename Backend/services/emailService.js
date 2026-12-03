const crypto = require('node:crypto');
const nodemailer = require('nodemailer');

const SUPPORTED_PROVIDERS = new Set(['noop', 'smtp', 'resend', 'webhook']);
const EMAIL_SYNTAX_RE = /^[^\s@<>[\]\r\n]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;
const TEST_DOMAINS = new Set(['truss.local', 'trussdemo.com.tr', 'example.com', 'example.org', 'example.net']);
const FETCH_TIMEOUT_MS = 4_000;

const isSmtpConfigured = (envOverride = null) => {
  const env = envOverride || process.env;
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
};

const createTransporter = (envOverride = null) => {
  const env = envOverride || process.env;
  const smtpPort = parseInt(env.SMTP_PORT, 10) || 587;
  const smtpSecure = String(env.SMTP_SECURE || 'false').toLowerCase() === 'true';
  const dkimDomain = String(env.DKIM_DOMAIN || '').trim();
  const dkimSelector = String(env.DKIM_KEY_SELECTOR || '').trim();
  const dkimKey = String(env.DKIM_PRIVATE_KEY || '').trim();

  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: smtpPort,
    secure: smtpSecure,
    connectionTimeout: parseInt(env.SMTP_CONNECT_TIMEOUT_MS, 10) || 8000,
    greetingTimeout: parseInt(env.SMTP_GREETING_TIMEOUT_MS, 10) || 8000,
    socketTimeout: parseInt(env.SMTP_SOCKET_TIMEOUT_MS, 10) || 10000,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    ...(dkimDomain && dkimSelector && dkimKey
      ? { dkim: { domainName: dkimDomain, keySelector: dkimSelector, privateKey: dkimKey.replace(/\\n/g, '\n') } }
      : {}),
  });
};

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const buildObsidianTemplate = (subject, bodyHtml) => {
  const safeSubject = escapeHtml(subject || 'TRUSS Kurumsal Bildirim');
  const safeBody = bodyHtml ? String(bodyHtml) : '<p>Bildirim içeriği yok.</p>';
  return `
  <div style="margin:0;padding:0;background:#0b0b0a;font-family:Arial,Helvetica,sans-serif;color:#e9e4d8;">
    <div style="max-width:640px;margin:0 auto;padding:32px 16px;">
      <div style="background:#111110;border:1px solid rgba(233,228,216,0.12);border-radius:16px;overflow:hidden;">
        <div style="padding:22px 26px;border-bottom:1px solid rgba(233,228,216,0.1);">
          <div style="font-size:11px;letter-spacing:0.22em;text-transform:uppercase;color:#ff5b14;margin-bottom:6px;">TRUSS Kurumsal Bildirim</div>
          <h1 style="margin:0;font-size:20px;line-height:1.35;color:#e9e4d8;">${safeSubject}</h1>
        </div>
        <div style="padding:26px;line-height:1.65;color:#d6d0c4;font-size:15px;">${safeBody}</div>
        <div style="padding:16px 26px;border-top:1px solid rgba(233,228,216,0.08);font-size:12px;color:#8c867a;">
          Bu ileti TRUSS tarafından otomatik olarak oluşturulmuştur.
        </div>
      </div>
    </div>
  </div>`;
};

const resolveEmailProvider = (envOverride = null) => {
  const env = envOverride || process.env;
  const hasExplicitOverride = Boolean(envOverride && Object.prototype.hasOwnProperty.call(envOverride, 'EMAIL_PROVIDER'));
  if (String(env.NODE_ENV || '') === 'test' && !hasExplicitOverride && String(env.EMAIL_TEST_OVERRIDE || '') !== '1') {
    return 'noop';
  }
  const raw = String(env.EMAIL_PROVIDER || '').trim().toLowerCase();
  return SUPPORTED_PROVIDERS.has(raw) ? raw : 'noop';
};

const isTestOrDemoDomain = (domain) => (
  TEST_DOMAINS.has(domain) || domain.endsWith('.local') || domain.endsWith('.example.com') || domain.endsWith('.test') || domain.endsWith('.localhost')
);

const validateRecipientAddress = (to, envOverride = null, { enforceDemoBlock = true } = {}) => {
  const env = envOverride || process.env;
  const trimmed = typeof to === 'string' ? to.trim() : '';
  const match = EMAIL_SYNTAX_RE.exec(trimmed);
  if (!match) return { ok: false, reason: 'blocked_recipient' };
  const email = trimmed.toLowerCase();
  const domain = match[1].toLowerCase();
  if (email.endsWith('@anon.truss.local') || domain === 'anon.truss.local' || domain === 'invalid' || domain.endsWith('.invalid')) {
    return { ok: false, reason: 'blocked_recipient' };
  }
  if (enforceDemoBlock && isTestOrDemoDomain(domain) && String(env.EMAIL_ALLOW_TEST_DOMAINS || '') !== '1') {
    return { ok: false, reason: 'blocked_recipient', testDomain: true };
  }
  return { ok: true, email, domain };
};

const buildCorporateHeaders = (message = {}, envOverride = null) => {
  const env = envOverride || process.env;
  const origin = String(env.CORS_ORIGIN || 'https://app.trussfleet.com').split(',')[0].trim().replace(/\/+$/, '');
  const unsubUrl = String(message.unsubscribeUrl || env.EMAIL_UNSUBSCRIBE_URL || `${origin}/app/ayarlar`).trim();
  return {
    'Auto-Submitted': 'auto-generated',
    'X-Auto-Response-Suppress': 'All',
    'List-Unsubscribe': unsubUrl.startsWith('<') ? unsubUrl : `<${unsubUrl}>`,
    ...(message.headers || {}),
  };
};

const sendTransactionalEmail = async (message = {}, envOverride = null) => {
  const env = envOverride || process.env;
  const provider = resolveEmailProvider(envOverride);
  const hardCheck = validateRecipientAddress(message.to, env, { enforceDemoBlock: false });
  if (!hardCheck.ok) return { sent: false, provider, reason: 'blocked_recipient' };
  if (provider === 'noop' || String(env.NOTIFY_DRY_RUN || '') === 'true') return { sent: false, provider: 'noop' };

  const fullCheck = validateRecipientAddress(message.to, env, { enforceDemoBlock: true });
  if (!fullCheck.ok) return { sent: false, provider, reason: 'blocked_recipient' };

  const subject = String(message.subject || 'TRUSS Kurumsal Bildirim');
  const rawBody = message.html || message.htmlBody || (message.text ? `<p>${escapeHtml(message.text)}</p>` : '<p>Bildirim içeriği yok.</p>');
  const html = message.rawHtml === true ? String(rawBody) : buildObsidianTemplate(subject, rawBody);
  const from = String(message.from || env.EMAIL_FROM || env.SMTP_FROM || env.SMTP_USER || 'TRUSS Kurumsal Bildirim <no-reply@bildirim.truss.com.tr>').trim();
  const replyTo = String(message.replyTo || env.EMAIL_REPLY_TO || '').trim();
  const headers = buildCorporateHeaders(message, env);

  try {
    if (provider === 'smtp') {
      if (!isSmtpConfigured(env)) return { sent: false, provider: 'smtp', reason: 'smtp_not_configured' };
      const info = await createTransporter(env).sendMail({ from, to: fullCheck.email, ...(replyTo ? { replyTo } : {}), subject, html, ...(message.text ? { text: String(message.text) } : {}), headers });
      return { sent: true, provider: 'smtp', messageId: info?.messageId || null, headers };
    }
    if (provider === 'resend') {
      const apiKey = String(env.RESEND_API_KEY || '').trim();
      const apiUrl = String(env.RESEND_API_URL || 'https://api.resend.com/emails').trim();
      if (!apiKey) return { sent: false, provider: 'resend', reason: 'missing_api_key' };
      const response = await fetch(apiUrl, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from, to: [fullCheck.email], ...(replyTo ? { reply_to: replyTo } : {}), subject, html, ...(message.text ? { text: String(message.text) } : {}), headers }), signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!response.ok) return { sent: false, provider: 'resend', statusCode: response.status, reason: `http_${response.status}` };
      const data = await response.json().catch(() => ({}));
      return { sent: true, provider: 'resend', messageId: data?.id || null, headers };
    }
    const webhookUrl = String(env.EMAIL_WEBHOOK_URL || '').trim();
    if (!/^https?:\/\/\S+/i.test(webhookUrl)) return { sent: false, provider: 'webhook', reason: 'missing_webhook_url' };
    const body = JSON.stringify({ provider: 'webhook', from, to: fullCheck.email, ...(replyTo ? { replyTo } : {}), subject, html, ...(message.text ? { text: String(message.text) } : {}), headers, category: message.category || null, metadata: message.metadata || null });
    const secret = String(env.EMAIL_WEBHOOK_SECRET || '').trim();
    const response = await fetch(webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-Truss-Webhook-Signature': crypto.createHmac('sha256', secret).update(body).digest('hex') } : {}) }, body, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    return response.ok ? { sent: true, provider: 'webhook', statusCode: response.status, headers } : { sent: false, provider: 'webhook', statusCode: response.status, reason: `http_${response.status}` };
  } catch (err) {
    return { sent: false, provider, reason: 'transport_error', error: err?.message || 'Transport error' };
  }
};

const sendNotificationEmail = async (to, subject, htmlBody, options = {}) => {
  const env = options.env || process.env;
  if (options.skipEmail === true || options.dryRun === true || String(env.NOTIFY_DRY_RUN || '') === 'true') return { sent: false, skipped: true, reason: 'dry_run' };
  if (!to) return { sent: false, skipped: true, reason: 'missing_recipient' };
  const legacySmtp = !env.EMAIL_PROVIDER && isSmtpConfigured(env) && String(env.NODE_ENV || '') !== 'test';
  const effectiveOverride = options.env || (legacySmtp ? { ...env, EMAIL_PROVIDER: 'smtp' } : null);
  const out = await sendTransactionalEmail({ to, subject, html: htmlBody, text: options.plainText, headers: options.headers }, effectiveOverride);
  return { sent: Boolean(out.sent), skipped: out.provider === 'noop', provider: out.provider, messageId: out.messageId || null, ...(out.reason ? { reason: out.reason } : {}), ...(out.error ? { error: out.error } : {}) };
};

module.exports = {
  isSmtpConfigured, createTransporter, escapeHtml, buildObsidianTemplate,
  resolveEmailProvider, validateRecipientAddress, buildCorporateHeaders, sendTransactionalEmail, sendNotificationEmail,
};
