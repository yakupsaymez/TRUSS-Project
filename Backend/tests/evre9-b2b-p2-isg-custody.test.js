const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

async function requestRaw(baseUrl, reqPath, token) {
  const res = await fetch(`${baseUrl}${reqPath}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, buf, text: buf.toString('utf8') };
}

describe('EVRE 9 — PAKET 2 (B2B-P2: Şantiye İSG Uygunluk Dosyası & Tarih-Saat Şoför Zimmet Sorgulayıcı)', () => {
  let srv, beforeSnap, orgA, orgB, adminA, fmNoFin, drvA, drvB, drvAnon;
  let tokAdmin, tokNoFin, tokDrvA;
  let vUygunId, vUyariId, vEngelId, vArsivId, vOrgBId, inspMorningId;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    orgA = await createTestOrg('e9B2bP2A');
    orgB = await createTestOrg('e9B2bP2B');
    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'p2Adm', yetkiler: { envanter: true, zimmet: true, finans: true, bakim: true } });
    fmNoFin = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p2NoFin', yetkiler: { envanter: true, zimmet: true, finans: false } });
    drvA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p2DrvA' });
    drvB = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p2DrvB' });
    drvAnon = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p2Anon' });
    await pool.query(`UPDATE users SET ad_soyad = 'Anonim Kullanıcı #' || user_id, email = 'deleted.' || user_id || '@anon.truss.local', aktif_mi = FALSE WHERE user_id = $1`, [drvAnon.user_id]);

    tokAdmin = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokNoFin = (await loginUser(srv.baseUrl, fmNoFin.email)).body.token;
    tokDrvA = (await loginUser(srv.baseUrl, drvA.email)).body.token;

    const today = bugunTR();
    const dValid = gunEkleTR(today, 90), dSoon = gunEkleTR(today, 14), dPast = gunEkleTR(today, -6);
    const vIns = await pool.query(
      `INSERT INTO araclar (plaka, marka, model, yil, muayene_tarihi, sigorta_tarihi, kasko_tarihi, guncel_km, sayac_tipi, son_konum_adi, arsivlendi_mi, org_id)
       VALUES ('34 ISG 101', 'Mercedes-Benz', 'Arocs', 2025, $2, $2, $2, 42000, 'KM', 'Kuzey Baraj Şantiyesi', FALSE, $1),
              ('06 ISG 202', 'Ford', 'Cargo <script>alert(1)</script>', 2024, $2, $3, $2, 85000, 'KM', '=CMD(''calc'') Batı Saha', FALSE, $1),
              ('35 ISG 303', 'MAN', 'TGS', 2023, $4, $2, $2, 110000, 'KM', 'Merkez Depo', FALSE, $1),
              ('16 ISG 404', 'Renault', 'Master', 2022, $2, $2, $2, 160000, 'KM', 'Arşiv Parkı', TRUE, $1) RETURNING arac_id`,
      [orgA.org_id, dValid, dSoon, dPast]
    );
    [vUygunId, vUyariId, vEngelId, vArsivId] = vIns.rows.map((r) => r.arac_id);
    vOrgBId = (await pool.query(`INSERT INTO araclar (plaka, marka, model, yil, guncel_km, sayac_tipi, arsivlendi_mi, org_id) VALUES ('34 ORGB 999', 'Volvo', 'FH', 2025, 10000, 'KM', FALSE, $1) RETURNING arac_id`, [orgB.org_id])).rows[0].arac_id;

    const atamaUygun = (await pool.query(`INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, atanma_tarihi, aktif) VALUES ($1, $2, ('2026-11-01 08:00:00'::timestamp AT TIME ZONE 'Europe/Istanbul'), TRUE) RETURNING atama_id`, [vUygunId, drvA.user_id])).rows[0].atama_id;
    await pool.query(`INSERT INTO zimmet_muayeneleri (org_id, atama_id, arac_id, sofor_user_id, yapan_user_id, muayene_tipi, muayene_tarihi, sayac_degeri, genel_sonuc) VALUES ($1, $2, $3, $4, $5, 'TESLIM_ALMA', $6, 42000, 'TEMIZ')`, [orgA.org_id, atamaUygun, vUygunId, drvA.user_id, adminA.user_id, today]);
    await pool.query(`INSERT INTO belge_kasasi (org_id, arac_id, varlik_tipi, varlik_id, nesne_anahtari, orijinal_ad, mime_tipi, boyut_bayt, durum, yukleyen_user_id) VALUES ($1, $2, 'arac', $2, $3, 'ruhsat-muayene-kanit.pdf', 'application/pdf', 24576, 'aktif', $4)`, [orgA.org_id, vUygunId, `org_${orgA.org_id}/arac/2026-11/p2-secret-s3-key-101.pdf`, adminA.user_id]);

    await pool.query(`INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, atanma_tarihi, teslim_tarihi, aktif) VALUES ($1, $2, ('2026-11-17 09:00:00'::timestamp AT TIME ZONE 'Europe/Istanbul'), ('2026-11-17 18:00:00'::timestamp AT TIME ZONE 'Europe/Istanbul'), FALSE)`, [vUyariId, drvAnon.user_id]);
    const atamaMorning = (await pool.query(`INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, atanma_tarihi, teslim_tarihi, aktif) VALUES ($1, $2, ('2026-11-18 08:00:00'::timestamp AT TIME ZONE 'Europe/Istanbul'), ('2026-11-18 13:00:00'::timestamp AT TIME ZONE 'Europe/Istanbul'), FALSE) RETURNING atama_id`, [vUyariId, drvA.user_id])).rows[0].atama_id;
    inspMorningId = (await pool.query(`INSERT INTO zimmet_muayeneleri (org_id, atama_id, arac_id, sofor_user_id, yapan_user_id, muayene_tipi, muayene_tarihi, sayac_degeri, genel_sonuc, olusturma_tarihi) VALUES ($1, $2, $3, $4, $5, 'TESLIM_ALMA', '2026-11-18', 84500, 'TEMIZ', ('2026-11-18 08:05:00'::timestamp AT TIME ZONE 'Europe/Istanbul')) RETURNING muayene_id`, [orgA.org_id, atamaMorning, vUyariId, drvA.user_id, adminA.user_id])).rows[0].muayene_id;
    await pool.query(`INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, atanma_tarihi, teslim_tarihi, aktif) VALUES ($1, $2, ('2026-11-18 13:30:00'::timestamp AT TIME ZONE 'Europe/Istanbul'), NULL, TRUE)`, [vUyariId, drvB.user_id]);
    await pool.query(`INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, atanma_tarihi, teslim_tarihi, aktif) VALUES ($1, $2, ('2026-11-18 23:30:00'::timestamp AT TIME ZONE 'Europe/Istanbul'), ('2026-11-19 00:30:00'::timestamp AT TIME ZONE 'Europe/Istanbul'), FALSE)`, [vEngelId, drvA.user_id]);
  });

  after(async () => {
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Şantiye İSG Kapı Kararı, XSS-temiz A4 HTML Sertifikası, S3 Anahtar Gizliliği, DRIVER RBAC ve BOM/OWASP CSV', async () => {
    const rOk = await requestJson(srv.baseUrl, `/api/araclar/${vUygunId}/isg-dosyasi`, { token: tokAdmin });
    assert.equal(rOk.status, 200);
    assert.equal(rOk.body.gateVerdict, 'SAHA_GIRIS_UYGUN');
    assert.equal(rOk.body.blockingReasons.length + rOk.body.warnings.length, 0);
    assert.match(rOk.body.verificationHash, /^[a-f0-9]{64}$/);
    assert.equal(rOk.body.vaultSummary.totalCount, 1);
    assert.equal(JSON.stringify(rOk.body).includes('p2-secret-s3-key-101'), false);

    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${vUygunId}/isg-dosyasi`, { token: tokDrvA })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${vUyariId}/isg-dosyasi`, { token: tokDrvA })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${vOrgBId}/isg-dosyasi`, { token: tokAdmin })).status, 404);

    const rWarn = await requestJson(srv.baseUrl, `/api/araclar/${vUyariId}/isg-dosyasi`, { token: tokAdmin });
    assert.equal(rWarn.body.gateVerdict, 'SARTLI_UYARI');
    assert.equal(rWarn.body.legalDates.sigorta.status, 'YAKLASIYOR_30G');
    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${vEngelId}/isg-dosyasi`, { token: tokAdmin })).body.gateVerdict, 'SAHA_GIRIS_ENGELLI');
    assert.equal((await requestJson(srv.baseUrl, `/api/araclar/${vArsivId}/isg-dosyasi`, { token: tokAdmin })).body.gateVerdict, 'SAHA_GIRIS_ENGELLI');

    const htmlRes = await requestRaw(srv.baseUrl, `/api/araclar/${vUyariId}/isg-dosyasi?format=html`, tokAdmin);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/i);
    assert.match(htmlRes.text, /ŞANTİYE \/ İSG VARLIK UYGUNLUK BELGESİ/);
    assert.match(htmlRes.text, /@media print/);
    assert.match(htmlRes.text, new RegExp(rWarn.body.verificationHash));
    assert.equal(htmlRes.text.includes('<script>'), false);
    assert.equal(htmlRes.text.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);

    const csvRes = await requestRaw(srv.baseUrl, '/api/raporlar/isg-uygunluk.csv', tokAdmin);
    assert.equal(csvRes.status, 200);
    assert.deepEqual([...csvRes.buf.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.match(csvRes.text, /'=CMD\('calc'\) Batı Saha/);
    assert.equal((await requestRaw(srv.baseUrl, '/api/raporlar/isg-uygunluk.csv?verdict=SAHA_GIRIS_ENGELLI', tokAdmin)).headers.get('x-export-count'), '2');
  });

  it('2) Tarih-Saat Şoför Zimmet Kesinliği: Sabah A, Öğleden Sonra B, 13:15 Zimmet Boşluğu, Gece Yarısı & 422 Takvim Kalkanı', async () => {
    const mMorning = await requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokAdmin, body: { plaka: '6-isg-202', ihlalTarihSaat: '2026-11-18T11:15', referansNo: 'EGM-1115', tutar: '1506,50' } });
    assert.equal(mMorning.status, 200);
    assert.deepEqual([mMorning.body.matchStatus, mMorning.body.driverId, mMorning.body.handoverInspectionId, mMorning.body.tutar], ['MATCHED', drvA.user_id, inspMorningId, 1506.5]);

    const mAfternoon = await requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokAdmin, body: { plaka: '06 ISG 202', ihlalTarihSaat: '18.11.2026 15:40', referansNo: 'HGS-1540' } });
    assert.deepEqual([mAfternoon.body.matchStatus, mAfternoon.body.driverId], ['MATCHED', drvB.user_id]);

    const mGap = await requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokAdmin, body: { plaka: '06 ISG 202', ihlalTarihSaat: '2026-11-18 13:15' } });
    assert.deepEqual([mGap.body.matchStatus, mGap.body.driverId, mGap.body.nearestPriorCustody.driverId, mGap.body.nearestNextCustody.driverId], ['UNASSIGNED_AT_TIMESTAMP', null, drvA.user_id, drvB.user_id]);

    const mMidnight = await requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokAdmin, body: { plaka: '35 ISG 303', ihlalTarihSaat: '19.11.2026 00:15' } });
    assert.deepEqual([mMidnight.body.matchStatus, mMidnight.body.driverId], ['MATCHED', drvA.user_id]);

    for (const badTs of ['2026-02-29 10:00', '31.04.2026 09:30', '2026-11-18 25:99']) {
      const bad = await requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokAdmin, body: { plaka: '06 ISG 202', ihlalTarihSaat: badTs } });
      assert.equal(bad.status, 422);
      assert.equal(bad.body.code, 'INVALID_VIOLATION_TIMESTAMP');
    }
  });

  it('3) Toplu CSV Sorgu, Kiracı/RBAC Duvarı, !hasFinanceAccess Maskesi, 500 Satır Sınırı ve KVKK Anonimlik Kalkanı', async () => {
    const bulkCsv = ['Plaka;İhlal Tarihi;Saat;Tutanak No;Tutar', '6 isg 202;17.11.2026;14:20;=CMD(1);2.100,00', '06 ISG 202;18.11.2026;13:15;GAP-01;900,00', '34 ORGB 999;18.11.2026;10:00;TENANT-B;500,00', '06 ISG 202;29.02.2026;10:00;BAD-FEB;300,00'].join('\n');
    const bulkRes = await requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokNoFin, body: { csvText: bulkCsv } });
    assert.equal(bulkRes.status, 200);
    assert.deepEqual(bulkRes.body.summary, { total: 4, matched: 1, unassigned: 1, vehicleNotFound: 1, invalid: 1 });
    const [rKvkk, rGap, rOtherOrg, rBadDate] = bulkRes.body.results;
    assert.deepEqual([rKvkk.matchStatus, rKvkk.kvkkAnonymized, rKvkk.driverName, rKvkk.referansNo, rKvkk.tutar, rKvkk.financeMasked], ['MATCHED', true, `KVKK Anonimleştirilmiş Kullanıcı (#${drvAnon.user_id})`, "'=CMD(1)", null, true]);
    assert.equal(JSON.stringify(bulkRes.body).includes('@anon.truss.local'), false);
    assert.deepEqual([rGap.matchStatus, rOtherOrg.matchStatus, rBadDate.matchStatus], ['UNASSIGNED_AT_TIMESTAMP', 'VEHICLE_NOT_FOUND', 'INVALID_TIMESTAMP']);

    const singleOther = await requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokAdmin, body: { plaka: '34 ORGB 999', ihlalTarihSaat: '2026-11-18T10:00' } });
    assert.deepEqual([singleOther.status, singleOther.body.code], [404, 'VEHICLE_NOT_FOUND']);

    const overLimit = ['Plaka;İhlal Zamanı', ...Array.from({ length: 501 }, () => '06 ISG 202;2026-11-18 11:00')].join('\n');
    const limRes = await requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokAdmin, body: { csvText: overLimit } });
    assert.deepEqual([limRes.status, limRes.body.code], [422, 'CUSTODY_QUERY_LIMIT_EXCEEDED']);
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/zimmet-sorgu', { method: 'POST', token: tokDrvA, body: { plaka: '34 ISG 101', ihlalTarihSaat: '2026-11-18T10:00' } })).status, 403);
    assert.equal((await requestRaw(srv.baseUrl, '/api/raporlar/isg-uygunluk.csv', tokDrvA)).status, 403);
  });

  it('4) Üçlü Mühendislik Bütçesi: op <= 188.5 KB (leaks=0), yeni dosyalar <= 225L ve UI seçicileri', async () => {
    const gateMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href);
    const distDir = path.join(ROOT_DIR, 'Frontend', 'dist');
    if (fs.existsSync(path.join(distDir, 'assets'))) {
      const chunkAudit = gateMod.auditDistChunks(distDir);
      assert.equal(chunkAudit.violations.length, 0);
      assert.ok(chunkAudit.maxOperationalChunkKb <= 188.5, `op bütçesi aşıldı: ${chunkAudit.maxOperationalChunkKb} KB`);
    }

    for (const [rel, cap] of [
      ['Backend/services/isgComplianceService.js', 215],
      ['Backend/services/isgExportFormatter.js', 145],
      ['Backend/services/custodyLookupService.js', 215],
      ['Backend/controllers/isgCustodyController.js', 125],
      ['Frontend/src/dashboard/components/drawers/custodyIsgClient.js', 225],
      ['Frontend/src/dashboard/components/dossier/IsgComplianceDrawer.jsx', 185],
      ['Frontend/src/dashboard/components/drawers/CustodyLookupDrawer.jsx', 195],
      ['Backend/tests/evre9-b2b-p2-isg-custody.test.js', 225],
      ['Frontend/src/services/api.js', 160],
    ]) {
      const lines = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(lines <= cap, `${rel} satır tavanı aşıldı: ${lines} > ${cap}`);
    }

    assert.match(fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/views/dossier/DossierHead.jsx'), 'utf8'), /data-testid="dossier-isg-trigger"/);
    assert.match(fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/dossier/IsgComplianceDrawer.jsx'), 'utf8'), /data-testid="isg-download-html"/);
    const ovw = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/views/Overview.jsx'), 'utf8');
    assert.match(ovw, /data-testid="reports-isg-csv-btn"/);
    assert.match(ovw, /data-testid="reports-custody-lookup-btn"/);
    assert.match(fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/CustodyLookupDrawer.jsx'), 'utf8'), /data-testid="custody-export-csv"/);
  });
});
