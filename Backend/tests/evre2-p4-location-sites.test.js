const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const loadEsm = (rel) => import(pathToFileURL(path.join(ROOT_DIR, rel)).href);

describe('EVRE 2 — PAKET 4 (E2-P4): ADD-04 + OPUS-05 + OPUS-12 Dinamik Saha & Konum Zırhı Süiti', () => {
  let srv, beforeSnap, tenantSitesMod;
  let orgA, orgB, adminA, fmEnvanterA, fmRestrictedA, drvAssignedA, drvOtherA, adminB;
  let tokAdminA, tokFmEnvanterA, tokFmRestrictedA, tokDrvAssignedA, tokDrvOtherA, tokAdminB;
  let aracUnlocatedA, aracAssignedA, aracArchivedA, aracOrgB;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    tenantSitesMod = await loadEsm('Frontend/src/dashboard/lib/tenantSites.js');

    srv = await startTestServer();
    orgA = await createTestOrg('e2p4OrgA');
    orgB = await createTestOrg('e2p4OrgB');

    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'e2p4AdmA' });
    fmEnvanterA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'e2p4FmEnv', yetkiler: { envanter: true, zimmet: false, yakit: true, bakim: true, finans: false } });
    fmRestrictedA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'e2p4FmLock', yetkiler: { envanter: false, zimmet: false, yakit: true, bakim: false, finans: false } });
    drvAssignedA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e2p4DrvAsg', yetkiler: { yakit: true } });
    drvOtherA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e2p4DrvOth', yetkiler: { yakit: true } });
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'e2p4AdmB' });

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmEnvanterA = (await loginUser(srv.baseUrl, fmEnvanterA.email)).body.token;
    tokFmRestrictedA = (await loginUser(srv.baseUrl, fmRestrictedA.email)).body.token;
    tokDrvAssignedA = (await loginUser(srv.baseUrl, drvAssignedA.email)).body.token;
    tokDrvOtherA = (await loginUser(srv.baseUrl, drvOtherA.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;

    const r1 = await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdminA, body: { plaka: '41 E2P4 603', kategori: 'İş Makinesi', marka: 'Liebherr', model: 'LTM 1090', yil: 2024, sayac_tipi: 'SMH', guncel_calisma_saati: 1200 } });
    const r2 = await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdminA, body: { plaka: '34 E2P4 101', kategori: 'Çekici', marka: 'Mercedes-Benz', model: 'Actros', yil: 2024, sayac_tipi: 'KM', guncel_km: 45000 } });
    const r3 = await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdminA, body: { plaka: '34 E2P4 999', kategori: 'Çekici', marka: 'MAN', model: 'TGX', yil: 2021, sayac_tipi: 'KM', guncel_km: 190000 } });
    const r4 = await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdminB, body: { plaka: '16 E2P4 801', kategori: 'Çekici', marka: 'Renault', model: 'T480', yil: 2024, sayac_tipi: 'KM', guncel_km: 32000 } });

    aracUnlocatedA = r1.body.arac.arac_id;
    aracAssignedA = r2.body.arac.arac_id;
    aracArchivedA = r3.body.arac.arac_id;
    aracOrgB = r4.body.arac.arac_id;

    await requestJson(srv.baseUrl, '/api/admin/assign', { method: 'POST', token: tokAdminA, body: { arac_id: aracAssignedA, sofor_user_id: drvAssignedA.user_id } });
    await requestJson(srv.baseUrl, `/api/araclar/${aracArchivedA}/arsiv`, { method: 'PATCH', token: tokAdminA, body: { arsiv_nedeni: 'E2-P4 arşiv testi' } });
  });

  after(async () => {
    resetAllRateLimiters();
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) ADD-04 Yönetici Konum Atama & Temizleme + son_konum_zamani + org_id NOT NULL denetim_kayitlari', async () => {
    const assignRes = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, {
      method: 'PUT', token: tokFmEnvanterA, body: { enlem: 40.8028, boylam: 29.4307, konum_adi: '  Gebze Saha 1  ' },
    });
    assert.equal(assignRes.status, 200);
    assert.equal(Number(assignRes.body.arac.son_enlem), 40.8028);
    assert.equal(Number(assignRes.body.arac.son_boylam), 29.4307);
    assert.equal(assignRes.body.arac.son_konum_adi, 'Gebze Saha 1');
    assert.ok(assignRes.body.arac.son_konum_zamani);

    const clearRes = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, {
      method: 'PUT', token: tokAdminA, body: { temizle: true, enlem: null, boylam: null },
    });
    assert.equal(clearRes.status, 200);
    assert.equal(clearRes.body.temizlendi, true);
    assert.equal(clearRes.body.arac.son_enlem, null);
    assert.equal(clearRes.body.arac.son_boylam, null);
    assert.equal(clearRes.body.arac.son_konum_adi, null);
    assert.equal(clearRes.body.arac.son_konum_zamani, null);

    const audits = await pool.query(
      `SELECT org_id, detay_json FROM denetim_kayitlari WHERE varlik_tipi = 'arac' AND varlik_id = $1 AND eylem = 'ARAC_KONUM_GUNCELLENDI' ORDER BY denetim_id ASC`,
      [aracUnlocatedA]
    );
    assert.equal(audits.rowCount, 2);
    assert.ok(audits.rows.every((r) => r.org_id === orgA.org_id && r.org_id !== null));
    assert.equal(audits.rows[0].detay_json.temizlendi, false);
    assert.equal(audits.rows[1].detay_json.temizlendi, true);
  });

  it('2) PG-BUG-09 Koordinat Zırhı: (0,0) Null-Island -> 422, tek taraflı null -> 422, aralık dışı -> 422, ARSIV -> 409', async () => {
    const nullIsland = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, { method: 'PUT', token: tokAdminA, body: { enlem: 0, boylam: 0 } });
    assert.equal(nullIsland.status, 422);
    assert.equal(nullIsland.body.code, 'NULL_ISLAND_FORBIDDEN');

    const nearZero = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, { method: 'PUT', token: tokAdminA, body: { enlem: 0.00004, boylam: -0.00003 } });
    assert.equal(nearZero.status, 422);
    assert.equal(nearZero.body.code, 'NULL_ISLAND_FORBIDDEN');

    const halfNull1 = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, { method: 'PUT', token: tokAdminA, body: { enlem: 40.1, boylam: null } });
    assert.equal(halfNull1.status, 422);
    assert.equal(halfNull1.body.code, 'INVALID_COORDINATES');

    const halfNull2 = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, { method: 'PUT', token: tokAdminA, body: { enlem: null, boylam: 29.1 } });
    assert.equal(halfNull2.status, 422);
    assert.equal(halfNull2.body.code, 'INVALID_COORDINATES');

    const outLat = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, { method: 'PUT', token: tokAdminA, body: { enlem: 95, boylam: 29.0 } });
    assert.equal(outLat.status, 422);
    assert.equal(outLat.body.code, 'INVALID_COORDINATES');

    const outLng = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, { method: 'PUT', token: tokAdminA, body: { enlem: 40.0, boylam: 195.0 } });
    assert.equal(outLng.status, 422);
    assert.equal(outLng.body.code, 'INVALID_COORDINATES');

    const archPut = await requestJson(srv.baseUrl, `/api/araclar/${aracArchivedA}/konum`, { method: 'PUT', token: tokAdminA, body: { enlem: 40.801, boylam: 29.431 } });
    assert.equal(archPut.status, 409);
    assert.equal(archPut.body.code, 'VEHICLE_ARCHIVED');
  });

  it('3) DRIVER Zimmet Duvarı, Yetkisiz FLEET_MANAGER, Kiracı İzolasyonu ve Saf tenantSites Kümeleme Motoru', async () => {
    const ownDrv = await requestJson(srv.baseUrl, `/api/araclar/${aracAssignedA}/konum`, {
      method: 'PUT', token: tokDrvAssignedA, body: { enlem: '40,2014', boylam: '32,6839', konum_adi: 'Ankara Kazan Sürücü Noktası' },
    });
    assert.equal(ownDrv.status, 200);
    assert.equal(Number(ownDrv.body.arac.son_enlem), 40.2014);
    assert.equal(Number(ownDrv.body.arac.son_boylam), 32.6839);

    const drvClear = await requestJson(srv.baseUrl, `/api/araclar/${aracAssignedA}/konum`, { method: 'PUT', token: tokDrvAssignedA, body: { temizle: true, enlem: null, boylam: null } });
    assert.equal(drvClear.status, 403);
    assert.equal(drvClear.body.code, 'FORBIDDEN_CLEAR_LOCATION');

    const drvForeignSameOrg = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, { method: 'PUT', token: tokDrvAssignedA, body: { enlem: 40.2, boylam: 32.6 } });
    assert.equal(drvForeignSameOrg.status, 403);
    assert.equal(drvForeignSameOrg.body.code, 'FORBIDDEN_VEHICLE_ACCESS');

    const idleDrv = await requestJson(srv.baseUrl, `/api/araclar/${aracAssignedA}/konum`, { method: 'PUT', token: tokDrvOtherA, body: { enlem: 40.2, boylam: 32.6 } });
    assert.equal(idleDrv.status, 403);
    assert.equal(idleDrv.body.code, 'FORBIDDEN_VEHICLE_ACCESS');

    const lockedFm = await requestJson(srv.baseUrl, `/api/araclar/${aracUnlocatedA}/konum`, { method: 'PUT', token: tokFmRestrictedA, body: { enlem: 40.2, boylam: 32.6 } });
    assert.equal(lockedFm.status, 403);
    assert.equal(lockedFm.body.code, 'FORBIDDEN_PERMISSION');

    const crossTenant = await requestJson(srv.baseUrl, `/api/araclar/${aracOrgB}/konum`, { method: 'PUT', token: tokAdminA, body: { enlem: 40.2215, boylam: 28.9432 } });
    assert.equal(crossTenant.status, 404);

    const emptyModel = tenantSitesMod.buildTenantSiteModel([]);
    assert.deepEqual(emptyModel.sites, []);
    assert.equal(Number.isFinite(emptyModel.bounds.latMin), true);

    const singleModel = tenantSitesMod.buildTenantSiteModel([{ id: 'A-1', kod: '16 ORB 801', durum: 'AKTIF', enlem: 40.2215, boylam: 28.9432, son_konum_adi: 'Bursa Nilüfer Lojistik' }]);
    assert.equal(singleModel.sites.length, 1);
    assert.equal(singleModel.sites[0].ad, 'Bursa Nilüfer Lojistik');
    assert.equal(singleModel.sites[0].ad.includes('Gebze'), false);
    assert.ok(singleModel.sites[0].r >= 0.08 && singleModel.bounds.latMax - singleModel.bounds.latMin >= 0.08);

    const mixedModel = tenantSitesMod.buildTenantSiteModel([
      { id: 'V-1', kod: '06 A 1', durum: 'AKTIF', enlem: 40.2014, boylam: 32.6839, son_konum_adi: 'Ankara Kazan Şantiyesi' },
      { id: 'V-2', kod: '06 A 2', durum: 'BOSTA', enlem: 40.2052, boylam: 32.6891, son_konum_adi: 'Ankara Kazan Şantiyesi' },
      { id: 'V-3', kod: '43 K 1', durum: 'AKTIF', enlem: 39.42, boylam: 29.98, son_konum_adi: null },
      { id: 'V-4', kod: '41 N 0', durum: 'BOSTA', enlem: null, boylam: null, son_konum_adi: 'GPS İlk-Kilit Hatası (0,0)' },
    ]);
    assert.equal(mixedModel.sites.length, 2);
    assert.equal(mixedModel.sites[0].vehicleCount, 2);
    assert.equal(mixedModel.sites[0].readinessPct, 100);
    assert.match(mixedModel.sites[1].ad, /^Saha Kümesi #1/);
    assert.equal(mixedModel.sites[1].ad.includes('Gebze'), false);
    assert.equal(mixedModel.unlocatedVehicles.length, 1);
  });
});
