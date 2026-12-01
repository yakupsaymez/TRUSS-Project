const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const EXCLUDED_PATHS = ['/auth/login', '/users/login', '/auth/register', '/users/register', '/auth/logout', '/users/logout', '/auth/refresh', '/users/refresh', '/step-up/', '/iletisim', '/geri-bildirim/vitrin', '/belgeler/local-nesne'];

function fallbackUuid() {
  const b = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') globalThis.crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i += 1) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0'));
  return `${h.slice(0, 4).join('')}-${h.slice(4, 6).join('')}-${h.slice(6, 8).join('')}-${h.slice(8, 10).join('')}-${h.slice(10, 16).join('')}`;
}
const defaultUuid = () => (typeof globalThis.crypto?.randomUUID === 'function' ? globalThis.crypto.randomUUID() : fallbackUuid());

export function canonicalJson(val) {
  const norm = (v) => {
    if (v === null || v === undefined || typeof v !== 'object') return v === undefined ? null : v;
    if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : norm(x)));
    const out = {};
    for (const k of Object.keys(v).sort()) if (v[k] !== undefined) out[k] = norm(v[k]);
    return out;
  };
  if (typeof val === 'string') { try { return JSON.stringify(norm(JSON.parse(val))); } catch { return JSON.stringify(val); } }
  return JSON.stringify(norm(val));
}

const isBinaryPayload = (d) => Boolean(d && typeof d === 'object' && (
  (typeof FormData !== 'undefined' && d instanceof FormData)
  || (typeof Blob !== 'undefined' && d instanceof Blob)
  || (typeof ArrayBuffer !== 'undefined' && (d instanceof ArrayBuffer || ArrayBuffer.isView(d)))
  || (typeof ReadableStream !== 'undefined' && d instanceof ReadableStream)
));

export const isCanceledError = (e) => Boolean(e && (e.code === 'ERR_CANCELED' || e.name === 'CanceledError' || e.name === 'AbortError' || e.__CANCEL__ === true));

export function isTransientMutationError(error) {
  if (!error || isCanceledError(error)) return false;
  if (!error.response) return true;
  const s = error.response.status;
  return s === 502 || s === 503 || s === 504;
}

function readHeaderKey(headers) {
  if (!headers) return null;
  const raw = typeof headers.get === 'function' ? (headers.get('Idempotency-Key') ?? headers.get('idempotency-key')) : (headers['Idempotency-Key'] ?? headers['idempotency-key']);
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

export function createIdempotencyCoordinator({ recoveryWindowMs = 8000, retryDelayMs = 220, uuidFn = defaultUuid, nowFn = Date.now } = {}) {
  const entries = new Map();
  const buildFp = (cfg) => {
    const m = String(cfg?.method || 'GET').toUpperCase();
    const rawU = String(cfg?.url || '').split('?')[0].trim();
    const u = rawU ? (rawU.startsWith('/') || rawU.startsWith('http') ? rawU : `/${rawU}`).replace(/\/+$/, '') || '/' : '';
    if (!MUTATION_METHODS.has(m) || !u || EXCLUDED_PATHS.some((p) => u.includes(p)) || isBinaryPayload(cfg?.data)) return null;
    return `${m}:${u}:${canonicalJson(cfg?.data)}`;
  };
  return {
    recoveryWindowMs,
    retryDelayMs,
    acquireKey(cfg) {
      const fp = buildFp(cfg);
      if (!fp) return null;
      const explicit = !cfg?._idempotentAuto ? readHeaderKey(cfg?.headers) : null;
      if (explicit) { if (cfg) cfg._idempotencyKey = explicit; return explicit; }
      const cur = entries.get(fp);
      if (cfg?._idempotentRetried && cfg?._idempotencyKey) { if (cur) cur.inFlight += 1; return cfg._idempotencyKey; }
      const now = nowFn();
      const key = cur && (cur.inFlight > 0 || cur.recoverableUntil > now) ? cur.key : uuidFn();
      if (cur && cur.key === key) cur.inFlight += 1;
      else entries.set(fp, { key, inFlight: 1, recoverableUntil: 0 });
      if (cfg) { cfg._idempotencyFp = fp; cfg._idempotentAuto = true; cfg._idempotencyKey = key; }
      return key;
    },
    settleSuccess(cfg) { const fp = cfg?._idempotencyFp || buildFp(cfg); if (fp) entries.delete(fp); },
    settleError(cfg, error) {
      const fp = cfg?._idempotencyFp || buildFp(cfg), cur = fp ? entries.get(fp) : null;
      if (!cur) return;
      const s = error?.response?.status, inProg = s === 409 && error?.response?.data?.code === 'IDEMPOTENCY_KEY_IN_PROGRESS';
      if (!isCanceledError(error) && (!error?.response || s === 408 || s === 502 || s === 503 || s === 504 || inProg)) {
        cur.inFlight = Math.max(0, cur.inFlight - 1); cur.recoverableUntil = nowFn() + recoveryWindowMs;
      } else entries.delete(fp);
    },
    reset: () => entries.clear(),
    size: () => entries.size,
  };
}

export const idempotencyCoordinator = createIdempotencyCoordinator();
export const resetIdempotencyCoordinator = () => idempotencyCoordinator.reset();
export default idempotencyCoordinator;
