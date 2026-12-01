const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const bcrypt = require('bcrypt');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { sendTransactionalEmail, createTransporter } = require('../services/emailService');
const { dispatchScheduledNotificationEmails } = require('../services/notificationEmailDispatchService');
const { runNotificationChecks } = require('../services/notificationScheduler');
const { DEFAULT_NOTIFICATION_MATRIX } = require('../services/notificationService');
const { pool, createTestOrg, takeExternalSnapshot, cleanupTestSuite } = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

function startMailCollector() {
  return new Promise((resolve) => {
    const requests = [];
    let statusCode = 200;
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(body); } catch { json = null; }
        requests.push({ method: req.method, url: req.url, headers: req.headers, body, json });
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(statusCode >= 400 ? '{"error":"upstream_fail"}' : '{"id":"msg_truss_p4a_ok"}');
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve({
      requests, baseUrl: `http://127.0.0.1:${srv.address().port}`,
      setStatus: (code) => { statusCode = code; }, close: () => new Promise((r) => srv.close(r)),
    }));
  });
}

describe('EVRE 6 / FAZ 4 (OPS-P4A — DIŞ-KALKAN-5): Kurumsal SPF/DKIM/DMARC Doğrulayıcı & Sıfır-Şema 7-Kategori E-Posta Kalkanı', () => {
  let beforeSnap = null;
  let maxNotifIdBefore = 0;
  let pwHash = null;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    await runNotificationChecks({ skipEmail: true });
    maxNotifIdBefore = Number((await pool.query('SELECT COALESCE(MAX(bildirim_id), 0)::int AS m FROM bildirim_olaylari')).rows[0].m);
    beforeSnap = await takeExternalSnapshot();
    pwHash = await bcrypt.hash('ForgeP4aTest!99', 4);
  });

  after(async () => {
    await pool.query('DELETE FROM bildirim_olaylari WHERE bildirim_id > $1', [maxNotifIdBefore]);
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) validateEmailDnsRecords & ops:verify-email-dns (--offline & canlı çözümleyici): Kanonik şablon PASS; +all SPF, p=none DMARC ve eksik DKIM p= RED', async () => {
    const dnsMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-verify-email-dns.mjs')).href);
    const parsed = dnsMod.parseZoneEmailRecords(fs.readFileSync(path.join(ROOT_DIR, 'ops/dns/email-reputation-records.example.zone'), 'utf8'));
    const validRes = dnsMod.validateEmailDnsRecords(parsed);
    assert.deepEqual([validRes.ok, validRes.errors.length, validRes.checks.spf, validRes.checks.dkim, validRes.checks.dmarc], [true, 0, true, true, true]);

    const cliRun = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts/ops-verify-email-dns.mjs'), '--offline', '--json'], { cwd: ROOT_DIR, encoding: 'utf8' });
    assert.equal(cliRun.status, 0, cliRun.stderr || cliRun.stdout);
    assert.equal(JSON.parse(cliRun.stdout).ok, true);

    assert.equal(dnsMod.validateEmailDnsRecords({ ...parsed, spfTxt: 'v=spf1 include:spf.resend.com +all' }).checks.spf, false);
    assert.equal(dnsMod.validateEmailDnsRecords({ ...parsed, spfTxt: 'v=spf1 include:spf.resend.com ?all' }).checks.spf, false);
    assert.equal(dnsMod.validateEmailDnsRecords({ ...parsed, dmarcTxt: 'v=DMARC1; p=none; adkim=s; aspf=s; pct=100' }).checks.dmarc, false);
    assert.equal(dnsMod.validateEmailDnsRecords({ ...parsed, dmarcTxt: 'v=DMARC1; p=reject; adkim=r; aspf=s' }).checks.dmarc, false);
    assert.equal(dnsMod.validateEmailDnsRecords({ ...parsed, dkimTxt: 'v=DKIM1; k=rsa; p=' }).checks.dkim, false);

    const liveMock = await dnsMod.verifyLiveEmailDns({
      domain: 'bildirim.trussfleet.com', selector: 'truss2026',
      resolver: { resolveTxt: async (h) => (h.includes('._domainkey.') ? [[parsed.dkimTxt]] : h.startsWith('_dmarc.') ? [[parsed.dmarcTxt]] : [[parsed.spfTxt]]) },
    });
    assert.equal(liveMock.ok, true);
  });

  it('2) Uçtan Uca Teslimat, ON CONFLICT Tekillik, 7-Kategori Matrisi, ORG-A/ORG-B Kiracı Duvarı, KVKK Kalkanı ve 500 Çökmezlik', async () => {
    const col = await startMailCollector();
    try {
      const orgA = await createTestOrg('p4aOrgA');
      const orgB = await createTestOrg('p4aOrgB');
      const matrixAllOn = { ...DEFAULT_NOTIFICATION_MATRIX };
      const matrixOff = {
        ...DEFAULT_NOTIFICATION_MATRIX,
        muayene_yaklasan: { email: false, sms: false, uygulama: false },
        sigorta_yaklasan: { email: false, sms: false, uygulama: true },
      };

      const insertUser = async (orgId, ad, email, role, aktifMi, matrix) => (await pool.query(
        `INSERT INTO users (ad_soyad, email, sifre, org_id, role, aktif_mi, email_bildirim_aktif, bildirim_tercihleri)
         VALUES ($1, $2, $3, $4, $5::user_role_type, $6, TRUE, $7::jsonb) RETURNING *`,
        [ad, email, pwHash, orgId, role, aktifMi, JSON.stringify(matrix)]
      )).rows[0];

      const sfx = Date.now();
      const user1Open = await insertUser(orgA.org_id, 'OrgA Aktif Acik', `u1.acik.${sfx}@orga-kurumsal.com.tr`, 'FLEET_MANAGER', true, matrixAllOn);
      await insertUser(orgA.org_id, 'OrgA Kategori Kapali', `u2.kapali.${sfx}@orga-kurumsal.com.tr`, 'FLEET_MANAGER', true, matrixOff);
      await insertUser(orgA.org_id, 'OrgA Pasif', `u3.pasif.${sfx}@orga-kurumsal.com.tr`, 'FLEET_MANAGER', false, matrixAllOn);
      await insertUser(orgA.org_id, 'Anonim #99', 'deleted.99@anon.truss.local', 'FLEET_MANAGER', true, matrixAllOn);
      await insertUser(orgB.org_id, 'OrgB Yonetici', `u5.admin.${sfx}@orgb-kurumsal.com.tr`, 'SYSTEM_ADMIN', true, matrixAllOn);

      const aracAId = (await pool.query(
        `INSERT INTO araclar (org_id, plaka, marka, model, yil, guncel_km, sayac_tipi, muayene_tarihi)
         VALUES ($1, '34 P4A 101', 'Mercedes', 'Actros', 2024, 45000, 'KM', $2) RETURNING arac_id`,
        [orgA.org_id, gunEkleTR(bugunTR(), 5)]
      )).rows[0].arac_id;

      const noopEnv = { EMAIL_PROVIDER: 'noop', NODE_ENV: 'production' };
      assert.deepEqual(await sendTransactionalEmail({ to: user1Open.email, subject: 'Noop', html: '<p>x</p>' }, noopEnv), { sent: false, provider: 'noop' });
      assert.deepEqual(await dispatchScheduledNotificationEmails(pool, [{ org_id: orgA.org_id, kategori: 'belge', baslik: 'X', mesaj: 'Y' }], { env: noopEnv }), { attempted: 0, sent: 0, skipped: 0 });
      assert.equal(col.requests.length, 0);

      const webhookEnv = {
        NODE_ENV: 'production', EMAIL_PROVIDER: 'webhook', EMAIL_WEBHOOK_URL: `${col.baseUrl}/hooks/email`,
        EMAIL_FROM: 'TRUSS Bildirim <no-reply@bildirim.trussfleet.com>', EMAIL_REPLY_TO: 'destek@trussfleet.com',
        EMAIL_UNSUBSCRIBE_URL: 'https://app.trussfleet.com/app/ayarlar', EMAIL_ALLOW_TEST_DOMAINS: '0',
      };
      for (const blockedTo of ['deleted.99@anon.truss.local', 'any@anon.truss.local', 'broken@host.invalid', '', 'demo@truss.local', 'test@example.com']) {
        const bRes = await sendTransactionalEmail({ to: blockedTo, subject: 'Block', html: '<p>x</p>' }, webhookEnv);
        assert.deepEqual([bRes.sent, bRes.reason], [false, 'blocked_recipient']);
      }
      assert.equal(col.requests.length, 0);

      // 1. Zamanlayıcı Turu: YALNIZCA ORG-A Kullanıcı #1 için 1 e-posta (#2/#3/#4/#5 için 0!)
      const firstTick = await runNotificationChecks({ env: webhookEnv });
      assert.ok(firstTick.belge >= 1);
      assert.equal(col.requests.length, 1);
      assert.equal(col.requests[0].json.to, user1Open.email);
      assert.equal(col.requests[0].json.headers['Auto-Submitted'], 'auto-generated');
      assert.equal(col.requests[0].json.headers['X-Auto-Response-Suppress'], 'All');
      assert.equal(col.requests[0].json.headers['List-Unsubscribe'], '<https://app.trussfleet.com/app/ayarlar>');

      const dbSent = await pool.query('SELECT eposta_gonderildi FROM bildirim_olaylari WHERE arac_id = $1 AND user_id = $2', [aracAId, user1Open.user_id]);
      assert.deepEqual([dbSent.rowCount, dbSent.rows[0].eposta_gonderildi], [1, true]);

      // 2. Zamanlayıcı Turu (aynı veri): INSERT ... ON CONFLICT DO NOTHING RETURNING ile 0 mükerrer e-posta
      await runNotificationChecks({ env: webhookEnv });
      assert.equal(col.requests.length, 1);

      // Resend kipi + doğrudan org olayı: #2 (sigorta email=false) skipped, EMAIL_MAX_PER_RUN tavanı aktif
      const resendEnv = {
        NODE_ENV: 'production', EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_synthetic_token',
        RESEND_API_URL: `${col.baseUrl}/resend/emails`, EMAIL_ALLOW_TEST_DOMAINS: '0', EMAIL_MAX_PER_RUN: '1',
      };
      const directRes = await dispatchScheduledNotificationEmails(pool, [
        { org_id: orgA.org_id, arac_id: aracAId, kategori: 'belge', referans_anahtar: 'sigorta:1', baslik: 'Sigorta 1', mesaj: 'M1', meta_json: { tur: 'sigorta' } },
        { org_id: orgA.org_id, arac_id: aracAId, kategori: 'belge', referans_anahtar: 'sigorta:2', baslik: 'Sigorta 2', mesaj: 'M2', meta_json: { tur: 'sigorta' } },
      ], { env: resendEnv });
      assert.deepEqual([directRes.attempted, directRes.sent, directRes.skipped >= 2], [1, 1, true]);
      assert.equal(col.requests.length, 2);
      assert.deepEqual(col.requests[1].json.to, [user1Open.email]);
      assert.equal(col.requests[1].json.headers['Auto-Submitted'], 'auto-generated');

      // Sağlayıcı 500 döndüğünde zamanlayıcı çökmez ve PG16 kaydı korunur
      col.setStatus(500);
      await pool.query('UPDATE araclar SET kasko_tarihi = $1 WHERE arac_id = $2', [gunEkleTR(bugunTR(), 4), aracAId]);
      const thirdTick = await runNotificationChecks({ env: webhookEnv });
      assert.equal(thirdTick.error, undefined);
      const kaskoRow = await pool.query(
        `SELECT eposta_gonderildi FROM bildirim_olaylari WHERE arac_id = $1 AND user_id = $2 AND referans_anahtar LIKE 'belge:%:kasko:%'`,
        [aracAId, user1Open.user_id]
      );
      assert.deepEqual([kaskoRow.rowCount, kaskoRow.rows[0].eposta_gonderildi], [1, false]);
    } finally {
      await col.close();
    }
  });

  it('3) DKIM taşıyıcı uyumu, req/res yasağı ve OPS-P4A satır tavanları', () => {
    const trp = createTransporter({ SMTP_HOST: 'smtp.trussfleet.com', SMTP_USER: 'u', SMTP_PASS: 'p', DKIM_DOMAIN: 'bildirim.trussfleet.com', DKIM_KEY_SELECTOR: 'truss2026', DKIM_PRIVATE_KEY: 'SYNTHETIC_DKIM_VALUE' });
    assert.equal(trp.options.dkim.domainName, 'bildirim.trussfleet.com');

    for (const svc of ['Backend/services/emailService.js', 'Backend/services/notificationEmailDispatchService.js']) {
      assert.equal(/\b(?:req|res)\b/.test(fs.readFileSync(path.join(ROOT_DIR, svc), 'utf8')), false, `${svc} içinde req/res yasaktır`);
    }
    const ceilings = [
      ['Backend/services/emailService.js', 165], ['Backend/services/notificationEmailDispatchService.js', 215],
      ['Backend/services/notificationScheduler.js', 278], ['ops/dns/email-reputation-records.example.zone', 55],
      ['scripts/ops-verify-email-dns.mjs', 145], ['docs/ops/PRODUCTION_RUNBOOK.md', 175],
      ['Backend/tests/evre6-ops-p4a-email-shield.test.js', 225],
    ];
    for (const [rel, maxL] of ceilings) assert.ok(countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8')) <= maxL, `${rel} > ${maxL}`);
  });
});
