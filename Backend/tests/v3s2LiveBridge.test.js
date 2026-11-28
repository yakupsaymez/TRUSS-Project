const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const loadEsm = (rel) => import(pathToFileURL(path.join(ROOT_DIR, rel)).href);

describe('V3-S2 (ADR-47): Saf Veri Adaptörleri, seed:demo İdempotensi & Finans Maskeleme Matrisi', () => {
  let srv, beforeSnap, adapterMod, geoMod, seedMod;
  let orgA, orgB, fmFin, fmNoFin, drvDisabled, tokFmFin, tokFmNoFin, aracKmId, aracSmhId;

  before(async () => {
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();
    [adapterMod, geoMod, seedMod] = await Promise.all([
      loadEsm('Frontend/src/dashboard/data/liveAdapter.js'),
      loadEsm('Frontend/src/dashboard/data/geo.js'),
      loadEsm('scripts/seed-demo-env.mjs'),
    ]);

    orgA = await createTestOrg('s2A');
    orgB = await createTestOrg('s2B');
    fmFin = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 's2FmFin', yetkiler: { yakit: true, bakim: true, finans: true } });
    fmNoFin = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 's2FmNoFin', yetkiler: { yakit: true, bakim: true, finans: false } });
    drvDisabled = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 's2DrvOff', yetkiler: { yakit: false, finans: false } });
    await pool.query('UPDATE users SET aktif_mi = FALSE WHERE user_id = $1', [drvDisabled.user_id]);

    tokFmFin = (await loginUser(srv.baseUrl, fmFin.email)).body.token;
    tokFmNoFin = (await loginUser(srv.baseUrl, fmNoFin.email)).body.token;

    const ins = await pool.query(
      `INSERT INTO araclar (plaka, marka, model, yil, guncel_km, guncel_calisma_saati, sayac_tipi, org_id, kullanici_id, hedef_tuketim)
       VALUES ('34S2KM01', 'Mercedes', 'Actros', 2024, 50000, 0, 'KM', $1, $2, 31.5),
              ('06S2SMH1', 'CAT', '336', 2024, 0, 2400, 'SMH', $1, $2, 18.5)
       RETURNING arac_id`,
      [orgA.org_id, fmFin.user_id]
    );
    aracKmId = ins.rows[0].arac_id;
    aracSmhId = ins.rows[1].arac_id;

    await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokFmFin, body: { arac_id: aracKmId, tarih: '2026-01-10', litre: 320, tutar: 14800, km: 51000 } });
    await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokFmFin, body: { arac_id: aracKmId, bakim_tipi: 'Periyodik Bakım', tarih: '2026-01-11', km: 51200, maliyet: 9600 } });
    await requestJson(srv.baseUrl, '/api/parcalar', { method: 'POST', token: tokFmFin, body: { arac_id: aracSmhId, parca_adi: 'Hidrolik Filtre', son_degisim_km: 1950, degisim_araligi_km: 500, son_degisim_tarihi: '2026-01-05', maliyet: 12500 } });
    await requestJson(srv.baseUrl, '/api/is-emirleri', { method: 'POST', token: tokFmFin, body: { arac_id: aracKmId, baslik: 'Fren kontrolü', kategori: 'ariza', tahmini_maliyet: 7400 } });
  });

  after(async () => {
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Saf adaptör: Null-Island (0,0), null/boş string koordinat filtresi, KM/SMH biçimlendirme & sıfıra bölme koruması', () => {
    assert.equal(geoMod.coordStatus(0, 0), 'GECERSIZ_0_0');
    assert.equal(geoMod.coordStatus('0.000000', '0.000000'), 'GECERSIZ_0_0');
    assert.equal(geoMod.coordStatus(null, null), 'KOORDINAT_YOK');
    assert.equal(geoMod.coordStatus('', '  '), 'KOORDINAT_YOK');
    assert.equal(geoMod.coordStatus(52.37, 4.89), 'ARALIK_DISI');
    assert.equal(geoMod.coordStatus('36.801900', '34.641500'), 'OK');

    const { valid, orphans } = adapterMod.partitionMapVehicles([
      { plaka: '33 TRS 202', son_enlem: '36.8019', son_boylam: '34.6415' },
      { plaka: '41 TRS 603', son_enlem: '0.000000', son_boylam: '0.000000' },
      { plaka: '34 TRS 701', son_enlem: null, son_boylam: null },
      { plaka: '99 OUT 001', son_enlem: 51.5, son_boylam: -0.12 },
    ]);
    assert.equal(valid.length, 1);
    assert.equal(valid[0].plaka, '33 TRS 202');
    assert.equal(orphans.length, 3);
    assert.deepEqual(orphans.map((o) => o.coordStatus), ['GECERSIZ_0_0', 'KOORDINAT_YOK', 'ARALIK_DISI']);

    assert.deepEqual(adapterMod.formatMeterReading(184200, 'KM'), { value: 184200, unit: 'KM', formatted: '184.200 KM' });
    assert.deepEqual(adapterMod.formatMeterReading(6420, 'SMH'), { value: 6420, unit: 'SMH', formatted: '6.420 SMH' });
    assert.deepEqual(adapterMod.formatMeterReading(-55, 'SMH'), { value: 0, unit: 'SMH', formatted: '0 SMH' });

    assert.equal(adapterMod.safeDivide(500, 0), 0);
    assert.equal(adapterMod.safeDivide(500, null), 0);
    const zeroLife = adapterMod.computePartWear({ parca_id: 1, parca_adi: 'Akü', degisim_araligi_km: 0, maliyet: 4000 }, 25000, true);
    assert.equal(zeroLife.valid, false);
    assert.equal(Number.isFinite(zeroLife.ratio), true);

    const critSmh = adapterMod.computePartWear({ parca_id: 2, parca_adi: 'Hidrolik Filtre', son_degisim_km: 5940, degisim_araligi_km: 500, maliyet: 14200 }, 6420, false);
    assert.equal(critSmh.valid, true);
    assert.equal(critSmh.kalan, 20);
    assert.equal(critSmh.durum, 'KRITIK');
    assert.equal(critSmh.maliyet, null);
  });

  it('2) Saf adaptör & Backend API: FLEET_MANAGER (finans: false) tam maliyet maskesi + aktif_mi=false 403 ACCOUNT_DISABLED', async () => {
    const disLogin = await loginUser(srv.baseUrl, drvDisabled.email);
    assert.equal(disLogin.status, 403);
    assert.equal(disLogin.body.code, 'ACCOUNT_DISABLED');

    const [meFin, meNoFin] = await Promise.all([
      requestJson(srv.baseUrl, '/api/users/me', { token: tokFmFin }),
      requestJson(srv.baseUrl, '/api/users/me', { token: tokFmNoFin }),
    ]);
    assert.equal(meFin.body.user.hasFinanceAccess, true);
    assert.equal(meNoFin.body.user.hasFinanceAccess, false);
    assert.equal(adapterMod.resolveHasFinanceAccess({ role: 'SYSTEM_ADMIN', yetkiler: {} }), true);
    assert.equal(adapterMod.resolveHasFinanceAccess({ role: 'FLEET_MANAGER', yetkiler: { finans: true } }), true);
    assert.equal(adapterMod.resolveHasFinanceAccess({ role: 'FLEET_MANAGER', yetkiler: { finans: false } }), false);
    assert.equal(adapterMod.resolveHasFinanceAccess({ role: 'DRIVER', yetkiler: { finans: false } }), false);

    const [aracNoFin, yakitNoFin, bakimNoFin, parcaNoFin, woNoFin, raporNoFin] = await Promise.all([
      requestJson(srv.baseUrl, '/api/araclar?arsiv=dahil', { token: tokFmNoFin }),
      requestJson(srv.baseUrl, '/api/yakitlar', { token: tokFmNoFin }),
      requestJson(srv.baseUrl, '/api/bakimlar', { token: tokFmNoFin }),
      requestJson(srv.baseUrl, '/api/parcalar', { token: tokFmNoFin }),
      requestJson(srv.baseUrl, '/api/is-emirleri', { token: tokFmNoFin }),
      requestJson(srv.baseUrl, '/api/raporlar/genel-ozet', { token: tokFmNoFin }),
    ]);
    assert.equal(raporNoFin.status, 403);
    assert.equal(raporNoFin.body.code, 'FORBIDDEN_PERMISSION');
    assert.ok(aracNoFin.body.araclar.every((r) => r.son_30_gun_yakit_tutari === null));
    const yakitRowsNoFin = Array.isArray(yakitNoFin.body) ? yakitNoFin.body : yakitNoFin.body.yakitlar;
    const bakimRowsNoFin = Array.isArray(bakimNoFin.body) ? bakimNoFin.body : bakimNoFin.body.bakimlar;
    assert.ok(Array.isArray(yakitRowsNoFin) && yakitRowsNoFin.every((r) => r.tutar === null && r.belge_url === null));
    assert.ok(Array.isArray(bakimRowsNoFin) && bakimRowsNoFin.every((r) => r.maliyet === null && r.belge_url === null));
    assert.ok(parcaNoFin.body.parcalar.every((r) => r.maliyet === null));
    assert.ok(woNoFin.body.is_emirleri.every((r) => r.tahmini_maliyet === null && r.gerceklesen_maliyet === null));

    const adaptedLocked = adapterMod.adaptLiveCommandData(
      {
        araclar: aracNoFin.body.araclar,
        yakitlar: [{ yakit_id: 1, arac_id: aracKmId, tarih: '2026-11-20', litre: 310, tutar: 15500, km: 51000 }],
        bakimlar: [{ bakim_id: 1, arac_id: aracKmId, bakim_tipi: 'Bakım', tarih: '2026-11-21', km: 51200, maliyet: 9600 }],
        parcalar: [{ parca_id: 1, arac_id: aracSmhId, parca_adi: 'Hidrolik Filtre', son_degisim_km: 1950, degisim_araligi_km: 500, maliyet: 12500 }],
        isEmirleri: [{ is_emri_id: 1, arac_id: aracKmId, baslik: 'Fren', kategori: 'ariza', oncelik: 'yuksek', durum: 'acik', tahmini_maliyet: 7400 }],
      },
      { user: meNoFin.body.user, today: '2026-11-28' }
    );
    assert.ok(adaptedLocked.assets.every((a) => a.tco.every((m) => m.yakit === 0 && m.bakim === 0)));
    assert.ok(adaptedLocked.assets.every((a) => a.dolumlar.every((d) => d.tutar === null)));
    assert.ok(adaptedLocked.assets.every((a) => a.parca_takip.every((p) => p.maliyet === null)));
    assert.ok(adaptedLocked.hareketler.every((h) => h.tutar === null));
    assert.ok(adaptedLocked.is_emirleri.every((w) => w.kalemler.length === 0));
  });

  it('3) seed-demo-env: üretim/uzak sunucu koruma kilidi + izole şemada 3x ardışık idempotensi', async () => {
    assert.throws(
      () => seedMod.assertSafeSeedEnvironment({ NODE_ENV: 'production', DB_HOST: '127.0.0.1', DB_NAME: 'truss_db' }),
      (e) => e.code === 'SEED_FORBIDDEN_IN_PROD'
    );
    assert.throws(
      () => seedMod.assertSafeSeedEnvironment({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@db.prod-cluster.internal:5432/truss_dev' }),
      (e) => e.code === 'SEED_REMOTE_DB_BLOCKED'
    );
    assert.throws(
      () => seedMod.assertSafeSeedEnvironment({ NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/truss_production' }),
      (e) => e.code === 'SEED_PROD_DB_BLOCKED'
    );

    const schema = `truss_s2_seed_${Date.now()}`;
    const safeEnv = { NODE_ENV: 'test', DB_HOST: '127.0.0.1', DB_NAME: 'truss_test' };
    await pool.query(`CREATE SCHEMA "${schema}"`);
    try {
      const r1 = await seedMod.seedDemoEnvironment({ env: safeEnv, pool, schema, bcryptRounds: 4, today: '2026-11-28' });
      const r2 = await seedMod.seedDemoEnvironment({ env: safeEnv, pool, schema, bcryptRounds: 4, today: '2026-11-28', ensureMigrations: false });
      const r3 = await seedMod.seedDemoEnvironment({ env: safeEnv, pool, schema, bcryptRounds: 4, today: '2026-11-28', ensureMigrations: false });

      assert.deepEqual(r1.orgIds, r2.orgIds);
      assert.deepEqual(r2.orgIds, r3.orgIds);
      assert.deepEqual(r1.userIds, r3.userIds);
      assert.deepEqual(r1.aracIds, r3.aracIds);
      assert.deepEqual(r1.counts, r3.counts);
      assert.equal(r3.counts.orgs, 2);
      assert.equal(r3.counts.users, 9);
      assert.equal(r3.counts.vehicles, 12);
      assert.ok(r3.counts.anomaliler >= 2);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
  });
});
