const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const withTransaction = require('../utils/withTransaction');
const { resetPartsLockedTx } = require('../services/bakimWriteService');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

describe('EVRE 3 — PAKET 1 (E3-P1): PG16 Eşzamanlılık, AB-BA Kilit, TOCTOU ve Havuz Sızıntı İşkence Süiti', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let orgA, adminA, drvA, tokAdminA, tokDrvA;
  let aracStormId, aracLockId, atamaStormId, woStormId, p1, p2, p3, pA, pB, pC;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-e3p1-conc-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    orgA = await createTestOrg('e3p1Conc');
    adminA = await createTestUser({
      orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'e3cAdm',
      yetkiler: { yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true },
    });
    drvA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e3cDrv', yetkiler: { yakit: true } });
    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokDrvA = (await loginUser(srv.baseUrl, drvA.email)).body.token;

    const insVeh = await pool.query(
      `INSERT INTO araclar (plaka, marka, model, yil, guncel_km, sayac_tipi, org_id, muayene_tarihi, depo_kapasitesi_l, hedef_tuketim)
       VALUES ('34 E3C 101', 'Mercedes-Benz', 'Actros', 2025, 50000, 'KM', $1, '2027-03-01', 600, 32),
              ('34 E3C 102', 'Volvo', 'FH500', 2025, 60000, 'KM', $1, '2027-04-01', 600, 30) RETURNING arac_id`,
      [orgA.org_id]
    );
    [aracStormId, aracLockId] = insVeh.rows.map((r) => r.arac_id);
    await pool.query(
      `INSERT INTO sayac_okumalari (org_id, arac_id, okuyan_user_id, sayac_tipi, sayac_degeri, onceki_deger, kaynak, okuma_tarihi)
       VALUES ($1, $2, $3, 'KM', 50000, 0, 'MANUEL', $4::date)`,
      [orgA.org_id, aracStormId, adminA.user_id, gunEkleTR(bugunTR(), -10)]
    );

    atamaStormId = (await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokAdminA, body: { arac_id: aracStormId, sofor_user_id: drvA.user_id },
    })).body.assignment.atama_id;

    const addPart = async (aracId, ad, sonKm) => (await requestJson(srv.baseUrl, '/api/parcalar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: aracId, parca_adi: ad, son_degisim_km: sonKm, degisim_araligi_km: 25000, son_degisim_tarihi: '2026-01-10', maliyet: 5000 },
    })).body.parca.parca_id;

    [p1, p2, p3] = [await addPart(aracStormId, 'E3C Balata #1', 40000), await addPart(aracStormId, 'E3C Filtre #2', 40000), await addPart(aracStormId, 'E3C Hava #3', 40000)];
    [pA, pB, pC] = [await addPart(aracLockId, 'E3C Aks A', 50000), await addPart(aracLockId, 'E3C Aks B', 50000), await addPart(aracLockId, 'E3C Aks C', 50000)];
    woStormId = (await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokAdminA, body: { arac_id: aracStormId, baslik: 'E3C Fırtına İş Emri', kategori: 'ariza' },
    })).body.is_emri.is_emri_id;
  });

  after(async () => {
    resetAllRateLimiters();
    if (prevVaultDir === undefined) delete process.env.DOC_VAULT_LOCAL_DIR;
    else process.env.DOC_VAULT_LOCAL_DIR = prevVaultDir;
    if (tmpVaultDir && fs.existsSync(tmpVaultDir)) fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it("1) Aynı araçta 6'lı Promise.all fırtınası: 0 deadlock/500, en yüksek geçerli sayaç, tam NUMERIC maliyet ve tekil parça sıfırlama", async () => {
    const today = bugunTR();
    const dFuel = gunEkleTR(today, -5), dMaint = gunEkleTR(today, -4), dInsp = gunEkleTR(today, -3), dWo = gunEkleTR(today, -2);
    const responses = await Promise.all([
      requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokAdminA, body: { arac_id: aracStormId, tarih: dFuel, litre: 95.4, tutar: 4250.75, km: 50100, istasyon: 'E3C Opet' } }),
      requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokAdminA, body: { arac_id: aracStormId, bakim_turu: 'Şasi Kontrolü', tarih: dMaint, sayac: 50200, tutar: 8750.50, sifirla_parcalar: false } }),
      requestJson(srv.baseUrl, `/api/araclar/${aracStormId}/sayac`, { method: 'POST', token: tokAdminA, body: { okuma_tarihi: today, sayac_degeri: 50500, notlar: 'İleri okuma' } }),
      requestJson(srv.baseUrl, `/api/araclar/${aracStormId}/sayac`, { method: 'POST', token: tokDrvA, body: { okuma_tarihi: today, sayac_degeri: 49900, notlar: 'Bayat okuma' } }),
      requestJson(srv.baseUrl, `/api/is-emirleri/${woStormId}/tamamla`, { method: 'POST', token: tokAdminA, body: { tarih: dWo, sayac_degeri: 50400, tutar: 12340.25, sifirla_parcalar: [p3, p1, p2, p1], notlar: 'Sırasız/mükerrer parça dizisi' } }),
      requestJson(srv.baseUrl, `/api/zimmetler/${atamaStormId}/muayeneler`, { method: 'POST', token: tokDrvA, body: { muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: dInsp, sayac_degeri: 50300, fren_durumu: 'KUSURLU', otomatik_is_emri: true } }),
    ]);

    assert.equal(responses.some((r) => r.status >= 500 || r.body?.code === 'CONCURRENCY_CONFLICT'), false);
    const [rFuel, rMaint, rFwd, rStale, rWo, rInsp] = responses;
    assert.deepEqual([rFuel.status, rMaint.status, rFwd.status, rStale.status, rWo.status, rInsp.status], [201, 201, 201, 422, 200, 201]);
    assert.equal(rStale.body.code, 'SAYAC_KRONOLOJI_IHLALI');
    assert.ok(rInsp.body.is_emri?.is_emri_id > 0);

    assert.equal(Number((await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [aracStormId])).rows[0].guncel_km), 50500);
    const sums = (await pool.query(
      `SELECT (SELECT COALESCE(SUM(tutar), 0)::numeric(14,2)::text FROM yakitlar WHERE arac_id = $1) AS yakit_toplam,
              (SELECT COALESCE(SUM(maliyet), 0)::numeric(14,2)::text FROM bakimlar WHERE arac_id = $1) AS bakim_toplam`,
      [aracStormId]
    )).rows[0];
    assert.equal(sums.yakit_toplam, '4250.75');
    assert.equal(sums.bakim_toplam, '21090.75');

    const parts = (await pool.query('SELECT son_degisim_km, son_degisim_tarihi::text AS t FROM parca_takip WHERE parca_id = ANY($1::int[])', [[p1, p2, p3]])).rows;
    assert.equal(parts.length, 3);
    assert.ok(parts.every((p) => Number(p.son_degisim_km) === 50400 && p.t === dWo));
  });

  it('2) Ters sıralı parça kilidi [pA, pB, pC] vs [pC, pB, pA] AB-BA deadlock testi: 0 adet 40P01', async () => {
    const today = bugunTR();
    const woA = (await requestJson(srv.baseUrl, '/api/is-emirleri', { method: 'POST', token: tokAdminA, body: { arac_id: aracLockId, baslik: 'Ters Kilit A' } })).body.is_emri.is_emri_id;
    const woB = (await requestJson(srv.baseUrl, '/api/is-emirleri', { method: 'POST', token: tokAdminA, body: { arac_id: aracLockId, baslik: 'Ters Kilit B' } })).body.is_emri.is_emri_id;
    const [cA, cB] = await Promise.all([
      requestJson(srv.baseUrl, `/api/is-emirleri/${woA}/tamamla`, { method: 'POST', token: tokAdminA, body: { tarih: gunEkleTR(today, -2), sayac_degeri: 60200, tutar: 1500, sifirla_parcalar: [pA, pB, pC] } }),
      requestJson(srv.baseUrl, `/api/is-emirleri/${woB}/tamamla`, { method: 'POST', token: tokAdminA, body: { tarih: gunEkleTR(today, -1), sayac_degeri: 60400, tutar: 2500, sifirla_parcalar: [pC, pB, pA] } }),
    ]);
    assert.deepEqual([cA.status, cB.status], [200, 200]);

    const directTx = await Promise.all([
      withTransaction((c) => resetPartsLockedTx(c, { aracId: aracLockId, normKm: 60400, gun: today, sifirlaParcalar: [pA, pB, pC, pA] })),
      withTransaction((c) => resetPartsLockedTx(c, { aracId: aracLockId, normKm: 60400, gun: today, sifirlaParcalar: [pC, pB, pA, pC] })),
    ]);
    assert.deepEqual(directTx, [3, 3]);
  });

  it('3) Paralel OPEN_WORK_ORDER_EXISTS yarışı: 5x MUAYENE:<arac_id> ve 5x parca_id -> tam 1x 201 + 4x 409', async () => {
    const docRaces = await Promise.all(Array.from({ length: 5 }, (_, i) => requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokAdminA, body: { arac_id: aracLockId, kaynak_belge_anahtari: `MUAYENE:${aracLockId}`, baslik: `Muayene Yarış #${i}` },
    })));
    assert.deepEqual(docRaces.map((r) => r.status).sort((a, b) => a - b), [201, 409, 409, 409, 409]);
    assert.ok(docRaces.filter((r) => r.status === 409).every((r) => r.body.code === 'OPEN_WORK_ORDER_EXISTS'));

    const partRaces = await Promise.all(Array.from({ length: 5 }, (_, i) => requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokAdminA, body: { arac_id: aracLockId, parca_id: pA, baslik: `Parça Yarış #${i}` },
    })));
    assert.deepEqual(partRaces.map((r) => r.status).sort((a, b) => a - b), [201, 409, 409, 409, 409]);
    assert.ok(partRaces.filter((r) => r.status === 409).every((r) => r.body.code === 'OPEN_WORK_ORDER_EXISTS'));
  });

  it('4) İki adımlı kilit TOCTOU yarışı: yakitlar, bakimlar, is_emirleri, parca_takip ve belge_kasasi üzerinde 0 adet 500', async () => {
    const today = bugunTR();
    const mkYakit = async (km) => (await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokAdminA, body: { arac_id: aracLockId, tarih: today, litre: 40, tutar: 1800, km } })).body.id;
    const mkBakim = async (km) => (await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokAdminA, body: { arac_id: aracLockId, bakim_turu: 'TOCTOU Bakım', tarih: today, sayac: km, tutar: 2200, sifirla_parcalar: false } })).body.id;
    const mkParca = async (ad) => (await requestJson(srv.baseUrl, '/api/parcalar', { method: 'POST', token: tokAdminA, body: { arac_id: aracLockId, parca_adi: ad, degisim_araligi_km: 15000 } })).body.parca.parca_id;
    const mkWo = async (ad) => (await requestJson(srv.baseUrl, '/api/is-emirleri', { method: 'POST', token: tokAdminA, body: { arac_id: aracLockId, baslik: ad } })).body.is_emri.is_emri_id;

    const [y1, y2, b1, b2, pr1, pr2, w1, w2] = [
      await mkYakit(60500), await mkYakit(60600), await mkBakim(60700), await mkBakim(60800),
      await mkParca('TOCTOU Parça 1'), await mkParca('TOCTOU Parça 2'), await mkWo('TOCTOU WO 1'), await mkWo('TOCTOU WO 2'),
    ];
    const draftDoc = (await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token: tokAdminA, body: { arac_id: aracLockId, varlik_tipi: 'is_emri', orijinal_ad: 't.jpg', mime_tipi: 'image/jpeg', boyut_bayt: 8 },
    })).body.belge_id;

    const allRaces = await Promise.all([
      requestJson(srv.baseUrl, `/api/yakitlar/${y1}`, { method: 'PUT', token: tokAdminA, body: { arac_id: aracLockId, tarih: today, litre: 42, tutar: 1900, km: 60500 } }),
      requestJson(srv.baseUrl, `/api/yakitlar/${y1}`, { method: 'DELETE', token: tokAdminA }),
      requestJson(srv.baseUrl, `/api/yakitlar/${y2}`, { method: 'DELETE', token: tokAdminA }),
      requestJson(srv.baseUrl, `/api/yakitlar/${y2}`, { method: 'DELETE', token: tokAdminA }),
      requestJson(srv.baseUrl, `/api/bakimlar/${b1}`, { method: 'PUT', token: tokAdminA, body: { arac_id: aracLockId, bakim_turu: 'TOCTOU Güncel', tarih: today, sayac: 60700, tutar: 2400 } }),
      requestJson(srv.baseUrl, `/api/bakimlar/${b1}`, { method: 'DELETE', token: tokAdminA }),
      requestJson(srv.baseUrl, `/api/bakimlar/${b2}`, { method: 'DELETE', token: tokAdminA }),
      requestJson(srv.baseUrl, `/api/bakimlar/${b2}`, { method: 'DELETE', token: tokAdminA }),
      requestJson(srv.baseUrl, `/api/parcalar/${pr1}`, { method: 'PUT', token: tokAdminA, body: { notlar: 'Güncel' } }),
      requestJson(srv.baseUrl, `/api/parcalar/${pr1}`, { method: 'DELETE', token: tokAdminA }),
      requestJson(srv.baseUrl, `/api/parcalar/${pr2}`, { method: 'DELETE', token: tokAdminA }),
      requestJson(srv.baseUrl, `/api/parcalar/${pr2}`, { method: 'DELETE', token: tokAdminA }),
      requestJson(srv.baseUrl, `/api/is-emirleri/${w1}`, { method: 'PATCH', token: tokAdminA, body: { oncelik: 'kritik' } }),
      requestJson(srv.baseUrl, `/api/is-emirleri/${w1}/iptal`, { method: 'POST', token: tokAdminA, body: { red_iptal_nedeni: 'Eşzamanlı iptal' } }),
      requestJson(srv.baseUrl, `/api/is-emirleri/${w2}/iptal`, { method: 'POST', token: tokAdminA, body: { red_iptal_nedeni: 'İptal #1' } }),
      requestJson(srv.baseUrl, `/api/is-emirleri/${w2}/iptal`, { method: 'POST', token: tokAdminA, body: { red_iptal_nedeni: 'İptal #2' } }),
      requestJson(srv.baseUrl, `/api/belgeler/${draftDoc}/bagla`, { method: 'POST', token: tokAdminA, body: { varlik_tipi: 'is_emri', varlik_id: w1 } }),
      requestJson(srv.baseUrl, `/api/belgeler/${draftDoc}`, { method: 'DELETE', token: tokAdminA }),
    ]);

    assert.equal(allRaces.some((r) => r.status >= 500), false);
    assert.ok(allRaces.every((r) => [200, 204, 404, 409, 422].includes(r.status)));
    assert.deepEqual([allRaces[2].status, allRaces[3].status].sort((a, b) => a - b), [200, 404]);
    assert.deepEqual([allRaces[6].status, allRaces[7].status].sort((a, b) => a - b), [200, 404]);
    assert.deepEqual([allRaces[10].status, allRaces[11].status].sort((a, b) => a - b), [200, 404]);
    assert.deepEqual([allRaces[14].status, allRaces[15].status].sort((a, b) => a - b), [200, 409]);
  });

  it("5) pg_stat_activity havuz sızıntı kanıtı: fırtına sonrası 'idle in transaction%' oturum sayısı = 0", async () => {
    const idleRes = await pool.query(
      `SELECT count(*)::int AS cnt FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'`
    );
    assert.equal(idleRes.rows[0].cnt, 0);
  });
});
