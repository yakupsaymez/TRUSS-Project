const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const { setTenantReadOnlyState, invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser, loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

async function requestRaw(baseUrl, reqPath, token) {
  const res = await fetch(`${baseUrl}${reqPath}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, buf, text: buf.toString('utf8') };
}

describe('EVRE 10 — V3.6-P3: 30/60/90G Kestirimci Duruş & Nakit Takvimi + Şantiye Toplu A4 İSG Kapı Manifestosu', () => {
  let srv, beforeSnap, org, adm, tokAdm, tokChief, tokRestFm, tokDrv, today, v301, v302, v303;

  before(async () => {
    invalidateTenantReadOnlyCache();
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();
    today = bugunTR();
    org = await createTestOrg('v36p3');

    adm = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'p3Adm' });
    const siteChief = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'p3Chief', yetkiler: { finans: false, bakim: true, envanter: true, zimmet: true } });
    const restFm = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'p3RestFm', yetkiler: { finans: false, yakit: false, bakim: false, envanter: false, zimmet: false, ekip: false } });
    const drv = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'p3Drv', yetkiler: { yakit: true } });

    tokAdm = (await loginUser(srv.baseUrl, adm.email)).body.token;
    tokChief = (await loginUser(srv.baseUrl, siteChief.email)).body.token;
    tokRestFm = (await loginUser(srv.baseUrl, restFm.email)).body.token;
    tokDrv = (await loginUser(srv.baseUrl, drv.email)).body.token;

    const dValid = gunEkleTR(today, 140), dSoon20 = gunEkleTR(today, 20), dPast5 = gunEkleTR(today, -5);
    const dAgo10 = gunEkleTR(today, -10), dAgo5 = gunEkleTR(today, -5);
    const vIns = await pool.query(
      `INSERT INTO araclar (plaka, kategori, marka, model, yil, sayac_tipi, guncel_km, guncel_calisma_saati, son_konum_adi, muayene_tarihi, sigorta_tarihi, kasko_tarihi, arsivlendi_mi, org_id)
       VALUES ('34 PRD 301', 'Kamyon', 'Mercedes-Benz', 'Arocs', 2024, 'KM', 19500, 0, 'Mersin Liman', $2, $2, $2, FALSE, $1),
              ('06 PRD 302', 'İş Makinesi', 'CAT', '336 <script>alert(1)</script>', 2024, 'SMH', 0, 490, 'Ankara Metro', $3, $4, $2, FALSE, $1),
              ('35 PRD 303', 'Otomobil', 'Ford', 'Courier', 2025, 'KM', 12000, 0, 'İzmir Depo', $2, $2, $2, FALSE, $1)
       RETURNING arac_id`,
      [org.org_id, dValid, dSoon20, dPast5]
    );
    [v301, v302, v303] = vIns.rows.map((r) => r.arac_id);

    await pool.query(
      `INSERT INTO parca_takip (arac_id, parca_adi, son_degisim_km, degisim_araligi_km, maliyet)
       VALUES ($1, 'Fren Balatası', 0, 20000, 0), ($2, 'Hidrolik Filtre', 0, 500, 0), ($3, 'Debriyaj Seti', 0, 20000, 0)`,
      [v301, v302, v303]
    );
    await pool.query(
      `INSERT INTO yakitlar (arac_id, tarih, litre, tutar, km, olusturan_user_id)
       VALUES ($1, $2::date, 120, 5200, 18500, $4), ($1, $3::date, 115, 5000, 19500, $4)`,
      [v301, dAgo10, today, adm.user_id]
    );
    await pool.query(
      `INSERT INTO sayac_okumalari (org_id, arac_id, okuyan_user_id, sayac_tipi, sayac_degeri, kaynak, okuma_tarihi)
       VALUES ($1, $2, $3, 'SMH', 440, 'MANUEL', $4::date), ($1, $2, $3, 'SMH', 490, 'MANUEL', $5::date), ($1, $6, $3, 'KM', 12000, 'MANUEL', $5::date)`,
      [org.org_id, v302, adm.user_id, dAgo5, today, v303]
    );
    await pool.query(
      `INSERT INTO bakimlar (arac_id, bakim_tipi, tarih, km, maliyet, olusturan_user_id)
       VALUES ($1, 'Periyodik KM Bakım', $3::date, 18500, 6400, $5), ($2, 'Hidrolik SMH Bakım', $4::date, 440, 18500, $5)`,
      [v301, v302, dAgo10, dAgo5, adm.user_id]
    );
  });

  after(async () => {
    resetAllRateLimiters();
    stopAllRateLimiterCleanups();
    if (srv) await srv.close();
    if (org?.org_id) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const aracIds = (await client.query('SELECT arac_id FROM araclar WHERE org_id = $1', [org.org_id])).rows.map((r) => r.arac_id);
        for (const [sql, p] of [
          ['DELETE FROM belge_kasasi WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM zimmet_muayeneleri WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM arac_sofor_atamalari WHERE arac_id = ANY($1::int[])', [aracIds]],
          ['DELETE FROM yakit_anomalileri WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM yakitlar WHERE arac_id = ANY($1::int[])', [aracIds]],
          ['DELETE FROM bakimlar WHERE arac_id = ANY($1::int[])', [aracIds]],
          ['DELETE FROM is_emirleri WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM sayac_okumalari WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM parca_takip WHERE arac_id = ANY($1::int[])', [aracIds]],
          ['DELETE FROM bildirim_olaylari WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM denetim_kayitlari WHERE org_id = $1', [org.org_id]],
          ['DELETE FROM araclar WHERE org_id = $1', [org.org_id]],
          ['DELETE FROM users WHERE org_id = $1', [org.org_id]],
          ['DELETE FROM organizations WHERE org_id = $1', [org.org_id]],
        ]) await client.query(sql, p);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => null);
        throw err;
      } finally { client.release(); }
    }
    invalidateTenantReadOnlyCache();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) 4-Kaynak Sayaç Hızı, MODEL 5 (KM vs SMH) Medyan Ayrımı & MODEL 1 YETERSIZ_SAYAC_GECMISI Kanıtı', async () => {
    const r = await requestJson(srv.baseUrl, '/api/raporlar/kestirimci-takvim?ufuk=90', { token: tokAdm });
    assert.deepEqual([r.status, r.body.financeMasked], [200, false]);
    assert.deepEqual(r.body.poolMedians, { KM: 6400, SMH: 18500 });

    const evKm = r.body.events.find((e) => e.plaka === '34 PRD 301' && e.tur === 'PARCA_BAKIM');
    const evSmh = r.body.events.find((e) => e.plaka === '06 PRD 302' && e.tur === 'PARCA_BAKIM');
    const evMuayene = r.body.events.find((e) => e.plaka === '06 PRD 302' && e.altTur === 'MUAYENE');
    assert.deepEqual([evKm.gunlukHiz, evKm.kalanGun, evKm.dilim, evKm.tahminiMaliyetTl, evKm.maliyetKaynagi], [100, 5, 'ACIL_0_30G', 6400, 'GECMIS_MEDYAN']);
    assert.deepEqual([evSmh.gunlukHiz, evSmh.kalanGun, evSmh.dilim, evSmh.tahminiMaliyetTl, evSmh.maliyetKaynagi], [10, 1, 'ACIL_0_30G', 18500, 'GECMIS_MEDYAN']);
    assert.deepEqual([evMuayene.tur, evMuayene.kalanGun, evMuayene.dilim], ['YASAL_VADE', 20, 'ACIL_0_30G']);

    assert.deepEqual([r.body.unprojectedVehicles.length, r.body.unprojectedVehicles[0].plaka, r.body.unprojectedVehicles[0].durum], [1, '35 PRD 303', 'YETERSIZ_SAYAC_GECMISI']);
    assert.equal(r.body.events.some((e) => e.plaka === '35 PRD 303'), false);

    const sites = new Map(r.body.siteDowntime.map((s) => [s.sahaAdi, s]));
    assert.deepEqual([sites.get('Mersin Liman')?.kmVehicleCount, sites.get('Mersin Liman')?.estimatedCashTl], [1, 6400]);
    assert.deepEqual([sites.get('Ankara Metro')?.smhMachineCount, sites.get('Ankara Metro')?.estimatedCashTl], [1, 18500]);
  });

  it('2) MODEL 3 Finans Gizlilik Duvarı (finans:false Şantiye Şefi) & CSV Maskeleme', async () => {
    const r = await requestJson(srv.baseUrl, '/api/raporlar/kestirimci-takvim?ufuk=90', { token: tokChief });
    assert.deepEqual([r.status, r.body.canFinance, r.body.financeMasked, r.body.poolMedians, r.body.summary.totalEstimatedCashTl], [200, false, true, null, null]);
    assert.ok(r.body.events.length >= 3 && r.body.events.every((e) => e.tahminiMaliyetTl === null && e.maliyetKaynagi === 'FINANS_KILITLI'));
    assert.ok(r.body.siteDowntime.every((s) => s.estimatedCashTl === null));

    const csvRes = await requestRaw(srv.baseUrl, '/api/raporlar/export/kestirimci-takvim.csv?ufuk=90', tokChief);
    assert.deepEqual([csvRes.status, csvRes.buf[0], csvRes.buf[1], csvRes.buf[2]], [200, 0xef, 0xbb, 0xbf]);
    assert.equal(csvRes.text.includes('FİNANS KİLİTLİ') && !csvRes.text.includes('6400') && !csvRes.text.includes('18500'), true);
  });

  it('3) Şantiye Toplu A4 İSG Kapı Manifestosu: Engel-Öncelikli Sıralama, SHA-256, XSS & CSP Kalkanı', async () => {
    const rJson = await requestJson(srv.baseUrl, '/api/raporlar/santiye-isg-manifesto?format=json', { token: tokChief });
    assert.equal(rJson.status, 200);
    assert.match(rJson.body.manifestoHash, /^[a-f0-9]{64}$/);
    assert.equal(rJson.body.rows[0].plaka, '06 PRD 302');
    assert.match(rJson.body.rows[0].kapi_karari, /Saha Girişi Engelli/i);

    const rHtml = await requestRaw(srv.baseUrl, '/api/raporlar/santiye-isg-manifesto?format=html', tokAdm);
    const csp = rHtml.headers.get('content-security-policy') || '';
    assert.equal(rHtml.status === 200 && csp.includes("default-src 'none'") && csp.includes('sandbox'), true);
    assert.equal(rHtml.headers.get('x-isg-verification-hash'), rJson.body.manifestoHash);
    assert.match(rHtml.text, /@media print/);
    assert.equal(!rHtml.text.includes('<script>') && rHtml.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
    assert.equal(/SAHA_GIRIS_UYGUN|SAHA_GIRIS_ENGELLI|SARTLI_UYARI|YAKLASIYOR_30G|SURESI_DOLMUS/.test(rHtml.text), false);

    const rAnk = await requestJson(srv.baseUrl, '/api/raporlar/santiye-isg-manifesto?format=json&saha=Ankara', { token: tokAdm });
    assert.deepEqual([rAnk.status, rAnk.body.rows.length, rAnk.body.rows[0].saha], [200, 1, 'Ankara Metro']);
  });

  it('4) RBAC (DRIVER & Kısıtlı FM -> 403), Askıdaki Kiracı GET=200, Satır Tavanları & Paket (dash-core < 184.0, op <= 188.5) Kilidi', async () => {
    for (const tok of [tokDrv, tokRestFm]) {
      assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/kestirimci-takvim', { token: tok })).status, 403);
      assert.equal((await requestRaw(srv.baseUrl, '/api/raporlar/export/kestirimci-takvim.csv', tok)).status, 403);
      assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/santiye-isg-manifesto', { token: tok })).status, 403);
    }

    await setTenantReadOnlyState({ orgId: org.org_id, suspended: true, reason: 'P3 askı testi', actorLabel: 'test' });
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/kestirimci-takvim', { token: tokAdm })).status, 200);
    assert.equal((await requestRaw(srv.baseUrl, '/api/raporlar/export/kestirimci-takvim.csv', tokAdm)).status, 200);
    assert.equal((await requestRaw(srv.baseUrl, '/api/raporlar/santiye-isg-manifesto?format=html', tokAdm)).status, 200);
    await setTenantReadOnlyState({ orgId: org.org_id, suspended: false, reason: 'P3 askı kaldırıldı', actorLabel: 'test' });

    for (const [rel, cap] of [
      ['Frontend/src/dashboard/components/ShellActionHost.jsx', 95], ['Frontend/src/dashboard/components/CommandPaletteModal.jsx', 190],
      ['Frontend/src/dashboard/views/Calendar.jsx', 195], ['Frontend/src/dashboard/views/Parts.jsx', 215],
      ['Frontend/src/dashboard/views/FieldMap.jsx', 220], ['Frontend/src/dashboard/Dashboard.jsx', 230],
      ['Frontend/src/services/api.js', 160], ['Backend/services/predictiveHorizonService.js', 215],
      ['Backend/services/siteIsgManifestoService.js', 195], ['Backend/controllers/predictiveSiteIsgController.js', 115],
      ['Frontend/src/dashboard/components/drawers/predictiveSiteIsgClient.js', 100], ['Frontend/src/dashboard/components/drawers/PredictiveHorizonTab.jsx', 195],
      ['Frontend/src/dashboard/components/drawers/SiteIsgManifestoTab.jsx', 190], ['Frontend/src/dashboard/components/drawers/PredictiveIsgDrawer.jsx', 95],
      ['Backend/tests/evre10-v36-p3-predictive-site-isg.test.js', 215],
    ]) {
      const l = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(l > 0 && l <= cap, `${rel} satır tavanı aşıldı: ${l} > ${cap}`);
    }

    const distDir = path.join(ROOT_DIR, 'Frontend/dist');
    if (!fs.existsSync(path.join(distDir, 'assets'))) execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'pipe' });
    const gateMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href);
    const chunkRes = gateMod.auditDistChunks(distDir);
    assert.ok(chunkRes.status === 'PASS' && chunkRes.maxOperationalChunkKb <= 188.5, `op chunk aşıldı: ${chunkRes.maxOperationalChunkKb}`);
    const dashCore = fs.readdirSync(path.join(distDir, 'assets')).find((n) => /^dash-core-[^/]+\.js$/.test(n));
    const dashCoreKb = +(fs.statSync(path.join(distDir, 'assets', dashCore)).size / 1024).toFixed(1);
    assert.ok(dashCoreKb < 184.0, `dash-core aşıldı: ${dashCoreKb} KB >= 184.0 KB`);
  });
});
