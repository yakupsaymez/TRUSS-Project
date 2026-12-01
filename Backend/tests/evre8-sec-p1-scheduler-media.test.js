const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const bcrypt = require('bcrypt');
const { Pool } = require('pg');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const scheduler = require('../services/notificationScheduler');
const scanCore = require('../services/notificationScanCoreService');
const { DEFAULT_NOTIFICATION_MATRIX } = require('../services/notificationService');
const { resetTelemetryRateLimit } = require('../services/opsTelemetryService');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, purgeOrgsByIds,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

const makeJpegBuffer = (byteLen, width = 1920, height = 1440) => {
  const hdr = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08, (height >> 8) & 0xff, height & 0xff, (width >> 8) & 0xff, width & 0xff, 0x01, 0x01, 0x11, 0x00,
  ]);
  const ftr = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([hdr, Buffer.alloc(Math.max(0, byteLen - hdr.length - ftr.length), 0x5a), ftr]);
};

const startCollector = () => new Promise((resolve) => {
  const hits = [];
  const s = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      hits.push({ url: req.url, body });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"id":"ok"}');
    });
  });
  s.listen(0, '127.0.0.1', () => resolve({ hits, baseUrl: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((r) => s.close(r)) }));
});

describe('EVRE 8 — PAKET 1 (SEC-P1): notificationScheduler Dekompozisyonu & Mobil 3G Saha Fotoğraf Kalkanı', () => {
  let srv, beforeSnap, maxNotifIdBefore = 0, tmpVaultDir, prevVaultDir;
  const trackedOrgIds = [];

  before(async () => {
    await runMigrations(pool);
    maxNotifIdBefore = Number((await pool.query('SELECT COALESCE(MAX(bildirim_id), 0)::int AS m FROM bildirim_olaylari WHERE org_id IN (1, 2) OR org_id IS NULL')).rows[0].m);
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-secp1-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;
    srv = await startTestServer();
  });

  after(async () => {
    resetTelemetryRateLimit(); resetAllRateLimiters(); stopAllRateLimiterCleanups();
    if (prevVaultDir === undefined) delete process.env.DOC_VAULT_LOCAL_DIR; else process.env.DOC_VAULT_LOCAL_DIR = prevVaultDir;
    if (tmpVaultDir && fs.existsSync(tmpVaultDir)) fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    if (srv) await srv.close();
    await pool.query('DELETE FROM bildirim_olaylari WHERE bildirim_id > $1 AND (org_id IN (1, 2) OR org_id IS NULL)', [maxNotifIdBefore]);
    await purgeOrgsByIds(trackedOrgIds);
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Satır tavanları (<=195L / <=225L), dışa aktarım imzası eşliği ve SQL/req-res değişmezleri', () => {
    const ceilings = [
      ['Backend/services/notificationScheduler.js', 185], ['Backend/services/notificationScanCoreService.js', 195],
      ['Frontend/src/utils/compressFieldImage.js', 195], ['Backend/tests/evre8-sec-p1-scheduler-media.test.js', 225],
    ];
    for (const [rel, maxL] of ceilings) {
      const lines = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(lines > 0 && lines <= maxL, `${rel}: ${lines}L > ${maxL}L`);
    }
    assert.deepEqual(Object.keys(scheduler).sort(), [
      'CRON_ADVISORY_LOCK_KEY', 'CRON_LOCKS', 'getInFlightCronTickCount', 'runNotificationChecks',
      'runWeeklySummaryCheck', 'startNotificationCron', 'stopNotificationScheduler', 'withAdvisoryLock',
    ]);
    for (const fn of ['withAdvisoryLock', 'startNotificationCron', 'stopNotificationScheduler', 'getInFlightCronTickCount', 'runNotificationChecks', 'runWeeklySummaryCheck']) assert.equal(typeof scheduler[fn], 'function');
    for (const fn of ['scanEvrakNotifications', 'scanParcaNotifications', 'scanPredictiveNotifications', 'scanDailyNotificationsCore', 'scanWeeklySummaryCore']) assert.equal(typeof scanCore[fn], 'function');

    const coreSrc = fs.readFileSync(path.join(ROOT_DIR, 'Backend/services/notificationScanCoreService.js'), 'utf8');
    const shellSrc = fs.readFileSync(path.join(ROOT_DIR, 'Backend/services/notificationScheduler.js'), 'utf8');
    assert.equal(/\b(?:node-cron|setInterval|setTimeout)\b/.test(coreSrc), false);
    for (const src of [coreSrc, shellSrc]) {
      for (const badRe of [/\b(?:req|res)\b/, /\bCURRENT_DATE\b/i, /1\s*=\s*1/, /::date\s+AT\s+TIME\s+ZONE/i]) assert.equal(badRe.test(src), false);
    }
  });

  it('2) PG16 zamanlayıcı taraması, pg_try_advisory_lock yarışı, e-posta + heartbeat + PII-maskeli hata sözleşmesi', async () => {
    const col = await startCollector();
    const connCfg = process.env.DATABASE_URL
      ? { connectionString: process.env.DATABASE_URL, max: 2 }
      : { host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT) || 5432, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME || 'truss_db', max: 2 };
    const [poolA, poolB] = [new Pool(connCfg), new Pool(connCfg)];
    try {
      const [orgA, orgB] = [await createTestOrg('secp1A'), await createTestOrg('secp1B')];
      trackedOrgIds.push(orgA.org_id, orgB.org_id);
      const pwHash = await bcrypt.hash('SecP1Test!99', 4), sfx = Date.now(), mtx = JSON.stringify(DEFAULT_NOTIFICATION_MATRIX);
      const mgrA = (await pool.query(`INSERT INTO users (ad_soyad, email, sifre, org_id, role, aktif_mi, email_bildirim_aktif, bildirim_tercihleri) VALUES ('SecP1 MgrA', $1, $2, $3, 'FLEET_MANAGER', TRUE, TRUE, $4::jsonb) RETURNING *`, [`mgr.a.${sfx}@orga-kurumsal.com.tr`, pwHash, orgA.org_id, mtx])).rows[0];
      const mgrB = (await pool.query(`INSERT INTO users (ad_soyad, email, sifre, org_id, role, aktif_mi, email_bildirim_aktif, bildirim_tercihleri) VALUES ('SecP1 MgrB', $1, $2, $3, 'SYSTEM_ADMIN', TRUE, TRUE, $4::jsonb) RETURNING *`, [`mgr.b.${sfx}@orgb-kurumsal.com.tr`, pwHash, orgB.org_id, mtx])).rows[0];
      const today = bugunTR();
      const aracAId = (await pool.query(`INSERT INTO araclar (org_id, plaka, marka, model, yil, guncel_km, onerilen_bakim_km, sayac_tipi, muayene_tarihi) VALUES ($1, '34 SECP 101', 'Mercedes-Benz', 'Actros', 2024, 24600, 15000, 'KM', $2) RETURNING arac_id`, [orgA.org_id, gunEkleTR(today, 4)])).rows[0].arac_id;
      await pool.query(`INSERT INTO parca_takip (arac_id, parca_adi, son_degisim_km, degisim_araligi_km, son_degisim_tarihi) VALUES ($1, 'Hava Filtresi', 10000, 15000, $2)`, [aracAId, gunEkleTR(today, -60)]);
      await pool.query(`INSERT INTO bakimlar (arac_id, bakim_tipi, tarih, km, maliyet) VALUES ($1, 'Periyodik Bakım', $2, 10000, 8500)`, [aracAId, gunEkleTR(today, -15)]);
      await pool.query(`INSERT INTO yakitlar (arac_id, tarih, litre, tutar, km) VALUES ($1, $2, 180, 7900, 24600)`, [aracAId, gunEkleTR(today, -1)]);

      const envCfg = { NODE_ENV: 'production', EMAIL_PROVIDER: 'webhook', EMAIL_WEBHOOK_URL: `${col.baseUrl}/hooks/email`, EMAIL_FROM: 'TRUSS <no-reply@bildirim.trussfleet.com>', EMAIL_ALLOW_TEST_DOMAINS: '0', CRON_HEARTBEAT_URL: `${col.baseUrl}/hb`, ERROR_WEBHOOK_URL: `${col.baseUrl}/err` };
      let contenderPromise = null;
      const leaderRes = await scheduler.runNotificationChecks({
        dbPool: poolA, lockKey: [1414681939, 881], includeSkipReason: true, env: envCfg,
        onLockAcquired: async () => { contenderPromise = scheduler.runNotificationChecks({ dbPool: poolB, lockKey: [1414681939, 881], includeSkipReason: true, env: envCfg }); await contenderPromise; },
      });
      assert.deepEqual(await contenderPromise, { belge: 0, parca: 0, bakim: 0, skipped: 'LOCK_HELD' });
      assert.ok(leaderRes.belge >= 1 && leaderRes.parca >= 1 && leaderRes.bakim >= 1);
      assert.equal(col.hits.some((h) => h.url === '/hooks/email' && h.body.includes(mgrB.email)), false);
      assert.ok((await scheduler.runWeeklySummaryCheck({ dbPool: poolA, lockKey: [1414681939, 882], env: envCfg })).dispatched >= 1);
      await new Promise((r) => setTimeout(r, 60));

      assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM bildirim_olaylari WHERE user_id = $1', [mgrA.user_id])).rows[0].c, 4);
      assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM bildirim_olaylari WHERE user_id = $1 AND arac_id = $2', [mgrB.user_id, aracAId])).rows[0].c, 0);
      assert.equal(col.hits.filter((h) => h.url === '/hb').length, 2);
      assert.equal(col.hits.filter((h) => h.url === '/hooks/email' && h.body.includes(mgrA.email)).length, 4);

      resetTelemetryRateLimit();
      const errOut = await scheduler.runNotificationChecks({ dbPool: { connect: async () => { throw new Error('PG down leak@trussfleet.com 34 TRS 101'); } }, env: envCfg });
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(errOut.error.includes('leak@trussfleet.com'), false);
      assert.match(errOut.error, /\[REDACTED_EMAIL\].*\[REDACTED_PLATE\]/);
      assert.equal(col.hits.filter((h) => h.url === '/err').length, 1);
    } finally {
      await Promise.all([poolA.end(), poolB.end(), col.close()]);
    }
  });

  it('3) compressFieldImage birim/mock-canvas, Never-Inflate, bozuk tampon, AbortSignal ve gerçek 201 E2E yükleme', async () => {
    const imgEsmB64 = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/utils/compressFieldImage.js')).toString('base64');
    const { compressFieldImage, TARGET_MAX_BYTES, MAX_LONG_EDGE_PX } = await import(`data:text/javascript;base64,${imgEsmB64}`);
    let decodeCalls = 0;
    const countDecode = async () => { decodeCalls += 1; return { source: {}, width: 800, height: 600 }; };
    for (const f of [new File([Buffer.from('%PDF-1.4\nsaha')], 'ruhsat.pdf', { type: 'application/pdf' }), new File(['<svg/>'], 'k.svg', { type: 'image/svg+xml' }), new File([Buffer.alloc(512, 7)], 'a.gif', { type: 'image/gif' })]) {
      assert.equal(await compressFieldImage(f, { decodeImage: countDecode }), f);
    }
    assert.equal(decodeCalls, 0);

    const smallJpg = new File([makeJpegBuffer(120 * 1024, 1280, 960)], 'kucuk.jpg', { type: 'image/jpeg' });
    assert.equal(await compressFieldImage(smallJpg, { decodeImage: async () => ({ source: {}, width: 1280, height: 960 }) }), smallJpg);

    const triedQualities = [];
    let drawnDims = null;
    const bigPng = new File([Buffer.alloc(1400 * 1024, 0xaa)], 'saha-hasar.png', { type: 'image/png', lastModified: 1700000000000 });
    const compressed = await compressFieldImage(bigPng, {
      decodeImage: async () => ({ source: {}, width: 4032, height: 3024 }),
      createCanvas: (w, h) => ({
        getContext: () => ({ fillRect: () => {}, drawImage: (_s, _x, _y, dw, dh) => { drawnDims = [dw, dh]; } }),
        convertToBlob: async ({ type, quality }) => { triedQualities.push(quality); return new Blob([makeJpegBuffer(quality > 0.8 ? 490 * 1024 : quality > 0.65 ? 390 * 1024 : 220 * 1024, w, h)], { type }); },
      }),
    });
    assert.deepEqual([drawnDims, triedQualities, compressed.type, compressed.name], [[1920, 1440], [0.82, 0.70, 0.58], 'image/jpeg', 'saha-hasar.jpg']);
    assert.ok(Math.max(...drawnDims) <= MAX_LONG_EDGE_PX && compressed !== bigPng && compressed.size <= TARGET_MAX_BYTES);

    const noInflateSrc = new File([Buffer.alloc(400 * 1024, 0x11)], 'siki.webp', { type: 'image/webp' });
    assert.equal(await compressFieldImage(noInflateSrc, { decodeImage: async () => ({ source: {}, width: 2400, height: 1800 }), createCanvas: () => ({ getContext: () => ({ fillRect: () => {}, drawImage: () => {} }), convertToBlob: async ({ type }) => new Blob([makeJpegBuffer(420 * 1024)], { type }) }) }), noInflateSrc);

    const corruptFile = new File([Buffer.from([0x00, 0xff, 0x13, 0x37])], 'bozuk.jpg', { type: 'image/jpeg' });
    assert.equal(await compressFieldImage(corruptFile, { decodeImage: async () => { throw new Error('DECODE_ERR'); } }), corruptFile);

    const preAborted = new AbortController(); preAborted.abort();
    await assert.rejects(() => compressFieldImage(bigPng, { signal: preAborted.signal }), { name: 'AbortError' });
    const midCtrl = new AbortController(); let closedBmp = false;
    await assert.rejects(() => compressFieldImage(bigPng, { signal: midCtrl.signal, decodeImage: async () => ({ source: {}, width: 3000, height: 2000, close: () => { closedBmp = true; } }), createCanvas: () => ({ getContext: () => ({ fillRect: () => {}, drawImage: () => {} }), convertToBlob: async ({ type }) => { midCtrl.abort(); return new Blob([makeJpegBuffer(450 * 1024)], { type }); } }) }), { name: 'AbortError' });
    assert.equal(closedBmp, true);

    const org = await createTestOrg('secp1Up');
    trackedOrgIds.push(org.org_id);
    const admin = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'secp1Adm' });
    const drv = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'secp1Drv', yetkiler: { yakit: true } });
    const [tokAdm, tokDrv] = [(await loginUser(srv.baseUrl, admin.email)).body.token, (await loginUser(srv.baseUrl, drv.email)).body.token];
    const aracId = (await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdm, body: { plaka: '34 SECP 202', marka: 'Ford', model: 'F-Max', yil: 2025, sayac_tipi: 'KM', guncel_km: 12000 } })).body.arac.arac_id;
    const atamaId = (await requestJson(srv.baseUrl, '/api/admin/assign', { method: 'POST', token: tokAdm, body: { arac_id: aracId, sofor_user_id: drv.user_id } })).body.assignment.atama_id;
    const yakitId = (await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokDrv, body: { arac_id: aracId, tarih: bugunTR(), litre: 95, tutar: 4200, km: 12150 } })).body.id;
    const muayeneId = (await requestJson(srv.baseUrl, `/api/zimmetler/${atamaId}/muayeneler`, { method: 'POST', token: tokDrv, body: { muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: bugunTR(), sayac_degeri: 12200 } })).body.muayene_id;

    const jpgBytes = Buffer.from(await compressed.arrayBuffer());
    for (const [tok, varlikTipi, varlikId] of [[tokAdm, 'arac', aracId], [tokDrv, 'yakit', yakitId], [tokDrv, 'zimmet', muayeneId]]) {
      const pre = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', { method: 'POST', token: tok, body: { arac_id: aracId, varlik_tipi: varlikTipi, varlik_id: varlikId, orijinal_ad: compressed.name, mime_tipi: compressed.type, boyut_bayt: jpgBytes.byteLength } });
      assert.equal(pre.status, 201);
      assert.equal((await fetch(pre.body.yukleme.url, { method: 'PUT', headers: { 'Content-Type': compressed.type }, body: jpgBytes })).status, 200);
      assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}/bagla`, { method: 'POST', token: tok, body: { varlik_tipi: varlikTipi, varlik_id: varlikId } })).status, 200);
    }
  });

  it('4) Derlenmiş paket kontrolü: op === 188.0 KB, leaks === 0 ve yalnız dinamik import', async () => {
    const distDir = path.join(ROOT_DIR, 'Frontend/dist');
    if (!fs.existsSync(path.join(distDir, 'assets'))) execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'pipe' });
    const gateMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href);
    const chunkRes = gateMod.auditDistChunks(distDir);
    assert.deepEqual([chunkRes.status, chunkRes.maxOperationalChunkKb, chunkRes.violations.length], ['PASS', 188.0, 0]);
    for (const coreRel of ['Frontend/src/services/api.js', 'Frontend/src/dashboard/shell/Shell.jsx', 'Frontend/src/dashboard/data/vaultClient.js']) {
      assert.equal(fs.readFileSync(path.join(ROOT_DIR, coreRel), 'utf8').includes('compressFieldImage'), false);
    }
    for (const lazyRel of ['Frontend/src/dashboard/components/dossier/VaultAssetUploader.jsx', 'Frontend/src/dashboard/components/drawers/fuelClient.js', 'Frontend/src/dashboard/components/dossier/inspectionClient.js']) {
      assert.match(fs.readFileSync(path.join(ROOT_DIR, lazyRel), 'utf8'), /import\(['"][^'"]*compressFieldImage\.js['"]\)/);
    }
  });
});
