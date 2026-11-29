import assert from 'node:assert/strict';
import { DEMO_PASSWORD } from './seed-data/demoBlueprint.mjs';

const TEMP_EMAIL = 'e2p6.manager@truss.local';
const TEMP_PASS_1 = 'TrussE2P6!Ilk99';
const TEMP_PASS_2 = 'TrussE2P6!Yeni88';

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

const openPaletteShortcut = (tab) =>
  tab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })); return true; })()`)
    .then(() => tab.waitFor(`Boolean(document.querySelector('#dx-pal-list'))`));

const pressEscape = (tab) =>
  tab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);

async function cleanupTempManagerReverseFk(pool, maxAuditId = null) {
  const rows = (await pool.query('SELECT user_id FROM users WHERE email = $1', [TEMP_EMAIL])).rows;
  const ids = rows.map((r) => Number(r.user_id));
  if (ids.length > 0) {
    await pool.query('DELETE FROM bildirim_olaylari WHERE user_id = ANY($1::int[])', [ids]);
    await pool.query('DELETE FROM arac_sofor_atamalari WHERE sofor_user_id = ANY($1::int[])', [ids]);
    await pool.query('DELETE FROM denetim_kayitlari WHERE user_id = ANY($1::int[]) OR varlik_id = ANY($1::int[]) OR kullanici_eposta = $2', [ids, TEMP_EMAIL]);
    await pool.query('DELETE FROM users WHERE user_id = ANY($1::int[])', [ids]);
  }
  if (maxAuditId != null) {
    await pool.query('DELETE FROM denetim_kayitlari WHERE denetim_id > $1', [maxAuditId]);
  }
}

export async function runEvre2P6Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  await cleanupTempManagerReverseFk(pool, null);
  const totalUsersBefore = Number((await pool.query('SELECT COUNT(*)::int AS c FROM users')).rows[0].c);
  const maxAuditId = Number((await pool.query('SELECT COALESCE(MAX(denetim_id), 0)::bigint AS m FROM denetim_kayitlari')).rows[0].m);

  const tab = await browser.openIsolatedPage();
  try {
    await tab.send('Page.navigate', { url: `${feOrigin}/login` });
    await tab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

    // 4) OPUS-11: SYSTEM_ADMIN 00 GENEL'de ⌘K -> 4 hızlı oluşturma komutu + React.lazy çekmece açılışı + LIFO Escape
    await openPaletteShortcut(tab);
    const adminQuickAudit = await tab.evalJs(`({
      asset: Boolean(document.querySelector('[data-testid="cmd-quick-create-asset"]')),
      fuel: Boolean(document.querySelector('[data-testid="cmd-quick-create-fuel"]')),
      wo: Boolean(document.querySelector('[data-testid="cmd-quick-create-wo"]')),
      user: Boolean(document.querySelector('[data-testid="cmd-quick-create-user"]')),
    })`);
    assert.deepEqual(adminQuickAudit, { asset: true, fuel: true, wo: true, user: true });
    await tab.evalJs(`(() => { document.querySelector('[data-testid="cmd-quick-create-user"]').click(); return true; })()`);
    await tab.waitFor(`!document.querySelector('.dx-pal') && Boolean(document.querySelector('[data-testid="drawer-user-create"]')) && window.location.pathname === '/app'`);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-user-create"]') && window.location.pathname === '/app'`);

    // 1) ADD-14: ORG-A SYSTEM_ADMIN oturumunda 07 EKİP -> + YENİ SÜRÜCÜ / KULLANICI (FLEET_MANAGER, finans:false, envanter:true) + F5
    await clickRailTab(tab, '07', '/app/ekip');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-open-user-create"]'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-user-create"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-user-create"]'))`);

    await tab.evalJs(setNativeInput('[data-testid="input-user-fullname"]', 'E2P6 Geçici Yönetici'));
    await tab.evalJs(setNativeInput('[data-testid="input-user-email"]', '  E2P6.Manager@TRUSS.Local  '));
    await tab.evalJs(setNativeInput('[data-testid="input-user-password"]', TEMP_PASS_1));
    await tab.evalJs(setNativeInput('[data-testid="input-user-phone"]', '+90 532 606 06 06'));
    await tab.evalJs(setNativeInput('[data-testid="select-user-role"]', 'FLEET_MANAGER'));
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="user-create-perms-box"]'))`);

    const initPerms = await tab.evalJs(`({
      previewHasLower: document.querySelector('[data-testid="drawer-user-create"]')?.textContent.includes(${JSON.stringify(TEMP_EMAIL)}),
      finansOn: document.querySelector('[data-testid="create-perm-finans"] button[role="switch"]')?.getAttribute('aria-checked') === 'true',
      envanterOn: document.querySelector('[data-testid="create-perm-envanter"] button[role="switch"]')?.getAttribute('aria-checked') === 'true',
    })`);
    assert.deepEqual(initPerms, { previewHasLower: true, finansOn: false, envanterOn: true });

    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-user-create"]').click(); return true; })()`);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-user-create"]') && document.querySelector('.dx-table')?.textContent.includes(${JSON.stringify(TEMP_EMAIL)})`);

    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/ekip' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.dx-table')?.textContent.includes(${JSON.stringify(TEMP_EMAIL)})`);

    // 2a) ADD-16: YETKİLER (6) çekmecesinde envanter=false, yakit=true + F5 kalıcılığı
    await tab.evalJs(`(() => {
      const row = [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes(${JSON.stringify(TEMP_EMAIL)}));
      row.querySelector('[data-testid="btn-open-user-permissions"]').click();
      return true;
    })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-user-permissions"]'))`);
    const toggleIds = ['yakit', 'bakim', 'finans', 'zimmet', 'envanter', 'ekip'];
    assert.equal(await tab.evalJs(`${JSON.stringify(toggleIds)}.every((k) => Boolean(document.querySelector('[data-testid="toggle-perm-' + k + '"]')))`), true);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="toggle-perm-envanter"]').click(); return true; })()`);
    assert.equal(await tab.evalJs(`document.querySelector('[data-testid="toggle-perm-envanter"]')?.getAttribute('aria-checked')`), 'false');
    assert.equal(await tab.evalJs(`document.querySelector('[data-testid="toggle-perm-yakit"]')?.getAttribute('aria-checked')`), 'true');
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-user-permissions"]').click(); return true; })()`);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-user-permissions"]')`);

    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/ekip' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await tab.evalJs(`(() => {
      const row = [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes(${JSON.stringify(TEMP_EMAIL)}));
      row.querySelector('[data-testid="btn-open-user-permissions"]').click();
      return true;
    })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-user-permissions"]'))`);
    assert.deepEqual(await tab.evalJs(`({
      envanter: document.querySelector('[data-testid="toggle-perm-envanter"]')?.getAttribute('aria-checked'),
      yakit: document.querySelector('[data-testid="toggle-perm-yakit"]')?.getAttribute('aria-checked'),
    })`), { envanter: 'false', yakit: 'true' });
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('[data-testid="drawer-user-permissions"]')`);

    // 2b) ADD-16 Canlı Etki: Geçici FLEET_MANAGER (envanter=false) giriş yaptığında + YENİ VARLIK DOM'da gizli
    await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, TEMP_EMAIL, TEMP_PASS_1);
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    const fmOldToken = await tab.evalJs(`localStorage.getItem('token')`);
    assert.ok(fmOldToken && fmOldToken.length > 20);
    await clickRailTab(tab, '01', '/app/filo');
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-open-asset-create"]'))`), false);

    // 3) ADD-15 (BUG-15): SYSTEM_ADMIN PAROLA SIFIRLA modalı -> eski token 401 TOKEN_REVOKED -> yeni parolayla /login -> /app
    await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
    assert.equal((await fetch(`${feOrigin}/api/araclar`, { headers: { Authorization: `Bearer ${fmOldToken}` } })).status, 200);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(tab, '07', '/app/ekip');
    await tab.waitFor(`document.querySelector('.dx-table')?.textContent.includes(${JSON.stringify(TEMP_EMAIL)})`);
    await tab.evalJs(`(() => {
      const row = [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes(${JSON.stringify(TEMP_EMAIL)}));
      row.querySelector('[data-testid="btn-open-password-reset"]').click();
      return true;
    })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="modal-password-reset"]')) && Boolean(document.querySelector('[data-testid="password-reset-revocation-note"]'))`);
    await tab.evalJs(setNativeInput('[data-testid="input-reset-new-password"]', TEMP_PASS_2));
    await tab.evalJs(setNativeInput('[data-testid="input-reset-confirm-password"]', TEMP_PASS_2));
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-submit-password-reset"]').click(); return true; })()`);
    await tab.waitFor(`!document.querySelector('[data-testid="modal-password-reset"]') && document.querySelector('.dx-toasts')?.textContent.includes('SIFRE_SIFIRLANDI')`);

    const revokedResp = await fetch(`${feOrigin}/api/araclar`, { headers: { Authorization: `Bearer ${fmOldToken}` } });
    assert.equal(revokedResp.status, 401);
    assert.equal((await revokedResp.json()).code, 'TOKEN_REVOKED');

    await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, TEMP_EMAIL, TEMP_PASS_2);
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('[data-testid="topbar-user"]')?.textContent.includes('E2P6 Geçici Yönetici')`);

    // 5) OPUS-11: DRIVER ⌘K RBAC filtresi (+ Yeni Varlık Ekle, + Yeni Sürücü / Kullanıcı Ekle ve 07 EKİP gizli)
    await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, 'murat.kaya@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await openPaletteShortcut(tab);
    const drvQuickAudit = await tab.evalJs(`({
      hasQuickAsset: Boolean(document.querySelector('[data-testid="cmd-quick-create-asset"]')),
      hasQuickUser: Boolean(document.querySelector('[data-testid="cmd-quick-create-user"]')),
      hasQuickWo: Boolean(document.querySelector('[data-testid="cmd-quick-create-wo"]')),
      hasTeamInPalette: (document.querySelector('#dx-pal-list')?.textContent || '').includes('/app/ekip'),
      hasTeamRail: Boolean(document.querySelector('.dx-rail__list a[href="/app/ekip"]')),
    })`);
    assert.deepEqual(drvQuickAudit, { hasQuickAsset: false, hasQuickUser: false, hasQuickWo: true, hasTeamInPalette: false, hasTeamRail: false });
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('.dx-pal')`);
    assert.equal(tab.pageErrors.length + tab.consoleErrors.length, 0);

    // 6) Teardown & Kanonik Sayı Koruması (DİKİŞ-2 sırasıyla temizlik -> kanonik demo users = 9 & toplam korunum)
    await cleanupTempManagerReverseFk(pool, maxAuditId);
    const demoUserCnt = Number((await pool.query(
      "SELECT COUNT(*)::int AS c FROM users u INNER JOIN organizations o ON o.org_id = u.org_id WHERE o.vergi_no IN ('7840551923', '6190448215')"
    )).rows[0].c);
    const totalUsersAfter = Number((await pool.query('SELECT COUNT(*)::int AS c FROM users')).rows[0].c);
    assert.equal(demoUserCnt, 9, `Kanonik demo kullanıcı sayısı 9 kalmalı, bulunan: ${demoUserCnt}`);
    assert.equal(totalUsersAfter, totalUsersBefore, 'Geçici kullanıcı tam temizlenmeli');

    return {
      scenariosPassed: 6,
      userCreateNormalizedF5: true,
      permissions6ToggleLiveHideF5: true,
      passwordResetTokenRevoked401: true,
      cmdK4QuickActionsLifoEsc: true,
      driverCmdKRbacFiltered: true,
      canonicalUsers9Preserved: true,
    };
  } finally {
    await tab.close().catch(() => null);
    await cleanupTempManagerReverseFk(pool, maxAuditId).catch(() => null);
  }
}
