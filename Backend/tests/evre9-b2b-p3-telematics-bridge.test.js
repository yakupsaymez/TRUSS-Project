const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR } = require('../utils/dateUtils');
const emailService = require('../services/emailService');
const { setTenantReadOnlyState, invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const { deriveTenantTelematicsSecret, signTelematicsWebhookPayload } = require('../services/telematicsIngestService');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

async function postSignedWebhook(baseUrl, orgId, rawBodyString, { secret, tsSec = Math.floor(Date.now() / 1000), sigOverride = null } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Truss-Timestamp': String(tsSec) };
  headers['X-Truss-Signature'] = sigOverride ?? signTelematicsWebhookPayload({ secret, timestampSec: tsSec, rawBodyString });
  const res = await fetch(`${baseUrl}/api/telematik/webhook/${orgId}`, { method: 'POST', headers, body: rawBodyString });
  return { status: res.status, body: await res.json() };
}

describe('EVRE 9 — PAKET 3 (B2B-P3: Salt-Yazılım Telematik & GPS Köprüsü — Arvento / Trio Mobil / Mobiliz + İmzalı Webhook)', () => {
  let srv, beforeSnap, orgA, orgB, adminA, fmA, drvA;
  let tokAdminA, tokFmA, tokDrvA;
  let vKmId, vParkedId, vSmhId, vArsivId;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    orgA = await createTestOrg('e9B2bP3A');
    orgB = await createTestOrg('e9B2bP3B');
    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'p3Adm', yetkiler: { envanter: true, bakim: true, yakit: true, finans: true } });
    fmA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p3Fm', yetkiler: { envanter: true, bakim: true, yakit: true } });
    drvA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p3Drv' });

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmA = (await loginUser(srv.baseUrl, fmA.email)).body.token;
    tokDrvA = (await loginUser(srv.baseUrl, drvA.email)).body.token;

    const ins = await pool.query(
      `INSERT INTO araclar (plaka, marka, model, yil, guncel_km, guncel_calisma_saati, sayac_tipi, son_enlem, son_boylam, son_konum_adi, arsivlendi_mi, org_id)
       VALUES ('34 TEL 101', 'Mercedes-Benz', 'Actros', 2025, 50000, 0, 'KM', NULL, NULL, NULL, FALSE, $1),
              ('34 TEL 102', 'Ford', 'F-Max', 2024, 82000, 0, 'KM', 39.920000, 32.850000, 'Eski Park', FALSE, $1),
              ('06 TEL 201', 'Caterpillar', '320 GC', 2025, 0, 1420.5, 'SMH', NULL, NULL, NULL, FALSE, $1),
              ('16 TEL 404', 'MAN', 'TGX', 2021, 120000, 0, 'KM', NULL, NULL, NULL, TRUE, $1) RETURNING arac_id`,
      [orgA.org_id]
    );
    [vKmId, vParkedId, vSmhId, vArsivId] = ins.rows.map((r) => r.arac_id);
  });

  after(async () => {
    invalidateTenantReadOnlyCache();
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Arvento (CSV + ters kronoloji), Trio Mobil & Mobiliz (KM + SMH <= 99999.9 + GPS) gerçek PG16 senkronizasyonu', async () => {
    const tEarly = new Date(Date.now() - 120_000).toISOString(), tLate = new Date(Date.now() - 30_000).toISOString();
    const arventoCsv = [
      'CihazNo;Plaka;ToplamKm;CalismaSaati;Enlem;Boylam;TarihSaat;Adres',
      `ARV-77;34 TEL 101;50.450;;41,015137;28,979530;${tLate};İkitelli OSB`,
      `ARV-77;34 tel 101;50200;;41.010000;28.970000;${tEarly};Mahmutbey Gişeler`,
    ].join('\n');

    const rArv = await requestJson(srv.baseUrl, '/api/telematik/ingest', { method: 'POST', token: tokFmA, body: { provider: 'AUTO', csvText: arventoCsv } });
    assert.deepEqual([rArv.status, rArv.body.detectedProvider, rArv.body.totalReceived, rArv.body.updatedCount], [200, 'ARVENTO', 2, 2]);

    const rTrio = await requestJson(srv.baseUrl, '/api/telematik/ingest', {
      method: 'POST', token: tokAdminA,
      body: { vehicles: [{ vehiclePlate: '34-tel-101', odometerKm: 50800, latitude: 40.8021, longitude: 29.4307, geofence: 'Gebze Trio Üssü', timestamp: bugunTR() }] },
    });
    assert.deepEqual([rTrio.status, rTrio.body.detectedProvider, rTrio.body.updatedCount], [200, 'TRIO_MOBIL', 1]);

    const rMob = await requestJson(srv.baseUrl, '/api/telematik/ingest', {
      method: 'POST', token: tokAdminA,
      body: { records: [{ plaka: '6 tel 201', motorSaati: 1435.8, koordinatLat: 39.9334, koordinatLon: 32.8597, konumAdi: 'Ankara Mobiliz Saha' }] },
    });
    assert.deepEqual([rMob.status, rMob.body.detectedProvider, rMob.body.updatedCount], [200, 'MOBILIZ', 1]);

    const dbRows = (await pool.query('SELECT arac_id, guncel_km, guncel_calisma_saati, son_enlem, son_boylam, son_konum_adi FROM araclar WHERE arac_id = ANY($1::int[]) ORDER BY arac_id', [[vKmId, vSmhId]])).rows;
    assert.deepEqual([Number(dbRows[0].guncel_km), Number(dbRows[0].son_enlem), Number(dbRows[0].son_boylam), dbRows[0].son_konum_adi], [50800, 40.8021, 29.4307, 'Gebze Trio Üssü']);
    assert.deepEqual([Number(dbRows[1].guncel_calisma_saati), Number(dbRows[1].son_enlem), dbRows[1].son_konum_adi], [1435.8, 39.9334, 'Ankara Mobiliz Saha']);

    const logs = (await pool.query('SELECT sayac_tipi, sayac_degeri, kaynak, notlar FROM sayac_okumalari WHERE arac_id = ANY($1::int[]) ORDER BY okuma_id', [[vKmId, vSmhId]])).rows;
    assert.equal(logs.length, 4);
    assert.ok(logs.every((l) => l.kaynak === 'MANUEL'));
    assert.match(logs[0].notlar, /^\[TELEMATIK:ARVENTO\]/);
    assert.match(logs[3].notlar, /^\[TELEMATIK:MOBILIZ\]/);
  });

  it('2) Park halinde araç (delta===0 COORDS_ONLY), bayat sayaç (SAVEPOINT), (0,0) Null-Island, birim/takvim/gelecek kalkanı & 500 sınırı', async () => {
    const beforeParkedLogs = Number((await pool.query('SELECT COUNT(*)::int AS c FROM sayac_okumalari WHERE arac_id = $1', [vParkedId])).rows[0].c);
    const futureIso = new Date(Date.now() + 25 * 60 * 1000).toISOString();
    const batchRes = await requestJson(srv.baseUrl, '/api/telematik/ingest', {
      method: 'POST', token: tokAdminA,
      body: {
        records: [
          { plaka: '34 TEL 101', km: 51100, lat: 41.0422, lng: 29.0083, konum_adi: 'Beşiktaş Saha' },
          { plaka: '34 TEL 102', km: 82000, lat: 40.9901, lng: 29.0291, konum_adi: 'Kadıköy Park' },
          { plaka: '34 TEL 101', km: 49900, lat: 41.05, lng: 29.01 },
          { plaka: '06 TEL 201', km: 65000 },
          { plaka: '34 TEL 101', km: 51500, lat: 0, lng: 0 },
          { plaka: '34 TEL 101', km: 51600, recordedAt: '2026-02-29 10:30:00' },
          { plaka: '34 TEL 101', km: 51700, recordedAt: futureIso },
          { plaka: '34 TEL 101' },
          { plaka: '16 TEL 404', km: 125000 },
          { plaka: '99 YOK 999', km: 10000 },
        ],
      },
    });
    assert.deepEqual([batchRes.status, batchRes.body.updatedCount, batchRes.body.coordsOnlyCount, batchRes.body.skippedCount], [200, 1, 1, 8]);
    assert.deepEqual(batchRes.body.results.map((r) => r.status), [
      'UPDATED', 'COORDS_ONLY', 'SKIPPED_STALE_METER', 'SKIPPED_UNIT_MISMATCH',
      'INVALID_COORDINATES', 'INVALID_TIMESTAMP', 'INVALID_FUTURE_TIMESTAMP',
      'EMPTY_TELEMETRY_RECORD', 'SKIPPED_ARCHIVED', 'UNMATCHED_PLATE',
    ]);

    const afterParkedLogs = Number((await pool.query('SELECT COUNT(*)::int AS c FROM sayac_okumalari WHERE arac_id = $1', [vParkedId])).rows[0].c);
    assert.equal(afterParkedLogs, beforeParkedLogs);
    const [rKm, rParked] = (await pool.query('SELECT guncel_km, son_enlem, son_konum_adi FROM araclar WHERE arac_id = ANY($1::int[]) ORDER BY arac_id', [[vKmId, vParkedId]])).rows;
    assert.equal(Number(rKm.guncel_km), 51100);
    assert.deepEqual([Number(rParked.guncel_km), Number(rParked.son_enlem), rParked.son_konum_adi], [82000, 40.9901, 'Kadıköy Park']);

    const overRes = await requestJson(srv.baseUrl, '/api/telematik/ingest', {
      method: 'POST', token: tokAdminA, body: { records: Array.from({ length: 501 }, () => ({ plaka: '34 TEL 101', km: 52000 })) },
    });
    assert.deepEqual([overRes.status, overRes.body.code, vArsivId > 0], [422, 'TELEMATICS_BATCH_LIMIT_EXCEEDED', true]);
  });

  it('3) Kriptografik Webhook (HMAC-SHA256 + 300sn replay + epoch), Kiracı İzolasyonu, Askı Kalkanı, RBAC ve Step-Up 2FA', async () => {
    const secretA = deriveTenantTelematicsSecret(orgA.org_id);
    const validRaw = JSON.stringify({ records: [{ plaka: '34 TEL 101', km: 51400, lat: 41.0812, lng: 29.0115 }] });

    const okWh = await postSignedWebhook(srv.baseUrl, orgA.org_id, validRaw, { secret: secretA });
    assert.deepEqual([okWh.status, okWh.body.updatedCount], [200, 1]);
    assert.deepEqual((await postSignedWebhook(srv.baseUrl, orgA.org_id, validRaw, { secret: secretA, sigOverride: `sha256=${'a'.repeat(64)}` })).body.code, 'TELEMATICS_SIGNATURE_INVALID');
    assert.deepEqual((await postSignedWebhook(srv.baseUrl, orgB.org_id, validRaw, { secret: secretA })).status, 401);
    assert.deepEqual((await postSignedWebhook(srv.baseUrl, orgA.org_id, validRaw, { secret: secretA, tsSec: Math.floor(Date.now() / 1000) - 305 })).body.code, 'TELEMATICS_TIMESTAMP_EXPIRED');

    const prevEpochs = process.env.TELEMATICS_TENANT_EPOCHS;
    process.env.TELEMATICS_TENANT_EPOCHS = JSON.stringify({ [orgA.org_id]: '2' });
    try {
      assert.equal((await postSignedWebhook(srv.baseUrl, orgA.org_id, validRaw, { secret: secretA })).status, 401);
    } finally {
      if (prevEpochs === undefined) delete process.env.TELEMATICS_TENANT_EPOCHS; else process.env.TELEMATICS_TENANT_EPOCHS = prevEpochs;
    }

    await setTenantReadOnlyState({ orgId: orgA.org_id, suspended: true, reason: 'P3 test suspension' });
    try {
      assert.deepEqual((await postSignedWebhook(srv.baseUrl, orgA.org_id, validRaw, { secret: secretA })).body.code, 'TENANT_READ_ONLY_SUSPENDED');
      assert.equal((await requestJson(srv.baseUrl, '/api/telematik/ingest', { method: 'POST', token: tokAdminA, body: { records: [{ plaka: '34 TEL 101', km: 51900 }] } })).status, 403);
    } finally {
      await setTenantReadOnlyState({ orgId: orgA.org_id, suspended: false, reason: 'P3 test resume' });
    }

    assert.equal((await requestJson(srv.baseUrl, '/api/telematik/config', { token: tokDrvA })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, '/api/telematik/config', { token: tokFmA })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, '/api/telematik/ingest', { method: 'POST', token: tokDrvA, body: { records: [{ plaka: '34 TEL 101', km: 52000 }] } })).status, 403);

    const prevMode = process.env.STEP_UP_OTP_MODE, origSend = emailService.sendTransactionalEmail;
    let capturedOtp = null;
    process.env.STEP_UP_OTP_MODE = 'enforced';
    emailService.sendTransactionalEmail = async (mail) => { capturedOtp = (mail.text.match(/\b(\d{6})\b/) || [])[1]; return { sent: true, provider: 'noop' }; };
    try {
      const noStep = await requestJson(srv.baseUrl, '/api/telematik/config', { token: tokAdminA });
      assert.deepEqual([noStep.status, noStep.body.code, noStep.body.scope], [403, 'STEP_UP_REQUIRED', 'TELEMATICS_CONFIG']);
      const ch = await requestJson(srv.baseUrl, '/api/users/step-up/challenge', { method: 'POST', token: tokAdminA, body: { scope: 'TELEMATICS_CONFIG' } });
      const ver = await requestJson(srv.baseUrl, '/api/users/step-up/verify', { method: 'POST', token: tokAdminA, body: { challengeId: ch.body.challengeId, code: capturedOtp } });
      const cfgRes = await fetch(`${srv.baseUrl}/api/telematik/config`, { headers: { Authorization: `Bearer ${tokAdminA}`, 'X-Step-Up-Token': ver.body.stepUpToken } });
      const cfgBody = await cfgRes.json();
      assert.deepEqual([cfgRes.status, cfgBody.orgId, cfgBody.signingSecret, cfgBody.webhookPath], [200, orgA.org_id, secretA, `/api/telematik/webhook/${orgA.org_id}`]);
    } finally {
      emailService.sendTransactionalEmail = origSend;
      if (prevMode === undefined) delete process.env.STEP_UP_OTP_MODE; else process.env.STEP_UP_OTP_MODE = prevMode;
    }
  });

  it('4) Üçlü Mühendislik Bütçesi: op <= 188.5 KB (leaks=0), yeni dosyalar <= 225L ve UI seçicileri', async () => {
    const gateMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href);
    const distDir = path.join(ROOT_DIR, 'Frontend', 'dist');
    if (fs.existsSync(path.join(distDir, 'assets'))) {
      const chunkAudit = gateMod.auditDistChunks(distDir);
      assert.equal(chunkAudit.violations.length, 0);
      assert.ok(chunkAudit.maxOperationalChunkKb <= 188.5, `op bütçesi aşıldı: ${chunkAudit.maxOperationalChunkKb} KB`);
    }
    for (const [rel, cap] of [
      ['Backend/services/telematicsPayloadParser.js', 205],
      ['Backend/services/telematicsIngestService.js', 220],
      ['Backend/controllers/telematicsController.js', 125],
      ['Backend/routes/telematicsRoutes.js', 55],
      ['Frontend/src/dashboard/components/drawers/telematicsClient.js', 95],
      ['Frontend/src/dashboard/components/drawers/TelematicsBridgeDrawer.jsx', 195],
      ['Backend/tests/evre9-b2b-p3-telematics-bridge.test.js', 225],
      ['Frontend/src/services/api.js', 160],
      ['Frontend/src/dashboard/views/Fleet.jsx', 280],
    ]) {
      const lines = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(lines <= cap, `${rel} satır tavanı aşıldı: ${lines} > ${cap}`);
    }
    assert.match(fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/views/Settings.jsx'), 'utf8'), /data-testid="settings-telematics-btn"/);
    const drw = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/TelematicsBridgeDrawer.jsx'), 'utf8');
    assert.match(drw, /data-testid="telematics-ingest-btn"/);
    assert.match(drw, /data-testid="telematics-reveal-secret-btn"/);
  });
});
