import assert from 'node:assert/strict';
import {
  DEMO_PASSWORD,
  submitLoginCreds,
  forceClearToLogin,
  clickRailTab,
  setNativeInput,
  pressEscape,
} from './live-e2e-evre3-helpers.mjs';

const apiLogin = async (feOrigin, email, password = DEMO_PASSWORD) => {
  const r = await fetch(`${feOrigin}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, sifre: password }),
  });
  assert.equal(r.status, 200, `API login failed for ${email}`);
  return (await r.json()).token;
};

export async function runEvre3CollisionChecks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();

  const selinSnap = (await pool.query("SELECT user_id, sifre, token_version, yetkiler FROM users WHERE email = 'selin.aksoy@trussdemo.com.tr'")).rows[0];
  const muratSnap = (await pool.query("SELECT user_id FROM users WHERE email = 'murat.kaya@trussdemo.com.tr'")).rows[0];
  const veh101 = (await pool.query("SELECT arac_id, guncel_km FROM araclar WHERE plaka = '34 TRS 101'")).rows[0];
  const veh404 = (await pool.query("SELECT arac_id, guncel_km FROM araclar WHERE plaka = '35 TRS 404'")).rows[0];
  const origAtama101 = (await pool.query('SELECT atama_id, atanma_tarihi FROM arac_sofor_atamalari WHERE arac_id = $1 AND aktif = TRUE LIMIT 1', [veh101.arac_id])).rows[0];
  const maxAuditId = Number((await pool.query('SELECT COALESCE(MAX(denetim_id), 0)::bigint AS m FROM denetim_kayitlari')).rows[0].m);

  const restoreCollisions = async () => {
    await pool.query('UPDATE users SET sifre = $1, token_version = $2, yetkiler = $3::jsonb WHERE user_id = $4', [
      selinSnap.sifre, selinSnap.token_version, JSON.stringify(selinSnap.yetkiler), selinSnap.user_id,
    ]).catch(() => null);
    await pool.query('UPDATE araclar SET arsivlendi_mi = FALSE, arsiv_tarihi = NULL, arsiv_nedeni = NULL WHERE arac_id = $1', [veh404.arac_id]).catch(() => null);
    if (origAtama101) {
      await pool.query('DELETE FROM arac_sofor_atamalari WHERE arac_id = $1 AND atama_id > $2', [veh101.arac_id, origAtama101.atama_id]).catch(() => null);
      await pool.query('UPDATE arac_sofor_atamalari SET aktif = TRUE, teslim_tarihi = NULL, atanma_tarihi = $1 WHERE atama_id = $2', [
        origAtama101.atanma_tarihi, origAtama101.atama_id,
      ]).catch(() => null);
      await pool.query("UPDATE araclar SET durum = 'AKTIF' WHERE arac_id = $1", [veh101.arac_id]).catch(() => null);
    }
    await pool.query('DELETE FROM denetim_kayitlari WHERE denetim_id > $1', [maxAuditId]).catch(() => null);
  };

  const tab = await browser.openIsolatedPage('e3-collisions');
  try {
    const adminToken = await apiLogin(feOrigin, 'aylin.demir@trussdemo.com.tr');

    // Çarpışma 1: Açık Çekmecede Yetki İptali -> 403 + F5 sonrası yetkisiz aksiyon kalkmış
    await forceClearToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, 'selin.aksoy@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(tab, '03', '/app/hareketler');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-open-fuel-create"]'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-fuel-create"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-fuel-entry"]'))`);
    await tab.evalJs(setNativeInput('[data-testid="select-fuel-vehicle"]', String(veh101.arac_id)));
    await tab.evalJs(setNativeInput('[data-testid="input-fuel-meter"]', String(Number(veh101.guncel_km) + 30)));
    await tab.evalJs(setNativeInput('[data-testid="input-fuel-liters"]', '42'));
    await tab.evalJs(setNativeInput('[data-testid="input-fuel-amount"]', '1980'));

    const revPermResp = await fetch(`${feOrigin}/api/admin/users/${selinSnap.user_id}/permissions`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ yetkiler: { yakit: false, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true } }),
    });
    assert.equal(revPermResp.status, 200);

    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-fuel-entry"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="fuel-entry-error"]')?.textContent.includes('403') && !document.querySelector('[data-testid="btn-submit-fuel-entry"]')?.disabled`);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-fuel-entry"]')`);

    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/hareketler' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-open-fuel-create"]'))`), false, 'F5 sonrası yakit:false aksiyonu kalkmalı');
    await pool.query('UPDATE users SET yetkiler = $1::jsonb WHERE user_id = $2', [JSON.stringify(selinSnap.yetkiler), selinSnap.user_id]);

    // Çarpışma 2: Açık Çekmecede Parola Sıfırlama (token_version++) -> 401 TOKEN_REVOKED -> temiz /login yönlendirmesi & sıfırlanmış store
    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/hareketler' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(tab, '01', '/app/filo');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-open-asset-create"]'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-asset-create"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-asset-create"]')) && document.querySelectorAll('[data-testid="select-asset-kategori"] option').length > 1`);
    await tab.evalJs(setNativeInput('[data-testid="input-asset-plaka"]', '34 E3RV 401'));
    await tab.evalJs(setNativeInput('[data-testid="input-asset-marka"]', 'Mercedes-Benz'));
    await tab.evalJs(setNativeInput('[data-testid="input-asset-model"]', 'Sprinter 317'));
    await tab.evalJs(setNativeInput('[data-testid="input-asset-meter"]', '5000'));

    const pwdResetResp = await fetch(`${feOrigin}/api/admin/users/${selinSnap.user_id}/password`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ yeni_sifre: 'TrussE3!Revoke99' }),
    });
    assert.equal(pwdResetResp.status, 200);

    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-asset-create"]').click(); return true; })()`);
    await tab.waitFor(`window.location.pathname === '/login' && Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    const clearedAuth = await tab.evalJs(`({ token: localStorage.getItem('token'), user: localStorage.getItem('user'), hasDrawer: Boolean(document.querySelector('.dx-drawer')) })`);
    assert.deepEqual(clearedAuth, { token: null, user: null, hasDrawer: false });
    await pool.query('UPDATE users SET sifre = $1, token_version = $2 WHERE user_id = $3', [selinSnap.sifre, selinSnap.token_version, selinSnap.user_id]);

    // Çarpışma 3: Açık DRIVER Çekmecesinde Zimmet Kapatma -> temiz 403 alan hatası (0 500) + F5 sonrası driver-cockpit-empty
    if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
    await submitLoginCreds(tab, 'murat.kaya@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('[data-testid="btn-cockpit-location"]'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-cockpit-location"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-location-update"]'))`);
    await tab.evalJs(setNativeInput('[data-testid="input-loc-lat"]', '40.7995'));
    await tab.evalJs(setNativeInput('[data-testid="input-loc-lng"]', '29.4315'));

    const unassignResp = await fetch(`${feOrigin}/api/admin/assign/${veh101.arac_id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(unassignResp.status, 200);

    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-location"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="location-update-error"]')?.textContent.includes('403') && !document.querySelector('[data-testid="btn-submit-location"]')?.disabled`);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-location-update"]')`);

    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && Boolean(document.querySelector('[data-testid="driver-cockpit-empty"]'))`);
    assert.equal(await tab.evalJs(`(document.querySelector('[data-testid="driver-cockpit-empty"]')?.textContent || '').includes('bulunmuyor')`), true);

    // Zimmeti geri yükle
    await fetch(`${feOrigin}/api/admin/assign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ arac_id: veh101.arac_id, sofor_user_id: muratSnap.user_id }),
    });

    // Çarpışma 4: Açık Yakıt/Bakım Çekmecesinde Araç ARSIV Geçişi -> 409 VEHICLE_ARCHIVED + F5 sonrası ARSIV durumu
    await forceClearToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(tab, '03', '/app/hareketler');
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-maint-create"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-maint-entry"]'))`);
    await tab.evalJs(setNativeInput('[data-testid="select-maint-vehicle"]', String(veh404.arac_id)));
    await tab.evalJs(setNativeInput('[data-testid="input-maint-meter"]', String(Number(veh404.guncel_km) + 50)));
    await tab.evalJs(setNativeInput('[data-testid="input-maint-amount"]', '4500'));

    const archResp = await fetch(`${feOrigin}/api/araclar/${veh404.arac_id}/arsiv`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ arsiv_nedeni: 'E3-P3 açık çekmece arşiv çarpışma testi' }),
    });
    assert.equal(archResp.status, 200);

    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-maint-entry"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="maint-entry-error"]')?.textContent.includes('409') && document.querySelector('[data-testid="maint-entry-error"]')?.textContent.includes('VEHICLE_ARCHIVED')`);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-maint-entry"]')`);

    await clickRailTab(tab, '01', '/app/filo');
    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/filo' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    const row404Txt = await tab.evalJs(`([...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('35 TRS 404'))?.textContent || '')`);
    assert.equal(row404Txt.includes('ARŞİV') && row404Txt.includes('409'), true, 'F5 sonrası 35 TRS 404 ARŞİV (409) durumunda olmalı');

    tab.assertZeroErrors('e3-collisions');
    return { permRevoke403F5: true, passwordReset401Redirect: true, driverUnassign403F5: true, archiveCollision409F5: true };
  } finally {
    await tab.close().catch(() => null);
    await restoreCollisions();
  }
}
