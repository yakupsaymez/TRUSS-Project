const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../scripts/migrate');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

describe('EVRE 2 — PAKET 1 (E2-P1): ADD-01 + ADD-02 + ADD-03 + ADD-25 + OPUS-08 PG16 Süiti', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let orgA, orgB, adminA, fmNoEnvA, fmNoFinA, drvAssignedA, drvIdleA, adminB;
  let tokAdminA, tokFmNoEnvA, tokFmNoFinA, tokDrvAssignedA, tokDrvIdleA, tokAdminB;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-e2p1-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    orgA = await createTestOrg('e2p1A');
    orgB = await createTestOrg('e2p1B');

    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'e2AdmA' });
    fmNoEnvA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'e2FmNoEnv', yetkiler: { envanter: false, yakit: true, bakim: true, finans: true } });
    fmNoFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'e2FmNoFin', yetkiler: { envanter: true, yakit: true, bakim: true, finans: false } });
    drvAssignedA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e2DrvAsg', yetkiler: { yakit: true } });
    drvIdleA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e2DrvIdle', yetkiler: {} });
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'e2AdmB' });

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmNoEnvA = (await loginUser(srv.baseUrl, fmNoEnvA.email)).body.token;
    tokFmNoFinA = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
    tokDrvAssignedA = (await loginUser(srv.baseUrl, drvAssignedA.email)).body.token;
    tokDrvIdleA = (await loginUser(srv.baseUrl, drvIdleA.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;
  });

  after(async () => {
    if (prevVaultDir === undefined) delete process.env.DOC_VAULT_LOCAL_DIR;
    else process.env.DOC_VAULT_LOCAL_DIR = prevVaultDir;
    if (tmpVaultDir && fs.existsSync(tmpVaultDir)) fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) ADD-01: 4 kademeli katalog + KM ve SMH (6420.4) varlık oluşturma + UNIQUE(org_id,plaka) 409 + envanter:false/DRIVER 403', async () => {
    const kats = await requestJson(srv.baseUrl, '/api/katalog/kategoriler', { token: tokAdminA });
    assert.equal(kats.status, 200);
    assert.ok(Array.isArray(kats.body.kategoriler));

    const kmCreate = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: {
        plaka: ' 34  e2p1 101 ', kategori: 'Çekici', marka: 'Mercedes-Benz', model: 'Actros 1851',
        yil: 2025, sayac_tipi: 'KM', guncel_km: 48250,
        muayene_tarihi: '2027-05-10', sigorta_tarihi: '2026-12-20', kasko_tarihi: '2027-09-01',
        mulkiyet_tipi: 'OZMAL', notlar: 'E2-P1 test açılışı',
      },
    });
    assert.equal(kmCreate.status, 201);
    assert.equal(kmCreate.body.arac.plaka, '34 E2P1 101');
    assert.equal(Number(kmCreate.body.arac.guncel_km), 48250);
    const kmId = kmCreate.body.arac.arac_id;

    assert.ok((await pool.query('SELECT COUNT(*)::int AS c FROM parca_takip WHERE arac_id = $1', [kmId])).rows[0].c >= 6);
    const audCreate = await pool.query("SELECT org_id FROM denetim_kayitlari WHERE varlik_tipi = 'arac' AND varlik_id = $1 AND eylem = 'ARAC_EKLENDI'", [kmId]);
    assert.equal(audCreate.rowCount, 1);
    assert.equal(audCreate.rows[0].org_id, orgA.org_id);

    const smhCreate = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '06 e2p1 601', kategori: 'İş Makinesi', marka: 'Caterpillar', model: '336 Next Gen', yil: 2024, sayac_tipi: 'SMH', guncel_calisma_saati: 6420.4 },
    });
    assert.equal(smhCreate.status, 201);
    assert.equal(Number(smhCreate.body.arac.guncel_calisma_saati), 6420.4);
    assert.equal(Number(smhCreate.body.arac.guncel_km), 0);

    const dupSameOrg = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA, body: { plaka: '34 E2P1 101', marka: 'Volvo', model: 'FH', yil: 2024 },
    });
    assert.equal(dupSameOrg.status, 409);
    assert.equal(dupSameOrg.body.code, 'PLATE_ALREADY_EXISTS');
    assert.equal((await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminB, body: { plaka: '34 E2P1 101', marka: 'Volvo', model: 'FH', yil: 2024 },
    })).status, 201);

    for (const tok of [tokDrvAssignedA, tokFmNoEnvA]) {
      assert.equal((await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tok, body: { plaka: '34 NOENV 99', marka: 'Ford', model: 'Transit', yil: 2024 } })).status, 403);
      assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${kmId}`, { method: 'PUT', token: tok, body: { plaka: '34 E2P1 101', marka: 'Mercedes-Benz', model: 'Actros 1851', yil: 2025 } })).status, 403);
      assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${kmId}`, { method: 'DELETE', token: tok })).status, 403);
    }
  });

  it('2) ADD-02 (OPUS-03): 3 yasal vade güncelleme/temizleme + karşı sayaç korunumu + 422 SAYAC_KRONOLOJI_IHLALI', async () => {
    const vRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: {
        plaka: '06 E2P1 602', kategori: 'İş Makinesi', marka: 'Volvo', model: 'L120H', yil: 2024,
        sayac_tipi: 'SMH', guncel_calisma_saati: 1250.6, muayene_tarihi: '2027-01-15', sigorta_tarihi: '2027-02-15', kasko_tarihi: '2027-03-15',
      },
    });
    const smhId = vRes.body.arac.arac_id;
    await pool.query('UPDATE araclar SET guncel_km = 950 WHERE arac_id = $1', [smhId]);

    const updOk = await requestJson(srv.baseUrl, `/api/araclar/${smhId}`, {
      method: 'PUT', token: tokAdminA,
      body: { plaka: '06 E2P1 602', marka: 'Volvo', model: 'L120H', yil: 2024, sayac_tipi: 'SMH', guncel_calisma_saati: 1255.8, muayene_tarihi: '2027-06-20', sigorta_tarihi: null, kasko_tarihi: '2027-10-05' },
    });
    assert.equal(updOk.status, 200);
    const dbRow = (await pool.query('SELECT kategori, guncel_km, guncel_calisma_saati, muayene_tarihi::text AS m, sigorta_tarihi::text AS s, kasko_tarihi::text AS k FROM araclar WHERE arac_id = $1', [smhId])).rows[0];
    assert.deepEqual([dbRow.kategori, Number(dbRow.guncel_km), Number(dbRow.guncel_calisma_saati), dbRow.m, dbRow.s, dbRow.k], ['İş Makinesi', 950, 1255.8, '2027-06-20', null, '2027-10-05']);

    const rew = await requestJson(srv.baseUrl, `/api/araclar/${smhId}`, {
      method: 'PUT', token: tokAdminA, body: { plaka: '06 E2P1 602', marka: 'Volvo', model: 'L120H', yil: 2024, sayac_tipi: 'SMH', guncel_calisma_saati: 1200.0 },
    });
    assert.equal(rew.status, 422);
    assert.equal(rew.body.code, 'SAYAC_KRONOLOJI_IHLALI');
  });

  it('3) ADD-03: Açılış şablonlu sıfır geçmişli aracın temiz silinmesi vs sicilli araçta 409 VEHICLE_HAS_HISTORY', async () => {
    const fresh = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA, body: { plaka: '34 E2P1 DEL', marka: 'Ford', model: 'F-Max', yil: 2025, sayac_tipi: 'KM', guncel_km: 500 },
    });
    const freshId = fresh.body.arac.arac_id;
    await requestJson(srv.baseUrl, `/api/araclar/${freshId}`, {
      method: 'PUT', token: tokAdminA, body: { plaka: '34 E2P1 DEL', marka: 'Ford', model: 'F-Max', yil: 2025, sayac_tipi: 'KM', guncel_km: 650 },
    });
    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${freshId}`, { method: 'DELETE', token: tokAdminA })).status, 200);
    assert.equal((await pool.query('SELECT 1 FROM araclar WHERE arac_id = $1', [freshId])).rowCount, 0);
    assert.equal((await pool.query('SELECT 1 FROM parca_takip WHERE arac_id = $1', [freshId])).rowCount, 0);

    const withPart = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA, body: { plaka: '34 E2P1 PRC', marka: 'Scania', model: 'R500', yil: 2024, sayac_tipi: 'KM', guncel_km: 25000 },
    });
    const partVehId = withPart.body.arac.arac_id;
    await requestJson(srv.baseUrl, '/api/parcalar', {
      method: 'POST', token: tokAdminA, body: { arac_id: partVehId, parca_adi: 'Özel Retarder Filtresi', son_degisim_km: 20000, degisim_araligi_km: 50000, son_degisim_tarihi: '2026-02-10', maliyet: 6400 },
    });
    const delBlocked = await requestJson(srv.baseUrl, `/api/araclar/${partVehId}`, { method: 'DELETE', token: tokAdminA });
    assert.equal(delBlocked.status, 409);
    assert.equal(delBlocked.body.code, 'VEHICLE_HAS_HISTORY');
  });

  it('4) ADD-25 & OPUS-08: Araca özel tarihçede !hasFinanceAccess maskesi, DRIVER 403 duvarı ve varlik_tipi=arac belge yaşam döngüsü', async () => {
    const vHist = await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdminA, body: { plaka: '34 E2P1 HST', marka: 'MAN', model: 'TGX', yil: 2024, sayac_tipi: 'KM', guncel_km: 80000 } });
    const vOther = await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdminA, body: { plaka: '34 E2P1 OTH', marka: 'Renault', model: 'T480', yil: 2024, sayac_tipi: 'KM', guncel_km: 60000 } });
    const histId = vHist.body.arac.arac_id, otherId = vOther.body.arac.arac_id;

    await requestJson(srv.baseUrl, '/api/admin/assign', { method: 'POST', token: tokAdminA, body: { arac_id: histId, sofor_user_id: drvAssignedA.user_id } });
    await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokAdminA, body: { arac_id: histId, tarih: '2026-03-01', litre: 120, tutar: 5400, km: 80400, fatura_no: 'F-E2P1' } });
    await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokAdminA, body: { arac_id: histId, bakim_tipi: 'Periyodik Bakım', tarih: '2026-03-02', km: 80500, maliyet: 14800, fatura_no: 'B-E2P1' } });

    assert.equal((await requestJson(srv.baseUrl, `/api/yakitlar/arac/${histId}`, { token: tokFmNoFinA })).body.yakitlar[0].tutar, null);
    assert.equal((await requestJson(srv.baseUrl, `/api/bakimlar/arac/${histId}`, { token: tokFmNoFinA })).body.bakimlar[0].maliyet, null);

    for (const url of [`/api/yakitlar/arac/${otherId}`, `/api/bakimlar/arac/${otherId}`, `/api/parcalar/arac/${otherId}`, `/api/araclar/${otherId}/sayac-gecmisi`, `/api/belgeler?arac_id=${otherId}`, `/api/belgeler?varlik_tipi=arac&varlik_id=${otherId}`]) {
      assert.equal((await requestJson(srv.baseUrl, url, { token: tokDrvIdleA })).status, 403, `DRIVER yabancı araç ${url}`);
    }

    const pdfBytes = Buffer.from('%PDF-1.4\ne2p1-ruhsat-doc\n%%EOF\n');
    assert.equal((await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token: tokDrvAssignedA, body: { arac_id: histId, varlik_tipi: 'arac', varlik_id: histId, orijinal_ad: 'ruhsat.pdf', mime_tipi: 'application/pdf', boyut_bayt: pdfBytes.byteLength },
    })).status, 403);

    const pre = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token: tokAdminA, body: { arac_id: histId, varlik_tipi: 'arac', varlik_id: histId, orijinal_ad: '[Ruhsat] ruhsat.pdf', mime_tipi: 'application/pdf', boyut_bayt: pdfBytes.byteLength },
    });
    assert.equal(pre.status, 201);
    assert.equal((await fetch(pre.body.yukleme.url, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: pdfBytes })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}/bagla`, { method: 'POST', token: tokAdminA, body: { varlik_tipi: 'arac', varlik_id: histId } })).status, 200);

    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler?varlik_tipi=arac&varlik_id=${histId}`, { token: tokFmNoFinA })).body.belgeler.length, 1);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler?arac_id=${histId}`, { token: tokDrvAssignedA })).body.belgeler.length, 1);

    const acc = await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}/erisim?indir=1`, { token: tokDrvAssignedA });
    assert.equal(acc.status, 200);
    const dl = await fetch(acc.body.erisim_url);
    assert.equal(dl.status, 200);
    assert.deepEqual(Buffer.from(await dl.arrayBuffer()), pdfBytes);

    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}`, { method: 'DELETE', token: tokDrvAssignedA })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}`, { method: 'DELETE', token: tokAdminA })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler?varlik_tipi=arac&varlik_id=${histId}`, { token: tokAdminA })).body.belgeler.length, 0);
  });
});
