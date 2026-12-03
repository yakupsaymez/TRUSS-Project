import assert from 'node:assert/strict';
import { DEMO_PASSWORD } from './seed-data/demoBlueprint.mjs';

const submitLoginCreds = (tab, email, password = DEMO_PASSWORD) =>
  tab.evalJs(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const em = document.querySelector('form.login__form input[type="email"]');
    const pw = document.querySelector('form.login__form input[type="password"]');
    set.call(em, ${JSON.stringify(email)}); em.dispatchEvent(new Event('input', { bubbles: true }));
    set.call(pw, ${JSON.stringify(password)}); pw.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('form.login__form button[type="submit"]').click();
    return true;
  })()`);

const clickRailTab = (tab, idx, expectedPath) =>
  tab
    .evalJs(`(() => { [...document.querySelectorAll('.dx-rail__list a.dx-rail__i')].find((a) => a.textContent.includes(${JSON.stringify(idx)})).click(); return true; })()`)
    .then(() => tab.waitFor(`window.location.pathname === ${JSON.stringify(expectedPath)} && document.querySelector('.dx-vh__k b')?.textContent === ${JSON.stringify(idx)}`));

const SVG_ATTR_AUDIT_EXPR = `(() => {
  const attrs = ['d', 'points', 'viewBox', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'width', 'height', 'transform'];
  let scanned = 0, bad = [];
  for (const el of document.querySelectorAll('svg, svg *')) {
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (v != null) {
        scanned += 1;
        if (v.includes('NaN') || v.includes('Infinity')) bad.push(el.tagName + '[' + a + '=' + v + ']');
      }
    }
  }
  return { scanned, badCount: bad.length, bad: bad.slice(0, 5) };
})()`;

export async function runEvre1BP3Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const createdOrgIds = [];

  try {
    // W4 Vitrin: / WebGL + Terminal gerçek UTC + /login (0 organizasyon_kodu, 0 Önizleme, SPA /register & /forgot-password)
    const w4Tab = await browser.openIsolatedPage();
    await w4Tab.send('Page.navigate', { url: `${feOrigin}/` });
    await w4Tab.waitFor(`Boolean(document.querySelector('canvas.gl')) && Boolean(document.querySelector('.term__bar'))`);
    await w4Tab.evalJs(`(() => { document.querySelector('.term__bar').click(); return true; })()`);
    await w4Tab.waitFor(`Boolean(document.querySelector('.term.is-open [data-testid="terminal-utc-clock"]'))`);
    const utcCheck = await w4Tab.evalJs(`(() => {
      const txt = document.querySelector('[data-testid="terminal-utc-clock"]')?.textContent?.trim() || '';
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const curUtcPrefix = pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
      return { txt, matchesFormat: /^\\d{2}:\\d{2}:\\d{2} UTC$/.test(txt), curUtcPrefix, hour: Number(txt.slice(0, 2)), utcHour: d.getUTCHours() };
    })()`);
    assert.equal(utcCheck.matchesFormat, true, `Terminal UTC format hatası: ${utcCheck.txt}`);
    assert.equal(utcCheck.hour, utcCheck.utcHour, `Terminal UTC saati gerçek UTC olmalı: ${utcCheck.txt}`);

    await w4Tab.send('Page.navigate', { url: `${feOrigin}/login?reason=expired` });
    await w4Tab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    const loginAudit = await w4Tab.evalJs(`(() => {
      window.__p3Spa = 1;
      const formTxt = document.querySelector('form.login__form')?.textContent || '';
      return {
        inputCount: document.querySelectorAll('form.login__form input').length,
        hasOrgCode: formTxt.includes('organizasyon_kodu'),
        hasPreviewBtn: Boolean(document.querySelector('.login__preview')) || formTxt.includes('Önizleme Oturumu Aç'),
        hasReason: Boolean(document.querySelector('.login__reason')) && formTxt.includes('401 TOKEN_EXPIRED'),
        hasRegLink: Boolean(document.querySelector('form.login__form a[href="/register"]')),
        hasForgotLink: Boolean(document.querySelector('form.login__form a[href="/forgot-password"]')),
      };
    })()`);
    assert.deepEqual(loginAudit, {
      inputCount: 2,
      hasOrgCode: false,
      hasPreviewBtn: false,
      hasReason: true,
      hasRegLink: true,
      hasForgotLink: true,
    });

    await w4Tab.evalJs(`(() => { document.querySelector('form.login__form a[href="/forgot-password"]').click(); return true; })()`);
    await w4Tab.waitFor(`window.location.pathname === '/forgot-password'`);
    await w4Tab.evalJs(`(() => { history.back(); return true; })()`);
    await w4Tab.waitFor(`window.location.pathname === '/login'`);
    await w4Tab.evalJs(`(() => { document.querySelector('form.login__form a[href="/register"]').click(); return true; })()`);
    await w4Tab.waitFor(`window.location.pathname === '/register' && Boolean(document.querySelector('form.v3-card'))`);
    assert.equal(await w4Tab.evalJs(`window.__p3Spa === 1`), true, '/login -> /forgot-password & /register SPA geçişi olmalı');

    // Anayasal Senaryo 1 (Boş Kiracı 0 Kayıt + /register tek-istek SYSTEM_ADMIN + F5) & Senaryo 2 (Tek Kayıtlı Kiracı 1 Araç + Spark/TopoMap 0 NaN + F5)
    const regEmail = `p3.root.${Date.now()}@forge-test.local`;
    const regUnvan = `__forge_test_suite__P3_${Date.now()}`;
    w4Tab.requests.length = 0;
    await w4Tab.evalJs(`(() => {
      const f = document.querySelector('form.v3-card');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const inputs = [...f.querySelectorAll('input')];
      const vals = [${JSON.stringify(regUnvan)}, 'P3 Kurucu Admin', ${JSON.stringify(regEmail)}, 'GucluAnayasa!2026', 'GucluAnayasa!2026'];
      inputs.forEach((el, idx) => { set.call(el, vals[idx]); el.dispatchEvent(new Event('input', { bubbles: true })); });
      f.querySelector('button[type="submit"]').click();
      return true;
    })()`);
    await w4Tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    const authCalls = w4Tab.requests.filter((u) => /\/api\/(?:users|auth)\/(?:register|login)(?:$|\?)/.test(u));
    assert.equal(authCalls.length, 1, `/register sonrası çift auth çağrısı olmamalı: ${authCalls.join(', ')}`);

    const orgRow = (await pool.query(`SELECT org_id FROM organizations WHERE unvan = $1`, [regUnvan])).rows[0];
    if (orgRow) createdOrgIds.push(orgRow.org_id);
    const svgEmpty = await w4Tab.evalJs(SVG_ATTR_AUDIT_EXPR);
    assert.equal(svgEmpty.badCount, 0);

    // Tek araç ekle (tek koordinat -> TopoMap 0.08° + Spark length=1) -> F5 yenile
    const createdVeh = await w4Tab.evalJs(`(async () => {
      const token = localStorage.getItem('token');
      const r = await fetch('/api/araclar/ekle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ plaka: '06 P3 001', marka: 'Ford', model: 'F-Max', yil: 2025, guncel_km: 12500, sayac_tipi: 'KM' }),
      });
      const b = await r.json();
      await fetch('/api/araclar/' + b.arac.arac_id + '/konum', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ enlem: 39.9208, boylam: 32.8541, konum_adi: 'Ankara Tekil Saha' }),
      });
      await fetch('/api/araclar/' + b.arac.arac_id + '/sayac', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ sayac_degeri: 12600, notlar: 'Tekil okuma Spark testi' }),
      });
      return b.arac.arac_id;
    })()`);
    assert.ok(createdVeh > 0);
    await w4Tab.send('Page.reload', { ignoreCache: true });
    await w4Tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(w4Tab, '01', '/app/filo');
    assert.equal((await w4Tab.evalJs(SVG_ATTR_AUDIT_EXPR)).badCount, 0, 'Tek araç Spark SVG 0 NaN olmalı');
    await clickRailTab(w4Tab, '02', '/app/harita');
    assert.equal((await w4Tab.evalJs(SVG_ATTR_AUDIT_EXPR)).badCount, 0, 'Tek nokta TopoMap 0.08° SVG 0 NaN olmalı');
    assert.equal(w4Tab.pageErrors.length + w4Tab.consoleErrors.length, 0);
    await w4Tab.close();

    // Anayasal Senaryo 6 & 7: SMH noktalı ondalık ("6426.2" -> 6426.2, 10x hatası yok) + F5 + "abc" 0 SVG NaN / 0 console.error
    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    const smhTab = await browser.openIsolatedPage();
    await smhTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await smhTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(smhTab, 'hakan.demir@trussdemo.com.tr');
    await smhTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    await clickRailTab(smhTab, '01', '/app/filo');
    await smhTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('06 TRS 601')).click(); return true; })()`);
    await smhTab.waitFor(`Boolean(document.querySelector('.dx-drawer.is-open input[name="sayac_degeri"]'))`);

    // Senaryo 7 ("abc" geçersiz girdi -> MeterChrono 0 SVG NaN + 0 console.error)
    await smhTab.evalJs(`(() => {
      const inp = document.querySelector('input[name="sayac_degeri"]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(inp, 'abc'); inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.closest('form').querySelector('button[type="submit"]').click();
      return true;
    })()`);
    const svgAfterAbc = await smhTab.evalJs(SVG_ATTR_AUDIT_EXPR);
    assert.equal(svgAfterAbc.badCount, 0, `"abc" sonrası SVG NaN olmamalı: ${svgAfterAbc.bad.join(', ')}`);

    // Senaryo 6 ("6426.2" noktalı ondalık SMH -> gerçek 6426.2 kalıcılığı + F5)
    await smhTab.evalJs(`(() => {
      const inp = document.querySelector('input[name="sayac_degeri"]');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(inp, '6426.2'); inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.closest('form').querySelector('button[type="submit"]').click();
      return true;
    })()`);
    await smhTab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('DOGRULANDI')`);
    await smhTab.send('Page.reload', { ignoreCache: true });
    await smhTab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.dx-table')?.textContent.includes('6.426,2')`);
    assert.equal(smhTab.pageErrors.length + smhTab.consoleErrors.length, 0);
    await smhTab.close();

    return {
      w4TerminalUtcVerified: utcCheck.txt,
      w4LoginCleanAndLinksSpa: true,
      constitutionalScenariosPassed: 7,
      smhDotDecimalPersistedAfterF5: 6426.2,
      abcMeterZeroSvgNaN: true,
    };
  } finally {
    if (createdOrgIds.length > 0) {
      await pool.query(`DELETE FROM sayac_okumalari WHERE org_id = ANY($1::int[])`, [createdOrgIds]).catch(() => null);
      await pool.query(`DELETE FROM parca_takip WHERE arac_id IN (SELECT arac_id FROM araclar WHERE org_id = ANY($1::int[]))`, [createdOrgIds]).catch(() => null);
      await pool.query(`DELETE FROM araclar WHERE org_id = ANY($1::int[])`, [createdOrgIds]).catch(() => null);
      await pool.query(`DELETE FROM denetim_kayitlari WHERE org_id = ANY($1::int[])`, [createdOrgIds]).catch(() => null);
      await pool.query(`DELETE FROM users WHERE org_id = ANY($1::int[])`, [createdOrgIds]).catch(() => null);
      await pool.query(`DELETE FROM organizations WHERE org_id = ANY($1::int[])`, [createdOrgIds]).catch(() => null);
    }
  }
}
