import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  todayTR,
  addDaysISO,
  submitLoginCreds,
  clickTopbarLogout,
  forceClearToLogin,
  clickRailTab,
  setNativeInput,
  pressEscape,
} from './live-e2e-evre3-helpers.mjs';

export async function runEvre3LifecycleChecks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const tmpJpgPath = path.join(os.tmpdir(), `truss-e3-lifecycle-${Date.now()}.jpg`);
  fs.writeFileSync(tmpJpgPath, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]));

  const maxIds = (await pool.query(`SELECT
    COALESCE((SELECT MAX(arac_id) FROM araclar), 0)::int AS arac,
    COALESCE((SELECT MAX(parca_id) FROM parca_takip), 0)::int AS parca,
    COALESCE((SELECT MAX(atama_id) FROM arac_sofor_atamalari), 0)::int AS atama,
    COALESCE((SELECT MAX(muayene_id) FROM zimmet_muayeneleri), 0)::int AS zm,
    COALESCE((SELECT MAX(belge_id) FROM belge_kasasi), 0)::int AS bk,
    COALESCE((SELECT MAX(is_emri_id) FROM is_emirleri), 0)::int AS wo,
    COALESCE((SELECT MAX(bakim_id) FROM bakimlar), 0)::int AS bkm,
    COALESCE((SELECT MAX(okuma_id) FROM sayac_okumalari), 0)::int AS okm,
    COALESCE((SELECT MAX(bildirim_id) FROM bildirim_olaylari), 0)::int AS bld,
    COALESCE((SELECT MAX(denetim_id) FROM denetim_kayitlari), 0)::bigint AS aud`)).rows[0];
  const origAdminTel = (await pool.query("SELECT telefon FROM users WHERE email = 'aylin.demir@trussdemo.com.tr'")).rows[0]?.telefon;

  const cleanupLifecycle = async () => {
    await pool.query('UPDATE zimmet_muayeneleri SET olusmus_is_emri_id = NULL WHERE muayene_id > $1', [maxIds.zm]).catch(() => null);
    await pool.query('UPDATE is_emirleri SET olusulan_bakim_id = NULL WHERE is_emri_id > $1', [maxIds.wo]).catch(() => null);
    await pool.query('DELETE FROM belge_kasasi WHERE belge_id > $1', [maxIds.bk]).catch(() => null);
    await pool.query('DELETE FROM zimmet_muayeneleri WHERE muayene_id > $1', [maxIds.zm]).catch(() => null);
    await pool.query('DELETE FROM arac_sofor_atamalari WHERE atama_id > $1', [maxIds.atama]).catch(() => null);
    await pool.query('DELETE FROM is_emirleri WHERE is_emri_id > $1', [maxIds.wo]).catch(() => null);
    await pool.query('DELETE FROM bakimlar WHERE bakim_id > $1', [maxIds.bkm]).catch(() => null);
    await pool.query('DELETE FROM sayac_okumalari WHERE okuma_id > $1', [maxIds.okm]).catch(() => null);
    await pool.query('DELETE FROM parca_takip WHERE parca_id > $1', [maxIds.parca]).catch(() => null);
    await pool.query('DELETE FROM araclar WHERE arac_id > $1', [maxIds.arac]).catch(() => null);
    await pool.query('DELETE FROM bildirim_olaylari WHERE bildirim_id > $1', [maxIds.bld]).catch(() => null);
    await pool.query('DELETE FROM denetim_kayitlari WHERE denetim_id > $1', [maxIds.aud]).catch(() => null);
    await pool.query("UPDATE users SET telefon = $1 WHERE email = 'aylin.demir@trussdemo.com.tr'", [origAdminTel]).catch(() => null);
  };

  const tab = await browser.openIsolatedPage('e3-lifecycle');
  try {
    const today = todayTR();
    // 1) SYSTEM_ADMIN: Yeni varlık ekle (AssetCreateDrawer -> 34 E3LC 301) + şoföre zimmetle (Gökhan Ateş)
    await forceClearToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    await clickRailTab(tab, '01', '/app/filo');
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-asset-create"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelectorAll('[data-testid="select-asset-kategori"] option').length > 1`);
    const katId = await tab.evalJs(`(() => {
      const opts = [...document.querySelectorAll('[data-testid="select-asset-kategori"] option')];
      return (opts.find((o) => o.textContent.includes('Ticari') || o.textContent.includes('Otomobil')) || opts[1])?.value || '';
    })()`);
    await tab.evalJs(setNativeInput('[data-testid="select-asset-kategori"]', katId));
    await tab.waitFor(`document.querySelectorAll('[data-testid="select-asset-marka"] option').length > 1`);
    const mkId = await tab.evalJs(`document.querySelectorAll('[data-testid="select-asset-marka"] option')[1]?.value || ''`);
    await tab.evalJs(setNativeInput('[data-testid="select-asset-marka"]', mkId));
    await tab.waitFor(`document.querySelectorAll('[data-testid="select-asset-model"] option').length > 1`);
    const mdId = await tab.evalJs(`document.querySelectorAll('[data-testid="select-asset-model"] option')[1]?.value || ''`);
    await tab.evalJs(setNativeInput('[data-testid="select-asset-model"]', mdId));
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="input-asset-model"]')?.value)`);

    await tab.evalJs(setNativeInput('[data-testid="input-asset-plaka"]', '34 e3lc 301'));
    await tab.evalJs(setNativeInput('[data-testid="input-asset-meter"]', '12000'));
    await tab.evalJs(setNativeInput('[data-testid="input-asset-muayene"]', addDaysISO(today, 30)));
    await tab.evalJs(setNativeInput('[data-testid="input-asset-sigorta"]', addDaysISO(today, 45)));
    await tab.evalJs(setNativeInput('[data-testid="input-asset-kasko"]', addDaysISO(today, 60)));
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-asset-create"]').click(); return true; })()`);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-asset-create"]') && document.querySelector('.dx-table')?.textContent.includes('34 E3LC 301')`);

    await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 E3LC 301')).click(); return true; })()`);
    await tab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '34 E3LC 301' && Boolean(document.querySelector('select[aria-label="Yeni zimmet sürücüsü"]'))`);
    await tab.evalJs(`(() => {
      const sel = document.querySelector('select[aria-label="Yeni zimmet sürücüsü"]');
      const opt = [...sel.options].find((o) => o.textContent.includes('Gökhan Ateş'));
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, opt.value);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      sel.closest('form').querySelector('button[type="submit"]').click();
      return true;
    })()`);
    await tab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('ZIMMET_DEVREDILDI')`);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);

    // 2) DRIVER (gokhan.ates): Konum güncelle (LocationUpdateDrawer) + kusurlu 8-bölge muayene & kasa fotoğrafı (InspectionComposerDrawer) -> otomatik kusur iş emri
    await clickTopbarLogout(tab, resetAllRateLimiters);
    await submitLoginCreds(tab, 'gokhan.ates@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && (document.querySelector('[data-testid="driver-field-cockpit"]')?.textContent || '').includes('34 E3LC 301')`);

    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-cockpit-location"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-location-update"]'))`);
    await tab.evalJs(setNativeInput('[data-testid="input-loc-lat"]', '40.8124'));
    await tab.evalJs(setNativeInput('[data-testid="input-loc-lng"]', '29.4412'));
    await tab.evalJs(setNativeInput('[data-testid="input-loc-label"]', 'Tuzla E3 Lojistik Sahası'));
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-location"]').click(); return true; })()`);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-location-update"]') && (document.querySelector('[data-testid="driver-field-cockpit"]')?.textContent || '').includes('Tuzla E3 Lojistik Sahası')`);

    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-cockpit-inspect"]'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-cockpit-inspect"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-inspection-composer"]'))`);
    await tab.evalJs(setNativeInput('[data-testid="input-inspect-meter"]', '12150'));
    await tab.evalJs(`(() => {
      document.querySelector('[data-testid="chk-inspect-item-fren_durumu"] button[data-state-val="KRITIK"]').click();
      document.querySelector('[data-testid="chk-inspect-item-lastik_durumu"] button[data-state-val="KUSURLU"]').click();
      return true;
    })()`);
    assert.equal(await tab.evalJs(`document.querySelector('[data-testid="chk-inspect-auto-wo"]')?.checked`), true);
    await tab.evalJs(setNativeInput('[data-testid="input-inspect-notes"]', 'E3-P3 çapraz yaşam döngüsü fren & lastik kusuru'));

    await tab.send('DOM.enable');
    const { result: photoInp } = await tab.send('Runtime.evaluate', { expression: `document.querySelector('[data-testid="input-inspect-photo"]')` });
    await tab.send('DOM.setFileInputFiles', { objectId: photoInp.objectId, files: [tmpJpgPath] });
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-inspection"]').click(); return true; })()`);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-inspection-composer"]') && Boolean(document.querySelector('[data-testid="inspect-linked-wo"]')) && Boolean(document.querySelector('[data-testid="link-inspect-photo-erisim"]'))`);
    const photoHttp = await tab.evalJs(`fetch(document.querySelector('[data-testid="link-inspect-photo-erisim"]').getAttribute('href')).then((r) => r.status)`);
    assert.equal(photoHttp, 200);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);

    // 3) SYSTEM_ADMIN: Parça sıfırlamalı WoCompleteDrawer -> TcoSpectrum/TcoBudgetMeter + CSV Uint8Array BOM + ActionCenterDrawer + profileHttpRequests === 1 + AuditTrail + F5
    await clickTopbarLogout(tab, resetAllRateLimiters);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    await clickRailTab(tab, '05', '/app/is-emirleri');
    await tab.waitFor(`document.querySelector('.dx-wolist')?.textContent.includes('34 E3LC 301')`);
    await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-wolist .dx-wo')].find((b) => b.textContent.includes('34 E3LC 301')).click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-open-wo-complete"]'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-wo-complete"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-wo-complete"]')) && document.querySelectorAll('[data-testid="chk-wo-reset-part"]').length >= 1`);

    await tab.evalJs(setNativeInput('[data-testid="input-wo-complete-meter"]', '12250'));
    await tab.evalJs(setNativeInput('[data-testid="input-wo-complete-service"]', 'Gebze E3 Merkez Servis'));
    await tab.evalJs(setNativeInput('[data-testid="input-wo-complete-amount"]', '18500'));
    await tab.evalJs(setNativeInput('[data-testid="input-wo-complete-invoice"]', 'E3-WO-301'));
    await tab.evalJs(`(() => { document.querySelector('[data-testid="chk-wo-reset-part"]').click(); document.querySelector('[data-testid="btn-submit-wo-complete"]').click(); return true; })()`);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-wo-complete"]')`);

    await clickRailTab(tab, '00', '/app');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="tco-budget-meter"]'))`);
    await tab.evalJs(`(() => { window.__trussLastCsvExport = null; document.querySelector('[data-testid="btn-export-csv-tco"]').click(); return true; })()`);
    await tab.waitFor(`window.__trussLastCsvExport?.kind === 'filo-maliyet' && window.__trussLastCsvExport?.hasBom === true`);
    const adminTok = await tab.evalJs(`localStorage.getItem('token')`);
    const csvBytes = new Uint8Array(await (await fetch(`${feOrigin}/api/raporlar/export/filo-maliyet`, { headers: { Authorization: `Bearer ${adminTok}` } })).arrayBuffer());
    assert.deepEqual([csvBytes[0], csvBytes[1], csvBytes[2]], [0xef, 0xbb, 0xbf], 'CSV ilk 3 bayt UTF-8 BOM (0xEF,0xBB,0xBF) olmalı');

    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-action-center"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-action-center"]'))`);
    assert.equal(await tab.evalJs(`(document.querySelector('[data-testid="drawer-action-center"]')?.textContent || '').includes('16 ORB')`), false);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-action-center"]')`);

    await clickRailTab(tab, '09', '/app/ayarlar');
    await tab.waitFor(`document.querySelectorAll('[data-testid="audit-trail-row"]').length >= 3 && Boolean(document.querySelector('[data-testid="save-profile-btn"]'))`);
    tab.requests.length = 0;
    await tab.evalJs(setNativeInput('input[name="telefon"]', '+90 532 303 30 31'));
    await tab.evalJs(`(() => { document.querySelector('[data-testid="save-profile-btn"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('PROFIL_GUNCELLENDI')`);
    const profileHttpRequests = tab.requests.filter((u) => u.includes('/api/')).length;
    assert.equal(profileHttpRequests, 1, `profileHttpRequests === 1 olmalı, gerçekleşen: ${profileHttpRequests}`);

    await tab.evalJs(setNativeInput('[data-testid="input-audit-search"]', '34 E3LC 301'));
    await tab.waitFor(`document.querySelectorAll('[data-testid="audit-trail-row"]').length >= 2`);

    // 4) Page.reload (F5) ile %100 PG16 kalıcılık kanıtı
    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/ayarlar' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('input[name="telefon"]')?.value === '+90 532 303 30 31'`);
    await clickRailTab(tab, '01', '/app/filo');
    await tab.waitFor(`(document.querySelector('.dx-table')?.textContent || '').includes('34 E3LC 301') && (document.querySelector('.dx-table')?.textContent || '').includes('12.250')`);

    const dbVerify = (await pool.query(`
      SELECT a.guncel_km::int AS km,
        (SELECT COUNT(*)::int FROM parca_takip p WHERE p.arac_id = a.arac_id AND p.son_degisim_km = 12250) AS reset_parts,
        (SELECT COUNT(*)::int FROM bakimlar b WHERE b.arac_id = a.arac_id AND b.fatura_no = 'E3-WO-301') AS bakim_cnt
      FROM araclar a WHERE a.plaka = '34 E3LC 301'
    `)).rows[0];
    assert.equal(dbVerify.km, 12250);
    assert.ok(dbVerify.reset_parts >= 1);
    assert.equal(dbVerify.bakim_cnt, 1);
    tab.assertZeroErrors('e3-lifecycle');

    return { plate: '34 E3LC 301', finalKm: 12250, csvBomBytes: [0xef, 0xbb, 0xbf], profileHttpRequests, persistedAcrossF5: true };
  } finally {
    fs.rmSync(tmpJpgPath, { force: true });
    await tab.close().catch(() => null);
    await cleanupLifecycle();
  }
}
