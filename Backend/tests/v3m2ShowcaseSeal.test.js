const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const loadEsm = (rel) => import(pathToFileURL(path.join(ROOT_DIR, rel)).href);

describe('FORGE-V3-M2: Showcase & Login Live API, 3D Isolation & SHA-256 Seal Tests', () => {
  let srv, beforeSnap, submitLeadMod, loginAuthMod, gateMod, sealMod;
  const createdIds = [];

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();
    [submitLeadMod, loginAuthMod, gateMod, sealMod] = await Promise.all([
      loadEsm('Frontend/src/showcase/lib/submitLead.js'),
      loadEsm('Frontend/src/showcase/lib/loginAuth.js'),
      loadEsm('scripts/ai-gate.mjs'),
      loadEsm('scripts/seal-homepage.mjs'),
    ]);
  });

  beforeEach(() => {
    resetAllRateLimiters();
  });

  after(async () => {
    if (createdIds.length > 0) {
      await pool.query('DELETE FROM geri_bildirimler WHERE id = ANY($1::int[])', [createdIds]);
    }
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    if (srv) await srv.close();
    stopAllRateLimiterCleanups();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) index.html Google Fonts + SEO/OG meta & App.js iki ayri lazy rota (/ ve /login) + 10 /app/* rotasi', () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/index.html'), 'utf8');
    assert.match(html, /lang="tr"/);
    assert.match(html, /property="og:title"/);
    assert.match(html, /Big\+Shoulders\+Display/);
    assert.match(html, /Instrument\+Serif/);
    assert.match(html, /Instrument\+Sans/);
    assert.match(html, /JetBrains\+Mono/);

    const appJs = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/App.js'), 'utf8');
    const dashCtx = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/shell/context.js'), 'utf8');
    assert.match(appJs, /lazy\(\(\)\s*=>\s*import\(['"]\.\/showcase\/Showcase['"]\)\)/);
    assert.match(appJs, /lazy\(\(\)\s*=>\s*import\(['"]\.\/showcase\/Login['"]\)\)/);
    assert.match(appJs, /lazy\(\(\)\s*=>\s*import\(['"]\.\/dashboard\/Dashboard['"]\)\)/);
    assert.ok(appJs.includes('path="/app/*"'), 'Missing /app/* Dashboard route');
    for (const seg of ['filo', 'harita', 'hareketler', 'parcalar', 'is-emirleri', 'takvim', 'ekip', 'talepler', 'ayarlar']) {
      assert.ok(dashCtx.includes(`'${seg}'`), `Missing /app/${seg} view in dashboard context`);
    }
    assert.ok(appJs.includes('ProtectedRoute') && appJs.includes('ErrorBoundary') && appJs.includes('NotFoundV2'));
  });

  it('2) Kablo 1 (submitLead.js -> POST /api/geri-bildirim/vitrin): honeypot, elapsed_ms>=2500, 10..2000 mesaj & canli PG TRS-xxxxx', async () => {
    const { submitLead, validateLead, normalizeLeadPayload } = submitLeadMod;

    // 10..2000 karakter mesaj ve <=140 baslik dogrulamasi
    assert.ok(validateLead({ kanal: 'DEMO', adSoyad: 'Ali Yılmaz', firma: 'Yılmaz AŞ', iletisim: 'ali@yilmaz.com', mesaj: 'kisa' }).mesaj);
    assert.ok(validateLead({ kanal: 'DEMO', adSoyad: 'Ali Yılmaz', firma: 'Yılmaz AŞ', iletisim: 'ali@yilmaz.com', mesaj: 'x'.repeat(2001) }).mesaj);
    const norm = normalizeLeadPayload({
      kanal: 'ONERI',
      adSoyad: 'Zeynep Kaya',
      firma: 'Kaya Madencilik '.repeat(10),
      iletisim: 'zeynep@kayamaden.com.tr',
      mesaj: 'Kurumsal saha entegrasyonu hakkinda gorusmek istiyoruz.',
      elapsed_ms: 3100,
    });
    assert.ok(norm.baslik.length <= 140);
    assert.equal(norm.kategori, 'ONERI');

    const liveApiClient = {
      post: async (subPath, body) => {
        const r = await requestJson(srv.baseUrl, `/api${subPath}`, { method: 'POST', body });
        if (r.status >= 400) {
          const err = new Error(r.body?.message || 'HTTP_ERR');
          err.response = { status: r.status, data: r.body };
          throw err;
        }
        return { status: r.status, data: r.body };
      },
    };

    // Honeypot dolu -> 422 SPAM_REJECTED
    const hpRes = await submitLead({
      kanal: 'DEMO', adSoyad: 'Bot Test', firma: 'Spam Ltd', iletisim: 'bot@spam.io',
      mesaj: 'Otomatik bot mesaji denemesidir.', website: 'https://evil.bot', elapsed_ms: 5000,
    }, { apiClient: liveApiClient });
    assert.equal(hpRes.ok, false);
    assert.equal(hpRes.code, 'SPAM_REJECTED');

    // elapsed_ms < 2500 -> 422 FORM_TOO_FAST
    const fastRes = await submitLead({
      kanal: 'ILETISIM', adSoyad: 'Hızlı Test', firma: 'Hızlı AŞ', iletisim: 'hizli@test.com',
      mesaj: 'Erken gonderilen form kontrolu.', website: '', elapsed_ms: 900,
    }, { apiClient: liveApiClient });
    assert.equal(fastRes.ok, false);
    assert.equal(fastRes.code, 'FORM_TOO_FAST');

    // Canli PostgreSQL kaydi -> gercek TRS-000xx referans_kodu
    const okRes = await submitLead({
      kanal: 'DEMO',
      adSoyad: 'Murat Çelik',
      firma: 'Çelik Hafriyat A.Ş.',
      iletisim: 'murat@celikhafriyat.com.tr',
      mesaj: '48 ekskavatör ve 120 kamyonluk filomuz için canlı TRUSS demosu talep ediyoruz.',
      website: '',
      elapsed_ms: 3400,
    }, { apiClient: liveApiClient });

    assert.equal(okRes.ok, true);
    assert.equal(okRes.mode, 'live');
    assert.equal(okRes.status, 201);
    assert.match(okRes.ref, /^TRS-\d{5}$/);
    assert.equal(okRes.ref, `TRS-${String(okRes.talep.id).padStart(5, '0')}`);
    createdIds.push(okRes.talep.id);
  });

  it('3) Kablo 2 (Login.jsx & loginAuth.js): 0 3D/GSAP/Lenis importu, ?reason=expired|disabled ve 401/403/429 mesajlari', () => {
    const loginSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/Login.jsx'), 'utf8');
    assert.equal(/(?:three|gsap|lenis)/.test(loginSrc), false, 'Login.jsx must not import three/gsap/lenis');
    assert.ok(loginSrc.includes('useAuthStore') && loginSrc.includes('login__reason') && loginSrc.includes('login__form fig'));

    const { LOGIN_REASONS, resolveRedirectTarget, formatLoginError } = loginAuthMod;
    assert.equal(LOGIN_REASONS.expired.code, '401 TOKEN_EXPIRED');
    assert.equal(LOGIN_REASONS.disabled.code, '403 ACCOUNT_DISABLED');
    assert.equal(resolveRedirectTarget('/app/filo'), '/app/filo');
    assert.equal(resolveRedirectTarget({ pathname: '/app/is-emirleri', search: '?tab=acik' }), '/app/is-emirleri?tab=acik');
    assert.equal(resolveRedirectTarget('/login'), '/app');
    assert.equal(resolveRedirectTarget('//evil.example'), '/app');

    assert.match(formatLoginError({ response: { status: 401, data: {} } }), /^401 · Hatalı e-posta veya parola/);
    assert.match(formatLoginError({ response: { status: 403, data: { code: 'ACCOUNT_DISABLED', message: 'Hesap donduruldu.' } } }), /403 ACCOUNT_DISABLED · Hesap donduruldu\./);
    assert.match(formatLoginError({ response: { status: 429, headers: { 'retry-after': '60' }, data: { code: 'RATE_LIMITED' } } }), /429 HIZ SINIRI.*60 saniye/);
  });

  it('4) SHA-256 Homepage Muhru (29/29 sealed=true), ADR-45 CommandStage WebGL ortakligi & Lenis/Login izolasyonu', () => {
    const sealRes = sealMod.verifyHomepageSeal({ rootDir: ROOT_DIR });
    assert.equal(sealRes.status, 'PASS', sealRes.details.join('; '));
    assert.equal(sealRes.code, 'SEALED_OK');

    const sealedSet = gateMod.loadSealedShowcaseFiles(ROOT_DIR);
    assert.equal(sealedSet.size, 29, 'HOMEPAGE_SEAL must protect all 29 showcase files');
    assert.ok(sealedSet.has('Frontend/src/showcase/Showcase.jsx'));
    assert.ok(sealedSet.has('Frontend/src/showcase/Login.jsx'));
    assert.ok(sealedSet.has('Frontend/src/showcase/gl/Stage.js'));

    // ADR-45: dashboard CommandStage salt-okunur showcase/gl/Stage import edebilir, ancak Lenis import edemez
    const cmdStageSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/CommandStage.jsx'), 'utf8');
    assert.match(cmdStageSrc, /from\s+['"]\.\.\/showcase\/gl\/Stage\.js['"]/);
    assert.equal(/(?:from|import)\s*\(?['"]lenis/i.test(cmdStageSrc), false, 'CommandStage must not import Lenis');
    assert.equal(gateMod.scanForbiddenImports(cmdStageSrc, 'Frontend/src/dashboard/CommandStage.jsx').length, 0);
    assert.equal(
      gateMod.scanForbiddenImports("import Lenis from 'lenis';", 'Frontend/src/dashboard/CommandStage.jsx')[0].rule,
      'showcase-3d-isolation'
    );
    assert.equal(
      gateMod.scanForbiddenImports("import * as THREE from 'three';", 'Frontend/src/showcase/Login.jsx')[0].rule,
      'showcase-3d-isolation'
    );

    // Muhurlu showcase dosyasi >300 satirda PASS, muhursuz dosya >300 satirda FAIL
    const passSealed = gateMod.evaluateLineRatchet(
      { 'Frontend/src/showcase/gl/Stage.js': 498, 'Frontend/src/pages/v2/Filo.jsx': 280 },
      {},
      { sealedShowcaseFiles: sealedSet }
    );
    assert.equal(passSealed.status, 'PASS');

    const failUnsealed = gateMod.evaluateLineRatchet(
      { 'Frontend/src/showcase/UnsealedRogue.jsx': 340 },
      {},
      { sealedShowcaseFiles: sealedSet }
    );
    assert.equal(failUnsealed.status, 'FAIL');
  });
});
