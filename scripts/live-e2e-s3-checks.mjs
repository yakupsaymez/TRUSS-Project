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
    .then(() => tab.waitFor(`window.location.pathname === ${JSON.stringify(expectedPath)} && Boolean(document.querySelector('.dx-vh__t'))`));

export async function runFazS3FinalChecks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  let createdLeadId = null;
  try {

  // 1) SYSTEM_ADMIN: 05..09 canli PG16, Cmd+K, 409/403 kilitleri, completeWorkOrderTx -> bakimlar, SigV4 Vault, Vitrin -> 08 TALEP, 09 AYAR profil
  const adminTab = await browser.openIsolatedPage();
  await adminTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await adminTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(adminTab, 'aylin.demir@trussdemo.com.tr');
  await adminTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

  // 1A) Cmd+K Komut Paleti gercek plakalari bulur ve VehicleDossier acar
  await adminTab.evalJs(`(() => { document.querySelector('button[aria-label="Komut paletini aç"]').click(); return true; })()`);
  await adminTab.waitFor(`Boolean(document.querySelector('#dx-pal-list'))`);
  await adminTab.evalJs(`(() => {
    const inp = document.querySelector('.dx-pal__in input');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(inp, '34 TRS 101');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('#dx-pal-list')?.textContent.includes('34 TRS 101')`);
  const palText = await adminTab.evalJs(`document.querySelector('#dx-pal-list')?.textContent || ''`);
  assert.equal(/16 ORB/.test(palText), false, 'Cmd+K ORG-B plakasi sizdirmamali');
  await adminTab.evalJs(`(() => { [...document.querySelectorAll('#dx-pal-list button')].find((b) => b.textContent.includes('34 TRS 101')).click(); return true; })()`);
  await adminTab.waitFor(`Boolean(document.querySelector('.dx-drawer.is-open')) && document.querySelector('.dx-dos__title h2')?.textContent === '34 TRS 101'`);

  // 1B) VehicleDossier -> VaultTab S3 SigV4 / HMAC belge kasasi listeleme + imzali erisim + canli dosya yukleme
  await adminTab.evalJs(`(() => { [...document.querySelectorAll('.dx-tabs button')].find((b) => b.textContent.includes('Belge kasası')).click(); return true; })()`);
  await adminTab.waitFor(`document.querySelector('[data-testid="vault-doc-list"]')?.textContent.includes('actros-180k-agir-bakim-faturasi.pdf')`);
  const vaultInitTxt = await adminTab.evalJs(`document.querySelector('[data-testid="vault-doc-list"]')?.textContent || ''`);
  assert.equal(vaultInitTxt.includes('orgb-bursa-servis-raporu.pdf'), false, 'ORG-B kasa belgesi sizamaz');

  await adminTab.evalJs(`(() => { document.querySelector('[data-testid="vault-doc-list"] button').click(); return true; })()`);
  await adminTab.waitFor(`Boolean(document.querySelector('[data-testid="vault-signed-panel"] .dx-sig__url'))`);
  const signedUrl = await adminTab.evalJs(`document.querySelector('[data-testid="vault-signed-panel"] .dx-sig__url')?.textContent || ''`);
  assert.ok(signedUrl.includes('sig=') || signedUrl.includes('X-Amz-Signature='), 'Imzali URL uretilmeli');
  const dlResp = await fetch(signedUrl.startsWith('http') ? signedUrl : `${feOrigin}${signedUrl}`);
  assert.equal(dlResp.status, 200);
  assert.equal(dlResp.headers.get('x-content-type-options'), 'nosniff');

  // Canli belge yukleme (bakim varlik_tipi uzerinden 3-adimli yukleme-url -> PUT -> bagla)
  await adminTab.evalJs(`(() => {
    const sel = document.querySelector('select[aria-label="Belge varlık tipi"]');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'bakim');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await adminTab.waitFor(`!document.querySelector('[data-testid="vault-file-input"]')?.disabled`);
  const tmpPdfPath = path.join(os.tmpdir(), 'canli-ekspertiz-s3.pdf');
  fs.writeFileSync(tmpPdfPath, '%PDF-1.4\ncanli-s3-vault-test\n%%EOF\n');
  try {
    await adminTab.send('DOM.enable');
    const { result: inpObj } = await adminTab.send('Runtime.evaluate', { expression: `document.querySelector('[data-testid="vault-file-input"]')` });
    await adminTab.send('DOM.setFileInputFiles', { objectId: inpObj.objectId, files: [tmpPdfPath] });
    const fLen = await adminTab.evalJs(`(() => {
      const inp = document.querySelector('[data-testid="vault-file-input"]');
      const n = inp?.files?.length ?? -1;
      if (inp && n > 0) {
        if (inp._valueTracker) inp._valueTracker.setValue('');
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return n;
    })()`);
    await adminTab.waitFor(`document.querySelector('[data-testid="vault-doc-list"]')?.textContent.includes('canli-ekspertiz-s3.pdf')`, 10000);
  } finally {
    fs.rmSync(tmpPdfPath, { force: true });
  }
  await adminTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);

  // 1C) 01 FİLO uzerinden Zimmet 409 DRIVER_ALREADY_ASSIGNED (33 TRS 202 -> Hakan Demir) & 409 VEHICLE_ARCHIVED (34 TRS 999)
  await clickRailTab(adminTab, '01', '/app/filo');
  await adminTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('33 TRS 202')).click(); return true; })()`);
  await adminTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '33 TRS 202'`);
  await adminTab.evalJs(`(() => {
    const sel = document.querySelector('select[aria-label="Yeni zimmet sürücüsü"]');
    const opt = [...sel.options].find((o) => o.textContent.includes('Hakan Demir'));
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    sel.closest('form').querySelector('button[type="submit"]').click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('DRIVER_ALREADY_ASSIGNED')`);
  await adminTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);

  await adminTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 TRS 999')).click(); return true; })()`);
  await adminTab.waitFor(`document.querySelector('.dx-dos__title h2')?.textContent === '34 TRS 999'`);
  const archDossier = await adminTab.evalJs(`(() => ({
    hasArchBadge: (document.querySelector('.dx-dos__title')?.textContent || '').includes('VEHICLE_ARCHIVED'),
    hasZimmetForm: Boolean(document.querySelector('select[aria-label="Yeni zimmet sürücüsü"]')),
  }))()`);
  assert.deepEqual(archDossier, { hasArchBadge: true, hasZimmetForm: false });
  await adminTab.evalJs(`(() => { document.querySelector('.dx-dos__top .dx-iconbtn').click(); return true; })()`);

  // 1D) 05 İŞ EMRİ: 409 VEHICLE_ARCHIVED engeli + 'serviste' -> 'tamamlandi' (completeWorkOrderTx -> bakimlar yansimasi)
  await clickRailTab(adminTab, '05', '/app/is-emirleri');
  await adminTab.waitFor(`document.querySelector('.dx-wolist')?.textContent.includes('Ön aks fren balatası')`);
  assert.equal(/ORG-B/.test(await adminTab.evalJs(`document.querySelector('.dx-wolist')?.textContent || ''`)), false);

  await adminTab.evalJs(`(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.includes('+ YENİ EMİR')).click(); return true; })()`);
  await adminTab.waitFor(`Boolean(document.querySelector('select[aria-label="İş emri varlık seçimi"]'))`);
  await adminTab.evalJs(`(() => {
    const sel = document.querySelector('select[aria-label="İş emri varlık seçimi"]');
    const archOpt = [...sel.options].find((o) => o.textContent.includes('34 TRS 999'));
    sel.value = archOpt.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const inp = document.querySelector('form.dx-woform input[placeholder*="Hidrolik"]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(inp, 'Arşivli araç test iş emri');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('form.dx-woform button[type="submit"]').click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('VEHICLE_ARCHIVED')`);
  await adminTab.evalJs(`(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.includes('VAZGEÇ')).click(); return true; })()`);

  // Servisteki 27 TRS 505 is emrini sec ve TAMAMLA -> completeWorkOrderTx
  await adminTab.evalJs(`(() => { [...document.querySelectorAll('.dx-wolist .dx-wo')].find((b) => b.textContent.includes('Şanzıman basınç sensörü')).click(); return true; })()`);
  await adminTab.waitFor(`document.querySelector('.dx-flow__a')?.textContent.includes('TAMAMLA')`);
  await adminTab.evalJs(`(() => { [...document.querySelectorAll('.dx-flow__a button')].find((b) => b.textContent.includes('TAMAMLA')).click(); return true; })()`);
  await adminTab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('TAMAMLANDI')`);

  // 03 HAREKET'te yeni olusan bakim kaydini dogrula
  await clickRailTab(adminTab, '03', '/app/hareketler');
  await adminTab.waitFor(`document.querySelector('.dx-table')?.textContent.includes('Şanzıman basınç sensörü')`);

  // 1E) 06 TAKVİM: canli UTC+3 vade/bakim/is emri projeksiyonu, 0 statik mock
  await clickRailTab(adminTab, '06', '/app/takvim');
  await adminTab.waitFor(`document.querySelector('.dx-queue--cal')?.textContent.includes('33 TRS 202')`);
  const calTxt = await adminTab.evalJs(`document.querySelector('.db-content')?.textContent || ''`);
  assert.equal(/DMP-01|HFT-04|16 ORB/.test(calTxt), false, '06 TAKVİM sahte veya ORG-B verisi iceremez');

  // 1F) 07 EKİP: canli kadro + son aktif SYSTEM_ADMIN 409 LAST_SYSTEM_ADMIN kilidi
  await clickRailTab(adminTab, '07', '/app/ekip');
  await adminTab.waitFor(`document.querySelector('.dx-table')?.textContent.includes('Aylin Demir') && document.querySelector('.dx-table')?.textContent.includes('34 TRS 101 zimmetinde')`);
  assert.equal(/Kemal Özkan|Tarık Acar/.test(await adminTab.evalJs(`document.querySelector('.dx-table')?.textContent || ''`)), false);
  await adminTab.evalJs(`(() => { document.querySelector('button[aria-label="Aylin Demir aktif_mi"]').click(); return true; })()`);
  await adminTab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('LAST_SYSTEM_ADMIN')`);

  // 1G) PG-BUG-07: Vitrin (org_id IS NULL) Kiracı A 08 TALEP'e sızmaz; Kiracı içi destek talebi canlı işlenir
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const leadResp = await fetch(`${feOrigin}/api/geri-bildirim/vitrin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kategori: 'DEMO',
      ziyaretci_ad: 'Zeynep Acar',
      ziyaretci_firma: 'Acar Liman İşletmeleri A.Ş.',
      ziyaretci_iletisim: 'zeynep@acarliman.com.tr',
      mesaj: 'Canlı Faz S3 E2E vitrin demo talebi izolasyon doğrulamasıdır.',
      website: '',
      elapsed_ms: 3400,
    }),
  });
  assert.equal(leadResp.status, 201);
  const leadJson = await leadResp.json();
  createdLeadId = leadJson.talep.id;
  const leadRef = leadJson.talep.referans_kodu;

  const adminToken = await adminTab.evalJs(`localStorage.getItem('token')`);
  const inOrgResp = await fetch(`${feOrigin}/api/geri-bildirim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      kategori: 'DESTEK',
      baslik: 'Saha telemetri doğrulama talebi',
      mesaj: 'Kiracı A içi canlı destek talebi oluşturma ve yanıtlama testi.',
    }),
  });
  assert.equal(inOrgResp.status, 201);
  const inOrgJson = await inOrgResp.json();
  const inOrgRef = inOrgJson.geri_bildirim.referans_kodu || `TRS-${String(inOrgJson.geri_bildirim.id).padStart(5, '0')}`;

  await clickRailTab(adminTab, '08', '/app/talepler');
  await adminTab.evalJs(`(() => { window.dispatchEvent(new CustomEvent('truss:data-changed', { detail: { scope: 'support' } })); return true; })()`);
  await adminTab.waitFor(`document.querySelector('.dx-reqlist')?.textContent.includes(${JSON.stringify(inOrgRef)})`);
  const reqListTxt = await adminTab.evalJs(`document.querySelector('.dx-reqlist')?.textContent || ''`);
  assert.equal(reqListTxt.includes(leadRef), false, 'org_id IS NULL vitrin kaydı Kiracı A listesine sızamaz');

  await adminTab.evalJs(`(() => { [...document.querySelectorAll('.dx-reqlist .dx-req')].find((b) => b.textContent.includes(${JSON.stringify(inOrgRef)})).click(); return true; })()`);
  await adminTab.waitFor(`document.querySelector('.dx-thread')?.textContent.includes('Kiracı A içi canlı destek')`);

  await adminTab.evalJs(`(() => {
    const ta = document.querySelector('form.dx-reply textarea');
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    set.call(ta, 'Destek talebiniz alındı, teknik ekibimiz inceliyor.');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('form.dx-reply button[type="submit"]').click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('.dx-thread')?.textContent.includes('Destek talebiniz alındı')`);
  await adminTab.evalJs(`(() => { [...document.querySelectorAll('[aria-label="Talep durumu"] button')].find((b) => b.textContent.includes('İNCELENİYOR')).click(); return true; })()`);
  await adminTab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('DURUM_GUNCELLENDI')`);

  // 1H) 09 AYAR: canli profil guncelleme (PATCH /api/users/me)
  await clickRailTab(adminTab, '09', '/app/ayarlar');
  await adminTab.waitFor(`document.querySelector('input[name="ad_soyad"]')?.value.includes('Aylin Demir')`);
  await adminTab.evalJs(`(() => {
    const tel = document.querySelector('input[name="telefon"]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(tel, '+90 532 410 99 88');
    tel.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[data-testid="save-profile-btn"]').click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('.dx-toasts')?.textContent.includes('PROFIL_GUNCELLENDI')`);
  assert.equal(adminTab.pageErrors.length + adminTab.consoleErrors.length, 0);
  await adminTab.close();

  // 2) FLEET_MANAGER (finans: false) -> 05 İŞ EMRİ ve VehicleDossier dahil sifir TL sizintisi
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const noFinTab = await browser.openIsolatedPage();
  await noFinTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await noFinTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(noFinTab, 'deniz.yildirim@trussdemo.com.tr');
  await noFinTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1' && document.querySelector('.db-shell')?.dataset.finance === 'locked'`);

  await clickRailTab(noFinTab, '05', '/app/is-emirleri');
  await noFinTab.waitFor(`document.querySelector('.dx-wolist')?.textContent.includes('Ön aks fren balatası')`);
  const woNoFin = await noFinTab.evalJs(`(() => {
    const moneyNodes = [...document.querySelectorAll('.dx-money')].map((n) => n.textContent.trim());
    return {
      allLocked: moneyNodes.length > 0 && moneyNodes.every((t) => t.includes('••••') || t === '•••'),
      leakedTl: /\\d[\\d.,]*\\s+(?:bin\\s+|Mn\\s+)?₺/.test(document.querySelector('.db-content')?.textContent || ''),
      leakedVitrin: (document.querySelector('.db-content')?.textContent || '').includes('Acar Liman'),
    };
  })()`);
  assert.deepEqual(woNoFin, { allLocked: true, leakedTl: false, leakedVitrin: false });

  await clickRailTab(noFinTab, '01', '/app/filo');
  await noFinTab.evalJs(`(() => { [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('34 TRS 101')).click(); return true; })()`);
  await noFinTab.waitFor(`Boolean(document.querySelector('.dx-drawer.is-open'))`);
  const dossierNoFin = await noFinTab.evalJs(`(() => {
    const drawer = document.querySelector('.dx-drawer__panel');
    const moneyNodes = [...drawer.querySelectorAll('.dx-money')].map((n) => n.textContent.trim());
    return {
      allLocked: moneyNodes.length > 0 && moneyNodes.every((t) => t.includes('••••') || t === '•••'),
      leakedTl: /\\d[\\d.,]*\\s+(?:bin\\s+|Mn\\s+)?₺/.test(drawer.textContent || ''),
    };
  })()`);
  assert.deepEqual(dossierNoFin, { allLocked: true, leakedTl: false });
  assert.equal(noFinTab.pageErrors.length + noFinTab.consoleErrors.length, 0);
  await noFinTab.close();

  // 3) Aktif DRIVER (murat.kaya@trussdemo.com.tr) -> /login -> /app 0 hata, yalniz 34 TRS 101 zimmet kapsami, 0 admin cagrisi
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const drvTab = await browser.openIsolatedPage();
  await drvTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await drvTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(drvTab, 'murat.kaya@trussdemo.com.tr');
  await drvTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

  await clickRailTab(drvTab, '01', '/app/filo');
  await drvTab.waitFor(`document.querySelector('.dx-table')?.textContent.includes('34 TRS 101')`);
  const drvFleetTxt = await drvTab.evalJs(`document.querySelector('.dx-table')?.textContent || ''`);
  assert.equal(drvFleetTxt.includes('34 TRS 101'), true);
  assert.equal(/33 TRS 202|06 TRS 601|16 ORB/.test(drvFleetTxt), false, 'DRIVER yalniz kendi zimmetli aracini gormeli');

  for (const [idx, path] of [['05', '/app/is-emirleri'], ['06', '/app/takvim'], ['07', '/app/ekip'], ['08', '/app/talepler'], ['09', '/app/ayarlar']]) {
    await clickRailTab(drvTab, idx, path);
  }
  assert.equal(drvTab.requests.some((u) => u.includes('/api/admin/')), false, 'DRIVER yetkisiz /api/admin uclarini cagirmamali');
  assert.equal(drvTab.pageErrors.length + drvTab.consoleErrors.length, 0);
  await drvTab.close();
  } finally {
    if (createdLeadId && pool) {
      await pool.query('DELETE FROM geri_bildirimler WHERE id = $1', [createdLeadId]).catch(() => null);
    }
  }
}
