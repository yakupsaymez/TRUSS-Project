import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEMO_PASSWORD, todayTR, addDaysISO } from './seed-data/demoBlueprint.mjs';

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

const setNativeInput = (sel, val) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return false;
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(val)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;

export async function runEvre2P1Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const tmpPdfPath = path.join(os.tmpdir(), `e2p1-ruhsat-${Date.now()}.pdf`);
  fs.writeFileSync(tmpPdfPath, '%PDF-1.4\ne2p1-live-vehicle-vault\n%%EOF\n');
  let createdAracId = null;

  try {
    const today = todayTR();
    const initMuayene = addDaysISO(today, 45);
    const initSigorta = addDaysISO(today, 60);
    const initKasko = addDaysISO(today, 90);
    const updMuayene = addDaysISO(today, 9);
    const updSigorta = addDaysISO(today, 14);
    const updKasko = addDaysISO(today, 21);

    const mgrTab = await browser.openIsolatedPage();
    await mgrTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await mgrTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(mgrTab, 'selin.aksoy@trussdemo.com.tr');
    await mgrTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    // 1) ADD-01 + F5: 01 FİLO -> + YENİ VARLIK -> 4 kademeli katalog + 34 E2P1 001 + 3 yasal vade
    await clickRailTab(mgrTab, '01', '/app/filo');
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-open-asset-create"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-asset-create"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelectorAll('[data-testid="select-asset-kategori"] option').length > 1`);

    const pickedKatId = await mgrTab.evalJs(`(() => {
      const opts = [...document.querySelectorAll('[data-testid="select-asset-kategori"] option')];
      const target = opts.find((o) => o.textContent.includes('Ağır Vasıta') || o.textContent.includes('Ticari') || o.value) || opts[1];
      return target?.value || '';
    })()`);
    await mgrTab.evalJs(setNativeInput('[data-testid="select-asset-kategori"]', pickedKatId));
    await mgrTab.waitFor(`document.querySelectorAll('[data-testid="select-asset-marka"] option').length > 1`);

    const pickedMarkaId = await mgrTab.evalJs(`document.querySelectorAll('[data-testid="select-asset-marka"] option')[1]?.value || ''`);
    await mgrTab.evalJs(setNativeInput('[data-testid="select-asset-marka"]', pickedMarkaId));
    await mgrTab.waitFor(`document.querySelectorAll('[data-testid="select-asset-model"] option').length > 1`);

    const pickedModelId = await mgrTab.evalJs(`document.querySelectorAll('[data-testid="select-asset-model"] option')[1]?.value || ''`);
    await mgrTab.evalJs(setNativeInput('[data-testid="select-asset-model"]', pickedModelId));
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="input-asset-model"]')?.value)`);

    await mgrTab.evalJs(setNativeInput('[data-testid="input-asset-plaka"]', '34 e2p1 001'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-asset-meter"]', '14500'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-asset-muayene"]', initMuayene));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-asset-sigorta"]', initSigorta));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-asset-kasko"]', initKasko));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-asset-create"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-asset-create"]') && document.querySelector('.dx-table')?.textContent.includes('34 E2P1 001')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.dx-table')?.textContent.includes('34 E2P1 001')`);

    const pgCreated = await pool.query(
      `SELECT arac_id, plaka, guncel_km, muayene_tarihi::text AS m, sigorta_tarihi::text AS s, kasko_tarihi::text AS k FROM araclar WHERE plaka = '34 E2P1 001'`
    );
    assert.equal(pgCreated.rowCount, 1);
    createdAracId = pgCreated.rows[0].arac_id;
    assert.equal(Number(pgCreated.rows[0].guncel_km), 14500);
    assert.equal(pgCreated.rows[0].m, initMuayene);

    // 2) ADD-02 (OPUS-03) + F5: VehicleDossier -> DÜZENLE -> 422 geri sarma kanıtı + 3 vade güncelleme -> Overview & Calendar & F5
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 E2P1 001')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '34 E2P1 001' && Boolean(document.querySelector('[data-testid="btn-open-asset-edit"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-asset-edit"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-asset-edit"]'))`);

    await mgrTab.evalJs(setNativeInput('[data-testid="drawer-asset-edit"] [data-testid="input-asset-meter"]', '12000'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-asset-edit"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="asset-edit-error"]')?.textContent.includes('422') && document.querySelector('[data-testid="asset-edit-error"]')?.textContent.includes('SAYAC_KRONOLOJI_IHLALI')`);

    await mgrTab.evalJs(setNativeInput('[data-testid="drawer-asset-edit"] [data-testid="input-asset-meter"]', '14800'));
    await mgrTab.evalJs(setNativeInput('[data-testid="drawer-asset-edit"] [data-testid="input-asset-muayene"]', updMuayene));
    await mgrTab.evalJs(setNativeInput('[data-testid="drawer-asset-edit"] [data-testid="input-asset-sigorta"]', updSigorta));
    await mgrTab.evalJs(setNativeInput('[data-testid="drawer-asset-edit"] [data-testid="input-asset-kasko"]', updKasko));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-asset-edit"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-asset-edit"]') && document.querySelector('.dx-facts')?.textContent.includes('14.800')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(mgrTab, '00', '/app');
    await mgrTab.waitFor(`document.querySelector('.dx-queue')?.textContent.includes('34 E2P1 001')`);
    await clickRailTab(mgrTab, '06', '/app/takvim');
    await mgrTab.waitFor(`document.querySelector('.dx-queue--cal')?.textContent.includes('34 E2P1 001')`);

    // 3) OPUS-08 & ADD-25 + F5: VaultTab doğrudan 'arac' ruhsat PDF yükle -> F5 -> /erisim -> sil
    await clickRailTab(mgrTab, '01', '/app/filo');
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 E2P1 001')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '34 E2P1 001'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes('Belge kasası')).click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="input-upload-vehicle-doc"]'))`);

    await mgrTab.send('DOM.enable');
    const { result: fileInputObj } = await mgrTab.send('Runtime.evaluate', {
      expression: `document.querySelector('[data-testid="input-upload-vehicle-doc"]')`,
    });
    await mgrTab.send('DOM.setFileInputFiles', { objectId: fileInputObj.objectId, files: [tmpPdfPath] });
    await mgrTab.waitFor(`document.querySelector('[data-testid="vault-doc-list"]')?.textContent.includes('[Ruhsat]') && document.querySelector('[data-testid="vault-doc-list"]')?.textContent.includes('Araç Belgesi')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 E2P1 001')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '34 E2P1 001'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes('Belge kasası')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="vault-doc-list"]')?.textContent.includes('[Ruhsat]')`);

    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="vault-doc-list"] button').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="vault-signed-panel"] .dx-sig__url'))`);
    const accessOk = await mgrTab.evalJs(`(async () => {
      const url = document.querySelector('[data-testid="vault-signed-panel"] .dx-sig__url').textContent;
      const r = await fetch(url);
      return { status: r.status, ct: r.headers.get('content-type') };
    })()`);
    assert.equal(accessOk.status, 200);
    assert.match(String(accessOk.ct || ''), /application\/pdf/i);

    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('[data-testid="vault-doc-list"] button')].find((b) => b.textContent.trim() === 'SİL').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="vault-doc-list"]')?.textContent.includes('[Ruhsat]')`);
    await mgrTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);

    // 4) ADD-03 (Geçmişli Araç 409 -> Arşiv Yönlendirmesi + Escape ile LIFO kapatma)
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 TRS 101')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '34 TRS 101'`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-asset-delete"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="modal-asset-delete"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-confirm-delete-plate"]', '34 TRS 101'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-asset-delete"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="asset-delete-history-fallback"]')) && Boolean(document.querySelector('[data-testid="btn-fallback-archive-asset"]'))`);
    const fallbackTxt = await mgrTab.evalJs(`document.querySelector('[data-testid="asset-delete-history-fallback"]')?.textContent || ''`);
    assert.equal(fallbackTxt.includes('kalıcı olarak silinemez'), true);

    await mgrTab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="modal-asset-delete"]') && document.querySelector('.dx-dos__title h2')?.textContent === '34 TRS 101'`);
    await mgrTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);

    // 5) ADD-03 (Geçmişsiz Araç Kalıcı Silme) + F5 + PG16 0 satır
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 E2P1 001')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '34 E2P1 001'`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-asset-delete"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="modal-asset-delete"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-confirm-delete-plate"]', '34 E2P1 001'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-asset-delete"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="modal-asset-delete"]') && !document.querySelector('.dx-table')?.textContent.includes('34 E2P1 001')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await mgrTab.evalJs(`document.querySelector('.dx-table')?.textContent.includes('34 E2P1 001')`), false);
    const pgGone = await pool.query(`SELECT COUNT(*)::int AS c FROM araclar WHERE plaka = '34 E2P1 001'`);
    assert.equal(pgGone.rows[0].c, 0);
    assert.equal(mgrTab.pageErrors.length + mgrTab.consoleErrors.length, 0);
    await mgrTab.close();

    // 6) RBAC Görünürlük Kilidi: DRIVER oturumunda + YENİ VARLIK, DÜZENLE ve SİL DOM'da yok
    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    const drvTab = await browser.openIsolatedPage();
    await drvTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await drvTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(drvTab, 'murat.kaya@trussdemo.com.tr');
    await drvTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(drvTab, '01', '/app/filo');
    assert.equal(await drvTab.evalJs(`Boolean(document.querySelector('[data-testid="btn-open-asset-create"]'))`), false);

    await drvTab.evalJs(`(() => { document.querySelector('.dx-table tbody tr').click(); return true; })()`);
    await drvTab.waitFor(`Boolean(document.querySelector('.dx-drawer.is-open .dx-dos__title h2'))`);
    const drvDomFlags = await drvTab.evalJs(`({
      hasEdit: Boolean(document.querySelector('[data-testid="btn-open-asset-edit"]')),
      hasDelete: Boolean(document.querySelector('[data-testid="btn-open-asset-delete"]')),
    })`);
    assert.deepEqual(drvDomFlags, { hasEdit: false, hasDelete: false });
    await drvTab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes('Belge kasası')).click(); return true; })()`);
    await drvTab.waitFor(`Boolean(document.querySelector('[data-testid="vault-doc-list"]'))`);
    assert.equal(await drvTab.evalJs(`Boolean(document.querySelector('[data-testid="btn-upload-vehicle-doc"]'))`), false);
    assert.equal(drvTab.pageErrors.length + drvTab.consoleErrors.length, 0);
    await drvTab.close();

    return {
      scenariosPassed: 6,
      createdAndDeletedPlate: '34 E2P1 001',
      compliancePropagatedToOverviewAndCalendar: true,
      vehicleVaultLifecycleAndF5: true,
      history409FallbackAndLifoEscape: true,
      driverRbacButtonsHidden: true,
    };
  } finally {
    fs.rmSync(tmpPdfPath, { force: true });
    if (createdAracId) {
      await pool.query("DELETE FROM belge_kasasi WHERE arac_id = $1", [createdAracId]).catch(() => null);
      await pool.query("DELETE FROM parca_takip WHERE arac_id = $1", [createdAracId]).catch(() => null);
      await pool.query("DELETE FROM araclar WHERE arac_id = $1", [createdAracId]).catch(() => null);
      await pool.query("DELETE FROM denetim_kayitlari WHERE varlik_tipi IN ('arac', 'belge') AND varlik_id = $1", [createdAracId]).catch(() => null);
    }
  }
}
