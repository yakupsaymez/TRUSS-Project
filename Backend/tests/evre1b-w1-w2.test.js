const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR } = require('../utils/dateUtils');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

describe('EVRE 1B — PAKET 1 (W1: İş Emri JSONB/Kilitler & W2: Atomik LedgerImport)', () => {
  let srv, beforeSnap, orgA, adminA, fmFinA, fmNoFinA, drvKmA;
  let tokAdmin, tokFmFin, tokFmNoFin, tokDrvKm;
  let aracKmId, aracKm2Id, aracSmhId, parcaId;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    orgA = await createTestOrg('e1bP1');
    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'p1Adm' });
    fmFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p1FmFin', yetkiler: { yakit: true, bakim: true, finans: true, envanter: true, zimmet: true } });
    fmNoFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p1FmNoFin', yetkiler: { yakit: true, bakim: true, finans: false, envanter: true, zimmet: true } });
    drvKmA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p1DrvKm', yetkiler: {} });

    tokAdmin = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmFin = (await loginUser(srv.baseUrl, fmFinA.email)).body.token;
    tokFmNoFin = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
    tokDrvKm = (await loginUser(srv.baseUrl, drvKmA.email)).body.token;

    const ins = await pool.query(
      `INSERT INTO araclar (plaka, marka, model, yil, guncel_km, guncel_calisma_saati, sayac_tipi, muayene_tarihi, sigorta_tarihi, org_id, kullanici_id)
       VALUES ('34 İST 101', 'Mercedes-Benz', 'Actros', 2024, 150000, 0, 'KM', '2026-12-05', '2026-12-12', $1, $2),
              ('34 E1B 202', 'Ford', 'F-Max', 2024, 80000, 0, 'KM', '2026-12-10', '2026-12-20', $1, $2),
              ('06 E1B 601', 'Caterpillar', '336', 2024, 0, 6420.0, 'SMH', '2026-12-15', NULL, $1, $2)
       RETURNING arac_id`,
      [orgA.org_id, adminA.user_id]
    );
    [aracKmId, aracKm2Id, aracSmhId] = ins.rows.map((r) => r.arac_id);
    await pool.query(`INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, aktif) VALUES ($1, $2, TRUE)`, [aracKmId, drvKmA.user_id]);
    const pRes = await pool.query(
      `INSERT INTO parca_takip (arac_id, parca_adi, son_degisim_km, degisim_araligi_km, son_degisim_tarihi, maliyet)
       VALUES ($1, 'Ön Fren Balatası', 110000, 40000, '2026-01-10', 12000) RETURNING parca_id`,
      [aracKmId]
    );
    parcaId = pRes.rows[0].parca_id;
  });

  after(async () => {
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) W1: kalemler & durum_gecmisi JSONB kalıcılığı + servis_adi korunumu + detay okuması', async () => {
    const cr = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFin,
      body: { arac_id: aracKmId, baslik: 'Fren sistemi revizyonu', kategori: 'ariza', oncelik: 'yuksek', servis_adi: 'Mersin Ağır Vasıta Servisi' },
    });
    assert.equal(cr.status, 201);
    const woId = cr.body.is_emri.is_emri_id;
    assert.equal(cr.body.is_emri.servis_adi, 'Mersin Ağır Vasıta Servisi');
    assert.equal(cr.body.is_emri.durum_gecmisi.length, 1);

    const patchItems = await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}`, {
      method: 'PATCH', token: tokFmFin,
      body: {
        durum: 'serviste',
        kalemler: [
          { kalem_id: 'KLM-1', ad: 'Fren Balata Seti', tur: 'PARCA', miktar: 2, birim_fiyat: 6000.25 },
          { kalem_id: 'KLM-2', aciklama: 'Atölye İşçiliği', tur: 'ISCILIK', adet: 1, birim_fiyat: 8500.5 },
        ],
      },
    });
    assert.equal(patchItems.status, 200);
    assert.equal(patchItems.body.is_emri.servis_adi, 'Mersin Ağır Vasıta Servisi');
    assert.equal(patchItems.body.is_emri.tahmini_maliyet, 20501);
    assert.deepEqual(patchItems.body.is_emri.kalemler.map((k) => k.tutar), [12000.5, 8500.5]);

    const det = await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}`, { token: tokFmFin });
    assert.equal(det.status, 200);
    assert.equal(det.body.is_emri.servis_adi, 'Mersin Ağır Vasıta Servisi');
    assert.equal(det.body.is_emri.kalemler.length, 2);

    const comp = await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}/tamamla`, {
      method: 'POST', token: tokFmFin, body: { tarih: bugunTR(), sayac_degeri: 150250, tutar: 20501, notlar: 'Revizyon bitti' },
    });
    assert.equal(comp.status, 200);
    assert.equal(comp.body.is_emri.servis_adi, 'Mersin Ağır Vasıta Servisi');
    assert.deepEqual(comp.body.is_emri.durum_gecmisi.map((g) => g.durum), ['acik', 'serviste', 'tamamlandi']);
    assert.ok(comp.body.is_emri.durum_gecmisi.every((g) => g.tarih && g.user_id && g.ad_soyad));
  });

  it('2) W1 (BUG-05): finans:false okuma maskeleme + kalem ekleme ve tamamlamada maliyet ezmeme zırhı', async () => {
    const cr = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFin,
      body: {
        arac_id: aracKm2Id, baslik: 'Şanzıman revizyonu', kategori: 'periyodik_bakim', servis_adi: 'Gaziantep Yetkili Atölye',
        kalemler: [{ kalem_id: 'K-FIN-1', ad: 'Şanzıman Kiti', tur: 'PARCA', miktar: 1, birim_fiyat: 34800 }],
      },
    });
    const woId = cr.body.is_emri.is_emri_id;
    const readNoFin = await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}`, { token: tokFmNoFin });
    assert.equal(readNoFin.status, 200);
    assert.equal(readNoFin.body.is_emri.tahmini_maliyet, null);
    assert.equal(readNoFin.body.is_emri.kalemler[0].birim_fiyat, null);
    assert.equal(readNoFin.body.is_emri.kalemler[0].tutar, null);

    const patchNoFin = await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}`, {
      method: 'PATCH', token: tokFmNoFin,
      body: {
        durum: 'serviste', tahmini_maliyet: 0,
        kalemler: [
          { kalem_id: 'K-FIN-1', ad: 'Şanzıman Kiti', tur: 'PARCA', miktar: 1, birim_fiyat: 0 },
          { kalem_id: 'K-OP-2', ad: 'Saha Yol Testi', tur: 'ISCILIK', miktar: 1, birim_fiyat: null },
        ],
      },
    });
    assert.equal(patchNoFin.status, 200);
    assert.equal(patchNoFin.body.is_emri.tahmini_maliyet, null);

    const compNoFin = await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}/tamamla`, {
      method: 'POST', token: tokFmNoFin, body: { tarih: bugunTR(), sayac_degeri: 80400, tutar: 0, notlar: 'Saha onayı' },
    });
    assert.equal(compNoFin.status, 200);
    assert.equal(compNoFin.body.bakim.maliyet, null);

    const [dbWo, dbBakim] = await Promise.all([
      pool.query('SELECT tahmini_maliyet, gerceklesen_maliyet, kalemler, servis_adi FROM is_emirleri WHERE is_emri_id = $1', [woId]),
      pool.query('SELECT maliyet FROM bakimlar WHERE bakim_id = $1', [compNoFin.body.is_emri.olusulan_bakim_id]),
    ]);
    assert.equal(Number(dbWo.rows[0].tahmini_maliyet), 34800);
    assert.equal(Number(dbWo.rows[0].gerceklesen_maliyet), 34800);
    assert.equal(Number(dbWo.rows[0].kalemler[0].birim_fiyat), 34800);
    assert.equal(dbWo.rows[0].servis_adi, 'Gaziantep Yetkili Atölye');
    assert.equal(Number(dbBakim.rows[0].maliyet), 34800);
  });

  it('3) W1 (BUG-12 & BUG-21): parca_id & kaynak_belge_anahtari 409 OPEN_WORK_ORDER_EXISTS kilidi + DRIVER oncelik', async () => {
    const [p1, p2] = await Promise.all([
      requestJson(srv.baseUrl, '/api/is-emirleri', { method: 'POST', token: tokFmFin, body: { arac_id: aracKmId, parca_id: parcaId, baslik: 'Balata değişimi #1', kategori: 'periyodik_bakim' } }),
      requestJson(srv.baseUrl, '/api/is-emirleri', { method: 'POST', token: tokFmFin, body: { arac_id: aracKmId, parca_id: parcaId, baslik: 'Balata değişimi #2', kategori: 'periyodik_bakim' } }),
    ]);
    assert.deepEqual([p1.status, p2.status].sort((a, b) => a - b), [201, 409]);
    const winnerPartWo = p1.status === 201 ? p1.body.is_emri : p2.body.is_emri;
    assert.equal((p1.status === 409 ? p1 : p2).body.code, 'OPEN_WORK_ORDER_EXISTS');

    const doc1 = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFin, body: { arac_id: aracKmId, kaynak_belge_anahtari: `MUAYENE:${aracKmId}`, baslik: 'TÜVTÜRK Muayene Yenileme', kategori: 'diger' },
    });
    assert.equal(doc1.status, 201);
    const docDup = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFin, body: { arac_id: aracKmId, kaynak_belge_anahtari: `BLG-MUA-${aracKmId}`, baslik: 'Mükerrer muayene', kategori: 'diger' },
    });
    assert.equal(docDup.status, 409);
    assert.equal(docDup.body.code, 'OPEN_WORK_ORDER_EXISTS');

    const badDoc = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFin, body: { arac_id: aracKmId, kaynak_belge_anahtari: `MUAYENE:${aracKm2Id}`, baslik: 'Yanlış araç anahtarı' },
    });
    assert.equal(badDoc.status, 422);

    await requestJson(srv.baseUrl, `/api/is-emirleri/${winnerPartWo.is_emri_id}/iptal`, { method: 'POST', token: tokFmFin, body: { red_iptal_nedeni: 'Kapanış' } });
    const reopenPart = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFin, body: { arac_id: aracKmId, parca_id: parcaId, baslik: 'Balata yeniden açıldı', kategori: 'periyodik_bakim' },
    });
    assert.equal(reopenPart.status, 201);

    const drvWo = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokDrvKm,
      body: {
        arac_id: aracKmId, baslik: 'Acil hava körüğü patlağı', kategori: 'ariza', oncelik: 'kritik',
        termin_tarihi: '2026-12-25', atanan: 'Dış Servis', tahmini_maliyet: 50000,
        kalemler: [{ ad: 'Yetkisiz Kalem', miktar: 1, birim_fiyat: 50000 }],
      },
    });
    assert.equal(drvWo.status, 201);
    assert.equal(drvWo.body.is_emri.oncelik, 'kritik');
    assert.equal(drvWo.body.is_emri.planlanan_tarih, null);
    assert.equal(drvWo.body.is_emri.servis_adi, null);
    assert.equal(drvWo.body.is_emri.tahmini_maliyet, null);
    assert.deepEqual(drvWo.body.is_emri.kalemler, []);
  });

  it('4) W2: TARİH/İSTASYON/FİŞ NO tr-TR CSV, karışık CSV TUR_UYUSMAZLIGI, 7 sütun YAKIT ve kalıcı toplu BAKIM', async () => {
    const today = bugunTR();
    const fuelCsv = [
      'PLAKA;TARİH;LİTRE;TUTAR;KM;İSTASYON;FİŞ NO',
      `34 ist 101;${today};45.50;1.250,75;150500;Opet Gebze Terminali;FİŞ-7701`,
      `34 İST 101;${today};30,0;900,00;150600;=HYPERLINK("http://kotu.local");FİŞ-7702`,
      `99 YOK 999;${today};20;600;10000;Shell;FİŞ-7703`,
      `34 İST 101;${today};20;600;140000;Shell;FİŞ-7704`,
    ].join('\n');

    const prevFuel = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: fuelCsv } });
    assert.equal(prevFuel.status, 200);
    assert.equal(prevFuel.body.ozet.gecerli, 2);
    assert.equal(prevFuel.body.ozet.hatali, 2);
    assert.equal(prevFuel.body.ozet.toplam_tutar, 2150.75);
    assert.equal(prevFuel.body.satirlar[1].istasyon.startsWith("'="), true);
    assert.equal(prevFuel.body.satirlar[2].neden_kodu, 'PLAKA_BULUNAMADI');
    assert.equal(prevFuel.body.satirlar[3].neden_kodu, 'SAYAC_KRONOLOJI_IHLALI');

    const impFuel = await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: fuelCsv } });
    assert.equal(impFuel.status, 201);
    assert.equal(impFuel.body.ozet.eklenen, 2);

    const [dbFuel, meterFuelLog] = await Promise.all([
      pool.query(`SELECT litre, tutar, km, notlar, fatura_no FROM yakitlar WHERE arac_id = $1 AND fatura_no = 'FİŞ-7701'`, [aracKmId]),
      pool.query(`SELECT COUNT(*)::int AS c FROM sayac_okumalari WHERE arac_id = $1 AND kaynak = 'YAKIT' AND sayac_degeri IN (150500, 150600)`, [aracKmId]),
    ]);
    assert.equal(Number(dbFuel.rows[0].litre), 45.5);
    assert.equal(Number(dbFuel.rows[0].tutar), 1250.75);
    assert.match(dbFuel.rows[0].notlar, /Opet Gebze Terminali/);
    assert.equal(dbFuel.rows[0].fatura_no, 'FİŞ-7701');
    assert.equal(meterFuelLog.rows[0].c, 2);

    const mixedInFuel = `PLAKA;TARİH;TÜR;MİKTAR;TUTAR;KM;İSTASYON;FATURA NO\n34 İST 101;${today};BAKIM;1;8500;150700;Gebze Servis;BKM-01`;
    const mixPrev1 = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: mixedInFuel } });
    assert.equal(mixPrev1.body.satirlar[0].neden_kodu, 'TUR_UYUSMAZLIGI');
    const mixCommit1 = await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: mixedInFuel } });
    assert.equal(mixCommit1.status, 422);
    assert.equal(mixCommit1.body.code, 'TUR_UYUSMAZLIGI');

    const fuelSchemaInBakim = `PLAKA;TARİH;LİTRE;TUTAR;KM;İSTASYON\n34 İST 101;${today};50;2000;150700;Opet`;
    const mixPrev2 = await requestJson(srv.baseUrl, '/api/bakimlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: fuelSchemaInBakim } });
    assert.equal(mixPrev2.body.satirlar[0].neden_kodu, 'TUR_UYUSMAZLIGI');

    const bakimCsv = [
      'PLAKA;TARİH;İŞLEM;MALİYET;ÇALIŞMA SAATİ;SERVİS ADI;FATURA NO;AÇIKLAMA',
      `06 E1B 601;${today};Periyodik Bakım;18.450,50;6425,4;Ankara CAT Servisi;BKM-9901;500 saatlik hidrolik bakım`,
      `34 E1B 202;${today};Balata Değişimi;9200.25;80900;Gebze Fren Merkezi;BKM-9902;Arka aks balata`,
    ].join('\n');

    const noFinBakimCommit = await requestJson(srv.baseUrl, '/api/bakimlar/toplu', { method: 'POST', token: tokFmNoFin, body: { csv_text: bakimCsv } });
    assert.equal(noFinBakimCommit.status, 403);
    assert.equal(noFinBakimCommit.body.code, 'FINANS_YETKISI_YOK');

    const prevBakim = await requestJson(srv.baseUrl, '/api/bakimlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: bakimCsv } });
    assert.equal(prevBakim.body.ozet.gecerli, 2);
    assert.equal(prevBakim.body.ozet.toplam_tutar, 27650.75);

    const impBakim = await requestJson(srv.baseUrl, '/api/bakimlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: bakimCsv } });
    assert.equal(impBakim.status, 201);
    assert.equal(impBakim.body.ozet.eklenen, 2);

    const [smhBakimQ, smhAracQ, auditQ] = await Promise.all([
      pool.query(`SELECT km, maliyet, notlar FROM bakimlar WHERE arac_id = $1 AND fatura_no = 'BKM-9901'`, [aracSmhId]),
      pool.query(`SELECT guncel_calisma_saati FROM araclar WHERE arac_id = $1`, [aracSmhId]),
      pool.query(`SELECT 1 FROM denetim_kayitlari WHERE org_id = $1 AND eylem = 'BAKIM_TOPLU_AKTARIM'`, [orgA.org_id]),
    ]);
    assert.equal(Number(smhBakimQ.rows[0].km), 6425.4);
    assert.equal(Number(smhBakimQ.rows[0].maliyet), 18450.5);
    assert.match(smhBakimQ.rows[0].notlar, /Ankara CAT Servisi/);
    assert.equal(Number(smhAracQ.rows[0].guncel_calisma_saati), 6425.4);
    assert.ok(auditQ.rowCount >= 1);
  });
});
