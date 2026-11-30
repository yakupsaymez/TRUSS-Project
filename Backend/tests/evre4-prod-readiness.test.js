const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const express = require('express');
const { Pool } = require('pg');
const { createApp } = require('../server');
const { createGracefulShutdown } = require('../utils/gracefulShutdown');
const { parseTrustProxy } = require('../utils/validateEnv');
const { assertProdReadiness, normalizeServerTrustProxy } = require('../utils/prodReadinessGuard');
const { MAX_TRACKED_KEYS, createRateLimiter, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const { CRON_ADVISORY_LOCK_KEY, withAdvisoryLock, runNotificationChecks } = require('../services/notificationScheduler');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { runMigrations } = require('../scripts/migrate');
const { pool, createTestOrg, createTestUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters } = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');

function resolveDbConnConfig(databaseOverride = null) {
  const url = (process.env.DATABASE_URL || '').trim();
  if (url) {
    const parsed = new URL(url);
    if (databaseOverride) parsed.pathname = `/${databaseOverride}`;
    return { connectionString: parsed.toString(), dbName: databaseOverride || parsed.pathname.replace(/^\//, ''), envPg: {} };
  }
  const dbName = databaseOverride || process.env.DB_NAME || 'truss_db';
  const host = process.env.DB_HOST || '127.0.0.1', port = Number(process.env.DB_PORT) || 5432;
  return {
    host, port, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: dbName, dbName,
    envPg: { PGHOST: host, PGPORT: String(port), PGUSER: process.env.DB_USER || '', PGPASSWORD: process.env.DB_PASSWORD || '' },
  };
}

function findPgClientBinaries(targetMajor = 16) {
  const dirs = [
    `/usr/lib/postgresql/${targetMajor}/bin`, `/opt/homebrew/opt/postgresql@${targetMajor}/bin`,
    `/usr/local/opt/postgresql@${targetMajor}/bin`, `/Library/PostgreSQL/${targetMajor}/bin`,
    '/usr/lib/postgresql/16/bin', '/opt/homebrew/opt/postgresql@16/bin',
    '/usr/local/opt/postgresql@16/bin', '/Library/PostgreSQL/16/bin',
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin',
  ];
  for (const dir of dirs) {
    const pgDump = path.join(dir, 'pg_dump'), psql = path.join(dir, 'psql');
    if (fs.existsSync(pgDump) && fs.existsSync(psql)) return { pgDump, psql };
  }
  return { pgDump: execFileSync('which', ['pg_dump'], { encoding: 'utf8' }).trim(), psql: execFileSync('which', ['psql'], { encoding: 'utf8' }).trim() };
}

function sanitizeDumpForTargetServer(rawSql, serverVerNum) {
  return Number(serverVerNum) < 170000 ? String(rawSql).replace(/^SET\s+transaction_timeout\s*=.*;\s*$/gm, '') : String(rawSql);
}

async function collectDbVerificationDigest(targetPool) {
  const tables = (await targetPool.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname")).rows.map((r) => r.relname);
  const colCnt = (await targetPool.query("SELECT COUNT(*)::int AS c FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped")).rows[0].c;
  const conCnt = (await targetPool.query(
    `SELECT (
       (SELECT COUNT(*)::int FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid JOIN pg_namespace n ON n.oid = con.connamespace WHERE n.nspname = 'public' AND rel.relkind = 'r' AND con.contype <> 'n')
       +
       (SELECT COUNT(*)::int FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND a.attnotnull)
     )::int AS c`
  )).rows[0].c;
  const idxCnt = (await targetPool.query("SELECT COUNT(*)::int AS c FROM pg_index i JOIN pg_class tbl ON tbl.oid = i.indrelid JOIN pg_namespace n ON n.oid = tbl.relnamespace WHERE n.nspname = 'public' AND tbl.relkind = 'r'")).rows[0].c;
  const migs = (await targetPool.query('SELECT version, checksum FROM schema_migrations ORDER BY version ASC')).rows;
  const rowCounts = {};
  for (const t of tables) rowCounts[t] = (await targetPool.query(`SELECT COUNT(*)::int AS c FROM public."${t}"`)).rows[0].c;
  const sums = (await targetPool.query(`SELECT COALESCE((SELECT SUM(litre)::text FROM yakitlar),'0') AS yl, COALESCE((SELECT SUM(tutar)::text FROM yakitlar),'0') AS yt, COALESCE((SELECT SUM(maliyet)::text FROM bakimlar),'0') AS bm, COALESCE((SELECT SUM(maliyet)::text FROM parca_takip),'0') AS pm, COALESCE((SELECT SUM(tahmini_maliyet)::text FROM is_emirleri),'0') AS wt, COALESCE((SELECT SUM(gerceklesen_maliyet)::text FROM is_emirleri),'0') AS wg, COALESCE((SELECT SUM(guncel_km)::text FROM araclar),'0') AS ak`)).rows[0];
  return { tables, colCnt, conCnt, idxCnt, migs, rowCounts, sums };
}

describe('EVRE 4 — PAKET 1 (E4-P1): Production Readiness, Horizontal Scale & pg_dump DR Parity', () => {
  let beforeSnap, maxNotifIdBefore = 0;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    maxNotifIdBefore = (await pool.query('SELECT COALESCE(MAX(bildirim_id), 0)::int AS m FROM bildirim_olaylari')).rows[0].m;
    beforeSnap = await takeExternalSnapshot();
  });

  after(async () => {
    resetAllRateLimiters();
    stopAllRateLimiterCleanups();
    await pool.query('DELETE FROM bildirim_olaylari WHERE bildirim_id > $1', [maxNotifIdBefore]);
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Graceful Shutdown: ucustaki PG16/HTTP istegi 200 tamamlar, yeni baglantiyi reddeder, SIGTERM+SIGINT idempotent ve pool 1x kapanir', async () => {
    const conn = resolveDbConnConfig();
    const isoPool = new Pool(conn.connectionString ? { connectionString: conn.connectionString, max: 3 } : { ...conn, max: 3 });
    let poolEndCalls = 0, cronFinished = false, resolveEntered;
    const enteredPromise = new Promise((r) => { resolveEntered = r; });
    const origEnd = isoPool.end.bind(isoPool);
    isoPool.end = async () => { poolEndCalls += 1; return origEnd(); };

    const coreApp = createApp({ dbPool: isoPool }), hostApp = express();
    hostApp.get('/api/e4-inflight', async (_req, res) => {
      resolveEntered();
      const q = await isoPool.query('SELECT pg_sleep(0.14), 200::int AS code');
      if (coreApp.isShuttingDown()) res.setHeader('Connection', 'close');
      res.status(200).json({ ok: true, code: q.rows[0].code, cronFinished });
    });
    hostApp.use(coreApp);

    const httpServer = http.createServer(hostApp);
    await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));
    const baseUrl = `http://127.0.0.1:${httpServer.address().port}`, exitCodes = [];
    const shutdown = createGracefulShutdown({
      setShuttingDown: coreApp.setShuttingDown,
      stopScheduler: async () => { await new Promise((r) => setTimeout(r, 30)); cronFinished = true; },
      stopRateLimiters: () => {}, httpServer, pool: isoPool, timeoutMs: 5000,
      exitFn: (c) => exitCodes.push(c), logger: { log: () => {}, error: () => {} },
    });

    const inFlightFetch = fetch(`${baseUrl}/api/e4-inflight`);
    await enteredPromise;
    const pSigterm = shutdown('SIGTERM'), pSigint = shutdown('SIGINT');
    assert.equal(pSigterm, pSigint);
    const resp = await inFlightFetch;
    assert.equal(resp.status, 200);
    assert.equal((await resp.json()).code, 200);
    await Promise.all([pSigterm, pSigint]);
    assert.equal(cronFinished, true);
    assert.equal(httpServer.listening, false);
    await assert.rejects(() => fetch(`${baseUrl}/api/health`));
    assert.equal(poolEndCalls, 1);
    assert.deepEqual(exitCodes, [0]);
  });

  it('2) Yatay Olcekleme Cron Danisma Kilidi Yarisi: 2 ayri PG16 havuzunda 1 lider calisir, digeri LOCK_HELD atlar, 0 mukerrer bildirim', async () => {
    const conn = resolveDbConnConfig();
    const poolA = new Pool(conn.connectionString ? { connectionString: conn.connectionString, max: 2 } : { ...conn, max: 2 });
    const poolB = new Pool(conn.connectionString ? { connectionString: conn.connectionString, max: 2 } : { ...conn, max: 2 });
    try {
      const org = await createTestOrg('e4Cron');
      const mgr = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'e4CronMgr', yetkiler: { envanter: true, bakim: true, yakit: true, finans: true } });
      const aracId = (await pool.query(
        `INSERT INTO araclar (org_id, plaka, marka, model, yil, guncel_km, sayac_tipi, muayene_tarihi) VALUES ($1, '34E4CRN1', 'Ford', 'Cargo', 2024, 42000, 'KM', $2) RETURNING arac_id`,
        [org.org_id, gunEkleTR(bugunTR(), 3)]
      )).rows[0].arac_id;

      let contenderPromise = null;
      const leaderRes = await runNotificationChecks({
        skipEmail: true, dbPool: poolA, lockKey: CRON_ADVISORY_LOCK_KEY, includeSkipReason: true,
        onLockAcquired: async () => {
          contenderPromise = runNotificationChecks({ skipEmail: true, dbPool: poolB, lockKey: CRON_ADVISORY_LOCK_KEY, includeSkipReason: true });
          await contenderPromise;
        },
      });
      const contenderRes = await contenderPromise;
      assert.equal(leaderRes.skipped, undefined);
      assert.ok(leaderRes.belge >= 1);
      assert.deepEqual(contenderRes, { belge: 0, parca: 0, bakim: 0, skipped: 'LOCK_HELD' });
      assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM bildirim_olaylari WHERE arac_id = $1 AND user_id = $2', [aracId, mgr.user_id])).rows[0].c, 1);
      assert.deepEqual(await withAdvisoryLock(CRON_ADVISORY_LOCK_KEY, async () => 'FREE', { dbPool: poolB }), { skipped: false, result: 'FREE' });
    } finally {
      await Promise.all([poolA.end(), poolB.end()]);
    }
  });

  it('3) Coklu-Kopya Kasa Split-Brain, JWT_SECRET Entropi, CORS, TRUST_PROXY & rateLimiter MAX_TRACKED_KEYS Matrisi', () => {
    const baseProd = {
      NODE_ENV: 'production', JWT_SECRET: 'TrussV31ScaleShield!8mQ4pZ9wX2kL7rN5vB1cF6jH0yD3',
      CORS_ORIGIN: 'https://app.trussfleet.com', TRUST_PROXY: '1', VAULT_DRIVER: 's3',
      VAULT_S3_BUCKET: 'truss-prod-vault', VAULT_S3_REGION: 'eu-central-1',
      VAULT_S3_ENDPOINT: 'https://s3.eu-central-1.amazonaws.com',
      VAULT_S3_ACCESS_KEY_ID: 'AKIAPRODVALIDKEY12345', VAULT_S3_SECRET_ACCESS_KEY: 'ProdValidSecretAccessKey!9876543210',
    };
    assert.throws(() => assertProdReadiness({ ...baseProd, CLUSTER_MODE: 'multi', VAULT_DRIVER: 'local' }), (e) => e.code === 'SHARED_VAULT_REQUIRED_FOR_MULTI_INSTANCE');
    assert.throws(() => assertProdReadiness({ ...baseProd, REPLICA_COUNT: '3', VAULT_DRIVER: 'local' }), (e) => e.code === 'SHARED_VAULT_REQUIRED_FOR_MULTI_INSTANCE');
    const okMulti = assertProdReadiness({ ...baseProd, CLUSTER_MODE: 'multi', REPLICA_COUNT: '3' });
    assert.deepEqual([okMulti.ok, okMulti.multiInstance, okMulti.vaultDriver, okMulti.trustProxy], [true, true, 's3', 1]);

    const exampleJwt = (fs.readFileSync(path.join(ROOT_DIR, 'Backend/.env.example'), 'utf8').match(/^JWT_SECRET=(.+)$/m)?.[1] || '').trim();
    for (const badJwt of ['a'.repeat(32), exampleJwt, 'change-me-change-me-change-me-123456']) {
      assert.throws(() => assertProdReadiness({ ...baseProd, JWT_SECRET: badJwt }), (e) => e.codes.includes('JWT_SECRET_LOW_ENTROPY'));
    }
    assert.throws(() => assertProdReadiness({ ...baseProd, CORS_ORIGIN: '*' }), (e) => e.codes.includes('CORS_WILDCARD_FORBIDDEN'));
    assert.throws(() => assertProdReadiness({ ...baseProd, CORS_ORIGIN: '' }), (e) => e.codes.includes('CORS_ORIGIN_EMPTY'));
    assert.deepEqual(parseTrustProxy('1', { nodeEnv: 'production' }), { ok: true, value: 1 });
    assert.equal(parseTrustProxy('true', { nodeEnv: 'production' }).ok, false);
    assert.equal(normalizeServerTrustProxy('true', { nodeEnv: 'production' }).value, 1);

    assert.equal(MAX_TRACKED_KEYS, 25_000);
    const clamped = createRateLimiter({ windowMs: 60_000, max: 3, maxEntries: 999_999, cleanupIntervalMs: 0 });
    assert.equal(clamped.maxEntries, 25_000);
    assert.equal(clamped.stats({ CLUSTER_MODE: 'multi' }).scope, 'instance-local');
    const storm = createRateLimiter({ windowMs: 60_000, max: 2, maxEntries: 5, cleanupIntervalMs: 0 });
    for (let i = 0; i < 40; i += 1) storm.consume(`198.51.100.${i}`);
    assert.equal(storm.size(), 5);
    assert.ok(storm.stats().evictedKeys >= 35);
  });

  it('4) Gercek pg_dump -> Izole Gecici PG16 Geri Yukleme Esligi (21 tablo, 241 sutun, 309 kisit, 75 indeks, 000..014 & 0 satir/tutar farki)', async () => {
    await pool.query('DELETE FROM bildirim_olaylari WHERE bildirim_id > $1', [maxNotifIdBefore]);
    await cleanupTestSuite();
    const serverVerNum = Number((await pool.query('SHOW server_version_num')).rows[0]?.server_version_num || 160000);
    const { pgDump, psql } = findPgClientBinaries(Math.floor(serverVerNum / 10000) || 16), srcConn = resolveDbConnConfig();
    const tmpDb = `truss_dr_verify_${process.pid}`, dumpPath = path.join(os.tmpdir(), `${tmpDb}.sql`);
    let drPool = null;
    try {
      await pool.query(`DROP DATABASE IF EXISTS "${tmpDb}" WITH (FORCE)`);
      const srcDigest = await collectDbVerificationDigest(pool);
      execFileSync(pgDump, ['--no-owner', '--no-privileges', '--file', dumpPath, ...(srcConn.connectionString ? [srcConn.connectionString] : [srcConn.dbName])], { env: { ...process.env, ...srcConn.envPg }, stdio: 'pipe' });
      if (serverVerNum < 170000) fs.writeFileSync(dumpPath, sanitizeDumpForTargetServer(fs.readFileSync(dumpPath, 'utf8'), serverVerNum), 'utf8');
      assert.equal(/transaction_timeout/.test(sanitizeDumpForTargetServer('SET lock_timeout = 0;\nSET transaction_timeout = 0;\nSELECT 1;\n', 160004)), false);
      await pool.query(`CREATE DATABASE "${tmpDb}" TEMPLATE template0 ENCODING 'UTF8'`);
      const dstConn = resolveDbConnConfig(tmpDb);
      execFileSync(psql, ['-v', 'ON_ERROR_STOP=1', '--quiet', '--file', dumpPath, ...(dstConn.connectionString ? [dstConn.connectionString] : [tmpDb])], { env: { ...process.env, ...dstConn.envPg }, stdio: 'pipe' });

      drPool = new Pool(dstConn.connectionString ? { connectionString: dstConn.connectionString, max: 2 } : { ...dstConn, max: 2 });
      const dstDigest = await collectDbVerificationDigest(drPool);
      assert.deepEqual([dstDigest.tables.length, dstDigest.colCnt, dstDigest.conCnt, dstDigest.idxCnt, dstDigest.migs.length], [21, 241, 309, 75, 15]);
      assert.ok(dstDigest.migs[0].version.startsWith('000_') && dstDigest.migs[14].version.startsWith('014_'));
      assert.deepEqual(dstDigest, srcDigest);
    } finally {
      if (drPool) await drPool.end().catch(() => null);
      await pool.query(`DROP DATABASE IF EXISTS "${tmpDb}" WITH (FORCE)`).catch(() => null);
      fs.rmSync(dumpPath, { force: true });
    }
    assert.equal((await pool.query('SELECT 1 FROM pg_database WHERE datname = $1', [tmpDb])).rowCount, 0);
  });

  it('5) 126/126 Birlesik Envanter ve bug-ledger.json (60 kok + 4 ayrik = 64/64 CLOSED & gecerli git commit SHA) Kilidi', () => {
    const ledger = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'docs/audit/bug-ledger.json'), 'utf8'));
    assert.deepEqual([ledger.root_bugs.length, ledger.split_and_feature_items.length], [60, 4]);
    assert.ok(ledger.root_bugs.every((b) => b.status === 'CLOSED'));
    const isShallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: ROOT_DIR, encoding: 'utf8' }).trim() === 'true';
    if (isShallow) assert.equal(execFileSync('git', ['cat-file', '-t', 'HEAD'], { cwd: ROOT_DIR, encoding: 'utf8' }).trim(), 'commit');
    for (const s of ledger.split_and_feature_items) {
      assert.equal(s.evre2_status, 'CLOSED');
      assert.match(s.evre2_commit, /^[0-9a-f]{7,40}$/);
      if (!isShallow) assert.equal(execFileSync('git', ['cat-file', '-t', s.evre2_commit], { cwd: ROOT_DIR, encoding: 'utf8' }).trim(), 'commit');
    }
    assert.match(fs.readFileSync(path.join(ROOT_DIR, 'docs/audit/07_UNIFIED_3LAYER_CROSS_MATRIX.md'), 'utf8'), /25 ADD \+ 15 OPUS \+ 28 BUG \+ 22 PRUNE \+ 16 FE-BUG \+ 20 PG-BUG = 126/);
  });
});
