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

const dispatchEscape = (tab) =>
  tab.evalJs(`(() => {
    const ev = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
    window.dispatchEvent(ev);
    return true;
  })()`);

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

export async function runEvre1BP2Checks({ browser, feOrigin, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();

  // 1) BUG-11 & FE-BUG-16: ORG-B Bursa araçları asla "Gebze" görünmez + F5 kalıcılığı + 0 SVG NaN
  const orgBTab = await browser.openIsolatedPage();
  await orgBTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await orgBTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(orgBTab, 'kemal.ozkan@orgb-demo.com.tr');
  await orgBTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

  await clickRailTab(orgBTab, '01', '/app/filo');
  await orgBTab.waitFor(`document.body.textContent.includes('16 ORB 801') && document.body.textContent.includes('Bursa Nilüfer Lojistik')`);
  const orgBFleet = await orgBTab.evalJs(`(() => {
    const body = document.body.textContent || '';
    const siteOpts = [...document.querySelectorAll('select option')].map((o) => o.textContent || '');
    return {
      hasBursaNilufer: body.includes('Bursa Nilüfer Lojistik'),
      hasBursaGemlik: body.includes('Bursa Gemlik Liman'),
      hasGebzeAnywhere: body.includes('Gebze') || siteOpts.some((s) => s.includes('Gebze')),
    };
  })()`);
  assert.deepEqual(orgBFleet, { hasBursaNilufer: true, hasBursaGemlik: true, hasGebzeAnywhere: false });

  await clickRailTab(orgBTab, '02', '/app/harita');
  await orgBTab.waitFor(`Boolean(document.querySelector('.dx-map__svg')) && document.body.textContent.includes('Bursa')`);
  await orgBTab.evalJs(`(() => { document.querySelector('.dx-sitegrid button.dx-site')?.click(); return true; })()`);
  await orgBTab.send('Page.reload', { ignoreCache: true });
  await orgBTab.waitFor(`window.location.pathname === '/app/harita' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
  assert.equal(await orgBTab.evalJs(`document.body.textContent.includes('Gebze')`), false, 'ORG-B F5 sonrası Gebze görünmemeli');
  const svgOrgB = await orgBTab.evalJs(SVG_ATTR_AUDIT_EXPR);
  assert.equal(svgOrgB.badCount, 0, `ORG-B TopoMap SVG NaN/Inf: ${svgOrgB.bad.join(', ')}`);
  assert.equal(orgBTab.pageErrors.length + orgBTab.consoleErrors.length, 0);
  await orgBTab.close();

  // 2) FE-BUG-08, BUG-18, BUG-19 & FE-BUG-11 (LIFO Escape): ORG-A SYSTEM_ADMIN
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const adminTab = await browser.openIsolatedPage();
  await adminTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await adminTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(adminTab, 'aylin.demir@trussdemo.com.tr');
  await adminTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

  // FE-BUG-08: Soğuk açılışta TcoSpectrum 'KM' biriminde açılır ('SMH' kilitlenmesi yok)
  const coldUnit = await adminTab.evalJs(`document.querySelector('.dx-ins[data-unit]')?.getAttribute('data-unit')`);
  assert.equal(coldUnit, 'KM', 'KM çoğunluklu filoda TcoSpectrum soğuk açılışta KM olmalı');

  // BUG-18: HEPSİ modunda ₺/KM · Araç ve ₺/Saat · İş Mak. ayrı gösterilir
  await adminTab.evalJs(`(() => {
    [...document.querySelectorAll('.dx-ins[data-unit] .dx-seg button')].find((b) => b.textContent.includes('HEPSİ')).click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('.dx-ins[data-unit]')?.getAttribute('data-unit') === 'HEPSI'`);
  const hepsiReadout = await adminTab.evalJs(`(() => {
    const dts = [...document.querySelectorAll('.dx-osc__rows dt')].map((n) => n.textContent.trim());
    return { hasKmRow: dts.includes('₺/KM · Araç'), hasSmhRow: dts.includes('₺/Saat · İş Mak.'), dts };
  })()`);
  assert.equal(hepsiReadout.hasKmRow, true);
  assert.equal(hepsiReadout.hasSmhRow, true);

  // BUG-19: FuelCorridor uydurma sigma barındırmaz; yoksayildi olan anomali F5 sonrasında kırmızı alarm üretmez
  const corrBefore = await adminTab.evalJs(`(() => ({
    openCount: Number(document.querySelector('.dx-susp__h b')?.textContent || '0'),
    pulses: document.querySelectorAll('.c-pulse').length,
    hasFakeSigma: (document.querySelector('.dx-susp')?.textContent || '').includes('σ'),
  }))()`);
  assert.ok(corrBefore.openCount >= 1 && corrBefore.pulses >= 1);
  assert.equal(corrBefore.hasFakeSigma, false);

  const dismissedOk = await adminTab.evalJs(`(async () => {
    const token = localStorage.getItem('token');
    const listRes = await fetch('/api/yakitlar/anomaliler?durum=acik&limit=10', { headers: { Authorization: 'Bearer ' + token } });
    const listJson = await listRes.json();
    const target = listJson.anomaliler?.[0];
    if (!target) return false;
    const pRes = await fetch('/api/yakitlar/anomaliler/' + target.anomali_id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ durum: 'yoksayildi', inceleme_notu: 'CDP W3 yoksayma testi' }),
    });
    return pRes.ok;
  })()`);
  assert.equal(dismissedOk, true);

  await adminTab.send('Page.reload', { ignoreCache: true });
  await adminTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
  const corrAfter = await adminTab.evalJs(`Number(document.querySelector('.dx-susp__h b')?.textContent || '0')`);
  assert.equal(corrAfter, corrBefore.openCount - 1, 'Yoksayılan anomali F5 sonrası aktif kırmızı sayaçtan düşmeli');

  // FE-BUG-11: Çekmece (LedgerImport) + CommandPalette açıkken Escape LIFO sırasıyla yalnız en üst katmanı kapatır
  await clickRailTab(adminTab, '03', '/app/hareketler');
  await adminTab.evalJs(`(() => { document.querySelector('[data-testid="open-ledger-import-btn"]').click(); return true; })()`);
  await adminTab.waitFor(`Boolean(document.querySelector('.dx-drawer.is-open'))`);
  await adminTab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })); return true; })()`);
  await adminTab.waitFor(`Boolean(document.querySelector('.dx-pal')) && Boolean(document.querySelector('.dx-drawer.is-open'))`);

  await dispatchEscape(adminTab);
  await adminTab.waitFor(`!document.querySelector('.dx-pal')`);
  assert.equal(await adminTab.evalJs(`Boolean(document.querySelector('.dx-drawer.is-open'))`), true, '1. Escape yalnız CommandPalette katmanını kapatmalı, alttaki çekmece açık kalmalı');

  await dispatchEscape(adminTab);
  await adminTab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);
  assert.equal(await adminTab.evalJs(`document.body.style.overflow`), '', 'Tüm katmanlar kapandığında body scroll kilidi kalkmalı');

  const svgAdmin = await adminTab.evalJs(SVG_ATTR_AUDIT_EXPR);
  assert.equal(svgAdmin.badCount, 0);
  assert.equal(adminTab.pageErrors.length + adminTab.consoleErrors.length, 0);
  await adminTab.close();

  // 3) FE-BUG-12 & BUG-15: FLEET_MANAGER Settings yetki kapısı + /forgot-password CorporateContactCard & LegalDocsModal
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const fmTab = await browser.openIsolatedPage();
  await fmTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await fmTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(fmTab, 'selin.aksoy@trussdemo.com.tr');
  await fmTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

  await clickRailTab(fmTab, '09', '/app/ayarlar');
  const fmOrgCheck = await fmTab.evalJs(`(() => {
    const inp = document.querySelector('input[name="org_unvan"]');
    const saveBtn = document.querySelector('[data-testid="save-org-btn"]');
    const anySaveOrg = [...document.querySelectorAll('button')].some((b) => b.textContent.includes('KURUMU KAYDET'));
    return { disabled: Boolean(inp?.disabled), readOnly: Boolean(inp?.readOnly), hasSaveBtn: Boolean(saveBtn) || anySaveOrg };
  })()`);
  assert.deepEqual(fmOrgCheck, { disabled: true, readOnly: true, hasSaveBtn: false });

  await fmTab.send('Page.navigate', { url: `${feOrigin}/forgot-password` });
  await fmTab.waitFor(`Boolean(document.querySelector('[data-testid="corporate-contact-neutral"], [data-testid="corporate-contact-card"]'))`);
  const forgotTxt = await fmTab.evalJs(`document.body.textContent || ''`);
  assert.equal(forgotTxt.includes('yapılandırıldığında'), false, '/forgot-password üzerinde ham geliştirici uyarısı olmamalı');

  await fmTab.send('Page.navigate', { url: `${feOrigin}/register` });
  await fmTab.waitFor(`Boolean(document.querySelector('form.v3-card'))`);
  await fmTab.evalJs(`(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.includes('6698 KVKK')).click(); return true; })()`);
  await fmTab.waitFor(`Boolean(document.querySelector('.v3-modal')) && document.body.style.overflow === 'hidden'`);
  await dispatchEscape(fmTab);
  await fmTab.waitFor(`!document.querySelector('.v3-modal') && document.body.style.overflow === ''`);
  assert.equal(fmTab.pageErrors.length + fmTab.consoleErrors.length, 0);
  await fmTab.close();

  return {
    orgBBursaZeroGebze: true,
    tcoColdStartUnit: 'KM',
    tcoHepsiSeparatePools: true,
    dismissedAnomalyRemovedFromRedCounterAfterF5: true,
    lifoEscapeDrawerPreserved: true,
    fleetManagerOrgSaveHidden: true,
    forgotPasswordCleanCopy: true,
    topoMapSvgNaNCount: 0,
  };
}
