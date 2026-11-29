import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { verifyDualDesignSeals } from './seal-command-theme.mjs';
import { seedDemoEnvironment } from './seed-demo-env.mjs';
import {
  CANONICAL_DEMO_COUNTS,
  sleep,
  getFreePort,
  findChromeBinary,
  launchStressBrowser,
  readCanonicalDemoCounts,
} from './live-e2e-evre3-helpers.mjs';
import { runEvre3MatrixChecks } from './live-e2e-evre3-matrix-checks.mjs';
import { runEvre3RaceChecks } from './live-e2e-evre3-race-checks.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

async function main() {
  const startedAt = Date.now();
  const dualSeal = verifyDualDesignSeals({ rootDir: ROOT_DIR });
  assert.equal(dualSeal.status, 'PASS', `Tasarim muhru ihlali: ${dualSeal.details.join('; ')}`);

  if (!fs.existsSync(path.join(ROOT_DIR, 'Frontend', 'dist', 'index.html'))) {
    execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'inherit' });
  }

  const { runMigrations } = require('../Backend/scripts/migrate.js');
  const { pool, cleanupTestSuite, resetAllRateLimiters } = require('../Backend/tests/helpers/pgTestHarness.js');
  const { createApp } = require('../Backend/server.js');
  const { stopAllRateLimiterCleanups } = require('../Backend/middlewares/rateLimiter.js');

  const seedEnv = {
    ...process.env,
    NODE_ENV: 'test',
    DB_HOST: process.env.DB_HOST || '127.0.0.1',
    DB_NAME: process.env.DB_NAME || 'truss_db',
  };

  await runMigrations(pool);
  await cleanupTestSuite();
  await seedDemoEnvironment({ env: seedEnv, pool, ensureMigrations: false });
  assert.deepEqual(await readCanonicalDemoCounts(pool), CANONICAL_DEMO_COUNTS, 'Baslangic kanonik demo sayilari hatali');

  const fePort = await getFreePort();
  const feOrigin = `http://127.0.0.1:${fePort}`;
  const beServer = http.createServer(createApp({ corsOriginRaw: feOrigin }));
  await new Promise((r) => beServer.listen(0, '127.0.0.1', r));
  const bePort = beServer.address().port;

  let viteProc = null;
  let browser = null;
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-evre3-stress-'));

  try {
    viteProc = spawn(
      path.join(ROOT_DIR, 'Frontend', 'node_modules', '.bin', 'vite'),
      ['preview', '--host', '127.0.0.1', '--port', String(fePort), '--strictPort'],
      { cwd: path.join(ROOT_DIR, 'Frontend'), env: { ...process.env, VITE_PROXY_TARGET: `http://127.0.0.1:${bePort}` }, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let ready = false;
    for (let i = 0; i < 60; i += 1) {
      if (await fetch(feOrigin).then((r) => r.ok).catch(() => false)) { ready = true; break; }
      await sleep(150);
    }
    assert.equal(ready, true, 'Vite preview baslatilamadi');

    browser = await launchStressBrowser(findChromeBinary(), tmpProfile);
    const ctx = { browser, feOrigin, pool, resetAllRateLimiters };

    const matrixProof = await runEvre3MatrixChecks(ctx);
    const raceProof = await runEvre3RaceChecks(ctx);

    for (const t of browser.allTabs) {
      t.assertZeroErrors(t.label);
    }

    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);
    console.log('\n=== TRUSS EVRE 3 (E3-P3) LIVE CDP DESTRUCTIVE STRESS SUITE ===');
    console.log(`[PASS] Bolum A (9/9 Hesap + Capraz yasam dongusu + F5): ${JSON.stringify(matrixProof)}`);
    console.log(`[PASS] Bolum B (4 Acik-Cekmece Iptal Carpismasi + 5 Tarayici Yarisi): ${JSON.stringify(raceProof)}`);
    console.log(`[PASS] Sifir Beklenmeyen Hata: tabs=${browser.allTabs.length}, pageErrors=0, consoleErrors=0, elapsed=${elapsedSec}s`);
    console.log(`[PASS] ${dualSeal.summary}`);
  } finally {
    if (browser?.cdp?.ws) browser.cdp.ws.close();
    if (browser?.proc) browser.proc.kill('SIGKILL');
    if (viteProc) viteProc.kill('SIGTERM');
    await new Promise((r) => beServer.close(r)).catch(() => null);
    await cleanupTestSuite().catch(() => null);
    try {
      await seedDemoEnvironment({ env: seedEnv, pool, ensureMigrations: false });
      await pool.query('VACUUM (ANALYZE);');
      const finalCounts = await readCanonicalDemoCounts(pool);
      assert.deepEqual(finalCounts, CANONICAL_DEMO_COUNTS, `Cikis kanonik demo sayilari bozuldu: ${JSON.stringify(finalCounts)}`);
      console.log(`[PASS] Teardown Seed + VACUUM (ANALYZE): ${finalCounts.orgs}/${finalCounts.users}/${finalCounts.vehicles}/${finalCounts.yakit}/${finalCounts.bakim}/${finalCounts.anomali}\n`);
    } finally {
      try { resetAllRateLimiters(); stopAllRateLimiterCleanups(); } catch { /* noop */ }
      await pool.end().catch(() => null);
      fs.rmSync(tmpProfile, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(`\n[FAIL] live-e2e-evre3-runner: ${err.stack || err.message}`);
  process.exit(1);
});
