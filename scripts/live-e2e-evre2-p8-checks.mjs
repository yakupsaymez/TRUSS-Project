import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DEMO_PASSWORD } from './seed-data/demoBlueprint.mjs';

const require = createRequire(import.meta.url);
const bcrypt = require('../Backend/node_modules/bcrypt');
const TEMP_KVKK_EMAIL = 'e2p8.kvkk@truss.local';
const TEMP_KVKK_PASS = 'TrussE2P8!Kvkk99';

const submitLoginCreds = (tab, email, password = DEMO_PASSWORD) =>
  tab.evalJs(`(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const em = document.querySelector('form.login__form input[type="email"]'), pw = document.querySelector('form.login__form input[type="password"]');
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

const pressEscape = (tab) => tab.evalJs(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);

export async function runEvre2P8Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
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
  const orgARow = (await pool.query("SELECT org_id, unvan, vergi_no FROM organizations WHERE vergi_no = '7840551923' LIMIT 1")).rows[0];
  const adminARow = (await pool.query("SELECT user_id, bildirim_tercihleri, email_bildirim_aktif, sms_bildirim_aktif FROM users WHERE email = 'aylin.demir@trussdemo.com.tr' LIMIT 1")).rows[0];
  const drvARow = (await pool.query("SELECT user_id FROM users WHERE email = 'murat.kaya@trussdemo.com.tr' LIMIT 1")).rows[0];
  const notifSnap = (await pool.query('SELECT bildirim_id, okundu_mu, okunma_tarihi FROM bildirim_olaylari WHERE user_id = $1', [adminARow.user_id])).rows;
  const maxAuditId = Number((await pool.query('SELECT COALESCE(MAX(denetim_id), 0)::bigint AS m FROM denetim_kayitlari')).rows[0].m);
  const maxNotifId = Number((await pool.query('SELECT COALESCE(MAX(bildirim_id), 0)::int AS m FROM bildirim_olaylari')).rows[0].m);
  const maxTicketId = Number((await pool.query('SELECT COALESCE(MAX(id), 0)::int AS m FROM geri_bildirimler')).rows[0].m);
  const tempUserIds = new Set();

  const restoreState = async () => {
    const found = (await pool.query("SELECT user_id FROM users WHERE email = $1 OR email LIKE 'deleted.%@anon.truss.local'", [TEMP_KVKK_EMAIL])).rows;
    for (const r of found) tempUserIds.add(Number(r.user_id));
    const ids = [...tempUserIds];
    if (ids.length > 0) {
      await pool.query('DELETE FROM zimmet_muayeneleri WHERE sofor_user_id = ANY($1::int[]) OR yapan_user_id = ANY($1::int[])', [ids]);
      await pool.query('DELETE FROM arac_sofor_atamalari WHERE sofor_user_id = ANY($1::int[])', [ids]);
      await pool.query('DELETE FROM sayac_okumalari WHERE okuyan_user_id = ANY($1::int[])', [ids]);
      await pool.query('DELETE FROM bildirim_olaylari WHERE user_id = ANY($1::int[])', [ids]);
      await pool.query('DELETE FROM geri_bildirimler WHERE user_id = ANY($1::int[])', [ids]);
      await pool.query('DELETE FROM denetim_kayitlari WHERE user_id = ANY($1::int[]) OR varlik_id = ANY($1::int[])', [ids]);
      await pool.query('DELETE FROM users WHERE user_id = ANY($1::int[])', [ids]);
    }
    await pool.query('DELETE FROM bildirim_olaylari WHERE bildirim_id > $1', [maxNotifId]);
    await pool.query('DELETE FROM geri_bildirimler WHERE id > $1', [maxTicketId]);
    for (const n of notifSnap) await pool.query('UPDATE bildirim_olaylari SET okundu_mu = $1, okunma_tarihi = $2 WHERE bildirim_id = $3', [n.okundu_mu, n.okunma_tarihi, n.bildirim_id]);
    await pool.query('UPDATE users SET bildirim_tercihleri = $1::jsonb, email_bildirim_aktif = $2, sms_bildirim_aktif = $3 WHERE user_id = $4', [JSON.stringify(adminARow.bildirim_tercihleri), adminARow.email_bildirim_aktif, adminARow.sms_bildirim_aktif, adminARow.user_id]);
    await pool.query('UPDATE organizations SET unvan = $1, vergi_no = $2 WHERE org_id = $3', [orgARow.unvan, orgARow.vergi_no, orgARow.org_id]);
    await pool.query('DELETE FROM denetim_kayitlari WHERE denetim_id > $1', [maxAuditId]);
  };

  const tab = await browser.openIsolatedPage();
  try {
    await pool.query('UPDATE bildirim_olaylari SET okundu_mu = FALSE, okunma_tarihi = NULL WHERE user_id = $1', [adminARow.user_id]);

    // 1) ADD-20: TopBar Aksiyon Merkezi Çekmecesi + Okundu İşaretle + Escape + F5
    await tab.send('Page.navigate', { url: `${feOrigin}/login` });
    await tab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    assert.ok(await tab.evalJs(`Number(document.querySelector('[data-testid="action-center-badge"]')?.textContent || '0') >= 2`));

    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-action-center"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-action-center"]')) && Boolean(document.querySelector('[data-testid="action-center-item"]'))`);
    assert.deepEqual(await tab.evalJs(`(() => { const t = document.querySelector('[data-testid="action-center-items"]')?.textContent || ''; return { has33: t.includes('33 TRS 202'), hasOrgB: t.includes('16 ORB') }; })()`), { has33: true, hasOrgB: false });

    await tab.evalJs(`(() => { [...document.querySelectorAll('[aria-label="Aksiyon merkezi görünümü"] button')].find((b) => b.textContent.includes('BİLDİRİM AKIŞI')).click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-mark-all-notifications-read"]:not(:disabled)'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-mark-all-notifications-read"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-mark-all-notifications-read"]')?.disabled)`);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);

    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-open-action-center"]').click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="drawer-action-center"]'))`);
    await tab.evalJs(`(() => { [...document.querySelectorAll('[aria-label="Aksiyon merkezi görünümü"] button')].find((b) => b.textContent.includes('BİLDİRİM AKIŞI')).click(); return true; })()`);
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-mark-all-notifications-read"]')?.disabled)`), true);
    await pressEscape(tab);
    await tab.waitFor(`!document.querySelector('.dx-drawer.is-open')`);

    // 2) ADD-21 (7-Kategori Bildirim Matrisi + F5) & OPUS-14 (SET.06 fatura_eposta / adres + F5)
    await clickRailTab(tab, '09', '/app/ayarlar');
    await tab.waitFor(`document.querySelector('[data-testid="notif-matrix-section"]')?.dataset.loaded === '1'`);
    assert.equal(await tab.evalJs(`document.querySelectorAll('[data-testid^="toggle-notif-cat-"]').length`), 7);
    const nextSwitch = (await tab.evalJs(`document.querySelector('[data-testid="toggle-notif-cat-parca_omru"]')?.getAttribute('aria-checked')`)) === 'true' ? 'false' : 'true';
    await tab.evalJs(`(() => { document.querySelector('[data-testid="toggle-notif-cat-parca_omru"]').click(); document.querySelector('[data-testid="btn-save-notif-prefs"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="notif-prefs-banner"]')?.textContent.includes('BILDIRIM_TERCIHLERI_GUNCELLENDI')`);

    await tab.evalJs(setNativeInput('[data-testid="input-org-billing-email"]', '  FATURA.E2P8@TRUSSDEMO.COM.TR  '));
    await tab.evalJs(setNativeInput('[data-testid="input-org-address"]', 'Gebze OSB 4. Cadde No:18 Kocaeli'));
    await tab.evalJs(`(() => { document.querySelector('[data-testid="save-org-btn"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="org-profile-banner"]')?.textContent.includes('ORGANIZASYON_GUNCELLENDI')`);

    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/ayarlar' && document.querySelector('[data-testid="notif-matrix-section"]')?.dataset.loaded === '1' && document.querySelector('[data-testid="input-org-billing-email"]')?.value === 'fatura.e2p8@trussdemo.com.tr'`);
    assert.equal(await tab.evalJs(`document.querySelector('[data-testid="toggle-notif-cat-parca_omru"]')?.getAttribute('aria-checked')`), nextSwitch);
    assert.equal(await tab.evalJs(`document.querySelector('[data-testid="input-org-address"]')?.value`), 'Gebze OSB 4. Cadde No:18 Kocaeli');

    // 3) ADD-22: SYSTEM_ADMIN Filtreli Denetim İzi & FLEET_MANAGER / DRIVER Gizliliği
    await tab.waitFor(`document.querySelectorAll('[data-testid="audit-trail-row"]').length >= 2`);
    await tab.evalJs(setNativeInput('[data-testid="select-audit-action"]', 'ORGANIZASYON_GUNCELLENDI'));
    await tab.evalJs(setNativeInput('[data-testid="input-audit-search"]', 'TRUSS'));
    await tab.waitFor(`(() => { const r = [...document.querySelectorAll('[data-testid="audit-trail-row"]')]; return r.length >= 1 && r.every((x) => x.textContent.includes('ORGANIZASYON_GUNCELLENDI') && !x.textContent.includes('ORG-B')); })()`);

    for (const email of ['selin.aksoy@trussdemo.com.tr', 'murat.kaya@trussdemo.com.tr']) {
      await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
      await submitLoginCreds(tab, email);
      await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
      await clickRailTab(tab, '09', '/app/ayarlar');
      assert.deepEqual(await tab.evalJs(`({
        hasAudit: Boolean(document.querySelector('[data-testid="audit-trail-section"]')),
        hasOrgSave: Boolean(document.querySelector('[data-testid="save-org-btn"]')) || [...document.querySelectorAll('button')].some((b) => b.textContent.includes('KURUMU KAYDET')),
        emailReadonly: Boolean(document.querySelector('[data-testid="input-org-billing-email"]')?.readOnly),
      })`), { hasAudit: false, hasOrgSave: false, emailReadonly: true });
    }

    // 4) OPUS-13: 08 TALEP TicketPane yonetici_notu + F5 (Admin & Driver görünürlüğü)
    const tmpFb = (await pool.query(
      `INSERT INTO geri_bildirimler (org_id, user_id, rol, kategori, baslik, mesaj, sayfa_yolu, mesajlar)
       VALUES ($1, $2, 'DRIVER', 'DESTEK', 'E2P8 Saha Anten Talebi', '34 TRS 101 saha anten bağlantısında parazit oluşuyor.', '/app/harita', '[]'::jsonb) RETURNING id`,
      [orgARow.org_id, drvARow.user_id]
    )).rows[0];
    const tmpRef = `TRS-${String(tmpFb.id).padStart(5, '0')}`;

    await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, 'aylin.demir@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(tab, '08', '/app/talepler');
    await tab.waitFor(`document.querySelector('.dx-reqlist')?.textContent.includes(${JSON.stringify(tmpRef)})`);
    await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-reqlist .dx-req')].find((b) => b.textContent.includes(${JSON.stringify(tmpRef)})).click(); return true; })()`);
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="input-ticket-admin-note"]'))`);
    await tab.evalJs(setNativeInput('[data-testid="input-ticket-admin-note"]', 'E2P8 anten modülü kontrol edildi, Gebze randevusu açıldı.'));
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-save-ticket-review"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="ticket-review-banner"]')?.textContent.includes('DURUM_GUNCELLENDI')`);

    await tab.send('Page.reload', { ignoreCache: true });
    await tab.waitFor(`window.location.pathname === '/app/talepler' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-reqlist .dx-req')].find((b) => b.textContent.includes(${JSON.stringify(tmpRef)})).click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="ticket-admin-note-display"]')?.textContent.includes('E2P8 anten modülü kontrol edildi')`);

    await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, 'murat.kaya@trussdemo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(tab, '08', '/app/talepler');
    await tab.evalJs(`(() => { [...document.querySelectorAll('.dx-reqlist .dx-req')].find((b) => b.textContent.includes(${JSON.stringify(tmpRef)})).click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="ticket-admin-note-display"]')?.textContent.includes('E2P8 anten modülü kontrol edildi')`);
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="input-ticket-admin-note"], [data-testid="btn-save-ticket-review"]'))`), false);

    // 5) ADD-23: ORG-B Tek SYSTEM_ADMIN -> 409 LAST_SYSTEM_ADMIN Koruması
    await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, 'kemal.ozkan@orgb-demo.com.tr');
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(tab, '09', '/app/ayarlar');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="kvkk-delete-card"]'))`);
    assert.equal(await tab.evalJs(`Boolean(document.querySelector('[data-testid="btn-confirm-kvkk-delete"]')?.disabled)`), true);
    await tab.evalJs(setNativeInput('[data-testid="input-kvkk-password"]', DEMO_PASSWORD));
    await tab.evalJs(setNativeInput('[data-testid="input-kvkk-confirm-phrase"]', 'HESABIMI SIL'));
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-confirm-kvkk-delete"]:not(:disabled)'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-kvkk-delete"]').click(); return true; })()`);
    await tab.waitFor(`document.querySelector('[data-testid="kvkk-delete-banner"]')?.textContent.includes('409') && document.querySelector('[data-testid="kvkk-delete-banner"]')?.textContent.includes('son aktif Sistem Yöneticisi')`);
    assert.equal(await tab.evalJs(`window.location.pathname`), '/app/ayarlar');

    // 6) ADD-23: Geçici DRIVER (e2p8.kvkk@truss.local) Gerçek "HESABIMI SIL" KVKK Kapatma -> /login
    const hash = await bcrypt.hash(TEMP_KVKK_PASS, 4);
    const kvkkUid = Number((await pool.query(
      `INSERT INTO users (ad_soyad, email, sifre, org_id, role, yetkiler, aktif_mi)
       VALUES ('E2P8 KVKK Sürücü', $1, $2, $3, 'DRIVER', '{"yakit":true}'::jsonb, TRUE) RETURNING user_id`,
      [TEMP_KVKK_EMAIL, hash, orgARow.org_id]
    )).rows[0].user_id);
    tempUserIds.add(kvkkUid);
    await pool.query(`INSERT INTO geri_bildirimler (org_id, user_id, rol, kategori, baslik, mesaj, mesajlar) VALUES ($1, $2, 'DRIVER', 'DESTEK', 'E2P8 KVKK Sicil', 'KVKK anonimleştirme geçmiş kaydı.', '[]'::jsonb)`, [orgARow.org_id, kvkkUid]);

    await logoutToLogin(tab, feOrigin, resetAllRateLimiters);
    await submitLoginCreds(tab, TEMP_KVKK_EMAIL, TEMP_KVKK_PASS);
    await tab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
    await clickRailTab(tab, '09', '/app/ayarlar');
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="kvkk-delete-card"]'))`);
    await tab.evalJs(setNativeInput('[data-testid="input-kvkk-password"]', TEMP_KVKK_PASS));
    await tab.evalJs(setNativeInput('[data-testid="input-kvkk-confirm-phrase"]', 'HESABIMI SIL'));
    await tab.waitFor(`Boolean(document.querySelector('[data-testid="btn-confirm-kvkk-delete"]:not(:disabled)'))`);
    await tab.evalJs(`(() => { document.querySelector('[data-testid="btn-confirm-kvkk-delete"]').click(); return true; })()`);
    await tab.waitFor(`window.location.pathname === '/login'`);

    const anonRow = (await pool.query('SELECT email, aktif_mi FROM users WHERE user_id = $1', [kvkkUid])).rows[0];
    assert.equal(anonRow?.email, `deleted.${kvkkUid}@anon.truss.local`);
    assert.equal(anonRow?.aktif_mi, false);
    assert.equal(tab.pageErrors.length + tab.consoleErrors.length, 0);

    await restoreState();
    const countsAfter = await readTenantCounts();
    assert.deepEqual(countsAfter, countsBefore);
    assert.equal(countsAfter.users, 9);

    return { scenariosPassed: 6, actionCenterF5: true, notifMatrix7CatAndOrgBillingF5: true, auditTrailSystemAdminOnly: true, ticketAdminNoteF5: true, lastAdmin409Protected: true, kvkkAccountClosureCleaned: true };
  } finally {
    await tab.close().catch(() => null);
    await restoreState().catch(() => null);
  }
}
