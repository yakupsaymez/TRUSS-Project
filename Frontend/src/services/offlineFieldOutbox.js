export const OUTBOX_DB_NAME = 'truss_field_outbox_v1';
export const OUTBOX_STORE_NAME = 'entries';
export const OUTBOX_COUNT_KEY = 'truss_outbox_count';
export const OUTBOX_CHANGED_EVENT = 'truss:outbox-changed';
export const MAX_OUTBOX_ITEMS = 50;
export const MAX_OUTBOX_BYTES = 10 * 1024 * 1024;
const VALID_KINDS = new Set(['METER', 'FUEL', 'INSPECTION']);
const IDEM_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const NET_CODE_RE = /^(?:ERR_NETWORK|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ERR_INTERNET_DISCONNECTED)$/;
const NET_MSG_RE = /network\s*error|failed to fetch|fetch failed|load failed|socket hang up/i;
const evtHost = () => (typeof window !== 'undefined' ? window : globalThis);
const quotaErr = (msg) => Object.assign(new Error(msg), { code: 'OUTBOX_QUOTA_EXCEEDED', status: 507 });
const sortFifo = (rows) => rows.slice().sort((a, b) => (Number(a.capturedAtMs) - Number(b.capturedAtMs)) || (Number(a.seq) - Number(b.seq)));
const itemBytes = (x) => Number(x?.buffer?.byteLength ?? x?.size ?? 0) || 0;
const entryBytes = (e) => !e?.attachment ? 0 : itemBytes(e.attachment) + (Array.isArray(e.attachment.extra) ? e.attachment.extra.reduce((s, x) => s + itemBytes(x), 0) : 0);

function makeUuid() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const b = new Uint8Array(16); globalThis.crypto?.getRandomValues?.(b); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0'));
  return `${h.slice(0, 4).join('')}-${h.slice(4, 6).join('')}-${h.slice(6, 8).join('')}-${h.slice(8, 10).join('')}-${h.slice(10, 16).join('')}`;
}

export function resolveActiveActor(actor = null) {
  const storeUser = globalThis.__TRUSS_AUTH_STORE__?.getState?.()?.user || null;
  let src = actor || storeUser;
  if (!src) { try { src = JSON.parse(globalThis.localStorage?.getItem?.('user') || 'null'); } catch { src = null; } }
  const orgId = Number(src?.org_id ?? src?.orgId), userId = Number(src?.user_id ?? src?.id ?? src?.userId);
  return Number.isInteger(orgId) && orgId > 0 && Number.isInteger(userId) && userId > 0 ? { orgId, userId, suspended: src?.org_aktif === false || storeUser?.org_aktif === false } : null;
}

export const readOutboxCount = () => { try { return Math.max(0, Number(globalThis.localStorage?.getItem?.(OUTBOX_COUNT_KEY)) || 0); } catch { return 0; } };
function writeOutboxCount(count) {
  const n = Math.max(0, Number(count) || 0);
  try { if (n > 0) globalThis.localStorage?.setItem?.(OUTBOX_COUNT_KEY, String(n)); else globalThis.localStorage?.removeItem?.(OUTBOX_COUNT_KEY); } catch { /* ignore */ }
  evtHost()?.dispatchEvent?.(new CustomEvent(OUTBOX_CHANGED_EVENT, { detail: { count: n } })); return n;
}
export function isOfflineQueueableError(err, nav = globalThis.navigator) {
  if (err && (err.code === 'ERR_CANCELED' || err.name === 'CanceledError' || err.name === 'AbortError' || err.__CANCEL__ === true)) return false;
  if (Number(err?.response?.status ?? (Number(err?.status) >= 100 ? err.status : 0)) >= 100) return false;
  return Boolean((nav && nav.onLine === false) || (err && (err instanceof TypeError || err.status === 0 || (!err.response && Boolean(err.request || NET_CODE_RE.test(String(err.code || '')) || NET_MSG_RE.test(String(err.message || '')))))));
}

async function toStoredFile(raw, kind) {
  const src = raw?.file || raw?.blob || (typeof Blob !== 'undefined' && raw instanceof Blob ? raw : null);
  let buf = raw?.buffer;
  if (!buf && src) buf = new Uint8Array(await src.arrayBuffer());
  else if (buf instanceof ArrayBuffer) buf = new Uint8Array(buf);
  else if (ArrayBuffer.isView(buf)) buf = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  if (!buf || !(buf.byteLength > 0)) return null;
  return {
    name: String(raw.name || src?.name || 'saha-ek.jpg').trim().slice(0, 180), type: String(raw.type || src?.type || 'image/jpeg').trim() || 'image/jpeg',
    size: buf.byteLength, buffer: buf, fieldName: String(raw.fieldName || 'file'), varlikTipi: String(raw.varlikTipi || (kind === 'FUEL' ? 'yakit' : 'zimmet')),
    uploadEndpointTemplate: String(raw.uploadEndpointTemplate || '/api/belgeler/yukleme-url'),
  };
}
async function normalizeAttachment(att, kind) {
  const list = !att ? [] : (Array.isArray(att) ? att : (Array.isArray(att.items) ? att.items : [att]));
  const built = (await Promise.all(list.filter(Boolean).map((x) => toStoredFile(x, kind)))).filter(Boolean);
  return !built.length ? null : (built.length === 1 ? built[0] : { ...built[0], extra: built.slice(1) });
}

