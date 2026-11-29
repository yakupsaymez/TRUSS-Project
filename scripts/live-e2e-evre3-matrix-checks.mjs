import assert from 'node:assert/strict';
import {
  submitLoginCreds,
  clickTopbarLogout,
  forceClearToLogin,
  clickRailTab,
  pressEscape,
  openPaletteShortcut,
} from './live-e2e-evre3-helpers.mjs';
import { runEvre3LifecycleChecks } from './live-e2e-evre3-lifecycle-checks.mjs';

const ORG_A_PLATE_RE = /34 TRS|06 TRS|33 TRS|35 TRS|41 TRS|27 TRS/;

async function verifyDriverIsolationAndCmdK(tab, { expectedPlate = null, expectEmpty = false, forbidGebze = false }) {
  await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('[data-testid="driver-field-cockpit"]'))`);
  const check = async () => {
    const cockpitTxt = await tab.evalJs(`document.querySelector('[data-testid="driver-field-cockpit"]')?.textContent || ''`);
    const hasTeamRail = await tab.evalJs(`Boolean(document.querySelector('.dx-rail__list a[href="/app/ekip"]'))`);
    assert.equal(hasTeamRail, false, 'DRIVER sol rayda 07 EKİP görmemeli');
    if (expectEmpty) {
      assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="driver-cockpit-empty"]'))`), true);
      assert.equal(ORG_A_PLATE_RE.test(cockpitTxt) || cockpitTxt.includes('16 ORB'), false);
    } else if (expectedPlate) {
      assert.equal(cockpitTxt.includes(expectedPlate), true, `DRIVER kokpitte ${expectedPlate} görmeli`);
    }
    if (forbidGebze) {
      assert.equal(/Gebze/i.test(cockpitTxt) || ORG_A_PLATE_RE.test(cockpitTxt), false, 'ORG-B DRIVER Gebze/ORG-A verisi görmemeli');
    }
    await openPaletteShortcut(tab);
    const palTxt = await tab.evalJs(`document.querySelector('#dx-pal-list')?.textContent || ''`);
    assert.equal(palTxt.includes('/app/ekip') || palTxt.includes('07 EKİP'), false, 'DRIVER ⌘K içinde 07 EKİP görmemeli');
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="cmd-quick-create-asset"], [data-testid="cmd-quick-create-user"]'))`), false);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('.dx-pal')`);
  };
  await check();
  await tab.send('Page.reload', { ignoreCache: true });
  await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('[data-testid="driver-field-cockpit"]'))`);
  await check();
}

export async function runEvre3MatrixChecks(ctx) {
  const { browser, feOrigin, pool, resetAllRateLimiters } = ctx;
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const verifiedEmails = [];
  const denizRow = (await pool.query("SELECT user_id, yetkiler FROM users WHERE email = 'deniz.yildirim@trussdemo.com.tr'")).rows[0];

  const tab = await browser.openIsolatedPage('e3-matrix');
  try {
    // 1/9: ORG-A SYSTEM_ADMIN (aylin.demir)
    await forceClearToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('.dx-rail__list a[href="/app/ekip"]')) && Boolean(document.querySelector('[data-testid="tco-budget-meter"]'))`), true);
    await clickRailTab(tab, '01', '/app/filo');
    const orgAFleet = await tab.evalJs(`document.querySelector('.dx-table')?.textContent || ''`);
    assert.equal(orgAFleet.includes('34 TRS 101') && !orgAFleet.includes('16 ORB'), true);
    verifiedEmails.push('aylin.demir@trussdemo.com.tr');

    // Çapraz-Rol Oturum Geçişi (EK-SIZINTI-2): SYSTEM_ADMIN 07 EKİP -> TopBar ÇIKIŞ -> aynı sekmede DRIVER (4/9 murat.kaya) -> 0 location.state.from / 0 /app/ekip sızıntısı!
    await clickRailTab(tab, '07', '/app/ekip');
    assert.equal(await tab.evalJs(`window.location.pathname`), '/app/ekip');
    await clickTopbarLogout(tab, resetAllRateLimiters);
    assert.equal(await tab.evalJs(`localStorage.getItem('token')`), null);
    await submitLoginCreds(tab, 'murat.kaya@trussdemo.com.tr');
    await verifyDriverIsolationAndCmdK(tab, { expectedPlate: '34 TRS 101' });
    assert.equal(await tab.evalJs(`window.location.pathname === '/app' && !document.body.textContent.includes('ekip.oku')`), true);
    verifiedEmails.push('murat.kaya@trussdemo.com.tr');

    // 2/9: ORG-A FLEET_MANAGER finans:true (selin.aksoy)
    await clickTopbarLogout(tab, resetAllRateLimiters);
    await submitLoginCreds(tab, 'selin.aksoy@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await tab.evalJs(`document.querySelector('.db-shell')?.dataset.finance !== 'locked' && Boolean(document.querySelector('[data-testid="btn-export-csv-tco"]'))`), true);
    assert.equal(await tab.evalJs(`(document.querySelector('.db-content')?.textContent || '').includes('16 ORB')`), false);
    verifiedEmails.push('selin.aksoy@trussdemo.com.tr');

    // 3/9: ORG-A FLEET_MANAGER !hasFinanceAccess & ekip:false (deniz.yildirim) + F5
    await clickTopbarLogout(tab, resetAllRateLimiters);
    await submitLoginCreds(tab, 'deniz.yildirim@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.db-shell')?.dataset.finance === 'locked'`);
    const checkNoFin = async () => {
      const m = await tab.evalJs(`({
        hasBudgetMeter: Boolean(document.querySelector('[data-testid="tco-budget-meter"]')),
        hasCsvBtn: Boolean(document.querySelector('[data-testid="btn-export-csv-tco"]')),
        leakedTl: /\\d[\\d.,]*\\s+(?:bin\\s+|Mn\\s+)?₺/.test(document.querySelector('.db-content')?.textContent || ''),
      })`);
      assert.deepEqual(m, { hasBudgetMeter: false, hasCsvBtn: false, leakedTl: false });
    };
    await checkNoFin();
    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.db-shell')?.dataset.finance === 'locked'`);
    await checkNoFin();
    await pool.query(`UPDATE users SET yetkiler = '{"yakit":true,"bakim":true,"finans":false,"zimmet":true,"envanter":false,"ekip":false}'::jsonb WHERE user_id = $1`, [denizRow.user_id]);
    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(tab, '01', '/app/filo');
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-open-asset-create"]'))`), false, 'envanter:false yazma çekmecesi gizli olmalı');
    await clickRailTab(tab, '07', '/app/ekip');
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-open-user-create"]'))`), false, 'ekip:false yazma çekmecesi gizli olmalı');
    await pool.query('UPDATE users SET yetkiler = $1::jsonb WHERE user_id = $2', [JSON.stringify(denizRow.yetkiler), denizRow.user_id]);
    verifiedEmails.push('deniz.yildirim@trussdemo.com.tr');

    // 5/9: ORG-A DRIVER SMH (hakan.demir -> 06 TRS 601) + F5
    await clickTopbarLogout(tab, resetAllRateLimiters);
    await submitLoginCreds(tab, 'hakan.demir@trussdemo.com.tr');
    await verifyDriverIsolationAndCmdK(tab, { expectedPlate: '06 TRS 601' });
    verifiedEmails.push('hakan.demir@trussdemo.com.tr');

    // 6/9: ORG-A DRIVER Zimmetsiz (gokhan.ates -> driver-cockpit-empty) + F5
    await clickTopbarLogout(tab, resetAllRateLimiters);
    await submitLoginCreds(tab, 'gokhan.ates@trussdemo.com.tr');
    await verifyDriverIsolationAndCmdK(tab, { expectEmpty: true });
    verifiedEmails.push('gokhan.ates@trussdemo.com.tr');

    // 7/9: ORG-A DRIVER Pasif (burak.sahin -> aktif_mi:false -> 403 ACCOUNT_DISABLED)
    await clickTopbarLogout(tab, resetAllRateLimiters);
    await submitLoginCreds(tab, 'burak.sahin@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/login' && /(?:pasif|403|devre dışı|askıya|kapatıl|disabled)/i.test(document.body.textContent || '')`);
    assert.equal(await tab.evalJs(`window.location.pathname === '/login' && !localStorage.getItem('token')`), true);
    verifiedEmails.push('burak.sahin@trussdemo.com.tr');

    // 8/9: ORG-B SYSTEM_ADMIN (kemal.ozkan -> Bursa sahası, 0 "Gebze", 0 ORG-A plakası, ORG-B bütçesi 225.000)
    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    await submitLoginCreds(tab, 'kemal.ozkan@orgb-demo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await tab.waitFor(`(document.querySelector('[data-testid="tco-budget-target"]')?.textContent || '').includes('225.000')`);
    for (const [idx, p] of [['00', '/app'], ['01', '/app/filo'], ['02', '/app/harita']]) {
      await clickRailTab(tab, idx, p);
      const txt = await tab.evalJs(`document.querySelector('.db-content')?.textContent || ''`);
      assert.equal(/Gebze/i.test(txt), false, `ORG-B (${p}) içinde Gebze sızıntısı olmamalı`);
      assert.equal(ORG_A_PLATE_RE.test(txt), false, `ORG-B (${p}) içinde ORG-A plakası olmamalı`);
    }
    await clickRailTab(tab, '01', '/app/filo');
    assert.equal(await tab.evalJs(`['16 ORB 801', '16 ORB 802'].every((pl) => (document.querySelector('.dx-table')?.textContent || '').includes(pl))`), true);
    verifiedEmails.push('kemal.ozkan@orgb-demo.com.tr');

    // 9/9: ORG-B DRIVER (tarik.acar -> 16 ORB 801, 0 "Gebze", 0 ORG-A plakası) + F5
    await clickTopbarLogout(tab, resetAllRateLimiters);
    await submitLoginCreds(tab, 'tarik.acar@orgb-demo.com.tr');
    await verifyDriverIsolationAndCmdK(tab, { expectedPlate: '16 ORB 801', forbidGebze: true });
    await clickRailTab(tab, '01', '/app/filo');
    const orgBDrvFleet = await tab.evalJs(`document.querySelector('.dx-table')?.textContent || ''`);
    assert.equal(orgBDrvFleet.includes('16 ORB 801') && !orgBDrvFleet.includes('16 ORB 802') && !ORG_A_PLATE_RE.test(orgBDrvFleet), true);
    verifiedEmails.push('tarik.acar@orgb-demo.com.tr');

    assert.equal(verifiedEmails.length, 9);
    tab.assertZeroErrors('e3-matrix-9-accounts');
  } finally {
    await pool.query('UPDATE users SET yetkiler = $1::jsonb WHERE user_id = $2', [JSON.stringify(denizRow.yetkiler), denizRow.user_id]).catch(() => null);
    await tab.close();
  }

  const lifecycle = await runEvre3LifecycleChecks(ctx);
  return {
    accountsVerified: verifiedEmails.length,
    orgBIsolationZeroGebzeAndPlates: true,
    crossRoleLogoutLoginZeroStaleFrom: true,
    financeMaskAndDriverCockpitF5: true,
    lifecycle,
  };
}
