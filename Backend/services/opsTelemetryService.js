const crypto = require('node:crypto');

const MAX_ERROR_EVENTS_PER_MIN = 30;
const RATE_WINDOW_MS = 60_000;
const FETCH_TIMEOUT_MS = 2_500;
const MAX_SCRUB_DEPTH = 5;

const DB_URI_RE = /postgres(?:ql)?:\/\/[^\s"'<>)]+/gi;
const BEARER_RE = /\bBearer\s+[^\s,;'"<>)]+/gi;
const JWT_RE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const TR_PLATE_RE = /\b(?:0[1-9]|[1-7][0-9]|8[01])\s+[A-Z]{1,3}\s+\d{2,4}\b/g;

const SECRET_KEY_RE = /(?:password|sifre|parola|secret|token|authorization|cookie|jwt)/i;
const COORD_SUBSTR_RE = /(?:enlem|boylam|latitude|longitude)/i;

let errorEventTimestamps = [];
const resetTelemetryRateLimit = () => { errorEventTimestamps = []; };

function isCoordKey(key) {
  const k = String(key ?? '');
  if (COORD_SUBSTR_RE.test(k)) return true;
  const tokens = k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return tokens.some((t) => /^(?:lat|lng)\d*$/.test(t));
}

function scrubPiiText(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(DB_URI_RE, '[REDACTED_DB_URI]')
    .replace(BEARER_RE, 'Bearer [REDACTED_TOKEN]')
    .replace(JWT_RE, '[REDACTED_JWT]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(TR_PLATE_RE, '[REDACTED_PLATE]');
}

function scrubPiiValue(val, depth = 0, seen = new WeakSet()) {
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') return scrubPiiText(val);
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (typeof val === 'bigint') return val.toString();
  if (typeof val !== 'object') return scrubPiiText(String(val));
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? '[InvalidDate]' : val.toISOString();
  if (seen.has(val)) return '[Circular]';
  if (depth > MAX_SCRUB_DEPTH) return '[MaxDepth]';

  seen.add(val);
  try {
    if (Array.isArray(val)) return val.map((item) => scrubPiiValue(item, depth + 1, seen));
    const out = {};
    if (val instanceof Error) {
      out.name = scrubPiiText(val.name || 'Error');
      out.message = scrubPiiText(val.message || '');
      if (val.code !== undefined) out.code = scrubPiiValue(val.code, depth + 1, seen);
      if (typeof val.stack === 'string') out.stack = scrubPiiText(val.stack);
    }
    for (const [k, v] of Object.entries(val)) {
      if (SECRET_KEY_RE.test(k)) out[k] = '[REDACTED_SECRET]';
      else if (isCoordKey(k)) out[k] = '[REDACTED_COORD]';
      else out[k] = scrubPiiValue(v, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(val);
  }
}

function parseSentryDsn(rawDsn) {
  const raw = typeof rawDsn === 'string' ? rawDsn.trim() : '';
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const publicKey = decodeURIComponent(u.username || '').trim();
    const parts = u.pathname.split('/').filter(Boolean);
    if (!publicKey || parts.length === 0 || !u.host) return null;
    const projectId = parts[parts.length - 1];
    const prefix = parts.length > 1 ? `/${parts.slice(0, -1).join('/')}` : '';
    return {
      protocol: u.protocol, host: u.host, publicKey, projectId,
      envelopeUrl: `${u.protocol}//${u.host}${prefix}/api/${projectId}/envelope/`,
      authHeader: `Sentry sentry_version=7, sentry_client=truss-ops-telemetry/1.0, sentry_key=${publicKey}`,
    };
  } catch {
    return null;
  }
}

function buildSentryEnvelope(ev) {
  const eventId = ev.eventId || crypto.randomUUID().replace(/-/g, '');
  const sentAt = ev.timestamp || new Date().toISOString();
  const itemBody = JSON.stringify({
    event_id: eventId, timestamp: sentAt, platform: 'node', level: 'error',
    environment: ev.environment, release: ev.release,
    transaction: `${ev.method} ${ev.route}`, message: ev.message, stack: ev.stack,
    method: ev.method, route: ev.route, statusCode: ev.statusCode, orgId: ev.orgId,
    tags: {
      statusCode: String(ev.statusCode), method: ev.method, route: ev.route,
      orgId: ev.orgId !== null && ev.orgId !== undefined ? String(ev.orgId) : 'none',
      code: ev.code || 'INTERNAL_ERROR',
    },
    exception: { values: [{ type: ev.errorName || 'Error', value: ev.message, stacktrace: { raw: ev.stack } }] },
    extra: ev.extra || {},
  });
  return `${JSON.stringify({ event_id: eventId, sent_at: sentAt })}\n${JSON.stringify({ type: 'event', content_type: 'application/json' })}\n${itemBody}`;
}

function consumeErrorBudget(nowMs = Date.now()) {
  errorEventTimestamps = errorEventTimestamps.filter((ts) => nowMs - ts < RATE_WINDOW_MS);
  if (errorEventTimestamps.length >= MAX_ERROR_EVENTS_PER_MIN) return false;
  errorEventTimestamps.push(nowMs);
  return true;
}

async function reportServerError(context = {}, envOverride = null) {
  try {
    const statusCode = Number(context?.statusCode ?? context?.err?.statusCode ?? context?.err?.status ?? 500);
    if (!Number.isFinite(statusCode) || statusCode < 500) return { sent: false, reason: 'client_or_domain_status' };

    const env = envOverride || process.env;
    const rawDsn = String(env.ERROR_TRACKER_DSN || '').trim();
    const webhookUrl = String(env.ERROR_WEBHOOK_URL || '').trim();
    if (!rawDsn && !webhookUrl) return { sent: false, reason: 'disabled' };

    const dsn = rawDsn ? parseSentryDsn(rawDsn) : null;
    const hasWebhook = /^https?:\/\/\S+/i.test(webhookUrl);
    if (!dsn && !hasWebhook) return { sent: false, reason: 'invalid_config' };
    if (!consumeErrorBudget()) return { sent: false, reason: 'rate_limited' };

    const err = context?.err;
    const eventId = crypto.randomUUID().replace(/-/g, '');
    const eventData = {
      eventId, timestamp: new Date().toISOString(), statusCode,
      errorName: scrubPiiText(err?.name || 'Error'),
      code: scrubPiiText(err?.code || context?.code || 'INTERNAL_ERROR'),
      message: scrubPiiText(err?.message || context?.message || 'Sunucu hatası oluştu.'),
      stack: scrubPiiText(err?.stack || context?.stack || ''),
      method: scrubPiiText(context?.method || 'UNKNOWN'),
      route: scrubPiiText(context?.route || context?.path || '/'),
      orgId: context?.orgId ?? null,
      environment: scrubPiiText(env.NODE_ENV || 'development'),
      release: scrubPiiText(env.IMAGE_TAG || env.APP_RELEASE || 'v3.1.2'),
      extra: scrubPiiValue({ requestId: context?.requestId || null, ...(context?.extra || {}) }),
    };

    let sent = false;
    if (dsn) {
      const r = await fetch(dsn.envelopeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-sentry-envelope', 'X-Sentry-Auth': dsn.authHeader },
        body: buildSentryEnvelope(eventData),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }).catch(() => null);
      if (r && r.ok) sent = true;
    }
    if (hasWebhook) {
      const r = await fetch(webhookUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eventData), signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }).catch(() => null);
      if (r && r.ok) sent = true;
    }
    return sent ? { sent: true, eventId } : { sent: false, reason: 'delivery_failed' };
  } catch {
    return { sent: false, reason: 'telemetry_internal_suppressed' };
  }
}

async function notifyCronHeartbeat(payload = {}, envOverride = null) {
  try {
    const env = envOverride || process.env;
    const baseUrl = String(env.CRON_HEARTBEAT_URL || '').trim();
    if (!baseUrl) return { sent: false, reason: 'disabled' };
    const status = payload?.status === 'fail' ? 'fail' : 'ok';
    const failOverride = String(env.CRON_HEARTBEAT_FAIL_URL || '').trim();
    const targetUrl = status === 'fail' ? (failOverride || `${baseUrl.replace(/\/+$/, '')}/fail`) : baseUrl;
    const body = JSON.stringify({
      job: scrubPiiText(payload?.job || 'cron'), status,
      durationMs: Number.isFinite(Number(payload?.durationMs)) ? Math.max(0, Math.round(Number(payload.durationMs))) : 0,
      summary: payload?.summary ? scrubPiiValue(payload.summary) : undefined,
      error: payload?.error ? scrubPiiText(String(payload.error)) : undefined,
      timestamp: new Date().toISOString(),
    });
    const r = await fetch(targetUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }).catch(() => null);
    return r && r.ok ? { sent: true, status, targetUrl } : { sent: false, reason: 'delivery_failed' };
  } catch {
    return { sent: false, reason: 'heartbeat_suppressed' };
  }
}

module.exports = {
  MAX_ERROR_EVENTS_PER_MIN, scrubPiiText, scrubPiiValue, parseSentryDsn,
  buildSentryEnvelope, reportServerError, notifyCronHeartbeat, resetTelemetryRateLimit,
};
