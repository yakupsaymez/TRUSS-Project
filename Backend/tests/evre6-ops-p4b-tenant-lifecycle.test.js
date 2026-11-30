const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runMigrations } = require('../scripts/migrate');
const withTransaction = require('../utils/withTransaction');
const {
  createTenantWithAdminTx, setTenantReadOnlyStateTx, getTenantReadOnlyState,
  isOrgReadOnlySuspended, invalidateTenantReadOnlyCache,
} = require('../services/tenantProvisioningService');
const {
  pool, startTestServer, requestJson, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const CLI_PATH = path.join(ROOT_DIR, 'scripts/ops-tenant-lifecycle.mjs');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);
const SYNTH_PASS = ['Truss', 'OpsP4b', '#2026', 'Safe!'].join('');
const SUB_USER_PASS = ['Truss', 'SubUsr', '#2026', 'Safe!'].join('');

async function purgeTrackedOrgsReverseFk(orgIds) {
  const cleanIds = [...new Set(orgIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (cleanIds.length === 0) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userIds = (await client.query('SELECT user_id FROM users WHERE org_id = ANY($1::int[])', [cleanIds])).rows.map((r) => r.user_id);
    const aracIds = (await client.query('SELECT arac_id FROM araclar WHERE org_id = ANY($1::int[])', [cleanIds])).rows.map((r) => r.arac_id);
    for (const [sql, params] of [
      ['DELETE FROM zimmet_muayeneleri WHERE arac_id = ANY($1::int[]) OR org_id = ANY($2::int[])', [aracIds, cleanIds]],
      ['DELETE FROM arac_sofor_atamalari WHERE arac_id = ANY($1::int[]) OR sofor_user_id = ANY($2::int[])', [aracIds, userIds]],
      ['DELETE FROM belge_kasasi WHERE arac_id = ANY($1::int[]) OR org_id = ANY($2::int[])', [aracIds, cleanIds]],
      ['DELETE FROM yakit_anomalileri WHERE arac_id = ANY($1::int[]) OR org_id = ANY($2::int[])', [aracIds, cleanIds]],
      ['DELETE FROM sayac_okumalari WHERE arac_id = ANY($1::int[]) OR org_id = ANY($2::int[]) OR okuyan_user_id = ANY($3::int[])', [aracIds, cleanIds, userIds]],
      ['DELETE FROM yakitlar WHERE arac_id = ANY($1::int[])', [aracIds]],
      ['DELETE FROM bakimlar WHERE arac_id = ANY($1::int[])', [aracIds]],
      ['DELETE FROM is_emirleri WHERE arac_id = ANY($1::int[]) OR org_id = ANY($2::int[])', [aracIds, cleanIds]],
      ['DELETE FROM parca_takip WHERE arac_id = ANY($1::int[])', [aracIds]],
      ['DELETE FROM bildirim_olaylari WHERE user_id = ANY($1::int[]) OR org_id = ANY($2::int[]) OR arac_id = ANY($3::int[])', [userIds, cleanIds, aracIds]],
      ['DELETE FROM denetim_kayitlari WHERE org_id = ANY($1::int[]) OR user_id = ANY($2::int[]) OR (varlik_tipi = \'organizations\' AND varlik_id = ANY($1::int[]))', [cleanIds, userIds]],
      ['DELETE FROM geri_bildirimler WHERE org_id = ANY($1::int[]) OR user_id = ANY($2::int[])', [cleanIds, userIds]],
      ['DELETE FROM araclar WHERE arac_id = ANY($1::int[]) OR org_id = ANY($2::int[])', [aracIds, cleanIds]],
      ['DELETE FROM users WHERE user_id = ANY($1::int[]) OR org_id = ANY($2::int[])', [userIds, cleanIds]],
      ['DELETE FROM organizations WHERE org_id = ANY($1::int[])', [cleanIds]],
    ]) await client.query(sql, params);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null);
    throw err;
  } finally {
    client.release();
  }
}

