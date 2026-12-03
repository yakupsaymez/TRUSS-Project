const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT_DIR, rel)).href);
const countLines = (s) => (s.length === 0 ? 0 : s.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').length);

describe('EVRE 7 — PAKET 3 (FUNC-P2): Form Alanları, Zimmet Kapanışı, >250 Satır TCO Matematiği, Sayfalama ve dataEvents', () => {
  let srv, beforeSnap;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    resetAllRateLimiters();
    srv = await startTestServer();
  });

  after(async () => {
    try {
      await cleanupTestSuite();
      const afterSnap = await takeExternalSnapshot();
      assert.deepEqual(afterSnap, beforeSnap, 'FUNC-P2 demo/dış kiracı satırlarını kirletmemelidir');
    } finally {
      if (srv) await srv.close();
      stopAllRateLimiterCleanups();
    }
  });

  it('1) araclar depo_kapasitesi_l & hedef_tuketim CRUD döngüsü ve POST /api/yakitlar depo_asimi anomalisi', async () => {
    const org = await createTestOrg('fp2Asset');
    const adm = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'fp2Adm1' });
    const tok = (await loginUser(srv.baseUrl, adm.email)).body.token;

    const createRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tok,
      body: { plaka: '34 FP2 101', kategori: 'Çekici', marka: 'Volvo', model: 'FH 500', yil: 2025, sayac_tipi: 'KM', guncel_km: 12000, depo_kapasitesi_l: 400, hedef_tuketim: 29.5 },
    });
    assert.equal(createRes.status, 201);
    const aracId = createRes.body.arac.arac_id;
    assert.deepEqual([Number(createRes.body.arac.depo_kapasitesi_l), Number(createRes.body.arac.hedef_tuketim)], [400, 29.5]);

    const updRes = await requestJson(srv.baseUrl, `/api/araclar/${aracId}`, {
      method: 'PUT', token: tok,
      body: { plaka: '34 FP2 101', kategori: 'Çekici', marka: 'Volvo', model: 'FH 500', yil: 2025, sayac_tipi: 'KM', guncel_km: 12000, depo_kapasitesi_l: 450, hedef_tuketim: 31.2 },
    });
    assert.equal(updRes.status, 200);

    const listRes = await requestJson(srv.baseUrl, '/api/araclar?arsiv=dahil', { token: tok });
    const fetched = listRes.body.araclar.find((a) => Number(a.arac_id) === Number(aracId));
    assert.deepEqual([Number(fetched.depo_kapasitesi_l), Number(fetched.hedef_tuketim)], [450, 31.2]);

    const fuelRes = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tok,
      body: { arac_id: aracId, yakit_tipi: 'AdBlue', tarih: bugunTR(), litre: 500, tutar: 22500, km: 12500 },
    });
    assert.equal(fuelRes.status, 201);

    const anomRes = await pool.query('SELECT tip, seviye FROM yakit_anomalileri WHERE arac_id = $1', [aracId]);
    assert.equal(anomRes.rows.some((r) => r.tip === 'depo_asimi' && r.seviye === 'kritik'), true);
  });

  it('2) TESLIM_ETME kapat_zimmet: true atomik zimmet sonlandırma (RBAC dahil) ve lastik iş emri kategori kalıcılığı', async () => {
    const org = await createTestOrg('fp2Flow');
    const adm = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'fp2Adm2' });
    const drv = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'fp2Drv2', yetkiler: { yakit: true } });
    const tokAdm = (await loginUser(srv.baseUrl, adm.email)).body.token;
    const tokDrv = (await loginUser(srv.baseUrl, drv.email)).body.token;

    const aracId = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdm,
      body: { plaka: '34 FP2 202', kategori: 'Kamyon', marka: 'MAN', model: 'TGS', yil: 2024, sayac_tipi: 'KM', guncel_km: 40000 },
    })).body.arac.arac_id;
    assert.equal((await requestJson(srv.baseUrl, '/api/admin/assign', { method: 'POST', token: tokAdm, body: { arac_id: aracId, sofor_user_id: drv.user_id } })).status, 201);
    const atamaId = Number((await pool.query('SELECT atama_id FROM arac_sofor_atamalari WHERE arac_id = $1 AND aktif = TRUE', [aracId])).rows[0].atama_id);

    const drvCloseTry = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaId}/muayeneler`, {
      method: 'POST', token: tokDrv, body: { muayene_tipi: 'TESLIM_ETME', muayene_tarihi: bugunTR(), sayac_degeri: 40100, kapat_zimmet: true },
    });
    assert.equal(drvCloseTry.status, 403);

    const admCloseRes = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaId}/muayeneler`, {
      method: 'POST', token: tokAdm, body: { muayene_tipi: 'TESLIM_ETME', muayene_tarihi: bugunTR(), sayac_degeri: 40150, kapat_zimmet: true },
    });
    assert.equal(admCloseRes.status, 201);
    const zRow = (await pool.query('SELECT aktif, teslim_tarihi FROM arac_sofor_atamalari WHERE atama_id = $1', [atamaId])).rows[0];
    assert.equal(zRow.aktif, false);
    assert.notEqual(zRow.teslim_tarihi, null);

    const woCreate = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokAdm,
      body: { arac_id: aracId, baslik: 'Ön aks lastik değişimi', kategori: 'lastik', oncelik: 'yuksek', servis_adi: 'Saha Mobil Lastik Ekibi' },
    });
    assert.equal(woCreate.status, 201);
    assert.equal(woCreate.body.is_emri.kategori, 'lastik');

    const woPatch = await requestJson(srv.baseUrl, `/api/is-emirleri/${woCreate.body.is_emri.is_emri_id}`, {
      method: 'PATCH', token: tokAdm,
      body: { baslik: 'Ön ve arka aks lastik değişimi', kategori: 'lastik', servis_adi: 'Merkez Lastik Atölyesi' },
    });
    assert.equal(woPatch.status, 200);
    assert.equal(woPatch.body.is_emri.kategori, 'lastik');
  });

  it('3) >250 yakıt kaydında kesintisiz SQL km_kullanim / derive.js birim maliyet ve /api/geri-bildirim sayfalama', async () => {
    const org = await createTestOrg('fp2Math');
    const adm = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'fp2Adm3' });
    const tokAdm = (await loginUser(srv.baseUrl, adm.email)).body.token;
    const today = bugunTR(), curYm = today.slice(0, 7);

    const aracId = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdm,
      body: { plaka: '34 FP2 303', kategori: 'Çekici', marka: 'Scania', model: 'R500', yil: 2025, sayac_tipi: 'KM', guncel_km: 10000 },
    })).body.arac.arac_id;

    const kmList = Array.from({ length: 261 }, (_, i) => 10000 + i * 100);
    await pool.query(
      `INSERT INTO yakitlar (arac_id, yakit_tipi, tarih, litre, tutar, km) SELECT $1, 'Motorin (EuroDiesel)', $2::date, 10, 500, unnest($3::numeric[])`,
      [aracId, today, kmList]
    );

    const trendRes = await requestJson(srv.baseUrl, `/api/raporlar/aylik-trend?baslangic=${gunEkleTR(today, -5)}&bitis=${today}`, { token: tokAdm });
    assert.equal(trendRes.status, 200);
    const curRow = trendRes.body.find((r) => r.ay === curYm);
    assert.deepEqual([Number(curRow.km_kullanim), Number(curRow.km_yakit)], [26000, 130500]);

    const deriveMod = await importEsm('Frontend/src/dashboard/data/derive.js');
    const truncatedBucket = [{ ym: curYm, yakit: 125000, bakim: 0, litre: 2500, n: 1, toplam: 125000, kullanim: 24900, birim: 125000 / 24900, kmToplam: 125000, kmKullanim: 24900, kmBirim: 125000 / 24900, smhToplam: 0, smhKullanim: 0, smhBirim: 0 }];
    const merged = deriveMod.mergeServerTrend(truncatedBucket, trendRes.body, 'KM')[0];
    assert.equal(merged.kmKullanim, 26000);
    assert.equal(Math.round(merged.birim * 10000), Math.round((130500 / 26000) * 10000));

    for (let i = 1; i <= 5; i += 1) {
      await requestJson(srv.baseUrl, '/api/geri-bildirim', { method: 'POST', token: tokAdm, body: { kategori: 'DESTEK', baslik: `Sayfa #${i}`, mesaj: `Kurumsal sayfalama doğrulama mesajı ${i}.` } });
    }
    const rawResp = await fetch(`${srv.baseUrl}/api/geri-bildirim?limit=2&offset=2`, { headers: { Authorization: `Bearer ${tokAdm}` } });
    const rawBody = await rawResp.json();
    assert.deepEqual([rawResp.status, rawBody.toplam, rawBody.limit, rawBody.offset, rawBody.geri_bildirimler.length, rawResp.headers.get('x-total-count')], [200, 5, 2, 2, 2, '5']);
  });

  it('4) DATA_SCOPES.ALL sözleşmesi, boş şablon/telematik başlangıcı, UTC+3 gece yarısı ve satır tavanları', async () => {
    globalThis.window = new EventTarget();
    const eventsMod = await importEsm('Frontend/src/utils/dataEvents.js');
    assert.equal(eventsMod.DATA_SCOPES.ALL, 'ALL');
    let hitScoped = 0;
    const unsub = eventsMod.subscribeDataChanged([eventsMod.DATA_SCOPES.VEHICLE], () => { hitScoped += 1; });
    eventsMod.emitDataChanged(eventsMod.DATA_SCOPES.ALL, { source: 'test' });
    unsub();
    assert.equal(hitScoped, 1);

    const tplMod = await importEsm('Frontend/src/dashboard/components/drawers/csvTemplateHelper.js');
    assert.equal(tplMod.buildCustodyTemplateCsv(), 'Plaka;İhlal Tarihi;Saat;Tutanak No\n');
    assert.equal(tplMod.buildLedgerTemplateCsv('YAKIT', 'UTTS_GIB').includes('34 TRS'), false);
    assert.equal(tplMod.buildTelematicsSchemaTemplate('TRIO_MOBIL').includes('34 TRS'), false);

    const fmtMod = await importEsm('Frontend/src/dashboard/data/format.js');
    assert.equal(fmtMod.todayIso(new Date('2026-12-02T21:30:00Z')), '2026-12-03');
    const isgClientSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/custodyIsgClient.js'), 'utf8');
    assert.equal(isgClientSrc.includes('new Date().toISOString().slice(0, 10)'), false);
    assert.equal(isgClientSrc.includes('todayIso()'), true);

    const telDrawerSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/TelematicsBridgeDrawer.jsx'), 'utf8');
    const telClientSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/telematicsClient.js'), 'utf8');
    assert.match(telDrawerSrc, /useState\(''\)/);
    assert.equal(/34 TRS|06 TRS/.test(telClientSrc), false);

    for (const [rel, cap] of [
      ['Frontend/src/dashboard/components/drawers/csvTemplateHelper.js', 75],
      ['Frontend/src/dashboard/components/drawers/CustodyLookupDrawer.jsx', 195],
      ['Frontend/src/dashboard/components/drawers/custodyIsgClient.js', 225],
      ['Frontend/src/dashboard/components/drawers/TelematicsBridgeDrawer.jsx', 195],
      ['Frontend/src/dashboard/views/Fleet.jsx', 275],
      ['Frontend/src/dashboard/views/dossier/VaultTab.jsx', 264],
      ['Frontend/src/services/offlineFieldOutbox.js', 215],
      ['Backend/tests/evre7-func-p2-pagination-math-workflows.test.js', 210],
    ]) {
      const l = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(l <= cap, `${rel} satır tavanı aşıldı: ${l} > ${cap}`);
    }
  });
});
