import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { verifyPgSchemaParity } from './seal-pg-schema-diff.mjs';
import { verifyDualDesignSeals } from './seal-command-theme.mjs';
import {
  DEFAULT_EXEMPT_PATHS,
  MAX_OPERATIONAL_CHUNK_KB,
  auditDistChunks,
  evaluateLineRatchet,
  loadSealedShowcaseFiles,
} from './ai-gate.mjs';
import { auditContext } from './context-audit.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const MAX_CANONICAL_BOOT_TOKENS = 7800;

const countLines = (c) => (!c ? 0 : c.endsWith('\n') ? c.split('\n').length - 1 : c.split('\n').length);
const toRel = (rootDir, full) => path.relative(rootDir, full).replace(/\\/g, '/');

function walkFiles(dirPath, filterFn, acc = []) {
  if (!fs.existsSync(dirPath)) return acc;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) walkFiles(full, filterFn, acc);
    else if (entry.isFile() && filterFn(full)) acc.push(full);
  }
  return acc;
}

export function verifyBugLedgerManifest(rootDir = ROOT_DIR) {
  const ledgerPath = path.join(rootDir, 'docs', 'audit', 'bug-ledger.json');
  if (!fs.existsSync(ledgerPath)) return { ok: false, violations: ['docs/audit/bug-ledger.json missing'] };
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  const violations = [];
  const rootBugs = Array.isArray(ledger.root_bugs) ? ledger.root_bugs : [];
  const splitItems = Array.isArray(ledger.split_and_feature_items) ? ledger.split_and_feature_items : [];
  const openCount = rootBugs.filter((b) => b.status !== 'CLOSED').length;

  if (ledger.summary?.total_cataloged_ids !== 64) violations.push(`summary.total_cataloged_ids=${ledger.summary?.total_cataloged_ids} !== 64`);
  if (ledger.summary?.root_bugs_total !== 60 || rootBugs.length !== 60) violations.push(`root_bugs length=${rootBugs.length} !== 60`);
  if (ledger.summary?.root_bugs_closed !== 60 || ledger.summary?.root_bugs_open !== 0 || openCount !== 0) {
    violations.push(`open root bugs detected: open=${openCount}`);
  }
  if (ledger.summary?.split_items_total !== 4 || splitItems.length !== 4) violations.push(`split_and_feature_items length=${splitItems.length} !== 4`);

  const seenIds = new Set();
  for (const item of [...rootBugs, ...splitItems]) {
    if (!item.id || seenIds.has(item.id)) violations.push(`duplicate or missing bug id: ${item.id}`);
    seenIds.add(item.id);
    if (!Array.isArray(item.files) || item.files.length === 0) violations.push(`${item.id}: files[] empty`);
    for (const rel of item.files || []) {
      if (!fs.existsSync(path.join(rootDir, rel))) violations.push(`${item.id}: missing file ${rel}`);
    }
    if (!item.regression_test || !fs.existsSync(path.join(rootDir, item.regression_test))) {
      violations.push(`${item.id}: missing regression_test ${item.regression_test}`);
    }
  }
  if (seenIds.size !== 64) violations.push(`unique cataloged ids=${seenIds.size} !== 64`);
  return { ok: violations.length === 0, rootBugsCount: rootBugs.length, splitCount: splitItems.length, violations };
}