describe('EVRE 6 / FAZ 4 (OPS-P4B — DIŞ-KALKAN-6): MODEL-3 Atomik ops:tenant CLI ve Sıfır-Şema 403 TENANT_READ_ONLY_SUSPENDED Kalkanı', () => {
  let srv = null;
  let beforeSnap = null;
  const createdOrgIds = [];

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();
  });

  beforeEach(() => { resetAllRateLimiters(); invalidateTenantReadOnlyCache(); });

  after(async () => {
    invalidateTenantReadOnlyCache();
    await purgeTrackedOrgsReverseFk(createdOrgIds);
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    if (srv) await srv.close();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Atomik Kiracı Açılışı, CLI --dry-run, PII/Parola Sızdırmazlık, 409 Mükerrerlik ve MODEL-3 Kiracı Duvarı', async () => {
    const sfx = Date.now();
    const slugA = `p4b-kiraci-${sfx}`;
    const emailA = `admin.p4b.${sfx}@anadolu-filo.com.tr`;

    const helpRun = spawnSync(process.execPath, [CLI_PATH, '--help'], { cwd: ROOT_DIR, encoding: 'utf8' });
    assert.equal(helpRun.status, 0);
    assert.ok(helpRun.stdout.includes('ops:tenant'));

    const dryRun = spawnSync(process.execPath, [
      CLI_PATH, 'create', '--org-name', 'DryRun Lojistik A.Ş.', '--slug', `dry-${sfx}`,
      '--admin-name', 'Dry Admin', '--admin-email', `dry.${sfx}@anadolu-filo.com.tr`, '--generate-password', '--budget', '0', '--dry-run',
    ], { cwd: ROOT_DIR, encoding: 'utf8' });
    assert.equal(dryRun.status, 0, dryRun.stderr);
    const dryJson = JSON.parse(dryRun.stdout);
    assert.deepEqual([dryJson.ok, dryJson.dryRun, dryJson.rolledBack, dryJson.plan.aylikYakitButcesi], [true, true, true, 0]);
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM users WHERE email = $1', [`dry.${sfx}@anadolu-filo.com.tr`])).rows[0].c, 0);

    for (const bad of [
      { orgName: 'X', slug: slugA, adminName: 'Ad Soyad', adminEmail: emailA, password: SYNTH_PASS },
      { orgName: 'Kötü Eposta A.Ş.', slug: slugA, adminName: 'Ad Soyad', adminEmail: 'u@anon.truss.local', password: SYNTH_PASS },
      { orgName: 'Zayıf Parola A.Ş.', slug: slugA, adminName: 'Ad Soyad', adminEmail: emailA, password: 'short' },
    ]) await assert.rejects(() => withTransaction((c) => createTenantWithAdminTx(c, bad)), (e) => e.statusCode === 422);

    const created = await withTransaction((c) => createTenantWithAdminTx(c, {
      orgName: `__forge_test_suite__p4b_${sfx}`, slug: slugA, adminName: 'Kemal Yönetici',
      adminEmail: emailA.toUpperCase(), password: SYNTH_PASS, faturaEposta: `fatura.${sfx}@anadolu-filo.com.tr`,
      adres: 'Maslak, İstanbul', aylikButce: 90000, bcryptRounds: 4,
    }));
    createdOrgIds.push(created.organization.org_id);
    assert.deepEqual([created.adminUser.role, created.adminUser.aktif_mi, created.adminUser.email, created.adminUser.yetkiler.finans, created.adminUser.bildirim_tercihleri.muayene_yaklasan.email], ['SYSTEM_ADMIN', true, emailA, true, true]);

    const auditOut = await pool.query(`SELECT ozet, detay_json FROM denetim_kayitlari WHERE org_id = $1 AND eylem = 'TENANT_PROVISIONED'`, [created.organization.org_id]);
    assert.equal(auditOut.rowCount, 1);
    const serializedAudit = `${auditOut.rows[0].ozet} ${JSON.stringify(auditOut.rows[0].detay_json)}`;
    assert.equal(serializedAudit.includes(SYNTH_PASS) || /\$2[abxy]\$/.test(serializedAudit), false);

    const orgCountBeforeDup = (await pool.query('SELECT COUNT(*)::int AS c FROM organizations')).rows[0].c;
    for (const dup of [
      { orgName: 'Mükerrer Slug', slug: slugA, adminName: 'Başka Admin', adminEmail: `other.${sfx}@anadolu-filo.com.tr`, generatePassword: true, bcryptRounds: 4 },
      { orgName: 'Mükerrer Eposta', slug: `other-slug-${sfx}`, adminName: 'Başka Admin', adminEmail: emailA, generatePassword: true, bcryptRounds: 4 },
    ]) await assert.rejects(() => withTransaction((c) => createTenantWithAdminTx(c, dup)), (e) => e.statusCode === 409 && e.code === 'TENANT_OR_ADMIN_ALREADY_EXISTS');
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM organizations')).rows[0].c, orgCountBeforeDup);

    const loginRes = await requestJson(srv.baseUrl, '/api/auth/login', { method: 'POST', body: { email: emailA, sifre: SYNTH_PASS } });
    assert.equal(loginRes.status, 200);
    const listVehicles = await requestJson(srv.baseUrl, '/api/araclar', { token: loginRes.body.token });
    assert.equal(listVehicles.status, 200);
    assert.equal(Array.isArray(listVehicles.body) ? listVehicles.body.length : listVehicles.body.araclar?.length, 0);
    assert.equal((await requestJson(srv.baseUrl, '/api/admin/tenants', { token: loginRes.body.token })).status, 404);
  });

  it('2) Sıfır-Şema 403 TENANT_READ_ONLY_SUSPENDED Matrisi, ORG-A Karşı Kiracı İzolasyonu, CLI suspend/resume/status ve KVKK İstisnası', async () => {
    const sfx = Date.now() + 1;
    const tenantTarget = await withTransaction((c) => createTenantWithAdminTx(c, {
      orgName: `__forge_test_suite__p4b_aski_${sfx}`, slug: `p4b-aski-${sfx}`, adminName: 'Selin Admin',
      adminEmail: `selin.${sfx}@aski-filo.com.tr`, generatePassword: true, bcryptRounds: 4,
    }));
    createdOrgIds.push(tenantTarget.organization.org_id);
    assert.ok(tenantTarget.generatedPassword && tenantTarget.generatedPassword.length >= 12);

    const tenantPeer = await withTransaction((c) => createTenantWithAdminTx(c, {
      orgName: `__forge_test_suite__p4b_orga_${sfx}`, slug: `p4b-orga-${sfx}`, adminName: 'Murat OrgA',
      adminEmail: `murat.${sfx}@orga-filo.com.tr`, password: SYNTH_PASS, bcryptRounds: 4,
    }));
    createdOrgIds.push(tenantPeer.organization.org_id);

    const targetToken = (await requestJson(srv.baseUrl, '/api/auth/login', { method: 'POST', body: { email: tenantTarget.adminUser.email, sifre: tenantTarget.generatedPassword } })).body.token;
    const peerToken = (await requestJson(srv.baseUrl, '/api/auth/login', { method: 'POST', body: { email: tenantPeer.adminUser.email, sifre: SYNTH_PASS } })).body.token;

    const preArac = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: targetToken, body: { plaka: '34 P4B 401', marka: 'Ford', model: 'Transit', yil: 2024, guncel_km: 12000, sayac_tipi: 'KM' },
    });
    assert.equal(preArac.status, 201);
    const aracId = preArac.body.arac?.arac_id || preArac.body.arac_id;

    const subUserEmail = `kvkk.uye.${sfx}@aski-filo.com.tr`;
    assert.equal((await requestJson(srv.baseUrl, '/api/admin/users', { method: 'POST', token: targetToken, body: { ad_soyad: 'KVKK Test Üye', email: subUserEmail, sifre: SUB_USER_PASS, role: 'DRIVER' } })).status, 201);
    const subToken = (await requestJson(srv.baseUrl, '/api/auth/login', { method: 'POST', body: { email: subUserEmail, sifre: SUB_USER_PASS } })).body.token;

    await withTransaction((c) => setTenantReadOnlyStateTx(c, { orgId: tenantTarget.organization.org_id, suspended: true, reason: 'Ödeme vadesi geçti' }));
    const statusCli = spawnSync(process.execPath, [CLI_PATH, 'status', '--org-id', String(tenantTarget.organization.org_id)], { cwd: ROOT_DIR, encoding: 'utf8' });
    assert.equal(statusCli.status, 0, statusCli.stderr);
    const statusJson = JSON.parse(statusCli.stdout);
    assert.deepEqual([statusJson.accessMode, statusJson.suspended, statusJson.counts.users, statusJson.counts.vehicles], ['READ_ONLY_SUSPENDED', true, 2, 1]);

    assert.equal((await requestJson(srv.baseUrl, '/api/auth/login', { method: 'POST', body: { email: tenantTarget.adminUser.email, sifre: tenantTarget.generatedPassword } })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, '/api/auth/logout', { method: 'POST', token: targetToken })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, '/api/araclar', { token: targetToken })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/genel-ozet', { token: targetToken })).status, 200);
    const csvRes = await fetch(`${srv.baseUrl}/api/raporlar/export/filo-maliyet`, { headers: { Authorization: `Bearer ${targetToken}` } });
    assert.equal(csvRes.status, 200);
    assert.ok((csvRes.headers.get('content-type') || '').includes('text/csv'));

    for (const [method, url, body] of [
      ['POST', '/api/araclar/ekle', { plaka: '34 P4B 402', marka: 'MAN', model: 'TGX', yil: 2024, guncel_km: 100 }],
      ['POST', '/api/yakitlar', { arac_id: aracId, tarih: '2026-11-30', litre: 40, tutar: 1800, km: 12100 }],
      ['PUT', '/api/raporlar/butce', { aylik_yakit_butcesi: 60000, aylik_bakim_butcesi: 30000 }],
    ]) {
      const mutRes = await requestJson(srv.baseUrl, url, { method, token: targetToken, body });
      assert.deepEqual([mutRes.status, mutRes.body.code], [403, 'TENANT_READ_ONLY_SUSPENDED']);
    }

    assert.equal((await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: peerToken, body: { plaka: '06 ORGA 901', marka: 'Volvo', model: 'FH16', yil: 2024, guncel_km: 5000, sayac_tipi: 'KM' },
    })).status, 201);

    assert.equal((await requestJson(srv.baseUrl, '/api/users/settings/account', {
      method: 'DELETE', token: subToken, body: { mevcut_sifre: SUB_USER_PASS, onay_metni: 'HESABIMI SIL' },
    })).status, 200);

    await withTransaction((c) => setTenantReadOnlyStateTx(c, { orgId: tenantTarget.organization.org_id, suspended: false }));
    assert.equal((await getTenantReadOnlyState(pool, tenantTarget.organization.org_id, {})).accessMode, 'ACTIVE');
    assert.equal(spawnSync(process.execPath, [CLI_PATH, 'suspend', '--org-id', String(tenantTarget.organization.org_id), '--reason', 'CLI Askı'], { cwd: ROOT_DIR, encoding: 'utf8' }).status, 0);
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/butce', { method: 'PUT', token: targetToken, body: { aylik_yakit_butcesi: 60000, aylik_bakim_butcesi: 30000 } })).status, 403);
    assert.equal(spawnSync(process.execPath, [CLI_PATH, 'resume', '--org-id', String(tenantTarget.organization.org_id), '--reason', 'CLI Açılış'], { cwd: ROOT_DIR, encoding: 'utf8' }).status, 0);
    invalidateTenantReadOnlyCache(tenantTarget.organization.org_id);
    assert.equal(await isOrgReadOnlySuspended(tenantTarget.organization.org_id, { dbPool: pool, env: { SUSPENDED_READ_ONLY_ORG_IDS: `${tenantTarget.organization.org_id},99999` } }), true);
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: targetToken, body: { arac_id: aracId, yakit_tipi: 'Dizel', tarih: '2026-11-30', litre: 45, tutar: 1950, km: 12250 },
    })).status, 201);
  });

  it('3) Fonksiyonel çekirdek req/res saflığı, 404 ORGANIZATION_NOT_FOUND ve OPS-P4B satır tavanları', async () => {
    await assert.rejects(() => withTransaction((c) => setTenantReadOnlyStateTx(c, { orgId: 99999999, suspended: true })), (e) => e.statusCode === 404 && e.code === 'ORGANIZATION_NOT_FOUND');
    assert.equal(/\b(?:req|res)\b/.test(fs.readFileSync(path.join(ROOT_DIR, 'Backend/services/tenantProvisioningService.js'), 'utf8')), false);
    for (const [rel, maxL] of [
      ['Backend/services/tenantProvisioningService.js', 220], ['Backend/middlewares/tenantReadOnlyGuard.js', 110],
      ['Backend/server.js', 220], ['scripts/ops-tenant-lifecycle.mjs', 190],
      ['docs/ops/PRODUCTION_RUNBOOK.md', 175], ['Backend/tests/evre6-ops-p4b-tenant-lifecycle.test.js', 225],
    ]) assert.ok(countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8')) <= maxL, `${rel} > ${maxL}`);
  });
});
