const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  pool,
  startTestServer,
  requestJson,
  createTestOrg,
  createTestUser,
  loginUser,
  takeExternalSnapshot,
  cleanupTestSuite,
  resetAllRateLimiters,
} = require('./helpers/pgTestHarness');
const { mapPgErrorToAppError } = require('../middlewares/errorHandler');

const ROOT_DIR = path.resolve(__dirname, '../..');
const loadEsm = (relPath) => import(pathToFileURL(path.join(ROOT_DIR, relPath)).href);

describe('EVRE 1A: 7 Yapısal Mimari Model 3-Katmanlı Entegrasyon Test Paketi', () => {
  let srv;
  let beforeSnap;
  let orgA;
  let orgB;
  let adminA1;
  let adminA2;
  let fmNoFinA;
  let drvA1;
  let drvA2;
  let drvHistA;
  let drvFreshA;
  let adminB;
  let tokAdminA1;
  let tokAdminA2;
  let tokFmNoFinA;
  let tokDrvA1;
  let tokDrvHistA;
  let tokDrvFreshA;
  let tokAdminB;
  let aracKmA;
  let aracSmhA;
  let aracEmptyA;

  before(async () => {
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    orgA = await createTestOrg('evre1a_A');
    orgB = await createTestOrg('evre1a_B');

    adminA1 = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'e1AdmA1' });
    adminA2 = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'e1AdmA2' });
    fmNoFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'e1FmNoFin', yetkiler: { finans: false, yakit: true, bakim: true, envanter: true, zimmet: true } });
    drvA1 = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e1DrvA1', yetkiler: { yakit: true, bakim: true } });
    drvA2 = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e1DrvA2', yetkiler: { yakit: true } });
    drvHistA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e1DrvHist', yetkiler: { yakit: true } });
    drvFreshA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e1DrvFresh', yetkiler: {} });
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'e1AdmB' });

    tokAdminA1 = (await loginUser(srv.baseUrl, adminA1.email)).body.token;
    tokAdminA2 = (await loginUser(srv.baseUrl, adminA2.email)).body.token;
    tokFmNoFinA = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
    tokDrvA1 = (await loginUser(srv.baseUrl, drvA1.email)).body.token;
    tokDrvHistA = (await loginUser(srv.baseUrl, drvHistA.email)).body.token;
    tokDrvFreshA = (await loginUser(srv.baseUrl, drvFreshA.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;

    const ins = await pool.query(
      `INSERT INTO araclar (plaka, marka, model, yil, guncel_km, guncel_calisma_saati, sayac_tipi, org_id, kullanici_id)
       VALUES
         ('34E1A101', 'Mercedes-Benz', 'Actros', 2024, 180000, 0, 'KM', $1, $2),
         ('06E1A601', 'Caterpillar', '336', 2024, 0, 6410.0, 'SMH', $1, $2),
         ('34E1A000', 'Ford', 'Transit', 2025, 0, 0, 'KM', $1, $2)
       RETURNING arac_id`,
      [orgA.org_id, adminA1.user_id]
    );
    aracKmA = ins.rows[0].arac_id;
    aracSmhA = ins.rows[1].arac_id;
    aracEmptyA = ins.rows[2].arac_id;

    await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokAdminA1, body: { arac_id: aracSmhA, sofor_user_id: drvA1.user_id },
    });
  });

  after(async () => {
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) M1: 21 tablo (sayac_okumalari dahil), 000..013 migrasyon mührü, Null-Island CHECK ve 0 TRUNCATE', async () => {
    const tables = await pool.query(`SELECT COUNT(*)::int AS c FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`);
    assert.equal(tables.rows[0].c, 21);

    const mig013 = await pool.query(`SELECT version FROM schema_migrations WHERE version = '013_evre1_integrity_and_meters'`);
    assert.equal(mig013.rowCount, 1);

    await assert.rejects(
      () => pool.query(`UPDATE araclar SET son_enlem = 0, son_boylam = 0 WHERE arac_id = $1`, [aracKmA]),
      (err) => err.code === '23514'
    );

    const seedKatSrc = fs.readFileSync(path.join(ROOT_DIR, 'Backend/scripts/seedKatalog.js'), 'utf8');
    assert.equal(/TRUNCATE/i.test(seedKatSrc), false);
  });

  it('2) M2: SYSTEM_ADMIN çapraz-kiracı duvarı + vitrin (org_id IS NULL) izolasyonu + /api/auth/register kurucu SYSTEM_ADMIN', async () => {
    const crossStatus = await requestJson(srv.baseUrl, `/api/admin/users/${adminB.user_id}/status`, {
      method: 'PATCH', token: tokAdminA1, body: { aktif_mi: false },
    });
    assert.equal(crossStatus.status, 404);

    const bTicket = await requestJson(srv.baseUrl, '/api/geri-bildirim', {
      method: 'POST', token: tokAdminB, body: { kategori: 'DESTEK', baslik: 'Org B Talebi', mesaj: 'Org B ozel destek kaydi testidir.' },
    });
    assert.equal(bTicket.status, 201);
    const crossFb = await requestJson(srv.baseUrl, `/api/geri-bildirim/${bTicket.body.geri_bildirim.id}`, {
      method: 'PATCH', token: tokAdminA1, body: { durum: 'KAPANDI' },
    });
    assert.equal(crossFb.status, 404);

    resetAllRateLimiters();
    const vitrinRes = await requestJson(srv.baseUrl, '/api/geri-bildirim/vitrin', {
      method: 'POST',
      body: { kategori: 'DEMO', ziyaretci_ad: 'Vitrin Test', ziyaretci_firma: 'Test A.Ş.', ziyaretci_iletisim: 'v@test.tr', mesaj: 'Vitrin demo mesaji en az on karakter.', website: '', elapsed_ms: 3100 },
    });
    assert.equal(vitrinRes.status, 201);
    const vitrinId = vitrinRes.body.talep.id;
    try {
      const vitrinClose = await requestJson(srv.baseUrl, `/api/geri-bildirim/${vitrinId}`, {
        method: 'PATCH', token: tokAdminA1, body: { durum: 'KAPANDI' },
      });
      assert.equal(vitrinClose.status, 404);
    } finally {
      await pool.query('DELETE FROM geri_bildirimler WHERE id = $1', [vitrinId]);
    }

    resetAllRateLimiters();
    const regEmail = `founder_${Date.now()}@forge-test.local`;
    const regRes = await requestJson(srv.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { ad_soyad: 'Kurucu Lider', email: regEmail, sifre: 'GucluSifre!2026', unvan: `${orgA.unvan}_reg` },
    });
    assert.equal(regRes.status, 201);
    assert.equal(regRes.body.user.role, 'SYSTEM_ADMIN');
    assert.ok(regRes.body.token);
  });

  it('3) M2: Kanonik kilit sırası (0 deadlock) & finans:false maliyet koruma/maskeleme', async () => {
    const ops = [];
    for (let i = 1; i <= 6; i += 1) {
      ops.push(requestJson(srv.baseUrl, '/api/yakitlar', {
        method: 'POST', token: tokAdminA1, body: { arac_id: aracKmA, tarih: '2026-02-10', litre: 40 + i, tutar: 1800 + i * 10, km: 180000 + i * 10 },
      }));
      ops.push(requestJson(srv.baseUrl, '/api/bakimlar', {
        method: 'POST', token: tokAdminA1, body: { arac_id: aracKmA, bakim_tipi: `Bakım #${i}`, tarih: '2026-02-10', km: 180000 + i * 10, maliyet: 3200 + i * 50 },
      }));
      ops.push(requestJson(srv.baseUrl, '/api/admin/assign', {
        method: 'POST', token: tokAdminA1, body: { arac_id: aracKmA, sofor_user_id: i % 2 === 0 ? drvA2.user_id : drvHistA.user_id },
      }));
    }
    const settled = await Promise.all(ops);
    assert.equal(settled.filter((r) => r.status === 500).length, 0);

    const createdBakim = await requestJson(srv.baseUrl, '/api/bakimlar', {
      method: 'POST', token: tokAdminA1, body: { arac_id: aracKmA, bakim_tipi: 'Ağır Revizyon', tarih: '2026-02-15', km: 180500, maliyet: 42500 },
    });
    assert.equal(createdBakim.status, 201);
    const bakimId = createdBakim.body.bakim.bakim_id;

    const noFinPut = await requestJson(srv.baseUrl, `/api/bakimlar/${bakimId}`, {
      method: 'PUT', token: tokFmNoFinA, body: { arac_id: aracKmA, bakim_tipi: 'Ağır Revizyon Güncel', tarih: '2026-02-15', km: 180500, maliyet: 1 },
    });
    assert.equal(noFinPut.status, 200);
    assert.equal(noFinPut.body.bakim.maliyet, null);
    const dbBakim = await pool.query('SELECT maliyet FROM bakimlar WHERE bakim_id = $1', [bakimId]);
    assert.equal(dbBakim.rows[0].maliyet, 42500);
  });

  it('4) M3: LAST_SYSTEM_ADMIN yarışı + KVKK PII anonimleştirme (401 eski JWT) + 409 VEHICLE_HAS_HISTORY + PG hata eşleme', async () => {
    const emptyDel = await requestJson(srv.baseUrl, `/api/araclar/${aracEmptyA}`, { method: 'DELETE', token: tokAdminA1 });
    assert.equal(emptyDel.status, 200);

    const histVehDel = await requestJson(srv.baseUrl, `/api/araclar/${aracKmA}`, { method: 'DELETE', token: tokAdminA1 });
    assert.equal(histVehDel.status, 409);
    assert.equal(histVehDel.body.code, 'VEHICLE_HAS_HISTORY');

    const freshUserDel = await requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokDrvFreshA });
    assert.equal(freshUserDel.status, 200);
    const checkGone = await pool.query('SELECT 1 FROM users WHERE user_id = $1', [drvFreshA.user_id]);
    assert.equal(checkGone.rowCount, 0);

    // drvHistA'ya geçmiş kaydı oluştur -> KVKK PII anonimleştirme
    const asgHist = await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokAdminA1, body: { arac_id: aracKmA, sofor_user_id: drvHistA.user_id },
    });
    assert.equal(asgHist.status, 201);
    const inspRes = await requestJson(srv.baseUrl, `/api/zimmetler/${asgHist.body.assignment.atama_id}/muayeneler`, {
      method: 'POST', token: tokDrvHistA, body: { muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: '2026-02-16', sayac_degeri: 180600 },
    });
    assert.equal(inspRes.status, 201);

    const kvkkDel = await requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokDrvHistA });
    assert.equal(kvkkDel.status, 200);
    const anonUser = (await pool.query('SELECT ad_soyad, email, telefon, aktif_mi FROM users WHERE user_id = $1', [drvHistA.user_id])).rows[0];
    assert.equal(anonUser.email, `deleted.${drvHistA.user_id}@anon.truss.local`);
    assert.equal(anonUser.telefon, null);
    assert.equal(anonUser.aktif_mi, false);
    const staleRes = await requestJson(srv.baseUrl, '/api/araclar', { token: tokDrvHistA });
    assert.equal(staleRes.status, 401);
    assert.equal(staleRes.body.code, 'TOKEN_REVOKED');

    // Eşzamanlı 2x SYSTEM_ADMIN hesap silme yarışı -> [200, 409 LAST_SYSTEM_ADMIN]
    const [race1, race2] = await Promise.all([
      requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokAdminA2 }),
      requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokAdminA1 }),
    ]);
    const statuses = [race1.status, race2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
    const survivorTok = race1.status === 409 ? tokAdminA2 : tokAdminA1;
    tokAdminA1 = survivorTok;

    // Merkezi PG hata eşleme (tablo/sütun sızıntısı yok)
    const mapped23505 = mapPgErrorToAppError({ code: '23505', constraint: 'araclar_plaka_key', table: 'araclar' });
    assert.equal(mapped23505.statusCode, 409);
    assert.equal(mapped23505.code, 'PLATE_ALREADY_EXISTS');
    assert.equal(JSON.stringify(mapped23505.toBody()).includes('araclar'), false);
    assert.equal(mapPgErrorToAppError({ code: '40P01' }).statusCode, 409);
  });

  it('5) M4 + M5: Çift sayaç defteri (6420.4 SMH + geçmiş okuma + 422 geri sarma), sayfalama (X-Total-Count) ve saf adaptör', async () => {
    const pastSayac = await requestJson(srv.baseUrl, `/api/araclar/${aracSmhA}/sayac`, {
      method: 'POST', token: tokAdminA1, body: { sayac_degeri: 6415.8, okuma_tarihi: '2026-02-18', notlar: 'Geçmiş saha okuması' },
    });
    assert.equal(pastSayac.status, 201);

    const drvSayac = await requestJson(srv.baseUrl, `/api/araclar/${aracSmhA}/sayac`, {
      method: 'POST', token: tokDrvA1, body: { sayac_degeri: 6420.4, notlar: 'Sürücü günlük kapanış' },
    });
    assert.equal(drvSayac.status, 201);

    const smhRow = (await pool.query('SELECT guncel_km, guncel_calisma_saati FROM araclar WHERE arac_id = $1', [aracSmhA])).rows[0];
    assert.equal(smhRow.guncel_calisma_saati, 6420.4);
    assert.equal(typeof smhRow.guncel_calisma_saati, 'number');
    assert.equal(smhRow.guncel_km, 0);

    const hist = await requestJson(srv.baseUrl, `/api/araclar/${aracSmhA}/sayac-gecmisi`, { token: tokDrvA1 });
    assert.equal(hist.status, 200);
    assert.ok(hist.body.okumalar.some((r) => r.sayac_degeri === 6420.4));

    const rollback = await requestJson(srv.baseUrl, `/api/araclar/${aracKmA}`, {
      method: 'PUT', token: tokAdminA1, body: { plaka: '34E1A101', marka: 'Mercedes-Benz', model: 'Actros', yil: 2024, guncel_km: 0 },
    });
    assert.equal(rollback.status, 422);
    assert.equal(rollback.body.code, 'SAYAC_KRONOLOJI_IHLALI');

    // M5 Sayfalama: kök dizi + X-Total-Count + ?with_meta=1 + 12 ay NUMERIC trend
    const expectedTotal = (await pool.query('SELECT COUNT(*)::int AS c FROM yakitlar WHERE arac_id = $1', [aracKmA])).rows[0].c;
    assert.ok(expectedTotal >= 3);
    const pageRaw = await fetch(`${srv.baseUrl}/api/yakitlar?limit=2&offset=0`, { headers: { Authorization: `Bearer ${tokAdminA1}` } });
    const pageArr = await pageRaw.json();
    assert.equal(Array.isArray(pageArr), true);
    assert.equal(pageArr.length, 2);
    assert.equal(Number(pageRaw.headers.get('x-total-count')), expectedTotal);

    const metaRes = await requestJson(srv.baseUrl, '/api/yakitlar?limit=2&offset=1&with_meta=1', { token: tokAdminA1 });
    assert.equal(metaRes.status, 200);
    assert.equal(metaRes.body.toplam, expectedTotal);
    assert.equal(metaRes.body.kayitlar.length, 2);

    const trend12 = await requestJson(srv.baseUrl, '/api/raporlar/aylik-trend?ay=12', { token: tokAdminA1 });
    assert.equal(trend12.status, 200);
    assert.equal(trend12.body.length, 12);

    const { adaptLiveCommandData } = await loadEsm('Frontend/src/dashboard/data/liveAdapter.js');
    const { adaptWorkOrders } = await loadEsm('Frontend/src/dashboard/data/liveOpsAdapter.js');
    const adapted = adaptLiveCommandData({
      araclar: [{ arac_id: 99, org_id: orgA.org_id, plaka: '06E1A999', marka: 'CAT', model: '320', yil: 2024, sayac_tipi: 'SMH', guncel_calisma_saati: 500, son_konum_zamani: null }],
    }, { user: adminA1, today: '2026-11-28' });
    assert.deepEqual(adapted.assets[0].okumalar, []);
    assert.equal(adapted.assets[0].konum_zamani, null);
    assert.equal(adaptWorkOrders([{ is_emri_id: 1, arac_id: 99, baslik: 'Planlanmamış', durum: 'acik', planlanan_tarih: null }])[0].termin, null);
  });
});