export async function verifyRootInvariants(options = {}) {
  const rootDir = options.rootDir || ROOT_DIR;
  const checks = [];
  const push = (id, pass, summary, details = []) => checks.push({ id, status: pass ? 'PASS' : 'FAIL', summary, details });

  // 1) PG16 Dual-Schema 0-Diff + 21 Tables + org_id + RESTRICT
  if (options.skipDb) {
    checks.push({ id: '1. PG16 Dual-Schema Parity (21 Tables)', status: 'SKIP', summary: 'SKIP (--skip-db)', details: [] });
  } else {
    const pgRes = await verifyPgSchemaParity({ rootDir, pool: options.pool });
    push(
      '1. PG16 Dual-Schema Parity (21 Tables)',
      pgRes.status === 'PASS',
      `tables=${pgRes.tables}/21, cols=${pgRes.columns}, constraints=${pgRes.constraints}, indexes=${pgRes.indexes}, diffs=${pgRes.violations.length}`,
      pgRes.violations
    );
  }

  // 2) Dashboard 0 Fake Mutation Simulator & Store Zombies Purged
  const dashViolations = [];
  for (const deadStore of ['Frontend/src/store/useVehicleStore.js', 'Frontend/src/store/useAppStore.js']) {
    if (fs.existsSync(path.join(rootDir, deadStore))) dashViolations.push(`${deadStore} still exists on disk`);
  }
  for (const full of walkFiles(path.join(rootDir, 'Frontend', 'src'), (p) => /\.(?:js|jsx|ts|tsx)$/.test(p))) {
    const rel = toRel(rootDir, full);
    const src = fs.readFileSync(full, 'utf8');
    if (/\buse(?:Vehicle|App)Store\b/.test(src)) dashViolations.push(`${rel}: zombie store reference`);
    if (rel.startsWith('Frontend/src/dashboard/')) {
      if (/mode\s*:\s*['"]preview['"]|ADR-43\s+önizleme|role\.rol\s*===\s*['"]DRIVER['"]\s*\)\s*\{\s*return\s*\{\s*ok:\s*true,\s*status:\s*201/.test(src)) {
        dashViolations.push(`${rel}: fake local 201/preview mutation simulator`);
      }
    }
  }
  push('2. Zero Fake UI Mutation & Zombie Stores', dashViolations.length === 0, `${dashViolations.length} violations`, dashViolations);

  // 3) Pure DDL database.sql (0 INSERT INTO), 000..014 Lock (015 Forbidden), KARAR-4 Prune & seedKatalog.js (0 TRUNCATE)
  const ddlViolations = [];
  const dbSql = fs.readFileSync(path.join(rootDir, 'Backend', 'database.sql'), 'utf8');
  const seedKat = fs.readFileSync(path.join(rootDir, 'Backend', 'scripts', 'seedKatalog.js'), 'utf8');
  const { MIGRATIONS } = createRequire(import.meta.url)(path.join(rootDir, 'Backend', 'scripts', 'migrations.js'));
  const migVers = MIGRATIONS.map((m) => m.version);
  if (migVers.length !== 15 || !Array.from({ length: 15 }, (_, i) => `${String(i).padStart(3, '0')}_`).every((p, i) => migVers[i]?.startsWith(p)) || migVers.some((v) => /^01[5-9]_|^0[2-9]\d_/.test(v))) {
    ddlViolations.push(`migrations 000..014 lock violated (count=${migVers.length}, last=${migVers.at(-1)})`);
  }
  if (/\bINSERT\s+INTO\b/i.test(dbSql)) ddlViolations.push('Backend/database.sql contains INSERT INTO');
  if (/\bTRUNCATE\b/i.test(seedKat)) ddlViolations.push('Backend/scripts/seedKatalog.js contains TRUNCATE');
  for (const col of ['logo_url', 'uretim_yili_baslangic', 'uretim_yili_bitis', 'belge_url', 'fk_araclar_kullanici']) {
    if (new RegExp(`\\b${col}\\b`).test(dbSql)) ddlViolations.push(`Backend/database.sql contains pruned ${col}`);
  }
  const aracDdl = dbSql.match(/CREATE TABLE IF NOT EXISTS araclar\s*\(([\s\S]*?)\n\);/)?.[1] || '';
  const markaDdl = dbSql.match(/CREATE TABLE IF NOT EXISTS ref_markalar\s*\(([\s\S]*?)\n\);/)?.[1] || '';
  if (/\b(?:kullanici_id|triger_degisim_km)\b/.test(aracDdl)) ddlViolations.push('araclar DDL contains kullanici_id/triger_degisim_km');
  if (/\bkategori_id\b/.test(markaDdl)) ddlViolations.push('ref_markalar DDL contains kategori_id');
  push('3. Pure DDL, 000..014 Lock & Catalog Upsert', ddlViolations.length === 0, `${ddlViolations.length} violations (migs=000..014)`, ddlViolations);

  // 4) Tenant Wall (0 SYSTEM_ADMIN 1=1 bypass) & 0 CURRENT_DATE UTC Drift in Backend App SQL
  const beSqlViolations = [];
  for (const sub of ['middlewares', 'services', 'controllers', 'routes']) {
    for (const full of walkFiles(path.join(rootDir, 'Backend', sub), (p) => p.endsWith('.js'))) {
      const rel = toRel(rootDir, full);
      const src = fs.readFileSync(full, 'utf8');
      if (/1\s*=\s*1/.test(src)) beSqlViolations.push(`${rel}: forbidden 1=1 tenant bypass clause`);
      if (/\bCURRENT_DATE\b/i.test(src)) beSqlViolations.push(`${rel}: forbidden CURRENT_DATE UTC drift`);
      if (/::date\s+AT\s+TIME\s+ZONE/i.test(src)) beSqlViolations.push(`${rel}: forbidden ::date AT TIME ZONE session-TZ drift`);
    }
  }
  push('4. Tenant Wall (0 1=1) & TRT SQL Guard', beSqlViolations.length === 0, `${beSqlViolations.length} violations`, beSqlViolations);

  // 5) parseMeter, SVG Number.isFinite Guards & loadError Contract
  const guardViolations = [];
  const requiredGuards = [
    ['Frontend/src/dashboard/lib/parseMeter.js', /export\s+function\s+parseMeterValue/],
    ['Frontend/src/dashboard/charts/geom.js', /Number\.isFinite/],
    ['Frontend/src/dashboard/charts/Spark.jsx', /Number\.isFinite/],
    ['Frontend/src/dashboard/charts/MeterChrono.jsx', /Number\.isFinite/],
    ['Frontend/src/dashboard/charts/TopoMap.jsx', /getScreenCTM/],
    ['Frontend/src/dashboard/charts/topo.js', /MIN_BOUNDS_BUFFER_DEG\s*=\s*0\.08/],
    ['Frontend/src/dashboard/data/useLiveCommandData.js', /\bloadError\b/],
  ];
  for (const [rel, re] of requiredGuards) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full) || !re.test(fs.readFileSync(full, 'utf8'))) guardViolations.push(`${rel}: missing invariant guard ${re}`);
  }
  push('5. Meter, SVG Finite & loadError Guards', guardViolations.length === 0, `${requiredGuards.length} modules verified`, guardViolations);

  // 6) Machine-Tracked Bug Ledger (60/60 CLOSED, 0 OPEN, 4 Split)
  const ledgerRes = verifyBugLedgerManifest(rootDir);
  push('6. Bug Ledger (60/60 CLOSED, 0 OPEN)', ledgerRes.ok, `root=${ledgerRes.rootBugsCount || 0}/60 CLOSED, split=${ledgerRes.splitCount || 0}/4`, ledgerRes.violations);

  // 7) Dual Seals + <=300L (0 Ratchet) + op<=228KB + .ai/*<=7800 tok
  const budgetViolations = [];
  const dual = verifyDualDesignSeals({ rootDir });
  if (dual.status !== 'PASS') budgetViolations.push(...dual.details);

  const sealedShowcaseFiles = loadSealedShowcaseFiles(rootDir);
  const allCode = [
    ...walkFiles(path.join(rootDir, 'Frontend', 'src'), (p) => /\.(?:js|jsx|ts|tsx)$/.test(p)),
    ...walkFiles(path.join(rootDir, 'Backend'), (p) => p.endsWith('.js')),
    ...walkFiles(path.join(rootDir, 'scripts'), (p) => /\.(?:js|mjs)$/.test(p)),
  ];
  const lineMap = Object.fromEntries(allCode.map((f) => [toRel(rootDir, f), countLines(fs.readFileSync(f, 'utf8'))]));
  const baseline = JSON.parse(fs.readFileSync(path.join(rootDir, '.ai', 'gate-baseline.json'), 'utf8'));
  const ratchetCount = Object.keys(baseline.files || {}).length;
  const lineRes = evaluateLineRatchet(lineMap, baseline.files || {}, { maxNewFileLines: 300, warnFileLines: 300, exemptPaths: DEFAULT_EXEMPT_PATHS, sealedShowcaseFiles });
  if (ratchetCount > 0) budgetViolations.push(`.ai/gate-baseline.json: ratchet=${ratchetCount} !== 0`);
  for (const f of lineRes.failures) budgetViolations.push(`${f.file}:${f.lines} (${f.reason})`);

  let maxOpKb = 0;
  if (!options.skipDist) {
    const distDir = path.join(rootDir, 'Frontend', 'dist');
    if (!fs.existsSync(path.join(distDir, 'assets'))) {
      execSync('npm --prefix Frontend run build', { cwd: rootDir, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'production', VITE_API_URL: process.env.VITE_API_URL || '/api' } });
    }
    const chunkRes = auditDistChunks(distDir, { operationalLimitKb: MAX_OPERATIONAL_CHUNK_KB });
    maxOpKb = chunkRes.maxOperationalChunkKb;
    if (chunkRes.status !== 'PASS') budgetViolations.push(...chunkRes.violations);
  }

  const ctxRes = auditContext(rootDir);
  const rootConstDoc = ctxRes.canonical_memory.find((m) => m.path === '.ai/ROOT_CONSTITUTION.md');
  if (!rootConstDoc?.exists || rootConstDoc.tokens > 300 || rootConstDoc.lines > 35) {
    budgetViolations.push(`.ai/ROOT_CONSTITUTION.md budget violated: tokens=${rootConstDoc?.tokens ?? 'missing'}/300, lines=${rootConstDoc?.lines ?? 'missing'}/35`);
  }
  if (ctxRes.ceilingViolations.length > 0) budgetViolations.push(...ctxRes.ceilingViolations.map((v) => `${v.path}: ${v.detail}`));
  if (ctxRes.drift_alerts.length > 0) budgetViolations.push(...ctxRes.drift_alerts.map((d) => `${d.path}: ${d.message}`));
  if (ctxRes.summary.canonicalBootTokens > MAX_CANONICAL_BOOT_TOKENS) {
    budgetViolations.push(`.ai/* boot tokens ${ctxRes.summary.canonicalBootTokens} > ${MAX_CANONICAL_BOOT_TOKENS}`);
  }
  push(
    '7. Dual Seal & Triple Budget Lock',
    budgetViolations.length === 0,
    `seals=29+18 | ratchet=${ratchetCount} | op=${options.skipDist ? 'skip' : `${maxOpKb}/${MAX_OPERATIONAL_CHUNK_KB}KB`} | .ai=${ctxRes.summary.canonicalBootTokens}/${MAX_CANONICAL_BOOT_TOKENS}tok`,
    budgetViolations
  );

  const failed = checks.filter((c) => c.status === 'FAIL').length;
  return { ok: failed === 0, status: failed === 0 ? 'PASS' : 'FAIL', checks };
}

if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) {
  verifyRootInvariants()
    .then((res) => {
      console.log('\n=== TRUSS ROOT CONSTITUTION INVARIANTS SEAL ===');
      for (const c of res.checks) {
        console.log(`[${c.status}] ${c.id.padEnd(42)} | ${c.summary}`);
        for (const d of c.details) console.error(`   -> ${d}`);
      }
      console.log(`RESULT: ${res.status}\n`);
      process.exit(res.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error(`[seal-root-invariants] ERROR: ${err.stack || err.message}`);
      process.exit(1);
    });
}
