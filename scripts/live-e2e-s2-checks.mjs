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
    .then(() => tab.waitFor(`window.location.pathname === ${JSON.stringify(expectedPath)} && Boolean(document.querySelector('.dx-vh__t'))`));

export async function runFazS2MultiRoleChecks({ browser, feOrigin, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  // A) Oturumsuz /app erisimi -> /login yonlendirmesi
  const guestTab = await browser.openIsolatedPage();
  await guestTab.send('Page.navigate', { url: `${feOrigin}/app` });
  await guestTab.waitFor(`window.location.pathname === '/login' && Boolean(document.querySelector('form.login__form'))`);
  assert.equal(guestTab.pageErrors.length + guestTab.consoleErrors.length, 0);
  await guestTab.close();

  // B) Dondurulmus DRIVER (aktif_mi=false) -> 403 ACCOUNT_DISABLED reddi
  const disabledTab = await browser.openIsolatedPage();
  await disabledTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await disabledTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(disabledTab, 'burak.sahin@trussdemo.com.tr');
  await disabledTab.waitFor(`Boolean(document.querySelector('.login__msg.is-bad')) && document.querySelector('.login__msg.is-bad').textContent.includes('403 ACCOUNT_DISABLED')`);
  assert.equal(await disabledTab.evalJs('window.location.pathname'), '/login');
  assert.equal(disabledTab.pageErrors.length + disabledTab.consoleErrors.length, 0);
  await disabledTab.close();

  // C) SYSTEM_ADMIN (finans: true) -> 00..04 canli PG16 plakalar, Null-Island korumasi, +2sigma anomali, ORG-B izolasyonu & guvenli cikis
  const adminTab = await browser.openIsolatedPage();
  await adminTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await adminTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(adminTab, 'aylin.demir@trussdemo.com.tr');
  await adminTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.body.textContent.includes('CANLI · POSTGRESQL 16')`);

  const adminOverview = await adminTab.evalJs(`(() => ({
    topUser: document.querySelector('[data-testid="topbar-user"]')?.textContent || '',
    topPath: document.querySelector('.dx-top__path')?.textContent || '',
    finOpen: document.querySelector('.db-shell')?.dataset.finance,
    body: document.body.textContent,
  }))()`);
  assert.match(adminOverview.topUser, /Aylin Demir/);
  assert.match(adminOverview.topUser, /SYSTEM_ADMIN/);
  assert.match(adminOverview.topPath, /TRUSS Ağır Nakliyat/);
  assert.equal(adminOverview.finOpen, 'open');
  assert.match(adminOverview.body, /34 TRS 101|33 TRS 202|06 TRS 601/);
  assert.equal(/16 ORB 801|16 ORB 802/.test(adminOverview.body), false, 'ORG-B araci Kiraci A oturumuna sizamaz');
  assert.equal(adminOverview.body.includes('₺ ••••·••'), false);

  await clickRailTab(adminTab, '01', '/app/filo');
  await adminTab.waitFor(`document.body.textContent.includes('34 TRS 101') && document.body.textContent.includes('06 TRS 601')`);
  const fleetCheck = await adminTab.evalJs(`(() => {
    const txt = document.querySelector('.dx-table')?.textContent || '';
    return {
      hasKm: txt.includes('34 TRS 101') && txt.includes('33 TRS 202'),
      hasSmh: txt.includes('06 TRS 601') && txt.includes('55 TRS 602'),
      hasArchived: txt.includes('34 TRS 999') && txt.includes('ARŞİV'),
      hasDrivers: txt.includes('Murat Kaya') && txt.includes('Hakan Demir'),
      hasOrgB: txt.includes('16 ORB 801') || txt.includes('16 ORB 802'),
    };
  })()`);
  assert.deepEqual(fleetCheck, { hasKm: true, hasSmh: true, hasArchived: true, hasDrivers: true, hasOrgB: false });

  await clickRailTab(adminTab, '02', '/app/harita');
  await adminTab.waitFor(`Boolean(document.querySelector('.dx-map__svg')) && document.body.textContent.includes('Koordinatsız Araçlar (2)')`);
  const mapBeforeDrawer = await adminTab.evalJs(`(() => {
    const labels = [...document.querySelectorAll('.dx-map__svg g.m-pt')].map((g) => g.getAttribute('aria-label') || '');
    return { pinCount: labels.length, labels };
  })()`);
  assert.equal(mapBeforeDrawer.pinCount, 7);
  assert.equal(mapBeforeDrawer.labels.some((l) => l.includes('41 TRS 603') || l.includes('34 TRS 701') || l.includes('16 ORB')), false);
  await adminTab.evalJs(`(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Koordinatsız Araçlar')).click(); return true; })()`);
  await adminTab.waitFor(`document.querySelector('.dx-orphans')?.textContent.includes('41 TRS 603') && document.querySelector('.dx-orphans')?.textContent.includes('KOORDINAT_YOK')`);
  const orphanTxt = await adminTab.evalJs(`document.querySelector('.dx-orphans')?.textContent || ''`);
  assert.ok(orphanTxt.includes('41 TRS 603') && orphanTxt.includes('KOORDINAT_YOK'));
  assert.ok(orphanTxt.includes('34 TRS 701') && orphanTxt.includes('KOORDINAT_YOK'));
  assert.ok(orphanTxt.includes('Bildirim yok'));

  await clickRailTab(adminTab, '03', '/app/hareketler');
  await adminTab.waitFor(`document.body.textContent.includes('YAKIT +') && document.body.textContent.includes('34 TRS 101')`);
  const movTxt = await adminTab.evalJs(`document.querySelector('.dx-table')?.textContent || ''`);
  assert.match(movTxt, /YAKIT \+%\d+[.,]?\d*/);
  assert.equal(/16 ORB 801|16 ORB 802/.test(movTxt), false);

  await clickRailTab(adminTab, '04', '/app/parcalar');
  await adminTab.waitFor(`document.body.textContent.includes('Fren Balataları') && document.body.textContent.includes('Hidrolik Pompa Filtresi')`);
  const partsTxt = await adminTab.evalJs(`document.querySelector('.dx-table')?.textContent || ''`);
  assert.ok(partsTxt.includes('33 TRS 202') && partsTxt.includes('06 TRS 601') && partsTxt.includes('₺'));
  assert.equal(/16 ORB/.test(partsTxt), false);

  await adminTab.evalJs(`(() => { document.querySelector('[data-testid="topbar-logout"]').click(); return true; })()`);
  await adminTab.waitFor(`window.location.pathname === '/login' && !localStorage.getItem('token')`);
  assert.equal(adminTab.pageErrors.length + adminTab.consoleErrors.length, 0);
  await adminTab.close();

  // D) FLEET_MANAGER (finans: false) -> tum maliyet/TCO alanlari maskeli, saha/anomali gorunur
  const noFinTab = await browser.openIsolatedPage();
  await noFinTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await noFinTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(noFinTab, 'deniz.yildirim@trussdemo.com.tr');
  await noFinTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.db-shell')?.dataset.finance === 'locked'`);

  const checkLockedMoney = async () =>
    noFinTab.evalJs(`(() => {
      const moneyNodes = [...document.querySelectorAll('.dx-money')].map((n) => n.textContent.trim());
      return {
        lockedHeader: document.querySelector('.dx-fin')?.textContent.trim(),
        allLocked: moneyNodes.length > 0 && moneyNodes.every((t) => t.includes('••••') || t === '•••'),
        leakedTl: /\\d[\\d.,]*\\s+(?:bin\\s+|Mn\\s+)?₺/.test(document.querySelector('.db-content')?.textContent || ''),
      };
    })()`);

  const ovLock = await checkLockedMoney();
  assert.equal(ovLock.lockedHeader, 'FİNANS KİLİTLİ');
  assert.equal(ovLock.allLocked, true);
  assert.equal(ovLock.leakedTl, false);

  for (const [idx, p] of [['01', '/app/filo'], ['03', '/app/hareketler'], ['04', '/app/parcalar']]) {
    await clickRailTab(noFinTab, idx, p);
    const st = await checkLockedMoney();
    assert.equal(st.allLocked, true, `${idx} sekmesinde tum Money hucreleri maskeli olmali`);
    assert.equal(st.leakedTl, false, `${idx} sekmesinde ham TL sizintisi olmamali`);
  }
  assert.equal(noFinTab.pageErrors.length + noFinTab.consoleErrors.length, 0);
  await noFinTab.close();
}
