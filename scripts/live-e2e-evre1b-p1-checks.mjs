import assert from 'node:assert/strict';
import { DEMO_PASSWORD, todayTR } from './seed-data/demoBlueprint.mjs';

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

export async function runEvre1BP1Checks({ browser, feOrigin, pool, resetAllRateLimiters }) {
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const today = todayTR();

  // 1) SYSTEM_ADMIN: W1 kalemler/durum_gecmisi/servis_adi F5 + parca_id/belge F5 kilitleri + W2 7-sütun YAKIT & toplu BAKIM F5
  const adminTab = await browser.openIsolatedPage();
  await adminTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await adminTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(adminTab, 'aylin.demir@trussdemo.com.tr');
  await adminTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

  await clickRailTab(adminTab, '05', '/app/is-emirleri');
  await adminTab.evalJs(`(() => {
    const btn = [...document.querySelectorAll('.dx-wolist .dx-wo')].find((b) => b.textContent.includes('Ön aks fren balatası'));
    btn.click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('[data-testid="wo-detail-servis"]')?.textContent === 'Mersin Ağır Vasıta Servisi'`);

  const addItemDom = (ad, tur, miktar, fiyat) =>
    adminTab.evalJs(`(() => {
      const f = document.querySelector('[data-testid="wo-add-item-form"]');
      const setIn = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const setSel = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
      const nAd = f.querySelector('input[name="kalem_ad"]');
      const nTur = f.querySelector('select[name="kalem_tur"]');
      const nMik = f.querySelector('input[name="kalem_miktar"]');
      const nFiy = f.querySelector('input[name="kalem_birim_fiyat"]');
      setIn.call(nAd, ${JSON.stringify(ad)}); nAd.dispatchEvent(new Event('input', { bubbles: true }));
      setSel.call(nTur, ${JSON.stringify(tur)}); nTur.dispatchEvent(new Event('change', { bubbles: true }));
      setIn.call(nMik, ${JSON.stringify(miktar)}); nMik.dispatchEvent(new Event('input', { bubbles: true }));
      setIn.call(nFiy, ${JSON.stringify(fiyat)}); nFiy.dispatchEvent(new Event('input', { bubbles: true }));
      f.querySelector('button[type="submit"]').click();
      return true;
    })()`);

  await addItemDom('Ön Aks Disk Balata Seti', 'PARCA', '2', '6250,50');
  await adminTab.waitFor(`document.querySelector('[data-testid="wo-items-table"]')?.textContent.includes('Ön Aks Disk Balata Seti')`);
  await addItemDom('Balata Montaj İşçiliği', 'ISCILIK', '1', '3500');
  await adminTab.waitFor(`document.querySelector('[data-testid="wo-items-table"]')?.textContent.includes('Balata Montaj İşçiliği')`);

  await adminTab.evalJs(`(() => {
    const b = [...document.querySelectorAll('.dx-flow__a button')].find((x) => x.textContent.includes('BAŞLAT'));
    b.click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('[data-testid="wo-history-trail"]')?.textContent.includes('Aylin Demir')`);

  // Gerçek F5: kalemler, durum_gecmisi ve servis_adi korunumu
  await adminTab.send('Page.reload', { ignoreCache: true });
  await adminTab.waitFor(`window.location.pathname === '/app/is-emirleri' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
  await adminTab.evalJs(`(() => {
    [...document.querySelectorAll('.dx-wolist .dx-wo')].find((b) => b.textContent.includes('Ön aks fren balatası')).click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('[data-testid="wo-items-table"]')?.textContent.includes('Balata Montaj İşçiliği')`);
  const woAfterF5 = await adminTab.evalJs(`(() => ({
    servis: document.querySelector('[data-testid="wo-detail-servis"]')?.textContent,
    hasItem1: document.querySelector('[data-testid="wo-items-table"]')?.textContent.includes('Ön Aks Disk Balata Seti'),
    hasItem2: document.querySelector('[data-testid="wo-items-table"]')?.textContent.includes('Balata Montaj İşçiliği'),
    histCount: document.querySelectorAll('[data-testid="wo-history-trail"] li').length,
  }))()`);
  assert.deepEqual(woAfterF5, { servis: 'Mersin Ağır Vasıta Servisi', hasItem1: true, hasItem2: true, histCount: 2 });

  const woDb = (await pool.query(`SELECT servis_adi, tahmini_maliyet, jsonb_array_length(kalemler) AS k_len, jsonb_array_length(durum_gecmisi) AS h_len FROM is_emirleri WHERE baslik LIKE 'Ön aks fren balatası%' LIMIT 1`)).rows[0];
  assert.equal(woDb.servis_adi, 'Mersin Ağır Vasıta Servisi');
  assert.equal(Number(woDb.tahmini_maliyet), 16001);
  assert.equal(woDb.k_len, 2);
  assert.equal(woDb.h_len, 2);

  // W1.2: 04 PARÇA parca_id kilidi + 06 TAKVİM kaynak_belge_anahtari kilidi + F5 kalıcılığı
  await clickRailTab(adminTab, '04', '/app/parcalar');
  await adminTab.evalJs(`(() => {
    const row = [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('Hidrolik Pompa Filtresi'));
    row.querySelector('.c-act button').click();
    return true;
  })()`);
  await adminTab.waitFor(`window.location.pathname === '/app/is-emirleri' && Boolean(document.querySelector('form.dx-woform'))`);
  await adminTab.evalJs(`(() => { document.querySelector('form.dx-woform button[type="submit"]').click(); return true; })()`);
  await adminTab.waitFor(`!document.querySelector('form.dx-woform') && document.querySelector('.dx-toasts')?.textContent.includes('OLUSTURULDU')`);

  await clickRailTab(adminTab, '06', '/app/takvim');
  await adminTab.evalJs(`(() => {
    const item = [...document.querySelectorAll('.dx-queue--cal li')].find((li) => li.querySelector('.dx-kind.is-belge') && li.textContent.includes('33 TRS 202') && !li.querySelector('[data-locked-wo]'));
    item.querySelector('button').click();
    return true;
  })()`);
  await adminTab.waitFor(`window.location.pathname === '/app/is-emirleri' && Boolean(document.querySelector('form.dx-woform'))`);
  await adminTab.evalJs(`(() => { document.querySelector('form.dx-woform button[type="submit"]').click(); return true; })()`);
  await adminTab.waitFor(`!document.querySelector('form.dx-woform') && document.querySelector('.dx-toasts')?.textContent.includes('OLUSTURULDU')`);

  await adminTab.send('Page.reload', { ignoreCache: true });
  await adminTab.waitFor(`document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
  await clickRailTab(adminTab, '04', '/app/parcalar');
  const partLockedAfterF5 = await adminTab.evalJs(`(() => {
    const row = [...document.querySelectorAll('.dx-table tbody tr')].find((r) => r.textContent.includes('Hidrolik Pompa Filtresi'));
    return Boolean(row?.querySelector('button[data-locked-wo]'));
  })()`);
  assert.equal(partLockedAfterF5, true, 'F5 sonrası parca_id açık iş emri kilidi korunmalı');

  await clickRailTab(adminTab, '06', '/app/takvim');
  const docLockedAfterF5 = await adminTab.evalJs(`(() => {
    const item = [...document.querySelectorAll('.dx-queue--cal li')].find((li) => li.querySelector('.dx-kind.is-belge') && li.textContent.includes('33 TRS 202'));
    return Boolean(item?.querySelector('button[data-locked-wo]'));
  })()`);
  assert.equal(docLockedAfterF5, true, 'F5 sonrası kaynak_belge_anahtari açık iş emri kilidi korunmalı');

  // W2: 03 HAREKET -> + İÇE AKTAR çekmecesi -> 7 sütun YAKIT + toplu BAKIM -> F5
  await clickRailTab(adminTab, '03', '/app/hareketler');
  await adminTab.waitFor(`Boolean(document.querySelector('[data-testid="open-ledger-import-btn"]'))`);
  await adminTab.evalJs(`(() => { document.querySelector('[data-testid="open-ledger-import-btn"]').click(); return true; })()`);
  await adminTab.waitFor(`Boolean(document.querySelector('[aria-label="Toplu CSV İçe Aktarım"] [data-testid="ledger-csv-textarea"]'))`);

  const fuelCsv = [
    'PLAKA;TARİH;LİTRE;TUTAR;KM;İSTASYON;FİŞ NO',
    `34 TRS 101;${today};240,5;11.303,50;184650;Opet Gebze CDP İstasyonu;YKT-CDP-901`,
    `06 TRS 601;${today};85,0;3.995,00;6425,6;Saha Tanker CDP;YKT-CDP-902`,
  ].join('\n');

  await adminTab.evalJs(`(() => {
    const dr = document.querySelector('[aria-label="Toplu CSV İçe Aktarım"]');
    const ta = dr.querySelector('[data-testid="ledger-csv-textarea"]');
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    set.call(ta, ${JSON.stringify(fuelCsv)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    dr.querySelector('[data-testid="ledger-preview-btn"]').click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('[aria-label="Toplu CSV İçe Aktarım"] [data-testid="ledger-preview-table"]')?.textContent.includes('YKT-CDP-901')`);
  await adminTab.evalJs(`(() => { document.querySelector('[aria-label="Toplu CSV İçe Aktarım"] [data-testid="ledger-commit-btn"]').click(); return true; })()`);
  await adminTab.waitFor(`!document.querySelector('[aria-label="Toplu CSV İçe Aktarım"] [data-testid="ledger-csv-textarea"]') && document.querySelector('.dx-toasts')?.textContent.includes('ICE_AKTARILDI')`);

  await adminTab.evalJs(`(() => { document.querySelector('[data-testid="open-ledger-import-btn"]').click(); return true; })()`);
  await adminTab.waitFor(`Boolean(document.querySelector('[aria-label="Toplu CSV İçe Aktarım"] [data-testid="ledger-csv-textarea"]'))`);
  await adminTab.evalJs(`(() => {
    [...document.querySelectorAll('[aria-label="Toplu CSV İçe Aktarım"] .dx-seg button')].find((b) => b.textContent.includes('BAKIM')).click();
    return true;
  })()`);

  const bakimCsv = [
    'PLAKA;TARİH;BAKIM TÜRÜ;MALİYET;SAYAÇ;SERVİS ADI;FATURA NO;AÇIKLAMA',
    `34 TRS 101;${today};Periyodik Filtre CDP;15.400,00;184700;Gebze CDP Yetkili Servis;BKM-CDP-701;Yağ ve filtre seti`,
  ].join('\n');

  await adminTab.evalJs(`(() => {
    const dr = document.querySelector('[aria-label="Toplu CSV İçe Aktarım"]');
    const ta = dr.querySelector('[data-testid="ledger-csv-textarea"]');
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    set.call(ta, ${JSON.stringify(bakimCsv)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    dr.querySelector('[data-testid="ledger-preview-btn"]').click();
    return true;
  })()`);
  await adminTab.waitFor(`document.querySelector('[aria-label="Toplu CSV İçe Aktarım"] [data-testid="ledger-preview-table"]')?.textContent.includes('BKM-CDP-701')`);
  await adminTab.evalJs(`(() => { document.querySelector('[aria-label="Toplu CSV İçe Aktarım"] [data-testid="ledger-commit-btn"]').click(); return true; })()`);
  await adminTab.waitFor(`!document.querySelector('[aria-label="Toplu CSV İçe Aktarım"] [data-testid="ledger-csv-textarea"]') && document.querySelector('.dx-toasts')?.textContent.includes('ICE_AKTARILDI')`);

  await adminTab.send('Page.reload', { ignoreCache: true });
  await adminTab.waitFor(`window.location.pathname === '/app/hareketler' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);
  const ledgerAfterF5 = await adminTab.evalJs(`(() => {
    const t = document.querySelector('.dx-table')?.textContent || '';
    return {
      hasFuelStation: t.includes('Opet Gebze CDP İstasyonu'),
      hasFuelDoc: t.includes('YKT-CDP-901'),
      hasBakimService: t.includes('Gebze CDP Yetkili Servis'),
      hasBakimDoc: t.includes('BKM-CDP-701'),
    };
  })()`);
  assert.deepEqual(ledgerAfterF5, { hasFuelStation: true, hasFuelDoc: true, hasBakimService: true, hasBakimDoc: true });

  const svgAdmin = await adminTab.evalJs(SVG_ATTR_AUDIT_EXPR);
  assert.equal(svgAdmin.badCount, 0, `Admin SVG NaN/Inf: ${svgAdmin.bad.join(', ')}`);
  assert.equal(adminTab.pageErrors.length + adminTab.consoleErrors.length, 0, `Admin errors: ${[...adminTab.pageErrors, ...adminTab.consoleErrors].join(' | ')}`);
  await adminTab.close();

  // 2) DRIVER (BUG-21): Öncelik görünür & kaydedilir, Termin + Atanan gizli
  if (typeof resetAllRateLimiters === 'function') resetAllRateLimiters();
  const drvTab = await browser.openIsolatedPage();
  await drvTab.send('Page.navigate', { url: `${feOrigin}/login` });
  await drvTab.waitFor(`Boolean(document.querySelector('form.login__form input[type="email"]'))`);
  await submitLoginCreds(drvTab, 'murat.kaya@trussdemo.com.tr');
  await drvTab.waitFor(`window.location.pathname === '/app' && document.querySelector('.db-shell')?.dataset.liveReady === '1'`);

  await clickRailTab(drvTab, '05', '/app/is-emirleri');
  await drvTab.evalJs(`(() => {
    [...document.querySelectorAll('.dx-ph button')].find((b) => b.textContent.includes('YENİ EMİR')).click();
    return true;
  })()`);
  await drvTab.waitFor(`Boolean(document.querySelector('form.dx-woform'))`);
  const drvFormAudit = await drvTab.evalJs(`(() => ({
    hasPrioSeg: Boolean(document.querySelector('form.dx-woform [aria-label="Öncelik"]')),
    hasTerminInput: Boolean(document.querySelector('form.dx-woform input[type="date"]')),
    hasAtananLabel: [...document.querySelectorAll('form.dx-woform .dx-field__l')].some((s) => s.textContent.includes('atanan')),
  }))()`);
  assert.deepEqual(drvFormAudit, { hasPrioSeg: true, hasTerminInput: false, hasAtananLabel: false });

  await drvTab.evalJs(`(() => {
    const f = document.querySelector('form.dx-woform');
    const sel = f.querySelector('select[aria-label="İş emri varlık seçimi"]');
    const setSel = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    const opt = [...sel.options].find((o) => o.value);
    setSel.call(sel, opt.value); sel.dispatchEvent(new Event('change', { bubbles: true }));
    const inp = f.querySelector('input[placeholder*="Hidrolik"]');
    const setIn = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setIn.call(inp, 'Sağ ayna rezistans arızası CDP'); inp.dispatchEvent(new Event('input', { bubbles: true }));
    [...f.querySelectorAll('[aria-label="Öncelik"] button')].find((b) => b.textContent.includes('KRİTİK')).click();
    return true;
  })()`);
  await drvTab.waitFor(`document.querySelector('form.dx-woform [aria-label="Öncelik"] button.is-on')?.textContent.includes('KRİTİK')`);
  await drvTab.evalJs(`(() => { document.querySelector('form.dx-woform button[type="submit"]').click(); return true; })()`);
  await drvTab.waitFor(`!document.querySelector('form.dx-woform') && document.querySelector('.dx-toasts')?.textContent.includes('OLUSTURULDU')`);

  const drvWoDb = (await pool.query(`SELECT oncelik, planlanan_tarih, servis_adi FROM is_emirleri WHERE baslik = 'Sağ ayna rezistans arızası CDP' LIMIT 1`)).rows[0];
  assert.equal(drvWoDb.oncelik, 'kritik');
  assert.equal(drvWoDb.planlanan_tarih, null);
  assert.equal(drvWoDb.servis_adi, null);
  assert.equal(drvTab.pageErrors.length + drvTab.consoleErrors.length, 0);
  await drvTab.close();

  return {
    w1ItemsPersistedAfterF5: 2,
    w1LocksPersistedAfterF5: true,
    w1DriverPrioritySaved: 'kritik',
    w2Fuel7ColAndBakimPersistedAfterF5: true,
    svgNaNCount: 0,
  };
}
