const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { setTenantReadOnlyState, invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const {
  pool, startTestServer, createTestOrg, createTestUser, loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);
const CSV_HEADER = 'plaka;kategori;marka;model;yil;sayac_tipi;baslangic_sayac;muayene_tarihi;sigorta_tarihi;kasko_tarihi;saha_adi;enlem;boylam;depo_kapasitesi_l;hedef_tuketim;mulkiyet_tipi;sasi_no;notlar';

async function reqApi(baseUrl, reqPath, { method = 'GET', token = null, headers = {}, body = undefined } = {}) {
  const hdrs = { ...headers };
  if (token) hdrs.Authorization = `Bearer ${token}`;
  if (body !== undefined) hdrs['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${reqPath}`, { method, headers: hdrs, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, headers: res.headers, body: json };
}

describe('EVRE 10 — V3.6-P1A: Shell/dash-core Dekuplajı & Gün-0 Kurumsal Filo CSV Kurulum Sihirbazı', () => {
  let srv, beforeSnap, org, tokAdm, tokNoEnv, tokDrv, mixedCsv;

  before(async () => {
    invalidateTenantReadOnlyCache();
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    org = await createTestOrg('v36p1a');
    const sysAdmin = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'p1aAdm' });
    const noEnvMgr = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'p1aNoEnv', yetkiler: { envanter: false, yakit: true, bakim: true } });
    const driver = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'p1aDrv', yetkiler: {} });

    tokAdm = (await loginUser(srv.baseUrl, sysAdmin.email)).body.token;
    tokNoEnv = (await loginUser(srv.baseUrl, noEnvMgr.email)).body.token;
    tokDrv = (await loginUser(srv.baseUrl, driver.email)).body.token;

    const catRow = (await pool.query(
      `SELECT ka.ad AS kat, ma.ad AS marka, mo.ad AS model FROM ref_modeller mo
       JOIN ref_markalar ma ON ma.marka_id = mo.marka_id AND ma.aktif = TRUE
       JOIN ref_kategoriler ka ON ka.kategori_id = mo.kategori_id AND ka.aktif = TRUE
       WHERE ka.ad = 'Otomobil' ORDER BY mo.model_id ASC LIMIT 1`
    )).rows[0] || { kat: 'Otomobil', marka: 'Fiat', model: 'Egea Sedan' };

    mixedCsv = [
      CSV_HEADER,
      `34 P1A 101;${catRow.kat};${catRow.marka};${catRow.model};2024;KM;45200;2027-06-15;2027-04-10;2027-05-20;Merkez Depo;;;55;6.2;ALT YÜKLENİCİ;WVWZZZ3CZPE000101;Saha tahsisli binek`,
      '34 P1A 102;İş Makinesi;TrussCustomMach;ZX-990X;2023;SMH;1280.5;2027-08-01;;;Kuzey Şantiye;41.015137;28.979530;320;18.5;OZMAL;TRSMACH000102;Kaya ekskavatörü',
      '34 P1A 103;Otomobil;TrussCustomCar;FleetZero;2025;KM;0;;;;Güney Park;;;;;KIRALIK;;Sıfır km teslim',
      `  34  p1a  101 ;${catRow.kat};${catRow.marka};${catRow.model};2024;KM;45200;;;;;;;;;OZMAL;;Mükerrer satır`,
      '=CMD();Otomobil;Ford;Focus;2024;KM;1000;;;;;;;;;OZMAL;;Enjeksiyon',
      '34 P1A 106;Otomobil;Ford;Focus;2024;KM;120.5;;;;;;;;;OZMAL;;Ondalık KM',
      '34 P1A 107;Otomobil;Ford;Focus;2024;KM;1000;;;;Sıfır Ada;0;0;;;OZMAL;;Null Island',
    ].join('\r\n');
  });

  after(async () => {
    if (srv) await srv.close();
    if (org?.org_id) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const aracIds = (await client.query('SELECT arac_id FROM araclar WHERE org_id = $1', [org.org_id])).rows.map((r) => r.arac_id);
        await client.query('DELETE FROM sayac_okumalari WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]);
        await client.query('DELETE FROM parca_takip WHERE arac_id = ANY($1::int[])', [aracIds]);
        await client.query('DELETE FROM denetim_kayitlari WHERE org_id = $1', [org.org_id]);
        await client.query('DELETE FROM araclar WHERE org_id = $1', [org.org_id]);
        await client.query('DELETE FROM users WHERE org_id = $1', [org.org_id]);
        await client.query('DELETE FROM organizations WHERE org_id = $1', [org.org_id]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => null);
        throw err;
      } finally {
        client.release();
      }
    }
    invalidateTenantReadOnlyCache();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) 2-Adımlı Önizleme & PG16 Sıfır-Yazma Kanıtı (OWASP formül, ondalık KM, Null Island, CSV-içi mükerrer)', async () => {
    const prev = await reqApi(srv.baseUrl, '/api/araclar/toplu-onizleme', { method: 'POST', token: tokAdm, body: { csv_metni: mixedCsv } });
    assert.equal(prev.status, 200);
    assert.deepEqual(prev.body.summary, { totalRows: 7, validCount: 3, duplicateCount: 1, errorCount: 3 });

    const rows = prev.body.rows;
    assert.deepEqual([rows[0].catalogMatched, rows[0].mulkiyetTipi], [true, 'ALT_YUKLENICI']);
    assert.deepEqual([rows[1].catalogMatched, rows[1].sayacTipi, rows[1].baslangicSayac], [false, 'SMH', 1280.5]);
    assert.deepEqual([rows[3].status, rows[3].code], ['ATLANDI_MUKERRER', 'DUPLICATE_IN_BATCH']);
    assert.deepEqual([rows[4].code, rows[5].code, rows[6].code], ['CSV_FORMULA_INJECTION', 'KM_ONDALIK_YASAK', 'NULL_ISLAND_FORBIDDEN']);
    assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS c FROM araclar WHERE org_id = $1', [org.org_id])).rows[0].c), 0);
  });

  it('2) Atomik Kayıt, Dinamik Parça Şablonu, sayac_okumalari, F5 ek-bilgi & Idempotency-Key Kanıtı', async () => {
    const idemKey1 = 'v36-p1a-commit-idem-0001';
    const commit1 = await reqApi(srv.baseUrl, '/api/araclar/toplu', {
      method: 'POST', token: tokAdm, headers: { 'Idempotency-Key': idemKey1 }, body: { csv_metni: mixedCsv },
    });
    assert.equal(commit1.status, 201);
    assert.equal(commit1.body.summary.createdCount, 3);
    assert.equal(commit1.headers.get('x-idempotent-replayed'), 'false');

    const replay1 = await reqApi(srv.baseUrl, '/api/araclar/toplu', {
      method: 'POST', token: tokAdm, headers: { 'Idempotency-Key': idemKey1 }, body: { csv_metni: mixedCsv },
    });
    assert.equal(replay1.status, 201);
    assert.equal(replay1.headers.get('x-idempotent-replayed'), 'true');
    assert.equal(Number((await pool.query('SELECT COUNT(*)::int AS c FROM araclar WHERE org_id = $1', [org.org_id])).rows[0].c), 3);

    const dupCommit = await reqApi(srv.baseUrl, '/api/araclar/toplu', {
      method: 'POST', token: tokAdm, headers: { 'Idempotency-Key': 'v36-p1a-commit-idem-0002' }, body: { csv_metni: mixedCsv },
    });
    assert.equal(dupCommit.status, 422);
    assert.equal(dupCommit.body.code, 'GECERLI_ARAC_SATIRI_YOK');

    const prevAfter = await reqApi(srv.baseUrl, '/api/araclar/toplu-onizleme', { method: 'POST', token: tokAdm, body: { csv_metni: mixedCsv } });
    assert.equal(prevAfter.body.rows.filter((r) => r.code === 'PLATE_ALREADY_EXISTS').length, 3);

    const [v101, v102, v103] = (await pool.query('SELECT * FROM araclar WHERE org_id = $1 ORDER BY plaka ASC', [org.org_id])).rows;
    assert.deepEqual([Number(v102.guncel_calisma_saati), Number(v102.guncel_km)], [1280.5, 0]);
    const smhForbidden = await pool.query(`SELECT COUNT(*)::int AS c FROM parca_takip WHERE arac_id = $1 AND parca_adi IN ('Bujiler', 'Triger Kayışı')`, [v102.arac_id]);
    assert.equal(smhForbidden.rows[0].c, 0);

    for (const v of [v101, v102]) {
      const mOut = await pool.query('SELECT kaynak FROM sayac_okumalari WHERE arac_id = $1', [v.arac_id]);
      assert.deepEqual([mOut.rowCount, mOut.rows[0].kaynak], [1, 'MANUEL']);
    }
    assert.equal((await pool.query('SELECT COUNT(*)::int AS c FROM sayac_okumalari WHERE arac_id = $1', [v103.arac_id])).rows[0].c, 0);
    assert.deepEqual([v103.son_konum_adi, v103.son_enlem, v103.son_boylam], ['Güney Park', null, null]);

    const ekBilgi = await reqApi(srv.baseUrl, `/api/araclar/${v101.arac_id}/ek-bilgi`, { token: tokAdm });
    assert.deepEqual([ekBilgi.status, ekBilgi.body.mulkiyet_tipi, ekBilgi.body.notlar], [200, 'ALT_YUKLENICI', 'Saha tahsisli binek']);
  });

  it('3) RBAC (DRIVER / envanter:false FM -> 403) & Askıdaki Kiracı (tenantReadOnlyGuard) Kalkanı', async () => {
    for (const tok of [tokDrv, tokNoEnv]) {
      assert.equal((await reqApi(srv.baseUrl, '/api/araclar/toplu-onizleme', { method: 'POST', token: tok, body: { csv_metni: mixedCsv } })).status, 403);
      assert.equal((await reqApi(srv.baseUrl, '/api/araclar/toplu', { method: 'POST', token: tok, body: { csv_metni: mixedCsv } })).status, 403);
    }
    await setTenantReadOnlyState({ orgId: org.org_id, suspended: true, reason: 'P1A askı testi', actorLabel: 'test' });
    const freshCsv = `${CSV_HEADER}\r\n34P1A199;Otomobil;Ford;Focus;2024;KM;5000;;;;;;;;;OZMAL;;Askı kontrol`;
    assert.equal((await reqApi(srv.baseUrl, '/api/araclar/toplu-onizleme', { method: 'POST', token: tokAdm, body: { csv_metni: freshCsv } })).status, 200);
    const suspCommit = await reqApi(srv.baseUrl, '/api/araclar/toplu', { method: 'POST', token: tokAdm, body: { csv_metni: freshCsv } });
    assert.deepEqual([suspCommit.status, suspCommit.body.code], [403, 'TENANT_READ_ONLY_SUSPENDED']);
    await setTenantReadOnlyState({ orgId: org.org_id, suspended: false, reason: 'P1A askı kaldırıldı', actorLabel: 'test' });
  });

  it('4) Kabuk Dekuplajı, Satır Tavanları & op <= 188.5 KB / dash-core < 184.0 KB Paket Kilidi', async () => {
    for (const [rel, cap] of [
      ['Frontend/src/dashboard/shell/Shell.jsx', 165], ['Frontend/src/dashboard/components/CommandPaletteModal.jsx', 190],
      ['Frontend/src/dashboard/components/ShellActionHost.jsx', 95], ['Frontend/src/dashboard/components/drawers/FleetOnboardingDrawer.jsx', 205],
      ['Frontend/src/dashboard/components/drawers/FleetOnboardingPreview.jsx', 155], ['Frontend/src/dashboard/components/drawers/fleetImportClient.js', 75],
      ['Frontend/src/dashboard/components/drawers/csvTemplateHelper.js', 75], ['Frontend/src/dashboard/views/Fleet.jsx', 275],
      ['Frontend/src/dashboard/Dashboard.jsx', 230], ['Frontend/src/services/api.js', 160],
      ['Backend/services/fleetOnboardingParser.js', 200], ['Backend/services/fleetOnboardingService.js', 215],
      ['Backend/controllers/aracImportController.js', 95], ['Backend/tests/evre10-v36-p1a-fleet-onboarding.test.js', 215],
    ]) {
      const l = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(l > 0 && l <= cap, `${rel} satır tavanı aşıldı: ${l} > ${cap}`);
    }
    const distDir = path.join(ROOT_DIR, 'Frontend/dist');
    if (!fs.existsSync(path.join(distDir, 'assets'))) execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'pipe' });
    const gateMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href);
    const chunkRes = gateMod.auditDistChunks(distDir);
    assert.ok(chunkRes.status === 'PASS' && chunkRes.maxOperationalChunkKb <= 188.5);
    const dashCoreName = fs.readdirSync(path.join(distDir, 'assets')).find((n) => /^dash-core-[^/]+\.js$/.test(n));
    assert.ok(dashCoreName, 'dash-core chunk bulunamadı');
    const dashCoreKb = +(fs.statSync(path.join(distDir, 'assets', dashCoreName)).size / 1024).toFixed(1);
    assert.ok(dashCoreKb < 184.0, `dash-core boyutu düşmedi: ${dashCoreKb} KB >= 184.0 KB`);
  });
});
