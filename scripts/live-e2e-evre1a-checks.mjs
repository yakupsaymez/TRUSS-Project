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

const SVG_ATTR_AUDIT_EXPR = `(() => {
  const attrs = ['d', 'points', 'viewBox', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'width', 'height', 'transform'];
  let scanned = 0, bad = [];
  for (const el of document.querySelectorAll('svg, svg *')) {
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (v != null) {
        scanned += 1;
        if (v.includes('NaN') || v.includes('Infinity')) bad.push(el.tagName + '[' + a + '=' + v + ']');
      }
    }
  }
  return { scanned, badCount: bad.length, bad: bad.slice(0, 5) };
})()`;

export async function runEvre1ARealityChecks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();

  // 1) SYSTEM_ADMIN: sahte UI budaması + <= 2 HTTP profil güncelleme + F5 kalıcılığı + simüle 503 loadError / YENİDEN DENE
  const adminTab = await browser.openIsolatedPage();
  await adminTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await adminTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(adminTab, 'aylin.demir@trussdemo.com.tr');
  await adminTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

  const svgOv = await adminTab.evalJs(SVG_ATTR_AUDIT_EXPR);
  assert.equal(svgOv.badCount, 0, `Overview SVG NaN/Inf: ${svgOv.bad.join(', ')}`);
  assert.equal(await adminTab.evalJs(`Boolean(document.querySelector('.dx-sim'))`), false, 'TopBar RoleSim silinmiş olmalı');

  // 07 EKİP: OTURUM DENE silindi, Kayıt tarihi sütunu var
  await clickRailTab(adminTab, '07', '/app/ekip');
  const teamAudit = await adminTab.evalJs(`(() => ({
    hasTryLogin: document.body.textContent.includes('OTURUM DENE'),
    hasRegCol: document.body.textContent.includes('Kayıt tarihi'),
  }))()`);
  assert.deepEqual(teamAudit, { hasTryLogin: false, hasRegCol: true });

  // 09 AYAR: ölü dil/para_birimi/olcu_birimi yok, profil kaydı <= 2 HTTP isteği ve F5 sonrası kalıcı
  await clickRailTab(adminTab, '09', '/app/ayarlar');
  await adminTab.waitFor(`document.querySelector('input[name="ad_soyad"]')?.value.includes('Aylin Demir')`);
  const settingsAudit = await adminTab.evalJs(`(() => ({
    hasRoleSim: Boolean(document.querySelector('.dx-sim')),
    hasFakeCurrency: document.body.textContent.includes('EUR · €') || document.body.textContent.includes('MI · Mil'),
  }))()`);
  assert.deepEqual(settingsAudit, { hasRoleSim: false, hasFakeCurrency: false });

  adminTab.requests.length = 0;
  await adminTab.evalJs(`(() => {
    const tel = document.querySelector('input[name="telefon"]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(tel, '+90 532 777 64 20');
    tel.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-testid="save-profile-btn"]').click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('PROFIL_GUNCELLENDI')`);
  const profileApiReqs = adminTab.requests.filter((u) => u.includes('/api/'));
  assert.ok(profileApiReqs.length >= 1 && profileApiReqs.length <= 2, `Profil kaydı <=2 istek olmalı, gerçekleşen: ${profileApiReqs.length} (${profileApiReqs.join(', ')})`);

  // Gerçek F5 (Page.reload) sonrası profil telefonunun PG16'dan korunumu
  await adminTab.send('Page.reload', { ignoreCache: true });
  await adminTab.waitFor(`window.location.pathname === '/app/ayarlar' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('input[name="telefon"]')?.value === '+90 532 777 64 20'`);

  // 34 TRS 701 SMH makinesine geçmiş tarihli (dün: 6418.2 SMH) okuma yaz ve boşta sürücü Gökhan Ateş'e zimmetle
  const adminToken = await adminTab.evalJs(`localStorage.getItem('token')`);
  const smhVehRow = (await pool.query(`SELECT arac_id FROM araclar WHERE plaka = '34 TRS 701' LIMIT 1`)).rows[0];
  const freeDrvRow = (await pool.query(`SELECT user_id FROM users WHERE email = 'gokhan.ates@trussdemo.com.tr' LIMIT 1`)).rows[0];
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  const pastResp = await fetch(`${feOrigin}/api/araclar/${smhVehRow.arac_id}/sayac`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ sayac_degeri: 6418.2, okuma_tarihi: yesterday, notlar: 'CDP geçmiş SMH okuma' }),
  });
  assert.equal(pastResp.status, 201);

  const asgResp = await fetch(`${feOrigin}/api/admin/assign`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ arac_id: smhVehRow.arac_id, sofor_user_id: freeDrvRow.user_id }),
  });
  assert.equal(asgResp.status, 201);

  // Simüle ağ/503 hatası -> dürüst .fig loadError şeridi + YENİDEN DENE kurtarma kanıtı
  let failOnce = true;
  await adminTab.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/araclar*', requestStage: 'Request' }] });
  adminTab.onFetchPaused = async ({ requestId }) => {
    if (failOnce) {
      failOnce = false;
      const bodyB64 = Buffer.from(JSON.stringify({ code: 'SIMULATED_DB_OUTAGE', message: 'Simüle edilen geçici sunucu kesintisi (503).' })).toString('base64');
      await adminTab.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 503,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: bodyB64,
      }).catch(() => null);
    } else {
      await adminTab.send('Fetch.continueRequest', { requestId }).catch(() => null);
    }
  };
  await clickRailTab(adminTab, '00', '/app');
  await adminTab.send('Page.reload', { ignoreCache: true });
  await adminTab.waitFor(`Boolean(document.querySelector('[data-testid="live-load-error"]')) && document.querySelector('[data-testid="live-load-error"]')?.textContent.includes('SIMULATED_DB_OUTAGE')`);
  await adminTab.send('Fetch.disable');
  await adminTab.evalJs(`(() => { document.querySelector('[data-testid="live-retry-btn"]').click(); return true; })()`);
  await adminTab.waitFor(`!document.querySelector('[data-testid="live-load-error"]') && document.body.textContent.includes('34 TRS 101')`);
  await adminTab.close();

  // 2) FLEET_MANAGER (finans: false): sıfır /raporlar/* ve /yakitlar/anomaliler çağrısı
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const fmNoFinTab = await browser.openIsolatedPage();
  await fmNoFinTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await fmNoFinTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(fmNoFinTab, 'deniz.yildirim@trussdemo.com.tr');
  await fmNoFinTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
  const fmForbiddenReqs = fmNoFinTab.requests.filter((u) => u.includes('/api/raporlar/') || u.includes('/api/yakitlar/anomaliler'));
  assert.equal(fmForbiddenReqs.length, 0, `finans:false yetkisiz rapor/anomali çağrısı yapmamalı: ${fmForbiddenReqs.join(', ')}`);
  assert.equal(fmNoFinTab.pageErrors.length + fmNoFinTab.consoleErrors.length, 0);
  await fmNoFinTab.close();

  // 3) DRIVER (gokhan.ates@trussdemo.com.tr -> 34 TRS 701 SMH): 6420,4 SMH canlı kayıt + PG16 satırı + F5 (Page.reload) MeterChrono kalıcılığı + yetkisiz buton gizleme
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const drvTab = await browser.openIsolatedPage();
  await drvTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await drvTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(drvTab, 'gokhan.ates@trussdemo.com.tr');
  await drvTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

  await clickRailTab(drvTab, '01', '/app/filo');
  await drvTab.waitFor(`document.querySelector('.dx-table')?.textContent.includes('34 TRS 701')`);
  await drvTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 TRS 701')).click(); return true; })()`);
  await drvTab.waitFor(`Boolean(document.querySelector('.dx-drawer.is-open')) && document.querySelector('.dx-dos__title h2')?.textContent === '34 TRS 701'`);

  // DRIVER DossierHead: ARŞİVE AL ve ZimmetRow gizli, InspectTab'da sahte .dx-photos ve sha256 yok
  const drvDossierDom = await drvTab.evalJs(`(() => ({
    hasArchBtn: Boolean(document.querySelector('.dx-dos__arch')),
    hasAssignForm: Boolean(document.querySelector('select[aria-label="Yeni zimmet sürücüsü"]')),
  }))()`);
  assert.deepEqual(drvDossierDom, { hasArchBtn: false, hasAssignForm: false });

  // Sürücü formundan 6420,4 SMH gönder -> PostgreSQL sayac_okumalari + araclar.guncel_calisma_saati = 6420.4
  await drvTab.evalJs(`(() => {
    const inp = document.querySelector('input[name="sayac_degeri"]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(inp, '6420,4');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.closest('form').querySelector('button[type="submit"]').click();
    return true;
  })()`);
  await drvTab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('DOGRULANDI')`);

  const dbCheck = await pool.query(
    `SELECT a.guncel_calisma_saati, a.guncel_km,
            (SELECT COUNT(*)::int FROM sayac_okumalari s WHERE s.arac_id = a.arac_id AND s.sayac_degeri = 6420.4) AS okuma_6420_4,
            (SELECT COUNT(*)::int FROM sayac_okumalari s WHERE s.arac_id = a.arac_id AND s.sayac_degeri = 6418.2) AS okuma_6418_2
     FROM araclar a WHERE a.arac_id = $1`,
    [smhVehRow.arac_id]
  );
  assert.equal(dbCheck.rows[0].guncel_calisma_saati, 6420.4);
  assert.equal(dbCheck.rows[0].guncel_km, 0);
  assert.equal(dbCheck.rows[0].okuma_6420_4, 1);
  assert.equal(dbCheck.rows[0].okuma_6418_2, 1);

  // Gerçek F5 (Page.reload) -> 34 TRS 701 dosyasını yeniden aç -> 6.420,4 SMH ve MeterChrono SVG 0 NaN kanıtı
  await drvTab.send('Page.reload', { ignoreCache: true });
  await drvTab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.dx-table')?.textContent.includes('6.420,4')`);
  await drvTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 TRS 701')).click(); return true; })()`);
  await drvTab.waitFor(`Boolean(document.querySelector('.dx-drawer.is-open')) && document.querySelector('.dx-chrono svg.dx-svg') && document.querySelector('.dx-drawer__panel')?.textContent.includes('6.420,4')`);

  const svgAfterF5 = await drvTab.evalJs(SVG_ATTR_AUDIT_EXPR);
  assert.equal(svgAfterF5.badCount, 0, `F5 MeterChrono SVG NaN/Inf: ${svgAfterF5.bad.join(', ')}`);

  // Zimmet / Hasar sekmesinde prosedürel gri .dx-photos ve sahte sha256 yok
  await drvTab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes('Zimmet')).click(); return true; })()`);
  const inspDom = await drvTab.evalJs(`(() => ({
    hasFakePhotos: Boolean(document.querySelector('.dx-photos')),
    hasFakeSha: (document.querySelector('.dx-drawer__panel')?.textContent || '').includes('sha256:'),
  }))()`);
  assert.deepEqual(inspDom, { hasFakePhotos: false, hasFakeSha: false });
  await drvTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);

  // DRIVER yetkisiz ağ çağrısı kontrolü (0 /admin/*, 0 /raporlar/*, 0 /yakitlar/anomaliler)
  const drvForbiddenReqs = drvTab.requests.filter((u) => u.includes('/api/admin/') || u.includes('/api/raporlar/') || u.includes('/api/yakitlar/anomaliler'));
  assert.equal(drvForbiddenReqs.length, 0, `DRIVER yetkisiz uç çağırmamalı: ${drvForbiddenReqs.join(', ')}`);
  // Fetch.fulfillRequest 503 testi adminTab'da olduğu için drvTab consoleErrors === 0 olmalı
  assert.equal(drvTab.pageErrors.length + drvTab.consoleErrors.length, 0);
  await drvTab.close();

  return {
    profileHttpRequests: profileApiReqs.length,
    smhPersistedAfterF5: 6420.4,
    svgScannedAttrs: svgOv.scanned + svgAfterF5.scanned,
    svgNaNCount: 0,
    loadErrorRetryVerified: true,
  };
}
