import assert from 'node:assert/strict';
import {
  todayTR,
  sleep,
  submitLoginCreds,
  clickRailTab,
  setNativeInput,
  pressEscape,
  openPaletteShortcut,
  SAMPLE_WEBGL_EXPR,
  SVG_NAN_AUDIT_EXPR,
} from './live-e2e-evre3-helpers.mjs';
import { runEvre3CollisionChecks } from './live-e2e-evre3-collision-checks.mjs';

export async function runEvre3RaceChecks(ctx) {
  const collisions = await runEvre3CollisionChecks(ctx);
  const { browser, feOrigin, pool, resetAllRateLimiters } = ctx;
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();

  const veh101 = (await pool.query("SELECT arac_id FROM araclar WHERE plaka = '34 TRS 101'")).rows[0];
  let svgScannedTotal = 0;

  const tab = await browser.openIsolatedPage('e3-races');
  try {
    // Yarış 4a: Tek-sekme / -> /login -> /app WebGL bütünlüğü (0 context kaybı)
    await tab.send('Page.navigate', { url: `${feOrigin}/` });
    await tab.waitFor(`Boolean(document.querySelector('canvas.gl')) && Boolean(document.querySelector('.mast a[href="/login"]'))`);
    await sleep(220);
    const homeGl = await tab.evalJs(SAMPLE_WEBGL_EXPR);
    assert.equal(homeGl.ok, true, `Showcase WebGL hatası: ${JSON.stringify(homeGl)}`);

    await tab.evalJs(`(() => { document.querySelector('.mast a[href="/login"]').click(); return true; })()`);
    await tab.waitFor(`window.location.pathname === '/login' && Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('canvas.gl'))`);
    await sleep(220);
    const appGl = await tab.evalJs(SAMPLE_WEBGL_EXPR);
    assert.equal(appGl.ok, true, `Command WebGL hatası: ${JSON.stringify(appGl)}`);
    assert.equal(await tab.evalJs(`window.__webglLost || 0`), 0);

    // Yarış 1: dirtyRef Asenkron Ezme Koruması (09 AYAR geciktirilmiş GET yanıtı kullanıcı taslağını ezmez)
    const delayedSettingsReqs = [];
    tab.onFetchPaused = (params) => {
      delayedSettingsReqs.push(params.requestId);
    };
    await tab.send('Fetch.enable', {
      patterns: [
        { urlPattern: '*api/ayarlar/bildirimler*', requestStage: 'Request' },
        { urlPattern: '*api/raporlar/butce*', requestStage: 'Request' },
      ],
    });
    await clickRailTab(tab, '09', '/app/ayarlar');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="input-org-billing-email"]')) && Boolean(document.querySelector('[data-testid="input-org-monthly-budget"]')) && Boolean(document.querySelector('[data-testid="toggle-notif-cat-yakit_anomali"]'))`);

    await tab.evalJs(setNativeInput('[data-testid="input-org-monthly-budget"]', '987654'));
    await tab.evalJs(setNativeInput('[data-testid="input-org-billing-email"]', 'dirty.guard@trussdemo.com.tr'));
    const beforeSwitch = await tab.evalJs(`document.querySelector('[data-testid="toggle-notif-cat-yakit_anomali"]')?.getAttribute('aria-checked')`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="toggle-notif-cat-yakit_anomali"]').click(); return true; })()`);
    const toggledVal = beforeSwitch === 'true' ? 'false' : 'true';

    for (const requestId of delayedSettingsReqs.splice(0)) {
      await tab.send('Fetch.continueRequest', { requestId }).catch(() => null);
    }
    await tab.send('Fetch.disable').catch(() => null);
    tab.onFetchPaused = null;
    await sleep(400);

    const dirtyCheck = await tab.evalJs(`({
      budget: document.querySelector('[data-testid="input-org-monthly-budget"]')?.value,
      billingEmail: document.querySelector('[data-testid="input-org-billing-email"]')?.value,
      notifToggle: document.querySelector('[data-testid="toggle-notif-cat-yakit_anomali"]')?.getAttribute('aria-checked'),
    })`);
    assert.deepEqual(dirtyCheck, { budget: '987654', billingEmail: 'dirty.guard@trussdemo.com.tr', notifToggle: toggledVal });

    // Yarış 2: CDP Fetch geciktirmesiyle VehicleDossier A (34 TRS 101) -> B (06 TRS 601) hızlı geçiş & AbortController
    await clickRailTab(tab, '01', '/app/filo');
    const pausedAReqs = [];
    tab.onFetchPaused = (params) => {
      pausedAReqs.push(params.requestId);
    };
    await tab.send('Fetch.enable', {
      patterns: [
        { urlPattern: `*arac_id=${veh101.arac_id}*`, requestStage: 'Request' },
        { urlPattern: `*araclar/${veh101.arac_id}/*`, requestStage: 'Request' },
      ],
    });

    await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 TRS 101')).click(); return true; })()`);
    await tab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '34 TRS 101'`);
    await sleep(80);
    // Hemen B aracına (06 TRS 601 · SMH) geç!
    await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('06 TRS 601')).click(); return true; })()`);
    await tab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '06 TRS 601'`);

    for (const requestId of pausedAReqs.splice(0)) {
      await tab.send('Fetch.continueRequest', { requestId }).catch(() => null);
    }
    await tab.send('Fetch.disable').catch(() => null);
    tab.onFetchPaused = null;
    await sleep(350);

    for (const tabName of ['Belge kasası', 'Zimmet / Hasar', 'Sayaç kronolojisi']) {
      await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes(${JSON.stringify(tabName)})).click(); return true; })()`);
      await sleep(120);
      const stateCheck = await tab.evalJs(`({
        title: document.querySelector('.dx-dos__title h2')?.textContent,
        hasLiveErr: Boolean(document.querySelector('[data-testid="live-load-error"]')),
        hasHistErr: Boolean(document.querySelector('[data-testid="dossier-history-error"]')),
        leakedA: (document.querySelector('.dx-dos__body')?.textContent || '').includes('34 TRS 101') || (document.querySelector('.dx-dos__body')?.textContent || '').includes('actros-180k'),
      })`);
      assert.deepEqual(stateCheck, { title: '06 TRS 601', hasLiveErr: false, hasHistErr: false, leakedA: false });
    }

    // Yarış 3: İstifli Katmanlarda useOverlayStack LIFO Escape (VehicleDossier + AssetEditDrawer VE ⌘K QuickCreateHost)
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-asset-edit"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-asset-edit"]'))`);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-asset-edit"]') && document.querySelector('.dx-dos__title h2')?.textContent === '06 TRS 601'`);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);

    await openPaletteShortcut(tab);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="cmd-quick-create-wo"]').click(); return true; })()`);
    await tab.waitFor(`!document.querySelector('.dx-pal') && Boolean(document.querySelector('.dx-drawer.is-open form.dx-woform'))`);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);

    // Europe/Istanbul Tarih Varsayılanı Doğrulaması (EK-SIZINTI-5: 00:00–02:59 TRT dahil todayTR ile birebir)
    await clickRailTab(tab, '03', '/app/hareketler');
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-fuel-create"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="input-fuel-date"]'))`);
    assert.equal(await tab.evalJs(`document.querySelector('[data-testid="input-fuel-date"]')?.value`), todayTR());
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-fuel-entry"]')`);

    // Yarış 5: Tüm Ekranlarda + (null, null) 41 TRS 603 + SMH Makinede svgNaNCount === 0 Denetimi
    const auditSvgHere = async (label) => {
      const r = await tab.evalJs(SVG_NAN_AUDIT_EXPR);
      svgScannedTotal += r.scanned;
      assert.equal(r.badCount, 0, `SVG NaN/Infinity (${label}): ${r.bad.join(', ')}`);
    };

    for (const [idx, path] of [['00', '/app'], ['02', '/app/harita'], ['04', '/app/parcalar'], ['06', '/app/takvim']]) {
      await clickRailTab(tab, idx, path);
      await auditSvgHere(path);
    }

    await clickRailTab(tab, '02', '/app/harita');
    await tab.evalJs(`(() => { document.querySelector('[data-testid="filter-unlocated-assets"]').click(); return true; })()`);
    await tab.waitFor(`(document.querySelector('[data-testid="unlocated-assets-panel"]')?.textContent || '').includes('41 TRS 603')`);
    await auditSvgHere('/app/harita-unlocated-41TRS603');

    await clickRailTab(tab, '01', '/app/filo');
    for (const plate of ['41 TRS 603', '06 TRS 601']) {
      await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes(${JSON.stringify(plate)})).click(); return true; })()`);
      await tab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === ${JSON.stringify(plate)}`);
      await auditSvgHere(`dossier-${plate}-sayac`);
      await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes('Zimmet')).click(); return true; })()`);
      await tab.waitFor(`Boolean(document.querySelector('[data-testid="inspect-blueprint-svg"]'))`);
      await auditSvgHere(`dossier-${plate}-zimmet`);
      await pressEscape(tab);
      await tab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);
    }

    tab.assertZeroErrors('e3-races');
    return {
      collisions,
      dirtyRefDelayedGetPreserved: true,
      dossierFastSwitchAbortClean: true,
      lifoEscapeVerified: true,
      istanbulDateDefaultVerified: todayTR(),
      singleTabWebGlVerified: appGl.version,
      svgScannedAttrs: svgScannedTotal,
      svgNaNCount: 0,
    };
  } finally {
    await tab.send('Fetch.disable').catch(() => null);
    await tab.close().catch(() => null);
  }
}
