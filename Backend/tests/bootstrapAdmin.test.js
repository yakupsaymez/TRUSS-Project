const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const bcrypt = require('bcrypt');
const { runMigrations } = require('../scripts/migrate');
const { pool, takeExternalSnapshot, cleanupTestSuite } = require('./helpers/pgTestHarness');

const loadBootstrap = () =>
  import(pathToFileURL(path.resolve(__dirname, '../../scripts/bootstrap-admin.mjs')).href);
const loadAiGate = () =>
  import(pathToFileURL(path.resolve(__dirname, '../../scripts/ai-gate.mjs')).href);
const loadSeal = () =>
  import(pathToFileURL(path.resolve(__dirname, '../../scripts/seal-homepage.mjs')).href);

describe('V3-M1 (ADR-44): bootstrap-admin, SHA-256 Homepage Seal & Design Gate Tests', () => {
  let beforeSnap, bootstrapMod, gateMod, sealMod, tmpSchema;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    bootstrapMod = await loadBootstrap();
    gateMod = await loadAiGate();
    sealMod = await loadSeal();

    tmpSchema = `forge_m1_boot_${Date.now()}`;
    await pool.query(`CREATE SCHEMA "${tmpSchema}"`);
    await runMigrations(pool, { schema: tmpSchema });
  });

  after(async () => {
    if (tmpSchema) {
      await pool.query(`DROP SCHEMA IF EXISTS "${tmpSchema}" CASCADE`).catch(() => null);
    }
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) bootstrap-admin env & CLI dogrulamasi: zayif/<12 parola, yer tutucu email reddi & sir sizintisi yok', () => {
    const { validateBootstrapEnv, parseBootstrapCliArgs } = bootstrapMod;

    assert.throws(
      () => validateBootstrapEnv({ BOOTSTRAP_ADMIN_EMAIL: '', BOOTSTRAP_ADMIN_PASSWORD: 'StrongAdmin!2026#Key' }),
      (e) => e.code === 'INVALID_BOOTSTRAP_EMAIL'
    );
    assert.throws(
      () => validateBootstrapEnv({ BOOTSTRAP_ADMIN_EMAIL: 'admin@example.com', BOOTSTRAP_ADMIN_PASSWORD: 'StrongAdmin!2026#Key' }),
      (e) => e.code === 'INVALID_BOOTSTRAP_EMAIL'
    );
    assert.throws(
      () => validateBootstrapEnv({ BOOTSTRAP_ADMIN_EMAIL: 'ops@trussfleet.com', BOOTSTRAP_ADMIN_PASSWORD: 'Short1!aB9' }),
      (e) => e.code === 'WEAK_BOOTSTRAP_PASSWORD'
    );
    const leakedCandidate = 'changeme_super_long_12345';
    assert.throws(
      () => validateBootstrapEnv({ BOOTSTRAP_ADMIN_EMAIL: 'ops@trussfleet.com', BOOTSTRAP_ADMIN_PASSWORD: leakedCandidate }),
      (e) => e.code === 'WEAK_BOOTSTRAP_PASSWORD' && !e.message.includes(leakedCandidate)
    );
    assert.throws(
      () => validateBootstrapEnv({ BOOTSTRAP_ADMIN_EMAIL: 'ops@trussfleet.com', BOOTSTRAP_ADMIN_PASSWORD: 'AAAAAAAAAAAAAA' }),
      (e) => e.code === 'WEAK_BOOTSTRAP_PASSWORD'
    );
    assert.throws(() => parseBootstrapCliArgs(['--bad-flag']), /Gecersiz bayrak/);
    assert.throws(() => parseBootstrapCliArgs(['--env-file']), /dosya yolu zorunludur/);
  });

  it('2) bootstrap-admin PG16 yarisi (4x Promise.all pg_advisory_xact_lock) & idempotent NO-OP (veri ezmeme)', async () => {
    const { bootstrapSystemAdmin } = bootstrapMod;
    const secretPw = 'TrussM1#SodiumSteel99!';
    const baseEnv = {
      BOOTSTRAP_ADMIN_EMAIL: 'Root.Admin@TrussFleet.com',
      BOOTSTRAP_ADMIN_PASSWORD: secretPw,
      BOOTSTRAP_ADMIN_NAME: 'TRUSS Root Operatör',
    };

    const raceResults = await Promise.all(
      Array.from({ length: 4 }, () =>
        bootstrapSystemAdmin({ env: baseEnv, pool, schema: tmpSchema, bcryptRounds: 4 })
      )
    );

    const createdList = raceResults.filter((r) => r.created === true && r.status === 'CREATED');
    const noopList = raceResults.filter((r) => r.created === false && r.status === 'NOOP');
    assert.equal(createdList.length, 1);
    assert.equal(noopList.length, 3);
    assert.equal(createdList[0].user.email, 'root.admin@trussfleet.com');
    assert.equal(createdList[0].user.role, 'SYSTEM_ADMIN');
    assert.equal(createdList[0].user.aktif_mi, true);
    assert.equal(JSON.stringify(raceResults).includes(secretPw), false);

    // 2nd call with completely different email & password must be safe NO-OP without overwriting
    const secondCall = await bootstrapSystemAdmin({
      env: {
        BOOTSTRAP_ADMIN_EMAIL: 'other.admin@trussfleet.com',
        BOOTSTRAP_ADMIN_PASSWORD: 'AnotherDifferent#Pass88!',
        BOOTSTRAP_ADMIN_NAME: 'Üzerine Yazmamalı',
      },
      pool,
      schema: tmpSchema,
      bcryptRounds: 4,
    });
    assert.equal(secondCall.ok, true);
    assert.equal(secondCall.created, false);
    assert.equal(secondCall.status, 'NOOP');
    assert.equal(secondCall.user.email, 'root.admin@trussfleet.com');

    const dbRows = (await pool.query(`SELECT * FROM "${tmpSchema}".users`)).rows;
    assert.equal(dbRows.length, 1);
    assert.equal(dbRows[0].ad_soyad, 'TRUSS Root Operatör');
    assert.equal(await bcrypt.compare(secretPw, dbRows[0].sifre), true);
  });

  it('3) bootstrap-admin email cakismasi: aktif SYSTEM_ADMIN yokken mevcut kullanici e-postasini ezmez', async () => {
    const conflictSchema = `${tmpSchema}_conflict`;
    await pool.query(`CREATE SCHEMA "${conflictSchema}"`);
    try {
      await runMigrations(pool, { schema: conflictSchema });
      const orgRes = await pool.query(
        `INSERT INTO "${conflictSchema}".organizations (unvan, plan_tipi, aktif)
         VALUES ('Çakışma Test Kurumu', 'ENTERPRISE', TRUE) RETURNING org_id`
      );
      const hash = await bcrypt.hash('ExistingFleetMgr#123', 4);
      await pool.query(
        `INSERT INTO "${conflictSchema}".users (ad_soyad, email, sifre, org_id, role, aktif_mi)
         VALUES ('Mevcut Müdür', 'taken@trussfleet.com', $1, $2, 'FLEET_MANAGER', TRUE)`,
        [hash, orgRes.rows[0].org_id]
      );

      await assert.rejects(
        () =>
          bootstrapMod.bootstrapSystemAdmin({
            env: {
              BOOTSTRAP_ADMIN_EMAIL: 'taken@trussfleet.com',
              BOOTSTRAP_ADMIN_PASSWORD: 'NewSystemAdmin#Pass77!',
            },
            pool,
            schema: conflictSchema,
            bcryptRounds: 4,
          }),
        (err) => err.code === 'BOOTSTRAP_EMAIL_CONFLICT'
      );

      const check = (await pool.query(`SELECT role, sifre FROM "${conflictSchema}".users WHERE email = 'taken@trussfleet.com'`)).rows[0];
      assert.equal(check.role, 'FLEET_MANAGER');
      assert.equal(check.sifre, hash);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${conflictSchema}" CASCADE`).catch(() => null);
    }
  });

  it('4) ADR-44 ai-gate & SHA-256 Homepage Muhru: <=300 satir, token kilidi, recharts/3D izolasyonu ve HOMEPAGE_SEAL_BROKEN', () => {
    const { evaluateLineRatchet, isAllowedRawColorPath, scanThemeHygiene, scanForbiddenImports } = gateMod;
    const { sealHomepage, verifyHomepageSeal } = sealMod;

    // <=300 hard ceiling when 0-ratchet
    const over300 = evaluateLineRatchet({ 'Frontend/src/command/Page.jsx': 301 }, {});
    assert.equal(over300.status, 'FAIL');
    assert.equal(evaluateLineRatchet({ 'Frontend/src/command/Page.jsx': 300 }, {}).status, 'PASS');

    // Raw color path whitelist & AI palette ban
    assert.equal(isAllowedRawColorPath('Frontend/src/index.css'), true);
    assert.equal(isAllowedRawColorPath('Frontend/src/styles/tokens.css'), true);
    assert.equal(isAllowedRawColorPath('Frontend/src/showcase/Hero.jsx'), true);
    assert.equal(isAllowedRawColorPath('Frontend/src/command/Shell.jsx'), false);

    assert.equal(scanThemeHygiene('color: #ff5b14; border: 1px solid rgba(233,228,216,0.12);', { allowRawColors: true }).length, 0);
    assert.equal(scanThemeHygiene('color: #ff5b14;', { allowRawColors: false })[0].rule, 'raw-hex-color');
    assert.equal(scanThemeHygiene('<div className="bg-indigo-500 text-cyan-400" />', { allowRawColors: true }).length, 1);

    // Recharts tombstone, 3D showcase isolation & ADR-46 V2/Shadcn/Radix/Luma resurrection lock
    assert.equal(scanForbiddenImports("import { BarChart } from 'recharts';", 'Frontend/src/showcase/X.jsx')[0].rule, 'recharts-tombstone');
    assert.equal(scanForbiddenImports("import * as THREE from 'three';", 'Frontend/src/command/Map.jsx')[0].rule, 'showcase-3d-isolation');
    assert.equal(scanForbiddenImports("import gsap from 'gsap';\nimport Lenis from 'lenis';", 'Frontend/src/showcase/Scene.jsx').length, 0);
    assert.equal(scanForbiddenImports("import X from '@/pages/v2/Filo';", 'Frontend/src/App.js')[0].rule, 'legacy-v2-import');
    assert.equal(scanForbiddenImports("import { Button } from '@/components/ui/button';", 'Frontend/src/App.js')[0].rule, 'shadcn-ui-import');
    assert.equal(scanForbiddenImports("import * as Dialog from '@radix-ui/react-dialog';", 'Frontend/src/App.js')[0].rule, 'radix-ui-import');
    assert.equal(scanForbiddenImports("import { ThemeProvider } from '@/components/theme-provider';", 'Frontend/src/App.js')[0].rule, 'theme-provider-import');
    assert.equal(scanThemeHygiene('<div className="bg-background text-muted-foreground" />', { allowRawColors: false })[0].rule, 'legacy-luma-token');

    // Cryptographic SHA-256 seal lifecycle
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-seal-m1-'));
    try {
      const showcaseDir = path.join(tmpRoot, 'Frontend', 'src', 'showcase');
      const sealPath = path.join(tmpRoot, '.ai', 'homepage-seal.json');
      fs.mkdirSync(path.dirname(sealPath), { recursive: true });
      fs.writeFileSync(sealPath, JSON.stringify({ sealed: false, files: {} }));

      assert.equal(verifyHomepageSeal({ rootDir: tmpRoot }).status, 'PASS');

      fs.mkdirSync(showcaseDir, { recursive: true });
      const heroFile = path.join(showcaseDir, 'HeroCanvas.jsx');
      fs.writeFileSync(heroFile, 'export const v = 1;\n');

      // Showcase exists while sealed=false -> HOMEPAGE_SEAL_BROKEN
      const unsealedRes = verifyHomepageSeal({ rootDir: tmpRoot });
      assert.equal(unsealedRes.status, 'FAIL');
      assert.equal(unsealedRes.code, 'HOMEPAGE_SEAL_BROKEN');

      // Seal -> PASS
      sealHomepage({ rootDir: tmpRoot });
      assert.equal(verifyHomepageSeal({ rootDir: tmpRoot }).status, 'PASS');

      // 1-byte mutation -> HOMEPAGE_SEAL_BROKEN
      fs.writeFileSync(heroFile, 'export const v = 2;\n');
      assert.equal(verifyHomepageSeal({ rootDir: tmpRoot }).code, 'HOMEPAGE_SEAL_BROKEN');

      // Restore & add unsealed file -> HOMEPAGE_SEAL_BROKEN
      fs.writeFileSync(heroFile, 'export const v = 1;\n');
      const rogueFile = path.join(showcaseDir, 'Rogue.jsx');
      fs.writeFileSync(rogueFile, '// unsealed\n');
      assert.equal(verifyHomepageSeal({ rootDir: tmpRoot }).code, 'HOMEPAGE_SEAL_BROKEN');

      // Remove rogue, then delete sealed file -> HOMEPAGE_SEAL_BROKEN
      fs.unlinkSync(rogueFile);
      assert.equal(verifyHomepageSeal({ rootDir: tmpRoot }).status, 'PASS');
      fs.unlinkSync(heroFile);
      assert.equal(verifyHomepageSeal({ rootDir: tmpRoot }).code, 'HOMEPAGE_SEAL_BROKEN');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
