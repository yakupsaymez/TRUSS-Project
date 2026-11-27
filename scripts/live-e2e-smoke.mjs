import assert from 'node:assert/strict';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { verifyHomepageSeal } from './seal-homepage.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const require = createRequire(import.meta.url);

const LAZY_3D_RE = /(?:vendor-3d|Showcase)-[^/?#]+\.js/i;
const LEGACY_V2_RE = /(?:GenelBakis|AppShell|TaleplerV2)-[^/?#]+\.js/i;
const EXPECTED_TABS = [
  ['00', 'GENEL', '/app'],
  ['01', 'FİLO', '/app/filo'],
  ['02', 'HARİTA', '/app/harita'],
  ['03', 'HAREKET', '/app/hareketler'],
  ['04', 'PARÇA', '/app/parcalar'],
  ['05', 'İŞ EMRİ', '/app/is-emirleri'],
  ['06', 'TAKVİM', '/app/takvim'],
  ['07', 'EKİP', '/app/ekip'],
  ['08', 'TALEP', '/app/talepler'],
  ['09', 'AYAR', '/app/ayarlar'],
];

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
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
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let seq = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message}`));
      else resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners) fn(msg);
    }
  });
  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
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
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`Eval: ${r.exceptionDetails.text}`);
      return r.result?.value;
    };
    const waitFor = async (expr, timeoutMs = 12000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        const v = await evalJs(expr);
        if (v) return v;
        await sleep(110);
      }
      throw new Error(`Timeout: ${expr.slice(0, 120)}`);
    };
    return { send, evalJs, waitFor, pageErrors, consoleErrors, requests };
  };
  return { proc, cdp, openIsolatedPage };
}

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
    const org = await createTestOrg('live_r1');
    const user = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'liveR1' });
    viteProc = spawn(path.join(ROOT_DIR, 'Frontend/node_modules/.bin/vite'), ['preview', '--host', '127.0.0.1', '--port', String(fePort), '--strictPort'], {
      cwd: path.join(ROOT_DIR, 'Frontend'),
      env: { ...process.env, VITE_PROXY_TARGET: `http://127.0.0.1:${bePort}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (let i = 0; i < 60; i += 1) {
      if (await fetch(feOrigin).then((r) => r.ok).catch(() => false)) break;
      await sleep(150);
    }

    browser = await launchBrowser(findChromeBinary(), tmpProfile);

    // 1) Soğuk /login + /app/* 3D chunk sızıntısı = 0 kontrolü (izole oturum)
    const coldTab = await browser.openIsolatedPage();
    await coldTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await coldTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await coldTab.evalJs(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const em = document.querySelector('form.login__form input[type="email"]');
      const pw = document.querySelector('form.login__form input[type="password"]');
      set.call(em, ${JSON.stringify(user.email)}); em.dispatchEvent(new Event('input', { bubbles: true }));
      set.call(pw, ${JSON.stringify(user.rawPassword)}); pw.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('form.login__form button[type="submit"]').click();
      return true;
    })()`);
    await coldTab.waitFor(`window.location.pathname === '/app' && Boolean(document.querySelector('.dx-panel'))`);
    assert.equal(coldTab.requests.filter((u) => LAZY_3D_RE.test(u)).length, 0, 'Soğuk /login + /app rotalarında 3D/Showcase sızıntısı');
    assert.equal(coldTab.requests.filter((u) => LEGACY_V2_RE.test(u)).length, 0, 'Eski pages/v2 chunk sızıntısı');
    assert.equal(coldTab.pageErrors.length, 0);
    assert.equal(coldTab.consoleErrors.length, 0);

    // 2) Tam akış: / -> /login (gerçek giriş) -> /app -> 10/10 sekme -> ← VİTRİN (/)
    const flowTab = await browser.openIsolatedPage();
    await flowTab.send('Page.navigate', { url: `${feOrigin}/` });
    await flowTab.waitFor(`Boolean(document.querySelector('.mast a[href="/login"]'))`);
    await flowTab.evalJs(`(() => { window.__trussSpa = 1; document.querySelector('.mast a[href="/login"]').click(); return true; })()`);
    await flowTab.waitFor(`window.location.pathname === '/login' && Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await flowTab.evalJs(`(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const em = document.querySelector('form.login__form input[type="email"]');
      const pw = document.querySelector('form.login__form input[type="password"]');
      set.call(em, ${JSON.stringify(user.email)}); em.dispatchEvent(new Event('input', { bubbles: true }));
      set.call(pw, ${JSON.stringify(user.rawPassword)}); pw.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('form.login__form button[type="submit"]').click();
      return true;
    })()`);
    await flowTab.waitFor(`window.location.pathname === '/app' && Boolean(document.querySelector('.dx-panel'))`);

    const proof = await flowTab.evalJs(`(() => {
      const txt = document.body.innerText.toLocaleUpperCase('tr-TR');
      const pcs = getComputedStyle(document.querySelector('.dx-panel'));
      const kcs = getComputedStyle(document.querySelector('.dx-kpis'));
      const dcs = getComputedStyle(document.querySelector('.dx'));
      document.querySelector('[aria-label="Atmosfer modunu değiştir"]')?.click();
      return {
        spa: window.__trussSpa === 1,
        genel: txt.includes('GENEL BAKIŞ'),
        hazirlik: txt.includes('FİLO HAZIRLIK'),
        tco: txt.includes('TCO & BİRİM MALİYET SPEKTRUMU'),
        blur: pcs.backdropFilter || pcs.webkitBackdropFilter || '',
        kpiBlur: kcs.backdropFilter || kcs.webkitBackdropFilter || '',
        grad: pcs.backgroundImage || '',
        atmo: dcs.backgroundImage || '',
        theme: document.querySelector('.dx').getAttribute('data-theme'),
      };
    })()`);

    assert.equal(proof.spa, true, 'SPA yenilemesi bozuldu');
    assert.ok(proof.genel && proof.hazirlik && proof.tco, `Opus 5.5 basliklari eksik: ${JSON.stringify(proof)}`);
    assert.match(proof.blur, /blur\(/, 'Panel backdropFilter aktif degil');
    assert.match(proof.kpiBlur, /blur\(/, 'KPI backdropFilter aktif degil');
    assert.match(proof.grad, /linear-gradient/, 'Panel gradyan yuzey aktif degil');
    assert.match(proof.atmo, /radial-gradient/, 'Komuta dumanli arka plan aktif degil');
    assert.equal(proof.theme, 'night', 'Tema gece modunda kilitli degil');

    for (const [idx, kisa, expectedPath] of EXPECTED_TABS) {
      await flowTab.evalJs(`(() => {
        const el = [...document.querySelectorAll('.dx-rail__list a.dx-rail__i')].find((a) => a.textContent.includes(${JSON.stringify(idx)}));
        el.click();
        return true;
      })()`);
      await flowTab.waitFor(`window.location.pathname === ${JSON.stringify(expectedPath)} && Boolean(document.querySelector('.dx-vh__t'))`);
      await sleep(50);
      assert.equal(flowTab.pageErrors.length, 0, `${idx} ${kisa} pageerror: ${flowTab.pageErrors.join(' | ')}`);
      assert.equal(flowTab.consoleErrors.length, 0, `${idx} ${kisa} console.error: ${flowTab.consoleErrors.join(' | ')}`);
    }

    await flowTab.evalJs(`(() => { document.querySelector('.dx-rail__foot a[href="/"]').click(); return true; })()`);
    await flowTab.waitFor(`window.location.pathname === '/' && Boolean(document.querySelector('.mast'))`);
    assert.equal(await flowTab.evalJs(`window.__trussSpa === 1`), true, '← VİTRİN tam sayfa yenilemesi yapti');
    assert.equal(flowTab.pageErrors.length, 0);
    assert.equal(flowTab.consoleErrors.length, 0);

    console.log('\n=== TRUSS LIVE E2E SMOKE (V3-R1) ===');
    console.log('[PASS] 1. / -> /login (PostgreSQL JWT) -> /app & 10/10 sekme (00..09) -> /: 0 pageerror, 0 console.error');
    console.log('[PASS] 2. Opus 5.5 DOM basliklari aktif (GENEL BAKIŞ, FİLO HAZIRLIK, TCO & BİRİM MALİYET SPEKTRUMU; 0 eski v2)');
    console.log(`[PASS] 3. Camsi-gradyan malzeme aktif (backdropFilter="${proof.blur}", theme="${proof.theme}")`);
    console.log('[PASS] 4. /login + /app/* 3D/Showcase chunk istegi: 0');
    console.log(`[PASS] 5. ${seal.summary}\n`);
  } finally {
    if (browser?.cdp?.ws) browser.cdp.ws.close();
    if (browser?.proc) browser.proc.kill('SIGKILL');
    if (viteProc) viteProc.kill('SIGTERM');
    await new Promise((r) => beServer.close(r)).catch(() => null);
    await cleanupTestSuite().catch(() => null);
    resetAllRateLimiterCleanupsSafe(resetAllRateLimiters, stopAllRateLimiterCleanups);
    await pool.end().catch(() => null);
    fs.rmSync(tmpProfile, { recursive: true, force: true });
  }
}

function resetAllRateLimiterCleanupsSafe(resetFn, stopFn) {
  try { resetFn(); stopFn(); } catch { /* noop */ }
}

main().catch((err) => {
  console.error(`\n[FAIL] live-e2e-smoke: ${err.stack || err.message}`);
  process.exit(1);
});
