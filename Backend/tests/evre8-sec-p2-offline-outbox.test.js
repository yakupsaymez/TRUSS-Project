const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR } = require('../utils/dateUtils');
const { setTenantReadOnlyState, invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const { resetIdempotencyStore } = require('../middlewares/idempotencyGuard');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, purgeOrgsByIds,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);
const importEsm = (rel) => import(`data:text/javascript;base64,${fs.readFileSync(path.join(ROOT_DIR, rel)).toString('base64')}`);
const makeJpegBytes = (len = 24 * 1024) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
  Buffer.alloc(Math.max(0, len - 22), 0x42), Buffer.from([0xff, 0xd9]),
]);

function createMockIndexedDB() {
  const dbs = new Map();
  return {
    hasDb: (n) => dbs.has(n),
    deleteDatabase(name) {
      const req = { onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => { dbs.delete(name); req.onsuccess?.({}); });
      return req;
    },
    open(name) {
      const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        const isNew = !dbs.has(name);
        if (isNew) dbs.set(name, { seq: 0, stores: new Map() });
        const meta = dbs.get(name);
        const db = {
          objectStoreNames: { contains: (s) => meta.stores.has(s) },
          createObjectStore(s) { if (!meta.stores.has(s)) meta.stores.set(s, new Map()); return {}; },
          close() {},
          transaction(storeName) {
            const map = meta.stores.get(storeName);
            let aborted = false, pending = 0, scheduled = false;
            const check = () => { if (!scheduled) { scheduled = true; queueMicrotask(() => { scheduled = false; if (aborted) tx.onabort?.(); else if (pending === 0) tx.oncomplete?.(); }); } };
            const op = (fn) => {
              pending += 1;
              const r = { result: undefined, onsuccess: null, onerror: null };
              queueMicrotask(() => { try { if (!aborted) { r.result = fn(); r.onsuccess?.({ target: r }); } } finally { pending -= 1; check(); } });
              return r;
            };
            const store = {
              getAll: () => op(() => Array.from(map.values(), (x) => structuredClone(x))),
              add: (v) => op(() => { const k = ++meta.seq; map.set(k, structuredClone({ ...v, seq: k })); return k; }),
              put: (v) => op(() => { const k = Number(v.seq) || ++meta.seq; map.set(k, structuredClone({ ...v, seq: k })); return k; }),
              delete: (k) => op(() => { map.delete(Number(k)); }),
            };
            const tx = { error: null, oncomplete: null, onerror: null, onabort: null, abort() { aborted = true; }, objectStore: () => store };
            check();
            return tx;
          },
        };
        req.result = db;
        if (isNew) req.onupgradeneeded?.({ target: req });
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };
}

describe('EVRE 8 — PAKET 2 (SEC-P2): Şantiye/Maden IndexedDB Çevrimdışı Saha Kuyruğu', () => {
  let srv, beforeSnap, outbox, compressMod, mockIdb, tmpVaultDir, prevVaultDir;
  const trackedOrgIds = [];

  before(async () => {
    await runMigrations(pool);
    resetIdempotencyStore();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-secp2-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;
    mockIdb = createMockIndexedDB();
    const kv = new Map();
    globalThis.window = new EventTarget();
    globalThis.indexedDB = mockIdb;
    globalThis.localStorage = { getItem: (k) => (kv.has(k) ? kv.get(k) : null), setItem: (k, v) => kv.set(String(k), String(v)), removeItem: (k) => kv.delete(String(k)), clear: () => kv.clear() };
    [outbox, compressMod] = await Promise.all([importEsm('Frontend/src/services/offlineFieldOutbox.js'), importEsm('Frontend/src/utils/compressFieldImage.js')]);
    srv = await startTestServer();
  });

  after(async () => {
    delete globalThis.window; delete globalThis.indexedDB; delete globalThis.localStorage;
    resetIdempotencyStore(); resetAllRateLimiters(); stopAllRateLimiterCleanups();
    if (prevVaultDir === undefined) delete process.env.DOC_VAULT_LOCAL_DIR; else process.env.DOC_VAULT_LOCAL_DIR = prevVaultDir;
    if (tmpVaultDir && fs.existsSync(tmpVaultDir)) fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    if (srv) await srv.close();
    await purgeOrgsByIds(trackedOrgIds);
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Çevrimdışı yakalama, sıkıştırılmış ek dosya ve kronolojik (FIFO) PG16 eşitlemesi (0 adet 422)', async () => {
    await outbox.purgeFieldOutbox();
    assert.equal(outbox.isOfflineQueueableError(new TypeError('Failed to fetch'), { onLine: true }), true);
    assert.equal(outbox.isOfflineQueueableError({ status: 0 }, { onLine: false }), true);
    for (const st of [400, 401, 403, 409, 422, 429, 500, 502, 503]) assert.equal(outbox.isOfflineQueueableError({ response: { status: st } }, { onLine: false }), false);
    assert.equal(outbox.isOfflineQueueableError({ name: 'AbortError' }, { onLine: false }), false);

    const org = await createTestOrg('secp2Fifo'); trackedOrgIds.push(org.org_id);
    const [adm, drv] = [await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'secp2Adm' }), await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'secp2Drv', yetkiler: { yakit: true } })];
    const [tokAdm, tokDrv] = [(await loginUser(srv.baseUrl, adm.email)).body.token, (await loginUser(srv.baseUrl, drv.email)).body.token];
    const aracId = (await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdm, body: { plaka: '34 SECP 301', marka: 'Volvo', model: 'FMX 500', yil: 2025, sayac_tipi: 'KM', guncel_km: 20000 } })).body.arac.arac_id;
    const atamaId = (await requestJson(srv.baseUrl, '/api/admin/assign', { method: 'POST', token: tokAdm, body: { arac_id: aracId, sofor_user_id: drv.user_id } })).body.assignment.atama_id;

    globalThis.localStorage.setItem('token', tokDrv);
    globalThis.localStorage.setItem('user', JSON.stringify({ user_id: drv.user_id, org_id: org.org_id, role: 'DRIVER' }));
    const today = bugunTR();
    const receiptFile = await compressMod.compressFieldImage(new File([makeJpegBytes(32 * 1024)], 'yakit-fis.jpg', { type: 'image/jpeg' }));
    const inspectPhoto = await compressMod.compressFieldImage(new File([makeJpegBytes(28 * 1024)], 'zimmet-saha.jpg', { type: 'image/jpeg' }));

    await outbox.enqueueFieldOutboxMutation({ kind: 'METER', vehicleId: aracId, vehicleLabel: '34 SECP 301', endpoint: `/araclar/${aracId}/sayac`, payload: { sayac_degeri: 20150, okuma_tarihi: today }, capturedAtMs: 1000 });
    await outbox.enqueueFieldOutboxMutation({ kind: 'METER', vehicleId: aracId, vehicleLabel: '34 SECP 301', endpoint: `/araclar/${aracId}/sayac`, payload: { sayac_degeri: 20300, okuma_tarihi: today }, capturedAtMs: 2000 });
    await outbox.enqueueFieldOutboxMutation({ kind: 'FUEL', vehicleId: aracId, vehicleLabel: '34 SECP 301', endpoint: '/yakitlar', payload: { arac_id: aracId, tarih: today, litre: 115, tutar: 5100, km: 20450, yakit_tipi: 'Motorin (EuroDiesel)' }, attachment: { file: receiptFile, name: receiptFile.name, type: receiptFile.type, varlikTipi: 'yakit' }, capturedAtMs: 3000 });
    await outbox.enqueueFieldOutboxMutation({ kind: 'INSPECTION', vehicleId: aracId, vehicleLabel: '34 SECP 301', endpoint: `/zimmetler/${atamaId}/muayeneler`, payload: { muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: today, sayac_degeri: 20500, fren_durumu: 'KRITIK', otomatik_is_emri: true }, attachment: { file: inspectPhoto, name: inspectPhoto.name, type: inspectPhoto.type, varlikTipi: 'zimmet' }, capturedAtMs: 4000 });
    assert.equal(outbox.readOutboxCount(), 4);
    assert.equal((await outbox.flushFieldOutbox({ baseUrl: srv.baseUrl, locks: { request: async (_n, _o, cb) => cb(null) } })).skipped, 'LOCK_HELD');

    let refreshedScope = null;
    const syncRes = await outbox.flushFieldOutbox({ baseUrl: srv.baseUrl, onScopeRefresh: (s) => { refreshedScope = s; } });
    assert.deepEqual([syncRes.ok, syncRes.synced, syncRes.conflicts, syncRes.remaining, refreshedScope], [true, 4, 0, 0, 'ALL']);
    assert.equal(Number((await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [aracId])).rows[0].guncel_km), 20500);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM yakitlar WHERE arac_id = $1', [aracId])).rows[0].c, 1);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM zimmet_muayeneleri WHERE arac_id = $1', [aracId])).rows[0].c, 1);
    assert.equal((await pool.query(`SELECT COUNT(*)::int AS c FROM belge_kasasi WHERE arac_id = $1 AND durum = 'aktif'`, [aracId])).rows[0].c, 2);
  });

  it('2) Kalıcı Idempotency-Key tekrar koruması: yanıt yolda kopsa bile X-Idempotent-Replayed ve tek satır', async () => {
    await outbox.purgeFieldOutbox();
    const org = await createTestOrg('secp2Idem'); trackedOrgIds.push(org.org_id);
    const adm = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'secp2IdemA' });
    const tokAdm = (await loginUser(srv.baseUrl, adm.email)).body.token;
    const aracId = (await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdm, body: { plaka: '34 SECP 302', marka: 'MAN', model: 'TGS', yil: 2024, sayac_tipi: 'KM', guncel_km: 15000 } })).body.arac.arac_id;
    globalThis.localStorage.setItem('token', tokAdm);
    globalThis.localStorage.setItem('user', JSON.stringify({ user_id: adm.user_id, org_id: org.org_id, role: 'SYSTEM_ADMIN' }));

    const entry = await outbox.enqueueFieldOutboxMutation({ kind: 'FUEL', vehicleId: aracId, vehicleLabel: '34 SECP 302', endpoint: '/yakitlar', payload: { arac_id: aracId, tarih: bugunTR(), litre: 80, tutar: 3600, km: 15200 } });
    const firstTry = await outbox.flushFieldOutbox({ baseUrl: srv.baseUrl, fetchImpl: async (u, i) => { await fetch(u, i); throw new TypeError('socket hang up'); } });
    assert.deepEqual([firstTry.ok, firstTry.synced, firstTry.remaining, firstTry.haltedReason], [false, 0, 1, 'TRANSIENT_OR_OFFLINE']);
    assert.equal((await outbox.listFieldOutboxEntries())[0].idempotencyKey, entry.idempotencyKey);

    const secondTry = await outbox.flushFieldOutbox({ baseUrl: srv.baseUrl });
    assert.deepEqual([secondTry.ok, secondTry.synced, secondTry.replayed, secondTry.remaining], [true, 1, 1, 0]);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM yakitlar WHERE arac_id = $1', [aracId])).rows[0].c, 1);
  });

  it('3) Aynı araç 422 çakışma izolasyonu ve 403 TENANT_READ_ONLY_SUSPENDED veri koruma kalkanı', async () => {
    await outbox.purgeFieldOutbox();
    const org = await createTestOrg('secp2Conf'); trackedOrgIds.push(org.org_id);
    const adm = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'secp2ConfA' });
    const tokAdm = (await loginUser(srv.baseUrl, adm.email)).body.token;
    const v1 = (await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdm, body: { plaka: '34 SECP 303', marka: 'Ford', model: 'Cargo', yil: 2024, sayac_tipi: 'KM', guncel_km: 30000 } })).body.arac.arac_id;
    const v2 = (await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdm, body: { plaka: '34 SECP 304', marka: 'Isuzu', model: 'NLR', yil: 2024, sayac_tipi: 'KM', guncel_km: 10000 } })).body.arac.arac_id;
    globalThis.localStorage.setItem('token', tokAdm);
    globalThis.localStorage.setItem('user', JSON.stringify({ user_id: adm.user_id, org_id: org.org_id, role: 'SYSTEM_ADMIN' }));
    const today = bugunTR();

    const stale = await outbox.enqueueFieldOutboxMutation({ kind: 'METER', vehicleId: v1, endpoint: `/araclar/${v1}/sayac`, payload: { sayac_degeri: 30100, okuma_tarihi: today }, capturedAtMs: 10 });
    await outbox.enqueueFieldOutboxMutation({ kind: 'METER', vehicleId: v1, endpoint: `/araclar/${v1}/sayac`, payload: { sayac_degeri: 30700, okuma_tarihi: today }, capturedAtMs: 20 });
    await outbox.enqueueFieldOutboxMutation({ kind: 'METER', vehicleId: v2, endpoint: `/araclar/${v2}/sayac`, payload: { sayac_degeri: 10300, okuma_tarihi: today }, capturedAtMs: 30 });
    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${v1}/sayac`, { method: 'POST', token: tokAdm, body: { sayac_degeri: 30500, okuma_tarihi: today } })).status, 201);

    const r1 = await outbox.flushFieldOutbox({ baseUrl: srv.baseUrl });
    assert.deepEqual([r1.synced, r1.conflicts, r1.remaining], [1, 1, 2]);
    const queued = await outbox.listFieldOutboxEntries();
    assert.deepEqual([queued[0].status, queued[0].lastErrorCode, queued[1].status, queued[1].attempts], ['CONFLICT', 'SAYAC_KRONOLOJI_IHLALI', 'PENDING', 0]);
    assert.equal(Number((await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [v2])).rows[0].guncel_km), 10300);

    await outbox.removeFieldOutboxEntry(stale.seq);
    const r2 = await outbox.flushFieldOutbox({ baseUrl: srv.baseUrl });
    assert.deepEqual([r2.synced, r2.remaining, Number((await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [v1])).rows[0].guncel_km)], [1, 0, 30700]);

    await setTenantReadOnlyState({ orgId: org.org_id, suspended: true, reason: 'SEC-P2 askı testi', actorLabel: 'sec-p2' }, pool);
    invalidateTenantReadOnlyCache(org.org_id);
    await outbox.enqueueFieldOutboxMutation({ kind: 'METER', vehicleId: v2, endpoint: `/araclar/${v2}/sayac`, payload: { sayac_degeri: 10400, okuma_tarihi: today } });
    const suspRes = await outbox.flushFieldOutbox({ baseUrl: srv.baseUrl });
    assert.deepEqual([suspRes.ok, suspRes.synced, suspRes.remaining, suspRes.haltedReason], [false, 0, 1, 'TENANT_READ_ONLY_SUSPENDED']);
    assert.deepEqual([(await outbox.listFieldOutboxEntries())[0].status, (await outbox.listFieldOutboxEntries())[0].lastErrorCode], ['PENDING', 'TENANT_READ_ONLY_SUSPENDED']);
    await setTenantReadOnlyState({ orgId: org.org_id, suspended: false, actorLabel: 'sec-p2' }, pool);
    invalidateTenantReadOnlyCache(org.org_id);
  });

  it('4) MODEL 3 oturum temizliği (truss:session-cleared), 50 öğe / 10 MB kota ve op <= 188.5 KB paket bütçesi', async () => {
    await outbox.purgeFieldOutbox();
    globalThis.localStorage.setItem('user', JSON.stringify({ user_id: 91, org_id: 71 }));
    for (let i = 0; i < outbox.MAX_OUTBOX_ITEMS; i += 1) await outbox.enqueueFieldOutboxMutation({ kind: 'METER', vehicleId: 1, endpoint: '/araclar/1/sayac', payload: { sayac_degeri: 100 + i, okuma_tarihi: '2026-12-01' }, capturedAtMs: i });
    await assert.rejects(() => outbox.enqueueFieldOutboxMutation({ kind: 'METER', vehicleId: 1, endpoint: '/araclar/1/sayac', payload: { sayac_degeri: 999 } }), { code: 'OUTBOX_QUOTA_EXCEEDED' });
    assert.equal((await outbox.listFieldOutboxEntries({ actor: { user_id: 92, org_id: 72 } })).length, 0);

    await outbox.enqueueFieldOutboxMutation({ kind: 'FUEL', vehicleId: 1, endpoint: '/yakitlar', payload: { litre: 10 }, attachment: { name: 'a.jpg', type: 'image/jpeg', buffer: new Uint8Array(6 * 1024 * 1024) } });
    await assert.rejects(() => outbox.enqueueFieldOutboxMutation({ kind: 'FUEL', vehicleId: 1, endpoint: '/yakitlar', payload: { litre: 10 }, attachment: { name: 'b.jpg', type: 'image/jpeg', buffer: new Uint8Array(5 * 1024 * 1024) } }), { code: 'OUTBOX_QUOTA_EXCEEDED' });

    globalThis.window.dispatchEvent(new CustomEvent('truss:session-cleared', { detail: { reason: 'logout' } }));
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual([outbox.readOutboxCount(), globalThis.localStorage.getItem('truss_outbox_count'), mockIdb.hasDb(outbox.OUTBOX_DB_NAME)], [0, null, false]);

    for (const [rel, maxL] of [['Frontend/src/services/offlineFieldOutbox.js', 215], ['Frontend/src/dashboard/components/drawers/OfflineOutboxDrawer.jsx', 185], ['Backend/tests/evre8-sec-p2-offline-outbox.test.js', 225]]) {
      const l = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(l > 0 && l <= maxL, `${rel}: ${l}L > ${maxL}L`);
    }
    for (const coreRel of ['Frontend/src/services/api.js', 'Frontend/src/dashboard/shell/Shell.jsx', 'Frontend/src/dashboard/shell/TopBar.jsx']) {
      assert.equal(fs.readFileSync(path.join(ROOT_DIR, coreRel), 'utf8').includes('offlineFieldOutbox'), false);
    }
    const distDir = path.join(ROOT_DIR, 'Frontend/dist');
    if (!fs.existsSync(path.join(distDir, 'assets'))) execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'pipe' });
    const chunkRes = (await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href)).auditDistChunks(distDir);
    assert.ok(chunkRes.status === 'PASS' && chunkRes.maxOperationalChunkKb <= 188.5 && chunkRes.violations.length === 0);
  });
});
