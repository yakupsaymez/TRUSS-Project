const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const express = require('express');
const { runMigrations } = require('../scripts/migrate');
const withTransaction = require('../utils/withTransaction');
const { setTenantReadOnlyStateTx, invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const {
  MAX_IDEMPOTENCY_KEYS, IDEMPOTENCY_TTL_MS, IN_FLIGHT_STALE_MS, MAX_CACHED_BODY_BYTES,
  createIdempotencyGuard, resetIdempotencyStore, getIdempotencyStats,
} = require('../middlewares/idempotencyGuard');
const {
  pool, startTestServer, createTestOrg, createTestUser, loginUser,
  takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);
const loadEsm = (rel) => import(pathToFileURL(path.join(ROOT_DIR, rel)).href);

async function sendMut(baseUrl, reqPath, { method = 'POST', token = null, idemKey = undefined, body = undefined } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (idemKey !== undefined) headers['Idempotency-Key'] = idemKey;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${reqPath}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, headers: res.headers, body: json };
}

describe('EVRE 6 / FAZ 4 (OPS-P4C — DIŞ-KALKAN-7): Zayıf Mobil 3G/4G Sıfır-Şema Idempotency-Key Mükerrer Mutasyon Kalkanı', () => {
  let srv = null;
  let beforeSnap = null;
  let orgA = null;
  let orgB = null;
  let tokenA = null;
  let tokenB = null;
  let aracAId = null;
  let aracBId = null;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    resetIdempotencyStore();
    invalidateTenantReadOnlyCache();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    const fullPerms = { yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true };
    orgA = await createTestOrg('p4c_orga');
    orgB = await createTestOrg('p4c_orgb');
    const adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'p4cAdmA', yetkiler: fullPerms });
    const adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'p4cAdmB', yetkiler: fullPerms });
    tokenA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokenB = (await loginUser(srv.baseUrl, adminB.email)).body.token;

    const vA = await sendMut(srv.baseUrl, '/api/araclar/ekle', { token: tokenA, body: { plaka: '34 P4C 101', marka: 'Mercedes-Benz', model: 'Actros', yil: 2024, guncel_km: 10000, sayac_tipi: 'KM' } });
    const vB = await sendMut(srv.baseUrl, '/api/araclar/ekle', { token: tokenB, body: { plaka: '06 P4C 202', marka: 'Volvo', model: 'FH16', yil: 2024, guncel_km: 20000, sayac_tipi: 'KM' } });
    assert.deepEqual([vA.status, vB.status], [201, 201]);
    aracAId = vA.body.arac?.arac_id || vA.body.arac_id;
    aracBId = vB.body.arac?.arac_id || vB.body.arac_id;
  });

  beforeEach(() => { resetAllRateLimiters(); resetIdempotencyStore(); invalidateTenantReadOnlyCache(); });

  after(async () => {
    resetIdempotencyStore();
    invalidateTenantReadOnlyCache();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    if (srv) await srv.close();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Tekrar Oynatma (Replay), X-Idempotent-Replayed Başlığı, Kanonik JSON Sırası, CORS ve PG16 Sıfır Çift Satır Kanıtı', async () => {
    assert.deepEqual([MAX_IDEMPOTENCY_KEYS, IDEMPOTENCY_TTL_MS, IN_FLIGHT_STALE_MS, MAX_CACHED_BODY_BYTES], [25000, 900000, 60000, 65536]);

    const corsOpt = await fetch(`${srv.baseUrl}/api/yakitlar`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization,Content-Type,Idempotency-Key' },
    });
    assert.ok((corsOpt.headers.get('access-control-allow-headers') || '').toLowerCase().includes('idempotency-key'));

    const firstRes = await sendMut(srv.baseUrl, '/api/yakitlar', {
      token: tokenA, idemKey: 'idem-test-replay-0001',
      body: { arac_id: aracAId, yakit_tipi: 'Dizel', tarih: '2026-11-30', litre: 50, tutar: 2150, km: 10200, istasyon: 'OPET Gebze' },
    });
    assert.deepEqual([firstRes.status, firstRes.headers.get('x-idempotent-replayed')], [201, 'false']);
    assert.ok((firstRes.headers.get('access-control-expose-headers') || '').toLowerCase().includes('x-idempotent-replayed'));

    const firstId = firstRes.body.yakit?.yakit_id || firstRes.body.yakit_id;
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM yakitlar WHERE arac_id = $1 AND km = 10200', [aracAId])).rows[0].c, 1);

    const replayRes = await sendMut(srv.baseUrl, '/api/yakitlar', {
      token: tokenA, idemKey: 'idem-test-replay-0001',
      body: { km: 10200, istasyon: 'OPET Gebze', tutar: 2150, litre: 50, tarih: '2026-11-30', yakit_tipi: 'Dizel', arac_id: aracAId },
    });
    assert.deepEqual([replayRes.status, replayRes.headers.get('x-idempotent-replayed'), replayRes.body.yakit?.yakit_id || replayRes.body.yakit_id], [201, 'true', firstId]);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM yakitlar WHERE arac_id = $1 AND km = 10200', [aracAId])).rows[0].c, 1);
    assert.equal(getIdempotencyStats().replayedCount, 1);
  });

  it('2) 422 Yük Uyuşmazlığı, 400 Bozuk Anahtar, Promise.all Yarışı, MODEL-3 Kiracı Duvarı, 4xx Zehirlenmeme ve 403 Askı Önceliği', async () => {
    const sharedKey = 'idem-test-conflict-0002';
    const okFirst = await sendMut(srv.baseUrl, '/api/yakitlar', {
      token: tokenA, idemKey: sharedKey, body: { arac_id: aracAId, yakit_tipi: 'Dizel', tarih: '2026-11-30', litre: 40, tutar: 1800, km: 10400 },
    });
    assert.equal(okFirst.status, 201);

    const mismatch = await sendMut(srv.baseUrl, '/api/yakitlar', {
      token: tokenA, idemKey: sharedKey, body: { arac_id: aracAId, yakit_tipi: 'Dizel', tarih: '2026-11-30', litre: 99, tutar: 4400, km: 10400 },
    });
    assert.deepEqual([mismatch.status, mismatch.body.code], [422, 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH']);

    for (const badKey of ['kisa', 'bosluk var 1234', 'ozel!karakter#1234', 'x'.repeat(129)]) {
      const badRes = await sendMut(srv.baseUrl, '/api/yakitlar', { token: tokenA, idemKey: badKey, body: { arac_id: aracAId } });
      assert.deepEqual([badRes.status, badRes.body.code], [400, 'INVALID_IDEMPOTENCY_KEY']);
    }

    const orgBRes = await sendMut(srv.baseUrl, '/api/yakitlar', {
      token: tokenB, idemKey: sharedKey, body: { arac_id: aracBId, yakit_tipi: 'Dizel', tarih: '2026-11-30', litre: 60, tutar: 2700, km: 20300 },
    });
    assert.deepEqual([orgBRes.status, orgBRes.headers.get('x-idempotent-replayed')], [201, 'false']);
    assert.notEqual(orgBRes.body.yakit?.yakit_id || orgBRes.body.yakit_id, okFirst.body.yakit?.yakit_id || okFirst.body.yakit_id);

    const raceKey = 'idem-test-race-parallel-03';
    const raceBody = { arac_id: aracAId, yakit_tipi: 'Dizel', tarih: '2026-11-30', litre: 48, tutar: 2100, km: 10650 };
    const [r1, r2] = await Promise.all([
      sendMut(srv.baseUrl, '/api/yakitlar', { token: tokenA, idemKey: raceKey, body: raceBody }),
      sendMut(srv.baseUrl, '/api/yakitlar', { token: tokenA, idemKey: raceKey, body: raceBody }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.ok((statuses[0] === 201 && statuses[1] === 409) || (statuses[0] === 201 && statuses[1] === 201));
    if (r1.status === 409 || r2.status === 409) {
      const cResp = r1.status === 409 ? r1 : r2;
      assert.deepEqual([cResp.body.code, cResp.headers.get('retry-after')], ['IDEMPOTENCY_KEY_IN_PROGRESS', '1']);
    }
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM yakitlar WHERE arac_id = $1 AND km = 10650', [aracAId])).rows[0].c, 1);

    const unpoisonKey = 'idem-test-422-unpoison-04';
    assert.equal((await sendMut(srv.baseUrl, '/api/yakitlar', { token: tokenA, idemKey: unpoisonKey, body: { arac_id: aracAId, yakit_tipi: 'Dizel', tarih: '2026-11-30', litre: 30, tutar: 1300, km: 500 } })).status, 422);
    assert.equal((await sendMut(srv.baseUrl, '/api/yakitlar', { token: tokenA, idemKey: unpoisonKey, body: { arac_id: aracAId, yakit_tipi: 'Dizel', tarih: '2026-11-30', litre: 30, tutar: 1300, km: 10800 } })).status, 201);

    await withTransaction((c) => setTenantReadOnlyStateTx(c, { orgId: orgA.org_id, suspended: true, reason: 'P4C test askısı' }));
    try {
      const blocked = await sendMut(srv.baseUrl, '/api/yakitlar', { token: tokenA, idemKey: sharedKey, body: { arac_id: aracAId, yakit_tipi: 'Dizel', tarih: '2026-11-30', litre: 40, tutar: 1800, km: 10400 } });
      assert.deepEqual([blocked.status, blocked.body.code], [403, 'TENANT_READ_ONLY_SUSPENDED']);
    } finally {
      await withTransaction((c) => setTenantReadOnlyStateTx(c, { orgId: orgA.org_id, suspended: false }));
    }
  });

  it('3) İstemci idempotencyClient.js 3G/4G Kurtarma, AbortError İptal Koruması, FIFO/TTL/64KB Sınırları ve Satır Tavanları', async () => {
    const { createIdempotencyCoordinator, isTransientMutationError } = await loadEsm('Frontend/src/services/idempotencyClient.js');
    let clock = 1_000_000;
    let seq = 0;
    const coord = createIdempotencyCoordinator({ recoveryWindowMs: 8000, retryDelayMs: 220, uuidFn: () => `uuid-seq-000${++seq}`, nowFn: () => clock });

    assert.equal(coord.acquireKey({ method: 'GET', url: '/yakitlar' }), null);
    assert.equal(coord.acquireKey({ method: 'POST', url: '/auth/login', data: { email: 'a@b.c' } }), null);
    assert.equal(coord.acquireKey({ method: 'POST', url: '/iletisim', data: { mesaj: 'merhaba' } }), null);
    assert.equal(coord.acquireKey({ method: 'PUT', url: '/belgeler/yukle', data: new Uint8Array([1, 2, 3]) }), null);
    assert.equal(coord.acquireKey({ method: 'POST', url: '/yakitlar', headers: { 'Idempotency-Key': 'acik-anahtar-123' }, data: { a: 1 } }), 'acik-anahtar-123');

    const req1 = { method: 'POST', url: '/yakitlar', data: { arac_id: 1, litre: 40 } };
    assert.equal(coord.acquireKey(req1), 'uuid-seq-0001');
    const netErr = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
    assert.deepEqual([
      isTransientMutationError(netErr),
      isTransientMutationError({ response: { status: 503 } }),
      isTransientMutationError({ response: { status: 422 } }),
      isTransientMutationError(Object.assign(new Error('canceled'), { name: 'AbortError', code: 'ERR_CANCELED' })),
    ], [true, true, false, false]);

    coord.settleError(req1, netErr);
    clock += 3000;
    const req1Retry = { method: 'POST', url: '/yakitlar', data: { litre: 40, arac_id: 1 } };
    assert.equal(coord.acquireKey(req1Retry), 'uuid-seq-0001');
    coord.settleSuccess(req1Retry);
    assert.equal(coord.acquireKey({ method: 'POST', url: '/yakitlar', data: { arac_id: 1, litre: 40 } }), 'uuid-seq-0002');

    const miniGuard = createIdempotencyGuard({ maxKeys: 2, ttlMs: 1000, inFlightStaleMs: 500, maxCachedBodyBytes: 64 });
    const miniApp = express();
    miniApp.use(express.json(), (req, _res, next) => { req.user = { id: 1, org_id: 1 }; next(); }, miniGuard);
    miniApp.post('/api/echo', (req, res) => res.status(201).json({ echo: req.body.v }));
    const s = await new Promise((r) => { const srv2 = miniApp.listen(0, '127.0.0.1', () => r(srv2)); });
    try {
      const u = `http://127.0.0.1:${s.address().port}`;
      for (const k of ['key-fifo-0001', 'key-fifo-0002', 'key-fifo-0003']) await sendMut(u, '/api/echo', { idemKey: k, body: { v: k } });
      assert.deepEqual([miniGuard.stats().size, miniGuard.stats().evictedKeys], [2, 1]);
      const over1 = await sendMut(u, '/api/echo', { idemKey: 'key-oversize-04', body: { v: 'z'.repeat(120) } });
      const over2 = await sendMut(u, '/api/echo', { idemKey: 'key-oversize-04', body: { v: 'z'.repeat(120) } });
      assert.deepEqual([over1.headers.get('x-idempotent-replayed'), over2.headers.get('x-idempotent-replayed'), miniGuard.stats().size], ['false', 'false', 1]);
    } finally {
      await new Promise((r) => s.close(r));
    }

    for (const [rel, maxL] of [
      ['Backend/middlewares/idempotencyGuard.js', 195], ['Backend/server.js', 220],
      ['Frontend/src/services/idempotencyClient.js', 95], ['Frontend/src/services/api.js', 160],
      ['docs/ops/PRODUCTION_RUNBOOK.md', 175], ['Backend/tests/evre6-ops-p4c-idempotency.test.js', 225],
    ]) assert.ok(countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8')) <= maxL, `${rel} > ${maxL}`);
  });
});
