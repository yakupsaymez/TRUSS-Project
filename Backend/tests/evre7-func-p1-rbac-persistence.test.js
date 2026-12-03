const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR } = require('../utils/dateUtils');
const withTransaction = require('../utils/withTransaction');
const { isStepUpProtectedRequest } = require('../middlewares/stepUpAuthGuard');
const { issueStepUpChallenge, resetStepUpStore } = require('../services/stepUpOtpService');
const { sendSMS } = require('../services/smsService');
const { createTenantWithAdminTx, setTenantReadOnlyStateTx, invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const { stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite, purgeOrgsByIds, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

const PROV_PASS = ['Truss', 'FuncP1', '#2026', 'Safe!'].join('');

describe('EVRE 7 — PAKET 2 (FUNC-P1): RBAC/KVKK Zırhı, Step-Up & Askı Kalkanı, Sıfır-Şema F5 Kalıcılığı ve SMH Eşiği', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let orgA, adminA, fmNoEkip, fmNoFin, anonUser, roleTarget;
  let tokAdminA, tokFmNoEkip, tokFmNoFin;
  const trackedOrgIds = [], extraUserIds = [];

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-funcp1-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    orgA = await createTestOrg('funcP1A');
    trackedOrgIds.push(orgA.org_id);
    const full = { yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true };
    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'fp1Adm', yetkiler: full });
    fmNoEkip = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'fp1NoEkip', yetkiler: { ...full, ekip: false } });
    fmNoFin = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'fp1NoFin', yetkiler: { ...full, finans: false } });
    anonUser = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'fp1Anon' });
    roleTarget = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'fp1Target', yetkiler: { ...full, finans: false } });
    await pool.query(
      "UPDATE users SET email = $1, ad_soyad = 'KVKK Anonim', aktif_mi = FALSE WHERE user_id = $2",
      [`deleted.${anonUser.user_id}@anon.truss.local`, anonUser.user_id]
    );
    extraUserIds.push(anonUser.user_id);

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmNoEkip = (await loginUser(srv.baseUrl, fmNoEkip.email)).body.token;
    tokFmNoFin = (await loginUser(srv.baseUrl, fmNoFin.email)).body.token;
  });

  after(async () => {
    resetStepUpStore(); resetAllRateLimiters(); stopAllRateLimiterCleanups(); invalidateTenantReadOnlyCache();
    if (prevVaultDir === undefined) delete process.env.DOC_VAULT_LOCAL_DIR;
    else process.env.DOC_VAULT_LOCAL_DIR = prevVaultDir;
    if (tmpVaultDir && fs.existsSync(tmpVaultDir)) fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    if (srv) await srv.close();
    if (extraUserIds.length) {
      await pool.query('DELETE FROM denetim_kayitlari WHERE user_id = ANY($1::int[]) OR varlik_id = ANY($1::int[])', [extraUserIds]);
      await pool.query('DELETE FROM users WHERE user_id = ANY($1::int[])', [extraUserIds]);
    }
    await purgeOrgsByIds(trackedOrgIds);
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) ekip:false 403 ve @anon.truss.local KVKK-anonim hesapta status/role/permissions/password 409 ACCOUNT_ANONYMIZED', async () => {
    const rRole = await requestJson(srv.baseUrl, `/api/admin/users/${roleTarget.user_id}/role`, { method: 'PUT', token: tokFmNoEkip, body: { role: 'DRIVER' } });
    const rStat = await requestJson(srv.baseUrl, `/api/admin/users/${roleTarget.user_id}/status`, { method: 'PATCH', token: tokFmNoEkip, body: { aktif_mi: false } });
    assert.deepEqual([rRole.status, rStat.status], [403, 403]);
    for (const [method, ep, body] of [
      ['PATCH', `/api/admin/users/${anonUser.user_id}/status`, { aktif_mi: true }],
      ['PUT', `/api/admin/users/${anonUser.user_id}/role`, { role: 'FLEET_MANAGER' }],
      ['PUT', `/api/admin/users/${anonUser.user_id}/permissions`, { yetkiler: { yakit: true } }],
      ['PUT', `/api/admin/users/${anonUser.user_id}/password`, { yeni_sifre: 'YeniGucluSifre99!' }],
    ]) {
      const res = await requestJson(srv.baseUrl, ep, { method, token: tokAdminA, body });
      assert.deepEqual([res.status, res.body.code], [409, 'ACCOUNT_ANONYMIZED']);
    }
  });

  it('2) FLEET_MANAGER -> DRIVER düşürmede yakıt girişi (201) ve DRIVER -> FLEET_MANAGER yükseltmede bakım yetkisi (201)', async () => {
    const today = bugunTR();
    const veh = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA, body: { plaka: '34 FP1 101', marka: 'Ford', model: 'F-Max', yil: 2025, sayac_tipi: 'KM', guncel_km: 10000 },
    })).body.arac;
    const demote = await requestJson(srv.baseUrl, `/api/admin/users/${roleTarget.user_id}/role`, { method: 'PUT', token: tokAdminA, body: { role: 'DRIVER' } });
    assert.deepEqual([demote.status, demote.body.user.yetkiler.yakit, demote.body.user.yetkiler.bakim], [200, true, false]);

    assert.equal((await requestJson(srv.baseUrl, '/api/admin/assign', { method: 'POST', token: tokAdminA, body: { arac_id: veh.arac_id, sofor_user_id: roleTarget.user_id } })).status, 201);
    resetAllRateLimiters();
    const tokDrv = (await loginUser(srv.baseUrl, roleTarget.email)).body.token;
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokDrv, body: { arac_id: veh.arac_id, tarih: today, litre: 50, tutar: 2250, km: 10150 } })).status, 201);

    const promote = await requestJson(srv.baseUrl, `/api/admin/users/${roleTarget.user_id}/role`, { method: 'PUT', token: tokAdminA, body: { role: 'FLEET_MANAGER' } });
    assert.deepEqual([promote.status, promote.body.user.yetkiler.bakim], [200, true]);
    resetAllRateLimiters();
    const tokPromotedFm = (await loginUser(srv.baseUrl, roleTarget.email)).body.token;
    assert.equal((await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokPromotedFm, body: { arac_id: veh.arac_id, bakim_tipi: 'Periyodik Servis', tarih: today, km: 10300, maliyet: 4500 } })).status, 201);
  });

  it('3) yakit:true, finans:false yöneticide bağlı kasa fişi temizleme (200) + silme (200) vs /erisim finans duvarı (403)', async () => {
    const today = bugunTR(), bytes = Buffer.from('%PDF-1.4\nfatura-gizli\n%%EOF\n');
    const veh = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA, body: { plaka: '34 FP1 202', marka: 'Volvo', model: 'FH500', yil: 2025, sayac_tipi: 'KM', guncel_km: 20000 },
    })).body.arac;
    const yk = (await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokAdminA, body: { arac_id: veh.arac_id, tarih: today, litre: 80, tutar: 3600, km: 20200 },
    })).body.yakit;
    const pre = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token: tokAdminA, body: { arac_id: veh.arac_id, varlik_tipi: 'yakit', varlik_id: yk.yakit_id, orijinal_ad: 'gizli-fatura.pdf', mime_tipi: 'application/pdf', boyut_bayt: bytes.byteLength },
    });
    assert.equal((await fetch(pre.body.yukleme.url, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: bytes })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}/bagla`, { method: 'POST', token: tokAdminA, body: { varlik_tipi: 'yakit', varlik_id: yk.yakit_id } })).status, 200);

    const erisimDenied = await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}/erisim`, { token: tokFmNoFin });
    const lockedDel = await requestJson(srv.baseUrl, `/api/yakitlar/${yk.yakit_id}`, { method: 'DELETE', token: tokFmNoFin });
    assert.deepEqual([erisimDenied.status, erisimDenied.body.code, lockedDel.status, lockedDel.body.code], [403, 'FORBIDDEN_FINANCE_ACCESS', 409, 'FUEL_HAS_LINKED_RECORDS']);

    const unlinkRes = await requestJson(srv.baseUrl, `/api/belgeler/bagli/yakit/${yk.yakit_id}`, { method: 'DELETE', token: tokFmNoFin });
    assert.deepEqual([unlinkRes.status, unlinkRes.body.silinen_sayi, 'erisim_url' in unlinkRes.body], [200, 1, false]);
    assert.equal((await pool.query(`SELECT COUNT(*)::int AS c FROM denetim_kayitlari WHERE org_id = $1 AND eylem = 'BAGLI_BELGELER_SILINDI'`, [orgA.org_id])).rows[0].c >= 1, true);
    assert.equal((await requestJson(srv.baseUrl, `/api/yakitlar/${yk.yakit_id}`, { method: 'DELETE', token: tokFmNoFin })).status, 200);
  });

  it('4) Step-Up GET /api/telematik/config, 422 STEP_UP_EMAIL_UNROUTABLE, tenantReadOnlyGuard message + zimmet-sorgu/onizleme 200', async () => {
    assert.equal(isStepUpProtectedRequest({ method: 'GET', originalUrl: '/api/telematik/config' }), true);
    await assert.rejects(
      () => issueStepUpChallenge({ user_id: adminA.user_id, org_id: orgA.org_id, role: 'SYSTEM_ADMIN', token_version: 0, email: 'aylin.demir@trussdemo.com.tr' }, { env: { STEP_UP_OTP_MODE: 'enforced', EMAIL_PROVIDER: 'smtp', JWT_SECRET: process.env.JWT_SECRET } }),
      (err) => err.statusCode === 422 && err.code === 'STEP_UP_EMAIL_UNROUTABLE'
    );

    await withTransaction((c) => setTenantReadOnlyStateTx(c, { orgId: orgA.org_id, suspended: true, reason: 'FUNC-P1 askı testi' }));
    try {
      const [meSusp, orgSusp] = await Promise.all([requestJson(srv.baseUrl, '/api/users/me', { token: tokAdminA }), requestJson(srv.baseUrl, '/api/admin/organization', { token: tokAdminA })]);
      assert.deepEqual([meSusp.body.user.org_aktif, orgSusp.body.org_aktif, orgSusp.body.organization.org_aktif], [false, false, false]);

      const blockedMut = await requestJson(srv.baseUrl, '/api/raporlar/butce', { method: 'PUT', token: tokAdminA, body: { aylik_yakit_butcesi: 10000, aylik_bakim_butcesi: 5000 } });
      assert.deepEqual([blockedMut.status, blockedMut.body.code, Boolean(blockedMut.body.message)], [403, 'TENANT_READ_ONLY_SUSPENDED', true]);

      const [custodyOk, prevFuelOk, prevMaintOk] = await Promise.all([
        requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokAdminA, body: { plaka: '34 FP1 101', ihlal_tarih_saat: `${bugunTR()} 12:00:00` } }),
        requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdminA, body: { csv_text: `PLAKA;TARİH;LİTRE;TUTAR;KM\n34 FP1 101;${bugunTR()};40;1800;10500` } }),
        requestJson(srv.baseUrl, '/api/bakimlar/toplu-onizleme', { method: 'POST', token: tokAdminA, body: { csv_text: `PLAKA;TARİH;BAKIM TİPİ;KM;MALİYET\n34 FP1 101;${bugunTR()};Filtre;10500;2000` } }),
      ]);
      assert.deepEqual([custodyOk.status, prevFuelOk.status, prevMaintOk.status], [200, 200, 200]);
    } finally {
      await withTransaction((c) => setTenantReadOnlyStateTx(c, { orgId: orgA.org_id, suspended: false, reason: 'FUNC-P1 devam' }));
    }
  });

  it('5) mulkiyet_tipi/notlar + TENANT_PROVISIONED hidrasyonu, SMS dürüstlüğü, arşiv temizliği, /toplu-aktar 200 ve SMH 25h parça eşiği', async () => {
    assert.deepEqual(await sendSMS('+905320000000', 'Test', { SMS_PROVIDER: '' }), { success: false, skipped: true, reason: 'SMS_PROVIDER_NOT_CONFIGURED' });
    const sfx = Date.now(), today = bugunTR();
    const prov = await withTransaction((c) => createTenantWithAdminTx(c, {
      orgName: `__forge_test_suite__fp1_prov_${sfx}`, slug: `fp1-prov-${sfx}`, adminName: 'Kurucu Yön',
      adminEmail: `fp1.prov.${sfx}@kurumsal-filo.com.tr`, password: PROV_PASS,
      faturaEposta: `muhasebe.${sfx}@kurumsal-filo.com.tr`, adres: 'OSTİM Teknopark, Ankara', bcryptRounds: 4,
    }));
    trackedOrgIds.push(prov.organization.org_id);
    resetAllRateLimiters();
    const provLogin = await requestJson(srv.baseUrl, '/api/users/login', { method: 'POST', body: { email: prov.adminUser.email, sifre: PROV_PASS } });
    const [provMe, provOrg] = await Promise.all([
      requestJson(srv.baseUrl, '/api/users/me', { token: provLogin.body.token }),
      requestJson(srv.baseUrl, '/api/admin/organization', { token: provLogin.body.token }),
    ]);
    assert.equal(provLogin.body.user.org_fatura_eposta, `muhasebe.${sfx}@kurumsal-filo.com.tr`);
    assert.equal(provMe.body.user.org_adres, 'OSTİM Teknopark, Ankara');
    assert.equal(provOrg.body.organization.fatura_eposta, `muhasebe.${sfx}@kurumsal-filo.com.tr`);
    assert.equal(provOrg.body.organization.adres, 'OSTİM Teknopark, Ankara');
    assert.equal(provMe.body.user.sms_gateway_ready, false);

    const smhId = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: provLogin.body.token,
      body: { plaka: '06 FP1 601', kategori: 'İş Makinesi', marka: 'CAT', model: '320', yil: 2025, sayac_tipi: 'SMH', guncel_calisma_saati: 500, depo_kapasitesi_l: 200, mulkiyet_tipi: 'KIRALIK', notlar: 'Kiralık saha ekskavatörü #1' },
    })).body.arac.arac_id;
    const ek1 = await requestJson(srv.baseUrl, `/api/araclar/${smhId}/ek-bilgi`, { token: provLogin.body.token });
    assert.deepEqual([ek1.status, ek1.body.mulkiyet_tipi, ek1.body.notlar], [200, 'KIRALIK', 'Kiralık saha ekskavatörü #1']);

    await requestJson(srv.baseUrl, '/api/parcalar', {
      method: 'POST', token: provLogin.body.token,
      body: { arac_id: smhId, parca_adi: 'FP1 Hidrolik Dönüş Filtresi', son_degisim_km: 420, degisim_araligi_km: 100, son_degisim_tarihi: today, maliyet: 0 },
    });
    const ozet = await requestJson(srv.baseUrl, '/api/raporlar/genel-ozet', { token: provLogin.body.token });
    assert.ok(ozet.status === 200 && Number(ozet.body.yaklasan_parca_sayisi) >= 1);

    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: provLogin.body.token, body: { arac_id: smhId, tarih: today, litre: 260, tutar: 11700, km: 505 } })).status, 201);
    await pool.query(
      `INSERT INTO bildirim_olaylari (org_id, user_id, arac_id, kategori, seviye, referans_anahtar, baslik, mesaj, okundu_mu)
       VALUES ($1, $2, $3, 'bakim', 'uyari', 'fp1:arch:1', 'Arşiv Test Bildirimi', 'Test mesajı', FALSE)`,
      [prov.organization.org_id, prov.adminUser.user_id, smhId]
    );
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/toplu-aktar', { method: 'POST', token: provLogin.body.token, body: { csv_text: `PLAKA;TARİH;LİTRE;TUTAR;KM\n06 FP1 601;${today};260;11700;505` } })).status, 200);

    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${smhId}/arsiv`, { method: 'PATCH', token: provLogin.body.token, body: { arsiv_nedeni: 'Proje bitti' } })).status, 200);
    const openAnomCnt = (await pool.query("SELECT COUNT(*)::int AS c FROM yakit_anomalileri WHERE arac_id = $1 AND durum = 'acik'", [smhId])).rows[0].c;
    const unreadCnt = (await pool.query('SELECT COUNT(*)::int AS c FROM bildirim_olaylari WHERE arac_id = $1 AND okundu_mu = FALSE', [smhId])).rows[0].c;
    assert.deepEqual([openAnomCnt, unreadCnt], [0, 0]);
  });
});
