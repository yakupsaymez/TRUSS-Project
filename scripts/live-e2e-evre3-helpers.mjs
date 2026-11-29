import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DEMO_PASSWORD, todayTR, addDaysISO } from './seed-data/demoBlueprint.mjs';

export { DEMO_PASSWORD, todayTR, addDaysISO };

export const CANONICAL_DEMO_COUNTS = Object.freeze({ orgs: 2, users: 9, vehicles: 12, yakit: 203, bakim: 46, anomali: 3 });

export const SAMPLE_WEBGL_EXPR = `new Promise((resolve) => {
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
    resolve({ ok: Boolean(version) && !lost && nonZero > 0 && maxCh > 12, version, maxCh, lost });
  });
  step(0);
})`;

export const SVG_NAN_AUDIT_EXPR = `(() => {
  const attrs = ['d', 'points', 'viewBox', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'width', 'height', 'transform'];
  let scanned = 0, bad = [];
  for (const el of document.querySelectorAll('svg, svg *')) {
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (v != null) { scanned += 1; if (v.includes('NaN') || v.includes('Infinity')) bad.push(el.tagName + '[' + a + '=' + v + ']'); }
    }
  }
  return { scanned, badCount: bad.length, bad: bad.slice(0, 5) };
})()`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const getFreePort = async () => { const srv = http.createServer(); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const { port } = srv.address(); await new Promise((r) => srv.close(r)); return port; };

export function findChromeBinary() {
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

async function connectWs(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
  let seq = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners) fn(msg);
    }
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
  });
  return { ws, send, onEvent: (fn) => listeners.push(fn) };
}

export async function launchStressBrowser(chromeBin, userDataDir) {
  const proc = spawn(chromeBin, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--enable-webgl',
    '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader',
    '--window-size=1440,900', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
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
  const allTabs = [];
  const openIsolatedPage = async (label = `tab-${allTabs.length + 1}`) => {
    const { browserContextId } = await cdp.send('Target.createBrowserContext');
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const pageErrors = [], consoleErrors = [], requests = [];
    const tabObj = { label, onFetchPaused: null };
    cdp.onEvent((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.exceptionThrown') pageErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught');
      else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        consoleErrors.push((msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      } else if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params?.request?.url || '');
      else if (msg.method === 'Fetch.requestPaused' && typeof tabObj.onFetchPaused === 'function') tabObj.onFetchPaused(msg.params);
    });
    const send = (m, p = {}) => cdp.send(m, p, sessionId);
    await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Network.enable')]);
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__webglLost = 0; window.addEventListener('webglcontextlost', () => { window.__webglLost += 1; }, true);`,
    });
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`Eval (${label}): ${r.exceptionDetails.text}`);
      return r.result?.value;
    };
    const waitFor = async (expr, timeoutMs = 12000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) { const v = await evalJs(expr); if (v) return v; await sleep(90); }
      throw new Error(`Timeout (${label}): ${expr.slice(0, 140)}`);
    };
    const assertZeroErrors = (stepLabel = label) => {
      assert.equal(pageErrors.length, 0, `${stepLabel} pageErrors: ${pageErrors.join(' | ')}`);
      assert.equal(consoleErrors.length, 0, `${stepLabel} consoleErrors: ${consoleErrors.join(' | ')}`);
    };
    const close = async () => {
      await cdp.send('Target.closeTarget', { targetId }).catch(() => null);
      await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => null);
    };
    const built = Object.assign(tabObj, { send, evalJs, waitFor, assertZeroErrors, close, pageErrors, consoleErrors, requests });
    allTabs.push(built);
    return built;
  };
  return { proc, cdp, allTabs, openIsolatedPage };
}

export const submitLoginCreds = (tab, email, password = DEMO_PASSWORD) =>
  tab.evalJs(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const em = document.querySelector('form.login__form input[type="email"]');
    const pw = document.querySelector('form.login__form input[type="password"]');
    set.call(em, ${JSON.stringify(email)}); em.dispatchEvent(new Event('input', { bubbles: true }));
    set.call(pw, ${JSON.stringify(password)}); pw.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('form.login__form button[type="submit"]').click();
    return true;
  })()`);

export const clickTopbarLogout = async (tab, resetAllRateLimiters) => {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  await tab.evalJs(`(() => { document.querySelector('[data-testid="topbar-logout"]').click(); return true; })()`);
  await tab.waitFor(`window.location.pathname === '/login' && Boolean(document.querySelector('form.login__form input[type="email"]'))`);
};

export const forceClearToLogin = async (tab, feOrigin, resetAllRateLimiters) => {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  await tab.evalJs(`(() => { try { localStorage.clear(); sessionStorage.clear(); } catch {} return true; })()`);
  await tab.send('Page.navigate', { url: `${feOrigin}/login` });
  await tab.waitFor(`window.location.pathname === '/login' && Boolean(document.querySelector('form.login__form input[type="email"]'))`);
};

export const clickRailTab = (tab, idx, expectedPath) =>
  tab.evalJs(`(() => { [...document.querySelectorAll('.dx-rail__list a.dx-rail__i')].find((a) => a.textContent.includes(${JSON.stringify(idx)})).click(); return true; })()`)
    .then(() => tab.waitFor(`window.location.pathname === ${JSON.stringify(expectedPath)} && document.querySelector('.dx-vh__k b')?.textContent === ${JSON.stringify(idx)}`));

export const setNativeInput = (sel, val) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return false;
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(val)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;

export const pressEscape = (tab) =>
  tab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);

export const openPaletteShortcut = (tab) =>
  tab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })); return true; })()`)
    .then(() => tab.waitFor(`Boolean(document.querySelector('#dx-pal-list'))`));

export async function readCanonicalDemoCounts(pool) {
  return (await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM organizations WHERE vergi_no IN ('7840551923', '6190448215')) AS orgs,
      (SELECT COUNT(*)::int FROM users u JOIN organizations o ON o.org_id = u.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS users,
      (SELECT COUNT(*)::int FROM araclar a JOIN organizations o ON o.org_id = a.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS vehicles,
      (SELECT COUNT(*)::int FROM yakitlar y JOIN araclar a ON a.arac_id = y.arac_id JOIN organizations o ON o.org_id = a.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS yakit,
      (SELECT COUNT(*)::int FROM bakimlar b JOIN araclar a ON a.arac_id = b.arac_id JOIN organizations o ON o.org_id = a.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS bakim,
      (SELECT COUNT(*)::int FROM yakit_anomalileri ya JOIN organizations o ON o.org_id = ya.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS anomali
  `)).rows[0];
}
