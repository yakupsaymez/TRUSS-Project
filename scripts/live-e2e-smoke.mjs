import assert from 'node:assert/strict';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { verifyDualDesignSeals } from './seal-command-theme.mjs';
import { decodeAndVerifyPng } from './generate-brand-icons.mjs';
import { seedDemoEnvironment } from './seed-demo-env.mjs';
import { runFazS2MultiRoleChecks } from './live-e2e-s2-checks.mjs';
import { runFazS3FinalChecks } from './live-e2e-s3-checks.mjs';
import { runEvre1ARealityChecks } from './live-e2e-evre1a-checks.mjs';
import { runEvre1BP1Checks } from './live-e2e-evre1b-p1-checks.mjs';
import { runEvre1BP2Checks } from './live-e2e-evre1b-p2-checks.mjs';
import { runEvre1BP3Checks } from './live-e2e-evre1b-p3-checks.mjs';
import { runEvre2Checks } from './live-e2e-evre2-runner.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

const LAZY_3D_RE = /(?:vendor-3d|Showcase|Stage)-[^/?#]+\.js/i;
const SHOWCASE_CHUNK_RE = /Showcase-[^/?#]+\.js/i;
const LEGACY_V2_RE = /(?:GenelBakis|AppShell|TaleplerV2|NotFoundV2)-[^/?#]+\.js/i;
const EXPECTED_TABS = [
  ['00', 'GENEL', '/app'], ['01', 'FİLO', '/app/filo'], ['02', 'HARİTA', '/app/harita'],
  ['03', 'HAREKET', '/app/hareketler'], ['04', 'PARÇA', '/app/parcalar'], ['05', 'İŞ EMRİ', '/app/is-emirleri'],
  ['06', 'TAKVİM', '/app/takvim'], ['07', 'EKİP', '/app/ekip'], ['08', 'TALEP', '/app/talepler'], ['09', 'AYAR', '/app/ayarlar'],
];

const SAMPLE_WEBGL_EXPR = `new Promise((resolve) => {
  const step = (tries) => requestAnimationFrame(() => {
    const c = document.querySelector('canvas.gl'), gl = c && (c.getContext('webgl2') || c.getContext('webgl'));
    if (!gl) return resolve({ ok: false, reason: 'no-gl-context' });
    const version = String(gl.getParameter(gl.VERSION) || ''), lost = gl.isContextLost() || (window.__webglLost || 0) > 0;
    const bw = gl.drawingBufferWidth, bh = gl.drawingBufferHeight, sw = Math.min(96, bw), sh = Math.min(48, bh);
    const buf = new Uint8Array(sw * sh * 4);
    gl.readPixels(Math.max(0, (bw - sw) >> 1), Math.max(0, (bh - sh) >> 1), sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let maxCh = 0, minCh = 255, nonZero = 0;
    for (let i = 0; i < buf.length; i += 4) { const m = Math.max(buf[i], buf[i + 1], buf[i + 2]); if (m > 0) nonZero += 1; if (m > maxCh) maxCh = m; if (m < minCh) minCh = m; }
    if ((maxCh <= 12 || maxCh === minCh) && tries < 45) return step(tries + 1);
    resolve({ ok: Boolean(version) && !lost && nonZero > 0 && maxCh > 12, version, maxCh });
  });
  step(0);
})`;

function findChromeBinary() {
  const candidates = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'].filter(Boolean);
  for (const root of [path.join(os.homedir(), 'Library/Caches/ms-playwright'), path.join(os.homedir(), '.cache/ms-playwright')]) {
    if (!fs.existsSync(root)) continue;
    for (const dir of fs.readdirSync(root).sort().reverse()) {
      candidates.push(path.join(root, dir, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'), path.join(root, dir, 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'), path.join(root, dir, 'chrome-linux/chrome'), path.join(root, dir, 'chrome-headless-shell-mac-arm64/chrome-headless-shell'), path.join(root, dir, 'chrome-linux/headless_shell'));
    }
  }
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Headless Chrome/Chromium binary bulunamadi.');
  return found;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getFreePort = async () => { const srv = http.createServer(); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const { port } = srv.address(); await new Promise((r) => srv.close(r)); return port; };

async function connectWs(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  let seq = 0; const pending = new Map(), listeners = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result); }
    else if (msg.method) for (const fn of listeners) fn(msg);
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
  });
  return { ws, send, onEvent: (fn) => listeners.push(fn) };
}

