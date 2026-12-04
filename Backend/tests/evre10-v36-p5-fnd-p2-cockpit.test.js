const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const { resetIdempotencyStore } = require('../middlewares/idempotencyGuard');
const { invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const { resetPasswordOtpStore } = require('../services/passwordResetOtpService'), { renderFounderCockpitHtml } = require('../utils/founderCockpitHtml');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser, loginUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);
const TINY_JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

async function purgeProvisionedTenantStrict(orgId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const uIds = (await client.query('SELECT user_id FROM users WHERE org_id = $1', [orgId])).rows.map((r) => r.user_id);
    const aIds = (await client.query('SELECT arac_id FROM araclar WHERE org_id = $1', [orgId])).rows.map((r) => r.arac_id);
    for (const [sql, params] of [
      ['DELETE FROM bildirim_olaylari WHERE org_id = $1 OR user_id = ANY($2::int[]) OR arac_id = ANY($3::int[])', [orgId, uIds, aIds]],
      ['DELETE FROM sayac_okumalari WHERE org_id = $1 OR arac_id = ANY($2::int[]) OR okuyan_user_id = ANY($3::int[])', [orgId, aIds, uIds]],
      ['DELETE FROM yakitlar WHERE arac_id = ANY($1::int[])', [aIds]],
      ['DELETE FROM bakimlar WHERE arac_id = ANY($1::int[])', [aIds]],
      ['DELETE FROM parca_takip WHERE arac_id = ANY($1::int[])', [aIds]],
      ['DELETE FROM geri_bildirimler WHERE org_id = $1 OR user_id = ANY($2::int[])', [orgId, uIds]],
      ["DELETE FROM denetim_kayitlari WHERE org_id = $1 OR user_id = ANY($2::int[]) OR (varlik_tipi = 'organizations' AND varlik_id = $1)", [orgId, uIds]],
      ['DELETE FROM araclar WHERE org_id = $1', [orgId]],
      ['DELETE FROM users WHERE org_id = $1', [orgId]],
      ['DELETE FROM organizations WHERE org_id = $1', [orgId]],
    ]) await client.query(sql, params);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null);
    throw err;
  } finally {
    client.release();
  }
}

