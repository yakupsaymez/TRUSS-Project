const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { ALLOWED_WO_DURUM } = require('../services/raporQueryService');
const { getVehicleRecipients, getOrgFinanceRecipients, dispatchNotificationToUser } = require('../services/notificationService');
const { loadNotificationRecipientDirectory, resolveVehicleRecipientsFromDirectory } = require('../services/notificationBatchHelpers');
const { evalConsecutiveFillRule, computeOrg30DayMedian, evalUnitPriceRule } = require('../services/fuelAnomalyRules');
const { createTransporter } = require('../services/emailService');
const { resetAllRateLimiters } = require('../middlewares/rateLimiter');
const { verifyPureW3FrontendModules, verifyPgBug18ExplainPlans } = require('./helpers/evre1bW3Helpers');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const TEST_ORG_PREFIX = '__forge_test_suite__';
const TEST_EMAIL_SUFFIX = '@forge-test.local';

describe('EVRE 1B — PAKET 2 (Dalga W3: Alan Matematiği, 13 Denetim İzi, EXPLAIN, Advisory Lock & Vault/UI Zırhı)', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let orgA, orgB, adminA, admin2A, fmFinA, drvActiveA, drvPassiveA, adminB;
  let tokAdminA, tokFmFinA, tokAdminB;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-w3-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    orgA = await createTestOrg('w3OrgA');
    orgB = await createTestOrg('w3OrgB');
    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'w3Adm1' });
    admin2A = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'w3Adm2' });
    fmFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'w3FmFin', yetkiler: { yakit: true, bakim: true, finans: true, envanter: true, zimmet: true, ekip: true } });
    drvActiveA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'w3DrvOn', yetkiler: {} });
    drvPassiveA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'w3DrvOff', yetkiler: {} });
    await pool.query('UPDATE users SET aktif_mi = FALSE WHERE user_id = $1', [drvPassiveA.user_id]);
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'w3AdmB' });

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmFinA = (await loginUser(srv.baseUrl, fmFinA.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;
  });

  after(async () => {
    if (prevVaultDir === undefined) delete process.env.DOC_VAULT_LOCAL_DIR;
    else process.env.DOC_VAULT_LOCAL_DIR = prevVaultDir;
    if (tmpVaultDir && fs.existsSync(tmpVaultDir)) fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    resetAllRateLimiters();
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) BUG-18, BUG-23, BUG-11, BUG-19 & FE-BUG-16: KM/SMH ayrı havuz, arsiv_dahil eşitliği, saha/anomali dürüstlüğü ve 0.08° tampon', async () => {
    const today = bugunTR();
    const d1 = gunEkleTR(today, -10);
    const d2 = gunEkleTR(today, -3);

    const kmRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokFmFinA,
      body: { plaka: '34 W3 101', marka: 'Ford', model: 'F-Max', yil: 2024, guncel_km: 10000, sayac_tipi: 'KM', depo_kapasitesi_l: 400, hedef_tuketim: 30 },
    });
    const smhRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokFmFinA,
      body: { plaka: '06 W3 601', kategori: 'İş Makinesi', marka: 'CAT', model: '336', yil: 2024, guncel_calisma_saati: 500, sayac_tipi: 'SMH', depo_kapasitesi_l: 300, hedef_tuketim: 20 },
    });
    const archRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokFmFinA,
      body: { plaka: '34 W3 999', marka: 'MAN', model: 'TGX', yil: 2022, guncel_km: 50000, sayac_tipi: 'KM' },
    });
    const kmId = kmRes.body.arac.arac_id;
    const smhId = smhRes.body.arac.arac_id;
    const archId = archRes.body.arac.arac_id;

    await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokFmFinA, body: { arac_id: kmId, tarih: d1, litre: 100, tutar: 4000, km: 10200 } });
    await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokFmFinA, body: { arac_id: kmId, tarih: d2, litre: 200, tutar: 6000, km: 11200 } });
    await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokFmFinA, body: { arac_id: smhId, tarih: d1, litre: 80, tutar: 3200, km: 510 } });
    await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokFmFinA, body: { arac_id: smhId, tarih: d2, litre: 120, tutar: 4800, km: 530 } });
    await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokFmFinA, body: { arac_id: archId, bakim_tipi: 'Arşiv Öncesi', tarih: d1, km: 50100, maliyet: 15000 } });
    await requestJson(srv.baseUrl, `/api/araclar/${archId}/arsiv`, { method: 'PATCH', token: tokFmFinA, body: { arsiv_nedeni: 'Test arşivi' } });

    const [ozetDef, ozetInc, tcoDef, tcoInc, dagDef, dagInc] = await Promise.all([
      requestJson(srv.baseUrl, '/api/raporlar/genel-ozet', { token: tokFmFinA }),
      requestJson(srv.baseUrl, '/api/raporlar/genel-ozet?arsiv_dahil=true', { token: tokFmFinA }),
      requestJson(srv.baseUrl, '/api/raporlar/tco-analizi?donem_gun=90', { token: tokFmFinA }),
      requestJson(srv.baseUrl, '/api/raporlar/tco-analizi?donem_gun=90&arsiv_dahil=true', { token: tokFmFinA }),
      requestJson(srv.baseUrl, '/api/raporlar/arac-maliyet', { token: tokFmFinA }),
      requestJson(srv.baseUrl, '/api/raporlar/arac-maliyet?arsiv_dahil=true', { token: tokFmFinA }),
    ]);

    assert.equal(Number(ozetDef.body.km_havuzu.birim_maliyet), 10);
    assert.equal(Number(ozetDef.body.smh_havuzu.birim_maliyet), 400);
    assert.equal(Number(tcoDef.body.ozet.km_havuzu.birim_maliyet), 10);
    assert.equal(Number(tcoDef.body.ozet.smh_havuzu.birim_maliyet), 400);
    assert.equal(Number(ozetDef.body.toplam_gider), 18000);
    assert.equal(Number(ozetInc.body.toplam_gider), 33000);
    assert.equal(tcoDef.body.araclar.length, 2);
    assert.equal(tcoInc.body.araclar.length, 3);
    assert.equal(dagDef.body.length, 2);
    assert.equal(dagInc.body.length, 3);
    assert.deepEqual([...ALLOWED_WO_DURUM], ['TUMU', 'acik', 'serviste', 'tamamlandi', 'iptal']);

    await verifyPureW3FrontendModules(today);
  });

  it('2) BUG-22 & BUG-24: Pasif/anonim kullanıcı bildirim engeli + 30g medyan fiyat + gece yarısı ve sıfır-delta dolum', async () => {
    const vRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '34 W3 202', marka: 'Volvo', model: 'FH', yil: 2024, guncel_km: 20000, sayac_tipi: 'KM' },
    });
    const aracId = vRes.body.arac.arac_id;
    await pool.query(
      'INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, aktif) VALUES ($1, $2, TRUE), ($1, $3, FALSE)',
      [aracId, drvPassiveA.user_id, drvActiveA.user_id]
    );

    const [vehRecips, finRecips, dir] = await Promise.all([
      getVehicleRecipients({ arac_id: aracId, org_id: orgA.org_id, kullanici_id: adminA.user_id }),
      getOrgFinanceRecipients(orgA.org_id),
      loadNotificationRecipientDirectory(),
    ]);
    const dirRecips = resolveVehicleRecipientsFromDirectory(dir, { arac_id: aracId, org_id: orgA.org_id, kullanici_id: adminA.user_id });
    assert.equal(vehRecips.some((u) => u.user_id === drvPassiveA.user_id), false);
    assert.equal(finRecips.some((u) => u.user_id === drvPassiveA.user_id), false);
    assert.equal(dirRecips.some((u) => u.user_id === drvPassiveA.user_id), false);
    const skipRes = await dispatchNotificationToUser({ ...drvPassiveA, aktif_mi: false }, { kategori: 'belge', referans_anahtar: 'test:pasif:1', baslik: 'Test', mesaj: 'Test' }, { skipEmail: true });
    assert.equal(skipRes.skipped, true);

    const today = bugunTR();
    const prices = [
      { yakit_id: 1, tarih: gunEkleTR(today, -45), birimFiyat: 10 },
      { yakit_id: 2, tarih: gunEkleTR(today, -20), birimFiyat: 40 },
      { yakit_id: 3, tarih: gunEkleTR(today, -15), birimFiyat: 41 },
      { yakit_id: 4, tarih: gunEkleTR(today, -10), birimFiyat: 42 },
      { yakit_id: 5, tarih: gunEkleTR(today, -5), birimFiyat: 200 },
    ];
    const medStats = computeOrg30DayMedian(prices, 99, gunEkleTR(today, -30), today);
    assert.equal(medStats.cnt, 4);
    assert.equal(medStats.medyanBirimFiyat, 41.5);
    const priceAnom = evalUnitPriceRule({ plaka: '34 W3 202', litre: 100, tutar: 5500, ...medStats });
    assert.equal(priceAnom?.tip, 'birim_fiyat_sapma');
    assert.equal(priceAnom?.beklenen_esik, 49.8);

    const midnightAnom = evalConsecutiveFillRule({
      plaka: '34 W3 202', curTarih: '2026-03-11T00:15:00+03:00', curKm: 20015,
      prev: { tarih: '2026-03-10T23:50:00+03:00', km: 20000 }, sayacTipi: 'KM',
    });
    assert.equal(midnightAnom?.tip, 'ardisik_dolum');
    assert.equal(midnightAnom?.seviye, 'kritik');

    const zeroDeltaCrossDays = evalConsecutiveFillRule({
      plaka: '34 W3 202', curTarih: '2026-03-20', curKm: 20500,
      prev: { tarih: '2026-03-12', km: 20500 }, sayacTipi: 'KM',
    });
    assert.equal(zeroDeltaCrossDays?.tip, 'ardisik_dolum');
    assert.equal(zeroDeltaCrossDays?.seviye, 'kritik');
    assert.equal(zeroDeltaCrossDays?.olculen_deger, 0);

    await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokAdminA, body: { arac_id: aracId, tarih: gunEkleTR(today, -4), litre: 60, tutar: 2400, km: 20500 } });
    const zdLive = await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokAdminA, body: { arac_id: aracId, tarih: today, litre: 55, tutar: 2200, km: 20500 } });
    assert.equal(zdLive.status, 201);
    assert.equal(zdLive.body.anomaliler.some((a) => a.tip === 'ardisik_dolum' && a.seviye === 'kritik'), true);
  });

  it('3) PG-BUG-16 & FE-BUG-15 (/register): 13/13 mutasyonun tamamında ve YAKIT_TOPLU_AKTARIM ucunda org_id NOT NULL denetim izi', async () => {
    const today = bugunTR();
    const regEmail = `founder.w3.${Date.now()}${TEST_EMAIL_SUFFIX}`;
    const regRes = await requestJson(srv.baseUrl, '/api/users/register', {
      method: 'POST',
      body: { unvan: `${TEST_ORG_PREFIX}_w3_reg_${Date.now()}`, vergi_no: String(Math.floor(1000000000 + Math.random() * 8999999999)), ad_soyad: 'Kurucu Yönetici', email: regEmail, sifre: 'GucluParola123!' },
    });
    assert.equal(regRes.status, 201);
    assert.ok(regRes.body.token && regRes.body.user?.user_id && regRes.body.user?.role === 'SYSTEM_ADMIN' && regRes.body.user?.hasFinanceAccess === true);
    const regOrgId = regRes.body.organization.org_id;
    const regAudit = await pool.query(`SELECT org_id FROM denetim_kayitlari WHERE org_id = $1 AND eylem = 'ORGANIZASYON_KAYIT_OLUSTURULDU'`, [regOrgId]);
    assert.equal(regAudit.rowCount, 1);

    const drvRes = await requestJson(srv.baseUrl, '/api/admin/users', {
      method: 'POST', token: tokAdminA,
      body: { ad_soyad: 'Denetim Şoförü', email: `drv.audit.${Date.now()}${TEST_EMAIL_SUFFIX}`, sifre: 'IlkSifre123!' },
    });
    const createdDrvId = drvRes.body.user.user_id;
    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${createdDrvId}/password`, { method: 'PUT', token: tokAdminA, body: { yeni_sifre: 'Sifirlanan123!' } })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: tokAdminA, body: { unvan: `${TEST_ORG_PREFIX}_w3OrgA_Guncel_${Date.now()}`, vergi_no: orgA.vergi_no } })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/butce', { method: 'PUT', token: tokFmFinA, body: { aylik_yakit_butcesi: 75000, aylik_bakim_butcesi: 35000 } })).status, 200);

    const arCreate = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA, body: { plaka: '34 W3 777', marka: 'Scania', model: 'R500', yil: 2024, guncel_km: 30000, sayac_tipi: 'KM' },
    });
    const arac777 = arCreate.body.arac.arac_id;
    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${arac777}`, {
      method: 'PUT', token: tokAdminA, body: { plaka: '34 W3 777', marka: 'Scania', model: 'R500 Super', yil: 2024, guncel_km: 30100, sayac_tipi: 'KM' },
    })).status, 200);

    const ykCreate = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokAdminA, body: { arac_id: arac777, tarih: today, litre: 120, tutar: 5400, km: 30200 },
    });
    assert.equal((await requestJson(srv.baseUrl, `/api/yakitlar/${ykCreate.body.yakit.yakit_id}`, {
      method: 'PUT', token: tokAdminA, body: { arac_id: arac777, tarih: today, litre: 125, tutar: 5625, km: 30250 },
    })).status, 200);

    const bkCreate = await requestJson(srv.baseUrl, '/api/bakimlar', {
      method: 'POST', token: tokAdminA, body: { arac_id: arac777, bakim_tipi: 'Yağ & Filtre Bakımı', tarih: today, km: 30300, maliyet: 8200 },
    });
    assert.equal((await requestJson(srv.baseUrl, `/api/bakimlar/${bkCreate.body.bakim.bakim_id}`, {
      method: 'PUT', token: tokAdminA, body: { arac_id: arac777, bakim_tipi: 'Yağ & Filtre Bakımı', tarih: today, km: 30350, maliyet: 8900 },
    })).status, 200);

    const csvText = `PLAKA;TARİH;LİTRE;TUTAR;KM;İSTASYON;FİŞ NO\n34 W3 777;${today};60;2700;30450;Opet W3;FİŞ-W3-1`;
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdminA, body: { csv_text: csvText } })).status, 201);

    const freshUser = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'w3FreshDel' });
    const tokFresh = (await loginUser(srv.baseUrl, freshUser.email)).body.token;
    assert.equal((await requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokFresh })).status, 200);

    const tokAdm2 = (await loginUser(srv.baseUrl, admin2A.email)).body.token;
    const pwChg = await requestJson(srv.baseUrl, '/api/users/settings/password', {
      method: 'PUT', token: tokAdm2, body: { mevcut_sifre: admin2A.rawPassword, yeni_sifre: 'YeniGucluSifre99!' },
    });
    assert.equal(pwChg.status, 200);
    const delAnon = await requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: pwChg.body.token });
    assert.equal(delAnon.status, 200);
    assert.equal(delAnon.body.islem, 'anonimlestirildi');

    const expectedActions = [
      'KULLANICI_EKLENDI', 'KULLANICI_SIFRE_SIFIRLANDI', 'ORGANIZASYON_GUNCELLENDI', 'BUTCE_GUNCELLENDI',
      'ARAC_EKLENDI', 'ARAC_GUNCELLENDI', 'YAKIT_EKLENDI', 'YAKIT_GUNCELLENDI',
      'BAKIM_EKLENDI', 'BAKIM_GUNCELLENDI', 'YAKIT_TOPLU_AKTARIM', 'KULLANICI_SIFRE_DEGISTIRDI', 'HESAP_KAPATILDI',
    ];
    const auditRows = await pool.query(
      `SELECT eylem, org_id, detay_json::text AS detay_txt FROM denetim_kayitlari WHERE org_id = $1 AND eylem = ANY($2::text[])`,
      [orgA.org_id, expectedActions]
    );
    const foundSet = new Set(auditRows.rows.map((r) => r.eylem));
    for (const act of expectedActions) assert.equal(foundSet.has(act), true, `Eksik denetim izi: ${act}`);
    assert.equal(auditRows.rows.every((r) => r.org_id === orgA.org_id), true);
    assert.equal(auditRows.rows.some((r) => /YeniGucluSifre99!|Sifirlanan123!/.test(r.detay_txt || '')), false);
    assert.equal(auditRows.rows.filter((r) => r.eylem === 'HESAP_KAPATILDI').length, 2);

    const nullOrgCheck = await pool.query(`SELECT COUNT(*)::int AS c FROM denetim_kayitlari WHERE eylem = 'YAKIT_TOPLU_AKTARIM' AND org_id IS NULL`);
    assert.equal(nullOrgCheck.rows[0].c, 0);
  });

  it('4) PG-BUG-18 EXPLAIN ANALYZE + PG-BUG-20 Havuz/SMTP/Advisory Lock 409 + FE-BUG-15 Yetim yukleniyor Temizliği', async () => {
    resetAllRateLimiters();
    assert.ok(pool.options.connectionTimeoutMillis > 0 && pool.options.idleTimeoutMillis > 0);
    assert.ok(pool.options.query_timeout > 0 && pool.options.statement_timeout > 0);
    const trp = createTransporter();
    assert.ok(trp.options.connectionTimeout > 0 && trp.options.greetingTimeout > 0 && trp.options.socketTimeout > 0);

    const lockClient = await pool.connect();
    try {
      await lockClient.query('BEGIN');
      await lockClient.query(`SELECT pg_try_advisory_xact_lock(hashtext('truss_anomaly_scan'), $1::int)`, [orgA.org_id]);
      const [blockedA, allowedB] = await Promise.all([
        requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokAdminA }),
        requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokAdminB }),
      ]);
      assert.equal(blockedA.status, 409);
      assert.equal(blockedA.body.code, 'SCAN_ALREADY_RUNNING');
      assert.equal(allowedB.status, 200);
      await lockClient.query('ROLLBACK');
    } finally {
      lockClient.release();
    }

    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokAdminA })).status, 200);

    let rateLimited = false;
    for (let i = 0; i < 7; i += 1) {
      const r = await requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokAdminA });
      if (r.status === 429 && r.body.code === 'RATE_LIMITED') rateLimited = true;
    }
    assert.equal(rateLimited, true, 'anomaliler/tara hız sınırlayıcısı 429 döndürmeli');

    const aracRow = (await pool.query('SELECT arac_id FROM araclar WHERE org_id = $1 AND arsivlendi_mi = FALSE LIMIT 1', [orgA.org_id])).rows[0];
    const presign = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: aracRow.arac_id, varlik_tipi: 'yakit', orijinal_ad: 'yarim.pdf', mime_tipi: 'application/pdf', boyut_bayt: 12 },
    });
    assert.equal(presign.status, 201);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${presign.body.belge_id}`, { method: 'DELETE', token: tokAdminA })).status, 200);
    const orphanCnt = await pool.query(`SELECT COUNT(*)::int AS c FROM belge_kasasi WHERE org_id = $1 AND durum = 'yukleniyor'`, [orgA.org_id]);
    assert.equal(orphanCnt.rows[0].c, 0);

    const explainSummary = await verifyPgBug18ExplainPlans(pool, orgA.org_id);
    assert.equal(explainSummary.bakimLateralScans, 1);
  });
});
