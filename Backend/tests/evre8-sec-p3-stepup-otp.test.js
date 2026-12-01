const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR } = require('../utils/dateUtils');
const withTransaction = require('../utils/withTransaction');
const { createTenantWithAdminTx, setTenantReadOnlyStateTx, invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const stepUpService = require('../services/stepUpOtpService');
const { resetIdempotencyStore } = require('../middlewares/idempotencyGuard');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const { pool, startTestServer, takeExternalSnapshot, purgeOrgsByIds } = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);
const ADMIN_PASS = ['Truss', 'SecP3', '#2026', 'Admin!'].join('');
const SUB_PASS = ['Truss', 'SecP3', '#2026', 'Member!'].join('');

async function apiReq(baseUrl, reqPath, { method = 'GET', token = null, stepUpToken = null, idemKey = null, body = undefined } = {}) {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(stepUpToken ? { 'X-Step-Up-Token': stepUpToken } : {}), ...(idemKey !== null ? { 'Idempotency-Key': idemKey } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
  const res = await fetch(`${baseUrl}${reqPath}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe('EVRE 8 — PAKET 3 (SEC-P3): Sıfır-Şema SYSTEM_ADMIN Step-Up OTP 2FA Kalkanı ve Kurumsal InfoSec/KVKK Dosyası', () => {
  let srv, mailSrv, beforeSnap;
  const mailHits = [], trackedOrgIds = [], prevEnv = {};
  const ENV_KEYS = ['STEP_UP_OTP_MODE', 'STEP_UP_TTL_SECONDS', 'EMAIL_PROVIDER', 'EMAIL_WEBHOOK_URL'];

  before(async () => {
    await runMigrations(pool);
    beforeSnap = await takeExternalSnapshot();
    for (const k of ENV_KEYS) prevEnv[k] = process.env[k];
    mailSrv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => { mailHits.push(JSON.parse(Buffer.concat(chunks).toString('utf8'))); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); });
    });
    await new Promise((r) => mailSrv.listen(0, '127.0.0.1', r));
    process.env.EMAIL_PROVIDER = 'webhook';
    process.env.EMAIL_WEBHOOK_URL = `http://127.0.0.1:${mailSrv.address().port}/stepup`;
    srv = await startTestServer();
  });

  beforeEach(() => { mailHits.length = 0; stepUpService.resetStepUpStore(); resetIdempotencyStore(); resetAllRateLimiters(); invalidateTenantReadOnlyCache(); });

  after(async () => {
    for (const k of ENV_KEYS) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
    stepUpService.resetStepUpStore(); resetIdempotencyStore(); resetAllRateLimiters(); stopAllRateLimiterCleanups(); invalidateTenantReadOnlyCache();
    if (srv) await srv.close();
    if (mailSrv) await new Promise((r) => mailSrv.close(r));
    await purgeOrgsByIds(trackedOrgIds);
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  async function seedIsolatedTenant(tag) {
    const sfx = `${Date.now()}_${Math.floor(Math.random() * 9999)}`;
    const out = await withTransaction((c) => createTenantWithAdminTx(c, {
      orgName: `__forge_test_suite__secp3_${tag}_${sfx}`, slug: `secp3-${tag}-${sfx}`.replace(/_/g, '-'),
      adminName: `SecP3 ${tag}`, adminEmail: `secp3.${tag}.${sfx}@forge-test.local`, password: ADMIN_PASS, bcryptRounds: 4,
    }));
    await pool.query('UPDATE users SET email = $1 WHERE user_id = $2', [`secp3.${tag}.${sfx}@kurumsal-filo.com.tr`, out.adminUser.user_id]);
    out.adminUser.email = `secp3.${tag}.${sfx}@kurumsal-filo.com.tr`;
    trackedOrgIds.push(out.organization.org_id);
    const tok = (await apiReq(srv.baseUrl, '/api/auth/login', { method: 'POST', body: { email: out.adminUser.email, sifre: ADMIN_PASS } })).body.token;
    return { org: out.organization, admin: out.adminUser, token: tok, sfx };
  }

  async function elevateViaEmailOtp(token, scope = 'admin.organization.update') {
    const prevLen = mailHits.length;
    const ch = await apiReq(srv.baseUrl, '/api/auth/step-up/challenge', { method: 'POST', token, body: { scope } });
    assert.equal(ch.status, 200);
    assert.equal('code' in ch.body, false);
    const otp = String(mailHits[prevLen]?.text || '').match(/\b(\d{6})\b/)?.[1];
    assert.ok(otp, 'emailService uzerinden 6 haneli OTP yakalanmali');
    const ver = await apiReq(srv.baseUrl, '/api/auth/step-up/verify', { method: 'POST', token, body: { challengeId: ch.body.challengeId, code: otp } });
    assert.equal(ver.status, 200);
    return { challengeId: ch.body.challengeId, otp, stepUpToken: ver.body.stepUpToken };
  }

  it('1) disabled vs enforced kipleri, 6 korunan uç, saha/okuma muafiyeti ve auth->readOnly->stepUp->idempotency sırası', async () => {
    const tA = await seedIsolatedTenant('m1');
    const fmId = (await apiReq(srv.baseUrl, '/api/admin/users', { method: 'POST', token: tA.token, body: { ad_soyad: 'Filo Uzmanı', email: `fm.${tA.sfx}@kurumsal-filo.com.tr`, sifre: SUB_PASS, role: 'FLEET_MANAGER' } })).body.user.user_id;
    const aracId = (await apiReq(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tA.token, body: { plaka: '34 SECP 311', marka: 'Ford', model: 'F-Max', yil: 2025, sayac_tipi: 'KM', guncel_km: 5000 } })).body.arac.arac_id;

    process.env.STEP_UP_OTP_MODE = 'disabled';
    assert.equal((await apiReq(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: tA.token, body: { unvan: tA.org.unvan, fatura_eposta: 'muhasebe@kurumsal-filo.com.tr' } })).status, 200);
    assert.equal((await apiReq(srv.baseUrl, `/api/admin/users/${fmId}/permissions`, { method: 'PUT', token: tA.token, body: { yetkiler: { finans: true } } })).status, 200);

    process.env.STEP_UP_OTP_MODE = 'enforced';
    assert.equal((await apiReq(srv.baseUrl, '/api/araclar', { token: tA.token })).status, 200);
    assert.equal((await apiReq(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tA.token, body: { arac_id: aracId, tarih: bugunTR(), litre: 60, tutar: 2700, km: 5120 } })).status, 201);

    for (const [m, u, b, sc] of [
      ['PUT', `/api/admin/users/${fmId}/role`, { role: 'DRIVER' }, 'admin.user.role'],
      ['PATCH', `/api/admin/users/${fmId}/status`, { aktif_mi: false }, 'admin.user.status'],
      ['PUT', `/api/admin/users/${fmId}/password`, { yeni_sifre: 'YeniSifre2026!' }, 'admin.user.password'],
      ['PUT', `/api/admin/users/${fmId}/permissions`, { yetkiler: { finans: false } }, 'admin.user.permissions'],
      ['PUT', '/api/admin/organization', { unvan: tA.org.unvan }, 'admin.organization.update'],
      ['DELETE', '/api/users/settings/account', { mevcut_sifre: ADMIN_PASS, onay_metni: 'HESABIMI SIL' }, 'account.kvkk.delete'],
    ]) {
      const denied = await apiReq(srv.baseUrl, u, { method: m, token: tA.token, idemKey: 'bad', body: b });
      assert.deepEqual([denied.status, denied.body.code, denied.body.scope], [403, 'STEP_UP_REQUIRED', sc]);
    }

    const kvkkTok = (await apiReq(srv.baseUrl, '/api/auth/login', { method: 'POST', body: { email: `fm.${tA.sfx}@kurumsal-filo.com.tr`, sifre: SUB_PASS } })).body.token;
    await withTransaction((c) => setTenantReadOnlyStateTx(c, { orgId: tA.org.org_id, suspended: true, reason: 'SEC-P3 askı testi' }));
    assert.equal((await apiReq(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: tA.token, body: { unvan: tA.org.unvan } })).body.code, 'TENANT_READ_ONLY_SUSPENDED');
    const kvkkElev = await elevateViaEmailOtp(kvkkTok, 'account.kvkk.delete');
    assert.equal((await apiReq(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: kvkkTok, stepUpToken: kvkkElev.stepUpToken, body: { mevcut_sifre: SUB_PASS, onay_metni: 'HESABIMI SIL' } })).status, 200);
    await withTransaction((c) => setTenantReadOnlyStateTx(c, { orgId: tA.org.org_id, suspended: false }));
  });

  it('2) Tam challenge->email->verify->200 akışı, ayrık HMAC, tek-kullanım replay reddi, 5 deneme kilidi ve 429 hız sınırı', async () => {
    process.env.STEP_UP_OTP_MODE = 'enforced';
    const tA = await seedIsolatedTenant('m2');
    assert.equal((await apiReq(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: tA.token, stepUpToken: tA.token, body: { unvan: tA.org.unvan } })).body.code, 'STEP_UP_REQUIRED');

    const { challengeId, otp, stepUpToken } = await elevateViaEmailOtp(tA.token);
    assert.equal((await apiReq(srv.baseUrl, '/api/auth/step-up/status', { token: tA.token, stepUpToken })).body.verified, true);
    assert.equal((await apiReq(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: tA.token, stepUpToken, body: { unvan: tA.org.unvan, adres: 'Ankara Teknokent' } })).status, 200);
    assert.equal((await apiReq(srv.baseUrl, '/api/auth/step-up/verify', { method: 'POST', token: tA.token, body: { challengeId, code: otp } })).status, 401);

    const chLock = (await apiReq(srv.baseUrl, '/api/auth/step-up/challenge', { method: 'POST', token: tA.token })).body.challengeId;
    for (let i = 1; i <= 4; i += 1) assert.equal((await apiReq(srv.baseUrl, '/api/auth/step-up/verify', { method: 'POST', token: tA.token, body: { challengeId: chLock, code: '000000' } })).body.code, 'STEP_UP_INVALID_CODE');
    const fifth = await apiReq(srv.baseUrl, '/api/auth/step-up/verify', { method: 'POST', token: tA.token, body: { challengeId: chLock, code: '000000' } });
    assert.deepEqual([fifth.status, fifth.body.code], [403, 'STEP_UP_MAX_ATTEMPTS']);

    stepUpService.resetStepUpStore();
    for (let i = 1; i <= 5; i += 1) assert.equal((await apiReq(srv.baseUrl, '/api/auth/step-up/challenge', { method: 'POST', token: tA.token })).status, 200);
    const sixth = await apiReq(srv.baseUrl, '/api/auth/step-up/challenge', { method: 'POST', token: tA.token });
    assert.deepEqual([sixth.status, sixth.body.code], [429, 'STEP_UP_RATE_LIMITED']);
  });

  it('3) Çapraz kiracı reddi, parola/rol değişiminde (token_version++) anında iptal ve sıfır düz metin OTP log sızıntısı', async () => {
    process.env.STEP_UP_OTP_MODE = 'enforced';
    const [tA, tB] = [await seedIsolatedTenant('m3a'), await seedIsolatedTenant('m3b')];
    const logs = [], orig = [console.log, console.warn, console.error];
    console.log = (...a) => logs.push(a.join(' ')); console.warn = (...a) => logs.push(a.join(' ')); console.error = (...a) => logs.push(a.join(' '));
    let elevA;
    try { elevA = await elevateViaEmailOtp(tA.token); } finally { [console.log, console.warn, console.error] = orig; }
    assert.equal(logs.join('\n').includes(elevA.otp), false);
    assert.equal(JSON.stringify((await pool.query("SELECT ozet, detay_json FROM denetim_kayitlari WHERE org_id = $1 AND eylem = 'STEP_UP_2FA_DOGRULANDI'", [tA.org.org_id])).rows).includes(elevA.otp), false);

    assert.equal((await apiReq(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: tB.token, stepUpToken: elevA.stepUpToken, body: { unvan: tB.org.unvan } })).body.code, 'STEP_UP_REQUIRED');

    const pwChg = await apiReq(srv.baseUrl, '/api/users/settings/password', { method: 'PUT', token: tA.token, body: { mevcut_sifre: ADMIN_PASS, yeni_sifre: ['Truss', 'Rotated', '#2026', 'Key!'].join('') } });
    assert.equal(pwChg.status, 200);
    assert.equal((await apiReq(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: pwChg.body.token, stepUpToken: elevA.stepUpToken, body: { unvan: tA.org.unvan } })).body.code, 'STEP_UP_REQUIRED');

    const fm2 = (await apiReq(srv.baseUrl, '/api/admin/users', { method: 'POST', token: pwChg.body.token, body: { ad_soyad: 'Rol Yöneticisi', email: `fm2.${tA.sfx}@kurumsal-filo.com.tr`, sifre: SUB_PASS, role: 'FLEET_MANAGER', yetkiler: { ekip: true } } })).body.user;
    const fm2Jwt1 = (await apiReq(srv.baseUrl, '/api/auth/login', { method: 'POST', body: { email: fm2.email, sifre: SUB_PASS } })).body.token;
    const [fm2Elev, admElev2] = [await elevateViaEmailOtp(fm2Jwt1, 'admin.user.status'), await elevateViaEmailOtp(pwChg.body.token, 'admin.user.role')];
    assert.equal((await apiReq(srv.baseUrl, `/api/admin/users/${fm2.user_id}/role`, { method: 'PUT', token: pwChg.body.token, stepUpToken: admElev2.stepUpToken, body: { role: 'SYSTEM_ADMIN' } })).status, 200);
    const fm2Jwt2 = (await apiReq(srv.baseUrl, '/api/auth/login', { method: 'POST', body: { email: fm2.email, sifre: SUB_PASS } })).body.token;
    assert.equal((await apiReq(srv.baseUrl, '/api/admin/organization', { method: 'PUT', token: fm2Jwt2, stepUpToken: fm2Elev.stepUpToken, body: { unvan: tA.org.unvan } })).body.code, 'STEP_UP_REQUIRED');
  });

  it('4) Satır tavanları, req/res saflığı, op <= 188.5 KB paket bütçesi ve ENTERPRISE_SECURITY_KVKK_DOSSIER.md doğrulaması', async () => {
    for (const [rel, maxL] of [
      ['Backend/services/stepUpOtpService.js', 205], ['Backend/middlewares/stepUpAuthGuard.js', 125],
      ['Frontend/src/services/stepUpClient.js', 95], ['Frontend/src/dashboard/components/drawers/StepUpOtpDrawer.jsx', 185],
      ['Frontend/src/dashboard/Dashboard.jsx', 230], ['docs/ops/ENTERPRISE_SECURITY_KVKK_DOSSIER.md', 210],
      ['Backend/tests/evre8-sec-p3-stepup-otp.test.js', 225],
    ]) {
      const l = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(l > 0 && l <= maxL, `${rel}: ${l}L > ${maxL}L`);
    }
    assert.equal(/\b(?:req|res)\b/.test(fs.readFileSync(path.join(ROOT_DIR, 'Backend/services/stepUpOtpService.js'), 'utf8')), false);
    const dossier = fs.readFileSync(path.join(ROOT_DIR, 'docs/ops/ENTERPRISE_SECURITY_KVKK_DOSSIER.md'), 'utf8');
    for (const term of ['KVKK', 'WORM', 'MODEL 3', 'TENANT_READ_ONLY_SUSPENDED', 'token_version', 'X-Step-Up-Token', 'Idempotency-Key', 'IndexedDB', 'DMARC', 'GHCR']) {
      assert.ok(dossier.includes(term), `Dossier eksik terim: ${term}`);
    }
    for (const coreRel of ['Frontend/src/services/api.js', 'Frontend/src/dashboard/shell/Shell.jsx', 'Frontend/src/dashboard/shell/TopBar.jsx']) {
      const src = fs.readFileSync(path.join(ROOT_DIR, coreRel), 'utf8');
      assert.equal(src.includes('StepUpOtpDrawer') || src.includes('stepUpClient'), false);
    }
    const distDir = path.join(ROOT_DIR, 'Frontend/dist');
    if (!fs.existsSync(path.join(distDir, 'assets'))) execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'pipe' });
    const chunkRes = (await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href)).auditDistChunks(distDir);
    assert.ok(chunkRes.status === 'PASS' && chunkRes.maxOperationalChunkKb <= 188.5 && chunkRes.violations.length === 0);
  });
});
