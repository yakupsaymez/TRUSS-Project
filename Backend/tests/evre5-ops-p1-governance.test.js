const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT_DIR = path.resolve(__dirname, '../..');

const RED_LIST_FILES = [
  'Backend/tests/evre1b-w3.test.js',
  'Frontend/src/dashboard/adapters/liveOpsAdapter.js',
  'scripts/seed-demo-env.mjs',
  'Backend/tests/prodShield.test.js',
  'scripts/live-e2e-s3-checks.mjs',
  'scripts/live-e2e-smoke.mjs',
  'Backend/tests/evre1a-models.test.js',
  'Frontend/src/dashboard/adapters/liveAdapter.js',
  'Backend/scripts/migrations.js',
  'Backend/services/bakimWriteService.js',
];

const OPS_P1_CODE_FILES = [
  'scripts/ops-secret-scan.mjs',
  'scripts/ops-ci-chrome-wrapper.sh',
  'scripts/ops-collect-blackbox.sh',
  'scripts/ops-github-rulesets.sh',
  'Backend/tests/evre5-ops-p1-governance.test.js',
];

const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

describe('EVRE 5 / V3.1-OPS — PAKET 1 (OPS-P1): Kurumsal Yönetişim, Sır/CVE Kalkanı, CI Kara Kutu & Rulesets', () => {
  it('1) ops-secret-scan.mjs: Gercek repo taramasinda 0 ihlal (database.sql, .env.example ve TrussDemo!2026#S2 sifir sahte-pozitif)', async () => {
    const mod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-secret-scan.mjs')).href);
    const entries = mod.collectRepositoryEntries(ROOT_DIR);
    assert.ok(entries.length >= 400, `Beklenenden az dosya tarandi: ${entries.length}`);

    const repoScan = mod.scanRepositoryEntries(entries);
    assert.equal(repoScan.ok, true, `Gercek repoda sahte-pozitif ihlal: ${JSON.stringify(repoScan.violations)}`);
    assert.equal(repoScan.violations.length, 0);

    const dbSql = fs.readFileSync(path.join(ROOT_DIR, 'Backend/database.sql'), 'utf8');
    const envEx = fs.readFileSync(path.join(ROOT_DIR, 'Backend/.env.example'), 'utf8');
    assert.deepEqual(mod.scanFileEntry('Backend/database.sql', dbSql), []);
    assert.deepEqual(mod.scanFileEntry('Backend/.env.example', envEx), []);
    assert.deepEqual(mod.scanFileEntry('Backend/.env.production.example', 'DEMO_PASS=TrussDemo!2026#S2\nJWT_SECRET=TrussDemo!2026#S2\n'), []);
  });

  it('2) ops-secret-scan.mjs: Sentetik sizinti, yetkisiz SQL/dump, .local-vault ve parcali AKIA/ghp_/PRIVATE KEY yakalama (%100)', async () => {
    const mod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-secret-scan.mjs')).href);
    const fakeAws = ['AKIA', '9Z8X7C6V5B4N3M2L'].join('');
    const fakeGhp = ['ghp_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9'].join('');
    const fakePem = ['-----BEGIN ', 'RSA ', 'PRIVATE KEY-----'].join('');

    const syntheticEntries = [
      { path: '.env.production', content: 'NODE_ENV=production\n' },
      { path: '.local-vault/leak.pdf', content: null },
      { path: 'backup.dump', content: null },
      { path: 'unauthorized.sql', content: 'SELECT 1;\n' },
      { path: 'Backend/database.sql', content: 'CREATE TABLE t (id int);\nCOPY public.users (id) FROM stdin;\n' },
      { path: 'Backend/config/leaked.js', content: `const k = "${fakeAws}";\nconst g = "${fakeGhp}";\nconst p = "${fakePem}";\n` },
    ];

    const res = mod.scanRepositoryEntries(syntheticEntries);
    assert.equal(res.ok, false);
    const byRule = new Set(res.violations.map((v) => `${v.path}:${v.rule}`));
    assert.ok(byRule.has('.env.production:forbidden-env-file'));
    assert.ok(byRule.has('.local-vault/leak.pdf:forbidden-local-vault'));
    assert.ok(byRule.has('backup.dump:forbidden-secret-artifact'));
    assert.ok(byRule.has('unauthorized.sql:unauthorized-sql-file'));
    assert.ok(byRule.has('Backend/database.sql:sql-data-dump-leak'));
    assert.ok(byRule.has('Backend/config/leaked.js:aws-access-key-id'));
    assert.ok(byRule.has('Backend/config/leaked.js:github-pat-classic'));
    assert.ok(byRule.has('Backend/config/leaked.js:private-key-header'));
  });

  it('3) GitHub is akislari (ci, nightly-audit, release), Dependabot ve U1 ENOLOCK kilit uyumu', () => {
    const ciYml = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/ci.yml'), 'utf8');
    const nightlyYml = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/nightly-audit.yml'), 'utf8');
    const releaseYml = fs.readFileSync(path.join(ROOT_DIR, '.github/workflows/release.yml'), 'utf8');
    const dependabotYml = fs.readFileSync(path.join(ROOT_DIR, '.github/dependabot.yml'), 'utf8');
    const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'Backend/package-lock.json')));
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'Frontend/package-lock.json')));
    const hasRootLock = fs.existsSync(path.join(ROOT_DIR, 'package-lock.json'));

    assert.equal(rootPkg.scripts['sec:secrets'], 'node scripts/ops-secret-scan.mjs');
    assert.match(rootPkg.scripts['sec:audit'], /npm --prefix Backend audit --omit=dev --audit-level=high/);
    assert.match(rootPkg.scripts['sec:audit'], /npm --prefix Frontend audit --omit=dev --audit-level=high/);

    for (const token of [
      'concurrency:', 'core-and-seals:', 'live-browser-and-stress:', 'docker/setup-buildx-action@v3',
      'npm run sec:secrets', 'npm run sec:audit', 'npm run test:live', 'npm run test:stress',
      'npm run seed:demo', 'VACUUM (ANALYZE)', 'npm run preflight:prod', 'if: failure()',
      'ops-collect-blackbox.sh', 'truss-ci-blackbox-',
    ]) {
      assert.ok(ciYml.includes(token), `ci.yml icinde eksik kontrat: ${token}`);
    }
    assert.equal(/^\s*needs:\s*core-and-seals\b/m.test(ciYml), false, 'ci.yml icinde core-and-seals ve live-browser-and-stress paralel baslamali');

    for (const token of [
      'schedule:', 'workflow_dispatch:', 'concurrency:', 'npm run sec:secrets', 'npm run sec:audit',
      'npm run seal:schema', 'npm run seal:invariants', 'npm run test:core', 'npm run test:live',
      'npm run test:stress', 'npm run seed:demo', 'VACUUM (ANALYZE)', 'npm run preflight:prod',
      'if: failure()', 'truss-nightly-blackbox-',
    ]) {
      assert.ok(nightlyYml.includes(token), `nightly-audit.yml icinde eksik kontrat: ${token}`);
    }

    for (const token of [
      "'v*'", 'contents: write', 'concurrency:', 'cancel-in-progress: false', 'npm run sec:secrets',
      'npm run sec:audit', 'ai-gate.mjs', 'npm run seal:schema', 'npm run seal:invariants',
      'npm run test:core', 'gh release view', 'gh release create',
    ]) {
      assert.ok(releaseYml.includes(token), `release.yml icinde eksik kontrat: ${token}`);
    }

    for (const token of ['/Backend', '/Frontend', 'github-actions', 'Europe/Istanbul', 'three', 'vite', 'react', 'express', 'pg', 'version-update:semver-major']) {
      assert.ok(dependabotYml.includes(token), `dependabot.yml icinde eksik kontrat: ${token}`);
    }

    // U1 kilidi: Hicbir is akisinda korumasiz ciplak satir-basi `npm ci` olamaz; kok lock yoksa Dependabot/audit koke dokunamaz
    for (const [name, yml] of [['ci.yml', ciYml], ['nightly-audit.yml', nightlyYml], ['release.yml', releaseYml]]) {
      assert.equal(/^\s*npm\s+ci\s*$/m.test(yml), false, `${name} icinde korumasiz kok 'npm ci' tespit edildi`);
      assert.match(yml, /npm --prefix Backend ci/);
      assert.match(yml, /npm --prefix Frontend ci/);
    }
    if (!hasRootLock) {
      assert.equal(/(?:^|&&|\|\|)\s*npm\s+audit\b/.test(rootPkg.scripts['sec:audit']), false);
      assert.equal(/package-ecosystem:\s*"npm"[\s\S]{0,60}?directory:\s*"\/"\s*$/m.test(dependabotYml), false);
    }
  });

  it('4) Rulesets semasi, ops-github-rulesets.sh --dry-run (exit 0) ve kara kutu izole teshis paketi', () => {
    const out = execFileSync('bash', [path.join(ROOT_DIR, 'scripts/ops-github-rulesets.sh'), '--dry-run'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    assert.match(out, /Offline schema verified/);

    const tmpBlackbox = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-bb-test-'));
    const tmpCiLogs = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-cilog-test-'));
    try {
      fs.writeFileSync(path.join(tmpCiLogs, 'sample.log'), 'live-check-ok\n', 'utf8');
      execFileSync('bash', [path.join(ROOT_DIR, 'scripts/ops-collect-blackbox.sh')], {
        cwd: ROOT_DIR,
        env: { ...process.env, BLACKBOX_DIR: tmpBlackbox, CI_LOG_DIR: tmpCiLogs },
        encoding: 'utf8',
      });
      assert.ok(fs.existsSync(path.join(tmpBlackbox, 'meta.txt')));
      assert.ok(fs.existsSync(path.join(tmpBlackbox, 'logs/sample.log')));
      assert.ok(fs.existsSync(path.join(tmpBlackbox, 'pg/table-row-counts.txt')));
      assert.ok(fs.existsSync(path.join(tmpBlackbox, 'pg/pg-stat-activity.txt')));
    } finally {
      fs.rmSync(tmpBlackbox, { recursive: true, force: true });
      fs.rmSync(tmpCiLogs, { recursive: true, force: true });
    }
  });

  it('5) 10 kirmizi liste dosyasinda 0 diff ve OPS-P1 yeni betik/test dosyalarinda <= 225 satir & +x kilidi', () => {
    const diffWork = execFileSync('git', ['diff', '--', ...RED_LIST_FILES], { cwd: ROOT_DIR, encoding: 'utf8' });
    const diffStaged = execFileSync('git', ['diff', '--cached', '--', ...RED_LIST_FILES], { cwd: ROOT_DIR, encoding: 'utf8' });
    assert.equal(diffWork, '', `Kirmizi listede calisma agaci diff tespit edildi:\n${diffWork}`);
    assert.equal(diffStaged, '', `Kirmizi listede sahnelenmis diff tespit edildi:\n${diffStaged}`);

    for (const rel of OPS_P1_CODE_FILES) {
      const full = path.join(ROOT_DIR, rel);
      assert.ok(fs.existsSync(full), `Eksik OPS-P1 dosyasi: ${rel}`);
      const lines = countLines(fs.readFileSync(full, 'utf8'));
      assert.ok(lines <= 225, `${rel} satir tavani asildi: ${lines} > 225`);
      if (rel.endsWith('.sh')) {
        const mode = fs.statSync(full).mode;
        assert.ok((mode & 0o111) !== 0, `${rel} calistirilabilir (+x) degil`);
      }
    }
  });
});
