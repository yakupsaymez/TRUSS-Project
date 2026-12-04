const crypto = require('node:crypto');
const express = require('express');

const MAX_IDEMPOTENCY_KEYS = 25_000;
const IDEMPOTENCY_TTL_MS = 15 * 60 * 1000;
const IN_FLIGHT_STALE_MS = 60 * 1000;
const MAX_CACHED_BODY_BYTES = 65_536;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const BYPASS_PATHS = new Set([
  '/api/auth/login', '/api/users/login', '/api/auth/register', '/api/users/register',
  '/api/auth/logout', '/api/users/logout',
  '/api/auth/forgot-password/request', '/api/users/forgot-password/request',
  '/api/auth/forgot-password/confirm', '/api/users/forgot-password/confirm',
  '/api/auth/step-up/challenge', '/api/users/step-up/challenge',
  '/api/auth/step-up/verify', '/api/users/step-up/verify',
  '/api/iletisim', '/api/geri-bildirim/vitrin',
]);
const DEFERRED_BULK_JSON_RE = /^\/api\/(?:(?:araclar|yakitlar|bakimlar)\/toplu(?:-|$)|raporlar\/efatura-mutabakat(?:\/|$)|geri-bildirim\/gelistirici(?:\/|$))/;

function canonicalizeNode(val) {
  if (val === null || val === undefined || typeof val !== 'object') return val === undefined ? null : val;
  if (Array.isArray(val)) return val.map((item) => (item === undefined ? null : canonicalizeNode(item)));
  const sorted = {};
  for (const key of Object.keys(val).sort()) {
    if (val[key] !== undefined) sorted[key] = canonicalizeNode(val[key]);
  }
  return sorted;
}

const canonicalJson = (val) => JSON.stringify(canonicalizeNode(val));
const computePayloadHash = (body) => crypto.createHash('sha256').update(canonicalJson(body ?? null)).digest('hex');

function resolveCanonicalPath(req) {
  const raw = req?.originalUrl || `${req?.baseUrl || ''}${req?.path || req?.url || ''}`;
  const clean = String(raw || '').split('?')[0].trim();
  return !clean || clean === '/' ? '/' : (clean.replace(/\/+$/, '') || '/');
}

function isBinaryStreamRequest(req, canonicalPath) {
  if (canonicalPath.startsWith('/api/belgeler/local-nesne') || Buffer.isBuffer(req?.body)) return true;
  const ct = String(req?.headers?.['content-type'] || '').toLowerCase();
  return ct.includes('multipart/form-data') || ct.includes('application/octet-stream');
}

