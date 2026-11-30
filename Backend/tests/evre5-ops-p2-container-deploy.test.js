const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const pool = require('../db');
const { createApp } = require('../server');
const { stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');

const ROOT_DIR = path.resolve(__dirname, '../..');
const RED_LIST_FILES = [
  'Backend/tests/evre1b-w3.test.js', 'Frontend/src/dashboard/adapters/liveOpsAdapter.js',
  'scripts/seed-demo-env.mjs', 'Backend/tests/prodShield.test.js',
  'scripts/live-e2e-s3-checks.mjs', 'scripts/live-e2e-smoke.mjs',
  'Backend/tests/evre1a-models.test.js', 'Frontend/src/dashboard/adapters/liveAdapter.js',
  'Backend/scripts/migrations.js', 'Backend/services/bakimWriteService.js',
];
const OPS_P2_BOUNDED_FILES = ['ops/backup/pg-backup.sh', 'ops/deploy/deploy-with-rollback.sh', 'scripts/ops-ci-container-smoke.sh', 'Backend/tests/evre5-ops-p2-container-deploy.test.js'];
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

describe('EVRE 5 / V3.1-OPS — PAKET 2 (OPS-P2): Node 22 Non-Root Konteyner, GHCR, Nginx/PG16 Yığını & Otomatik Geri Alma', () => {
  after(async () => { stopAllRateLimiterCleanups(); await pool.end().catch(() => null); });

  it('1) Dockerfile, .dockerignore ve Backend/server.js üretim SPA (../Frontend/dist + /api/health) kontratı', async () => {
    const dockerfile = fs.readFileSync(path.join(ROOT_DIR, 'Dockerfile'), 'utf8');
    const dockerignore = fs.readFileSync(path.join(ROOT_DIR, '.dockerignore'), 'utf8');
    assert.ok(countLines(dockerfile) <= 110, `Dockerfile <= 110L olmalı: ${countLines(dockerfile)}`);
    assert.equal(/Backend\/src\b/.test(dockerfile), false, 'Dockerfile içinde Backend/src yasaktır');
    for (const token of [
      'FROM node:22-alpine AS frontend-build', 'FROM node:22-alpine AS backend-deps', 'FROM node:22-alpine AS runtime',
      'npm ci --omit=dev', 'apk add --no-cache tini', 'USER node', 'EXPOSE 3000', 'HEALTHCHECK', '/api/health',
      'Backend/database.sql', 'Backend/scripts', 'Frontend/dist', 'ENTRYPOINT ["/sbin/tini", "--"]', 'CMD ["node", "Backend/server.js"]',
    ]) {
      assert.ok(dockerfile.includes(token), `Dockerfile içinde eksik kontrat: ${token}`);
    }
    for (const ignored of ['.env', '.env.*', '.local-vault', 'Backend/.local-vault', '*.dump', 'Backend/tests', 'scripts/live-e2e-*']) {
      assert.ok(dockerignore.includes(ignored), `.dockerignore içinde eksik dışlama: ${ignored}`);
    }
    assert.equal(/^\s*\*\.sql\s*$/m.test(dockerignore), false, '.dockerignore genel *.sql dışlamasıyla database.sql silmemeli');
    assert.ok(dockerignore.includes('!Backend/database.sql'));

    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-ops-p2-dist-'));
    fs.mkdirSync(path.join(tmpDist, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(tmpDist, 'index.html'), '<!doctype html><html><body>TRUSS-VITRIN-OK</body></html>');
    fs.writeFileSync(path.join(tmpDist, 'assets/index-test.js'), 'export const ok = 1;');
    const app = createApp({
      dbPool: { query: async () => ({ rows: [{ '?column?': 1 }] }) },
      nodeEnv: 'production', trustProxyRaw: '1', corsOriginRaw: 'https://app.trussfleet.com', staticDistDir: tmpDist,
    });
    const srv = http.createServer(app);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
      const [hRes, rootRes, spaRes, assetRes, api404] = await Promise.all([
        fetch(`${base}/api/health`), fetch(`${base}/`), fetch(`${base}/app`),
        fetch(`${base}/assets/index-test.js`), fetch(`${base}/api/olmayan-uc`),
      ]);
      assert.equal(hRes.status, 200);
      assert.deepEqual((await hRes.json()).status, 'ok');
      assert.equal(rootRes.status, 200);
      assert.match(await rootRes.text(), /TRUSS-VITRIN-OK/);
      assert.equal(spaRes.status, 200);
      assert.equal(assetRes.status, 200);
      assert.match(String(assetRes.headers.get('cache-control')), /immutable/);
      assert.equal(api404.status, 404);
    } finally {
      await new Promise((r) => srv.close(r));
      fs.rmSync(tmpDist, { recursive: true, force: true });
    }

    // Canlı süreç duman testi: CMD ["node", "Backend/server.js"] + canlı PG16 + SIGTERM zarif kapanış (exit 0)
    const freePort = await new Promise((resolve, reject) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close((e) => (e ? reject(e) : resolve(p))); });
    });
    const child = spawn(process.execPath, ['Backend/server.js'], {
      cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env, NODE_ENV: 'production', PORT: String(freePort),
        JWT_SECRET: 'TrussV31ScaleShield!8mQ4pZ9wX2kL7rN5vB1cF6jH0yD3', CORS_ORIGIN: 'https://app.trussfleet.com',
        TRUST_PROXY: '1', VAULT_DRIVER: 's3', DOC_VAULT_DRIVER: 's3', VAULT_S3_BUCKET: 'truss-smoke',
        S3_BUCKET: 'truss-smoke', S3_REGION: 'auto', S3_ENDPOINT: 'https://s3.eu-central-1.amazonaws.com',
        S3_ACCESS_KEY_ID: 'AKIAPRODVALIDKEY12345', S3_SECRET_ACCESS_KEY: 'ProdSmokeSecretKey!9876543210',
      },
    });
    try {
      let liveOk = false;
      for (let i = 0; i < 30; i += 1) {
        liveOk = await fetch(`http://127.0.0.1:${freePort}/api/health`).then((r) => r.status === 200).catch(() => false);
        if (liveOk) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(liveOk, true, 'Canlı node Backend/server.js /api/health 200 dönmedi');
      if (fs.existsSync(path.join(ROOT_DIR, 'Frontend/dist/index.html'))) {
        assert.equal((await fetch(`http://127.0.0.1:${freePort}/`)).status, 200);
      }
      const exitCode = await new Promise((resolve) => { child.once('exit', (code) => resolve(code)); child.kill('SIGTERM'); });
      assert.equal(exitCode, 0, 'SIGTERM sonrası node Backend/server.js exit 0 ile kapanmalı');
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  });

  it('2) docker-compose.prod.yml, nginx.conf, .env.production.example & DAY-2 OPS #1..3 + DIŞ-KALKAN-1/3/4', async () => {
    const compose = fs.readFileSync(path.join(ROOT_DIR, 'docker-compose.prod.yml'), 'utf8');
    const nginx = fs.readFileSync(path.join(ROOT_DIR, 'ops/nginx/nginx.conf'), 'utf8');
    const envProd = fs.readFileSync(path.join(ROOT_DIR, 'Backend/.env.production.example'), 'utf8');
    assert.ok(countLines(compose) <= 165 && countLines(nginx) <= 160);

    const pgServiceBlock = compose.split(/\n  truss-migrate:/)[0];
    assert.equal(/\bports:/i.test(pgServiceBlock), false, 'postgres servisi 5432 portunu dış dünyaya açamaz');
    assert.equal((compose.match(/image:\s*postgres:16-alpine/g) || []).length, 2, 'postgres ve pg-backup birebir postgres:16-alpine olmalı');
    for (const token of [
      'wal_level=replica', 'max_wal_senders=5', 'shared_preload_libraries=pg_stat_statements', 'pg_stat_statements.track=all',
      'node Backend/scripts/migrate.js && node Backend/scripts/seedKatalog.js', 'service_completed_successfully',
      'TRUST_PROXY: "1"', 'VAULT_DRIVER: ${VAULT_DRIVER:-s3}', 'stop_grace_period: 15s', 'nginx:1.27-alpine', 'truss_internal', 'truss_edge',
    ]) {
      assert.ok(compose.includes(token), `docker-compose.prod.yml eksik kontrat: ${token}`);
    }
    for (const token of [
      'limit_req_zone', 'rate=10r/m', 'burst=5 nodelay', 'rate=5r/m', 'burst=3 nodelay', 'rate=120r/m', 'burst=40 nodelay',
      'limit_req_status 429;', 'X-Content-Type-Options "nosniff" always', 'X-Frame-Options "DENY" always',
      'Strict-Transport-Security', 'Referrer-Policy "strict-origin-when-cross-origin" always', 'Permissions-Policy',
      'server_tokens off;', 'client_max_body_size 15m;', 'X-Forwarded-For', 'X-Forwarded-Proto', 'location = /api/health',
    ]) {
      assert.ok(nginx.includes(token), `nginx.conf eksik kontrat: ${token}`);
    }
    for (const token of ['DAY-2 OPS #1', 'pool_mode=session', 'DAY-2 OPS #2', 'TRUST_PROXY=1', 'DAY-2 OPS #3', 'VAULT_DRIVER=s3', 'BACKUP_KEEP_DAYS=14']) {
      assert.ok(envProd.includes(token), `.env.production.example eksik kural: ${token}`);
    }
    const secMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-secret-scan.mjs')).href);
    assert.deepEqual(secMod.scanFileEntry('Backend/.env.production.example', envProd), []);
  });

  it('3) deploy-with-rollback.sh canlı durum makinesi (Senaryo A 200 mühür + Senaryo B 500 otomatik geri alma) ve pg-backup.sh --once', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-ops-p2-deploy-'));
    const stateDir = path.join(tmpDir, 'state'), bbDir = path.join(tmpDir, 'blackbox'), bkDir = path.join(tmpDir, 'backups');
    const activeTagFile = path.join(tmpDir, 'active_tag.txt'), composeLog = path.join(tmpDir, 'compose.log'), s3Log = path.join(tmpDir, 's3.log');
    const mockCompose = path.join(tmpDir, 'mock-compose.sh'), mockCurl = path.join(tmpDir, 'mock-curl.sh');
    const mockDump = path.join(tmpDir, 'mock-pg-dump.sh'), mockRestore = path.join(tmpDir, 'mock-pg-restore.sh'), mockAws = path.join(tmpDir, 'mock-aws.sh');
    try {
      fs.writeFileSync(mockCompose, [
        '#!/usr/bin/env bash', 'set -euo pipefail',
        `echo "TAG=\${IMAGE_TAG:-unset} CMD=$*" >> "${composeLog}"`,
        'if [[ "$1" == "up" ]]; then', `  printf '%s' "\${IMAGE_TAG}" > "${activeTagFile}"`, 'fi',
        'if [[ "$1" == "logs" ]]; then echo "simulated container error trace"; fi',
      ].join('\n'), { mode: 0o755 });
      fs.writeFileSync(mockCurl, [
        '#!/usr/bin/env bash', 'set -euo pipefail',
        `ACTIVE="$(cat "${activeTagFile}" 2>/dev/null || echo none)"`,
        'if [[ "${ACTIVE}" == *"broken"* ]]; then echo "500"; exit 22; fi',
        'echo \'{"status":"ok","db":"up"}\'',
      ].join('\n'), { mode: 0o755 });

      const baseEnv = {
        ...process.env, COMPOSE_CMD: mockCompose, CURL_HEALTH_CMD: mockCurl, STATE_DIR: stateDir,
        BLACKBOX_DIR: bbDir, MAX_HEALTH_ATTEMPTS: '3', HEALTH_SLEEP_SECONDS: '0', ROLLBACK_FALLBACK_TAG: 'v3.1.1',
      };

      // Senaryo A: v3.1.1 bazından v3.1.2 sağlıklı dağıtım -> exit 0 & .last_good_image_tag === v3.1.2
      const okRun = spawnSync('bash', [path.join(ROOT_DIR, 'ops/deploy/deploy-with-rollback.sh'), 'v3.1.2'], { cwd: ROOT_DIR, env: baseEnv, encoding: 'utf8' });
      assert.equal(okRun.status, 0, okRun.stderr || okRun.stdout);
      assert.match(okRun.stdout, /DEPLOYED_TAG=v3.1.2/);
      assert.equal(fs.readFileSync(path.join(stateDir, '.last_good_image_tag'), 'utf8').trim(), 'v3.1.2');

      // Senaryo B: v3.1.3-broken dağıtımı -> /api/health 500 -> otomatik v3.1.2 geri dönüşü, kara kutu ve exit 1
      const failRun = spawnSync('bash', [path.join(ROOT_DIR, 'ops/deploy/deploy-with-rollback.sh'), 'v3.1.3-broken'], { cwd: ROOT_DIR, env: baseEnv, encoding: 'utf8' });
      assert.equal(failRun.status, 1, `Beklenen exit 1, gelen: ${failRun.status}\n${failRun.stdout}\n${failRun.stderr}`);
      assert.match(failRun.stdout, /ROLLED_BACK_TO=v3.1.2/);
      assert.equal(fs.readFileSync(activeTagFile, 'utf8').trim(), 'v3.1.2');
      assert.equal(fs.readFileSync(path.join(stateDir, '.last_good_image_tag'), 'utf8').trim(), 'v3.1.2');
      assert.ok(fs.existsSync(path.join(bbDir, 'deploy-failure-meta.txt')) && fs.existsSync(path.join(bbDir, 'container-logs.txt')));
      assert.match(fs.readFileSync(composeLog, 'utf8'), /TAG=v3\.1\.2 CMD=up -d --no-deps truss-app/);

      // pg-backup.sh --once: PG16 eşleşmesi, custom dump, pg_restore --list, sha256 ve S3 kancası
      fs.writeFileSync(mockDump, '#!/usr/bin/env sh\nif [ "$1" = "--version" ]; then echo "pg_dump (PostgreSQL) 16.6"; exit 0; fi\nfor a in "$@"; do case "$a" in --file=*) printf "PGDMP-MOCK-ARCHIVE" > "${a#--file=}" ;; esac; done\n', { mode: 0o755 });
      fs.writeFileSync(mockRestore, '#!/usr/bin/env sh\necho "; Archive TOC"\necho "1; 1259 16385 TABLE public organizations"\n', { mode: 0o755 });
      fs.writeFileSync(mockAws, `#!/usr/bin/env sh\necho "$@" >> "${s3Log}"\n`, { mode: 0o755 });
      execFileSync('sh', [path.join(ROOT_DIR, 'ops/backup/pg-backup.sh'), '--once'], {
        cwd: ROOT_DIR, encoding: 'utf8',
        env: { ...process.env, BACKUP_DIR: bkDir, PG_DUMP_BIN: mockDump, PG_RESTORE_BIN: mockRestore, AWS_CLI_BIN: mockAws, BACKUP_S3_URI: 's3://truss-backups/daily', POSTGRES_DB: 'truss_prod', POSTGRES_USER: 'truss_prod' },
      });
      const bkFiles = fs.readdirSync(bkDir);
      assert.equal(bkFiles.filter((f) => f.endsWith('.dump')).length, 1);
      assert.equal(bkFiles.filter((f) => f.endsWith('.dump.sha256')).length, 1);
      assert.match(fs.readFileSync(s3Log, 'utf8'), /s3:\/\/truss-backups\/daily\/truss_truss_prod_/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('4) release.yml (GHCR), deploy.yml, ci.yml konteyner duman kapısı, Runbook, 0-diff kırmızı liste ve <= 225L/+x kilidi', () => {
    const ciYml = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/ci.yml'), 'utf8');
    const releaseYml = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/release.yml'), 'utf8');
    const deployYml = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/deploy.yml'), 'utf8');
    const smokeSh = fs.readFileSync(path.join(ROOT_DIR, 'scripts/ops-ci-container-smoke.sh'), 'utf8');
    const runbook = fs.readFileSync(path.join(ROOT_DIR, 'docs/ops/PRODUCTION_RUNBOOK.md'), 'utf8');
    assert.ok(countLines(runbook) <= 180 && countLines(smokeSh) <= 160);
    execFileSync('bash', ['-n', path.join(ROOT_DIR, 'scripts/ops-ci-container-smoke.sh')], { cwd: ROOT_DIR });
    assert.ok(ciYml.includes('ops-ci-container-smoke.sh') && ciYml.includes('fetch-tags: true') && ciYml.includes('FORCE_JAVASCRIPT_ACTIONS_TO_NODE24'));
    for (const token of ['docker compose -f docker-compose.prod.yml', 'truss-ci-smoke:pr', 'truss-ci-smoke-net', 'nginx:1.27-alpine', '429', 'docker stop -t 15']) {
      assert.ok(smokeSh.includes(token), `ops-ci-container-smoke.sh eksik kontrat: ${token}`);
    }
    for (const token of ['verify-release-gates:', 'publish-ghcr-image:', 'needs: verify-release-gates', 'packages: write', 'ghcr.io', 'docker/setup-buildx-action@v3', 'docker/login-action@v3', '/api/health']) {
      assert.ok(releaseYml.includes(token), `release.yml eksik kontrat: ${token}`);
    }
    for (const token of ['workflow_dispatch:', 'image_tag:', 'target_env:', 'staging-then-production', 'cancel-in-progress: false', 'environment: staging', 'environment: production', 'needs: deploy-staging', 'ops/deploy/deploy-with-rollback.sh', 'dry-run']) {
      assert.ok(deployYml.includes(token), `deploy.yml eksik kontrat: ${token}`);
    }
    for (const token of ['DAY-2 OPS #1', 'DAY-2 OPS #2', 'DAY-2 OPS #3', 'DIŞ-KALKAN-1', 'DIŞ-KALKAN-2', 'DIŞ-KALKAN-3', 'DIŞ-KALKAN-4']) {
      assert.ok(runbook.includes(token), `PRODUCTION_RUNBOOK.md eksik bölüm: ${token}`);
    }
    assert.equal(execFileSync('git', ['diff', '--', ...RED_LIST_FILES], { cwd: ROOT_DIR, encoding: 'utf8' }), '');
    assert.equal(execFileSync('git', ['diff', '--cached', '--', ...RED_LIST_FILES], { cwd: ROOT_DIR, encoding: 'utf8' }), '');
    for (const rel of OPS_P2_BOUNDED_FILES) {
      const full = path.join(ROOT_DIR, rel);
      assert.ok(fs.existsSync(full) && countLines(fs.readFileSync(full, 'utf8')) <= 225, `${rel} > 225 satır`);
      if (rel.endsWith('.sh')) assert.ok((fs.statSync(full).mode & 0o111) !== 0, `${rel} +x değil`);
    }
  });
});
