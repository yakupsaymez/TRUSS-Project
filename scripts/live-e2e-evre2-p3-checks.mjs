import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEMO_PASSWORD } from './seed-data/demoBlueprint.mjs';

const submitLoginCreds = (tab, email, password = DEMO_PASSWORD) =>
  tab.evalJs(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const em = document.querySelector('form.login__form input[type="email"]'), pw = document.querySelector('form.login__form input[type="password"]');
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
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : (el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype);
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(val)});
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;

const clickRowAction = (rowText, btnSel) => `(() => {
  const row = [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes(${JSON.stringify(rowText)}));
  row.querySelector(${JSON.stringify(btnSel)}).click();
  return true;
})()`;

export async function runEvre2P3Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const tmpPdfPath = path.join(os.tmpdir(), `e2p3-bakim-faturasi-${Date.now()}.pdf`);
  fs.writeFileSync(tmpPdfPath, '%PDF-1.4\ne2p3-live-maint-invoice\n%%EOF\n');

  const kmVeh = (await pool.query("SELECT arac_id, guncel_km FROM araclar WHERE plaka = '35 TRS 404'")).rows[0];
  const maxBakimId = Number((await pool.query('SELECT COALESCE(MAX(bakim_id), 0)::int AS m FROM bakimlar')).rows[0].m);
  const maxParcaId = Number((await pool.query('SELECT COALESCE(MAX(parca_id), 0)::int AS m FROM parca_takip')).rows[0].m);
  const maxWoId = Number((await pool.query('SELECT COALESCE(MAX(is_emri_id), 0)::int AS m FROM is_emirleri')).rows[0].m);
  const maxOkumaId = Number((await pool.query('SELECT COALESCE(MAX(okuma_id), 0)::int AS m FROM sayac_okumalari')).rows[0].m);

  try {
    const kmBase = Math.round(Number(kmVeh.guncel_km));
    const kmMaint = kmBase + 150;
    const kmWoClose = kmBase + 240;

    const mgrTab = await browser.openIsolatedPage();
    await mgrTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await mgrTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(mgrTab, 'selin.aksoy@trussdemo.com.tr');
    await mgrTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    // 1) ADD-10 (04 PARÇA CRUD + YENİLE/SIFIRLA + F5)
    await clickRailTab(mgrTab, '04', '/app/parcalar');
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-open-part-create"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-part-create"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-part-form"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="select-part-vehicle"]', String(kmVeh.arac_id)));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-part-name"]', 'E2P3 Turbo Hortumu'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-part-interval"]', '20000'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-part-meter"]', String(Math.max(0, kmBase - 19000))));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-part-cost"]', '4800'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-part-form"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-part-form"]') && document.querySelector('.dx-table')?.textContent.includes('E2P3 Turbo Hortumu')`);
    await mgrTab.evalJs(clickRowAction('E2P3 Turbo Hortumu', '[data-testid="btn-edit-part"]'));
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-part-form"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-part-interval"]', '25000'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-part-form"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-part-form"]') && document.querySelector('.dx-table')?.textContent.includes('25.000')`);
    await mgrTab.evalJs(clickRowAction('E2P3 Turbo Hortumu', '[data-testid="btn-reset-part"]'));
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="modal-part-reset"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-part-reset"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="modal-part-reset"]')`);
    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/parcalar' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-seg button')].find((b) => b.textContent.includes('TÜMÜ')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-table')?.textContent.includes('E2P3 Turbo Hortumu') && document.querySelector('.dx-table')?.textContent.includes('%100')`);
    const pgPartReset = (await pool.query("SELECT parca_id, son_degisim_km, degisim_araligi_km FROM parca_takip WHERE arac_id = $1 AND parca_adi = 'E2P3 Turbo Hortumu'", [kmVeh.arac_id])).rows[0];
    assert.equal(Number(pgPartReset.son_degisim_km), kmBase);
    assert.equal(Number(pgPartReset.degisim_araligi_km), 25000);
    // 2 & 5) ADD-09 + Kronoloji 422 (03 HAREKET Bakım CRUD + PDF fatura + sifirla_parcalar + F5)
    await clickRailTab(mgrTab, '03', '/app/hareketler');
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-open-maint-create"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-maint-create"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-maint-entry"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="select-maint-vehicle"]', String(kmVeh.arac_id)));
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="chk-maint-reset-part"][data-part-name="E2P3 Turbo Hortumu"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-maint-meter"]', String(kmBase - 200)));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-maint-amount"]', '9400'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-maint-entry"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="maint-entry-error"]')?.textContent.includes('422') && document.querySelector('[data-testid="maint-entry-error"]')?.textContent.includes('SAYAC_KRONOLOJI_IHLALI')`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-maint-meter"]', String(kmMaint)));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-maint-type"]', 'E2P3 Ağır Bakım'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-maint-service"]', 'İzmir E2P3 Servisi'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-maint-invoice"]', 'BKM-E2P3-LIVE'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="chk-maint-reset-part"][data-part-name="E2P3 Turbo Hortumu"]').click(); return true; })()`);
    await mgrTab.send('DOM.enable');
    const { result: pdfInp } = await mgrTab.send('Runtime.evaluate', { expression: `document.querySelector('[data-testid="input-maint-invoice-file"]')` });
    await mgrTab.send('DOM.setFileInputFiles', { objectId: pdfInp.objectId, files: [tmpPdfPath] });
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-maint-entry"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-maint-entry"]') && document.querySelector('.dx-table')?.textContent.includes('BKM-E2P3-LIVE')`);
    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/hareketler' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.dx-table')?.textContent.includes('BKM-E2P3-LIVE')`);
    assert.equal(Number((await pool.query('SELECT son_degisim_km FROM parca_takip WHERE parca_id = $1', [pgPartReset.parca_id])).rows[0].son_degisim_km), kmMaint);
    await mgrTab.evalJs(clickRowAction('BKM-E2P3-LIVE', '[data-testid="btn-edit-maint-row"]'));
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-maint-invoice-access"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-maint-invoice-access"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="maint-invoice-signed-url"]'))`);
    const pdfOk = await mgrTab.evalJs(`(async () => { const u = document.querySelector('[data-testid="maint-invoice-signed-url"]').textContent.replace(/^200\\s*·\\s*ERİŞİM\\s*/i, '').trim(); const r = await fetch(u); return { status: r.status, ct: r.headers.get('content-type') }; })()`);
    assert.equal(pdfOk.status, 200); assert.match(String(pdfOk.ct || ''), /application\/pdf/i);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-maint-service"]', 'İzmir E2P3 Güncel Servis'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-maint-entry"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-maint-entry"]') && document.querySelector('.dx-table')?.textContent.includes('İzmir E2P3 Güncel Servis')`);
    await mgrTab.evalJs(clickRowAction('BKM-E2P3-LIVE', '[data-testid="btn-delete-maint-row"]'));
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="modal-maint-delete"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-maint-delete"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-remove-linked-maint-invoice"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-remove-linked-maint-invoice"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="maint-delete-error"]')`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-maint-delete"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="modal-maint-delete"]') && !document.querySelector('.dx-table')?.textContent.includes('BKM-E2P3-LIVE')`);

    // 3) ADD-12 (İş Emri DÜZENLE + Zorunlu red_iptal_nedeni ile İPTAL ET + F5 + Parça 409 geçmiş kilidi)
    await clickRailTab(mgrTab, '04', '/app/parcalar');
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-seg button')].find((b) => b.textContent.includes('TÜMÜ')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-table')?.textContent.includes('E2P3 Turbo Hortumu')`);
    await mgrTab.evalJs(clickRowAction('E2P3 Turbo Hortumu', '.c-act button'));
    await mgrTab.waitFor(`window.location.pathname === '/app/is-emirleri' && Boolean(document.querySelector('form.dx-woform'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('form.dx-woform button[type="submit"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('form.dx-woform') && document.querySelector('.dx-wolist')?.textContent.includes('E2P3 Turbo Hortumu')`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-wolist .dx-wo')].find((b) => b.textContent.includes('E2P3 Turbo Hortumu'))?.click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-2col__r')?.textContent.includes('E2P3 Turbo Hortumu') && Boolean(document.querySelector('[data-testid="btn-open-wo-edit"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-wo-edit"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-wo-edit"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-wo-edit-service"]', 'E2P3 Atölye Alfa'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-wo-edit-add-item"]').click(); return true; })()`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-wo-edit-item-name"]', 'Turbo Kelepçe Seti'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-wo-edit-item-qty"]', '2'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-wo-edit-item-price"]', '850'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-wo-edit"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-wo-edit"]') && document.querySelector('[data-testid="wo-detail-servis"]')?.textContent === 'E2P3 Atölye Alfa' && document.querySelector('[data-testid="wo-items-table"]')?.textContent.includes('Turbo Kelepçe Seti')`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-wo-cancel"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="modal-wo-cancel"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-wo-cancel"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="wo-cancel-error"]')?.textContent.includes('IPTAL_NEDENI_ZORUNLU')`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-wo-cancel-reason"]', 'E2P3 test iptal nedeni doğrulandı'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-wo-cancel"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="modal-wo-cancel"]')`);
    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/is-emirleri' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-seg button')].find((b) => b.textContent.includes('İPTAL')).click(); return true; })()`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-wolist .dx-wo')].find((b) => b.textContent.includes('E2P3 Turbo Hortumu')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="wo-cancel-reason-banner"]')?.textContent.includes('E2P3 test iptal nedeni doğrulandı')`);
    await clickRailTab(mgrTab, '04', '/app/parcalar');
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-seg button')].find((b) => b.textContent.includes('TÜMÜ')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-table')?.textContent.includes('E2P3 Turbo Hortumu')`);
    assert.equal(await mgrTab.evalJs(`Boolean([...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('E2P3 Turbo Hortumu'))?.querySelector('button[data-locked-wo]'))`), false);
    await mgrTab.evalJs(clickRowAction('E2P3 Turbo Hortumu', '[data-testid="btn-delete-part"]'));
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="modal-part-delete"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-part-delete"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="part-action-error"]')?.textContent.includes('PART_HAS_WORK_ORDER_HISTORY')`);
    await mgrTab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="modal-part-delete"]')`);
    // 4) ADD-11 (İş Emri TAMAMLA + Atomik Bakım & Parça Sıfırlama + F5)
    await mgrTab.evalJs(clickRowAction('E2P3 Turbo Hortumu', '.c-act button'));
    await mgrTab.waitFor(`window.location.pathname === '/app/is-emirleri' && Boolean(document.querySelector('form.dx-woform'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('form.dx-woform button[type="submit"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('form.dx-woform') && document.querySelector('.dx-wolist')?.textContent.includes('E2P3 Turbo Hortumu')`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-wolist .dx-wo')].find((b) => b.textContent.includes('E2P3 Turbo Hortumu'))?.click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-2col__r')?.textContent.includes('E2P3 Turbo Hortumu') && Boolean(document.querySelector('[data-testid="btn-open-wo-complete"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-wo-complete"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="chk-wo-reset-part"][data-part-name="E2P3 Turbo Hortumu"]'))`);
    assert.equal(await mgrTab.evalJs(`document.querySelector('[data-testid="chk-wo-reset-part"][data-part-name="E2P3 Turbo Hortumu"]').checked`), true);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-wo-complete-meter"]', String(kmWoClose)));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-wo-complete-amount"]', '13450'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-wo-complete-invoice"]', 'WO-E2P3-CLOSE'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-wo-complete"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-wo-complete"]')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/is-emirleri' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-seg button')].find((b) => b.textContent.includes('TAMAM')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-wolist')?.textContent.includes('E2P3 Turbo Hortumu')`);
    await clickRailTab(mgrTab, '03', '/app/hareketler');
    await mgrTab.waitFor(`document.querySelector('.dx-table')?.textContent.includes('WO-E2P3-CLOSE')`);
    assert.equal(Number((await pool.query('SELECT son_degisim_km FROM parca_takip WHERE parca_id = $1', [pgPartReset.parca_id])).rows[0].son_degisim_km), kmWoClose);
    assert.equal(mgrTab.pageErrors.length + mgrTab.consoleErrors.length, 0);
    await mgrTab.close();

    // 6) RBAC Görünürlük Kilidi: DRIVER oturumunda bakım/parça/iş emri yönetim butonları DOM'da bulunmaz
    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    const drvTab = await browser.openIsolatedPage();
    await drvTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await drvTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(drvTab, 'murat.kaya@trussdemo.com.tr');
    await drvTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(drvTab, '03', '/app/hareketler');
    assert.equal(await drvTab.evalJs(`Boolean(document.querySelector('[data-testid="btn-open-maint-create"], [data-testid="btn-edit-maint-row"], [data-testid="btn-delete-maint-row"]'))`), false);
    await clickRailTab(drvTab, '04', '/app/parcalar');
    assert.equal(await drvTab.evalJs(`Boolean(document.querySelector('[data-testid="btn-open-part-create"], [data-testid="btn-reset-part"], [data-testid="btn-edit-part"], [data-testid="btn-delete-part"]'))`), false);
    await clickRailTab(drvTab, '05', '/app/is-emirleri');
    assert.equal(await drvTab.evalJs(`Boolean(document.querySelector('[data-testid="btn-open-wo-complete"], [data-testid="btn-open-wo-edit"], [data-testid="btn-open-wo-cancel"]'))`), false);
    assert.equal(drvTab.pageErrors.length + drvTab.consoleErrors.length, 0);
    await drvTab.close();

    return { scenariosPassed: 6, partCrudAndResetF5: true, maintCrudVaultAndPartResetF5: true, woEditAndMandatoryCancelF5: true, woCompleteAtomicF5: true, chronology422AndDriverRbac: true };
  } finally {
    fs.rmSync(tmpPdfPath, { force: true });
    await pool.query('DELETE FROM is_emirleri WHERE is_emri_id > $1', [maxWoId]).catch(() => null);
    await pool.query("DELETE FROM belge_kasasi WHERE varlik_tipi = 'bakim' AND varlik_id > $1", [maxBakimId]).catch(() => null);
    await pool.query('DELETE FROM bakimlar WHERE bakim_id > $1', [maxBakimId]).catch(() => null);
    await pool.query('DELETE FROM parca_takip WHERE parca_id > $1', [maxParcaId]).catch(() => null);
    await pool.query('DELETE FROM sayac_okumalari WHERE okuma_id > $1', [maxOkumaId]).catch(() => null);
    await pool.query('UPDATE araclar SET guncel_km = $1 WHERE arac_id = $2', [kmVeh.guncel_km, kmVeh.arac_id]).catch(() => null);
  }
}