function createIdempotencyGuard({
  maxKeys = MAX_IDEMPOTENCY_KEYS,
  ttlMs = IDEMPOTENCY_TTL_MS,
  inFlightStaleMs = IN_FLIGHT_STALE_MS,
  maxCachedBodyBytes = MAX_CACHED_BODY_BYTES,
  nowFn = Date.now,
} = {}) {
  const store = new Map();
  let evictedKeys = 0;
  let replayedCount = 0;

  const isExpired = (e, now) => (
    (e.state === 'COMPLETED' && e.expiresAt <= now) || (e.state === 'IN_FLIGHT' && now - e.startedAt >= inFlightStaleMs)
  );
  const sweepExpired = (now) => {
    for (const [k, e] of store.entries()) if (isExpired(e, now)) store.delete(k);
  };
  const ensureCapacity = (now) => {
    if (store.size < maxKeys) return;
    sweepExpired(now);
    while (store.size >= maxKeys) {
      const oldestKey = store.keys().next().value;
      if (oldestKey === undefined) break;
      store.delete(oldestKey);
      evictedKeys += 1;
    }
  };

  const executeStateMachine = (req, res, next, canonicalPath, rawKey, orgId, userId) => {
    req._idempotencyChecked = true;
    const method = String(req.method || '').toUpperCase();
    const scopeKey = `${orgId}:${userId}:${method}:${canonicalPath}:${rawKey}`;
    const payloadHash = computePayloadHash(req.body);
    const now = nowFn();

    let existing = store.get(scopeKey);
    if (existing && isExpired(existing, now)) { store.delete(scopeKey); existing = undefined; }

    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        const msg = 'Aynı tekillik anahtarı farklı bir istek içeriğiyle yeniden kullanılamaz.';
        return res.status(422).json({ error: msg, message: msg, code: 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH' });
      }
      if (existing.state === 'IN_FLIGHT') {
        res.setHeader('Retry-After', '1');
        const msg = 'Bu işlem şu anda işleniyor, lütfen bekleyin.';
        return res.status(409).json({ error: msg, message: msg, code: 'IDEMPOTENCY_KEY_IN_PROGRESS' });
      }
      replayedCount += 1;
      res.setHeader('X-Idempotent-Replayed', 'true');
      if (existing.contentType) res.setHeader('Content-Type', existing.contentType);
      return res.status(existing.statusCode).send(existing.rawBody);
    }

    ensureCapacity(now);
    store.set(scopeKey, { state: 'IN_FLIGHT', payloadHash, startedAt: now });

    let finalized = false;
    const origJson = res.json.bind(res);
    const origSend = res.send.bind(res);

    const settleResponse = (serialized, isBinary, parsedBody) => {
      if (finalized) return;
      finalized = true;
      const statusCode = res.statusCode || 200;
      if (statusCode >= 200 && statusCode < 300 && !isBinary) {
        if (!res.headersSent) res.setHeader('X-Idempotent-Replayed', 'false');
        if (Buffer.byteLength(serialized, 'utf8') <= maxCachedBodyBytes) {
          const contentType = String(res.getHeader('content-type') || 'application/json; charset=utf-8');
          store.set(scopeKey, {
            state: 'COMPLETED', statusCode, body: parsedBody, rawBody: serialized,
            contentType, payloadHash, startedAt: now, expiresAt: nowFn() + ttlMs,
          });
          return;
        }
      }
      store.delete(scopeKey);
    };

    res.json = (body) => {
      if (!finalized) {
        const serialized = JSON.stringify(body === undefined ? null : body);
        if (!res.getHeader('content-type') && !res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
        settleResponse(serialized, false, body);
      }
      return origJson(body);
    };
    res.send = (body) => {
      if (!finalized) {
        if (Buffer.isBuffer(body)) settleResponse('', true, null);
        else if (body !== null && typeof body === 'object') return res.json(body);
        else { const s = body === undefined || body === null ? '' : String(body); settleResponse(s, false, s); }
      }
      return origSend(body);
    };
    res.on('finish', () => { if (!finalized) settleResponse('', false, null); });
    res.on('close', () => { if (!res.writableEnded) { finalized = true; store.delete(scopeKey); } });
    return next();
  };

  const middleware = (req, res, next) => {
    if (req._idempotencyChecked === true) return next();
    const method = String(req?.method || 'GET').toUpperCase();
    if (!MUTATION_METHODS.has(method)) return next();
    const canonicalPath = resolveCanonicalPath(req);
    if (BYPASS_PATHS.has(canonicalPath) || isBinaryStreamRequest(req, canonicalPath)) return next();

    const orgId = Number(req?.user?.org_id);
    const userId = Number(req?.user?.id ?? req?.user?.user_id);
    if (!Number.isInteger(orgId) || orgId <= 0 || !Number.isInteger(userId) || userId <= 0) return next();

    const rawHeader = req.headers?.['idempotency-key'];
    if (rawHeader === undefined) return next();
    if (typeof rawHeader !== 'string' || !IDEMPOTENCY_KEY_REGEX.test(rawHeader)) {
      const msg = 'Geçersiz istek tekillik anahtarı biçimi.';
      return res.status(400).json({ error: msg, message: msg, code: 'INVALID_IDEMPOTENCY_KEY' });
    }

    if (req.body === undefined && DEFERRED_BULK_JSON_RE.test(canonicalPath)) {
      return express.json({ limit: '1mb' })(req, res, (err) => {
        if (!err) return executeStateMachine(req, res, next, canonicalPath, rawHeader, orgId, userId);
        if (err.type === 'entity.too.large' || err.status === 413) {
          return res.status(413).json({ code: 'PAYLOAD_TOO_LARGE', message: 'CSV verisi 1 MB sınırını aşıyor.' });
        }
        return res.status(400).json({ code: 'INVALID_JSON', message: 'Geçersiz JSON gövdesi.' });
      });
    }
    return executeStateMachine(req, res, next, canonicalPath, rawHeader, orgId, userId);
  };

  middleware.reset = () => { store.clear(); evictedKeys = 0; replayedCount = 0; };
  middleware.stats = () => {
    sweepExpired(nowFn());
    let inFlightCount = 0;
    let completedCount = 0;
    for (const e of store.values()) { if (e.state === 'IN_FLIGHT') inFlightCount += 1; else completedCount += 1; }
    return { size: store.size, maxKeys, ttlMs, inFlightStaleMs, maxCachedBodyBytes, inFlightCount, completedCount, evictedKeys, replayedCount };
  };
  return middleware;
}

const idempotencyGuard = createIdempotencyGuard();
module.exports = {
  MAX_IDEMPOTENCY_KEYS, IDEMPOTENCY_TTL_MS, IN_FLIGHT_STALE_MS, MAX_CACHED_BODY_BYTES,
  canonicalJson, computePayloadHash, resolveCanonicalPath,
  createIdempotencyGuard, idempotencyGuard,
  resetIdempotencyStore: () => idempotencyGuard.reset(),
  getIdempotencyStats: () => idempotencyGuard.stats(),
};
