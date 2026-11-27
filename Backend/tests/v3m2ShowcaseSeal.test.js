const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const loadEsm = (rel) => import(pathToFileURL(path.join(ROOT_DIR, rel)).href);

describe('FORGE-V3-M2 / ADR-46: Showcase, Login, Safari Icons & Dual SHA-256 Seal Tests', () => {
  let srv, beforeSnap, submitLeadMod, loginAuthMod, gateMod, sealMod, cmdSealMod;
  const createdIds = [];

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();
    [submitLeadMod, loginAuthMod, gateMod, sealMod, cmdSealMod] = await Promise.all([
      loadEsm('Frontend/src/showcase/lib/submitLead.js'),
      loadEsm('Frontend/src/showcase/lib/loginAuth.js'),
      loadEsm('scripts/ai-gate.mjs'),
      loadEsm('scripts/seal-homepage.mjs'),
      loadEsm('scripts/seal-command-theme.mjs'),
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

  it('1) index.html Safari ikon onceligi + Google Fonts + SEO/OG meta & App.js V3 rotalari', () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/index.html'), 'utf8');
    assert.match(html, /lang="tr"/);
    assert.match(html, /property="og:title"/);
    assert.match(html, /Big\+Shoulders\+Display/);
    assert.match(html, /Instrument\+Serif/);
    assert.match(html, /Instrument\+Sans/);
    assert.match(html, /JetBrains\+Mono/);
    assert.equal(/alternate icon|vite-ui-theme|favicon\.svg\?v=/.test(html), false);

    const iconTags = [...html.matchAll(/<link\s+[^>]*rel="(?:icon|apple-touch-icon|mask-icon)"[^>]*>/g)].map((m) => m[0]);
    assert.equal(iconTags.length, 5);
    assert.ok(iconTags[0].includes('sizes="32x32"') && iconTags[0].includes('href="/truss-mark-32.png"'), 'Ilk ikon 32x32 PNG olmali');
    assert.ok(iconTags[1].includes('sizes="16x16"') && iconTags[1].includes('href="/truss-mark-16.png"'));
    assert.ok(iconTags[2].includes('type="image/svg+xml"') && iconTags[2].includes('href="/truss-mark.svg"'));
    assert.ok(iconTags[3].includes('rel="apple-touch-icon"') && iconTags[3].includes('href="/truss-mark-180.png"'));
    assert.ok(iconTags[4].includes('rel="mask-icon"') && iconTags[4].includes('href="/truss-mask.svg"') && iconTags[4].includes('color="#ff5b14"'));

    const appJs = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/App.js'), 'utf8');
    const dashCtx = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/shell/context.js'), 'utf8');
    assert.match(appJs, /lazy\(\(\)\s*=>\s*import\(['"]\.\/showcase\/Showcase['"]\)\)/);
    assert.match(appJs, /lazy\(\(\)\s*=>\s*import\(['"]\.\/showcase\/Login['"]\)\)/);
    assert.match(appJs, /lazy\(\(\)\s*=>\s*import\(['"]\.\/dashboard\/Dashboard['"]\)\)/);
    assert.ok(appJs.includes('path="/app/*"') && appJs.includes('path="/kvkk"'));
    for (const seg of ['filo', 'harita', 'hareketler', 'parcalar', 'is-emirleri', 'takvim', 'ekip', 'talepler', 'ayarlar']) {
      assert.ok(dashCtx.includes(`'${seg}'`), `Missing /app/${seg} view in dashboard context`);
    }
    assert.ok(appJs.includes('ProtectedRoute') && appJs.includes('ErrorBoundary') && appJs.includes('NotFoundPage') && appJs.includes('LegalPage'));
    assert.equal(/ThemeProvider|NotFoundV2|RegisterV2|ForgotPasswordV2/.test(appJs), false);
  });

  it('2) Kablo 1 (submitLead.js -> POST /api/geri-bildirim/vitrin): honeypot, elapsed_ms>=2500, 10..2000 mesaj & canli PG TRS-xxxxx', async () => {
    const { submitLead, validateLead, normalizeLeadPayload } = submitLeadMod;
    assert.ok(validateLead({ kanal: 'DEMO', adSoyad: 'Ali Yılmaz', firma: 'Yılmaz AŞ', iletisim: 'ali@yilmaz.com', mesaj: 'kisa' }).mesaj);
    assert.ok(validateLead({ kanal: 'DEMO', adSoyad: 'Ali Yılmaz', firma: 'Yılmaz AŞ', iletisim: 'ali@yilmaz.com', mesaj: 'x'.repeat(2001) }).mesaj);
    const norm = normalizeLeadPayload({
      kanal: 'ONERI', adSoyad: 'Zeynep Kaya', firma: 'Kaya Madencilik '.repeat(10),
      iletisim: 'zeynep@kayamaden.com.tr', mesaj: 'Kurumsal saha entegrasyonu hakkinda gorusmek istiyoruz.', elapsed_ms: 3100,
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

    const hpRes = await submitLead({
      kanal: 'DEMO', adSoyad: 'Bot Test', firma: 'Spam Ltd', iletisim: 'bot@spam.io',
      mesaj: 'Otomatik bot mesaji denemesidir.', website: 'https://evil.bot', elapsed_ms: 5000,
    }, { apiClient: liveApiClient });
    assert.equal(hpRes.ok, false);
    assert.equal(hpRes.code, 'SPAM_REJECTED');

    const fastRes = await submitLead({
      kanal: 'ILETISIM', adSoyad: 'Hızlı Test', firma: 'Hızlı AŞ', iletisim: 'hizli@test.com',
      mesaj: 'Erken gonderilen form kontrolu.', website: '', elapsed_ms: 900,
    }, { apiClient: liveApiClient });
    assert.equal(fastRes.ok, false);
    assert.equal(fastRes.code, 'FORM_TOO_FAST');

    const okRes = await submitLead({
      kanal: 'DEMO', adSoyad: 'Murat Çelik', firma: 'Çelik Hafriyat A.Ş.', iletisim: 'murat@celikhafriyat.com.tr',
      mesaj: '48 ekskavatör ve 120 kamyonluk filomuz için canlı TRUSS demosu talep ediyoruz.', website: '', elapsed_ms: 3400,
    }, { apiClient: liveApiClient });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 201);
    assert.match(okRes.ref, /^TRS-\d{5}$/);
    createdIds.push(okRes.talep.id);
  });

  it('3) Kablo 2 (Login.jsx & loginAuth.js): 0 3D/GSAP/Lenis importu, ?reason=expired|disabled ve 401/403/429 mesajlari', () => {
    const loginSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/Login.jsx'), 'utf8');
    assert.equal(/(?:three|gsap|lenis)/.test(loginSrc), false);
    assert.ok(loginSrc.includes('useAuthStore') && loginSrc.includes('login__reason') && loginSrc.includes('login__form fig'));

    const { LOGIN_REASONS, resolveRedirectTarget, formatLoginError } = loginAuthMod;
    assert.equal(LOGIN_REASONS.expired.code, '401 TOKEN_EXPIRED');
    assert.equal(LOGIN_REASONS.disabled.code, '403 ACCOUNT_DISABLED');
    assert.equal(resolveRedirectTarget('/app/filo'), '/app/filo');
    assert.equal(resolveRedirectTarget('/login'), '/app');
    assert.equal(resolveRedirectTarget('//evil.example'), '/app');
    assert.match(formatLoginError({ response: { status: 401, data: {} } }), /^401 · Hatalı e-posta veya parola/);
    assert.match(formatLoginError({ response: { status: 403, data: { code: 'ACCOUNT_DISABLED', message: 'Hesap donduruldu.' } } }), /403 ACCOUNT_DISABLED/);
    assert.match(formatLoginError({ response: { status: 429, headers: { 'retry-after': '60' }, data: { code: 'RATE_LIMITED' } } }), /429 HIZ SINIRI.*60 saniye/);
  });

  it('4) HOMEPAGE_SEAL (29/29) + COMMAND_THEME_SEAL (18/18) kapsam siniri (Faz S2 ayrimi) & CommandStage izolasyonu', () => {
    const sealRes = sealMod.verifyHomepageSeal({ rootDir: ROOT_DIR });
    assert.equal(sealRes.status, 'PASS', sealRes.details.join('; '));
    const sealedSet = gateMod.loadSealedShowcaseFiles(ROOT_DIR);
    assert.equal(sealedSet.size, 29);

    const cmdRes = cmdSealMod.verifyCommandThemeSeal({ rootDir: ROOT_DIR });
    assert.equal(cmdRes.status, 'PASS', cmdRes.details.join('; '));
    const cmdManifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, '.ai/command-theme-seal.json'), 'utf8'));
    const cmdKeys = Object.keys(cmdManifest.files);
    assert.ok(cmdKeys.includes('Frontend/src/dashboard/CommandStage.jsx'));
    assert.ok(cmdKeys.includes('Frontend/src/dashboard/styles/tokens.css'));
    assert.ok(cmdKeys.includes('Frontend/public/truss-mark-32.png'));
    assert.ok(cmdKeys.includes('Frontend/public/favicon.ico'));
    for (const s2Dynamic of ['Frontend/src/dashboard/Dashboard.jsx', 'Frontend/src/dashboard/shell/TopBar.jsx', 'Frontend/src/dashboard/shell/Shell.jsx', 'Frontend/src/dashboard/views/Fleet.jsx']) {
      assert.equal(cmdKeys.includes(s2Dynamic), false, `${s2Dynamic} Faz S2 icin muhur disi kalmali`);
      assert.equal(cmdSealMod.isForbiddenCommandSealScope(s2Dynamic), true);
    }

    // Sentetik S2 kapsam ihlali testi
    const tmpSeal = path.join(os.tmpdir(), `truss-cmd-seal-${Date.now()}.json`);
    try {
      fs.writeFileSync(tmpSeal, JSON.stringify({ sealed: true, files: { ...cmdManifest.files, 'Frontend/src/dashboard/Dashboard.jsx': 'deadbeef' } }));
      const badScope = cmdSealMod.verifyCommandThemeSeal({ rootDir: ROOT_DIR, sealPath: tmpSeal });
      assert.equal(badScope.status, 'FAIL');
      assert.ok(badScope.details.some((d) => d.includes('COMMAND_THEME_SEAL_SCOPE_VIOLATION')));
    } finally {
      fs.rmSync(tmpSeal, { force: true });
    }

    const passSealed = gateMod.evaluateLineRatchet({ 'Frontend/src/showcase/gl/Stage.js': 498, 'Frontend/src/dashboard/views/Fleet.jsx': 280 }, {}, { sealedShowcaseFiles: sealedSet });
    assert.equal(passSealed.status, 'PASS');
    const failUnsealed = gateMod.evaluateLineRatchet({ 'Frontend/src/showcase/UnsealedRogue.jsx': 340 }, {}, { sealedShowcaseFiles: sealedSet });
    assert.equal(failUnsealed.status, 'FAIL');
  });
});
