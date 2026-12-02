const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { pool, takeExternalSnapshot, cleanupTestSuite } = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

const RED_LIST_FILES = [
  'Backend/tests/evre1b-w3.test.js', 'Frontend/src/dashboard/adapters/liveOpsAdapter.js',
  'scripts/seed-demo-env.mjs', 'Backend/tests/prodShield.test.js',
  'scripts/live-e2e-s3-checks.mjs', 'scripts/live-e2e-smoke.mjs',
  'Backend/tests/evre1a-models.test.js', 'Frontend/src/dashboard/adapters/liveAdapter.js',
  'Backend/scripts/migrations.js', 'Backend/services/bakimWriteService.js',
];

const BASE_TR_PROD_ENV = Object.freeze({
  NODE_ENV: 'production', CLUSTER_MODE: 'single', REPLICA_COUNT: '1', TRUST_PROXY: '1',
  KVKK_RESIDENCY_MODE: 'TR_STRICT', STEP_UP_OTP_MODE: 'enforced', PUBLIC_SELF_REGISTER_MODE: 'disabled',
  JWT_SECRET: 'TrussV31ScaleShield!8mQ4pZ9wX2kL7rN5vB1cF6jH0yD3',
  TELEMATICS_WEBHOOK_SECRET: 'TrussGlP1Telematics!7vK3pM9xQ2nR8wL4zC6bF1hJ5yT0',
  CORS_ORIGIN: 'https://app.trussfleet.com',
  DATABASE_URL: 'postgresql://truss_prod:Str0ngPg16ProdKey!99@postgres:5432/truss_prod',
  VAULT_DRIVER: 's3', DOC_VAULT_DRIVER: 's3',
  VAULT_S3_BUCKET: 'truss-prod-vault', VAULT_S3_REGION: 'tr-ankara-1', VAULT_S3_ENDPOINT: 'https://s3-ankara.trussfleet.com',
  VAULT_S3_ACCESS_KEY_ID: 'AKIAPRODVALIDKEY12345', VAULT_S3_SECRET_ACCESS_KEY: 'AnkaraMinioProdVaultKey!9876543210',
  S3_BUCKET: 'truss-prod-vault', S3_REGION: 'tr-ankara-1', S3_ENDPOINT: 'https://s3-ankara.trussfleet.com',
  S3_PUBLIC_BASE_URL: 'https://files.trussfleet.com', VAULT_PUBLIC_ORIGIN: 'https://files.trussfleet.com',
  S3_ACCESS_KEY_ID: 'AKIAPRODVALIDKEY12345', S3_SECRET_ACCESS_KEY: 'AnkaraMinioProdVaultKey!9876543210',
  ERROR_TRACKER_DSN: 'https://ankaraGlitchTipPubKey01@obs-ankara.trussfleet.com/1',
  CRON_HEARTBEAT_URL: 'https://status-ankara.trussfleet.com/api/push/trussProdHb01',
  EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.trussfleet.com',
  EMAIL_FROM: 'TRUSS Bildirim <no-reply@bildirim.trussfleet.com>', DKIM_DOMAIN: 'bildirim.trussfleet.com', DKIM_KEY_SELECTOR: 'truss2026',
});

function splitComposeServices(yamlRaw) {
  const servicesSection = yamlRaw.split(/\nnetworks:\n/)[0].split(/^services:\n/m)[1] || '';
  const blocks = {};
  let current = null;
  for (const line of servicesSection.split('\n')) {
    const m = /^  ([a-z0-9-]+):\s*$/.exec(line);
    if (m) { current = m[1]; blocks[current] = []; }
    else if (current) blocks[current].push(line);
  }
  return Object.fromEntries(Object.entries(blocks).map(([k, arr]) => [k, arr.join('\n')]));
}

