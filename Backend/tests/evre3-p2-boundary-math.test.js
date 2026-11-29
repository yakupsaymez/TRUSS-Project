const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { runMigrations } = require('../scripts/migrate');
const { buildActionCenterData } = require('../services/actionCenterService');
const { stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

const fetchCsvText = async (baseUrl, reqPath, token) => {
  const res = await fetch(`${baseUrl}${reqPath}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, text: await res.text() };
};

describe('EVRE 3 — PAKET 2 (E3-P2): Europe/Istanbul Gece Yarısı, Artık Yıl (29 Şubat), SMH 99999.9 ve 0/1 Araç NaN Duvarı', () => {
  let srv, beforeSnap;
  let orgMath, orgZero, orgOne, admMath, admZero, admOne;
  let tokMath, tokZero, tokOne;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    const fullPerms = { yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true };
    [orgMath, orgZero, orgOne] = [await createTestOrg('e3p2Math'), await createTestOrg('e3p2Zero'), await createTestOrg('e3p2One')];
    admMath = await createTestUser({ orgId: orgMath.org_id, role: 'SYSTEM_ADMIN', tag: 'e3mAdm', yetkiler: fullPerms });
    admZero = await createTestUser({ orgId: orgZero.org_id, role: 'SYSTEM_ADMIN', tag: 'e3zAdm', yetkiler: fullPerms });
    admOne = await createTestUser({ orgId: orgOne.org_id, role: 'SYSTEM_ADMIN', tag: 'e3oAdm', yetkiler: fullPerms });

    tokMath = (await loginUser(srv.baseUrl, admMath.email)).body.token;
    tokZero = (await loginUser(srv.baseUrl, admZero.email)).body.token;
    tokOne = (await loginUser(srv.baseUrl, admOne.email)).body.token;
  });

  after(async () => {
    resetAllRateLimiters();
    stopAllRateLimiterCleanups();
    if (srv) await srv.close();
    await cleanupTestSuite();
    await pool.query('VACUUM (ANALYZE)');
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Europe/Istanbul 23:59:59+03:00 vs 00:00:01+03:00 (UTC 21:00:01Z) ay/yıl geçişi: Mart=1000.00, Nisan=2500.00, 0 UTC kayması', async () => {
    const vId = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokMath,
      body: { plaka: '34 E3M 101', kategori: 'Çekici', marka: 'Mercedes-Benz', model: 'Actros', yil: 2025, sayac_tipi: 'KM', guncel_km: 10000 },
    })).body.arac.arac_id;

    // Yıl geçişi: 2025-12-31T23:59:59+03:00 (400 ₺) vs 2025-12-31T21:00:01Z (= 2026-01-01 00:00:01+03:00, 600 ₺)
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokMath, body: { arac_id: vId, tarih: '2025-12-31T23:59:59+03:00', litre: 10, tutar: 400, km: 10100 } })).status, 201);
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokMath, body: { arac_id: vId, tarih: '2025-12-31T21:00:01Z', litre: 15, tutar: 600, km: 10200 } })).status, 201);

    // Mart -> Nisan geçişi: 2026-03-31T23:59:59+03:00 (1000.00 ₺) vs 2026-04-01T00:00:01+03:00 (1500.00 ₺) + 2026-03-31T21:00:01Z (1000.00 ₺)
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokMath, body: { arac_id: vId, tarih: '2026-03-31T23:59:59+03:00', litre: 25, tutar: 1000.00, km: 10500 } })).status, 201);
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokMath, body: { arac_id: vId, tarih: '2026-04-01T00:00:01+03:00', litre: 30, tutar: 1500.00, km: 10800 } })).status, 201);
    assert.equal((await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokMath, body: { arac_id: vId, bakim_tipi: 'Nisan Gece Bakımı', tarih: '2026-03-31T21:00:01Z', km: 10900, maliyet: 1000.00 } })).status, 201);

    await pool.query(
      `INSERT INTO is_emirleri (org_id, arac_id, baslik, kategori, durum, olusturma_tarihi)
       VALUES ($1, $2, 'Mart Son Saniye IE', 'ariza', 'acik', '2026-03-31T23:59:59+03:00'),
              ($1, $2, 'Nisan Ilk Saniye IE', 'ariza', 'acik', '2026-04-01T00:00:01+03:00')`,
      [orgMath.org_id, vId]
    );

    const [tcoMar, tcoApr, bMar, bApr, bDec, bJan, harMar, harApr, woMar, woApr] = await Promise.all([
      requestJson(srv.baseUrl, '/api/raporlar/tco-analizi?baslangic=2026-03-01&bitis=2026-03-31', { token: tokMath }),
      requestJson(srv.baseUrl, '/api/raporlar/tco-analizi?baslangic=2026-04-01&bitis=2026-04-30', { token: tokMath }),
      requestJson(srv.baseUrl, '/api/raporlar/butce?ay=2026-03', { token: tokMath }),
      requestJson(srv.baseUrl, '/api/raporlar/butce?ay=2026-04', { token: tokMath }),
      requestJson(srv.baseUrl, '/api/raporlar/butce?ay=2025-12', { token: tokMath }),
      requestJson(srv.baseUrl, '/api/raporlar/butce?ay=2026-01', { token: tokMath }),
      fetchCsvText(srv.baseUrl, '/api/raporlar/export/hareketler?baslangic=2026-03-01&bitis=2026-03-31', tokMath),
      fetchCsvText(srv.baseUrl, '/api/raporlar/export/hareketler?baslangic=2026-04-01&bitis=2026-04-30', tokMath),
      fetchCsvText(srv.baseUrl, '/api/raporlar/export/is-emirleri?baslangic=2026-03-01&bitis=2026-03-31', tokMath),
      fetchCsvText(srv.baseUrl, '/api/raporlar/export/is-emirleri?baslangic=2026-04-01&bitis=2026-04-30', tokMath),
    ]);

    assert.equal(Number(tcoMar.body.ozet.toplam_filo_maliyet), 1000);
    assert.equal(Number(tcoApr.body.ozet.toplam_filo_maliyet), 2500);
    assert.equal(Number(bMar.body.mevcut_ay.toplam_gerceklesen), 1000);
    assert.equal(Number(bApr.body.mevcut_ay.toplam_gerceklesen), 2500);
    assert.equal(Number(bDec.body.mevcut_ay.toplam_gerceklesen), 400);
    assert.equal(Number(bJan.body.mevcut_ay.toplam_gerceklesen), 600);
    assert.equal(harMar.text.slice(1).split('\r\n').length, 2);
    assert.equal(harApr.text.slice(1).split('\r\n').length, 3);
    assert.ok(woMar.text.includes('Mart Son Saniye IE') && !woMar.text.includes('Nisan Ilk Saniye IE'));
    assert.ok(woApr.text.includes('Nisan Ilk Saniye IE') && !woApr.text.includes('Mart Son Saniye IE'));
  });

  it('2) Artık yıl (2024-02-29 & 2028-02-29) kesinliği ve geçersiz tarihlerde (2026-02-29, 2026-04-31, not-a-date, ters aralık) 0 adet 500', async () => {
    const leapVeh = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokMath,
      body: { plaka: '34 E3M 229', marka: 'Volvo', model: 'FH', yil: 2024, sayac_tipi: 'KM', guncel_km: 5000, muayene_tarihi: '2028-02-29' },
    })).body.arac.arac_id;

    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokMath, body: { arac_id: leapVeh, tarih: '2024-02-29', litre: 50, tutar: 2100.50, km: 5200 },
    })).status, 201);
    const feb24 = await requestJson(srv.baseUrl, `/api/raporlar/butce?ay=2024-02`, { token: tokMath });
    assert.equal(feb24.status, 200);
    assert.equal(feb24.body.mevcut_ay.bitis, '2024-02-29');
    assert.equal(Number(feb24.body.mevcut_ay.toplam_gerceklesen), 2100.5);

    const acData = await buildActionCenterData(pool, admMath, new Date('2028-02-20T12:00:00+03:00'));
    const leapAlert = acData.ogeler.find((x) => x.arac_id === leapVeh && x.kategori === 'belge');
    assert.ok(leapAlert, '2028-02-29 muayene vadesi uyarısı üretilmeli');
    assert.equal(leapAlert.meta.tarih, '2028-02-29');
    assert.equal(leapAlert.meta.gun_farki, 9);

    const reportPaths = [
      '/api/raporlar/genel-ozet', '/api/raporlar/aylik-trend', '/api/raporlar/arac-maliyet',
      '/api/raporlar/butce', '/api/raporlar/tco-analizi',
      '/api/raporlar/export/filo-maliyet', '/api/raporlar/export/hareketler', '/api/raporlar/export/is-emirleri',
      '/api/denetim-kayitlari',
    ];
    for (const p of reportPaths) {
      for (const q of ['baslangic=2026-02-29', 'bitis=2026-04-31', 'baslangic=not-a-date', 'baslangic=2026-05-10&bitis=2026-05-01']) {
        const r = await requestJson(srv.baseUrl, `${p}?${q}`, { token: tokMath });
        assert.ok(r.status === 400 || r.status === 422, `${p}?${q} 400/422 dönmeli (gelen: ${r.status})`);
      }
    }
    for (const badDate of ['2026-02-29', '2026-2-29', '2026-04-31', 'not-a-date']) {
      const wr = await requestJson(srv.baseUrl, '/api/yakitlar', {
        method: 'POST', token: tokMath, body: { arac_id: leapVeh, tarih: badDate, litre: 20, tutar: 800, km: 5300 },
      });
      assert.ok(wr.status === 400 || wr.status === 422, `POST /api/yakitlar tarih=${badDate} 400/422 dönmeli (gelen: ${wr.status})`);
    }
  });

  it('3) SMH 99999.8 -> 99999.9 -> 100000.0 uç okumaları, 9999999.99 NUMERIC kuruş kesinliği ve 422 SAYAC_KRONOLOJI_IHLALI', async () => {
    const smhId = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokMath,
      body: { plaka: '06 E3M 601', kategori: 'İş Makinesi', marka: 'CAT', model: '395', yil: 2025, sayac_tipi: 'SMH', guncel_calisma_saati: 99999.8 },
    })).body.arac.arac_id;

    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${smhId}/sayac`, {
      method: 'POST', token: tokMath, body: { okuma_tarihi: '2026-06-01', sayac_degeri: 99999.8 },
    })).status, 201);
    assert.equal((await requestJson(srv.baseUrl, '/api/parcalar', {
      method: 'POST', token: tokMath,
      body: { arac_id: smhId, parca_adi: 'E3P2 Hidrolik Valf', son_degisim_km: 99999.8, degisim_araligi_km: 0.2, son_degisim_tarihi: '2026-06-01', maliyet: 0 },
    })).status, 201);

    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokMath, body: { arac_id: smhId, tarih: '2026-06-02', litre: 100, tutar: 4999999.99, km: 99999.9 },
    })).status, 201);
    assert.equal((await requestJson(srv.baseUrl, '/api/bakimlar', {
      method: 'POST', token: tokMath, body: { arac_id: smhId, bakim_tipi: 'Ana Pompa Revizyonu', tarih: '2026-06-03', km: 100000.0, maliyet: 5000000.00 },
    })).status, 201);

    const rollbackTry = await requestJson(srv.baseUrl, `/api/araclar/${smhId}/sayac`, {
      method: 'POST', token: tokMath, body: { okuma_tarihi: '2026-06-04', sayac_degeri: 99999.8 },
    });
    assert.equal(rollbackTry.status, 422);
    assert.equal(rollbackTry.body.code, 'SAYAC_KRONOLOJI_IHLALI');

    const tcoJune = await requestJson(srv.baseUrl, '/api/raporlar/tco-analizi?baslangic=2026-06-01&bitis=2026-06-30', { token: tokMath });
    assert.equal(tcoJune.status, 200);
    const smhRow = tcoJune.body.araclar.find((r) => r.arac_id === smhId);
    assert.equal(smhRow.birim_etiket, '₺/Saat');
    assert.equal(smhRow.donem_mesafe, 0.2);
    assert.equal(smhRow.toplam_maliyet, 9999999.99);
    assert.equal(smhRow.birim_maliyet, 49999999.95);
    assert.equal(tcoJune.body.ozet.smh_havuzu.toplam_saat, 0.2);
    assert.equal(tcoJune.body.ozet.smh_havuzu.toplam_maliyet, 9999999.99);
    assert.ok(smhRow.nedenler.some((n) => n.includes('gecikmiş kritik parça')));
  });

  it('4) 0 araçlı ve 1 hareketsiz/arşivli araçlı (butce=0) kiracıda tüm rapor/anomali/aksiyon/CSV uçlarında 0 NaN/Infinity/500', async () => {
    await requestJson(srv.baseUrl, '/api/raporlar/butce', { method: 'PUT', token: tokZero, body: { aylik_yakit_butcesi: 0, aylik_bakim_butcesi: 0 } });
    await requestJson(srv.baseUrl, '/api/raporlar/butce', { method: 'PUT', token: tokOne, body: { aylik_yakit_butcesi: 0, aylik_bakim_butcesi: 0 } });
    const idleVeh = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokOne, body: { plaka: '34 E3O 001', marka: 'Ford', model: 'Transit', yil: 2025, sayac_tipi: 'KM', guncel_km: 0 },
    })).body.arac.arac_id;

    const verifyTenantZeroNan = async (tok) => {
      resetAllRateLimiters();
      const jsonEps = [
        '/api/raporlar/genel-ozet', '/api/raporlar/genel-ozet?arsiv_dahil=true',
        '/api/raporlar/tco-analizi', '/api/raporlar/tco-analizi?arsiv_dahil=true',
        '/api/raporlar/butce', '/api/raporlar/aylik-trend', '/api/raporlar/arac-maliyet',
        '/api/yakitlar/anomaliler', '/api/bildirimler/aksiyon-merkezi',
      ];
      for (const ep of jsonEps) {
        const r = await requestJson(srv.baseUrl, ep, { token: tok });
        assert.equal(r.status, 200, `${ep} 200 dönmeli`);
        const raw = JSON.stringify(r.body);
        assert.equal(/NaN|Infinity/.test(raw), false, `${ep} NaN/Infinity içeremez`);
      }
      const scan = await requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tok });
      assert.equal(scan.status, 200);
      assert.equal(/NaN|Infinity/.test(JSON.stringify(scan.body)), false);
      for (const kind of ['filo-maliyet', 'hareketler', 'is-emirleri']) {
        const c = await fetchCsvText(srv.baseUrl, `/api/raporlar/export/${kind}`, tok);
        assert.equal(c.status, 200);
        assert.equal(/NaN|Infinity/.test(c.text), false);
      }
    };

    await verifyTenantZeroNan(tokZero);
    await verifyTenantZeroNan(tokOne);
    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${idleVeh}/arsiv`, { method: 'PATCH', token: tokOne, body: { arsiv_nedeni: 'Tek arşiv testi' } })).status, 200);
    await verifyTenantZeroNan(tokOne);
  });
});
