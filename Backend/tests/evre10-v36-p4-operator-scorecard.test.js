const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const { setTenantReadOnlyState, invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser, loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

async function requestRaw(baseUrl, reqPath, token) {
  const res = await fetch(`${baseUrl}${reqPath}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, buf, text: buf.toString('utf8') };
}

describe('EVRE 10 — V3.6-P4: Normalize Operatör Verimlilik ve Zimmet Disiplin Karnesi', () => {
  let srv, beforeSnap, org, adm, drvExpert, drvRisk, drvIdle, drvAnon;
  let tokAdm, tokFinMaskedFm, tokRestFm, tokDrvExpert;

  before(async () => {
    invalidateTenantReadOnlyCache();
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();
    const today = bugunTR(), dAgo20 = gunEkleTR(today, -20), dAgo10 = gunEkleTR(today, -10), dAgo5 = gunEkleTR(today, -5), dValid = gunEkleTR(today, 180);
    org = await createTestOrg('v36p4');

    adm = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'p4Adm' });
    const finMaskedFm = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'p4NoFin', yetkiler: { finans: false, ekip: true, zimmet: true, envanter: true, yakit: true, bakim: true } });
    const restFm = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'p4RestFm', yetkiler: { finans: false, ekip: false, zimmet: false, envanter: false, yakit: false, bakim: false } });
    drvExpert = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'p4Expert', yetkiler: { yakit: true } });
    drvRisk = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'p4Risk', yetkiler: { yakit: true } });
    drvIdle = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'p4Idle', yetkiler: { yakit: true } });
    drvAnon = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'p4Anon', yetkiler: { yakit: false } });

    tokAdm = (await loginUser(srv.baseUrl, adm.email)).body.token;
    tokFinMaskedFm = (await loginUser(srv.baseUrl, finMaskedFm.email)).body.token;
    tokRestFm = (await loginUser(srv.baseUrl, restFm.email)).body.token;
    tokDrvExpert = (await loginUser(srv.baseUrl, drvExpert.email)).body.token;

    await pool.query(
      `UPDATE users SET ad_soyad = $2, email = $3, aktif_mi = FALSE, token_version = token_version + 1 WHERE user_id = $1`,
      [drvAnon.user_id, `Anonim Kullanıcı #${drvAnon.user_id}`, `deleted.${drvAnon.user_id}@anon.truss.local`]
    );

    const vIns = await pool.query(
      `INSERT INTO araclar (plaka, kategori, marka, model, yil, sayac_tipi, guncel_km, guncel_calisma_saati, hedef_tuketim, muayene_tarihi, sigorta_tarihi, kasko_tarihi, arsivlendi_mi, org_id)
       VALUES ('06 OPR 401', 'İş Makinesi', 'CAT', '336', 2024, 'SMH', 0, 520, 20.0, $2, $2, $2, FALSE, $1),
              ('34 OPR 402', 'Otomobil', 'Renault', 'Megane', 2024, 'KM', 20500, 0, 8.0, $2, $2, $2, FALSE, $1),
              ('35 OPR 403', 'Kamyonet', 'Ford', 'Transit', 2024, 'KM', 10200, 0, 10.0, $2, $2, $2, FALSE, $1)
       RETURNING arac_id`,
      [org.org_id, dValid]
    );
    const [vSmh, vKm, vAnon] = vIns.rows.map((r) => r.arac_id);

    const asgIns = await pool.query(
      `INSERT INTO arac_sofor_atamalari (arac_id, sofor_user_id, atanma_tarihi, teslim_tarihi, aktif)
       VALUES ($1, $4, ($7::text || ' 08:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul', NULL, TRUE),
              ($2, $5, ($7::text || ' 08:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul', NULL, TRUE),
              ($3, $6, ($7::text || ' 08:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul', ($8::text || ' 18:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul', FALSE)
       RETURNING atama_id`,
      [vSmh, vKm, vAnon, drvExpert.user_id, drvRisk.user_id, drvAnon.user_id, dAgo20, dAgo5]
    );
    const [asgExpert, , asgAnon] = asgIns.rows.map((r) => r.atama_id);

    const fuelIns = await pool.query(
      `INSERT INTO yakitlar (arac_id, tarih, litre, tutar, km, olusturan_user_id)
       VALUES ($1, $4::date, 180, 7200, 500, $6), ($1, $5::date, 380, 15200, 520, $6),
              ($2, $4::date, 45, 1800, 20000, $6), ($2, $5::date, 60, 2400, 20500, $6),
              ($3, $4::date, 50, 2000, 10000, $6), ($3, $5::date, 20, 800, 10200, $6)
       RETURNING yakit_id`,
      [vSmh, vKm, vAnon, dAgo10, dAgo5, adm.user_id]
    );
    const [, fSmh2, , fKm2] = fuelIns.rows.map((r) => r.yakit_id);

    await pool.query(
      `INSERT INTO yakit_anomalileri (org_id, arac_id, yakit_id, tip, seviye, olculen_deger, beklenen_esik, aciklama, durum)
       VALUES ($1, $2, $4, 'birim_fiyat_sapma', 'kritik', 40, 35, 'Yanlış alarm sensör kayması', 'yoksayildi'),
              ($1, $3, $5, 'yuksek_tuketim', 'kritik', 12, 8, 'Hedef tüketim %50 aşıldı', 'acik')`,
      [org.org_id, vSmh, vKm, fSmh2, fKm2]
    );

    await pool.query(
      `INSERT INTO zimmet_muayeneleri (org_id, atama_id, arac_id, sofor_user_id, yapan_user_id, muayene_tipi, muayene_tarihi, sayac_degeri, genel_sonuc, aydinlatma_durumu)
       VALUES ($1, $2, $4, $6, $6, 'TESLIM_ALMA', $8::date, 500, 'KUSURLU', 'KUSURLU'),
              ($1, $3, $5, $7, $7, 'TESLIM_ALMA', $8::date, 10000, 'TEMIZ', 'OK'),
              ($1, $3, $5, $7, $7, 'TESLIM_ETME', $9::date, 10200, 'TEMIZ', 'OK')`,
      [org.org_id, asgExpert, asgAnon, vSmh, vAnon, drvExpert.user_id, drvAnon.user_id, dAgo20, dAgo5]
    );

    await pool.query(
      `INSERT INTO is_emirleri (org_id, arac_id, acan_user_id, baslik, kategori, durum, olusturma_tarihi)
       VALUES ($1, $2, $4, 'Hidrolik hortum terlemesi', 'ariza', 'acik', ($6::text || ' 12:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul'),
              ($1, $3, $5, 'Sağ ön çamurluk çarpma hasarı', 'hasar', 'acik', ($6::text || ' 12:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul')`,
      [org.org_id, vSmh, vKm, drvExpert.user_id, adm.user_id, dAgo5]
    );
  });

  after(async () => {
    resetAllRateLimiters();
    stopAllRateLimiterCleanups();
    if (srv) await srv.close();
    if (org?.org_id) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const aracIds = (await client.query('SELECT arac_id FROM araclar WHERE org_id = $1', [org.org_id])).rows.map((r) => r.arac_id);
        for (const [sql, p] of [
          ['DELETE FROM belge_kasasi WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM yakit_anomalileri WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM zimmet_muayeneleri WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM arac_sofor_atamalari WHERE arac_id = ANY($1::int[])', [aracIds]],
          ['DELETE FROM yakitlar WHERE arac_id = ANY($1::int[])', [aracIds]],
          ['DELETE FROM bakimlar WHERE arac_id = ANY($1::int[])', [aracIds]],
          ['DELETE FROM is_emirleri WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM sayac_okumalari WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM parca_takip WHERE arac_id = ANY($1::int[])', [aracIds]],
          ['DELETE FROM bildirim_olaylari WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
          ['DELETE FROM denetim_kayitlari WHERE org_id = $1', [org.org_id]],
          ['DELETE FROM araclar WHERE org_id = $1', [org.org_id]],
          ['DELETE FROM users WHERE org_id = $1', [org.org_id]],
          ['DELETE FROM organizations WHERE org_id = $1', [org.org_id]],
        ]) await client.query(sql, p);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => null);
        throw err;
      } finally { client.release(); }
    }
    invalidateTenantReadOnlyCache();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) Araç-Normalize KM vs SMH Ayrımı, yoksayildi Muafiyeti, Dürüst Kusur & MODEL 1 YETERSIZ_VERI', async () => {
    const r = await requestJson(srv.baseUrl, '/api/raporlar/operator-karnesi?gun=90', { token: tokAdm });
    assert.deepEqual([r.status, r.body.selfOnly, r.body.financeMasked, r.body.operators.length], [200, false, false, 4]);
    const byId = new Map(r.body.operators.map((o) => [o.userId, o]));
    const exp = byId.get(drvExpert.user_id), risk = byId.get(drvRisk.user_id), idle = byId.get(drvIdle.user_id);

    assert.ok(exp.overallScore >= 90 && exp.grade === 'UZMAN', `drvExpert puanı düşük: ${exp.overallScore}`);
    assert.deepEqual([exp.smhPool.avgLPerHour, exp.smhPool.avgDeviationPct, exp.kmPool.avgL100Km], [19, -5, null]);
    assert.deepEqual([exp.ignoredAnomalyCount, exp.activeAnomalyCount, exp.reportedDefectInspections, exp.damageWoCount], [1, 0, 1, 0]);

    assert.ok(risk.overallScore < 60 && risk.grade === 'RISKLI', `drvRisk yüksek puan: ${risk.overallScore}`);
    assert.deepEqual([risk.kmPool.avgL100Km, risk.kmPool.avgDeviationPct, risk.smhPool.avgLPerHour], [12, 50, null]);
    assert.deepEqual([risk.activeAnomalyCount, risk.completedInspections, risk.expectedInspections, risk.damageWoCount], [1, 0, 1, 1]);
    assert.deepEqual([idle.overallScore, idle.grade, r.body.operators[3].userId], [null, 'YETERSIZ_VERI', drvIdle.user_id]);
  });

  it('2) DRIVER Öz-Karne İzolasyonu, Başka Şoför 403, Kısıtlı FM 403 & CSV 403 Kilidi', async () => {
    const selfRes = await requestJson(srv.baseUrl, '/api/raporlar/operator-karnesi', { token: tokDrvExpert });
    assert.deepEqual([selfRes.status, selfRes.body.selfOnly, selfRes.body.operators.length, selfRes.body.operators[0].userId], [200, true, 1, drvExpert.user_id]);
    assert.equal((await requestJson(srv.baseUrl, `/api/raporlar/operator-karnesi?userId=${drvRisk.user_id}`, { token: tokDrvExpert })).status, 403);
    assert.equal((await requestRaw(srv.baseUrl, '/api/raporlar/export/operator-karnesi.csv', tokDrvExpert)).status, 403);
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/operator-karnesi', { token: tokRestFm })).status, 403);
  });

  it('3) KVKK D-14 Anonimleştirme & MODEL 3 Finans Gizlilik Duvarı (JSON + UTF-8 BOM CSV)', async () => {
    const r = await requestJson(srv.baseUrl, '/api/raporlar/operator-karnesi?gun=90', { token: tokFinMaskedFm });
    assert.deepEqual([r.status, r.body.financeMasked, r.body.summary.totalFuelSpendTl], [200, true, null]);
    assert.equal(r.body.operators.every((o) => o.totalFuelSpendTl === null), true);
    const anonRow = r.body.operators.find((o) => o.userId === drvAnon.user_id);
    assert.deepEqual([anonRow?.name, anonRow?.kvkkAnonymized, anonRow?.email], [`KVKK Anonimleştirilmiş Kullanıcı (#${drvAnon.user_id})`, true, null]);
    assert.equal(JSON.stringify(r.body).includes('@anon.truss.local'), false);

    const csvRes = await requestRaw(srv.baseUrl, '/api/raporlar/export/operator-karnesi.csv?gun=90', tokFinMaskedFm);
    assert.deepEqual([csvRes.status, csvRes.buf[0], csvRes.buf[1], csvRes.buf[2]], [200, 0xef, 0xbb, 0xbf]);
    assert.equal(csvRes.text.includes(`KVKK Anonimleştirilmiş Kullanıcı (#${drvAnon.user_id})`) && !csvRes.text.includes('@anon.truss.local'), true);
    assert.equal(csvRes.text.includes('FİNANS KİLİTLİ') && !/22400|4200|2800|29400/.test(csvRes.text), true);
  });

  it('4) Askıdaki Kiracı GET=200, Satır Tavanları & Paket (dash-core < 184.0, op <= 188.5) Kilidi', async () => {
    await setTenantReadOnlyState({ orgId: org.org_id, suspended: true, reason: 'P4 askı testi', actorLabel: 'test' });
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/operator-karnesi', { token: tokAdm })).status, 200);
    assert.equal((await requestRaw(srv.baseUrl, '/api/raporlar/export/operator-karnesi.csv', tokAdm)).status, 200);
    await setTenantReadOnlyState({ orgId: org.org_id, suspended: false, reason: 'P4 askı kaldırıldı', actorLabel: 'test' });

    for (const [rel, cap] of [
      ['Frontend/src/dashboard/components/ShellActionHost.jsx', 95], ['Frontend/src/dashboard/components/CommandPaletteModal.jsx', 190],
      ['Frontend/src/dashboard/views/Team.jsx', 270], ['Frontend/src/dashboard/views/overview/DriverFieldCockpit.jsx', 180],
      ['Frontend/src/dashboard/Dashboard.jsx', 230], ['Frontend/src/services/api.js', 160],
      ['Backend/services/operatorScorecardMath.js', 180], ['Backend/services/operatorScorecardService.js', 200],
      ['Backend/controllers/operatorScorecardController.js', 95], ['Frontend/src/dashboard/components/drawers/operatorScorecardClient.js', 85],
      ['Frontend/src/dashboard/components/drawers/OperatorScorecardTable.jsx', 175], ['Frontend/src/dashboard/components/drawers/OperatorScorecardDrawer.jsx', 185],
      ['Backend/tests/evre10-v36-p4-operator-scorecard.test.js', 215],
    ]) {
      const l = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(l > 0 && l <= cap, `${rel} satır tavanı aşıldı: ${l} > ${cap}`);
    }

    const distDir = path.join(ROOT_DIR, 'Frontend/dist');
    if (!fs.existsSync(path.join(distDir, 'assets'))) execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'pipe' });
    const gateMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href);
    const chunkRes = gateMod.auditDistChunks(distDir);
    assert.ok(chunkRes.status === 'PASS' && chunkRes.maxOperationalChunkKb <= 188.5, `op chunk aşıldı: ${chunkRes.maxOperationalChunkKb}`);
    const dashCore = fs.readdirSync(path.join(distDir, 'assets')).find((n) => /^dash-core-[^/]+\.js$/.test(n));
    const dashCoreKb = +(fs.statSync(path.join(distDir, 'assets', dashCore)).size / 1024).toFixed(1);
    assert.ok(dashCoreKb < 184.0, `dash-core aşıldı: ${dashCoreKb} KB >= 184.0 KB`);
  });
});