describe('EVRE 10 — V3.6-P5 (FND-P2): Çift Yönlü DEV_DIRECT V2, 127.0.0.1 Founder Cockpit, Pilot Kurulum & Saha Giriş Kartı', () => {
  let srv, inboxSrv, beforeSnap, opsInboxMod, goliveMod, orgWall, admWall, drvWall, tokAdm, tokDrv, devItemId;
  const vitrinIds = [], provisionedOrgIds = [];

  before(async () => {
    await runMigrations(pool); await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot(); srv = await startTestServer();
    [opsInboxMod, goliveMod] = await Promise.all([
      import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-founder-inbox.mjs')).href),
      import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ops-golive-verify.mjs')).href),
    ]);
    inboxSrv = await opsInboxMod.startFounderInboxServer({ port: 0, pool });
  });

  beforeEach(() => { resetAllRateLimiters(); resetIdempotencyStore(); resetPasswordOtpStore(); invalidateTenantReadOnlyCache(); });

  after(async () => {
    if (inboxSrv) await inboxSrv.close();
    for (const orgId of provisionedOrgIds) await purgeProvisionedTenantStrict(orgId);
    if (vitrinIds.length > 0) await pool.query('DELETE FROM geri_bildirimler WHERE id = ANY($1::int[])', [vitrinIds]);
    invalidateTenantReadOnlyCache(); resetPasswordOtpStore(); await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    if (srv) await srv.close();
    stopAllRateLimiterCleanups(); await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) [DEV_DIRECT] V2 Tanı Zarfı, Görsel Kanıt & DİKİŞ-11 Çift Yönlü Gizlilik Duvarı', async () => {
    orgWall = await createTestOrg('fndP2Wall');
    [admWall, drvWall] = await Promise.all([createTestUser({ orgId: orgWall.org_id, role: 'SYSTEM_ADMIN', tag: 'fnd2Adm' }), createTestUser({ orgId: orgWall.org_id, role: 'DRIVER', tag: 'fnd2Drv' })]);
    [tokAdm, tokDrv] = await Promise.all([admWall, drvWall].map(async (u) => (await loginUser(srv.baseUrl, u.email)).body.token));

    const badImg = await requestJson(srv.baseUrl, '/api/geri-bildirim/gelistirici', {
      method: 'POST', token: tokDrv, body: { kategori: 'HATA', aciliyet: 'SAHA_DURUSU', baslik: 'Gecersiz dosya testi', mesaj: 'HTML icerikli sahte ekran goruntusu reddedilmelidir.', ekran_goruntusu_data_url: 'data:text/html;base64,PGh0bWw+PC9odG1sPg==' },
    });
    assert.deepEqual([badImg.status, badImg.body.code], [422, 'INVALID_SCREENSHOT_PAYLOAD']);

    const okDev = await requestJson(srv.baseUrl, '/api/geri-bildirim/gelistirici', {
      method: 'POST', token: tokDrv,
      body: {
        kategori: 'HATA', aciliyet: 'SAHA_DURUSU', baslik: 'Saha kantar terminali senkron hatasi', mesaj: 'Liman sahasinda yakit ve sayac girisi sirasinda yanit gecikiyor.',
        sayfa_yolu: '/app/filo', son_istek_id: 'req-fnd2-77', ekran_goruntusu_data_url: TINY_JPEG_DATA_URL,
        tani_paketi: { sayfa_yolu: '/app/filo', son_istek_id: 'req-fnd2-77', uygulama_surumu: 'v3.6.0', kuyruk_adedi: 2, gorunum_boyutu: '390x844', cevrimici_mi: true },
      },
    });
    assert.deepEqual([okDev.status, okDev.body.bildirim.aciliyet, okDev.body.bildirim.ek_gorsel_var, okDev.body.bildirim.tani_paketi.son_istek_id], [201, 'SAHA_DURUSU', true, 'req-fnd2-77']);
    devItemId = okDev.body.bildirim.id;

    const [admCorpList, admMyDev, drvMyDev] = await Promise.all([
      requestJson(srv.baseUrl, '/api/geri-bildirim', { token: tokAdm }),
      requestJson(srv.baseUrl, '/api/geri-bildirim/gelistirici/benim', { token: tokAdm }),
      requestJson(srv.baseUrl, '/api/geri-bildirim/gelistirici/benim', { token: tokDrv }),
    ]);
    assert.deepEqual([admCorpList.status, admCorpList.body.geri_bildirimler.length, admMyDev.status, admMyDev.body.kayitlar.length], [200, 0, 200, 0]);
    assert.deepEqual([drvMyDev.status, drvMyDev.body.kayitlar.length, drvMyDev.body.kayitlar[0].id, drvMyDev.body.kayitlar[0].ek_gorsel_var], [200, 1, devItemId, true]);
    assert.equal(drvMyDev.body.kayitlar[0].mesajlar.some((m) => Boolean(m.ekran_goruntusu_data_url)), false);
  });

  it('2) 127.0.0.1 ops:inbox Çift-Yönlü Yanıt, ActionCenter Zili & CSRF / Sınır Kalkanı', async () => {
    const internalId = (await requestJson(srv.baseUrl, '/api/geri-bildirim', { method: 'POST', token: tokDrv, body: { kategori: 'DESTEK', baslik: 'Kurum ici vardiya talebi', mesaj: 'Bu kayit yalniz kurum yoneticisine aittir.' } })).body.geri_bildirim.id;
    const noCsrf = await fetch(`${inboxSrv.url}/api/items/${devItemId}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"metin":"Deneme yaniti"}' });
    assert.deepEqual([noCsrf.status, (await noCsrf.json()).code], [403, 'OPS_INBOX_CSRF_FORBIDDEN']);

    const leakTry = await fetch(`${inboxSrv.url}/api/items/${internalId}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ops-Inbox-Token': inboxSrv.token }, body: JSON.stringify({ metin: 'Kurum ici kayda yanit engellenmeli.' }) });
    assert.deepEqual([leakTry.status, (await leakTry.json()).code], [404, 'FOUNDER_ITEM_NOT_FOUND']);

    const okReply = await fetch(`${inboxSrv.url}/api/items/${devItemId}/reply`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ops-Inbox-Token': inboxSrv.token },
      body: JSON.stringify({ metin: 'Saha kantar zaman asimi giderildi; surum yayinlandi.', durum: 'COZULDU', yonetici_notu: 'v3.6.0 yama dogrulandi.' }),
    });
    const replyBody = await okReply.json();
    assert.deepEqual([okReply.status, replyBody.item.notified_user, replyBody.item.durum, replyBody.item.ekran_goruntusu_data_url], [200, true, 'COZULDU', TINY_JPEG_DATA_URL]);

    const bells = (await pool.query("SELECT user_id, kategori FROM bildirim_olaylari WHERE org_id = $1 AND kategori = 'sistem'", [orgWall.org_id])).rows;
    assert.deepEqual([bells.length, bells[0].user_id], [1, drvWall.user_id]);

    const drvAfter = await requestJson(srv.baseUrl, '/api/geri-bildirim/gelistirici/benim', { token: tokDrv });
    const founderMsgs = drvAfter.body.kayitlar[0].mesajlar.filter((m) => m.gonderen_tip === 'FOUNDER');
    assert.deepEqual([drvAfter.body.kayitlar[0].durum, founderMsgs.length, founderMsgs[0].gonderen_ad], ['COZULDU', 1, 'TRUSS Ürün ve Mühendislik Ekibi']);
    assert.match(founderMsgs[0].metin, /Saha kantar zaman asimi giderildi/);
  });

  it('3) Tek-Tık DEMO -> PILOT Kiracı Açılışı, 5 Örnek Varlık, verifyGoLiveReadiness Temizliği & ENTERPRISE Yükseltme', async () => {
    const leadRes = await requestJson(srv.baseUrl, '/api/geri-bildirim/vitrin', {
      method: 'POST', body: { kategori: 'DEMO', ziyaretci_ad: 'Kaan Yıldız', ziyaretci_firma: 'Toros Maden Lojistik A.Ş.', ziyaretci_iletisim: 'kaan.yildiz@torosmaden-lojistik.com.tr', mesaj: 'Saha filomuz icin 14 gunluk pilot kurulum talep ediyoruz.', website: '', elapsed_ms: 3300 },
    });
    assert.equal(leadRes.status, 201);
    const leadId = leadRes.body.talep.id;
    vitrinIds.push(leadId);

    const stamp = `${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;
    const provRes = await fetch(`${inboxSrv.url}/api/tenants/provision`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ops-Inbox-Token': inboxSrv.token },
      body: JSON.stringify({ unvan: `Toros Maden Lojistik ${stamp} A.Ş.`, vergi_no: stamp.slice(-10), plan_tipi: 'PILOT', admin_ad_soyad: 'Kaan Yıldız', admin_email: `kaan.${stamp}@torosmaden-lojistik.com.tr`, seed_pilot_sample: true, send_welcome_otp: false, source_lead_id: leadId }),
    });
    const provBody = await provRes.json();
    assert.equal(provRes.status, 201);
    const provOrgId = provBody.organization.org_id;
    provisionedOrgIds.push(provOrgId);
    assert.deepEqual([provBody.organization.plan_tipi, provBody.adminUser.role, provBody.seededVehicles], ['PILOT', 'SYSTEM_ADMIN', 5]);
    assert.deepEqual((await pool.query('SELECT sayac_tipi, COUNT(*)::int AS c FROM araclar WHERE org_id = $1 GROUP BY sayac_tipi ORDER BY sayac_tipi', [provOrgId])).rows, [{ sayac_tipi: 'KM', c: 3 }, { sayac_tipi: 'SMH', c: 2 }]);
    assert.equal((await pool.query('SELECT durum FROM geri_bildirimler WHERE id = $1', [leadId])).rows[0].durum, 'COZULDU');

    const [tenantsOut, pulseOut] = await Promise.all([fetch(`${inboxSrv.url}/api/tenants`).then((r) => r.json()), fetch(`${inboxSrv.url}/api/pulse`).then((r) => r.json())]);
    const tRow = tenantsOut.tenants.find((t) => t.org_id === provOrgId);
    assert.deepEqual([Boolean(tRow), tRow.plan_tipi, tRow.active_vehicles, tRow.pilot_sample_vehicles, pulseOut.ok], [true, 'PILOT', 5, 5, true]);

    const scopedClient = {
      query: (sql, params) => {
        if (sql.includes('FROM organizations WHERE') || sql.includes('FROM users WHERE')) {
          return pool.query(`${sql.replace('WHERE ', `WHERE org_id = ${provOrgId} AND (`)})`, params);
        }
        return pool.query(sql, params);
      },
    };
    const mkTok = () => `TrussGl!${require('node:crypto').randomBytes(18).toString('hex')}`;
    const glReport = await goliveMod.verifyGoLiveReadiness({
      NODE_ENV: 'production', CLUSTER_MODE: 'single', REPLICA_COUNT: '1', TRUST_PROXY: '1', STEP_UP_OTP_MODE: 'enforced', PUBLIC_SELF_REGISTER_MODE: 'disabled',
      JWT_SECRET: mkTok(), TELEMATICS_WEBHOOK_SECRET: mkTok(), CORS_ORIGIN: 'https://app.trussfleet.com',
      VAULT_DRIVER: 's3', DOC_VAULT_DRIVER: 's3', VAULT_S3_BUCKET: 'truss-vault', S3_BUCKET: 'truss-vault', S3_REGION: 'tr-istanbul-1', S3_ENDPOINT: 'https://s3.tr-cloud.com.tr',
      S3_ACCESS_KEY_ID: 'truss-s3-key', S3_SECRET_ACCESS_KEY: mkTok(), DATABASE_URL: `postgresql://postgres:${mkTok()}@127.0.0.1:5432/truss_prod`,
      KVKK_RESIDENCY_MODE: 'TR_STRICT', ERROR_TRACKER_DSN: 'https://pub123@glitchtip.trussfleet.com/1', CRON_HEARTBEAT_URL: 'https://status.trussfleet.com/ping/1', EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'mail.trussfleet.com',
    }, { pgClient: scopedClient });
    assert.deepEqual([glReport.ok, glReport.codes.includes('PROD_DEMO_DATA_CONTAMINATION')], [true, false]);

    const upgRes = await fetch(`${inboxSrv.url}/api/tenants/${provOrgId}/state`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ops-Inbox-Token': inboxSrv.token }, body: JSON.stringify({ action: 'upgrade_enterprise', purge_pilot_sample: true }),
    });
    const upgBody = await upgRes.json();
    assert.deepEqual([upgRes.status, upgBody.state.plan_tipi, upgBody.state.purgedVehicles], [200, 'ENTERPRISE', 5]);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM araclar WHERE org_id = $1', [provOrgId])).rows[0].c, 0);
  });

  it('4) Saha Giriş Kartı XSS Kalkanı + Satır Tavanları & Paket (op === 188.0 KB, dash-core < 184.0 KB) Kilidi', async () => {
    const cardSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/TeamCredentialCardBanner.jsx'), 'utf8');
    const pureBlock = cardSrc.slice(cardSrc.indexOf('const ROLE_TR'), cardSrc.indexOf('export default function TeamCredentialCardBanner')).replace('export function ', 'function ');
    const ctx = {};
    vm.runInNewContext(`${pureBlock}\nthis.buildHtml = buildPrintableCredentialCardHtml;`, ctx);
    const cardHtml = ctx.buildHtml({ fullName: '<script>alert(1)</script>', email: 'saha"@firma.com.tr', plainPassword: "Gecici'<9>&!", roleLabel: 'Sürücü / Operatör', orgName: '<img src=x onerror=alert(1)>', loginUrl: 'https://app.trussfleet.com/login?q=<script>' });
    assert.equal(cardHtml.includes('<script'), false);
    assert.equal(cardHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && cardHtml.includes('@media print') && cardHtml.includes('105mm 74mm'), true);

    for (const [rel, cap] of [
      ['Backend/services/devDirectV2Service.js', 205], ['Backend/services/founderCockpitService.js', 215], ['Backend/utils/founderCockpitHtml.js', 200],
      ['Backend/services/founderInboxNotifyService.js', 165], ['scripts/ops-founder-inbox.mjs', 210], ['Frontend/src/dashboard/components/drawers/DeveloperFeedbackDrawer.jsx', 175],
      ['Frontend/src/dashboard/components/drawers/developerFeedbackClient.js', 60], ['Frontend/src/dashboard/components/drawers/developerFeedbackV2Client.js', 120],
      ['Frontend/src/dashboard/components/drawers/DeveloperFeedbackHistoryTab.jsx', 130], ['Frontend/src/dashboard/components/drawers/TeamCredentialCardBanner.jsx', 125],
      ['Frontend/src/dashboard/views/Team.jsx', 270], ['Frontend/src/dashboard/Dashboard.jsx', 230], ['Frontend/src/services/api.js', 160], ['Backend/tests/evre10-v36-p5-fnd-p2-cockpit.test.js', 220],
    ]) {
      const l = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(l > 0 && l <= cap, `${rel} satır tavanı aşıldı: ${l} > ${cap}`);
    }
    assert.match(fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/developerFeedbackV2Client.js'), 'utf8'), /import\(['"]\.\.\/\.\.\/\.\.\/utils\/compressFieldImage\.js['"]\)/);

    const distDir = path.join(ROOT_DIR, 'Frontend/dist');
    if (!fs.existsSync(path.join(distDir, 'assets'))) execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'pipe' });
    const gateMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href);
    const chunkRes = gateMod.auditDistChunks(distDir);
    assert.deepEqual([chunkRes.status, chunkRes.maxOperationalChunkKb, chunkRes.violations.length], ['PASS', 188.0, 0]);
    const dashCore = fs.readdirSync(path.join(distDir, 'assets')).find((n) => /^dash-core-[^/]+\.js$/.test(n));
    assert.ok(+(fs.statSync(path.join(distDir, 'assets', dashCore)).size / 1024).toFixed(1) < 184.0);
  });

  it('5) FND-P2.1: renderFounderCockpitHtml vm.Script derleme kilidi + 127.0.0.1 GET / ve GET /api/items mührü', async () => {
    assert.deepEqual([opsInboxMod.parseFounderInboxArgs([]).command, opsInboxMod.parseFounderInboxArgs(['--port', '9150']).command, opsInboxMod.parseFounderInboxArgs(['--help']).help], ['serve', 'serve', true]);
    const tmpSrv = await opsInboxMod.startFounderInboxServer({ port: 0, pool });
    try {
      const [rHtml, rItems] = await Promise.all([fetch(`${tmpSrv.url}/`), fetch(`${tmpSrv.url}/api/items`)]); const [liveHtml, itemsBody] = await Promise.all([rHtml.text(), rItems.json()]);
      assert.deepEqual([tmpSrv.host, rHtml.status, rItems.status, itemsBody.ok, Array.isArray(itemsBody.items), typeof itemsBody.summary?.acik_toplam, typeof tmpSrv.summary?.dev_direct_acik], ['127.0.0.1', 200, 200, true, true, 'number', 'number']);
      for (const h of [renderFounderCockpitHtml({ csrfToken: tmpSrv.token, port: tmpSrv.port }), liveHtml]) { const b = [...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]); assert.ok(b.length >= 1); b.forEach((s) => new vm.Script(s)); }
    } finally { await tmpSrv.close(); }
  });
});
