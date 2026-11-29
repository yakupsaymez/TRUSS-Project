const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { CANONICAL_NOTIFICATION_KEYS } = require('../services/notificationService');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

describe('EVRE 2 — PAKET 8 (E2-P8): Aksiyon Merkezi, 7-Kategori Bildirim, Denetim İzi, OPUS-13/14 ve KVKK Hesap Kapatma', () => {
  let srv, beforeSnap;
  let orgA, orgB, adminA, fmFullA, fmNoFinA, drvA, drvOtherA, kvkkDrvA, adminB;
  let tokAdminA, tokFmFullA, tokFmNoFinA, tokDrvA, tokKvkkDrvA, tokAdminB;
  let aracDrvA, aracOtherA, aracOrgB;
  const createdVitrinIds = [];

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    const fullPerms = { yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true };
    const noFinPerms = { yakit: true, bakim: true, finans: false, zimmet: true, envanter: true, ekip: true };
    orgA = await createTestOrg('e2p8_A');
    orgB = await createTestOrg('e2p8_B');
    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'p8AdmA', yetkiler: fullPerms });
    fmFullA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p8FmFullA', yetkiler: fullPerms });
    fmNoFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p8FmNoFinA', yetkiler: noFinPerms });
    drvA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p8DrvA', yetkiler: { yakit: true } });
    drvOtherA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p8DrvOthA', yetkiler: { yakit: true } });
    kvkkDrvA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p8KvkkDrv', yetkiler: { yakit: true } });
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'p8AdmB', yetkiler: fullPerms });

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmFullA = (await loginUser(srv.baseUrl, fmFullA.email)).body.token;
    tokFmNoFinA = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
    tokDrvA = (await loginUser(srv.baseUrl, drvA.email)).body.token;
    tokKvkkDrvA = (await loginUser(srv.baseUrl, kvkkDrvA.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;

    const today = bugunTR(), expDate = gunEkleTR(today, -3);
    const insA = await pool.query(
      `INSERT INTO araclar (plaka, marka, model, yil, guncel_km, sayac_tipi, org_id, kullanici_id, muayene_tarihi, depo_kapasitesi_l, hedef_tuketim)
       VALUES ('34 P8 101', 'Mercedes-Benz', 'Actros', 2024, 150000, 'KM', $1, $2, $3::date, 600, 30),
              ('34 P8 102', 'Volvo', 'FH500', 2024, 90000, 'KM', $1, $2, $3::date, 600, 30) RETURNING arac_id`,
      [orgA.org_id, adminA.user_id, expDate]
    );
    aracDrvA = insA.rows[0].arac_id;
    aracOtherA = insA.rows[1].arac_id;
    aracOrgB = (await pool.query(
      `INSERT INTO araclar (plaka, marka, model, yil, guncel_km, sayac_tipi, org_id, kullanici_id, muayene_tarihi)
       VALUES ('16 P8 801', 'Renault', 'T480', 2024, 80000, 'KM', $1, $2, $3::date) RETURNING arac_id`,
      [orgB.org_id, adminB.user_id, expDate]
    )).rows[0].arac_id;

    await requestJson(srv.baseUrl, '/api/admin/assign', { method: 'POST', token: tokAdminA, body: { arac_id: aracDrvA, sofor_user_id: drvA.user_id } });
    await requestJson(srv.baseUrl, '/api/admin/assign', { method: 'POST', token: tokAdminA, body: { arac_id: aracOtherA, sofor_user_id: drvOtherA.user_id } });
    await requestJson(srv.baseUrl, '/api/parcalar', { method: 'POST', token: tokAdminA, body: { arac_id: aracDrvA, parca_adi: 'Ön Fren Balatası P8', son_degisim_km: 89000, degisim_araligi_km: 60000, son_degisim_tarihi: '2026-01-10', maliyet: 14000 } });
    await requestJson(srv.baseUrl, '/api/is-emirleri', { method: 'POST', token: tokAdminA, body: { arac_id: aracDrvA, baslik: 'P8 Açık Arıza İş Emri', kategori: 'ariza', oncelik: 'kritik' } });
    const yRes = await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokAdminA, body: { arac_id: aracDrvA, tarih: today, litre: 750, tutar: 33750, km: 150200 } });
    await pool.query(
      `INSERT INTO yakit_anomalileri (org_id, arac_id, yakit_id, tip, seviye, olculen_deger, beklenen_esik, aciklama, durum)
       VALUES ($1, $2, $3, 'depo_asimi', 'kritik', 750, 600, 'P8 depo kapasitesi aşımı', 'acik') ON CONFLICT (yakit_id, tip) DO NOTHING`,
      [orgA.org_id, aracDrvA, yRes.body.yakit.yakit_id]
    );
    await pool.query(
      `INSERT INTO bildirim_olaylari (org_id, user_id, arac_id, kategori, seviye, referans_anahtar, baslik, mesaj, link_url)
       VALUES ($1, $2, $3, 'belge', 'kritik', 'p8:belge:101', '34 P8 101 muayene vadesi geçti', 'Muayene 3 gün gecikti', '/app/takvim')`,
      [orgA.org_id, adminA.user_id, aracDrvA]
    );
  });

  after(async () => {
    if (createdVitrinIds.length > 0) await pool.query('DELETE FROM geri_bildirimler WHERE id = ANY($1::int[])', [createdVitrinIds]);
    resetAllRateLimiters();
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) ADD-20 & ADD-21: Aksiyon merkezi kiracı/finans/DRIVER izolasyonu + okundu işaretleme + 7 kategorili bildirim matrisi', async () => {
    const [actAdmin, actNoFin, actDrv] = await Promise.all([
      requestJson(srv.baseUrl, '/api/bildirimler/aksiyon-merkezi', { token: tokAdminA }),
      requestJson(srv.baseUrl, '/api/bildirimler/aksiyon-merkezi', { token: tokFmNoFinA }),
      requestJson(srv.baseUrl, '/api/bildirimler/aksiyon-merkezi', { token: tokDrvA }),
    ]);
    assert.equal(actAdmin.status, 200);
    assert.ok(actAdmin.body.ozet.belge_sayisi >= 2 && actAdmin.body.ozet.parca_sayisi >= 1 && actAdmin.body.ozet.is_emri_sayisi >= 1 && actAdmin.body.ozet.anomali_sayisi >= 1 && actAdmin.body.okunmamis_bildirim_sayisi >= 1);
    assert.equal(actAdmin.body.ogeler.some((x) => x.arac_id === aracOrgB || String(x.plaka || '').includes('16 P8')), false);

    assert.equal(actNoFin.body.finans_yetkisi, false);
    assert.equal(actNoFin.body.ozet.anomali_sayisi + actNoFin.body.ozet.butce_sayisi + actNoFin.body.butce.length, 0);
    assert.equal(actNoFin.body.ogeler.some((x) => x.kategori === 'yakit_anomali' || x.kategori === 'maliyet_ozeti'), false);

    assert.ok(actDrv.body.ogeler.length >= 1);
    assert.equal(actDrv.body.ogeler.every((x) => x.arac_id === aracDrvA), true);
    assert.equal((await requestJson(srv.baseUrl, '/api/bildirimler/tumunu-oku', { method: 'PATCH', token: tokAdminA })).body.okunmamis_sayisi, 0);

    const getPrefs = await requestJson(srv.baseUrl, '/api/users/settings/notifications', { token: tokAdminA });
    assert.deepEqual(Object.keys(getPrefs.body.bildirim_tercihleri), [...CANONICAL_NOTIFICATION_KEYS]);
    assert.equal(CANONICAL_NOTIFICATION_KEYS.length, 7);

    const badKey = await requestJson(srv.baseUrl, '/api/users/settings/notifications', { method: 'PUT', token: tokAdminA, body: { bildirim_tercihleri: { haftalik_rapor: { email: true, sms: false } } } });
    assert.equal(badKey.status, 422);

    const updatedMatrix = Object.fromEntries(CANONICAL_NOTIFICATION_KEYS.map((k, idx) => [k, { email: idx % 2 === 0, sms: false, uygulama: idx % 2 === 0 }]));
    const putPrefs = await requestJson(srv.baseUrl, '/api/users/settings/notifications', { method: 'PUT', token: tokAdminA, body: { email_bildirim_aktif: true, sms_bildirim_aktif: false, bildirim_tercihleri: updatedMatrix } });
    assert.equal(putPrefs.status, 200);
    assert.equal(putPrefs.body.bildirim_tercihleri.sigorta_yaklasan.email, false);
    assert.deepEqual((await requestJson(srv.baseUrl, '/api/users/settings/notifications', { token: tokAdminA })).body.bildirim_tercihleri, putPrefs.body.bildirim_tercihleri);
    assert.equal((await pool.query(`SELECT org_id FROM denetim_kayitlari WHERE org_id = $1 AND eylem = 'BILDIRIM_TERCIHLERI_GUNCELLENDI'`, [orgA.org_id])).rowCount, 1);
  });

  it('2) ADD-22: GET /api/denetim-kayitlari yalnız SYSTEM_ADMIN (200, 0 ORG-B sızıntısı), tam yetkili FLEET_MANAGER ve DRIVER için 403', async () => {
    await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdminB, body: { plaka: '16 P8 899', marka: 'DAF', model: 'XF', yil: 2024, guncel_km: 5000, sayac_tipi: 'KM' } });
    const [fmDenied, drvDenied, sysList, allSysA] = await Promise.all([
      requestJson(srv.baseUrl, '/api/denetim-kayitlari', { token: tokFmFullA }),
      requestJson(srv.baseUrl, '/api/denetim-kayitlari', { token: tokDrvA }),
      requestJson(srv.baseUrl, `/api/denetim-kayitlari?eylem=BILDIRIM_TERCIHLERI_GUNCELLENDI&kullanici_id=${adminA.user_id}&q=7%20kategorili&limit=10&offset=0`, { token: tokAdminA }),
      requestJson(srv.baseUrl, '/api/denetim-kayitlari?limit=100', { token: tokAdminA }),
    ]);
    assert.equal(fmDenied.status, 403);
    assert.equal(drvDenied.status, 403);
    assert.equal(sysList.status, 200);
    assert.ok(sysList.body.kayitlar.length >= 1 && sysList.body.kayitlar.every((r) => r.org_id === orgA.org_id));
    assert.equal(allSysA.body.kayitlar.some((r) => r.org_id === orgB.org_id || String(r.ozet || '').includes('16 P8 899')), false);
  });

  it('3) OPUS-13 & OPUS-14: Kiracı içi talep yonetici_notu + vitrin izolasyonu ve kurumsal fatura_eposta/adres + 403 RBAC', async () => {
    resetAllRateLimiters();
    const vitrinRes = await requestJson(srv.baseUrl, '/api/geri-bildirim/vitrin', {
      method: 'POST', body: { kategori: 'DEMO', ziyaretci_ad: 'P8 Ziyaretçi', ziyaretci_firma: 'P8 A.Ş.', ziyaretci_iletisim: 'p8@demo.tr', mesaj: 'Vitrin demo kaydı kiracı ucundan güncellenemez.', website: '', elapsed_ms: 3100 },
    });
    createdVitrinIds.push(vitrinRes.body.talep.id);
    assert.equal((await requestJson(srv.baseUrl, `/api/geri-bildirim/${vitrinRes.body.talep.id}/durum`, { method: 'PATCH', token: tokAdminA, body: { durum: 'COZULDU', yonetici_notu: 'Sızma' } })).status, 404);

    const drvTicket = await requestJson(srv.baseUrl, '/api/geri-bildirim', { method: 'POST', token: tokDrvA, body: { kategori: 'HATA', baslik: 'P8 Takograf Uyarısı', mesaj: 'Saha takograf ekranında kalibrasyon uyarısı görünüyor.' } });
    const ticketId = drvTicket.body.geri_bildirim.id;
    assert.equal((await requestJson(srv.baseUrl, `/api/geri-bildirim/${ticketId}/durum`, { method: 'PATCH', token: tokFmFullA, body: { durum: 'INCELENIYOR', yonetici_notu: 'Yetkisiz' } })).status, 403);

    const admReview = await requestJson(srv.baseUrl, `/api/geri-bildirim/${ticketId}/durum`, { method: 'PATCH', token: tokAdminA, body: { durum: 'INCELENIYOR', yonetici_notu: 'Kalibrasyon randevusu Gebze servise atandı.' } });
    assert.equal(admReview.status, 200);
    const drvRead = await requestJson(srv.baseUrl, '/api/geri-bildirim', { token: tokDrvA });
    assert.equal(drvRead.body.geri_bildirimler.find((x) => x.id === ticketId)?.yonetici_notu, 'Kalibrasyon randevusu Gebze servise atandı.');

    assert.equal((await requestJson(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: tokFmFullA, body: { unvan: orgA.unvan, fatura_eposta: 'yetkisiz@truss.local' } })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: tokAdminA, body: { unvan: orgA.unvan, fatura_eposta: 'gecersiz-eposta' } })).status, 422);

    const orgUpd = await requestJson(srv.baseUrl, '/api/admin/organization', {
      method: 'PUT', token: tokAdminA, body: { unvan: orgA.unvan, vergi_no: '7840559991', fatura_eposta: '  EFATURA.P8@TRUSS.LOCAL  ', adres: '  Gebze OSB 12. Cad. No:4  ' },
    });
    assert.equal(orgUpd.status, 200);
    assert.equal(orgUpd.body.organization.fatura_eposta, 'efatura.p8@truss.local');
    assert.equal(orgUpd.body.organization.adres, 'Gebze OSB 12. Cad. No:4');
    assert.equal((await requestJson(srv.baseUrl, '/api/admin/organization', { token: tokFmFullA })).body.organization.fatura_eposta, 'efatura.p8@truss.local');
    assert.equal((await requestJson(srv.baseUrl, '/api/users/me', { token: tokDrvA })).body.user.org_fatura_eposta, 'efatura.p8@truss.local');
  });

  it('4) ADD-23: Yanlış onay metni (422), yanlış parola (401), son admin (409 LAST_SYSTEM_ADMIN) ve KVKK anonimleştirme + 401 TOKEN_REVOKED', async () => {
    assert.equal((await requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokKvkkDrvA, body: { mevcut_sifre: kvkkDrvA.rawPassword, onay_metni: 'HESABI SIL' } })).status, 422);
    assert.equal((await requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokKvkkDrvA, body: { mevcut_sifre: 'YanlisParola99!', onay_metni: 'HESABIMI SIL' } })).status, 401);

    const lastAdm = await requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokAdminB, body: { mevcut_sifre: adminB.rawPassword, onay_metni: 'HESABIMI SIL' } });
    assert.equal(lastAdm.status, 409);
    assert.equal(lastAdm.body.code, 'LAST_SYSTEM_ADMIN');

    await requestJson(srv.baseUrl, '/api/geri-bildirim', { method: 'POST', token: tokKvkkDrvA, body: { kategori: 'DESTEK', baslik: 'KVKK Sicil Kaydı', mesaj: 'Kullanıcı geçmişi oluşturan örnek destek kaydıdır.' } });
    const okKvkk = await requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokKvkkDrvA, body: { mevcut_sifre: kvkkDrvA.rawPassword, onay_metni: 'HESABIMI SIL' } });
    assert.equal(okKvkk.status, 200);
    assert.equal(okKvkk.body.islem, 'anonimlestirildi');

    const dbRow = (await pool.query('SELECT email, telefon, aktif_mi FROM users WHERE user_id = $1', [kvkkDrvA.user_id])).rows[0];
    assert.equal(dbRow.email, `deleted.${kvkkDrvA.user_id}@anon.truss.local`);
    assert.equal(dbRow.aktif_mi, false);
    assert.equal(dbRow.telefon, null);

    const revoked = await requestJson(srv.baseUrl, '/api/araclar', { token: tokKvkkDrvA });
    assert.equal(revoked.status, 401);
    assert.equal(revoked.body.code, 'TOKEN_REVOKED');

    await pool.query('DELETE FROM geri_bildirimler WHERE user_id = $1', [kvkkDrvA.user_id]);
    await pool.query('DELETE FROM denetim_kayitlari WHERE user_id = $1 OR varlik_id = $1', [kvkkDrvA.user_id]);
    await pool.query('DELETE FROM users WHERE user_id = $1', [kvkkDrvA.user_id]);
  });
});
