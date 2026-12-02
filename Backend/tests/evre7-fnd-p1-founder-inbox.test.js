const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const { resetIdempotencyStore } = require('../middlewares/idempotencyGuard');
const { invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const { resetPasswordOtpStore } = require('../services/passwordResetOtpService');
const founderInboxService = require('../services/founderInboxService');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser, loginUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

function withTempEnv(overrides, fn) {
  const prev = {};
  for (const k of Object.keys(overrides)) { prev[k] = process.env[k]; process.env[k] = overrides[k]; }
  return Promise.resolve().then(fn).finally(() => {
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });
}

describe('EVRE 7 — PAKET 1 (FND-P1): İzole Geliştirici Gelen Kutusu, ops:inbox Loopback Konsolu, Kayıt Kilidi & OTP Parola Sıfırlama', () => {
  let srv, hookSrv, hookUrl, beforeSnap, opsInboxMod, goliveMod;
  const emailPayloads = [], webhookPayloads = [], vitrinIds = [];

  before(async () => {
    await runMigrations(pool); await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot(); srv = await startTestServer();
    [opsInboxMod, goliveMod] = await Promise.all([
      import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-founder-inbox.mjs')).href),
      import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-golive-verify.mjs')).href),
    ]);
    hookSrv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (req.url === '/email-hook') emailPayloads.push(parsed);
        else if (req.url === '/founder-hook') webhookPayloads.push(parsed);
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
      });
    });
    await new Promise((r) => hookSrv.listen(0, '127.0.0.1', r));
    hookUrl = `http://127.0.0.1:${hookSrv.address().port}`;
  });

  beforeEach(() => {
    resetAllRateLimiters(); resetIdempotencyStore(); resetPasswordOtpStore(); invalidateTenantReadOnlyCache();
    emailPayloads.length = 0; webhookPayloads.length = 0;
  });

  after(async () => {
    if (vitrinIds.length > 0) await pool.query('DELETE FROM geri_bildirimler WHERE id = ANY($1::int[])', [vitrinIds]);
    invalidateTenantReadOnlyCache(); resetPasswordOtpStore(); await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    if (hookSrv) await new Promise((r) => hookSrv.close(r));
    if (srv) await srv.close();
    stopAllRateLimiterCleanups(); await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Vitrin 5 kategori (DEMO/ILETISIM/DESTEK/HATA/ONERI) + Reply-To e-posta vs telefon ayrımı + DEVELOPER_WEBHOOK_URL', async () => {
    await withTempEnv({
      EMAIL_TEST_OVERRIDE: '1', EMAIL_PROVIDER: 'webhook', EMAIL_WEBHOOK_URL: `${hookUrl}/email-hook`,
      DEVELOPER_INBOX_EMAIL: 'kurucu@trussfleet.com', DEVELOPER_WEBHOOK_URL: `${hookUrl}/founder-hook`,
    }, async () => {
      const badCat = await requestJson(srv.baseUrl, '/api/geri-bildirim/vitrin', {
        method: 'POST', body: { kategori: 'GECERSIZ_KATEGORI', ziyaretci_ad: 'Test Kisi', ziyaretci_iletisim: 'a@b.com', mesaj: 'Gecersiz kategori denemesi.', website: '', elapsed_ms: 3100 },
      });
      assert.equal(badCat.status, 400);

      for (const [idx, kat] of ['DEMO', 'ILETISIM', 'DESTEK', 'HATA', 'ONERI'].entries()) {
        resetAllRateLimiters();
        const contact = idx === 1 ? '+90 532 888 77 66' : `vitrin.${kat.toLowerCase()}@anadolu-maden.com.tr`;
        const res = await requestJson(srv.baseUrl, '/api/geri-bildirim/vitrin', {
          method: 'POST', body: { kategori: kat, ziyaretci_ad: 'Selim Kaya', ziyaretci_firma: 'Kaya Filo A.Ş.', ziyaretci_iletisim: contact, mesaj: `${kat} kanali uzerinden detayli kurumsal basvuru mesajidir.`, website: '', elapsed_ms: 3200 },
        });
        assert.deepEqual([res.status, res.body.talep.kategori], [201, kat]);
        vitrinIds.push(res.body.talep.id);
      }

      await wait(120);
      assert.deepEqual([emailPayloads.length, webhookPayloads.length], [5, 5]);
      assert.equal(emailPayloads.find((m) => m.subject.includes('· DEMO —')).replyTo, 'vitrin.demo@anadolu-maden.com.tr');
      const phoneMail = emailPayloads.find((m) => m.subject.includes('· ILETISIM —'));
      assert.equal(phoneMail.replyTo, undefined);
      assert.match(phoneMail.html, /\+90 532 888 77 66/);
      assert.deepEqual([webhookPayloads[0].event, webhookPayloads[0].channel], ['TRUSS_FOUNDER_INBOX', 'VITRIN']);
    });
  });

  it('2) İzole [DEV_DIRECT] 3 noktalı sızıntı duvarı + askıdaki (aktif=false) kiracıda bildirim muafiyeti', async () => {
    const org = await createTestOrg('fndP1Iso');
    const [sys, mgr, drv] = await Promise.all([
      createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'fndSys' }),
      createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'fndMgr' }),
      createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'fndDrv' }),
    ]);
    const [tokSys, tokMgr, tokDrv] = await Promise.all([sys, mgr, drv].map(async (u) => (await loginUser(srv.baseUrl, u.email)).body.token));

    const drvDev = await requestJson(srv.baseUrl, '/api/geri-bildirim/gelistirici', { method: 'POST', token: tokDrv, body: { kategori: 'HATA', baslik: 'Harita katmani gecikmesi', mesaj: 'Saha haritasinda arac ikonu 5 saniye gecikmeli yenileniyor.', sayfa_yolu: '/app/harita' } });
    assert.deepEqual([drvDev.status, drvDev.body.bildirim.rol, drvDev.body.bildirim.baslik], [201, 'DEV_DIRECT', '[DEV_DIRECT] Harita katmani gecikmesi']);
    const devId = drvDev.body.bildirim.id;
    const mgrDev = await requestJson(srv.baseUrl, '/api/geri-bildirim/gelistirici', { method: 'POST', token: tokMgr, body: { kategori: 'ONERI', baslik: 'Toplu CSV disari aktarma', mesaj: 'Parca envanteri icin ek filtreli CSV cikti onerisi.', sayfa_yolu: '/app/parcalar' } });
    assert.equal(mgrDev.status, 201);

    const sysList = await requestJson(srv.baseUrl, '/api/geri-bildirim', { token: tokSys });
    assert.deepEqual([sysList.status, sysList.body.geri_bildirimler.length, sysList.body.acik_sayisi], [200, 0, 0]);
    assert.equal((await requestJson(srv.baseUrl, `/api/geri-bildirim/${devId}/mesaj`, { method: 'POST', token: tokSys, body: { metin: 'Sızma denemesi' } })).status, 404);
    assert.equal((await requestJson(srv.baseUrl, `/api/geri-bildirim/${devId}/durum`, { method: 'PATCH', token: tokSys, body: { durum: 'COZULDU' } })).status, 404);

    await pool.query('UPDATE organizations SET aktif = FALSE WHERE org_id = $1', [org.org_id]);
    invalidateTenantReadOnlyCache(org.org_id);
    const blockedNormal = await requestJson(srv.baseUrl, '/api/geri-bildirim', {
      method: 'POST', token: tokDrv, body: { kategori: 'DESTEK', baslik: 'Normal talep', mesaj: 'Askidaki kiracida normal talep engellenmelidir.' },
    });
    assert.deepEqual([blockedNormal.status, blockedNormal.body.code], [403, 'TENANT_READ_ONLY_SUSPENDED']);
    const allowedDev = await requestJson(srv.baseUrl, '/api/geri-bildirim/gelistirici', {
      method: 'POST', token: tokDrv, body: { kategori: 'DESTEK', baslik: 'Askida kiraci ulasimi', mesaj: 'Askidaki kiraci kullanicisi TRUSS ekibine ulasabilmelidir.' },
    });
    assert.equal(allowedDev.status, 201);
  });

  it('3) founderInboxService + ops:inbox CLI & 127.0.0.1 loopback API (şirket-içi 404 izolasyonu & X-Ops-Inbox-Token 403 kilidi)', async () => {
    const org = await createTestOrg('fndP1Ops');
    const drv = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'fndOpsDrv' });
    const tokDrv = (await loginUser(srv.baseUrl, drv.email)).body.token;

    const internalRes = await requestJson(srv.baseUrl, '/api/geri-bildirim', {
      method: 'POST', token: tokDrv, body: { kategori: 'DESTEK', baslik: 'Kurum ici ozel talep', mesaj: 'Bu kayit kurucu gelen kutusundan dahi okunamaz.' },
    });
    const internalId = internalRes.body.geri_bildirim.id;
    const devRes = await requestJson(srv.baseUrl, '/api/geri-bildirim/gelistirici', {
      method: 'POST', token: tokDrv, body: { kategori: 'HATA', baslik: 'Ops inbox kaydi', mesaj: 'Loopback konsol test kaydidir.' },
    });
    const devId = devRes.body.bildirim.id;

    await assert.rejects(() => founderInboxService.getFounderInboxItem(pool, internalId), (e) => e.statusCode === 404);
    await assert.rejects(() => founderInboxService.updateFounderInboxItem(pool, internalId, { durum: 'COZULDU' }), (e) => e.statusCode === 404);

    const cliList = await opsInboxMod.runFounderInboxCli({ command: 'list', limit: '50' }, { pool });
    assert.equal(cliList.items.some((x) => x.id === internalId), false);
    assert.equal(cliList.items.some((x) => x.id === devId && x.channel === 'DEV_DIRECT'), true);
    assert.equal(cliList.items.some((x) => x.id === vitrinIds[0] && x.channel === 'VITRIN'), true);

    assert.throws(() => opsInboxMod.parseFounderInboxArgs(['serve', '--host', '0.0.0.0']), (e) => e.code === 'NON_LOOPBACK_FORBIDDEN');
    const inboxSrv = await opsInboxMod.startFounderInboxServer({ port: 0, pool });
    try {
      assert.equal(inboxSrv.host, '127.0.0.1');
      const htmlRes = await fetch(`${inboxSrv.url}/`);
      assert.equal(htmlRes.status, 200);
      assert.match(htmlRes.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
      assert.equal((await fetch(`${inboxSrv.url}/api/items/${internalId}`)).status, 404);
      assert.equal((await fetch(`${inboxSrv.url}/api/items/${devId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"durum":"INCELENIYOR"}' })).status, 403);
      assert.equal((await fetch(`${inboxSrv.url}/api/items/${devId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Ops-Inbox-Token': 'yanlis' }, body: '{"durum":"INCELENIYOR"}' })).status, 403);

      const okPatch = await fetch(`${inboxSrv.url}/api/items/${devId}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Ops-Inbox-Token': inboxSrv.token },
        body: JSON.stringify({ durum: 'COZULDU', yonetici_notu: 'Gelistirici tarafindan incelendi ve kapatildi.' }),
      });
      assert.equal(okPatch.status, 200);
      const patched = await okPatch.json();
      assert.deepEqual([patched.item.durum, patched.item.yonetici_notu], ['COZULDU', 'Gelistirici tarafindan incelendi ve kapatildi.']);
    } finally {
      await inboxSrv.close();
    }
  });

  it('4) PUBLIC_SELF_REGISTER_MODE=disabled kilidi (K-1) & 5) HMAC-SHA256 /forgot-password anti-enumeration + token_version++ + tek kullanımlık OTP (K-2)', async () => {
    await withTempEnv({ PUBLIC_SELF_REGISTER_MODE: 'disabled' }, async () => {
      assert.deepEqual([(await requestJson(srv.baseUrl, '/api/users/register-status')).body.enabled], [false]);
      const blockedReg = await requestJson(srv.baseUrl, '/api/users/register', {
        method: 'POST', body: { unvan: 'Yetkisiz Kayıt A.Ş.', ad_soyad: 'Ali Veli', email: 'ali@yetkisiz.com', sifre: 'Sifre123!' },
      });
      assert.deepEqual([blockedReg.status, blockedReg.body.code], [403, 'SELF_REGISTRATION_DISABLED']);
      const glFail = await goliveMod.verifyGoLiveReadiness({ NODE_ENV: 'production', PUBLIC_SELF_REGISTER_MODE: 'enabled' });
      assert.equal(glFail.codes.includes('SELF_REGISTER_ENABLED_IN_PROD'), true);
    });

    const org = await createTestOrg('fndP1Otp');
    const usr = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'fndOtpUsr' });
    const oldToken = (await loginUser(srv.baseUrl, usr.email)).body.token;

    await withTempEnv({ EMAIL_TEST_OVERRIDE: '1', EMAIL_PROVIDER: 'webhook', EMAIL_WEBHOOK_URL: `${hookUrl}/email-hook`, EMAIL_ALLOW_TEST_DOMAINS: '1' }, async () => {
      const ghostReq = await requestJson(srv.baseUrl, '/api/users/forgot-password/request', { method: 'POST', body: { email: 'olmayan.hesap@yok-firma.com.tr' } });
      const realReq = await requestJson(srv.baseUrl, '/api/users/forgot-password/request', { method: 'POST', body: { email: usr.email } });
      assert.equal(ghostReq.status, 200);
      assert.deepEqual(ghostReq.body, realReq.body);
      assert.equal(emailPayloads.length, 1);

      const otpCode = /\b(\d{6})\b/.exec(emailPayloads[0].text || '')?.[1];
      assert.ok(otpCode);
      const confirmRes = await requestJson(srv.baseUrl, '/api/users/forgot-password/confirm', {
        method: 'POST', body: { email: usr.email, otp: otpCode, yeni_sifre: 'YeniKripto99!' },
      });
      assert.deepEqual([confirmRes.status, confirmRes.body.code], [200, 'PASSWORD_RESET_COMPLETED']);
      assert.equal((await pool.query("SELECT COUNT(*)::int AS c FROM denetim_kayitlari WHERE user_id = $1 AND eylem = 'PAROLA_SIFIRLAMA_OTP'", [usr.user_id])).rows[0].c, 1);
      assert.deepEqual([(await requestJson(srv.baseUrl, '/api/users/me', { token: oldToken })).status], [401]);
      assert.equal((await loginUser(srv.baseUrl, usr.email, 'YeniKripto99!')).status, 200);
      assert.equal((await requestJson(srv.baseUrl, '/api/users/forgot-password/confirm', { method: 'POST', body: { email: usr.email, otp: otpCode, yeni_sifre: 'BaskaSifre88!' } })).status, 400);
    });

    for (const [rel, maxL] of [
      ['Backend/services/founderInboxNotifyService.js', 165], ['Backend/services/founderInboxService.js', 195],
      ['Backend/utils/founderInboxHtml.js', 205], ['scripts/ops-founder-inbox.mjs', 210],
      ['Backend/services/passwordResetOtpService.js', 210], ['Backend/controllers/passwordResetController.js', 95],
      ['Frontend/src/dashboard/components/drawers/developerFeedbackClient.js', 60], ['Frontend/src/dashboard/components/drawers/DeveloperFeedbackDrawer.jsx', 175],
      ['Frontend/src/pages/ForgotPasswordPage.jsx', 195], ['Backend/tests/evre7-fnd-p1-founder-inbox.test.js', 220],
    ]) assert.ok(countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8')) <= maxL, `${rel} > ${maxL}`);
  });
});
