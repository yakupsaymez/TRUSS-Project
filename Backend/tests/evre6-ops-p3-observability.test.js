const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const pool = require('../db');
const AppError = require('../utils/AppError');
const { errorHandler } = require('../middlewares/errorHandler');
const { withAdvisoryLock } = require('../services/notificationScheduler');
const {
  MAX_ERROR_EVENTS_PER_MIN, scrubPiiText, scrubPiiValue,
  parseSentryDsn, reportServerError, notifyCronHeartbeat, resetTelemetryRateLimit,
} = require('../services/opsTelemetryService');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

const FAKE_JWT = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiI5OSIsIm9yZ19pZCI6MX0', 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'].join('.');
const FAKE_DB_URI = ['postgres', 'ql://', 'truss_u', ':', 'S3cr3tPass!', '@', '10.20.30.40:5432/truss_live'].join('');
const FAKE_BEARER = ['Bearer', 'truss_live_tok_987654321'].join(' ');

function startCollector(handler) {
  return new Promise((resolve) => {
    const requests = [];
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        requests.push({ method: req.method, url: req.url, headers: req.headers, body });
        handler(req, res, body);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({
      requests, baseUrl: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => srv.close(r)),
    }));
  });
}

describe('EVRE 6 / FAZ 3 (OPS-P3): PII-Maskeli 5xx Telemetri, Danışma Kilitli Cron Nabzı, Origin-Lock & PITR', () => {
  after(async () => { resetTelemetryRateLimit(); await pool.end().catch(() => null); });

  it('1) scrubPiiText & scrubPiiValue: E-posta, JWT, Bearer, şifre/sır, TR plaka, GPS koordinat ve PG URI %100 maskelenir; kod ve satır no korunur', () => {
    const rawMsg = [
      'ERR_CODE=SAYAC_KRONOLOJI_IHLALI user=operasyon@trussfleet.com',
      `auth=${FAKE_BEARER} rawJwt=${FAKE_JWT} plates=[41 TRS 603, 34 ABC 123] db=${FAKE_DB_URI}`,
      'at updateMeter (/app/Backend/services/aracService.js:142:19)',
    ].join(' | ');

    const scrubbed = scrubPiiText(rawMsg);
    for (const secret of ['operasyon@trussfleet.com', FAKE_JWT, 'truss_live_tok_987654321', '41 TRS 603', '34 ABC 123', 'S3cr3tPass!']) {
      assert.equal(scrubbed.includes(secret), false, `Sızıntı tespit edildi: ${secret}`);
    }
    for (const expected of ['[REDACTED_EMAIL]', 'Bearer [REDACTED_TOKEN]', '[REDACTED_JWT]', '[REDACTED_PLATE]', '[REDACTED_DB_URI]', 'SAYAC_KRONOLOJI_IHLALI', 'aracService.js:142:19']) {
      assert.ok(scrubbed.includes(expected), `Beklenen desen eksik: ${expected}`);
    }

    const cyc = {
      password: 'plain', yeni_sifre: '123456', authorization: FAKE_BEARER,
      enlem: 40.7654, boylam: 29.9408, gpsLat: '41.0082', gpsLng: '28.9784',
      latencyMs: 42, plaka: '41 TRS 603',
    };
    cyc.self = cyc;
    const valOut = scrubPiiValue(cyc);
    assert.deepEqual(
      [valOut.password, valOut.yeni_sifre, valOut.authorization, valOut.enlem, valOut.boylam, valOut.gpsLat, valOut.gpsLng, valOut.latencyMs, valOut.plaka, valOut.self],
      ['[REDACTED_SECRET]', '[REDACTED_SECRET]', '[REDACTED_SECRET]', '[REDACTED_COORD]', '[REDACTED_COORD]', '[REDACTED_COORD]', '[REDACTED_COORD]', 42, '[REDACTED_PLATE]', '[Circular]']
    );
  });

  it('2) reportServerError & errorHandler: 404/422 için 0 istek, 500 için Sentry envelope PII-maskeli iletim, hız tavanı ve çökmezlik', async () => {
    resetTelemetryRateLimit();
    const col = await startCollector((_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"id":"ok"}'); });
    try {
      const dsn = ['http://', 'pubKeyOpsP3', '@', col.baseUrl.replace(/^http:\/\//, ''), '/77'].join('');
      assert.equal(parseSentryDsn(dsn).envelopeUrl, `${col.baseUrl}/api/77/envelope/`);

      const envCfg = { ERROR_TRACKER_DSN: dsn, NODE_ENV: 'production', IMAGE_TAG: 'v3.1.2' };
      assert.deepEqual(await reportServerError({ statusCode: 404, message: 'Not Found' }, envCfg), { sent: false, reason: 'client_or_domain_status' });
      assert.deepEqual(await reportServerError({ err: new AppError(422, 'SAYAC_KRONOLOJI_IHLALI', 'Sayaç hatası'), statusCode: 422 }, envCfg), { sent: false, reason: 'client_or_domain_status' });
      assert.equal(col.requests.length, 0, '4xx AppError hatalarında dış toplayıcıya 0 istek atılmalı');

      const boom = new Error(`DB crash for sofor@trussfleet.com on 41 TRS 603 jwt=${FAKE_JWT} uri=${FAKE_DB_URI}`);
      boom.stack = `${boom.message}\n    at query (/app/Backend/services/yakitService.js:88:11)`;
      const r500 = await reportServerError({ err: boom, statusCode: 500, method: 'POST', path: '/api/yakitlar', orgId: 1 }, envCfg);
      assert.equal(r500.sent, true);
      assert.equal(col.requests.length, 1);
      assert.equal(col.requests[0].url, '/api/77/envelope/');
      assert.match(String(col.requests[0].headers['x-sentry-auth']), /sentry_key=pubKeyOpsP3/);

      const envLines = col.requests[0].body.trim().split('\n');
      assert.equal(envLines.length, 3);
      const eventJson = JSON.parse(envLines[2]);
      assert.deepEqual([eventJson.statusCode, eventJson.orgId, eventJson.environment, eventJson.release], [500, 1, 'production', 'v3.1.2']);
      for (const leak of ['sofor@trussfleet.com', '41 TRS 603', FAKE_JWT, 'S3cr3tPass!']) {
        assert.equal(col.requests[0].body.includes(leak), false);
      }
      assert.match(eventJson.stack, /yakitService\.js:88:11/);

      resetTelemetryRateLimit();
      for (let i = 0; i < MAX_ERROR_EVENTS_PER_MIN; i += 1) await reportServerError({ statusCode: 500, message: `burst-${i}` }, envCfg);
      assert.deepEqual(await reportServerError({ statusCode: 500, message: 'overflow' }, envCfg), { sent: false, reason: 'rate_limited' });
    } finally {
      await col.close();
    }

    resetTelemetryRateLimit();
    const failCol = await startCollector((_req, res) => { res.writeHead(500); res.end('collector-down'); });
    try {
      const brokenDsn = ['http://', 'pubKeyOpsP3', '@', failCol.baseUrl.replace(/^http:\/\//, ''), '/77'].join('');
      const survived = await reportServerError({ statusCode: 500, message: 'must-not-throw' }, { ERROR_TRACKER_DSN: brokenDsn });
      assert.equal(survived.sent, false);
    } finally {
      await failCol.close();
    }

    let capturedStatus = 0;
    const mockRes = { headersSent: false, status(c) { capturedStatus = c; return this; }, json() { return this; } };
    errorHandler(new AppError(422, 'CHECK_ERR', 'Geçersiz'), { method: 'POST', originalUrl: '/api/test', requestId: 'r1' }, mockRes, () => {});
    assert.equal(capturedStatus, 422);
  });

  it('3) notifyCronHeartbeat & withAdvisoryLock: Tanımsızken noop, yalnız kilidi kazanan kopyada ok /fail sinyali, pasif kopyada 0 istek', async () => {
    assert.deepEqual(await notifyCronHeartbeat({ job: 'daily_notifications', status: 'ok', durationMs: 12 }, {}), { sent: false, reason: 'disabled' });

    const hb = await startCollector((_req, res) => { res.writeHead(200); res.end('ok'); });
    const prevHb = process.env.CRON_HEARTBEAT_URL;
    try {
      process.env.CRON_HEARTBEAT_URL = `${hb.baseUrl}/ping/truss-cron`;
      const makeMockPool = (ok) => ({
        connect: async () => ({ query: async (s) => (s.includes('pg_try_advisory_lock') ? { rows: [{ ok }] } : { rows: [] }), release: () => {} }),
      });

      const skipped = await withAdvisoryLock([1414681939, 901], async () => ({ sent: 1 }), { dbPool: makeMockPool(false), jobName: 'daily_notifications' });
      assert.equal(skipped.skipped, 'LOCK_HELD');
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(hb.requests.length, 0, 'Kilidi alamayan pasif kopya nabız gönderemez');

      await withAdvisoryLock([1414681939, 902], async () => ({ belge: 2 }), { dbPool: makeMockPool(true), jobName: 'daily_notifications' });
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(hb.requests.length, 1);
      assert.equal(hb.requests[0].url, '/ping/truss-cron');
      assert.equal(JSON.parse(hb.requests[0].body).status, 'ok');

      await assert.rejects(
        () => withAdvisoryLock([1414681939, 903], async () => { throw new Error('cron err leak@trussfleet.com'); }, { dbPool: makeMockPool(true), jobName: 'daily_notifications' }),
        /cron err/
      );
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(hb.requests.length, 2);
      assert.equal(hb.requests[1].url, '/ping/truss-cron/fail');
      assert.equal(hb.requests[1].body.includes('leak@trussfleet.com'), false);
      assert.match(JSON.parse(hb.requests[1].body).error, /\[REDACTED_EMAIL\]/);
    } finally {
      if (prevHb === undefined) delete process.env.CRON_HEARTBEAT_URL;
      else process.env.CRON_HEARTBEAT_URL = prevHb;
      await hb.close();
    }
  });

  it('4) Operasyon araçları (ufw-origin-lock, salt-okunur ops-pg-diagnostics, pgBackRest, Nginx kasa, paralel Buildx CI) ve satır tavanları', async () => {
    const ufwOut = execFileSync('bash', [path.join(ROOT_DIR, 'ops/security/ufw-origin-lock.sh'), '--dry-run'], { cwd: ROOT_DIR, encoding: 'utf8' });
    for (const pat of [/allow 22\/tcp/, /deny 80\/tcp/, /deny 3000\/tcp/, /deny 5432\/tcp/, /port 443/]) assert.match(ufwOut, pat);

    const beforeObj = (await pool.query(`SELECT COUNT(*)::int AS c FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'`)).rows[0].c;
    const beforeExt = (await pool.query(`SELECT COUNT(*)::int AS c FROM pg_extension`)).rows[0].c;
    const diagRun = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts/ops-pg-diagnostics.mjs'), '--json'], { cwd: ROOT_DIR, encoding: 'utf8' });
    assert.equal(diagRun.status, 0, diagRun.stderr || diagRun.stdout);
    const diagJson = JSON.parse(diagRun.stdout);
    assert.deepEqual([diagJson.ok, diagJson.readOnly], [true, true]);
    assert.equal((await pool.query(`SELECT COUNT(*)::int AS c FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public'`)).rows[0].c, beforeObj);
    assert.equal((await pool.query(`SELECT COUNT(*)::int AS c FROM pg_extension`)).rows[0].c, beforeExt);

    const diagMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-pg-diagnostics.mjs')).href);
    await assert.rejects(() => diagMod.runPgDiagnostics({ pool, enableExtension: true, allowProdExtensionCreate: '0' }), /ALLOW_PROD_EXTENSION_CREATE=1/);

    const pgBackRest = fs.readFileSync(path.join(ROOT_DIR, 'ops/backup/pgbackrest.conf.example'), 'utf8');
    for (const tok of ['repo1-type=s3', 'repo1-cipher-type=aes-256-cbc', 'repo1-retention-full=14', 'archive-async=y', '--type=time']) assert.ok(pgBackRest.includes(tok));
    const nginx = fs.readFileSync(path.join(ROOT_DIR, 'ops/nginx/nginx.conf'), 'utf8');
    for (const tok of ['real_ip_header CF-Connecting-IP;', 'set_real_ip_from', 'files.truss-', 'proxy_hide_header Set-Cookie;', 'Content-Disposition "attachment"']) assert.ok(nginx.includes(tok));
    const envProd = fs.readFileSync(path.join(ROOT_DIR, 'Backend/.env.production.example'), 'utf8');
    for (const tok of ['ERROR_TRACKER_DSN=', 'ERROR_WEBHOOK_URL=', 'CRON_HEARTBEAT_URL=', 'VAULT_PUBLIC_ORIGIN=']) assert.ok(envProd.includes(tok));
    assert.match(fs.readFileSync(path.join(ROOT_DIR, 'scripts/ops-ci-container-smoke.sh'), 'utf8'), /docker buildx build --load --cache-from type=gha --cache-to type=gha,mode=max/);
    assert.equal(/\b(?:req|res)\b/.test(fs.readFileSync(path.join(ROOT_DIR, 'Backend/services/opsTelemetryService.js'), 'utf8')), false);

    const ceilings = [
      ['Backend/services/opsTelemetryService.js', 210], ['Backend/services/notificationScheduler.js', 275],
      ['scripts/ops-pg-diagnostics.mjs', 140], ['ops/security/ufw-origin-lock.sh', 100], ['ops/nginx/nginx.conf', 160],
      ['ops/backup/pgbackrest.conf.example', 65], ['docs/ops/PRODUCTION_RUNBOOK.md', 175],
      ['scripts/ops-ci-container-smoke.sh', 160], ['Backend/tests/evre6-ops-p3-observability.test.js', 225],
    ];
    for (const [rel, maxL] of ceilings) assert.ok(countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8')) <= maxL, `${rel} > ${maxL}`);
    assert.ok((fs.statSync(path.join(ROOT_DIR, 'ops/security/ufw-origin-lock.sh')).mode & 0o111) !== 0);
  });
});