async function launchBrowser(chromeBin, userDataDir) {
  const proc = spawn(chromeBin, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--window-size=1440,900', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = ''; const timer = setTimeout(() => reject(new Error(`Chrome CDP baslatilamadi: ${buf}`)), 15000);
    proc.stderr.on('data', (c) => { buf += c.toString(); const m = buf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/); if (m) { clearTimeout(timer); resolve(m[1]); } });
    proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`Chrome kapandi (${code})`)); });
  });
  const cdp = await connectWs(wsUrl);
  const openIsolatedPage = async () => {
    const { browserContextId } = await cdp.send('Target.createBrowserContext');
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const pageErrors = [], consoleErrors = [], requests = [];
    const tabObj = { onFetchPaused: null };
    cdp.onEvent((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.exceptionThrown') pageErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught');
      else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') consoleErrors.push((msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      else if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params?.request?.url || '');
      else if (msg.method === 'Fetch.requestPaused' && typeof tabObj.onFetchPaused === 'function') tabObj.onFetchPaused(msg.params);
    });
    const send = (m, p = {}) => cdp.send(m, p, sessionId);
    await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Network.enable')]);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__webglLost = 0; window.addEventListener('webglcontextlost', () => { window.__webglLost += 1; }, true);` });
    const evalJs = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(`Eval: ${r.exceptionDetails.text}`); return r.result?.value; };
    const waitFor = async (expr, timeoutMs = 12000) => { const end = Date.now() + timeoutMs; while (Date.now() < end) { const v = await evalJs(expr); if (v) return v; await sleep(100); } throw new Error(`Timeout: ${expr.slice(0, 120)}`); };
    const close = async () => { await cdp.send('Target.closeTarget', { targetId }).catch(() => null); await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => null); };
    return Object.assign(tabObj, { send, evalJs, waitFor, close, pageErrors, consoleErrors, requests });
  };
  return { proc, cdp, openIsolatedPage };
}

const submitLogin = (tab, user) => tab.evalJs(`(() => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const em = document.querySelector('form.login__form input[type="email"]'), pw = document.querySelector('form.login__form input[type="password"]');
  set.call(em, ${JSON.stringify(user.email)}); em.dispatchEvent(new Event('input', { bubbles: true }));
  set.call(pw, ${JSON.stringify(user.rawPassword)}); pw.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('form.login__form button[type="submit"]').click();
  return true;
})()`);

