import assert from 'node:assert/strict';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { verifyHomepageSeal } from './seal-homepage.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const LAZY_3D_RE = /(?:vendor-3d|Showcase|Stage)-[^/?#]+\.js/i;
const SHOWCASE_CHUNK_RE = /Showcase-[^/?#]+\.js/i;
const LEGACY_V2_RE = /(?:GenelBakis|AppShell|TaleplerV2)-[^/?#]+\.js/i;
const EXPECTED_TABS = [
  ['00', 'GENEL', '/app'], ['01', 'FİLO', '/app/filo'], ['02', 'HARİTA', '/app/harita'],
  ['03', 'HAREKET', '/app/hareketler'], ['04', 'PARÇA', '/app/parcalar'], ['05', 'İŞ EMRİ', '/app/is-emirleri'],
  ['06', 'TAKVİM', '/app/takvim'], ['07', 'EKİP', '/app/ekip'], ['08', 'TALEP', '/app/talepler'], ['09', 'AYAR', '/app/ayarlar'],
];

const SAMPLE_WEBGL_EXPR = `new Promise((resolve) => {
  const step = (tries) => requestAnimationFrame(() => {
    const c = document.querySelector('canvas.gl');
    const gl = c && (c.getContext('webgl2') || c.getContext('webgl'));
    if (!gl) return resolve({ ok: false, reason: 'no-gl-context' });
    const version = String(gl.getParameter(gl.VERSION) || '');
    const lost = gl.isContextLost() || (window.__webglLost || 0) > 0;
    const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight;
    const sw = Math.min(96, bw), sh = Math.min(48, bh);
    const buf = new Uint8Array(sw * sh * 4);
    gl.readPixels(Math.max(0, (bw - sw) >> 1), Math.max(0, (bh - sh) >> 1), sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let maxCh = 0, minCh = 255, nonZero = 0;
    for (let i = 0; i < buf.length; i += 4) {
      const m = Math.max(buf[i], buf[i + 1], buf[i + 2]);
      if (m > 0) nonZero += 1;
      if (m > maxCh) maxCh = m;
      if (m < minCh) minCh = m;
    }
    if ((maxCh <= 12 || maxCh === minCh) && tries < 45) return step(tries + 1);
    resolve({ ok: Boolean(version) && !lost && nonZero > 0 && maxCh > 12, version, lostCount: window.__webglLost || 0, bw, bh, maxCh, minCh, nonZero });
  });
  step(0);
})`;

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium',
  ].filter(Boolean);
  for (const root of [path.join(os.homedir(), 'Library/Caches/ms-playwright'), path.join(os.homedir(), '.cache/ms-playwright')]) {
    if (!fs.existsSync(root)) continue;
    for (const dir of fs.readdirSync(root).sort().reverse()) {
      candidates.push(
        path.join(root, dir, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
        path.join(root, dir, 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'),
        path.join(root, dir, 'chrome-linux/chrome'),
        path.join(root, dir, 'chrome-headless-shell-mac-arm64/chrome-headless-shell'),
        path.join(root, dir, 'chrome-linux/headless_shell')
      );
    }
  }
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Headless Chrome/Chromium binary bulunamadi (CHROME_BIN ayarlayin).');
  return found;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getFreePort = async () => {
  const srv = http.createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
};

async function connectWs(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  let seq = 0;
  const pending = new Map(), listeners = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message}`)); else resolve(msg.result);
    } else if (msg.method) for (const fn of listeners) fn(msg);
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
  });
  return { ws, send, onEvent: (fn) => listeners.push(fn) };
}

async function launchBrowser(chromeBin, userDataDir) {
  const proc = spawn(
    chromeBin,
    ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--window-size=1440,900', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`Chrome CDP baslatilamadi: ${buf}`)), 15000);
    proc.stderr.on('data', (c) => {
      buf += c.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Chrome kapandi (${code})`)); });
  });
  const cdp = await connectWs(wsUrl);
  const openIsolatedPage = async () => {
    const { browserContextId } = await cdp.send('Target.createBrowserContext');
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const pageErrors = [], consoleErrors = [], requests = [];
    cdp.onEvent((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.exceptionThrown') pageErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught');
      else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') consoleErrors.push((msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      else if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params?.request?.url || '');
    });
    const send = (m, p = {}) => cdp.send(m, p, sessionId);
    await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Network.enable')]);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__webglLost = 0; window.addEventListener('webglcontextlost', () => { window.__webglLost += 1; }, true);` });
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`Eval: ${r.exceptionDetails.text}`);
      return r.result?.value;
    };
    const waitFor = async (expr, timeoutMs = 12000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) { const v = await evalJs(expr); if (v) return v; await sleep(100); }
      throw new Error(`Timeout: ${expr.slice(0, 120)}`);
    };
    return { send, evalJs, waitFor, pageErrors, consoleErrors, requests };
  };
  return { proc, cdp, openIsolatedPage };
}

