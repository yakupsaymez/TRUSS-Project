const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { runMigrations } = require('../scripts/migrate');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

describe("EVRE 2 — PAKET 6 (E2-P6): 07 EKİP Kullanıcı CRUD, Parola Sıfırlama (token_version++) ve 6'lı RBAC", () => {
  let srv, beforeSnap;
  let orgA, orgB, adminA, fmNoFinA, fmNoEkipA, anonUserA, adminB, drvB;
  let tokAdminA, tokFmNoFinA, tokFmNoEkipA, tokAdminB;
  const createdIds = [];

  async function cleanupP6UsersReverseFk() {
    if (!createdIds.length) return;
    await pool.query('DELETE FROM parca_takip WHERE arac_id IN (SELECT arac_id FROM araclar WHERE kullanici_id = ANY($1::int[]))', [createdIds]);
    await pool.query('DELETE FROM araclar WHERE kullanici_id = ANY($1::int[])', [createdIds]);
    await pool.query('DELETE FROM bildirim_olaylari WHERE user_id = ANY($1::int[])', [createdIds]);
    await pool.query('DELETE FROM denetim_kayitlari WHERE user_id = ANY($1::int[]) OR varlik_id = ANY($1::int[])', [createdIds]);
    await pool.query('DELETE FROM users WHERE user_id = ANY($1::int[])', [createdIds]);
    createdIds.length = 0;
  }

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    orgA = await createTestOrg('e2p6A');
    orgB = await createTestOrg('e2p6B');

    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'p6AdmA' });
    fmNoFinA = await createTestUser({
      orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p6FmNoFin',
      yetkiler: { yakit: true, bakim: true, finans: false, zimmet: true, envanter: true, ekip: true },
    });
    fmNoEkipA = await createTestUser({
      orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p6FmNoEkip',
      yetkiler: { yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: false },
    });
    anonUserA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p6Anon' });
    await pool.query(
      "UPDATE users SET email = $1, ad_soyad = 'Anonim Kullanıcı', aktif_mi = FALSE WHERE user_id = $2",
      [`deleted.${anonUserA.user_id}@anon.truss.local`, anonUserA.user_id]
    );
    createdIds.push(anonUserA.user_id);

    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'p6AdmB' });
    drvB = await createTestUser({ orgId: orgB.org_id, role: 'DRIVER', tag: 'p6DrvB' });

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmNoFinA = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
    tokFmNoEkipA = (await loginUser(srv.baseUrl, fmNoEkipA.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;
  });

  after(async () => {
    resetAllRateLimiters();
    stopAllRateLimiterCleanups();
    if (srv) await srv.close();
    await cleanupP6UsersReverseFk();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) ADD-14: POST /api/admin/users DRIVER & FLEET_MANAGER, BTRIM+LOWER, 422/409/403 zırhı, kiracı izolasyonu ve denetim izi', async () => {
    const ts = Date.now();
    const rawDrvEmail = `  P6.Sofor.${ts}@Forge-Test.Local  `;

    const weakPw = await requestJson(srv.baseUrl, '/api/admin/users', {
      method: 'POST', token: tokAdminA, body: { ad_soyad: 'Zayıf Parola', email: `weak.${ts}@forge-test.local`, sifre: '12345' },
    });
    assert.equal(weakPw.status, 422);
    assert.equal(weakPw.body.code, 'WEAK_PASSWORD');

    const badMail = await requestJson(srv.baseUrl, '/api/admin/users', {
      method: 'POST', token: tokAdminA, body: { ad_soyad: 'Bozuk Mail', email: 'gecersiz-eposta', sifre: 'GucluSifre2026!' },
    });
    assert.equal(badMail.status, 422);
    assert.equal(badMail.body.code, 'INVALID_EMAIL');

    assert.equal((await requestJson(srv.baseUrl, '/api/admin/users', {
      method: 'POST', token: tokFmNoEkipA, body: { ad_soyad: 'Yetkisiz Deneme', email: `noekip.${ts}@forge-test.local`, sifre: 'GucluSifre2026!' },
    })).status, 403);

    const escAdmin = await requestJson(srv.baseUrl, '/api/admin/users', {
      method: 'POST', token: tokFmNoFinA,
      body: { ad_soyad: 'Yetki Yükseltme', email: `esc.${ts}@forge-test.local`, sifre: 'GucluSifre2026!', role: 'SYSTEM_ADMIN' },
    });
    assert.equal(escAdmin.status, 403);
    assert.equal(escAdmin.body.code, 'FORBIDDEN_ROLE_ESCALATION');

    const escFin = await requestJson(srv.baseUrl, '/api/admin/users', {
      method: 'POST', token: tokFmNoFinA,
      body: { ad_soyad: 'Finans Escalation', email: `escf.${ts}@forge-test.local`, sifre: 'GucluSifre2026!', role: 'FLEET_MANAGER', yetkiler: { finans: true } },
    });
    assert.equal(escFin.status, 403);
    assert.equal(escFin.body.code, 'FORBIDDEN_PERMISSION_ESCALATION');

    const drvCreate = await requestJson(srv.baseUrl, '/api/admin/users', {
      method: 'POST', token: tokFmNoFinA,
      body: { ad_soyad: '  Ahmet Saha Sürücüsü  ', email: rawDrvEmail, sifre: 'SoforIlk2026!', telefon: '+90 532 111 22 33', role: 'DRIVER' },
    });
    assert.equal(drvCreate.status, 201);
    createdIds.push(drvCreate.body.user.user_id);
    assert.equal(drvCreate.body.user.email, `p6.sofor.${ts}@forge-test.local`);
    assert.equal(drvCreate.body.user.role, 'DRIVER');
    assert.equal(drvCreate.body.user.org_id, orgA.org_id);
    assert.equal('sifre' in drvCreate.body.user || 'password_hash' in drvCreate.body.user, false);

    const dupMail = await requestJson(srv.baseUrl, '/api/admin/users', {
      method: 'POST', token: tokAdminA, body: { ad_soyad: 'Mükerrer Kayıt', email: `P6.SOFOR.${ts}@FORGE-TEST.LOCAL`, sifre: 'SoforIlk2026!' },
    });
    assert.equal(dupMail.status, 409);
    assert.equal(dupMail.body.code, 'EMAIL_ALREADY_EXISTS');

    const fmCreate = await requestJson(srv.baseUrl, '/api/admin/users', {
      method: 'POST', token: tokAdminA,
      body: {
        ad_soyad: 'Elif Operasyon Yöneticisi', email: `p6.fm.${ts}@forge-test.local`, sifre: 'ElifIlk2026!',
        role: 'FLEET_MANAGER', yetkiler: { yakit: true, bakim: true, finans: false, zimmet: true, envanter: true, ekip: false },
      },
    });
    assert.equal(fmCreate.status, 201);
    createdIds.push(fmCreate.body.user.user_id);
    assert.deepEqual(fmCreate.body.user.yetkiler, { yakit: true, bakim: true, finans: false, zimmet: true, envanter: true, ekip: false });

    const orgBList = await requestJson(srv.baseUrl, '/api/admin/users', { token: tokAdminB });
    assert.equal(orgBList.body.users.some((u) => u.user_id === fmCreate.body.user.user_id), false);

    const aud = await pool.query(
      `SELECT org_id, detay_json::text AS txt FROM denetim_kayitlari WHERE org_id = $1 AND eylem = 'KULLANICI_EKLENDI' AND varlik_id = $2`,
      [orgA.org_id, fmCreate.body.user.user_id]
    );
    assert.equal(aud.rowCount, 1);
    assert.equal(aud.rows[0].org_id, orgA.org_id);
    assert.equal(aud.rows[0].txt.includes('ElifIlk2026!'), false);
  });

  it('2) ADD-15 (BUG-15): Yönetici parola sıfırlama -> token_version++ -> eski JWT 401 TOKEN_REVOKED, yeni giriş 200, KVKK 409 ve ORG-B 404', async () => {
    const targetDrvId = createdIds[1];
    const drvRow = (await pool.query('SELECT email FROM users WHERE user_id = $1', [targetDrvId])).rows[0];

    resetAllRateLimiters();
    const login1 = await loginUser(srv.baseUrl, drvRow.email, 'SoforIlk2026!');
    assert.equal(login1.status, 200);
    const oldJwt = login1.body.token;
    assert.equal((await requestJson(srv.baseUrl, '/api/araclar', { token: oldJwt })).status, 200);

    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${adminA.user_id}/password`, { method: 'PUT', token: tokFmNoFinA, body: { yeni_sifre: 'YeniGuclu2026!' } })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${anonUserA.user_id}/password`, { method: 'PUT', token: tokAdminA, body: { yeni_sifre: 'YeniGuclu2026!' } })).status, 409);
    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${drvB.user_id}/password`, { method: 'PUT', token: tokAdminA, body: { yeni_sifre: 'YeniGuclu2026!' } })).status, 404);
    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${targetDrvId}/password`, { method: 'PUT', token: tokAdminA, body: { yeni_sifre: 'zayif' } })).status, 422);

    const resetOk = await requestJson(srv.baseUrl, `/api/admin/users/${targetDrvId}/password`, {
      method: 'PUT', token: tokAdminA, body: { yeni_sifre: 'Sifirlanan99!Trs' },
    });
    assert.equal(resetOk.status, 200);
    assert.equal(resetOk.body.user.token_version, 1);

    const staleReq = await requestJson(srv.baseUrl, '/api/araclar', { token: oldJwt });
    assert.equal(staleReq.status, 401);
    assert.equal(staleReq.body.code, 'TOKEN_REVOKED');

    resetAllRateLimiters();
    assert.equal((await loginUser(srv.baseUrl, drvRow.email, 'SoforIlk2026!')).status, 401);
    const login2 = await loginUser(srv.baseUrl, drvRow.email, 'Sifirlanan99!Trs');
    assert.equal(login2.status, 200);
    assert.equal((await requestJson(srv.baseUrl, '/api/araclar', { token: login2.body.token })).status, 200);

    const aud = await pool.query(
      `SELECT org_id, detay_json::text AS txt FROM denetim_kayitlari WHERE org_id = $1 AND eylem = 'KULLANICI_SIFRE_SIFIRLANDI' AND varlik_id = $2`,
      [orgA.org_id, targetDrvId]
    );
    assert.equal(aud.rowCount, 1);
    assert.equal(aud.rows[0].txt.includes('Sifirlanan99!Trs'), false);
  });

  it("3) ADD-16: PUT /api/admin/users/:id/permissions 6'lı yetki geçişi, korumalı uçlarda anında 200/403 ve DRIVER/yabancı hedef reddi", async () => {
    const targetFmId = createdIds[2];
    const targetDrvId = createdIds[1];
    const fmRow = (await pool.query('SELECT email FROM users WHERE user_id = $1', [targetFmId])).rows[0];

    resetAllRateLimiters();
    const tokTargetFm = (await loginUser(srv.baseUrl, fmRow.email, 'ElifIlk2026!')).body.token;

    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/butce', { token: tokTargetFm })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokTargetFm,
      body: { plaka: '34 E2P6 101', marka: 'Ford', model: 'F-Max', yil: 2024, guncel_km: 10000, sayac_tipi: 'KM' },
    })).status, 201);

    const upd1 = await requestJson(srv.baseUrl, `/api/admin/users/${targetFmId}/permissions`, {
      method: 'PUT', token: tokAdminA,
      body: { yetkiler: { yakit: true, bakim: true, finans: true, zimmet: true, envanter: false, ekip: false } },
    });
    assert.equal(upd1.status, 200);
    assert.equal(upd1.body.user.yetkiler.finans, true);
    assert.equal(upd1.body.user.yetkiler.envanter, false);

    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/butce', { token: tokTargetFm })).status, 200);
    const vehDenied = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokTargetFm,
      body: { plaka: '34 E2P6 102', marka: 'Volvo', model: 'FH', yil: 2024, guncel_km: 5000, sayac_tipi: 'KM' },
    });
    assert.equal(vehDenied.status, 403);
    assert.equal(vehDenied.body.code, 'FORBIDDEN_PERMISSION');

    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${targetFmId}/permissions`, {
      method: 'PUT', token: tokAdminA, body: { yetkiler: { finans: false } },
    })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/butce', { token: tokTargetFm })).status, 403);

    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${targetDrvId}/permissions`, { method: 'PUT', token: tokAdminA, body: { yetkiler: { yakit: false } } })).status, 422);
    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${adminA.user_id}/permissions`, { method: 'PUT', token: tokFmNoFinA, body: { yetkiler: { yakit: true } } })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${targetFmId}/permissions`, { method: 'PUT', token: tokAdminA, body: { yetkiler: { root_hack: true } } })).status, 422);
    assert.equal((await requestJson(srv.baseUrl, `/api/admin/users/${drvB.user_id}/permissions`, { method: 'PUT', token: tokAdminA, body: { yetkiler: { yakit: true } } })).status, 404);
  });
});
