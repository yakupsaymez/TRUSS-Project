const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR } = require('../utils/dateUtils');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

describe('EVRE 2 — PAKET 3 (E2-P3): ADD-09 + ADD-10 [OPUS-04] + ADD-11 + ADD-12 PG16 Süiti', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let orgA, orgB, adminA, fmNoFinA, fmNoBakimA, drvAssignedA, adminB;
  let tokAdminA, tokFmNoFinA, tokFmNoBakimA, tokDrvAssignedA;
  let kmAracId, smhAracId, pKm1, pKm2, pSmh;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-e2p3-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    orgA = await createTestOrg('e2p3A');
    orgB = await createTestOrg('e2p3B');

    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'e2p3AdmA' });
    fmNoFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'e2p3FmNoFin', yetkiler: { envanter: true, yakit: true, bakim: true, finans: false } });
    fmNoBakimA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'e2p3FmNoBkm', yetkiler: { envanter: true, yakit: true, bakim: false, finans: true } });
    drvAssignedA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e2p3DrvAsg', yetkiler: { yakit: true, finans: false } });
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'e2p3AdmB' });
    void adminB;

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmNoFinA = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
    tokFmNoBakimA = (await loginUser(srv.baseUrl, fmNoBakimA.email)).body.token;
    tokDrvAssignedA = (await loginUser(srv.baseUrl, drvAssignedA.email)).body.token;

    const kmRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '34 E2P3 101', kategori: 'Çekici', marka: 'Mercedes-Benz', model: 'Actros 1851', yil: 2025, sayac_tipi: 'KM', guncel_km: 60000, muayene_tarihi: '2027-01-15' },
    });
    const smhRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '06 E2P3 601', kategori: 'İş Makinesi', marka: 'CAT', model: '336 Next Gen', yil: 2024, sayac_tipi: 'SMH', guncel_calisma_saati: 4200.0 },
    });
    kmAracId = kmRes.body.arac.arac_id;
    smhAracId = smhRes.body.arac.arac_id;

    await requestJson(srv.baseUrl, '/api/admin/assign', { method: 'POST', token: tokAdminA, body: { arac_id: kmAracId, sofor_user_id: drvAssignedA.user_id } });

    pKm1 = (await requestJson(srv.baseUrl, '/api/parcalar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: kmAracId, parca_adi: 'E2P3 Ön Aks Balatası', son_degisim_km: 45000, degisim_araligi_km: 20000, son_degisim_tarihi: '2026-01-10', maliyet: 8500 },
    })).body.parca.parca_id;
    pKm2 = (await requestJson(srv.baseUrl, '/api/parcalar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: kmAracId, parca_adi: 'E2P3 Şanzıman Filtresi', son_degisim_km: 46000, degisim_araligi_km: 30000, son_degisim_tarihi: '2026-01-10', maliyet: 4200 },
    })).body.parca.parca_id;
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

  it('1) ADD-09: POST/PUT/DELETE /api/bakimlar + sifirla_parcalar + 422 geri sarma + !hasFinanceAccess + 409 fatura kilidi', async () => {
    const today = bugunTR();
    assert.equal((await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokDrvAssignedA, body: { arac_id: kmAracId, bakim_turu: 'Genel', sayac: 60100, tutar: 1000 } })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokFmNoBakimA, body: { arac_id: kmAracId, bakim_turu: 'Genel', sayac: 60100, tutar: 1000 } })).status, 403);

    const rew = await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokAdminA, body: { arac_id: kmAracId, bakim_turu: 'Fren Revizyonu', tarih: today, sayac: 59800, tutar: 9000 } });
    assert.equal(rew.status, 422);
    assert.equal(rew.body.code, 'SAYAC_KRONOLOJI_IHLALI');

    const cr = await requestJson(srv.baseUrl, '/api/bakimlar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: kmAracId, bakim_turu: 'Ağır Şasi Bakımı', servis_adi: 'Gebze Yetkili Servis', tarih: today, sayac: 60500, tutar: 14200, fatura_no: 'BKM-E2P3-01', aciklama: 'Tam kontrol', sifirla_parcalar: [pKm2, pKm1] },
    });
    assert.equal(cr.status, 201);
    assert.equal(cr.body.id, cr.body.bakim.bakim_id);
    assert.equal(cr.body.sifirlanan_parca_sayisi, 2);
    const bakimId = cr.body.id;

    const partsAfter = (await pool.query('SELECT son_degisim_km, son_degisim_tarihi::text AS t FROM parca_takip WHERE parca_id = ANY($1::int[])', [[pKm1, pKm2]])).rows;
    assert.ok(partsAfter.every((r) => Number(r.son_degisim_km) === 60500 && r.t === today));
    assert.equal(Number((await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [kmAracId])).rows[0].guncel_km), 60500);

    const noFinPut = await requestJson(srv.baseUrl, `/api/bakimlar/${bakimId}`, {
      method: 'PUT', token: tokFmNoFinA,
      body: { arac_id: kmAracId, bakim_turu: 'Ağır Şasi Bakımı Güncel', servis_adi: 'Gebze Merkez', tarih: today, sayac: 60600, tutar: 0, fatura_no: 'SAHTE' },
    });
    assert.equal(noFinPut.status, 200);
    assert.equal(noFinPut.body.bakim.maliyet, null);
    const dbBakim = (await pool.query('SELECT maliyet, fatura_no, km, notlar FROM bakimlar WHERE bakim_id = $1', [bakimId])).rows[0];
    assert.equal(Number(dbBakim.maliyet), 14200);
    assert.equal(dbBakim.fatura_no, 'BKM-E2P3-01');
    assert.equal(Number(dbBakim.km), 60600);
    assert.match(dbBakim.notlar, /Servis: Gebze Merkez/);

    const pdfBytes = Buffer.from('%PDF-1.4\ne2p3-maint-invoice\n%%EOF\n');
    const pre = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: kmAracId, varlik_tipi: 'bakim', varlik_id: bakimId, orijinal_ad: 'bakim-fatura.pdf', mime_tipi: 'application/pdf', boyut_bayt: pdfBytes.byteLength },
    });
    assert.equal((await fetch(pre.body.yukleme.url, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: pdfBytes })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}/bagla`, { method: 'POST', token: tokAdminA, body: { varlik_tipi: 'bakim', varlik_id: bakimId } })).status, 200);

    const delBlocked = await requestJson(srv.baseUrl, `/api/bakimlar/${bakimId}`, { method: 'DELETE', token: tokAdminA });
    assert.equal(delBlocked.status, 409);
    assert.equal(delBlocked.body.code, 'MAINTENANCE_HAS_LINKED_RECORDS');

    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}`, { method: 'DELETE', token: tokAdminA })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, `/api/bakimlar/${bakimId}`, { method: 'DELETE', token: tokAdminA })).status, 200);
    assert.equal(Number((await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [kmAracId])).rows[0].guncel_km), 60500);
  });

  it('2) ADD-10 (OPUS-04): POST/PUT/DELETE /api/parcalar + SMH periyot 422 + YENİLE (sifirla=true) + 409 PART_HAS_WORK_ORDER_HISTORY', async () => {
    resetAllRateLimiters();
    const today = bugunTR();
    assert.equal((await requestJson(srv.baseUrl, '/api/parcalar', { method: 'POST', token: tokDrvAssignedA, body: { arac_id: kmAracId, parca_adi: 'Yetkisiz', degisim_araligi_km: 10000 } })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, '/api/parcalar', { method: 'POST', token: tokAdminA, body: { arac_id: smhAracId, parca_adi: 'Sıfır Periyot', degisim_araligi_km: 0 } })).status, 422);
    assert.equal((await requestJson(srv.baseUrl, '/api/parcalar', { method: 'POST', token: tokAdminA, body: { arac_id: smhAracId, parca_adi: 'Negatif Periyot', degisim_araligi_km: -50 } })).status, 422);

    const crSmh = await requestJson(srv.baseUrl, '/api/parcalar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: smhAracId, parca_adi: 'Hidrolik Pompa Keçesi', son_degisim_km: 3980.5, degisim_araligi_km: 250.5, son_degisim_tarihi: '2026-01-12', maliyet: 6400 },
    });
    assert.equal(crSmh.status, 201);
    pSmh = crSmh.body.parca.parca_id;

    assert.equal((await requestJson(srv.baseUrl, `/api/parcalar/${pSmh}`, { method: 'PUT', token: tokAdminA, body: { son_degisim_km: 4500.0 } })).status, 422);

    const rst = await requestJson(srv.baseUrl, `/api/parcalar/${pSmh}`, { method: 'PUT', token: tokAdminA, body: { sifirla: true } });
    assert.equal(rst.status, 200);
    assert.equal(Number(rst.body.parca.son_degisim_km), 4200.0);
    assert.equal(rst.body.parca.son_degisim_tarihi, today);

    const tempPart = (await requestJson(srv.baseUrl, '/api/parcalar', {
      method: 'POST', token: tokAdminA, body: { arac_id: smhAracId, parca_adi: 'Geçici Test Parçası', degisim_araligi_km: 500 },
    })).body.parca.parca_id;
    assert.equal((await requestJson(srv.baseUrl, `/api/parcalar/${tempPart}`, { method: 'DELETE', token: tokAdminA })).status, 200);

    const woSmh = await requestJson(srv.baseUrl, '/api/is-emirleri', { method: 'POST', token: tokAdminA, body: { arac_id: smhAracId, parca_id: pSmh, baslik: 'Keçe kontrolü' } });
    assert.equal((await requestJson(srv.baseUrl, `/api/is-emirleri/${woSmh.body.is_emri.is_emri_id}/iptal`, {
      method: 'POST', token: tokAdminA, body: { red_iptal_nedeni: 'Geçmiş testi için iptal' },
    })).status, 200);

    const delHist = await requestJson(srv.baseUrl, `/api/parcalar/${pSmh}`, { method: 'DELETE', token: tokAdminA });
    assert.equal(delHist.status, 409);
    assert.equal(delHist.body.code, 'PART_HAS_WORK_ORDER_HISTORY');
  });

  it('3) ADD-11 & ADD-12: İş emri PATCH korunumu, zorunlu iptal (422 -> 200 + kilit açılması) ve atomik TAMAMLA + sifirla_parcalar + !hasFinanceAccess', async () => {
    resetAllRateLimiters();
    const today = bugunTR();

    const wo1 = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokAdminA,
      body: {
        arac_id: kmAracId, parca_id: pKm1, kaynak_belge_anahtari: `MUAYENE:${kmAracId}`,
        baslik: 'Ön Aks & Muayene Hazırlık', servis_adi: 'Mersin Merkez Atölye',
        kalemler: [{ kalem_id: 'E2P3-K1', ad: 'Komple Balata Takımı', tur: 'PARCA', miktar: 1, birim_fiyat: 19500 }],
      },
    });
    assert.equal(wo1.status, 201);
    const wo1Id = wo1.body.is_emri.is_emri_id;

    const patchNoFin = await requestJson(srv.baseUrl, `/api/is-emirleri/${wo1Id}`, {
      method: 'PATCH', token: tokFmNoFinA,
      body: { oncelik: 'kritik', kalemler: [{ kalem_id: 'E2P3-K1', ad: 'Komple Balata Takımı Revize', tur: 'PARCA', miktar: 2, birim_fiyat: 0 }] },
    });
    assert.equal(patchNoFin.status, 200);
    const dbWo1 = (await pool.query('SELECT servis_adi, tahmini_maliyet FROM is_emirleri WHERE is_emri_id = $1', [wo1Id])).rows[0];
    assert.equal(dbWo1.servis_adi, 'Mersin Merkez Atölye');
    assert.equal(Number(dbWo1.tahmini_maliyet), 39000);

    const badCancel = await requestJson(srv.baseUrl, `/api/is-emirleri/${wo1Id}/iptal`, { method: 'POST', token: tokAdminA, body: { red_iptal_nedeni: ' ' } });
    assert.equal(badCancel.status, 422);
    assert.equal(badCancel.body.code, 'IPTAL_NEDENI_ZORUNLU');

    const okCancel = await requestJson(srv.baseUrl, `/api/is-emirleri/${wo1Id}/iptal`, {
      method: 'POST', token: tokAdminA, body: { red_iptal_nedeni: 'Parça tedariki bir sonraki sefere ertelendi' },
    });
    assert.equal(okCancel.status, 200);
    assert.equal(okCancel.body.is_emri.durum, 'iptal');
    assert.equal(okCancel.body.is_emri.red_iptal_nedeni, 'Parça tedariki bir sonraki sefere ertelendi');

    const wo2 = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokAdminA,
      body: {
        arac_id: kmAracId, parca_id: pKm1, kaynak_belge_anahtari: `MUAYENE:${kmAracId}`,
        baslik: 'Yeni Ön Aks & Filtre Paketi', servis_adi: 'Gebze Ağır Vasıta',
        kalemler: [{ kalem_id: 'E2P3-K2', ad: 'Aks + Filtre Seti', tur: 'PARCA', miktar: 1, birim_fiyat: 24600 }],
      },
    });
    assert.equal(wo2.status, 201);
    const wo2Id = wo2.body.is_emri.is_emri_id;

    const comp = await requestJson(srv.baseUrl, `/api/is-emirleri/${wo2Id}/tamamla`, {
      method: 'POST', token: tokFmNoFinA,
      body: { tarih: today, sayac_degeri: 60850, tutar: 0, sifirla_parcalar: [pKm1, pKm2], notlar: 'Saha kabul testi geçti' },
    });
    assert.equal(comp.status, 200);
    assert.ok(comp.body.bakim_id > 0);
    assert.equal(Number((await pool.query('SELECT maliyet FROM bakimlar WHERE bakim_id = $1', [comp.body.bakim_id])).rows[0].maliyet), 24600);
    const resetRows = (await pool.query('SELECT son_degisim_km FROM parca_takip WHERE parca_id = ANY($1::int[])', [[pKm1, pKm2]])).rows;
    assert.ok(resetRows.every((r) => Number(r.son_degisim_km) === 60850));

    assert.equal((await requestJson(srv.baseUrl, `/api/is-emirleri/${wo2Id}/tamamla`, { method: 'POST', token: tokAdminA, body: { tarih: today, sayac_degeri: 60900, tutar: 1000 } })).status, 409);
    assert.equal((await requestJson(srv.baseUrl, `/api/bakimlar/${comp.body.bakim_id}`, { method: 'DELETE', token: tokAdminA })).status, 409);
  });
});
