const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

describe('EVRE 2 — PAKET 2 (E2-P2): ADD-05 + ADD-06 + ADD-08 [OPUS-02] PG16 Süiti', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let orgA, orgB, adminA, fmNoFinA, drvAssignedA, adminB;
  let tokAdminA, tokFmNoFinA, tokDrvAssignedA, tokAdminB;
  let kmAracId, smhAracId, kmFuelId, kmBelgeId;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-e2p2-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    orgA = await createTestOrg('e2p2A');
    orgB = await createTestOrg('e2p2B');

    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'e2p2AdmA' });
    fmNoFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'e2p2FmNoFin', yetkiler: { envanter: true, yakit: true, bakim: true, finans: false } });
    drvAssignedA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e2p2DrvAsg', yetkiler: { yakit: true, finans: false } });
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'e2p2AdmB' });

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmNoFinA = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
    tokDrvAssignedA = (await loginUser(srv.baseUrl, drvAssignedA.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;

    const kmRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '34 E2P2 101', kategori: 'Çekici', marka: 'Mercedes-Benz', model: 'Actros 1851', yil: 2025, sayac_tipi: 'KM', guncel_km: 50000, depo_kapasitesi_l: 400, hedef_tuketim: 30 },
    });
    const smhRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '06 E2P2 601', kategori: 'İş Makinesi', marka: 'CAT', model: '336 Next Gen', yil: 2024, sayac_tipi: 'SMH', guncel_calisma_saati: 6420.0, depo_kapasitesi_l: 500, hedef_tuketim: 18 },
    });
    kmAracId = kmRes.body.arac.arac_id;
    smhAracId = smhRes.body.arac.arac_id;

    await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokAdminA, body: { arac_id: smhAracId, sofor_user_id: drvAssignedA.user_id },
    });
  });

  after(async () => {
    if (prevVaultDir === undefined) delete process.env.DOC_VAULT_LOCAL_DIR;
    else process.env.DOC_VAULT_LOCAL_DIR = prevVaultDir;
    if (tmpVaultDir && fs.existsSync(tmpVaultDir)) fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) ADD-05: KM ve SMH (6428.5 ondalık saat) POST /api/yakitlar, sayaç senkronu, 422 geri sarma ve varlik_tipi=yakit kasa bağlama', async () => {
    const today = bugunTR();
    const d1 = gunEkleTR(today, -5);

    const kmCreate = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: kmAracId, tarih: d1, litre: 110.5, tutar: 4972.5, km: 50350, istasyon: 'Opet Gebze İstasyonu', fatura_no: 'FTR-E2P2-01' },
    });
    assert.equal(kmCreate.status, 201);
    assert.equal(Number(kmCreate.body.id), Number(kmCreate.body.yakit.yakit_id));
    kmFuelId = Number(kmCreate.body.id);

    const kmVeh = (await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [kmAracId])).rows[0];
    assert.equal(Number(kmVeh.guncel_km), 50350);
    const kmMeter = await pool.query("SELECT sayac_degeri FROM sayac_okumalari WHERE arac_id = $1 AND kaynak = 'YAKIT'", [kmAracId]);
    assert.equal(kmMeter.rowCount, 1);
    assert.equal(Number(kmMeter.rows[0].sayac_degeri), 50350);

    const smhCreate = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokDrvAssignedA,
      body: { arac_id: smhAracId, tarih: today, litre: 145, tutar: 6525, km: 6428.5, istasyon: 'Saha Mobil Tanker #2' },
    });
    assert.equal(smhCreate.status, 201);
    const smhVeh = (await pool.query('SELECT guncel_km, guncel_calisma_saati FROM araclar WHERE arac_id = $1', [smhAracId])).rows[0];
    assert.equal(Number(smhVeh.guncel_calisma_saati), 6428.5);
    assert.equal(Number(smhVeh.guncel_km), 0);

    const rewSmh = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokDrvAssignedA,
      body: { arac_id: smhAracId, tarih: today, litre: 30, tutar: 1350, km: 6422.0 },
    });
    assert.equal(rewSmh.status, 422);
    assert.equal(rewSmh.body.code, 'SAYAC_KRONOLOJI_IHLALI');

    const pdfBytes = Buffer.from('%PDF-1.4\ne2p2-fuel-receipt\n%%EOF\n');
    const pre = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: kmAracId, varlik_tipi: 'yakit', varlik_id: kmFuelId, orijinal_ad: 'yakit-fisi-01.pdf', mime_tipi: 'application/pdf', boyut_bayt: pdfBytes.byteLength },
    });
    assert.equal(pre.status, 201);
    kmBelgeId = pre.body.belge_id;
    assert.equal((await fetch(pre.body.yukleme.url, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: pdfBytes })).status, 200);
    const bound = await requestJson(srv.baseUrl, `/api/belgeler/${kmBelgeId}/bagla`, {
      method: 'POST', token: tokAdminA, body: { varlik_tipi: 'yakit', varlik_id: kmFuelId },
    });
    assert.equal(bound.status, 200);

    const acc = await requestJson(srv.baseUrl, `/api/belgeler/${kmBelgeId}/erisim?indir=1`, { token: tokAdminA });
    assert.equal(acc.status, 200);
    assert.deepEqual(Buffer.from(await (await fetch(acc.body.erisim_url)).arrayBuffer()), pdfBytes);
  });

  it('2) ADD-06: PUT !hasFinanceAccess maliyet koruma zırhı + DELETE bağlı fiş 409 ve acik anomali atomik temizlik', async () => {
    const today = bugunTR();
    const d1 = gunEkleTR(today, -5);
    const d2 = gunEkleTR(today, -3);

    const noFinUpd = await requestJson(srv.baseUrl, `/api/yakitlar/${kmFuelId}`, {
      method: 'PUT', token: tokFmNoFinA,
      body: { arac_id: kmAracId, tarih: d1, litre: 114.0, tutar: 1, km: 50400, istasyon: 'Shell Gebze Güncel', fatura_no: 'SAHTE-FTR' },
    });
    assert.equal(noFinUpd.status, 200);
    assert.equal(noFinUpd.body.yakit.tutar, null);
    assert.equal(noFinUpd.body.yakit.fatura_no, null);

    const dbFuel = (await pool.query('SELECT litre, tutar, km, fatura_no, notlar FROM yakitlar WHERE yakit_id = $1', [kmFuelId])).rows[0];
    assert.equal(Number(dbFuel.litre), 114);
    assert.equal(Number(dbFuel.tutar), 4972.5);
    assert.equal(dbFuel.fatura_no, 'FTR-E2P2-01');
    assert.equal((await pool.query("SELECT COUNT(*)::int AS c FROM belge_kasasi WHERE varlik_tipi = 'yakit' AND varlik_id = $1 AND durum = 'aktif'", [kmFuelId])).rows[0].c, 1);
    assert.equal(Number((await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [kmAracId])).rows[0].guncel_km), 50400);

    // Aktif kasa fişi bağlıyken DELETE -> 409 FUEL_HAS_LINKED_RECORDS
    const blockedByDoc = await requestJson(srv.baseUrl, `/api/yakitlar/${kmFuelId}`, { method: 'DELETE', token: tokAdminA });
    assert.equal(blockedByDoc.status, 409);
    assert.equal(blockedByDoc.body.code, 'FUEL_HAS_LINKED_RECORDS');

    // Otomatik türev 'acik' anomalisi olan hatalı yakıt fişi kilitlenmeden atomik silinmeli + sayaç senkronlanmalı
    const mistakePost = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: kmAracId, tarih: d2, litre: 460, tutar: 20700, km: 50900, istasyon: 'Hatalı Dolum' },
    });
    assert.equal(mistakePost.status, 201);
    const mistakeId = mistakePost.body.id;
    assert.ok(mistakePost.body.anomaliler.length >= 1);
    assert.equal(Number((await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [kmAracId])).rows[0].guncel_km), 50900);

    const delMistake = await requestJson(srv.baseUrl, `/api/yakitlar/${mistakeId}`, { method: 'DELETE', token: tokAdminA });
    assert.equal(delMistake.status, 200);
    assert.equal((await pool.query('SELECT 1 FROM yakitlar WHERE yakit_id = $1', [mistakeId])).rowCount, 0);
    assert.equal((await pool.query('SELECT 1 FROM yakit_anomalileri WHERE yakit_id = $1', [mistakeId])).rowCount, 0);
    assert.equal((await pool.query("SELECT 1 FROM sayac_okumalari WHERE arac_id = $1 AND sayac_degeri = 50900", [kmAracId])).rowCount, 0);
    assert.equal(Number((await pool.query('SELECT guncel_km FROM araclar WHERE arac_id = $1', [kmAracId])).rows[0].guncel_km), 50400);

    const audDel = await pool.query("SELECT org_id FROM denetim_kayitlari WHERE varlik_tipi = 'yakit' AND varlik_id = $1 AND eylem = 'YAKIT_SILINDI'", [mistakeId]);
    assert.equal(audDel.rowCount, 1);
    assert.equal(audDel.rows[0].org_id, orgA.org_id);
  });

  it('3) ADD-08 (OPUS-02): 90G TARA RBAC/denetim + PATCH incelendi/yoksayildi + inceleme_notu kalıcılığı ve yeniden taramada ezilmeme', async () => {
    resetAllRateLimiters();
    const today = bugunTR();
    const dRecent = gunEkleTR(today, -1);

    const spikePost = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: kmAracId, tarih: dRecent, litre: 455, tutar: 20475, km: 50400, istasyon: 'Anomali Test İstasyonu' },
    });
    assert.equal(spikePost.status, 201);
    const spikeFuelId = spikePost.body.id;

    // RBAC: finans:false ve DRIVER -> 403
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokFmNoFinA })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokDrvAssignedA })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/anomaliler?durum=tumu', { token: tokFmNoFinA })).status, 403);

    const scanRes = await requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokAdminA });
    assert.equal(scanRes.status, 200);
    assert.ok(scanRes.body.taranan_kayit >= 2);

    const audScan = await pool.query("SELECT org_id FROM denetim_kayitlari WHERE org_id = $1 AND eylem = 'ANOMALI_TARAMASI'", [orgA.org_id]);
    assert.ok(audScan.rowCount >= 1);

    const listOpen = await requestJson(srv.baseUrl, `/api/yakitlar/anomaliler?durum=acik&arac_id=${kmAracId}`, { token: tokAdminA });
    assert.equal(listOpen.status, 200);
    assert.ok(listOpen.body.anomaliler.length >= 2);
    const [anom1, anom2] = listOpen.body.anomaliler;

    assert.equal((await requestJson(srv.baseUrl, `/api/yakitlar/anomaliler/${anom1.anomali_id}`, {
      method: 'PATCH', token: tokFmNoFinA, body: { durum: 'incelendi', inceleme_notu: 'Yetkisiz deneme' },
    })).status, 403);
    assert.equal((await requestJson(srv.baseUrl, `/api/yakitlar/anomaliler/${anom1.anomali_id}`, {
      method: 'PATCH', token: tokAdminB, body: { durum: 'incelendi', inceleme_notu: 'Capraz kiraci' },
    })).status, 404);

    const rev1 = await requestJson(srv.baseUrl, `/api/yakitlar/anomaliler/${anom1.anomali_id}`, {
      method: 'PATCH', token: tokAdminA, body: { durum: 'incelendi', inceleme_notu: '  Saha rampa yükü doğrulandı  ' },
    });
    assert.equal(rev1.status, 200);
    assert.equal(rev1.body.anomali.durum, 'incelendi');
    assert.equal(rev1.body.anomali.inceleme_notu, 'Saha rampa yükü doğrulandı');
    assert.equal(rev1.body.anomali.inceleyen_user_id, adminA.user_id);

    const rev2 = await requestJson(srv.baseUrl, `/api/yakitlar/anomaliler/${anom2.anomali_id}`, {
      method: 'PATCH', token: tokAdminA, body: { durum: 'yoksayildi', inceleme_notu: 'Pompa kalibrasyon testi yoksayıldı' },
    });
    assert.equal(rev2.status, 200);
    assert.equal(rev2.body.anomali.durum, 'yoksayildi');

    // Denetlenmiş anomalisi olan yakıt kaydı DELETE -> 409 FUEL_HAS_LINKED_RECORDS
    const blockedByAnom = await requestJson(srv.baseUrl, `/api/yakitlar/${spikeFuelId}`, { method: 'DELETE', token: tokAdminA });
    assert.equal(blockedByAnom.status, 409);
    assert.equal(blockedByAnom.body.code, 'FUEL_HAS_LINKED_RECORDS');

    // Yeniden 90G TARA mevcut incelendi / yoksayildi kararlarını ezmemeli
    resetAllRateLimiters();
    const rescan = await requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokAdminA });
    assert.equal(rescan.status, 200);
    assert.equal(rescan.body.yeni_anomali, 0);

    const listAll = await requestJson(srv.baseUrl, `/api/yakitlar/anomaliler?durum=tumu&arac_id=${kmAracId}`, { token: tokAdminA });
    const check1 = listAll.body.anomaliler.find((x) => x.anomali_id === anom1.anomali_id);
    const check2 = listAll.body.anomaliler.find((x) => x.anomali_id === anom2.anomali_id);
    assert.equal(check1.durum, 'incelendi');
    assert.equal(check1.inceleme_notu, 'Saha rampa yükü doğrulandı');
    assert.equal(check2.durum, 'yoksayildi');
    assert.equal(check2.inceleme_notu, 'Pompa kalibrasyon testi yoksayıldı');
  });
});
