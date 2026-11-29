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

const setNativeSelect = (sel, val) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return false;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(val)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;

const pressEscape = (tab) =>
  tab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);

export async function runEvre2P9Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();

  // 1) Canlı PG16 şema mührü (014 uygulandı, 8 sütun = 0, toplam = 241 sütun / 21 tablo)
  const pgAudit = (await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM schema_migrations WHERE version = '014_evre2_prune_unused_columns') AS mig014,
      (SELECT COUNT(*)::int FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS tables,
      (SELECT COUNT(*)::int FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped) AS cols,
      (SELECT COUNT(*)::int FROM information_schema.columns WHERE table_schema = 'public'
       AND (table_name, column_name) IN (
         ('araclar', 'kullanici_id'), ('araclar', 'triger_degisim_km'),
         ('ref_markalar', 'kategori_id'), ('ref_markalar', 'logo_url'),
         ('ref_arac_varyantlari', 'uretim_yili_baslangic'), ('ref_arac_varyantlari', 'uretim_yili_bitis'),
         ('bakimlar', 'belge_url'), ('yakitlar', 'belge_url')
       )) AS dropped_cols
  `)).rows[0];
  assert.deepEqual(pgAudit, { mig014: 1, tables: 21, cols: 241, dropped_cols: 0 });

  const tab = await browser.openIsolatedPage();
  try {
    await tab.send('Page.navigate', { url: `${feOrigin}/login` });
    await tab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="live-load-error"]'))`), false);

    // 2) 01 FİLO -> + YENİ VARLIK 4 kademeli katalog (Kategori -> Marka -> Model -> Varyant) canlı PG16 sorgusu
    await clickRailTab(tab, '01', '/app/filo');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-open-asset-create"]'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-asset-create"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelectorAll('[data-testid="select-asset-kategori"] option').length > 1`);

    const katVal = await tab.evalJs(`(() => {
      const opts = [...document.querySelectorAll('[data-testid="select-asset-kategori"] option')];
      return (opts.find((o) => o.textContent.includes('Otomobil') || o.textContent.includes('Ticari')) || opts[1])?.value || '';
    })()`);
    await tab.evalJs(setNativeSelect('[data-testid="select-asset-kategori"]', katVal));
    await tab.waitFor(`document.querySelectorAll('[data-testid="select-asset-marka"] option').length > 1`);

    const markaVal = await tab.evalJs(`document.querySelectorAll('[data-testid="select-asset-marka"] option')[1]?.value || ''`);
    await tab.evalJs(setNativeSelect('[data-testid="select-asset-marka"]', markaVal));
    await tab.waitFor(`document.querySelectorAll('[data-testid="select-asset-model"] option').length > 1`);

    const modelVal = await tab.evalJs(`document.querySelectorAll('[data-testid="select-asset-model"] option')[1]?.value || ''`);
    await tab.evalJs(setNativeSelect('[data-testid="select-asset-model"]', modelVal));
    await tab.waitFor(`document.querySelectorAll('[data-testid="select-asset-varyant"] option').length > 1`);

    const varyantVal = await tab.evalJs(`document.querySelectorAll('[data-testid="select-asset-varyant"] option')[1]?.value || ''`);
    await tab.evalJs(setNativeSelect('[data-testid="select-asset-varyant"]', varyantVal));
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="input-asset-marka"]')?.value && document.querySelector('[data-testid="input-asset-model"]')?.value)`), true);

    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-asset-create"]')`);

    // 3) VehicleDossier (34 TRS 101) tüm sekmeler + Belge Kasası imzalı URL + F5 kalıcılığı (0 hata)
    const verifyDossierTabs = async () => {
      await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 TRS 101')).click(); return true; })()`);
      await tab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '34 TRS 101'`);
      for (const label of ['Yakıt kayıtları', 'Bakım kayıtları', 'Parça ömrü', 'Zimmet / Hasar', 'Belge kasası']) {
        await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes(${JSON.stringify(label)})).click(); return true; })()`);
        await tab.waitFor(`!document.querySelector('[data-testid="dossier-history-error"]')`);
      }
      await tab.waitFor(`Boolean(document.querySelector('[data-testid="vault-doc-list"] button'))`);
      await tab.evalJs(`(() => { document.querySelector('[data-testid="vault-doc-list"] button').click(); return true; })()`);
      await tab.waitFor(`Boolean(document.querySelector('[data-testid="vault-signed-panel"] .dx-sig__url'))`);
      const signedStatus = await tab.evalJs(`fetch(document.querySelector('[data-testid="vault-signed-panel"] .dx-sig__url').textContent).then((r) => r.status)`);
      assert.equal(signedStatus, 200);
      await pressEscape(tab);
      await tab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);
    };

    await verifyDossierTabs();
    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="live-load-error"]'))`), false);
    await verifyDossierTabs();
    assert.equal(tab.pageErrors.length + tab.consoleErrors.length, 0);

    return {
      scenariosPassed: 3,
      migration014Cols241: true,
      fourLevelCatalogClean: true,
      dossierAllTabsAndVaultF5Clean: true,
    };
  } finally {
    await tab.close().catch(() => null);
  }
}