function openDb(idb = globalThis.indexedDB) {
  if (!idb?.open) throw Object.assign(new Error('IndexedDB kullanılamıyor.'), { code: 'OUTBOX_UNAVAILABLE', status: 503 });
  return new Promise((resolve, reject) => {
    const req = idb.open(OUTBOX_DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(OUTBOX_STORE_NAME)) req.result.createObjectStore(OUTBOX_STORE_NAME, { keyPath: 'seq', autoIncrement: true }); };
    req.onsuccess = () => { req.result.onversionchange = () => { try { req.result.close(); } catch { /* ignore */ } }; resolve(req.result); };
    req.onerror = () => reject(req.error || new Error('OUTBOX_OPEN_FAILED'));
  });
}
async function runTx(mode, work) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE_NAME, mode), store = tx.objectStore(OUTBOX_STORE_NAME);
      let out, customErr = null;
      work(store, tx, (v) => { out = v; }, (e) => { customErr = e; try { tx.abort(); } catch { /* ignore */ } });
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(customErr || tx.error || new Error('OUTBOX_TX_ERROR'));
      tx.onabort = () => reject(customErr || tx.error || new Error('OUTBOX_TX_ABORTED'));
    });
  } finally { try { db.close(); } catch { /* ignore */ } }
}
function collectOwnRows(store, rows, actor) {
  const own = [];
  for (const r of (rows || [])) { if (actor && Number(r.orgId) === actor.orgId && Number(r.userId) === actor.userId) own.push(r); else store.delete(r.seq); }
  return own;
}
const putRecord = (next) => runTx('readwrite', (s) => s.put(next));

export async function enqueueFieldOutboxMutation(input, options = {}) {
  const actor = resolveActiveActor(options.actor);
  if (!actor) throw Object.assign(new Error('Aktif saha oturumu bulunamadı.'), { code: 'OUTBOX_AUTH_REQUIRED', status: 401 });
  if (actor.suspended) throw Object.assign(new Error('Kurum aboneliği salt-okunur askıya alınmıştır; çevrimdışı kuyruğa kayıt eklenemez.'), { code: 'TENANT_READ_ONLY_SUSPENDED', status: 403 });
  if (!VALID_KINDS.has(input?.kind)) throw Object.assign(new Error('Geçersiz saha kuyruk türü.'), { code: 'INVALID_OUTBOX_KIND', status: 400 });
  const attachment = await normalizeAttachment(input.attachment, input.kind);
  const record = {
    id: makeUuid(), orgId: actor.orgId, userId: actor.userId,
    idempotencyKey: IDEM_KEY_RE.test(String(input.idempotencyKey || '').trim()) ? String(input.idempotencyKey).trim() : makeUuid(),
    kind: input.kind, vehicleId: Number(input.vehicleId) || 0, vehicleLabel: String(input.vehicleLabel || `#${input.vehicleId || ''}`).trim(),
    endpoint: `/${String(input.endpoint || '').trim().replace(/^\/+/, '').replace(/^api\//, '')}`,
    payload: JSON.parse(JSON.stringify(input.payload ?? {})), attachment, remoteEntityId: null, uploadedAttachmentCount: 0,
    capturedAtMs: Number.isFinite(input.capturedAtMs) ? Number(input.capturedAtMs) : Date.now(),
    status: 'PENDING', attempts: 0, lastErrorCode: null, lastErrorMessage: null,
  };
  const newBytes = entryBytes(record);
  if (newBytes > MAX_OUTBOX_BYTES) throw quotaErr('Çevrimdışı ek dosya boyutu 10 MB sınırını aşıyor.');
  const saved = await runTx('readwrite', (store, _tx, done, fail) => {
    const g = store.getAll();
    g.onsuccess = () => {
      const own = collectOwnRows(store, g.result, actor);
      if (own.length >= MAX_OUTBOX_ITEMS || own.reduce((s, r) => s + entryBytes(r), 0) + newBytes > MAX_OUTBOX_BYTES) return fail(quotaErr('Çevrimdışı saha kuyruğu kotası doldu (maks. 50 kayıt / 10 MB).'));
      const addReq = store.add(record); addReq.onsuccess = () => done({ entry: { ...record, seq: addReq.result }, count: own.length + 1 });
    };
  });
  writeOutboxCount(saved.count);
  return saved.entry;
}

