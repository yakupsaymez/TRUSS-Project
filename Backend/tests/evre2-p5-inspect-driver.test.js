const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR } = require('../utils/dateUtils');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

describe('EVRE 2 — PAKET 5 (E2-P5): 8 Kalemli Zimmet Muayene, Fotoğraf Kasası, Atomik İş Emri & RBAC', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let orgA, orgB, adminA, fmZimmetA, fmNoZimmetA, drv1A, drv2A, adminB, drvB;
  let tokAdminA, tokFmZimmetA, tokFmNoZimmetA, tokDrv1A, tokDrv2A, tokAdminB;
  let aracKmA, aracSmhA, aracKmB, atamaKmA, atamaSmhA, atamaKmB;

  const uploadAndBindZimmetPhoto = async (token, aracId, muayeneId, fileName = 'saha-hasar.jpg') => {
    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
    const pre = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token,
      body: { arac_id: aracId, varlik_tipi: 'zimmet', varlik_id: muayeneId, orijinal_ad: fileName, mime_tipi: 'image/jpeg', boyut_bayt: jpgBuf.byteLength },
    });
    if (pre.status !== 201) return { pre, putStatus: null, bind: null };
    const putRes = await fetch(pre.body.yukleme.url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: jpgBuf });
    const bind = await requestJson(srv.baseUrl, `/api/belgeler/${pre.body.belge_id}/bagla`, {
      method: 'POST', token, body: { varlik_tipi: 'zimmet', varlik_id: muayeneId },
    });
    return { pre, putStatus: putRes.status, bind };
  };

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-e2p5-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    orgA = await createTestOrg('e2p5A');
    orgB = await createTestOrg('e2p5B');

    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'p5AdmA' });
    fmZimmetA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p5FmOk', yetkiler: { zimmet: true, envanter: true, bakim: true, finans: true } });
    fmNoZimmetA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'p5FmNoZim', yetkiler: { zimmet: false, envanter: true, bakim: true, finans: false } });
    drv1A = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p5Drv1', yetkiler: { yakit: true, finans: false } });
    drv2A = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'p5Drv2', yetkiler: { yakit: false, finans: false } });
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'p5AdmB' });
    drvB = await createTestUser({ orgId: orgB.org_id, role: 'DRIVER', tag: 'p5DrvB' });

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmZimmetA = (await loginUser(srv.baseUrl, fmZimmetA.email)).body.token;
    tokFmNoZimmetA = (await loginUser(srv.baseUrl, fmNoZimmetA.email)).body.token;
    tokDrv1A = (await loginUser(srv.baseUrl, drv1A.email)).body.token;
    tokDrv2A = (await loginUser(srv.baseUrl, drv2A.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;

    aracKmA = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '34 E2P5 101', marka: 'Mercedes-Benz', model: 'Actros', yil: 2024, guncel_km: 42000, sayac_tipi: 'KM' },
    })).body.arac.arac_id;

    aracSmhA = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '06 E2P5 601', kategori: 'İş Makinesi', marka: 'CAT', model: '336', yil: 2024, guncel_calisma_saati: 410.2, sayac_tipi: 'SMH' },
    })).body.arac.arac_id;

    aracKmB = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminB,
      body: { plaka: '16 E2P5 801', marka: 'Volvo', model: 'FH', yil: 2024, guncel_km: 15000, sayac_tipi: 'KM' },
    })).body.arac.arac_id;

    atamaKmA = (await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokFmZimmetA, body: { arac_id: aracKmA, sofor_user_id: drv1A.user_id },
    })).body.assignment.atama_id;

    atamaSmhA = (await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokFmZimmetA, body: { arac_id: aracSmhA, sofor_user_id: drv2A.user_id },
    })).body.assignment.atama_id;

    atamaKmB = (await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokAdminB, body: { arac_id: aracKmB, sofor_user_id: drvB.user_id },
    })).body.assignment.atama_id;
  });

  after(async () => {
    resetAllRateLimiters();
    stopAllRateLimiterCleanups();
    if (prevVaultDir === undefined) delete process.env.DOC_VAULT_LOCAL_DIR;
    else process.env.DOC_VAULT_LOCAL_DIR = prevVaultDir;
    if (tmpVaultDir && fs.existsSync(tmpVaultDir)) fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) ADD-13: 8 kalem doğrulama (422), SMH/KM sayaç kronolojisi (422) ve kalemler+durum_gecmisi atomik iş emri + denetim kaydı', async () => {
    const today = bugunTR();

    // Geçersiz kontrol kalemi ve geçersiz muayene türü -> 422
    const badItem = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmA}/muayeneler`, {
      method: 'POST', token: tokDrv1A,
      body: { muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: today, sayac_degeri: 42100, fren_durumu: 'BOZUK_ENUM' },
    });
    assert.equal(badItem.status, 422);
    assert.equal(badItem.body.code, 'INVALID_INSPECTION_ITEM');

    const badType = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmA}/muayeneler`, {
      method: 'POST', token: tokDrv1A,
      body: { muayene_tipi: 'GECERSIZ_TUR', muayene_tarihi: today, sayac_degeri: 42100 },
    });
    assert.equal(badType.status, 422);
    assert.equal(badType.body.code, 'INVALID_INSPECTION_TYPE');

    // Geri sarılmış sayaç -> 422 SAYAC_KRONOLOJI_IHLALI
    const rewKm = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmA}/muayeneler`, {
      method: 'POST', token: tokDrv1A,
      body: { muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: today, sayac_degeri: 41950 },
    });
    assert.equal(rewKm.status, 422);
    assert.equal(rewKm.body.code, 'SAYAC_KRONOLOJI_IHLALI');

    // DRIVER 8 kalemli kusurlu muayene (otomatik_is_emri: true) -> 201 + atomik iş emri (kalemler & durum_gecmisi dolu) + sayaç + denetim
    const okKm = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmA}/muayeneler`, {
      method: 'POST', token: tokDrv1A,
      body: {
        muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: today, sayac_degeri: 42350,
        lastik_durumu: 'KUSURLU', fren_durumu: 'KRITIK', aydinlatma_durumu: 'OK', sivi_sizinti_durumu: 'OK',
        kaporta_cam_durumu: 'OK', guvenlik_ekipman_durumu: 'OK', evrak_ruhsat_durumu: 'OK', kabin_temizlik_durumu: 'OK',
        notlar: 'Sol ön lastik diş derinliği sınırda, fren balata ikazı yanıyor', otomatik_is_emri: true,
      },
    });
    assert.equal(okKm.status, 201);
    assert.ok(okKm.body.muayene_id > 0);
    assert.equal(okKm.body.muayene.genel_sonuc, 'KRITIK');
    assert.ok(okKm.body.is_emri?.is_emri_id > 0);
    assert.equal(okKm.body.is_emri.oncelik, 'kritik');
    assert.equal(okKm.body.is_emri.kalemler.length, 2);
    assert.equal(okKm.body.is_emri.durum_gecmisi.length, 1);

    // PG16 doğrulaması: araclar.guncel_km, sayac_okumalari ve org_id NOT NULL denetim_kayitlari
    const pgCheck = (await pool.query(
      `SELECT a.guncel_km,
              (SELECT COUNT(*)::int FROM sayac_okumalari s WHERE s.arac_id = a.arac_id AND s.kaynak = 'MUAYENE' AND s.sayac_degeri = 42350) AS meter_cnt,
              (SELECT COUNT(*)::int FROM denetim_kayitlari d WHERE d.org_id = $2 AND d.eylem = 'ZIMMET_MUAYENE_EKLENDI' AND d.varlik_id = $3) AS audit_cnt
       FROM araclar a WHERE a.arac_id = $1`,
      [aracKmA, orgA.org_id, okKm.body.muayene_id]
    )).rows[0];
    assert.equal(Number(pgCheck.guncel_km), 42350);
    assert.equal(pgCheck.meter_cnt, 1);
    assert.equal(pgCheck.audit_cnt, 1);

    // SMH ondalık saat hassasiyeti (415.7 SMH) + otomatik_is_emri: false iken iş emri açılmaz
    const okSmh = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaSmhA}/muayeneler`, {
      method: 'POST', token: tokDrv2A,
      body: {
        muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: today, sayac_degeri: 415.7,
        sivi_sizinti_durumu: 'KUSURLU', otomatik_is_emri: false,
      },
    });
    assert.equal(okSmh.status, 201);
    assert.equal(okSmh.body.muayene.sayac_degeri, 415.7);
    assert.equal(okSmh.body.is_emri, null);
    assert.equal(okSmh.body.muayene.olusmus_is_emri_id, null);
    const smhScalar = (await pool.query('SELECT guncel_calisma_saati FROM araclar WHERE arac_id = $1', [aracSmhA])).rows[0];
    assert.equal(Number(smhScalar.guncel_calisma_saati), 415.7);
  });

  it('2) OPUS-07 / ADD-13: belge_kasasi fotoğraf bağlama, GET /api/zimmetler/:id + araç listesi 8 sütun/fotoğraf metaverisi ve /erisim', async () => {
    const detBefore = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmA}`, { token: tokDrv1A });
    assert.equal(detBefore.status, 200);
    const muayeneId = detBefore.body.zimmet.teslim_alma.muayene_id;

    const up = await uploadAndBindZimmetPhoto(tokDrv1A, aracKmA, muayeneId, 'fren-balata-kanit.jpg');
    assert.equal(up.pre.status, 201);
    assert.equal(up.putStatus, 200);
    assert.ok(up.bind.status === 200 || up.bind.status === 201);
    const belgeId = up.pre.body.belge_id;

    // Hem GET /api/zimmetler/:atama_id hem GET /api/zimmetler?arac_id=X 8 kontrol sütununu ve fotoğraf metaverisini döndürür
    const detAfter = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmA}`, { token: tokFmZimmetA });
    assert.equal(detAfter.status, 200);
    const mRow = detAfter.body.zimmet.muayeneler[0];
    assert.equal(mRow.lastik_durumu, 'KUSURLU');
    assert.equal(mRow.fren_durumu, 'KRITIK');
    assert.equal(mRow.kabin_temizlik_durumu, 'OK');
    assert.equal(mRow.belgeler.length, 1);
    assert.equal(mRow.belgeler[0].orijinal_ad, 'fren-balata-kanit.jpg');

    const byVeh = await requestJson(srv.baseUrl, `/api/zimmetler?arac_id=${aracKmA}`, { token: tokFmZimmetA });
    assert.equal(byVeh.status, 200);
    assert.equal(byVeh.body.zimmetler[0].teslim_alma.foto_sayisi, 1);
    assert.equal(byVeh.body.zimmetler[0].teslim_alma.belgeler[0].belge_id, belgeId);

    // /erisim hem yükleyen DRIVER hem yetkili yönetici için 200 imzalı URL üretir
    const accDrv = await requestJson(srv.baseUrl, `/api/belgeler/${belgeId}/erisim`, { token: tokDrv1A });
    const accMgr = await requestJson(srv.baseUrl, `/api/belgeler/${belgeId}/erisim`, { token: tokFmZimmetA });
    assert.equal(accDrv.status, 200);
    assert.equal(accMgr.status, 200);
    assert.ok(String(accDrv.body.erisim_url).includes('sig='));
  });

  it('3) RBAC & Kiracı Duvarı: yabancı sürücü 403, zimmet:false FM 403, ORG-A SYSTEM_ADMIN -> ORG-B 404', async () => {
    const today = bugunTR();

    // drv2A, drv1A'nın atamasını okuyamaz ve muayene yazamaz -> 403 FORBIDDEN_ASSIGNMENT_ACCESS
    const foreignRead = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmA}`, { token: tokDrv2A });
    assert.equal(foreignRead.status, 403);
    assert.equal(foreignRead.body.code, 'FORBIDDEN_ASSIGNMENT_ACCESS');

    const foreignWrite = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmA}/muayeneler`, {
      method: 'POST', token: tokDrv2A, body: { muayene_tipi: 'TESLIM_ETME', muayene_tarihi: today, sayac_degeri: 42400 },
    });
    assert.equal(foreignWrite.status, 403);
    assert.equal(foreignWrite.body.code, 'FORBIDDEN_ASSIGNMENT_ACCESS');

    // zimmet: false FLEET_MANAGER muayene yazamaz ve zimmet fotoğrafı yükleyemez -> 403 FORBIDDEN_PERMISSION
    const noZimWrite = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmA}/muayeneler`, {
      method: 'POST', token: tokFmNoZimmetA, body: { muayene_tipi: 'TESLIM_ETME', muayene_tarihi: today, sayac_degeri: 42400 },
    });
    assert.equal(noZimWrite.status, 403);
    assert.equal(noZimWrite.body.code, 'FORBIDDEN_PERMISSION');

    const noZimAssign = await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokFmNoZimmetA, body: { arac_id: aracKmA, sofor_user_id: drv1A.user_id },
    });
    assert.equal(noZimAssign.status, 403);
    assert.equal(noZimAssign.body.code, 'FORBIDDEN_PERMISSION');

    // ORG-A SYSTEM_ADMIN yabancı ORG-B atamasına GET ve POST -> 404 ASSIGNMENT_NOT_FOUND
    const crossRead = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmB}`, { token: tokAdminA });
    assert.equal(crossRead.status, 404);

    const crossWrite = await requestJson(srv.baseUrl, `/api/zimmetler/${atamaKmB}/muayeneler`, {
      method: 'POST', token: tokAdminA, body: { muayene_tipi: 'TESLIM_ALMA', muayene_tarihi: today, sayac_degeri: 15100 },
    });
    assert.equal(crossWrite.status, 404);
  });
});
