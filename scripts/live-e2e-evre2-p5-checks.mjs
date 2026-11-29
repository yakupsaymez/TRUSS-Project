import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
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

export async function runEvre2P5Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const veh101 = (await pool.query("SELECT arac_id, org_id, guncel_km FROM araclar WHERE plaka = '34 TRS 101' LIMIT 1")).rows[0];
  const origKm = Number(veh101.guncel_km);
  const maxIds = (await pool.query(`SELECT
    COALESCE((SELECT MAX(muayene_id) FROM zimmet_muayeneleri), 0)::int AS zm,
    COALESCE((SELECT MAX(belge_id) FROM belge_kasasi), 0)::int AS bk,
    COALESCE((SELECT MAX(is_emri_id) FROM is_emirleri), 0)::int AS wo,
    COALESCE((SELECT MAX(okuma_id) FROM sayac_okumalari), 0)::int AS okm,
    COALESCE((SELECT MAX(denetim_id) FROM denetim_kayitlari), 0)::bigint AS aud`)).rows[0];

  const tmpJpgPath = path.join(os.tmpdir(), `truss-e2p5-photo-${Date.now()}.jpg`);
  fs.writeFileSync(tmpJpgPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]));
  const createdUserIds = [];

  try {
    // 1) ADD-24: Aktif zimmetli DRIVER (murat.kaya -> 34 TRS 101) saha kokpiti & 07 EKİP gizliliği + F5
    const drvTab = await browser.openIsolatedPage();
    await drvTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await drvTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(drvTab, 'murat.kaya@trussdemo.com.tr');
    await drvTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('[data-testid="driver-field-cockpit"]'))`);

    const readDrvCockpitDom = () => drvTab.evalJs(`({
      hasTeamRail: Boolean(document.querySelector('.dx-rail__list a[href="/app/ekip"]')),
      hasCockpit: Boolean(document.querySelector('[data-testid="driver-field-cockpit"]')),
      hasPlate: (document.querySelector('[data-testid="driver-field-cockpit"]')?.textContent || '').includes('34 TRS 101'),
      actions: ['btn-cockpit-meter', 'btn-cockpit-location', 'btn-cockpit-fuel', 'btn-cockpit-inspect', 'btn-cockpit-dossier'].every((id) => Boolean(document.querySelector('[data-testid="' + id + '"]'))),
    })`);
    assert.deepEqual(await readDrvCockpitDom(), { hasTeamRail: false, hasCockpit: true, hasPlate: true, actions: true });

    await drvTab.send('Page.reload', { ignoreCache: true });
    await drvTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('[data-testid="driver-field-cockpit"]'))`);
    await drvTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-cockpit-inspect"]'))`);
    assert.deepEqual(await readDrvCockpitDom(), { hasTeamRail: false, hasCockpit: true, hasPlate: true, actions: true });

    // 4) Sayaç Kronoloji Zırhı (422): Muayene çekmecesinde düşük sayaç -> .fig hata şeridinde 422 SAYAC_KRONOLOJI_IHLALI
    await drvTab.evalJs(`(() => { document.querySelector('[data-testid="btn-cockpit-inspect"]').click(); return true; })()`);
    await drvTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-inspection-composer"]'))`);
    await drvTab.evalJs(setNativeInput('[data-testid="input-inspect-meter"]', String(Math.max(100, origKm - 250))));
    await drvTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-inspection"]').click(); return true; })()`);
    await drvTab.waitFor(`document.querySelector('[data-testid="inspection-form-error"].fig')?.textContent.includes('422') && document.querySelector('[data-testid="inspection-form-error"]')?.textContent.includes('SAYAC_KRONOLOJI_IHLALI')`);

    // 2) ADD-13 + OPUS-07: DRIVER kusurlu saha muayenesi + fotoğraf + atomik iş emri + F5 kalıcılığı
    const validKm = origKm + 140;
    await drvTab.evalJs(setNativeInput('[data-testid="input-inspect-meter"]', String(validKm)));
    await drvTab.evalJs(`(() => { document.querySelector('[data-testid="chk-inspect-item-fren_durumu"] button[data-state-val="KUSURLU"]').click(); return true; })()`);
    assert.equal(await drvTab.evalJs(`document.querySelector('[data-testid="chk-inspect-auto-wo"]')?.checked`), true);
    await drvTab.evalJs(setNativeInput('[data-testid="input-inspect-notes"]', 'E2P5 canlı saha fren balata kusuru'));

    await drvTab.send('DOM.enable');
    const { result: photoInput } = await drvTab.send('Runtime.evaluate', { expression: `document.querySelector('[data-testid="input-inspect-photo"]')` });
    await drvTab.send('DOM.setFileInputFiles', { objectId: photoInput.objectId, files: [tmpJpgPath] });
    await drvTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-inspection"]').click(); return true; })()`);

    await drvTab.waitFor(`!document.querySelector('[data-testid="drawer-inspection-composer"]') && Boolean(document.querySelector('[data-testid="dossier-inspect-tab"] [data-testid="inspect-linked-wo"]'))`);
    await drvTab.waitFor(`Boolean(document.querySelector('[data-testid="link-inspect-photo-erisim"]'))`);

    const verifyInspectDom = () => drvTab.evalJs(`(async () => {
      const bp = document.querySelector('[data-testid="inspect-blueprint-svg"]');
      const zone = document.querySelector('[data-testid="blueprint-zone-fren_durumu"]');
      const link = document.querySelector('[data-testid="link-inspect-photo-erisim"]');
      const panelTxt = document.querySelector('.dx-drawer__panel')?.textContent || '';
      const photoResp = link ? await fetch(link.getAttribute('href')) : null;
      return {
        kind: bp?.getAttribute('data-blueprint-kind'),
        frenState: zone?.getAttribute('data-zone-state'),
        hasWo: Boolean(document.querySelector('[data-testid="inspect-linked-wo"]')),
        hasErisimLabel: panelTxt.includes('/erisim'),
        photoStatus: photoResp?.status || 0,
        hasFakeSha: panelTxt.includes('sha256:') || Boolean(document.querySelector('.dx-photos')),
      };
    })()`);
    assert.deepEqual(await verifyInspectDom(), { kind: 'CAR', frenState: 'KUSURLU', hasWo: true, hasErisimLabel: true, photoStatus: 200, hasFakeSha: false });
    assert.equal((await drvTab.evalJs(SVG_ATTR_AUDIT_EXPR)).badCount, 0);

    await drvTab.send('Page.reload', { ignoreCache: true });
    await drvTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('[data-testid="btn-cockpit-dossier"]'))`);
    await drvTab.evalJs(`(() => { document.querySelector('[data-testid="btn-cockpit-dossier"]').click(); return true; })()`);
    await drvTab.waitFor(`Boolean(document.querySelector('[data-testid="dossier-inspect-tab"] [data-testid="link-inspect-photo-erisim"]'))`);
    assert.deepEqual(await verifyInspectDom(), { kind: 'CAR', frenState: 'KUSURLU', hasWo: true, hasErisimLabel: true, photoStatus: 200, hasFakeSha: false });
    assert.equal(drvTab.pageErrors.length + drvTab.consoleErrors.length, 0);
    await drvTab.close();

    // 3) OPUS-07 (CAR vs MACH SVG Ozalit Ayrımı & Sıfır Muayene Boş Durumu) + 6) Yönetici 07 EKİP Görünürlüğü
    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    const mgrTab = await browser.openIsolatedPage();
    await mgrTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await mgrTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(mgrTab, 'aylin.demir@trussdemo.com.tr');
    await mgrTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    assert.equal(await mgrTab.evalJs(`Boolean(document.querySelector('.dx-rail__list a[href="/app/ekip"]'))`), true);
    await clickRailTab(mgrTab, '07', '/app/ekip');
    assert.equal(await mgrTab.evalJs(`document.body.textContent.includes('Ekip & Yetki Matrisi')`), true);

    await clickRailTab(mgrTab, '01', '/app/filo');
    // 35 TRS 404 -> KM (CAR) + 0 muayene boş durumu (0 sahte kusur)
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('35 TRS 404')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '35 TRS 404'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes('Zimmet')).click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="inspect-blueprint-svg"]')) && Boolean(document.querySelector('[data-testid="inspect-empty-state"]'))`);
    const emptyCarAudit = await mgrTab.evalJs(`({
      kind: document.querySelector('[data-testid="inspect-blueprint-svg"]')?.getAttribute('data-blueprint-kind'),
      allNeutral: [...document.querySelectorAll('[data-testid^="blueprint-zone-"]')].every((z) => z.getAttribute('data-zone-state') === 'NEUTRAL'),
      zoneCount: document.querySelectorAll('[data-testid^="blueprint-zone-"]').length,
      emptyText: (document.querySelector('[data-testid="inspect-empty-state"]')?.textContent || '').includes('kayıtlı zimmet muayene tutanağı bulunmuyor'),
    })`);
    assert.deepEqual(emptyCarAudit, { kind: 'CAR', allNeutral: true, zoneCount: 8, emptyText: true });
    assert.equal((await mgrTab.evalJs(SVG_ATTR_AUDIT_EXPR)).badCount, 0);
    await mgrTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);

    // 06 TRS 601 -> SMH iş makinesi (MACH) ozaliti + 0 SVG NaN
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('06 TRS 601')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '06 TRS 601'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes('Zimmet')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="inspect-blueprint-svg"]')?.getAttribute('data-blueprint-kind') === 'MACH'`);
    assert.equal((await mgrTab.evalJs(SVG_ATTR_AUDIT_EXPR)).badCount, 0);
    assert.equal(mgrTab.pageErrors.length + mgrTab.consoleErrors.length, 0);
    await mgrTab.close();

    // 5) Zimmetsiz DRIVER Boş Kokpit Durumu ([data-testid="driver-cockpit-empty"], 0 uydurma veri)
    const hash = (await pool.query("SELECT sifre FROM users WHERE email = 'aylin.demir@trussdemo.com.tr'")).rows[0].sifre;
    const idleDrv = (await pool.query(
      `INSERT INTO users (ad_soyad, email, sifre, org_id, role, yetkiler, aktif_mi)
       VALUES ('Zimmetsiz Saha Sürücüsü', $1, $2, $3, 'DRIVER', '{"yakit":true,"finans":false}'::jsonb, TRUE) RETURNING user_id, email`,
      [`e2p5_idle_${Date.now()}@forge-test.local`, hash, veh101.org_id]
    )).rows[0];
    createdUserIds.push(idleDrv.user_id);

    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    const idleTab = await browser.openIsolatedPage();
    await idleTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await idleTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(idleTab, idleDrv.email);
    await idleTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('[data-testid="driver-cockpit-empty"]'))`);
    const idleDom = await idleTab.evalJs(`({
      hasEmpty: (document.querySelector('[data-testid="driver-cockpit-empty"]')?.textContent || '').includes('Üzerinize tanımlı aktif araç veya iş makinesi zimmeti bulunmuyor'),
      hasTeamRail: Boolean(document.querySelector('.dx-rail__list a[href="/app/ekip"]')),
      hasFakePlate: /34 TRS 101|06 TRS 601/.test(document.querySelector('[data-testid="driver-field-cockpit"]')?.textContent || ''),
    })`);
    assert.deepEqual(idleDom, { hasEmpty: true, hasTeamRail: false, hasFakePlate: false });
    assert.equal(idleTab.pageErrors.length + idleTab.consoleErrors.length, 0);
    await idleTab.close();

    return { scenariosPassed: 6, driverCockpitAndTeamHiddenF5: true, inspectionPhotoAtomicWoF5: true, carVsMachBlueprintAndEmptyState: true, meterChronology422Banner: true, unassignedDriverEmptyCockpit: true, managerTeamRailVisible: true };
  } finally {
    fs.rmSync(tmpJpgPath, { force: true });
    await pool.query('UPDATE zimmet_muayeneleri SET olusmus_is_emri_id = NULL WHERE muayene_id > $1', [maxIds.zm]).catch(() => null);
    await pool.query('DELETE FROM belge_kasasi WHERE belge_id > $1', [maxIds.bk]).catch(() => null);
    await pool.query('DELETE FROM zimmet_muayeneleri WHERE muayene_id > $1', [maxIds.zm]).catch(() => null);
    await pool.query('DELETE FROM is_emirleri WHERE is_emri_id > $1', [maxIds.wo]).catch(() => null);
    await pool.query('DELETE FROM sayac_okumalari WHERE okuma_id > $1', [maxIds.okm]).catch(() => null);
    await pool.query('UPDATE araclar SET guncel_km = $1 WHERE arac_id = $2', [origKm, veh101.arac_id]).catch(() => null);
    await pool.query('DELETE FROM denetim_kayitlari WHERE denetim_id > $1', [maxIds.aud]).catch(() => null);
    if (createdUserIds.length > 0) await pool.query('DELETE FROM users WHERE user_id = ANY($1::int[])', [createdUserIds]).catch(() => null);
  }
}
