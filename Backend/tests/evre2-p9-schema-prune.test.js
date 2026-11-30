const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR } = require('../utils/dateUtils');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const SEED_KATALOG_PATH = path.join(ROOT_DIR, 'Backend/scripts/seedKatalog.js');
const loadEsm = (rel) => import(pathToFileURL(path.join(ROOT_DIR, rel)).href);

describe('EVRE 2 — PAKET 9 (E2-P9 / E2-S7): KARAR-4 Migrasyon 014, 8 Atıl Sütun Budaması ve 241-Sütun PG16 Paritesi', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let orgA, adminA, fmNoFinA, tokAdminA, tokFmNoFinA;

  const presignAndUploadPdf = async (token, aracId, varlikTipi, filename) => {
    const bytes = Buffer.from(`%PDF-1.4\ne2p9-${varlikTipi}-${Date.now()}\n%%EOF\n`);
    const pre = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST',
      token,
      body: { arac_id: aracId, varlik_tipi: varlikTipi, orijinal_ad: filename, mime_tipi: 'application/pdf', boyut_bayt: bytes.byteLength },
    });
    assert.equal(pre.status, 201);
    const putRes = await fetch(pre.body.yukleme.url, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: bytes });
    assert.equal(putRes.status, 200);
    return { belgeId: pre.body.belge_id, nesneAnahtari: pre.body.nesne_anahtari, bytes };
  };

  before(async () => {
    await runMigrations(pool);
    execFileSync(process.execPath, [SEED_KATALOG_PATH], { cwd: ROOT_DIR, stdio: 'pipe' });
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();

    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-e2p9-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    orgA = await createTestOrg('e2p9A');
    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'p9AdmA' });
    fmNoFinA = await createTestUser({
      orgId: orgA.org_id,
      role: 'FLEET_MANAGER',
      tag: 'p9FmNoFin',
      yetkiler: { yakit: true, bakim: true, finans: false, envanter: true, zimmet: true },
    });
    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokFmNoFinA = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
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

  it('1) KARAR-4 8 sütun (PRUNE-18..21) düşürüldü, meşru sütunlar korundu ve 000..014 / 241 sütun paritesi 0-fark', async () => {
    const dropped = await pool.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (table_name, column_name) IN (
           ('araclar', 'kullanici_id'), ('araclar', 'triger_degisim_km'),
           ('ref_markalar', 'kategori_id'), ('ref_markalar', 'logo_url'),
           ('ref_arac_varyantlari', 'uretim_yili_baslangic'), ('ref_arac_varyantlari', 'uretim_yili_bitis'),
           ('bakimlar', 'belge_url'), ('yakitlar', 'belge_url')
         )`
    );
    assert.equal(dropped.rowCount, 0);

    const preserved = await pool.query(
      `SELECT table_name || '.' || column_name AS col FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (table_name, column_name) IN (
           ('araclar', 'kategori_id'), ('ref_modeller', 'kategori_id'), ('ref_kategori_marka', 'kategori_id'),
           ('ref_arac_varyantlari', 'triger_degisim_km'), ('denetim_kayitlari', 'user_id'),
           ('geri_bildirimler', 'user_id'), ('bildirim_olaylari', 'user_id')
         )`
    );
    assert.equal(preserved.rowCount, 7);

    const migRes = await runMigrations(pool);
    assert.equal(migRes.ok, true);
    assert.equal(migRes.total, 15);
    assert.equal(migRes.applied.length, 0);
    assert.equal(migRes.skipped.includes('014_evre2_prune_unused_columns'), true);

    const sealMod = await loadEsm('scripts/seal-pg-schema-diff.mjs');
    const parity = await sealMod.verifyPgSchemaParity({ rootDir: ROOT_DIR, pool });
    assert.equal(parity.status, 'PASS', parity.violations.join('; '));
    assert.equal(parity.tables, 21);
    assert.equal(parity.columns, 241);
    assert.equal(parity.constraints, 309);
    assert.equal(parity.droppedCols, 0);
    assert.equal(parity.violations.length, 0);
  });

  it('2) seedKatalog idempotensi + 4 kademeli katalog akışı + varyantlı araç oluşturma (0 undefined_column)', async () => {
    const countsBefore = (await pool.query(
      `SELECT (SELECT COUNT(*)::int FROM ref_kategoriler) AS k, (SELECT COUNT(*)::int FROM ref_markalar) AS mk,
              (SELECT COUNT(*)::int FROM ref_modeller) AS md, (SELECT COUNT(*)::int FROM ref_arac_varyantlari) AS v`
    )).rows[0];
    execFileSync(process.execPath, [SEED_KATALOG_PATH], { cwd: ROOT_DIR, stdio: 'pipe' });
    const countsAfter = (await pool.query(
      `SELECT (SELECT COUNT(*)::int FROM ref_kategoriler) AS k, (SELECT COUNT(*)::int FROM ref_markalar) AS mk,
              (SELECT COUNT(*)::int FROM ref_modeller) AS md, (SELECT COUNT(*)::int FROM ref_arac_varyantlari) AS v`
    )).rows[0];
    assert.deepEqual(countsAfter, countsBefore);

    const katRes = await requestJson(srv.baseUrl, '/api/katalog/kategoriler', { token: tokAdminA });
    assert.equal(katRes.status, 200);
    const kat = katRes.body.kategoriler.find((k) => k.slug === 'otomobil-suv-pickup') || katRes.body.kategoriler[0];
    assert.ok(kat);

    const mkRes = await requestJson(srv.baseUrl, `/api/katalog/markalar?kategori_id=${kat.kategori_id}`, { token: tokAdminA });
    assert.equal(mkRes.status, 200);
    assert.ok(mkRes.body.markalar.length >= 1);
    assert.equal('logo_url' in mkRes.body.markalar[0], false);
    assert.equal(mkRes.body.markalar[0].kategori_id, kat.kategori_id);

    const mdRes = await requestJson(srv.baseUrl, `/api/katalog/modeller?marka_id=${mkRes.body.markalar[0].marka_id}&kategori_id=${kat.kategori_id}`, { token: tokAdminA });
    assert.equal(mdRes.status, 200);
    assert.ok(mdRes.body.modeller.length >= 1);

    const varRes = await requestJson(srv.baseUrl, `/api/katalog/varyantlar?model_id=${mdRes.body.modeller[0].model_id}`, { token: tokAdminA });
    assert.equal(varRes.status, 200);
    assert.ok(varRes.body.varyantlar.length >= 1);
    const v0 = varRes.body.varyantlar[0];
    assert.equal('uretim_yili_baslangic' in v0, false);
    assert.equal('uretim_yili_bitis' in v0, false);

    const addRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST',
      token: tokAdminA,
      body: {
        plaka: '34 E2P9 101',
        kategori_id: kat.kategori_id,
        kategori: kat.ad,
        varyant_id: v0.varyant_id,
        marka: mkRes.body.markalar[0].ad,
        model: mdRes.body.modeller[0].ad,
        yil: 2025,
        guncel_km: 15000,
        sayac_tipi: 'KM',
      },
    });
    assert.equal(addRes.status, 201);
    assert.equal('kullanici_id' in addRes.body.arac, false);
    assert.equal('triger_degisim_km' in addRes.body.arac, false);

    const partsRes = await requestJson(srv.baseUrl, `/api/parcalar?arac_id=${addRes.body.arac.arac_id}`, { token: tokAdminA });
    assert.equal(partsRes.status, 200);
    assert.ok(partsRes.body.parcalar.length >= 4);
  });

  it('3) PRUNE-21 belge_url olmadan yakıt/bakım yazma ve belge_kasasi imzalı erişim + finans maskeleme', async () => {
    const today = bugunTR();
    const vRes = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '34 E2P9 202', marka: 'Mercedes-Benz', model: 'Actros', yil: 2024, guncel_km: 50000, sayac_tipi: 'KM' },
    });
    const aracId = vRes.body.arac.arac_id;

    const fuelVault = await presignAndUploadPdf(tokAdminA, aracId, 'yakit', 'yakit-fis-p9.pdf');
    const yCreate = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: aracId, tarih: today, litre: 120, tutar: 5400, km: 50250, fatura_no: 'P9-YF-01', belge_anahtari: fuelVault.nesneAnahtari },
    });
    assert.equal(yCreate.status, 201);
    assert.equal('belge_url' in yCreate.body.yakit, false);

    const maintVault = await presignAndUploadPdf(tokAdminA, aracId, 'bakim', 'bakim-fatura-p9.pdf');
    const bCreate = await requestJson(srv.baseUrl, '/api/bakimlar', {
      method: 'POST', token: tokAdminA,
      body: { arac_id: aracId, bakim_tipi: 'Periyodik Bakım', tarih: today, km: 50400, maliyet: 8900, fatura_no: 'P9-BF-01', belge_anahtari: maintVault.nesneAnahtari },
    });
    assert.equal(bCreate.status, 201);
    assert.equal('belge_url' in bCreate.body.bakim, false);

    const docsRes = await requestJson(srv.baseUrl, `/api/belgeler?arac_id=${aracId}`, { token: tokAdminA });
    assert.equal(docsRes.status, 200);
    assert.equal(docsRes.body.belgeler.length, 2);

    const accessRes = await requestJson(srv.baseUrl, `/api/belgeler/${fuelVault.belgeId}/erisim`, { token: tokAdminA });
    assert.equal(accessRes.status, 200);
    const dl = await fetch(accessRes.body.erisim_url);
    assert.equal(dl.status, 200);
    assert.equal(Buffer.from(await dl.arrayBuffer()).equals(fuelVault.bytes), true);

    const [yNoFin, bNoFin, docForbidden] = await Promise.all([
      requestJson(srv.baseUrl, `/api/yakitlar/arac/${aracId}`, { token: tokFmNoFinA }),
      requestJson(srv.baseUrl, `/api/bakimlar/arac/${aracId}`, { token: tokFmNoFinA }),
      requestJson(srv.baseUrl, `/api/belgeler/${fuelVault.belgeId}/erisim`, { token: tokFmNoFinA }),
    ]);
    assert.equal(yNoFin.body.yakitlar[0].tutar, null);
    assert.equal(yNoFin.body.yakitlar[0].fatura_no, null);
    assert.equal(bNoFin.body.bakimlar[0].maliyet, null);
    assert.equal(bNoFin.body.bakimlar[0].fatura_no, null);
    assert.equal(docForbidden.status, 403);
  });
});