async function main() {
  const dualSeal = verifyDualDesignSeals({ rootDir: ROOT_DIR });
  assert.equal(dualSeal.status, 'PASS', `Tasarim muhru bozuk: ${dualSeal.details.join('; ')}`);
  if (!fs.existsSync(path.join(ROOT_DIR, 'Frontend/dist/index.html'))) execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'inherit' });

  const { runMigrations } = require('../Backend/scripts/migrate.js');
  const { pool, createTestOrg, createTestUser, cleanupTestSuite, resetAllRateLimiters } = require('../Backend/tests/helpers/pgTestHarness.js');
  const { createApp } = require('../Backend/server.js');
  const { stopAllRateLimiterCleanups } = require('../Backend/middlewares/rateLimiter.js');

  await runMigrations(pool);
  await cleanupTestSuite();
  await seedDemoEnvironment({ env: { ...process.env, NODE_ENV: 'test', DB_HOST: '127.0.0.1', DB_NAME: process.env.DB_NAME || 'truss_db' }, pool, ensureMigrations: false });
  const fePort = await getFreePort(), feOrigin = `http://127.0.0.1:${fePort}`;
  const beServer = http.createServer(createApp({ corsOriginRaw: feOrigin }));
  await new Promise((r) => beServer.listen(0, '127.0.0.1', r));
  const bePort = beServer.address().port;
  let viteProc = null, browser = null;
  const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-live-cdp-'));

  try {
    const org = await createTestOrg('live_s1_gl');
    const user = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'liveS1Gl' });
    viteProc = spawn(path.join(ROOT_DIR, 'Frontend/node_modules/.bin/vite'), ['preview', '--host', '127.0.0.1', '--port', String(fePort), '--strictPort'], { cwd: path.join(ROOT_DIR, 'Frontend'), env: { ...process.env, VITE_PROXY_TARGET: `http://127.0.0.1:${bePort}` }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (let i = 0; i < 60; i += 1) { if (await fetch(feOrigin).then((r) => r.ok).catch(() => false)) break; await sleep(150); }

    // 1) ADR-46 Safari marka ikonlari HTTP + Content-Type + IHDR/Piksel dogrulamasi
    const [r32, r16, r180, rSvg, rMask, rIco] = await Promise.all([fetch(`${feOrigin}/truss-mark-32.png`), fetch(`${feOrigin}/truss-mark-16.png`), fetch(`${feOrigin}/truss-mark-180.png`), fetch(`${feOrigin}/truss-mark.svg`), fetch(`${feOrigin}/truss-mask.svg`), fetch(`${feOrigin}/favicon.ico`)]);
    for (const [r, ct] of [[r32, 'image/png'], [r16, 'image/png'], [r180, 'image/png'], [rSvg, 'image/svg'], [rMask, 'image/svg']]) {
      assert.equal(r.status, 200);
      assert.match(String(r.headers.get('content-type') || ''), new RegExp(ct, 'i'));
    }
    assert.equal(rIco.status, 200);
    decodeAndVerifyPng(Buffer.from(await r32.arrayBuffer()), 32);
    decodeAndVerifyPng(Buffer.from(await r16.arrayBuffer()), 16);
    decodeAndVerifyPng(Buffer.from(await r180.arrayBuffer()), 180);
    const [markSvg, maskSvg, icoBuf] = await Promise.all([rSvg.text(), rMask.text(), rIco.arrayBuffer().then((b) => Buffer.from(b))]);
    assert.ok(markSvg.includes('#0b0b0a') && markSvg.includes('#e9e4d8') && markSvg.includes('#ff5b14'));
    assert.ok(maskSvg.includes('fill="#000000"') && !maskSvg.includes('<rect'));
    assert.ok(icoBuf[0] === 0 && icoBuf[1] === 0 && icoBuf[2] === 1 && icoBuf[3] === 0);

    browser = await launchBrowser(findChromeBinary(), tmpProfile);

    // 2) 404 + /kvkk V3 cam-gradyan render + DOM rel="icon" 32x32 ilk sira + soguk /login -> /app WebGL
    const shellTab = await browser.openIsolatedPage();
    await shellTab.send('Page.navigate', { url: `${feOrigin}/olmayan-koordinat-404` });
    await shellTab.waitFor(`Boolean(document.querySelector('[data-testid="v3-not-found"] .v3-card'))`);
    const v3Check404 = await shellTab.evalJs(`(() => {
      const icons = [...document.head.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"], link[rel="mask-icon"]')].map((l) => ({ rel: l.rel, sizes: l.getAttribute('sizes'), href: l.getAttribute('href'), type: l.type, color: l.getAttribute('color') }));
      const card = document.querySelector('.v3-card'), cs = getComputedStyle(card);
      return { icons, altIcons: document.head.querySelectorAll('link[rel="alternate icon"]').length, bg: cs.backgroundColor, blur: cs.backdropFilter || cs.webkitBackdropFilter, hook: getComputedStyle(card, '::before').borderTopColor, radius: cs.borderRadius };
    })()`);
    assert.equal(v3Check404.altIcons, 0);
    assert.deepEqual(v3Check404.icons[0], { rel: 'icon', sizes: '32x32', href: '/truss-mark-32.png', type: 'image/png', color: null });
    assert.equal(v3Check404.icons[1].href, '/truss-mark-16.png');
    assert.equal(v3Check404.icons[2].href, '/truss-mark.svg');
    assert.equal(v3Check404.icons[3].href, '/truss-mark-180.png');
    assert.equal(v3Check404.icons[4].href, '/truss-mask.svg');
    assert.equal(v3Check404.bg, 'rgba(12, 12, 11, 0.8)');
    assert.match(v3Check404.blur, /blur\(14px\)/);
    assert.equal(v3Check404.hook, 'rgb(255, 91, 20)');
    assert.equal(v3Check404.radius, '0px');

    await shellTab.send('Page.navigate', { url: `${feOrigin}/kvkk` });
    await shellTab.waitFor(`Boolean(document.querySelector('[data-testid="v3-legal-page"] .v3-card')) && document.body.textContent.includes('6698')`);
    const kvkkGlass = await shellTab.evalJs(`(() => { const c = document.querySelector('.v3-card'), s = getComputedStyle(c); return { bg: s.backgroundColor, blur: s.backdropFilter || s.webkitBackdropFilter, hook: getComputedStyle(c, '::before').borderTopColor }; })()`);
    assert.equal(kvkkGlass.bg, 'rgba(12, 12, 11, 0.8)');
    assert.match(kvkkGlass.blur, /blur\(14px\)/);
    assert.equal(kvkkGlass.hook, 'rgb(255, 91, 20)');
    assert.equal(shellTab.requests.filter((u) => LAZY_3D_RE.test(u)).length, 0);
    assert.equal(shellTab.pageErrors.length + shellTab.consoleErrors.length, 0);
    await shellTab.close();

    const coldTab = await browser.openIsolatedPage();
    await coldTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await coldTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    assert.equal(coldTab.requests.filter((u) => LAZY_3D_RE.test(u)).length, 0);
    await submitLogin(coldTab, user);
    await coldTab.waitFor(`window.location.pathname === '/app' && Boolean(document.querySelector('.panel')) && Boolean(document.querySelector('canvas.gl'))`);
    assert.equal(coldTab.requests.filter((u) => SHOWCASE_CHUNK_RE.test(u) || LEGACY_V2_RE.test(u)).length, 0);
    assert.equal((await coldTab.evalJs(SAMPLE_WEBGL_EXPR)).ok, true);
    assert.equal(coldTab.pageErrors.length + coldTab.consoleErrors.length, 0);
    await coldTab.close();

    // 3) / (WebGL + .fig + marka) -> /login -> /app (WebGL + .panel===.fig + seffaf cam + 10 sekme) -> / -> /app
    const flowTab = await browser.openIsolatedPage();
    await flowTab.send('Page.navigate', { url: `${feOrigin}/` });
    await flowTab.waitFor(`Boolean(document.querySelector('canvas.gl')) && Boolean(document.querySelector('.fig')) && Boolean(document.querySelector('.ck'))`);
    await sleep(250);
    assert.equal((await flowTab.evalJs(SAMPLE_WEBGL_EXPR)).ok, true);
    const homeStyles = await flowTab.evalJs(`(() => {
      const pick = (el) => { const s = getComputedStyle(el); return { backgroundColor: s.backgroundColor, backdropFilter: s.backdropFilter || s.webkitBackdropFilter, borderColor: s.borderColor, borderRadius: s.borderRadius, fontFamily: s.fontFamily }; };
      const segOn = getComputedStyle(document.querySelector('.seg button.is-on')), brandSvg = document.querySelector('.mast__brand svg'), brandWord = getComputedStyle(document.querySelector('.mast__word'));
      return { mast: pick(document.querySelector('.mast')), fig: pick(document.querySelector('.fig')), hookColor: getComputedStyle(document.querySelector('.fig'), '::before').borderTopColor, segBg: segOn.backgroundColor, segColor: segOn.color, brandSvgColor: getComputedStyle(brandSvg).color, brandWord: { fontFamily: brandWord.fontFamily, fontWeight: brandWord.fontWeight, fontSize: brandWord.fontSize, letterSpacing: brandWord.letterSpacing, color: brandWord.color } };
    })()`);

    await flowTab.evalJs(`(() => { window.__trussSpa = 1; document.querySelector('.mast a[href="/login"]').click(); return true; })()`);
    await flowTab.waitFor(`window.location.pathname === '/login' && Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLogin(flowTab, user);
    await flowTab.waitFor(`window.location.pathname === '/app' && Boolean(document.querySelector('.panel')) && Boolean(document.querySelector('canvas.gl'))`);
    await sleep(250);
    const appGl = await flowTab.evalJs(SAMPLE_WEBGL_EXPR);
    assert.equal(appGl.ok, true);
    const appStyles = await flowTab.evalJs(`(() => {
      const pick = (el) => { const s = getComputedStyle(el); return { backgroundColor: s.backgroundColor, backdropFilter: s.backdropFilter || s.webkitBackdropFilter, borderColor: s.borderColor, borderRadius: s.borderRadius, fontFamily: s.fontFamily }; };
      const segOn = getComputedStyle(document.querySelector('.dx-seg button.is-on')), topCs = getComputedStyle(document.querySelector('.db-topbar')), railCs = getComputedStyle(document.querySelector('.db-rail'));
      const brandEl = document.querySelector('.db-rail .brand'), brandSvg = brandEl.querySelector('svg'), brandWord = getComputedStyle(brandEl.querySelector('span'));
      return { panel: pick(document.querySelector('.panel')), topbar: { bg: topCs.backgroundColor, img: topCs.backgroundImage, blur: topCs.backdropFilter || topCs.webkitBackdropFilter }, rail: { bg: railCs.backgroundColor }, brandSvgColor: getComputedStyle(brandSvg).color, brandWord: { fontFamily: brandWord.fontFamily, fontWeight: brandWord.fontWeight, fontSize: brandWord.fontSize, letterSpacing: brandWord.letterSpacing, color: brandWord.color }, hookColor: getComputedStyle(document.querySelector('.panel'), '::before').borderTopColor, segBg: segOn.backgroundColor, segColor: segOn.color };
    })()`);

    assert.deepEqual(appStyles.panel, homeStyles.fig);
    assert.deepEqual(appStyles.brandWord, homeStyles.brandWord);
    assert.equal(appStyles.brandSvgColor, homeStyles.brandSvgColor);
    assert.equal(appStyles.topbar.bg, 'rgba(0, 0, 0, 0)');
    assert.match(appStyles.topbar.img, /linear-gradient/);
    assert.match(appStyles.topbar.blur, /blur\(12px\)/);
    assert.equal(appStyles.rail.bg, 'rgba(0, 0, 0, 0)');
    assert.equal(appStyles.hookColor, homeStyles.hookColor);

    for (const [idx, kisa, expectedPath] of EXPECTED_TABS) {
      await flowTab.evalJs(`(() => { [...document.querySelectorAll('.dx-rail__list a.dx-rail__i')].find((a) => a.textContent.includes(${JSON.stringify(idx)})).click(); return true; })()`);
      await flowTab.waitFor(`window.location.pathname === ${JSON.stringify(expectedPath)} && Boolean(document.querySelector('.dx-vh__t'))`);
      assert.equal(flowTab.pageErrors.length + flowTab.consoleErrors.length, 0, `${idx} ${kisa}`);
    }

    await flowTab.evalJs(`(() => { document.querySelector('.dx-rail__foot a[href="/"]').click(); return true; })()`);
    await flowTab.waitFor(`window.location.pathname === '/' && Boolean(document.querySelector('.mast')) && Boolean(document.querySelector('canvas.gl'))`);
    await sleep(220);
    assert.equal((await flowTab.evalJs(SAMPLE_WEBGL_EXPR)).ok, true);
    await flowTab.evalJs(`(() => { document.querySelector('.mast a[href="/app"]').click(); return true; })()`);
    await flowTab.waitFor(`window.location.pathname === '/app' && Boolean(document.querySelector('.panel')) && Boolean(document.querySelector('canvas.gl'))`);
    await sleep(220);
    assert.equal((await flowTab.evalJs(SAMPLE_WEBGL_EXPR)).ok, true);
    assert.equal(await flowTab.evalJs(`window.__trussSpa === 1`), true);
    assert.equal(flowTab.pageErrors.length + flowTab.consoleErrors.length, 0);
    await flowTab.close();

    await runFazS2MultiRoleChecks({ browser, feOrigin, resetAllRateLimiters });
    await runFazS3FinalChecks({ browser, feOrigin, pool, resetAllRateLimiters });
    const evre1aProof = await runEvre1ARealityChecks({ browser, feOrigin, pool, resetAllRateLimiters });
    const evre1bP1Proof = await runEvre1BP1Checks({ browser, feOrigin, pool, resetAllRateLimiters });
    const evre1bP2Proof = await runEvre1BP2Checks({ browser, feOrigin, resetAllRateLimiters });
    const evre1bP3Proof = await runEvre1BP3Checks({ browser, feOrigin, pool, resetAllRateLimiters });
    const evre2Proof = await runEvre2Checks({ browser, feOrigin, pool, resetAllRateLimiters });
    await seedDemoEnvironment({ env: { ...process.env, NODE_ENV: 'test', DB_HOST: '127.0.0.1', DB_NAME: process.env.DB_NAME || 'truss_db' }, pool, ensureMigrations: false });

    console.log('\n=== TRUSS V3.0.9 ROOT-SEALED LIVE E2E: 10 ANAYASAL AŞAMA + DUAL SEAL + WEBGL + F5 ===');
    console.log(`[PASS] 1. Safari Marka Ikonlari: truss-mark-32/16/180.png (image/png, #ff5b14+#0b0b0a), truss-mask.svg (#000000 seffaf), favicon.ico (${icoBuf.length}B), DOM #1=32x32`);
    console.log('[PASS] 2. V3 Sistem Kabuklari: 404 & /kvkk rgba(12,12,11,0.8) + blur(14px) + #ff5b14 L-kanca, 0 3D sizintisi, 0 hata');
    console.log(`[PASS] 3. Aktif WebGL (/ & /app): "${appGl.version}", .panel === .fig, 10/10 sekme, SPA dongusu 0 hata`);
    console.log('[PASS] 4. Faz S2+S3 10/10 Sekme + 4 Rol: SYSTEM_ADMIN, FLEET_MANAGER (finans=false maskeli), DRIVER, PASIF DRIVER (403 ACCOUNT_DISABLED)');
    console.log(`[PASS] 5. Evre 1A CDP + F5: ${JSON.stringify(evre1aProof)}`);
    console.log(`[PASS] 6. Evre 1B-P1 (W1+W2) CDP + F5: ${JSON.stringify(evre1bP1Proof)}`);
    console.log(`[PASS] 7. Evre 1B-P2 (W3) CDP + F5: ${JSON.stringify(evre1bP2Proof)}`);
    console.log(`[PASS] 8. Evre 1B-P3 (W4+W5 7 Senaryo) CDP + F5: ${JSON.stringify(evre1bP3Proof)}`);
    console.log(`[PASS] 9. Evre 2 (E2-P1 6 Senaryo) CDP + F5: ${JSON.stringify(evre2Proof)}`);
    console.log(`[PASS] 10. ${dualSeal.summary}\n`);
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