describe('EVRE 7 — PAKET 1 (GL-P1): TR Egemen Canlı Ateşleme Doğrulayıcısı, Ankara Gözlem Yığını, Sunucu Sertleştirici & PG16 PITR Motoru', () => {
  let beforeSnap = null;
  let goliveMod = null;
  let dnsMod = null;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    goliveMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-golive-verify.mjs')).href);
    dnsMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-verify-email-dns.mjs')).href);
  });

  after(async () => {
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) ops-golive-verify.mjs Pozitif & Negatif Matris (KVKK TR_STRICT, Yabancı Alt-İşleyenler, DİKİŞ-8, Telematik/OTP & PgBouncer)', async () => {
    const passRes = await goliveMod.verifyGoLiveReadiness(BASE_TR_PROD_ENV);
    assert.deepEqual([passRes.ok, passRes.residencyMode, passRes.errors.length], [true, 'TR_STRICT', 0]);

    const cases = [
      [{ ERROR_TRACKER_DSN: 'https://pubKey@o12345.ingest.sentry.io/42' }, 'KVKK_YOL_A_FOREIGN_SUBPROCESSOR'],
      [{ S3_ENDPOINT: 'https://s3.eu-central-1.amazonaws.com', VAULT_S3_ENDPOINT: 'https://s3.eu-central-1.amazonaws.com' }, 'KVKK_YOL_A_FOREIGN_SUBPROCESSOR'],
      [{ CRON_HEARTBEAT_URL: 'https://hc-ping.com/uuid-1234' }, 'KVKK_YOL_A_FOREIGN_SUBPROCESSOR'],
      [{ EMAIL_PROVIDER: 'resend' }, 'KVKK_YOL_A_VIOLATION'],
      [{ EMAIL_PROVIDER: 'noop' }, 'NOOP_EMAIL_IN_PROD'],
      [{ CLUSTER_MODE: 'multi' }, 'CLUSTER_MODE_SINGLE_REQUIRED'],
      [{ TELEMATICS_WEBHOOK_SECRET: 'short-weak-secret' }, 'TELEMATICS_SECRET_WEAK'],
      [{ TELEMATICS_WEBHOOK_SECRET: BASE_TR_PROD_ENV.JWT_SECRET }, 'TELEMATICS_SECRET_REUSED_JWT'],
      [{ STEP_UP_OTP_MODE: 'disabled' }, 'STEP_UP_OTP_NOT_ENFORCED'],
      [{ PUBLIC_SELF_REGISTER_MODE: 'enabled' }, 'SELF_REGISTER_ENABLED_IN_PROD'],
      [{ DATABASE_URL: 'postgresql://u:p@pgbouncer.trussfleet.com:6432/truss_prod?sslmode=require&pool_mode=transaction' }, 'PGBOUNCER_TRANSACTION_MODE_FORBIDDEN'],
      [{ DATABASE_URL: 'postgresql://u:p@db-ext.trussfleet.com:5432/truss_prod' }, 'DB_SSL_REQUIRED'],
      [{ SENTRY_DSN: 'https://k@obs-ankara.trussfleet.com/1' }, 'LEGACY_SENTRY_DSN_FORBIDDEN'],
      [{ ERROR_TRACKER_DSN: '', CRON_HEARTBEAT_URL: '' }, 'MISSING_OBSERVABILITY_ENDPOINTS'],
    ];

    for (const [override, expectedCode] of cases) {
      const res = await goliveMod.verifyGoLiveReadiness({ ...BASE_TR_PROD_ENV, ...override });
      assert.equal(res.ok, false, `${expectedCode} icin FAIL beklendi`);
      assert.ok(res.codes.includes(expectedCode), `Beklenen ${expectedCode}, gelen: ${res.codes.join(',')}`);
    }

    // Canlı ağ uçları (--check-live-endpoints) + DNS zinciri ve CLI (--env-file + --json) doğrulaması
    const srv = http.createServer((_req, res) => { res.writeHead(200); res.end('ok'); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    const tmpEnvFile = path.join(os.tmpdir(), `truss-glp1-${process.pid}.env`);
    try {
      const zoneRecs = dnsMod.parseZoneEmailRecords(fs.readFileSync(path.join(ROOT_DIR, 'ops/dns/email-reputation-records.example.zone'), 'utf8'));
      const liveEnv = {
        ...BASE_TR_PROD_ENV,
        ERROR_TRACKER_DSN: `http://ankaraKey@127.0.0.1:${port}/1`,
        CRON_HEARTBEAT_URL: `http://127.0.0.1:${port}/api/push/ok`,
      };
      const liveOk = await goliveMod.verifyGoLiveReadiness(liveEnv, {
        checkLiveEndpoints: true,
        dnsResolver: { resolveTxt: async (h) => (h.includes('._domainkey.') ? [[zoneRecs.dkimTxt]] : h.startsWith('_dmarc.') ? [[zoneRecs.dmarcTxt]] : [[zoneRecs.spfTxt]]) },
      });
      assert.equal(liveOk.ok, true, JSON.stringify(liveOk.errors));

      fs.writeFileSync(tmpEnvFile, Object.entries(BASE_TR_PROD_ENV).map(([k, v]) => `${k}="${v}"`).join('\n'), 'utf8');
      const cliRun = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts/ops-golive-verify.mjs'), '--env-file', tmpEnvFile, '--json'], { cwd: ROOT_DIR, encoding: 'utf8' });
      assert.equal(cliRun.status, 0, cliRun.stderr || cliRun.stdout);
      assert.equal(JSON.parse(cliRun.stdout).ok, true);
    } finally {
      fs.rmSync(tmpEnvFile, { force: true });
      await new Promise((r) => srv.close(r));
    }
  });

  it('2) Sıfır-Demo Üretim DB Kalkanı (Gerçek PG16): Kanonik demo verisinde PROD_DEMO_DATA_CONTAMINATION; izole temiz görünümde PASS', async () => {
    const dirtyRes = await goliveMod.verifyGoLiveReadiness(BASE_TR_PROD_ENV, { pgClient: pool });
    assert.equal(dirtyRes.ok, false);
    assert.ok(dirtyRes.codes.includes('PROD_DEMO_DATA_CONTAMINATION'), `Beklenen PROD_DEMO_DATA_CONTAMINATION, gelen: ${dirtyRes.codes.join(',')}`);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('CREATE TEMP TABLE organizations (LIKE public.organizations INCLUDING DEFAULTS)');
      await client.query('CREATE TEMP TABLE users (LIKE public.users INCLUDING DEFAULTS)');
      await client.query("INSERT INTO pg_temp.organizations (org_id, unvan, vergi_no, plan_tipi, aktif) VALUES (1, 'Baskent Egemen Filo A.S.', '4810293847', 'ENTERPRISE', TRUE)");
      await client.query("INSERT INTO pg_temp.users (user_id, ad_soyad, email, sifre, org_id, role, aktif_mi) VALUES (1, 'Sistem Yoneticisi', 'admin@baskentfilo.com.tr', '$2b$10$cleanhash', 1, 'SYSTEM_ADMIN', TRUE)");

      const cleanRes = await goliveMod.verifyGoLiveReadiness(BASE_TR_PROD_ENV, { pgClient: client });
      assert.equal(cleanRes.ok, true, `Temiz gorunumde hata: ${JSON.stringify(cleanRes.errors)}`);
      assert.equal(cleanRes.codes.length, 0);
    } finally {
      await client.query('ROLLBACK').catch(() => null);
      client.release();
    }
  });

  it('3) Ankara Gözlem Compose, Sunucu Sertleştirici, PG16 PITR Motoru (Docker aktifse uçtan uca PITR_DRILL_OK) & <= 225L Kilidi', () => {
    const obsComposePath = path.join(ROOT_DIR, 'ops/observability/docker-compose.observability.yml');
    const obsEnvPath = path.join(ROOT_DIR, 'ops/observability/.env.observability.example');
    const obsRaw = fs.readFileSync(obsComposePath, 'utf8');
    const services = splitComposeServices(obsRaw);
    const expectedLimits = { 'obs-db': '768m', 'obs-redis': '320m', 'glitchtip-web': '1024m', 'glitchtip-worker': '768m', 'uptime-kuma': '384m' };

    assert.deepEqual(Object.keys(services).sort(), Object.keys(expectedLimits).sort());
    for (const [svc, mem] of Object.entries(expectedLimits)) {
      const blk = services[svc];
      assert.match(blk, new RegExp(`mem_limit:\\s*${mem}\\b`), `${svc} mem_limit=${mem} eksik`);
      assert.match(blk, /restart:\s*unless-stopped/, `${svc} restart eksik`);
      assert.match(blk, /no-new-privileges:true/, `${svc} no-new-privileges eksik`);
      assert.match(blk, /max-size:\s*"10m"/, `${svc} log max-size eksik`);
      assert.match(blk, /max-file:\s*"3"/, `${svc} log max-file eksik`);
    }
    for (const internalSvc of ['obs-db', 'obs-redis', 'glitchtip-worker']) {
      assert.equal(/^\s*ports:/m.test(services[internalSvc]), false, `${internalSvc} dis port acamaz`);
    }
    assert.match(services['obs-redis'], /--maxmemory[\s",]+256mb/);
    assert.match(services['glitchtip-web'], /glitchtip\/glitchtip:v4\.1/);
    assert.match(services['glitchtip-web'], /ENABLE_USER_REGISTRATION/);
    assert.match(services['glitchtip-web'], /GLITCHTIP_MAX_EVENT_LIFE_DAYS/);
    assert.match(services['glitchtip-worker'], /CELERY_WORKER_CONCURRENCY/);
    assert.match(services['uptime-kuma'], /127\.0\.0\.1:3001:3001/);

    if (spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' }).status === 0) {
      const cfgRun = spawnSync('docker', ['compose', '-f', obsComposePath, '--env-file', obsEnvPath, 'config', '-q'], { cwd: ROOT_DIR, encoding: 'utf8' });
      assert.equal(cfgRun.status, 0, cfgRun.stderr || cfgRun.stdout);
    }

    const pitrSh = path.join(ROOT_DIR, 'ops/backup/pitr-drill.sh');
    const hostSh = path.join(ROOT_DIR, 'ops/security/bootstrap-tr-host.sh');
    for (const shPath of [pitrSh, hostSh]) {
      assert.ok((fs.statSync(shPath).mode & 0o111) !== 0, `${shPath} +x degil`);
      execFileSync('bash', ['-n', shPath], { cwd: ROOT_DIR });
    }
    assert.match(execFileSync('bash', [pitrSh, '--verify-config'], { cwd: ROOT_DIR, encoding: 'utf8' }), /PITR_CONFIG_VERIFIED_OK/);
    const dryHost = execFileSync('bash', [hostSh, '--dry-run'], { cwd: ROOT_DIR, encoding: 'utf8' });
    for (const pat of [/PasswordAuthentication no/, /PermitRootLogin prohibit-password/, /vm\.swappiness=10/, /net\.core\.somaxconn=4096/, /Unattended-Upgrade "1"/, /uid=1000/, /BOOTSTRAP_TR_HOST_DRY_RUN_OK/]) {
      assert.match(dryHost, pat);
    }

    if (spawnSync('docker', ['info'], { encoding: 'utf8' }).status === 0) {
      const drillRun = spawnSync('bash', [pitrSh, '--run-local-docker-drill'], { cwd: ROOT_DIR, encoding: 'utf8', timeout: 120_000 });
      assert.equal(drillRun.status, 0, drillRun.stderr || drillRun.stdout);
      assert.match(drillRun.stdout, /PITR_DRILL_OK \| target=.* \| tables=21 \| vehicles=2 \| gold_km=77777/);
      const leftover = execFileSync('docker', ['ps', '-a', '--filter', 'name=truss-pitr-pg16-', '--format', '{{.Names}}'], { encoding: 'utf8' }).trim();
      assert.equal(leftover, '', `PITR tatbikati sonrasi artik konteyner kaldi: ${leftover}`);
    }

    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    assert.equal(rootPkg.scripts['ops:golive-verify'], 'node scripts/ops-golive-verify.mjs');
    assert.match(fs.readFileSync(path.join(ROOT_DIR, 'Backend/.env.production.example'), 'utf8'), /^KVKK_RESIDENCY_MODE=TR_STRICT$/m);

    const ceilings = [
      ['scripts/ops-golive-verify.mjs', 220], ['ops/observability/docker-compose.observability.yml', 155],
      ['ops/observability/.env.observability.example', 45], ['ops/backup/pitr-drill.sh', 195],
      ['ops/security/bootstrap-tr-host.sh', 145], ['docs/ops/TR_SOVEREIGN_CUTOVER_GUIDE.md', 175],
      ['Backend/tests/evre7-gl-p1-golive-pack.test.js', 225],
    ];
    for (const [rel, maxL] of ceilings) {
      const lines = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(lines <= maxL, `${rel} satir tavani asildi: ${lines} > ${maxL}`);
    }
    assert.equal(execFileSync('git', ['diff', '--', ...RED_LIST_FILES], { cwd: ROOT_DIR, encoding: 'utf8' }), '');
  });
});
