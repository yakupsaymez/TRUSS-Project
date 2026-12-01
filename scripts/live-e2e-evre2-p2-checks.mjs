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
  tab
    .evalJs(`(() => { [...document.querySelectorAll('.dx-rail__list a.dx-rail__i')].find((a) => a.textContent.includes(${JSON.stringify(idx)})).click(); return true; })()`)
    .then(() => tab.waitFor(`window.location.pathname === ${JSON.stringify(expectedPath)} && document.querySelector('.dx-vh__k b')?.textContent === ${JSON.stringify(idx)}`));

const setNativeInput = (sel, val) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return false;
  const proto = el.tagName === 'SELECT'
    ? HTMLSelectElement.prototype
    : (el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype);
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(val)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;

export async function runEvre2P2Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const tmpPdfPath = path.join(os.tmpdir(), `e2p2-yakit-fisi-${Date.now()}.pdf`);
  fs.writeFileSync(tmpPdfPath, '%PDF-1.4\ne2p2-live-fuel-receipt\n%%EOF\n');

  const kmVeh = (await pool.query("SELECT arac_id, org_id, guncel_km FROM araclar WHERE plaka = '35 TRS 404'")).rows[0];
  const smhVeh = (await pool.query("SELECT arac_id, guncel_calisma_saati FROM araclar WHERE plaka = '55 TRS 602'")).rows[0];
  const anomSnap = (await pool.query('SELECT anomali_id, durum, inceleyen_user_id, inceleme_notu, inceleme_tarihi FROM yakit_anomalileri')).rows;
  const existingFuelMaxId = Number((await pool.query('SELECT COALESCE(MAX(yakit_id), 0)::int AS m FROM yakitlar')).rows[0].m);
  const existingAnomMaxId = Number((await pool.query('SELECT COALESCE(MAX(anomali_id), 0)::int AS m FROM yakit_anomalileri')).rows[0].m);

  try {
    const kmNext = Math.round(Number(kmVeh.guncel_km)) + 120;
    const smhRew = +(Number(smhVeh.guncel_calisma_saati) - 10).toFixed(1);
    const smhDec = +(Number(smhVeh.guncel_calisma_saati) + 6.4).toFixed(1);

    const mgrTab = await browser.openIsolatedPage();
    await mgrTab.send('Page.navigate', { url: `${feOrigin}/login` });
    await mgrTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(mgrTab, 'selin.aksoy@trussdemo.com.tr');
    await mgrTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    // 1) ADD-05: 03 HAREKET -> + YAKIT FİŞİ + PDF kasa fişi + F5 + /erisim doğrulaması
    await clickRailTab(mgrTab, '03', '/app/hareketler');
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-open-fuel-create"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-fuel-create"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-fuel-entry"]'))`);

    await mgrTab.evalJs(setNativeInput('[data-testid="select-fuel-vehicle"]', String(kmVeh.arac_id)));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-meter"]', String(kmNext)));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-liters"]', '185,5'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-amount"]', '8347,5'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-station"]', 'E2P2 İlk İstasyon'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-invoice"]', 'FTR-E2P2-LIVE'));

    await mgrTab.send('DOM.enable');
    const { result: pdfInput } = await mgrTab.send('Runtime.evaluate', {
      expression: `document.querySelector('[data-testid="input-fuel-receipt-file"]')`,
    });
    await mgrTab.send('DOM.setFileInputFiles', { objectId: pdfInput.objectId, files: [tmpPdfPath] });
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-fuel-entry"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-fuel-entry"]') && document.querySelector('.dx-table')?.textContent.includes('FTR-E2P2-LIVE')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/hareketler' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.dx-table')?.textContent.includes('FTR-E2P2-LIVE')`);

    await mgrTab.evalJs(`(() => {
      const row = [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('FTR-E2P2-LIVE'));
      row.querySelector('[data-testid="btn-edit-fuel-row"]').click();
      return true;
    })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="fuel-drawer-receipts"] [data-testid="btn-fuel-receipt-access"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-fuel-receipt-access"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="fuel-receipt-signed-url"]'))`);
    const pdfCheck = await mgrTab.evalJs(`(async () => {
      const txt = document.querySelector('[data-testid="fuel-receipt-signed-url"]').textContent.replace(/^200\\s*·\\s*ERİŞİM\\s*/i, '').trim();
      const r = await fetch(txt);
      return { status: r.status, ct: r.headers.get('content-type') };
    })()`);
    assert.equal(pdfCheck.status, 200);
    assert.match(String(pdfCheck.ct || ''), /application\/pdf/i);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="drawer-fuel-entry"] .dx-iconbtn').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-fuel-entry"]')`);

    // 2) ADD-05: VehicleDossier -> Yakıt sekmesinde SMH geri sarma 422 + ondalık saat (6426.4 vb.) 0 10x hatası
    await clickRailTab(mgrTab, '01', '/app/filo');
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('55 TRS 602')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '55 TRS 602'`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes('Yakıt')).click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-dossier-fuel-create"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-dossier-fuel-create"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-fuel-entry"]'))`);

    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-meter"]', String(smhRew)));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-liters"]', '48'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-amount"]', '2160'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-station"]', 'Samsun SMH Saha'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-invoice"]', 'FTR-E2P2-SMH'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-fuel-entry"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="fuel-entry-error"]')?.textContent.includes('422') && document.querySelector('[data-testid="fuel-entry-error"]')?.textContent.includes('SAYAC_KRONOLOJI_IHLALI')`);

    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-meter"]', String(smhDec).replace('.', ',')));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-fuel-entry"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-fuel-entry"]') && document.querySelector('.dx-dos__body')?.textContent.includes('Samsun SMH Saha')`);

    const smhAfter = (await pool.query('SELECT guncel_calisma_saati FROM araclar WHERE arac_id = $1', [smhVeh.arac_id])).rows[0];
    assert.equal(Number(smhAfter.guncel_calisma_saati), smhDec);
    await mgrTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);

    // 3) ADD-06: Yakıt Düzenleme + F5 (hem 03 HAREKET hem VehicleDossier üzerinde kalıcılık)
    await clickRailTab(mgrTab, '03', '/app/hareketler');
    await mgrTab.evalJs(`(() => {
      const row = [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('FTR-E2P2-LIVE'));
      row.querySelector('[data-testid="btn-edit-fuel-row"]').click();
      return true;
    })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-fuel-entry"]'))`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-liters"]', '192,4'));
    await mgrTab.evalJs(setNativeInput('[data-testid="input-fuel-station"]', 'E2P2 Güncel İstasyon'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-fuel-entry"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-fuel-entry"]') && document.querySelector('.dx-table')?.textContent.includes('E2P2 Güncel İstasyon')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/hareketler' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.dx-table')?.textContent.includes('E2P2 Güncel İstasyon') && document.querySelector('.dx-table')?.textContent.includes('192,4')`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('FTR-E2P2-LIVE')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('.dx-dos__body')?.textContent.includes('E2P2 Güncel İstasyon') && document.querySelector('.dx-dos__body')?.textContent.includes('192,4')`);
    await mgrTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);

    // 4) ADD-08 (OPUS-02): FuelCorridor 90G TARA + İNCELE/KARAR + inceleme_notu + F5
    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    await clickRailTab(mgrTab, '00', '/app');
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="btn-scan-anomalies-90d"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-scan-anomalies-90d"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="anomaly-scan-banner"]')?.textContent.includes('ANOMALI_TARAMASI')`);
    const openBefore = Number((await pool.query("SELECT COUNT(*)::int AS c FROM yakit_anomalileri WHERE org_id = $1 AND durum = 'acik'", [kmVeh.org_id])).rows[0].c);
    await mgrTab.waitFor(`Number(document.querySelector('.dx-susp__h b')?.textContent || '-1') === ${openBefore}`);
    assert.ok(openBefore >= 1);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-review-anomaly"]').click(); return true; })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-anomaly-review"]'))`);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('[data-testid="seg-anomaly-decision"] button')].find((b) => b.textContent.includes('YOKSAY')).click(); return true; })()`);
    await mgrTab.evalJs(setNativeInput('[data-testid="input-anomaly-note"]', 'E2P2 saha rampa yükü doğrulandı'));
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-anomaly-review"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="drawer-anomaly-review"]') && Number(document.querySelector('.dx-susp__h b')?.textContent || '0') === ${openBefore - 1}`);

    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('[data-testid="seg-anomaly-filter"] button')].find((b) => b.textContent.includes('YOKSAYILDI')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="anomaly-rail-list"]')?.textContent.includes('E2P2 saha rampa yükü doğrulandı')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await mgrTab.evalJs(`Number(document.querySelector('.dx-susp__h b')?.textContent || '0')`), openBefore - 1);
    await mgrTab.evalJs(`(() => { [...document.querySelectorAll('[data-testid="seg-anomaly-filter"] button')].find((b) => b.textContent.includes('YOKSAYILDI')).click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="anomaly-rail-list"]')?.textContent.includes('E2P2 saha rampa yükü doğrulandı')`);

    // 5) ADD-06: Yakıt Silme (409 bağlı fiş kilidi -> bağlı fişi kaldır -> sil) + F5
    await clickRailTab(mgrTab, '03', '/app/hareketler');
    await mgrTab.evalJs(`(() => {
      const row = [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('FTR-E2P2-LIVE'));
      row.querySelector('[data-testid="btn-delete-fuel-row"]').click();
      return true;
    })()`);
    await mgrTab.waitFor(`Boolean(document.querySelector('[data-testid="modal-fuel-delete"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-fuel-delete"]').click(); return true; })()`);
    await mgrTab.waitFor(`document.querySelector('[data-testid="fuel-delete-error"]')?.textContent.includes('409') && Boolean(document.querySelector('[data-testid="btn-remove-linked-fuel-receipt"]'))`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-remove-linked-fuel-receipt"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="fuel-delete-error"]')`);
    await mgrTab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-fuel-delete"]').click(); return true; })()`);
    await mgrTab.waitFor(`!document.querySelector('[data-testid="modal-fuel-delete"]') && !document.querySelector('.dx-table')?.textContent.includes('FTR-E2P2-LIVE')`);

    await mgrTab.send('Page.reload', { ignoreCache: true });
    await mgrTab.waitFor(`window.location.pathname === '/app/hareketler' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await mgrTab.evalJs(`document.querySelector('.dx-table')?.textContent.includes('FTR-E2P2-LIVE')`), false);
    assert.equal(mgrTab.pageErrors.length + mgrTab.consoleErrors.length, 0);
    await mgrTab.close();

    // 6) RBAC Görünürlük Kilidi: finans:false ve DRIVER oturumunda 90G TARA & İNCELE/KARAR DOM'da yok
    for (const [email, checkDriverFuelButtons] of [['deniz.yildirim@trussdemo.com.tr', false], ['murat.kaya@trussdemo.com.tr', true]]) {
      if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
      const rTab = await browser.openIsolatedPage();
      await rTab.send('Page.navigate', { url: `${feOrigin}/login` });
      await rTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
      await submitLoginCreds(rTab, email);
      await rTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
      const flags = await rTab.evalJs(`({
        hasScan: Boolean(document.querySelector('[data-testid="btn-scan-anomalies-90d"]')),
        hasReview: Boolean(document.querySelector('[data-testid="btn-review-anomaly"]')),
      })`);
      assert.deepEqual(flags, { hasScan: false, hasReview: false });
      if (checkDriverFuelButtons) {
        await clickRailTab(rTab, '03', '/app/hareketler');
        const drvRowFlags = await rTab.evalJs(`({
          hasEdit: Boolean(document.querySelector('[data-testid="btn-edit-fuel-row"]')),
          hasDelete: Boolean(document.querySelector('[data-testid="btn-delete-fuel-row"]')),
        })`);
        assert.deepEqual(drvRowFlags, { hasEdit: false, hasDelete: false });
      }
      assert.equal(rTab.pageErrors.length + rTab.consoleErrors.length, 0);
      await rTab.close();
    }

    return {
      scenariosPassed: 6,
      fuelReceiptVaultAndF5: true,
      smhDecimalAnd422Verified: smhDec,
      fuelEditAndDeleteF5Verified: true,
      anomalyScanAndReviewF5Verified: true,
      rbacButtonsHiddenVerified: true,
    };
  } finally {
    fs.rmSync(tmpPdfPath, { force: true });
    const tempFuelIds = (await pool.query('SELECT yakit_id FROM yakitlar WHERE yakit_id > $1', [existingFuelMaxId])).rows.map((r) => r.yakit_id);
    if (tempFuelIds.length > 0) {
      await pool.query("DELETE FROM belge_kasasi WHERE varlik_tipi = 'yakit' AND varlik_id = ANY($1::int[])", [tempFuelIds]).catch(() => null);
      await pool.query('DELETE FROM yakit_anomalileri WHERE yakit_id = ANY($1::int[])', [tempFuelIds]).catch(() => null);
      await pool.query('DELETE FROM yakitlar WHERE yakit_id = ANY($1::int[])', [tempFuelIds]).catch(() => null);
    }
    await pool.query('DELETE FROM yakit_anomalileri WHERE anomali_id > $1', [existingAnomMaxId]).catch(() => null);
    await pool.query("DELETE FROM sayac_okumalari WHERE arac_id = ANY($1::int[]) AND kaynak = 'YAKIT'", [[kmVeh.arac_id, smhVeh.arac_id]]).catch(() => null);
    await pool.query('UPDATE araclar SET guncel_km = $1 WHERE arac_id = $2', [kmVeh.guncel_km, kmVeh.arac_id]).catch(() => null);
    await pool.query('UPDATE araclar SET guncel_calisma_saati = $1 WHERE arac_id = $2', [smhVeh.guncel_calisma_saati, smhVeh.arac_id]).catch(() => null);
    for (const s of anomSnap) {
      await pool.query(
        'UPDATE yakit_anomalileri SET durum = $1, inceleyen_user_id = $2, inceleme_notu = $3, inceleme_tarihi = $4 WHERE anomali_id = $5',
        [s.durum, s.inceleyen_user_id, s.inceleme_notu, s.inceleme_tarihi, s.anomali_id]
      ).catch(() => null);
    }
  }
}
