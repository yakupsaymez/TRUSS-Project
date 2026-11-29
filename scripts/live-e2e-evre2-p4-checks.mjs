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
  tab.evalJs(`(() => { [...document.querySelectorAll('.dx-rail__list a.dx-rail__i')].find((a) => a.textContent.includes(${JSON.stringify(idx)})).click(); return true; })()`)
    .then(() => tab.waitFor(`window.location.pathname === ${JSON.stringify(expectedPath)} && document.querySelector('.dx-vh__k b')?.textContent === ${JSON.stringify(idx)}`));

const setNativeInput = (sel, val) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return false;
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(val)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;

const SVG_ATTR_AUDIT_EXPR = `(() => {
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

export async function runEvre2P4Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const snapRows = (await pool.query(`SELECT arac_id, plaka, org_id, son_enlem, son_boylam, son_konum_adi, son_konum_zamani FROM araclar WHERE plaka IN ('41 TRS 603', '33 TRS 202', '34 TRS 101')`)).rows;
  const byPlaka = new Map(snapRows.map((r) => [r.plaka, r]));
  const orgAId = byPlaka.get('41 TRS 603').org_id;
  const maxAuditId = Number((await pool.query('SELECT COALESCE(MAX(denetim_id), 0)::bigint AS m FROM denetim_kayitlari')).rows[0].m);
  const createdUserIds = [];

  try {
    // 1) OPUS-05 & ADD-04: 02 HARİTA dinamik saha sınırları + KONUMSUZ 41 TRS 603 atama + F5 + Konumu Temizle + F5
    const mgrTab = await browser.openIsolatedPage();
    await mgrTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await mgrTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(mgrTab, 'aylin.demir@trussdemo.com.tr');
    await mgrTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    await clickRailTab(mgrTab, '02', '/app/harita');
    await mgrTab.waitFor(`document.querySelectorAll('[data-testid="map-site-zone"]').length >= 5`);
    assert.equal((await mgrTab.evalJs(SVG_ATTR_AUDIT_EXPR)).badCount, 0);

    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="filter-unlocated-assets"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="unlocated-assets-panel"]')?.textContent.includes('41 TRS 603')`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('[data-testid="unlocated-assets-panel"] li')].find((x) => x.textContent.includes('41 TRS 603')).querySelector('[data-testid="btn-assign-orphan-location"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-location-update"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-loc-lat"]', '40,7912'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-loc-lng"]', '29,4385'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-loc-label"]', 'Gebze Vinç Operasyon Sahası'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-location"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-location-update"]') && Boolean(document.querySelector('g.m-pt[aria-label*="41 TRS 603"]'))`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/harita' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('g.m-pt[aria-label*="41 TRS 603"]'))`);
    assert.equal((await mgrTab.evalJs(SVG_ATTR_AUDIT_EXPR)).badCount, 0);

    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-location-drawer"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-location-update"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="select-loc-vehicle"]', `ARAC-${byPlaka.get('41 TRS 603').arac_id}`));
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-clear-location"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-clear-location"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-location-update"]') && !document.querySelector('g.m-pt[aria-label*="41 TRS 603"]')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/harita' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await mgrTab.evalJs(`Boolean(document.querySelector('g.m-pt[aria-label*="41 TRS 603"]'))`), false);
    const pg603 = (await pool.query('SELECT son_enlem, son_boylam FROM araclar WHERE arac_id = $1', [byPlaka.get('41 TRS 603').arac_id])).rows[0];
    assert.ok(pg603.son_enlem === null && pg603.son_boylam === null);

    // 2) Haritadan Tıklayarak Koordinat Seçimi (getScreenCTM) + (0,0) Null-Island .fig uyarısı
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-pick-map-point"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="topo-map-svg"]')?.dataset.pickMode === '1'`);
    const svgBox = await mgrTab.evalJs(`(() => { const r = document.querySelector('[data-testid="topo-map-svg"]').getBoundingClientRect(); return { x: Math.round(r.left + r.width * 0.48), y: Math.round(r.top + r.height * 0.52) }; })()`);
    await mgrTab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: svgBox.x, y: svgBox.y, button: 'left', clickCount: 1 });
    await mgrTab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: svgBox.x, y: svgBox.y, button: 'left', clickCount: 1 });
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-location-update"]'))`);
    const picked = await mgrTab.evalJs(`({ lat: Number(document.querySelector('[data-testid="input-loc-lat"]').value), lng: Number(document.querySelector('[data-testid="input-loc-lng"]').value) })`);
    assert.ok(Number.isFinite(picked.lat) && picked.lat >= 35 && picked.lat <= 43 && Number.isFinite(picked.lng) && picked.lng >= 25 && picked.lng <= 46);

    await mgrTab.evalJs(setNativeInput('[data-testid="input-loc-lat"]', '0'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-loc-lng"]', '0'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-location"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="location-update-error"].fig')?.textContent.includes('NULL_ISLAND_FORBIDDEN')`);
    await mgrTab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-location-update"]')`);

    // 3) ADD-04: DossierHead [data-testid="btn-dossier-location"] + F5 (dosya + 02 HARİTA)
    await clickRailTab(mgrTab, '01', '/app/filo');
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('33 TRS 202')).click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-dossier-location"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-dossier-location"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-location-update"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-loc-lat"]', '36.8142'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-loc-lng"]', '34.6518'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-loc-label"]', 'Mersin Rıhtım E2P4'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-location"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-location-update"]') && document.querySelector('.dx-facts')?.textContent.includes('36.8142°K')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('33 TRS 202')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-facts')?.textContent.includes('36.8142°K') && document.querySelector('.dx-facts')?.textContent.includes('Mersin Rıhtım E2P4')`);
    await mgrTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);
    await clickRailTab(mgrTab, '02', '/app/harita');
    await mgrTab.waitFor(`document.body.textContent.includes('Mersin Rıhtım E2P4')`);
    assert.equal(mgrTab.pageErrors.length + mgrTab.consoleErrors.length, 0);
    await mgrTab.close();

    // 4) OPUS-05 & OPUS-12: ORG-B Bursa Dinamik Saha Kümesi & ReadinessPulse (0 "Gebze")
    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    const orgBTab = await browser.openIsolatedPage();
    await orgBTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await orgBTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(orgBTab, 'kemal.ozkan@orgb-demo.com.tr');
    await orgBTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.deepEqual(await orgBTab.evalJs(`({ pulseHasBursa: (document.querySelector('.dx-pulse')?.textContent || '').includes('Bursa'), hasGebze: (document.body.textContent || '').includes('Gebze') })`), { pulseHasBursa: true, hasGebze: false });

    await clickRailTab(orgBTab, '02', '/app/harita');
    await orgBTab.waitFor(`document.querySelectorAll('[data-testid="map-site-zone"]').length >= 1`);
    assert.deepEqual(await orgBTab.evalJs(`({ zoneHasBursa: [...document.querySelectorAll('[data-testid="map-site-zone"]')].some((z) => z.textContent.includes('Bursa')), hasGebze: (document.body.textContent || '').includes('Gebze') })`), { zoneHasBursa: true, hasGebze: false });
    assert.equal((await orgBTab.evalJs(SVG_ATTR_AUDIT_EXPR)).badCount, 0);
    assert.equal(orgBTab.pageErrors.length + orgBTab.consoleErrors.length, 0);
    await orgBTab.close();

    // 5) DRIVER Saha Konum Güncelleme & "Konumu Temizle" Gizliliği + F5
    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    const drvTab = await browser.openIsolatedPage();
    await drvTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await drvTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(drvTab, 'murat.kaya@trussdemo.com.tr');
    await drvTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(drvTab, '01', '/app/filo');
    await drvTab.evalJs(`(() => { document.querySelector('.dx-table tbody tr').click(); return true; })()`);
    await drvTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-dossier-location"]'))`);
    await drvTab.evalJs(`(() => { document.querySelector('[data-testid="btn-dossier-location"]').click(); return true; })()`);
    await drvTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-location-update"]'))`);
    assert.equal(await drvTab.evalJs(`Boolean(document.querySelector('[data-testid="btn-clear-location"]'))`), false);

    await drvTab.evalJs(setNativeInput('[data-testid="input-loc-lat"]', '40,8115'));
    await drvTab.evalJs(setNativeInput('[data-testid="input-loc-lng"]', '29,4392'));
    await drvTab.evalJs(setNativeInput('[data-testid="input-loc-label"]', 'Gebze Kuzey Kapı Check-in'));
    await drvTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-location"]').click(); return true; })()`);
    await drvTab.waitFor(`!document.querySelector('[data-testid="drawer-location-update"]') && document.querySelector('.dx-facts')?.textContent.includes('40.8115°K')`);

    await drvTab.send('Page.reload', { ignoreCache: true });
    await drvTab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await drvTab.evalJs(`(() => { document.querySelector('.dx-table tbody tr').click(); return true; })()`);
    await drvTab.waitFor(`document.querySelector('.dx-facts')?.textContent.includes('40.8115°K')`);
    assert.equal(drvTab.pageErrors.length + drvTab.consoleErrors.length, 0);
    await drvTab.close();

    // 6) Yetkisiz Rol (envanter:false & zimmet:false) & Zimmeti Olmayan DRIVER Görünürlük Kilidi
    const hash = (await pool.query("SELECT sifre FROM users WHERE email = 'aylin.demir@trussdemo.com.tr'")).rows[0].sifre;
    const ts = Date.now();
    const uLockFm = (await pool.query(`INSERT INTO users (ad_soyad, email, sifre, org_id, role, yetkiler, aktif_mi) VALUES ('Kısıtlı FM', $1, $2, $3, 'FLEET_MANAGER', '{"envanter":false,"zimmet":false,"yakit":true,"bakim":false,"finans":false}'::jsonb, TRUE) RETURNING user_id, email`, [`e2p4_lockfm_${ts}@forge-test.local`, hash, orgAId])).rows[0];
    const uIdleDrv = (await pool.query(`INSERT INTO users (ad_soyad, email, sifre, org_id, role, yetkiler, aktif_mi) VALUES ('Zimmetsiz Sürücü', $1, $2, $3, 'DRIVER', '{"yakit":false,"finans":false}'::jsonb, TRUE) RETURNING user_id, email`, [`e2p4_idledrv_${ts}@forge-test.local`, hash, orgAId])).rows[0];
    createdUserIds.push(uLockFm.user_id, uIdleDrv.user_id);

    for (const [email, checkDossier] of [[uLockFm.email, true], [uIdleDrv.email, false]]) {
      if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
      const rTab = await browser.openIsolatedPage();
      await rTab.send('Page.navigate', { url: `${feOrigin}/login` });
      await rTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
      await submitLoginCreds(rTab, email);
      await rTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
      await clickRailTab(rTab, '02', '/app/harita');
      assert.equal(await rTab.evalJs(`Boolean(document.querySelector('[data-testid="btn-open-location-drawer"], [data-testid="btn-pick-map-point"]'))`), false);
      if (checkDossier) {
        await clickRailTab(rTab, '01', '/app/filo');
        await rTab.evalJs(`(() => { document.querySelector('.dx-table tbody tr').click(); return true; })()`);
        await rTab.waitFor(`Boolean(document.querySelector('.dx-drawer.is-open .dx-dos__title h2'))`);
        assert.equal(await rTab.evalJs(`Boolean(document.querySelector('[data-testid="btn-dossier-location"]'))`), false);
      }
      assert.equal(rTab.pageErrors.length + rTab.consoleErrors.length, 0);
      await rTab.close();
    }

    return { scenariosPassed: 6, unlocatedAssignAndClearF5: true, getScreenCtmPickAndNullIsland422: true, dossierLocationF5: true, orgBBursaZeroGebze: true, driverLocationAndRbacHidden: true };
  } finally {
    for (const r of snapRows) {
      await pool.query('UPDATE araclar SET son_enlem = $1, son_boylam = $2, son_konum_adi = $3, son_konum_zamani = $4 WHERE arac_id = $5', [r.son_enlem, r.son_boylam, r.son_konum_adi, r.son_konum_zamani, r.arac_id]).catch(() => null);
    }
    await pool.query('DELETE FROM denetim_kayitlari WHERE denetim_id > $1', [maxAuditId]).catch(() => null);
    if (createdUserIds.length > 0) await pool.query('DELETE FROM users WHERE user_id = ANY($1::int[])', [createdUserIds]).catch(() => null);
  }
}
