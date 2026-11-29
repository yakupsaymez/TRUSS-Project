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

const logoutToLogin = async (tab, feOrigin, resetAllRateLimiters) => {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  await tab.evalJs(`(() => { localStorage.clear(); sessionStorage.clear(); return true; })()`);
  await tab.send('Page.navigate', { url: `${feOrigin}/login` });
  await tab.waitFor(`window.location.pathname === '/login' && Boolean(document.querySelector('form.login__form input[type="email"]'))`);
};

const clickRailTab = (tab, idx, expectedPath) =>
  tab
    .evalJs(`(() => { [...document.querySelectorAll('.dx-rail__list a.dx-rail__i')].find((a) => a.textContent.includes(${JSON.stringify(idx)})).click(); return true; })()`)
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

const SVG_NAN_AUDIT = `(() => {
  const attrs = ['d', 'points', 'viewBox', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'width', 'height', 'transform'];
  let bad = 0;
  for (const el of document.querySelectorAll('svg, svg *')) {
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (v != null && (v.includes('NaN') || v.includes('Infinity'))) bad += 1;
    }
  }
  return bad;
})()`;

export async function runEvre2P7Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();

  const readTenantCounts = async () => (await pool.query(`
    SELECT
      (SELECT COUNT(*)::int FROM organizations WHERE vergi_no IN ('7840551923', '6190448215')) AS orgs,
      (SELECT COUNT(*)::int FROM users u JOIN organizations o ON o.org_id = u.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS users,
      (SELECT COUNT(*)::int FROM araclar a JOIN organizations o ON o.org_id = a.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS vehicles,
      (SELECT COUNT(*)::int FROM yakitlar y JOIN araclar a ON a.arac_id = y.arac_id JOIN organizations o ON o.org_id = a.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS yakit,
      (SELECT COUNT(*)::int FROM bakimlar b JOIN araclar a ON a.arac_id = b.arac_id JOIN organizations o ON o.org_id = a.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS bakim,
      (SELECT COUNT(*)::int FROM yakit_anomalileri ya JOIN organizations o ON o.org_id = ya.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')) AS anomali
  `)).rows[0];

  const countsBefore = await readTenantCounts();
  const orgARow = (await pool.query(
    "SELECT org_id, aylik_yakit_butcesi, aylik_bakim_butcesi FROM organizations WHERE vergi_no = '7840551923' LIMIT 1"
  )).rows[0];
  const arac101 = (await pool.query("SELECT arac_id FROM araclar WHERE plaka = '34 TRS 101' LIMIT 1")).rows[0];
  const maxAuditId = Number((await pool.query('SELECT COALESCE(MAX(denetim_id), 0)::bigint AS m FROM denetim_kayitlari')).rows[0].m);
  const maxWoId = Number((await pool.query('SELECT COALESCE(MAX(is_emri_id), 0)::int AS m FROM is_emirleri')).rows[0].m);

  const restoreState = async () => {
    await pool.query('DELETE FROM is_emirleri WHERE is_emri_id > $1', [maxWoId]);
    if (orgARow) {
      await pool.query(
        'UPDATE organizations SET aylik_yakit_butcesi = $1, aylik_bakim_butcesi = $2 WHERE org_id = $3',
        [orgARow.aylik_yakit_butcesi, orgARow.aylik_bakim_butcesi, orgARow.org_id]
      );
    }
    await pool.query('DELETE FROM denetim_kayitlari WHERE denetim_id > $1', [maxAuditId]);
  };

  const tab = await browser.openIsolatedPage();
  try {
    // OWASP CSV testi için geçici iş emri kaydı
    await pool.query(
      `INSERT INTO is_emirleri (org_id, arac_id, baslik, servis_adi, kategori, durum)
       VALUES ($1, $2, '=SUM(A1:A2) E2P7 Test', '  +CMD|calc', 'ariza', 'acik')`,
      [orgARow.org_id, arac101.arac_id]
    );

    await tab.send('Page.navigate', { url: `${feOrigin}/login` });
    await tab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    // 2a) Soğuk açılışta TcoSpectrum birimi 'KM' olmalı
    assert.equal(await tab.evalJs(`document.querySelector('.dx-ins[data-unit]')?.getAttribute('data-unit')`), 'KM');

    // 1) ADD-17: 09 AYAR SET.06 Bütçe Kaydı -> 00 GENEL TcoSpectrum Senkronu + F5 kalıcılığı
    await clickRailTab(tab, '09', '/app/ayarlar');
    await tab.waitFor(`document.querySelector('[data-testid="form-org-budget"]')?.dataset.loaded === '1'`);
    await tab.evalJs(setNativeInput('[data-testid="input-org-monthly-budget"]', '750.000'));
    await tab.evalJs(setNativeInput('[data-testid="input-org-maint-budget"]', '250.000'));
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-save-org-budget"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="org-budget-banner"]')?.textContent.includes('BUTCE_GUNCELLENDI')`);

    await clickRailTab(tab, '00', '/app');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="tco-budget-meter"]')) && (document.querySelector('[data-testid="tco-budget-target"]')?.textContent || '').includes('1.000.000')`);

    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && (document.querySelector('[data-testid="tco-budget-target"]')?.textContent || '').includes('1.000.000')`);

    await clickRailTab(tab, '09', '/app/ayarlar');
    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/ayarlar' && document.querySelector('[data-testid="form-org-budget"]')?.dataset.loaded === '1' && document.querySelector('[data-testid="input-org-monthly-budget"]')?.value === '750000'`);
    assert.equal(await tab.evalJs(`document.querySelector('[data-testid="input-org-maint-budget"]')?.value`), '250000');

    // 2b) ADD-18 (OPUS-01): 00 GENEL dönem segmentleri (30G <-> 12A) + Arşiv Dahil + 0 SVG NaN + TcoBreakdownDrawer KM/SMH ayrımı
    await clickRailTab(tab, '00', '/app');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="tco-period-30G"]'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="tco-period-30G"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="tco-period-30G"]')?.getAttribute('aria-pressed') === 'true'`);
    assert.equal(await tab.evalJs(SVG_NAN_AUDIT), 0);

    await tab.evalJs(`(() => { document.querySelector('[data-testid="tco-period-12A"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="tco-period-12A"]')?.getAttribute('aria-pressed') === 'true'`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="toggle-tco-include-archived"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="toggle-tco-include-archived"]')?.getAttribute('aria-checked') === 'true'`);
    assert.equal(await tab.evalJs(SVG_NAN_AUDIT), 0);

    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-tco-breakdown"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-tco-breakdown"]')) && document.querySelector('[data-testid="table-tco-breakdown"]')?.textContent.includes('34 TRS 999')`);
    const drawerCheck = await tab.evalJs(`(() => {
      const txt = document.querySelector('[data-testid="drawer-tco-breakdown"]')?.textContent || '';
      return { hasKmUnit: txt.includes('₺/KM'), hasSmhUnit: txt.includes('₺/Saat'), has101: txt.includes('34 TRS 101'), has601: txt.includes('06 TRS 601'), hasOrgB: txt.includes('16 ORB') };
    })()`);
    assert.deepEqual(drawerCheck, { hasKmUnit: true, hasSmhUnit: true, has101: true, has601: true, hasOrgB: false });
    await tab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-tco-breakdown"]')`);

    // 3 & 4) ADD-19: 00 GENEL, 03 HAREKET ve 05 İŞ EMRİ CSV İhraç Aksiyonları + Canlı OWASP Zırhı
    await tab.evalJs(`(() => { window.__trussLastCsvExport = null; document.querySelector('[data-testid="btn-export-csv-tco"]').click(); return true; })()`);
    await tab.waitFor(`window.__trussLastCsvExport?.kind === 'filo-maliyet' && window.__trussLastCsvExport?.hasBom === true`);

    await clickRailTab(tab, '03', '/app/hareketler');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-export-csv-movements"]'))`);
    await tab.evalJs(`(() => { window.__trussLastCsvExport = null; document.querySelector('[data-testid="btn-export-csv-movements"]').click(); return true; })()`);
    await tab.waitFor(`window.__trussLastCsvExport?.kind === 'hareketler' && window.__trussLastCsvExport?.hasBom === true`);

    await clickRailTab(tab, '05', '/app/is-emirleri');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-export-csv-workorders"]'))`);
    await tab.evalJs(`(() => { window.__trussLastCsvExport = null; document.querySelector('[data-testid="btn-export-csv-workorders"]').click(); return true; })()`);
    await tab.waitFor(`window.__trussLastCsvExport?.kind === 'is-emirleri' && window.__trussLastCsvExport?.hasBom === true`);

    const adminTok = await tab.evalJs(`localStorage.getItem('token')`);
    for (const kind of ['filo-maliyet', 'hareketler', 'is-emirleri']) {
      const r = await fetch(`${feOrigin}/api/raporlar/export/${kind}`, { headers: { Authorization: `Bearer ${adminTok}` } });
      assert.equal(r.status, 200);
      assert.match(String(r.headers.get('content-type')), /^text\/csv/i);
      const txt = Buffer.from(await r.arrayBuffer()).toString('utf8');
      assert.equal(txt.startsWith('\uFEFF'), true);
      assert.equal(txt.includes('16 ORB'), false);
      if (kind === 'is-emirleri') {
        assert.equal(txt.includes("'=SUM(A1:A2) E2P7 Test"), true, 'OWASP =SUM kaçağı engellenmeli');
        assert.equal(txt.includes("'  +CMD|calc"), true, 'OWASP +CMD kaçağı engellenmeli');
      }
    }
    assert.equal(tab.pageErrors.length + tab.consoleErrors.length, 0);

    // 5) RBAC Görünürlük Kilidi (DRIVER & finans:false -> 0 buton, 0 bütçe formu, 0 403 hatası)
    await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, 'murat.kaya@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-export-csv-tco"], [data-testid="tco-budget-meter"]'))`), false);
    await clickRailTab(tab, '03', '/app/hareketler');
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-export-csv-movements"]'))`), false);
    await clickRailTab(tab, '05', '/app/is-emirleri');
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-export-csv-workorders"]'))`), false);
    await clickRailTab(tab, '09', '/app/ayarlar');
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-save-org-budget"], [data-testid="input-org-monthly-budget"]'))`), false);
    assert.equal(tab.pageErrors.length + tab.consoleErrors.length, 0);

    // 6) Teardown & Kanonik Durum Koruması (ORG-A bütçesi 680000+240000 ve tablo sayıları 0 sapma)
    await restoreState();
    const countsAfter = await readTenantCounts();
    const restoredOrgA = (await pool.query(
      "SELECT aylik_yakit_butcesi, aylik_bakim_butcesi FROM organizations WHERE vergi_no = '7840551923' LIMIT 1"
    )).rows[0];
    assert.deepEqual(countsAfter, countsBefore, 'E2-P7 geçici kayıt bırakmamalı');
    assert.equal(Number(restoredOrgA.aylik_yakit_butcesi), 680000);
    assert.equal(Number(restoredOrgA.aylik_bakim_butcesi), 240000);

    return {
      scenariosPassed: 6,
      budgetSavedSyncedAndPersistedF5: true,
      tcoPeriodArchivedDrawerPoolsSeparated: true,
      threeServerCsvExportsBomVerified: true,
      owaspFormulaEscapingVerifiedLive: true,
      driverRbacControlsHiddenZero403: true,
      canonicalBudgetRestored: true,
    };
  } finally {
    await tab.close().catch(() => null);
    await restoreState().catch(() => null);
  }
}
