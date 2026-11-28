const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR } = require('../utils/dateUtils');
const { mapPgErrorToAppError } = require('../middlewares/errorHandler');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  ROOT_DIR,
  loadEsm,
  assertBugLedgerContract,
  assertW4ShowcaseContracts,
} = require('./helpers/rootConstitutionHelpers');
const {
  pool,
  startTestServer,
  requestJson,
  createTestOrg,
  createTestUser,
  loginUser,
  takeExternalSnapshot,
  cleanupTestSuite,
} = require('./helpers/pgTestHarness');

describe('EVRE 1B — PAKET 3 (W4 + W5): 4 Sütunlu Kök Mühürleme Anayasası & 60/60 Kök Bug Kilidi', () => {
  let srv, beforeSnap;
  let orgA, orgB, adminA1, adminA2, fmFinA, fmNoFinA, drvSmhA, drvHistA, adminB;
  let tokAdminA1, tokAdminA2, tokFmFinA, tokFmNoFinA, tokDrvSmhA, tokDrvHistA, tokAdminB;
  let aracKmA, aracSmhA, parcaKmA;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    orgA = await createTestOrg('w5RootA');
    orgB = await createTestOrg('w5RootB');
    adminA1 = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'w5AdmA1' });
    adminA2 = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'w5AdmA2' });
    fmFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'w5FmFin', yetkiler: { yakit: true, bakim: true, finans: true, envanter: true, zimmet: true, ekip: true } });
    fmNoFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'w5FmNoFin', yetkiler: { yakit: true, bakim: true, finans: false, envanter: true, zimmet: true } });
    drvSmhA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'w5DrvSmh', yetkiler: {} });
    drvHistA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'w5DrvHist', yetkiler: {} });
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'w5AdmB' });

    tokAdminA1 = (await loginUser(srv.baseUrl, adminA1.email)).body.token;
    tokAdminA2 = (await loginUser(srv.baseUrl, adminA2.email)).body.token;
    tokFmFinA = (await loginUser(srv.baseUrl, fmFinA.email)).body.token;
    tokFmNoFinA = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
    tokDrvSmhA = (await loginUser(srv.baseUrl, drvSmhA.email)).body.token;
    tokDrvHistA = (await loginUser(srv.baseUrl, drvHistA.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;

    const vKm = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA1,
      body: { plaka: '34 İST 501', marka: 'Mercedes-Benz', model: 'Actros', yil: 2024, guncel_km: 120000, sayac_tipi: 'KM' },
    });
    const vSmh = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA1,
      body: { plaka: '06 W5 601', kategori: 'İş Makinesi', marka: 'CAT', model: '336', yil: 2024, guncel_calisma_saati: 6410.0, sayac_tipi: 'SMH' },
    });
    aracKmA = vKm.body.arac.arac_id;
    aracSmhA = vSmh.body.arac.arac_id;

    await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokAdminA1, body: { arac_id: aracSmhA, sofor_user_id: drvSmhA.user_id },
    });
    const pRes = await requestJson(srv.baseUrl, '/api/parcalar', {
      method: 'POST', token: tokAdminA1,
      body: { arac_id: aracKmA, parca_adi: 'Kök Anayasa Fren Balatası', son_degisim_km: 90000, degisim_araligi_km: 35000, son_degisim_tarihi: '2026-01-15', maliyet: 9500 },
    });
    parcaKmA = pRes.body.parca.parca_id;
  });

  after(async () => {
    resetAllRateLimiters();
    stopAllRateLimiterCleanups();
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Sütun 1 & W4: bug-ledger.json (60/60 CLOSED, 0 OPEN, 4 ayrık) + W4 vitrin ve çift mühür kontratı', async () => {
    assertBugLedgerContract();
    await assertW4ShowcaseContracts();
  });

  it('2) Sütun 2: Çift geçici şema (__seal_ddl === __seal_mig, 21 tablo, 0 diff, org_id NOT NULL, 0 CASCADE) ve statik değişmezler', async () => {
    const invMod = await loadEsm('scripts/seal-root-invariants.mjs');
    const res = await invMod.verifyRootInvariants({ rootDir: ROOT_DIR, pool, skipDist: true });
    assert.equal(res.ok, true, JSON.stringify(res.checks, null, 2));
  });

  it('3) Sütun 3 (Model 1..4): Kiracı duvarı, ON DELETE RESTRICT + KVKK anonimleştirme, LAST_SYSTEM_ADMIN ve SMH NUMERIC(12,1) + odometerGuard', async () => {
    // Kiracı duvarı: Org A SYSTEM_ADMIN -> Org B kullanıcı durumu ve talebi 404
    const crossUser = await requestJson(srv.baseUrl, `/api/admin/users/${adminB.user_id}/status`, {
      method: 'PATCH', token: tokAdminA1, body: { aktif_mi: false },
    });
    assert.equal(crossUser.status, 404);

    const orgBTicket = await requestJson(srv.baseUrl, '/api/geri-bildirim', {
      method: 'POST', token: tokAdminB, body: { kategori: 'DESTEK', baslik: 'Org B İzole Talep', mesaj: 'Başka kiracı okuyamaz ve kapatamaz.' },
    });
    assert.equal(orgBTicket.status, 201);
    const crossTicket = await requestJson(srv.baseUrl, `/api/geri-bildirim/${orgBTicket.body.geri_bildirim.id}/durum`, {
      method: 'PATCH', token: tokAdminA1, body: { durum: 'COZULDU' },
    });
    assert.equal(crossTicket.status, 404);

    // SMH NUMERIC(12,1) sürücü okuması + odometerGuard 422 geri sarma
    const smhOk = await requestJson(srv.baseUrl, `/api/araclar/${aracSmhA}/sayac`, {
      method: 'POST', token: tokDrvSmhA, body: { sayac_degeri: 6420.4, notlar: 'W5 SMH hassasiyet kanıtı' },
    });
    assert.equal(smhOk.status, 201);
    const smhRew = await requestJson(srv.baseUrl, `/api/araclar/${aracSmhA}/sayac`, {
      method: 'POST', token: tokDrvSmhA, body: { sayac_degeri: 6419.9 },
    });
    assert.equal(smhRew.status, 422);
    assert.equal(smhRew.body.code, 'SAYAC_KRONOLOJI_IHLALI');

    // ON DELETE RESTRICT (409 VEHICLE_HAS_HISTORY + doğrudan SQL 23001/23503 + AppError 409 eşlemesi)
    const delVehHttp = await requestJson(srv.baseUrl, `/api/araclar/${aracSmhA}`, { method: 'DELETE', token: tokAdminA1 });
    assert.equal(delVehHttp.status, 409);
    assert.equal(delVehHttp.body.code, 'VEHICLE_HAS_HISTORY');
    await assert.rejects(
      () => pool.query('DELETE FROM araclar WHERE arac_id = $1', [aracSmhA]),
      (e) => (e.code === '23001' || e.code === '23503') && mapPgErrorToAppError(e)?.statusCode === 409
    );

    // KVKK PII anonimleştirme + eski token 401 TOKEN_REVOKED
    const asg = await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokAdminA1, body: { arac_id: aracKmA, sofor_user_id: drvHistA.user_id },
    });
    await requestJson(srv.baseUrl, `/api/zimmetler/${asg.body.assignment.atama_id}/muayeneler`, {
      method: 'POST', token: tokDrvHistA, body: { muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: bugunTR(), sayac_degeri: 120100 },
    });
    const kvkkRes = await requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokDrvHistA });
    assert.equal(kvkkRes.status, 200);
    assert.equal(kvkkRes.body.islem, 'anonimlestirildi');
    assert.equal((await requestJson(srv.baseUrl, '/api/araclar', { token: tokDrvHistA })).status, 401);

    // Eşzamanlı LAST_SYSTEM_ADMIN yarışı -> [200, 409]
    const [r1, r2] = await Promise.all([
      requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokAdminA2 }),
      requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokAdminA1 }),
    ]);
    assert.deepEqual([r1.status, r2.status].sort((a, b) => a - b), [200, 409]);
    tokAdminA1 = r1.status === 409 ? tokAdminA2 : tokAdminA1;
  });

  it('4) Sütun 3 (Model 5..7 & W1..W3): !hasFinanceAccess maliyet korunumu, OPEN_WORK_ORDER_EXISTS, tr-TR CSV TUR_UYUSMAZLIGI, X-Total-Count ve advisory_xact_lock', async () => {
    const today = bugunTR();

    // OPEN_WORK_ORDER_EXISTS + !hasFinanceAccess maliyet korunumu
    const wo1 = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFinA,
      body: {
        arac_id: aracKmA, parca_id: parcaKmA, kaynak_belge_anahtari: `MUAYENE:${aracKmA}`,
        baslik: 'Anayasa Fren ve Muayene Paketi', kategori: 'periyodik_bakim', servis_adi: 'Gebze Merkez Atölye',
        kalemler: [{ kalem_id: 'W5-K1', ad: 'Komple Balata Seti', tur: 'PARCA', miktar: 1, birim_fiyat: 28400 }],
      },
    });
    assert.equal(wo1.status, 201);
    const woId = wo1.body.is_emri.is_emri_id;

    const dupPart = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFinA, body: { arac_id: aracKmA, parca_id: parcaKmA, baslik: 'Mükerrer Parça Emri' },
    });
    assert.equal(dupPart.status, 409);
    assert.equal(dupPart.body.code, 'OPEN_WORK_ORDER_EXISTS');

    await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}`, {
      method: 'PATCH', token: tokFmNoFinA, body: { durum: 'serviste', tahmini_maliyet: 0 },
    });
    const comp = await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}/tamamla`, {
      method: 'POST', token: tokFmNoFinA, body: { tarih: today, sayac_degeri: 120500, tutar: 0, notlar: 'Finanssız kapanış' },
    });
    assert.equal(comp.status, 200);
    assert.equal(comp.body.bakim.maliyet, null);
    const dbBakim = (await pool.query('SELECT maliyet FROM bakimlar WHERE bakim_id = $1', [comp.body.is_emri.olusulan_bakim_id])).rows[0];
    assert.equal(Number(dbBakim.maliyet), 28400);

    // tr-TR CSV TUR_UYUSMAZLIGI + geçerli aktarım + X-Total-Count sayfalama
    const badMixedCsv = `PLAKA;TARİH;TÜR;MİKTAR;TUTAR;KM;İSTASYON\n34 ist 501;${today};BAKIM;1;9000;120600;Servis`;
    const badCommit = await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdminA1, body: { csv_text: badMixedCsv } });
    assert.equal(badCommit.status, 422);
    assert.equal(badCommit.body.code, 'TUR_UYUSMAZLIGI');

    const okFuelCsv = [
      'PLAKA;TARİH;LİTRE;TUTAR;KM;İSTASYON;FİŞ NO',
      `34 ist 501;${today};55,5;2.497,50;120700;Opet W5;W5-F1`,
      `34 İST 501;${today};40.0;1800.00;120850;Shell W5;W5-F2`,
    ].join('\n');
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdminA1, body: { csv_text: okFuelCsv } })).status, 201);

    const pageResp = await fetch(`${srv.baseUrl}/api/yakitlar?limit=1&offset=0`, { headers: { Authorization: `Bearer ${tokAdminA1}` } });
    const pageBody = await pageResp.json();
    assert.equal(Array.isArray(pageBody) && pageBody.length === 1, true);
    assert.equal(Number(pageResp.headers.get('x-total-count')), 2);

    // pg_try_advisory_xact_lock (409 SCAN_ALREADY_RUNNING)
    resetAllRateLimiters();
    const lockClient = await pool.connect();
    try {
      await lockClient.query('BEGIN');
      await lockClient.query(`SELECT pg_try_advisory_xact_lock(hashtext('truss_anomaly_scan'), $1::int)`, [orgA.org_id]);
      const lockedScan = await requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokAdminA1 });
      assert.equal(lockedScan.status, 409);
      assert.equal(lockedScan.body.code, 'SCAN_ALREADY_RUNNING');
      await lockClient.query('ROLLBACK');
    } finally {
      lockClient.release();
    }
  });
});