export async function listFieldOutboxEntries(options = {}) {
  const actor = resolveActiveActor(options.actor);
  if (!actor) { writeOutboxCount(0); return []; }
  const rows = await runTx('readwrite', (store, _tx, done) => { const g = store.getAll(); g.onsuccess = () => done(sortFifo(collectOwnRows(store, g.result, actor))); });
  writeOutboxCount(rows.length); return rows;
}
export async function removeFieldOutboxEntry(seq, options = {}) {
  const actor = resolveActiveActor(options.actor);
  const remaining = await runTx('readwrite', (store, _tx, done) => { store.delete(Number(seq)); const g = store.getAll(); g.onsuccess = () => done(collectOwnRows(store, g.result, actor).length); });
  writeOutboxCount(remaining); return { ok: true, remaining };
}
export async function purgeFieldOutbox(idb = globalThis.indexedDB) {
  writeOutboxCount(0);
  if (!idb?.deleteDatabase) return;
  await new Promise((r) => { try { const q = idb.deleteDatabase(OUTBOX_DB_NAME); q.onsuccess = r; q.onerror = r; q.onblocked = r; } catch { r(); } });
}

function resolveApiBase(overrideBase) {
  const raw = String(overrideBase || (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) || '').trim().replace(/\/+$/, '');
  return raw ? (raw.endsWith('/api') ? raw : `${raw}/api`) : (typeof import.meta !== 'undefined' && import.meta.env?.DEV ? 'http://localhost:5001/api' : '/api');
}
async function sendJson(fetchImpl, url, token, idemKey, body) {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(idemKey ? { 'Idempotency-Key': idemKey } : {}) };
  const resp = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
  return { status: resp.status, data: await resp.json().catch(() => ({})), replayed: resp.headers?.get?.('x-idempotent-replayed') === 'true' };
}
async function uploadAttachments(fetchImpl, apiBase, token, entry, entityId) {
  const files = [entry.attachment, ...(entry.attachment?.extra || [])].filter(Boolean);
  for (let i = Number(entry.uploadedAttachmentCount || 0); i < files.length; i += 1) {
    const f = files[i], bytes = f.buffer instanceof Uint8Array ? f.buffer : new Uint8Array(f.buffer);
    let belgeId = null;
    const drop = async () => { if (belgeId) await fetchImpl(`${apiBase}/belgeler/${belgeId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => null); };
    try {
      const pre = await sendJson(fetchImpl, `${apiBase}/belgeler/yukleme-url`, token, `${entry.idempotencyKey}:d${i}`, { arac_id: Number(entry.vehicleId), varlik_tipi: f.varlikTipi, varlik_id: Number(entityId), orijinal_ad: f.name, mime_tipi: f.type, boyut_bayt: bytes.byteLength });
      if (pre.status < 200 || pre.status >= 300) return { ok: false, status: pre.status, data: pre.data, uploadedIdx: i };
      belgeId = pre.data?.belge_id;
      let putUrl = pre.data?.yukleme?.url;
      if (typeof window !== 'undefined' && window.location?.origin && !(typeof import.meta !== 'undefined' && import.meta.env?.DEV) && String(putUrl || '').includes('/api/belgeler/local-nesne')) { const u = new URL(putUrl, window.location.origin); putUrl = `${u.pathname}${u.search}`; }
      const putRes = await fetchImpl(putUrl, { method: pre.data?.yukleme?.method || 'PUT', headers: pre.data?.yukleme?.headers || { 'Content-Type': f.type }, body: bytes });
      if (!putRes.ok) { await drop(); return { ok: false, status: putRes.status, data: { code: 'UPLOAD_PUT_FAILED', message: `Ek yükleme hatası (${putRes.status})` }, uploadedIdx: i }; }
      const bnd = await sendJson(fetchImpl, `${apiBase}/belgeler/${belgeId}/bagla`, token, `${entry.idempotencyKey}:b${i}`, { varlik_tipi: f.varlikTipi, varlik_id: Number(entityId) });
      if (bnd.status < 200 || bnd.status >= 300) { await drop(); return { ok: false, status: bnd.status, data: bnd.data, uploadedIdx: i }; }
    } catch (err) { await drop(); return { ok: false, status: 0, err, uploadedIdx: i }; }
  }
  return { ok: true, uploadedIdx: files.length };
}

let activeFlushPromise = null;
export function flushFieldOutbox(options = {}) {
  if (activeFlushPromise) return activeFlushPromise;
  const locks = options.locks !== undefined ? options.locks : globalThis.navigator?.locks, exec = () => executeFlushCore(options);
  activeFlushPromise = (typeof locks?.request === 'function' ? locks.request('truss_field_outbox_flush', { ifAvailable: true }, (lk) => (lk ? exec() : { ok: true, synced: 0, replayed: 0, conflicts: 0, remaining: readOutboxCount(), skipped: 'LOCK_HELD' })) : exec()).finally(() => { activeFlushPromise = null; });
  return activeFlushPromise;
}
async function executeFlushCore(options) {
  const actor = resolveActiveActor(options.actor), token = options.token ?? globalThis.localStorage?.getItem?.('token');
  if (!actor || !token) return { ok: false, synced: 0, replayed: 0, conflicts: 0, remaining: readOutboxCount(), haltedReason: 'NO_SESSION' };
  const fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis), apiBase = resolveApiBase(options.baseUrl);
  const entries = await listFieldOutboxEntries({ actor }), blocked = new Set(), scopes = new Set();
  let synced = 0, replayed = 0, conflicts = 0, haltedReason = null;
  for (const entry of entries) {
    if (entry.status === 'CONFLICT') { if (entry.vehicleId > 0) blocked.add(Number(entry.vehicleId)); conflicts += 1; continue; }
    if (entry.vehicleId > 0 && blocked.has(Number(entry.vehicleId))) continue;
    let entityId = entry.remoteEntityId, outcome = null;
    if (!entityId) {
      try {
        const r = await sendJson(fetchImpl, `${apiBase}${entry.endpoint}`, token, entry.idempotencyKey, entry.payload);
        if (r.status >= 200 && r.status < 300) {
          if (r.replayed) replayed += 1;
          entityId = Number(r.data?.id ?? r.data?.muayene_id ?? r.data?.yakit?.yakit_id ?? r.data?.yakit?.id ?? r.data?.muayene?.muayene_id ?? r.data?.okuma?.okuma_id ?? 1);
          if (entry.attachment) await putRecord({ ...entry, remoteEntityId: entityId });
        } else outcome = { status: r.status, data: r.data };
      } catch (err) { outcome = { status: 0, err }; }
    }
    if (!outcome && entry.attachment) {
      const up = await uploadAttachments(fetchImpl, apiBase, token, { ...entry, remoteEntityId: entityId }, entityId);
      if (!up.ok) { entry.remoteEntityId = entityId; entry.uploadedAttachmentCount = up.uploadedIdx; outcome = { status: up.status, data: up.data, err: up.err }; }
    }
    if (!outcome) { await removeFieldOutboxEntry(entry.seq, { actor }); synced += 1; scopes.add(entry.kind === 'METER' ? 'vehicle' : entry.kind === 'FUEL' ? 'movement' : 'handover'); continue; }
    const st = outcome.status, code = outcome.data?.code || (st === 0 ? 'OFFLINE_NETWORK_ERROR' : `HTTP_${st}`), msg = outcome.data?.message || outcome.data?.error || outcome.err?.message || 'Eşitleme hatası.';
    if (st === 401 || (st === 403 && code === 'ACCOUNT_DISABLED')) {
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('truss:auth-invalidated', { detail: { reason: st === 403 ? 'disabled' : 'expired' } }));
      haltedReason = st === 403 ? 'ACCOUNT_DISABLED' : 'UNAUTHORIZED'; break;
    }
    const patch = { ...entry, attempts: (entry.attempts || 0) + 1, lastErrorCode: code, lastErrorMessage: msg };
    if (st === 403 && code === 'TENANT_READ_ONLY_SUSPENDED') { await putRecord({ ...patch, status: 'PENDING', lastErrorCode: 'TENANT_READ_ONLY_SUSPENDED' }); haltedReason = 'TENANT_READ_ONLY_SUSPENDED'; break; }
    if (st === 0 || st === 408 || st === 429 || st >= 500 || (st === 409 && code === 'IDEMPOTENCY_KEY_IN_PROGRESS')) { await putRecord({ ...patch, status: 'PENDING' }); haltedReason = 'TRANSIENT_OR_OFFLINE'; break; }
    await putRecord({ ...patch, status: 'CONFLICT' }); conflicts += 1; if (entry.vehicleId > 0) blocked.add(Number(entry.vehicleId));
  }
  const left = (await listFieldOutboxEntries({ actor })).length;
  if (synced > 0) { const scope = scopes.size === 1 ? Array.from(scopes)[0] : 'ALL'; options.onScopeRefresh?.(scope); evtHost()?.dispatchEvent?.(new CustomEvent('truss:data-changed', { detail: { scope, source: 'offline-outbox', entity: scope === 'movement' ? 'yakit' : undefined, at: Date.now() } })); }
  return { ok: !haltedReason, synced, replayed, conflicts, remaining: left, haltedReason };
}
evtHost()?.addEventListener?.('truss:session-cleared', () => { purgeFieldOutbox(); });