const submitLogin = (tab, user) => tab.evalJs(`(() => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const em = document.querySelector('form.login__form input[type="email"]');
  const pw = document.querySelector('form.login__form input[type="password"]');
  set.call(em, ${JSON.stringify(user.email)}); em.dispatchEvent(new Event('input', { bubbles: true }));
  set.call(pw, ${JSON.stringify(user.rawPassword)}); pw.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('form.login__form button[type="submit"]').click();
  return true;
})()`);

async function main() {
  const seal = verifyHomepageSeal({ rootDir: ROOT_DIR });
  assert.equal(seal.status, 'PASS', `HOMEPAGE_SEAL bozuk: ${seal.details.join('; ')}`);
  if (!fs.existsSync(path.join(ROOT_DIR, 'Frontend/dist/index.html'))) execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'inherit' });

  const { runMigrations } = require('../Backend/scripts/migrate.js');
  const { pool, createTestOrg, createTestUser, cleanupTestSuite, resetAllRateLimiters } = require('../Backend/tests/helpers/pgTestHarness.js');
  const { createApp } = require('../Backend/server.js');
  const { stopAllRateLimiterCleanups } = require('../Backend/middlewares/rateLimiter.js');

  await runMigrations(pool);
  await cleanupTestSuite();
  const fePort = await getFreePort();
  const feOrigin = `http://127.0.0.1:${fePort}`;
  const beServer = http.createServer(createApp({ corsOriginRaw: feOrigin }));
  await new Promise((r) => beServer.listen(0, '127.0.0.1', r));
  const bePort = beServer.address().port;

  let viteProc = null, browser = null;
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-live-cdp-'));

  try {
    const org = await createTestOrg('live_r1_gl');
    const user = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'liveR1Gl' });
    viteProc = spawn(path.join(ROOT_DIR, 'Frontend/node_modules/.bin/vite'), ['preview', '--host', '127.0.0.1', '--port', String(fePort), '--strictPort'], {
      cwd: path.join(ROOT_DIR, 'Frontend'),
      env: { ...process.env, VITE_PROXY_TARGET: `http://127.0.0.1:${bePort}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (let i = 0; i < 60; i += 1) { if (await fetch(feOrigin).then((r) => r.ok).catch(() => false)) break; await sleep(150); }

    browser = await launchBrowser(findChromeBinary(), tmpProfile);

    // 1) Soğuk /login: 0 hata & 0 3D isteği -> giriş sonrası /app WebGL aktif & 0 Showcase/Lenis sızıntısı
    const coldTab = await browser.openIsolatedPage();
    await coldTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await coldTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    assert.equal(coldTab.requests.filter((u) => LAZY_3D_RE.test(u)).length, 0, 'Soğuk /login 3D sızıntısı');
    assert.equal(coldTab.pageErrors.length + coldTab.consoleErrors.length, 0);
    await submitLogin(coldTab, user);
    await coldTab.waitFor(`window.location.pathname === '/app' && Boolean(document.querySelector('.panel')) && Boolean(document.querySelector('canvas.gl'))`);
    assert.equal(coldTab.requests.filter((u) => SHOWCASE_CHUNK_RE.test(u) || LEGACY_V2_RE.test(u)).length, 0, '/app Showcase/legacy chunk sızıntısı');
    assert.equal((await coldTab.evalJs(SAMPLE_WEBGL_EXPR)).ok, true);
    assert.equal(coldTab.pageErrors.length + coldTab.consoleErrors.length, 0);

    // 2) Favicon HTTP + HTML dogrulamasi (/favicon.svg, /favicon.ico, /logo192.png & index.html)
    const [htmlRes, svgRes, icoRes, pngRes] = await Promise.all([
      fetch(`${feOrigin}/`),
      fetch(`${feOrigin}/favicon.svg`),
      fetch(`${feOrigin}/favicon.ico`),
      fetch(`${feOrigin}/logo192.png`),
    ]);
    assert.equal(svgRes.status, 200, 'favicon.svg 200 donmedi');
    assert.equal(icoRes.status, 200, 'favicon.ico 200 donmedi');
    assert.equal(pngRes.status, 200, 'logo192.png 200 donmedi');
    const [indexHtml, svgBody, icoBuf, pngBuf] = await Promise.all([
      htmlRes.text(),
      svgRes.text(),
      icoRes.arrayBuffer().then((b) => Buffer.from(b)),
      pngRes.arrayBuffer().then((b) => Buffer.from(b)),
    ]);
    assert.match(indexHtml, /href="\/favicon\.svg\?v=truss3"/, 'index.html icinde favicon.svg tanimli degil');
    assert.ok(svgBody.includes('<svg') && svgBody.includes('#0b0b0a') && svgBody.includes('#e9e4d8') && svgBody.includes('#ff5b14'), 'favicon.svg TRUSS geometrisi eksik');
    assert.ok(icoBuf.length > 200 && icoBuf[0] === 0 && icoBuf[1] === 0 && icoBuf[2] === 1 && icoBuf[3] === 0, 'favicon.ico gecersiz ICO basligi');
    assert.ok(pngBuf.length > 200 && pngBuf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'logo192.png gecersiz PNG basligi');

    // 3) / (WebGL + referans stiller + marka) -> /login -> /app (WebGL + marka 1:1 + seffaf gecisli bar/ray + kaydirma + 10 sekme) -> / -> /app
    const flowTab = await browser.openIsolatedPage();
    await flowTab.send('Page.navigate', { url: `${feOrigin}/` });
    await flowTab.waitFor(`Boolean(document.querySelector('canvas.gl')) && Boolean(document.querySelector('.fig')) && Boolean(document.querySelector('.ck'))`);
    await sleep(300);
    const homeGl = await flowTab.evalJs(SAMPLE_WEBGL_EXPR);
    assert.equal(homeGl.ok, true, `/ Homepage WebGL hatası: ${JSON.stringify(homeGl)}`);

    const homeStyles = await flowTab.evalJs(`(() => {
      const pick = (el) => { const s = getComputedStyle(el); return { backgroundColor: s.backgroundColor, backdropFilter: s.backdropFilter || s.webkitBackdropFilter, borderColor: s.borderColor, borderRadius: s.borderRadius, fontFamily: s.fontFamily }; };
      const segOn = getComputedStyle(document.querySelector('.seg button.is-on'));
      const brandSvg = document.querySelector('.mast__brand svg');
      const brandWord = getComputedStyle(document.querySelector('.mast__word'));
      return {
        mast: pick(document.querySelector('.mast')), fig: pick(document.querySelector('.fig')),
        hookColor: getComputedStyle(document.querySelector('.fig'), '::before').borderTopColor,
        segBg: segOn.backgroundColor, segColor: segOn.color,
        brandSvgColor: getComputedStyle(brandSvg).color,
        brandSvgSize: \`\${brandSvg.getAttribute('width')}x\${brandSvg.getAttribute('height')}\`,
        brandWord: { fontFamily: brandWord.fontFamily, fontWeight: brandWord.fontWeight, fontSize: brandWord.fontSize, letterSpacing: brandWord.letterSpacing, color: brandWord.color },
      };
    })()`);

    await flowTab.evalJs(`(() => { window.__trussSpa = 1; document.querySelector('.mast a[href="/login"]').click(); return true; })()`);
    await flowTab.waitFor(`window.location.pathname === '/login' && Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLogin(flowTab, user);
    await flowTab.waitFor(`window.location.pathname === '/app' && Boolean(document.querySelector('.panel')) && Boolean(document.querySelector('canvas.gl'))`);
    await sleep(300);
    const appGl = await flowTab.evalJs(SAMPLE_WEBGL_EXPR);
    assert.equal(appGl.ok, true, `/app WebGL hatası: ${JSON.stringify(appGl)}`);

    const appStyles = await flowTab.evalJs(`(() => {
      const pick = (el) => { const s = getComputedStyle(el); return { backgroundColor: s.backgroundColor, backdropFilter: s.backdropFilter || s.webkitBackdropFilter, borderColor: s.borderColor, borderRadius: s.borderRadius, fontFamily: s.fontFamily }; };
      const segOn = getComputedStyle(document.querySelector('.dx-seg button.is-on'));
      const topEl = document.querySelector('.db-topbar'), topCs = getComputedStyle(topEl);
      const railEl = document.querySelector('.db-rail'), railCs = getComputedStyle(railEl);
      const brandEl = document.querySelector('.db-rail .brand'), brandSvg = brandEl.querySelector('svg'), brandWord = getComputedStyle(brandEl.querySelector('span'));
      const railOn = document.querySelector('.dx-rail__i.is-on'), railOnCs = getComputedStyle(railOn);
      return {
        panel: pick(document.querySelector('.panel')),
        topbar: { backgroundColor: topCs.backgroundColor, backgroundImage: topCs.backgroundImage, backdropFilter: topCs.backdropFilter || topCs.webkitBackdropFilter, position: topCs.position, zIndex: topCs.zIndex, fontFamily: topCs.fontFamily },
        rail: { backgroundColor: railCs.backgroundColor, backgroundImage: railCs.backgroundImage, backdropFilter: railCs.backdropFilter || railCs.webkitBackdropFilter, brandBg: getComputedStyle(brandEl).backgroundColor },
        railOn: { bg: railOnCs.backgroundColor, color: railOnCs.color, borderLeftColor: railOnCs.borderLeftColor, idxColor: getComputedStyle(railOn.querySelector('b')).color },
        brandSvgColor: getComputedStyle(brandSvg).color,
        brandSvgSize: \`\${brandSvg.getAttribute('width')}x\${brandSvg.getAttribute('height')}\`,
        brandWord: { fontFamily: brandWord.fontFamily, fontWeight: brandWord.fontWeight, fontSize: brandWord.fontSize, letterSpacing: brandWord.letterSpacing, color: brandWord.color },
        mainBg: getComputedStyle(document.querySelector('.db-main')).backgroundColor, shellBg: getComputedStyle(document.querySelector('.db-shell')).backgroundColor,
        hookColor: getComputedStyle(document.querySelector('.panel'), '::before').borderTopColor, segBg: segOn.backgroundColor, segColor: segOn.color,
        stageOk: Boolean(document.querySelector('.command-stage .grain') && document.querySelector('.command-stage .vignette')) && !document.documentElement.classList.contains('lenis') && document.querySelectorAll('[aria-label*="Atmosfer"], .dx-iconbtn').length === 0,
      };
    })()`);

    assert.equal(appStyles.brandSvgColor, 'rgb(233, 228, 216)');
    assert.equal(appStyles.brandSvgColor, homeStyles.brandSvgColor, '/app .brand SVG !== Masthead .brand SVG');
    assert.equal(appStyles.brandSvgSize, homeStyles.brandSvgSize);
    assert.deepEqual(appStyles.brandWord, homeStyles.brandWord, '/app TRUSS wordmark !== Masthead TRUSS wordmark');
    assert.deepEqual(appStyles.panel, homeStyles.fig, `.panel !== .fig: ${JSON.stringify({ app: appStyles.panel, home: homeStyles.fig })}`);
    assert.equal(appStyles.topbar.fontFamily, homeStyles.mast.fontFamily);
    assert.equal(appStyles.topbar.backgroundColor, 'rgba(0, 0, 0, 0)', '.db-topbar duz siyah olmamali');
    assert.match(appStyles.topbar.backgroundImage, /linear-gradient/, '.db-topbar gecisli cam olmali');
    assert.match(appStyles.topbar.backdropFilter, /blur\(12px\)/, '.db-topbar backdropFilter eksik');
    assert.equal(appStyles.topbar.position, 'sticky');
    assert.equal(appStyles.rail.backgroundColor, 'rgba(0, 0, 0, 0)', '.db-rail duz siyah olmamali');
    assert.match(appStyles.rail.backgroundImage, /linear-gradient/, '.db-rail gecisli cam olmali');
    assert.match(appStyles.rail.backdropFilter, /blur\(12px\)/, '.db-rail backdropFilter eksik');
    assert.equal(appStyles.rail.brandBg, 'rgba(0, 0, 0, 0)', '.brand ekstra koyu kutu olmamali');
    assert.equal(appStyles.railOn.bg, 'rgba(233, 228, 216, 0.06)');
    assert.equal(appStyles.railOn.color, 'rgb(233, 228, 216)');
    assert.equal(appStyles.railOn.borderLeftColor, 'rgb(255, 91, 20)');
    assert.equal(appStyles.railOn.idxColor, 'rgb(255, 91, 20)');
    assert.equal(appStyles.mainBg, 'rgba(0, 0, 0, 0)');
    assert.equal(appStyles.shellBg, 'rgba(0, 0, 0, 0)');
    assert.equal(appStyles.hookColor, homeStyles.hookColor);
    assert.equal(appStyles.segBg, homeStyles.segBg);
    assert.equal(appStyles.segColor, homeStyles.segColor);
    assert.equal(appStyles.stageOk, true);

    const scrollUnderTopbar = await flowTab.evalJs(`new Promise((resolve) => {
      const main = document.querySelector('.db-main');
      main.scrollTop = 140;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const tr = document.querySelector('.db-topbar').getBoundingClientRect();
        const mr = main.getBoundingClientRect();
        const cr = document.querySelector('.db-content').getBoundingClientRect();
        const hit = document.elementsFromPoint(Math.round(tr.left + 180), Math.round(tr.top + 28));
        const hasTopbar = hit.some((el) => el.classList?.contains('db-topbar'));
        const hasContentUnder = hit.some((el) => el.classList?.contains('db-content') || el.classList?.contains('dx-view'));
        const scrolled = main.scrollTop;
        main.scrollTop = 0;
        resolve({ scrolled, topY: tr.top, mainTopY: mr.top, contentTopY: cr.top, hasTopbar, hasContentUnder });
      }));
    })`);
    assert.ok(
      scrollUnderTopbar.scrolled >= 80 && scrollUnderTopbar.topY === 0 && scrollUnderTopbar.mainTopY === 0 && scrollUnderTopbar.contentTopY < 0 && scrollUnderTopbar.hasTopbar && scrollUnderTopbar.hasContentUnder,
      `Icerik .db-topbar arkasindan gecmedi: ${JSON.stringify(scrollUnderTopbar)}`
    );

    for (const [idx, kisa, expectedPath] of EXPECTED_TABS) {
      await flowTab.evalJs(`(() => { [...document.querySelectorAll('.dx-rail__list a.dx-rail__i')].find((a) => a.textContent.includes(${JSON.stringify(idx)})).click(); return true; })()`);
      await flowTab.waitFor(`window.location.pathname === ${JSON.stringify(expectedPath)} && Boolean(document.querySelector('.dx-vh__t'))`);
      await sleep(40);
      assert.equal(flowTab.pageErrors.length + flowTab.consoleErrors.length, 0, `${idx} ${kisa}: ${[...flowTab.pageErrors, ...flowTab.consoleErrors].join(' | ')}`);
    }

    await flowTab.evalJs(`(() => { document.querySelector('.dx-rail__foot a[href="/"]').click(); return true; })()`);
    await flowTab.waitFor(`window.location.pathname === '/' && Boolean(document.querySelector('.mast')) && Boolean(document.querySelector('canvas.gl'))`);
    await sleep(260);
    assert.equal((await flowTab.evalJs(SAMPLE_WEBGL_EXPR)).ok, true);
    await flowTab.evalJs(`(() => { document.querySelector('.mast a[href="/app"]').click(); return true; })()`);
    await flowTab.waitFor(`window.location.pathname === '/app' && Boolean(document.querySelector('.panel')) && Boolean(document.querySelector('canvas.gl'))`);
    await sleep(260);
    assert.equal((await flowTab.evalJs(SAMPLE_WEBGL_EXPR)).ok, true);
    assert.equal(await flowTab.evalJs(`window.__trussSpa === 1`), true);
    assert.equal(flowTab.pageErrors.length + flowTab.consoleErrors.length, 0);

    console.log('\n=== TRUSS LIVE WEBGL + R1.2 BRAND / FAVICON / SHEER GLASS E2E ===');
    console.log(`[PASS] 1. Aktif WebGL Stage (/ & /app): "${appGl.version}", contextLost=0, maxPx=${appGl.maxCh} (>12 siyah degil)`);
    console.log(`[PASS] 2. Marka & Favicon: .brand SVG=${appStyles.brandSvgColor} (${appStyles.brandSvgSize}), favicon.svg=200, favicon.ico=${icoBuf.length}B, logo192.png=${pngBuf.length}B`);
    console.log(`[PASS] 3. Seffaf Gecisli Cam & Kaydirma: .panel === .fig, .db-topbar/${appStyles.topbar.position} & .db-rail linear-gradient + blur(12px), scrollUnderTopbar=true`);
    console.log('[PASS] 4. /login (0 3D) -> /app 10/10 sekme (00..09) -> / -> /app dongusu: pageerror=0, console.error=0');
    console.log(`[PASS] 5. ${seal.summary}\n`);
  } finally {
    if (browser?.cdp?.ws) browser.cdp.ws.close();
    if (browser?.proc) browser.proc.kill('SIGKILL');
    if (viteProc) viteProc.kill('SIGTERM');
    await new Promise((r) => beServer.close(r)).catch(() => null);
    await cleanupTestSuite().catch(() => null);
    try { resetAllRateLimiters(); stopAllRateLimiterCleanups(); } catch { /* noop */ }
    await pool.end().catch(() => null);
    fs.rmSync(tmpProfile, { recursive: true, force: true });
  }
}

main().catch((err) => { console.error(`\n[FAIL] live-e2e-smoke: ${err.stack || err.message}`); process.exit(1); });
