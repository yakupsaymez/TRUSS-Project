const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { resolveSafeVaultPath } = require('../utils/localVaultDriver');
const { cleanupExpiredUploadingDocs } = require('../services/docVaultCleanupService');
const { stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite, resetAllRateLimiters,
} = require('./helpers/pgTestHarness');

describe('EVRE 3 — PAKET 1 (E3-P1): Paralel 90G TARA, Son SYSTEM_ADMIN Çapraz-Uç Kilidi ve Kasa TTL/İzolasyon Süiti', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let orgA, orgB, orgKvkk, adminA, adminB, kvkkAdm1, kvkkAdm2, kvkkAdm3;
  let tokAdminA, tokAdminB, tokKvkk1, tokKvkk2, tokKvkk3;
  let aracAId;

  const presignAndPut = async (token, { arac_id, varlik_tipi = 'arac', varlik_id = null, ad = 'belge.pdf', bytes = Buffer.from('%PDF-1.4\ne3p1') }) => {
    const pre = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token, body: { arac_id, varlik_tipi, varlik_id, orijinal_ad: ad, mime_tipi: 'application/pdf', boyut_bayt: bytes.byteLength },
    });
    assert.equal(pre.status, 201);
    const put = await fetch(pre.body.yukleme.url, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: bytes });
    assert.equal(put.status, 200);
    return pre.body;
  };

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-e3p1-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    const fullPerms = { yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true };
    orgA = await createTestOrg('e3p1IsoA');
    orgB = await createTestOrg('e3p1IsoB');
    orgKvkk = await createTestOrg('e3p1Kvkk');

    adminA = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'e3iAdmA', yetkiler: fullPerms });
    adminB = await createTestUser({ orgId: orgB.org_id, role: 'SYSTEM_ADMIN', tag: 'e3iAdmB', yetkiler: fullPerms });
    kvkkAdm1 = await createTestUser({ orgId: orgKvkk.org_id, role: 'SYSTEM_ADMIN', tag: 'e3kAdm1', yetkiler: fullPerms });
    kvkkAdm2 = await createTestUser({ orgId: orgKvkk.org_id, role: 'SYSTEM_ADMIN', tag: 'e3kAdm2', yetkiler: fullPerms });

    tokAdminA = (await loginUser(srv.baseUrl, adminA.email)).body.token;
    tokAdminB = (await loginUser(srv.baseUrl, adminB.email)).body.token;
    tokKvkk1 = (await loginUser(srv.baseUrl, kvkkAdm1.email)).body.token;
    tokKvkk2 = (await loginUser(srv.baseUrl, kvkkAdm2.email)).body.token;

    aracAId = (await requestJson(srv.baseUrl, '/api/araclar/ekle', {
      method: 'POST', token: tokAdminA,
      body: { plaka: '34 E3V 101', kategori: 'Çekici', marka: 'Mercedes-Benz', model: 'Actros', yil: 2025, sayac_tipi: 'KM', guncel_km: 40000, depo_kapasitesi_l: 400, hedef_tuketim: 30 },
    })).body.arac.arac_id;

    // KVKK anonimleştirme yolunu tetiklemek için her iki SYSTEM_ADMIN'e geçmiş kaydı bağla
    await requestJson(srv.baseUrl, '/api/geri-bildirim', { method: 'POST', token: tokKvkk1, body: { kategori: 'DESTEK', baslik: 'Admin 1 Sicil', mesaj: 'KVKK geçmiş testi için kayıt #1.' } });
    await requestJson(srv.baseUrl, '/api/geri-bildirim', { method: 'POST', token: tokKvkk2, body: { kategori: 'DESTEK', baslik: 'Admin 2 Sicil', mesaj: 'KVKK geçmiş testi için kayıt #2.' } });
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

  it('1) Paralel 4x POST /api/yakitlar/anomaliler/tara idempotensi: 0 mükerrer acik satır ve incelendi/yoksayildi korunumu', async () => {
    resetAllRateLimiters();
    const today = bugunTR();
    const y1 = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokAdminA, body: { arac_id: aracAId, tarih: gunEkleTR(today, -4), litre: 480, tutar: 21600, km: 40300 },
    });
    const y2 = await requestJson(srv.baseUrl, '/api/yakitlar', {
      method: 'POST', token: tokAdminA, body: { arac_id: aracAId, tarih: gunEkleTR(today, -2), litre: 495, tutar: 22275, km: 40600 },
    });
    assert.equal(y1.status, 201);
    assert.equal(y2.status, 201);
    const a1Id = y1.body.anomaliler.find((x) => x.tip === 'depo_asimi').anomali_id;
    const a2Id = y2.body.anomaliler.find((x) => x.tip === 'depo_asimi').anomali_id;

    await requestJson(srv.baseUrl, `/api/yakitlar/anomaliler/${a1Id}`, {
      method: 'PATCH', token: tokAdminA, body: { durum: 'incelendi', inceleme_notu: 'Saha rampa yükü onaylandı' },
    });
    await requestJson(srv.baseUrl, `/api/yakitlar/anomaliler/${a2Id}`, {
      method: 'PATCH', token: tokAdminA, body: { durum: 'yoksayildi', inceleme_notu: 'Kalibrasyon testi yoksayıldı' },
    });

    // Doğrudan SQL ile henüz taranmamış 3. anomali adayı yakıt kaydı ekle
    const rawY3 = (await pool.query(
      `INSERT INTO yakitlar (arac_id, yakit_tipi, tarih, litre, tutar, km, olusturan_user_id)
       VALUES ($1, 'Dizel', $2::date, 510, 22950, 40900, $3) RETURNING yakit_id`,
      [aracAId, gunEkleTR(today, -1), adminA.user_id]
    )).rows[0].yakit_id;

    resetAllRateLimiters();
    const scans = await Promise.all(
      Array.from({ length: 4 }, () => requestJson(srv.baseUrl, '/api/yakitlar/anomaliler/tara', { method: 'POST', token: tokAdminA }))
    );
    assert.equal(scans.some((r) => r.status >= 500), false);
    assert.ok(scans.some((r) => r.status === 200));
    assert.ok(scans.every((r) => [200, 409, 429].includes(r.status)));

    const dups = await pool.query(
      `SELECT yakit_id, tip, COUNT(*)::int AS c FROM yakit_anomalileri WHERE org_id = $1 GROUP BY yakit_id, tip HAVING COUNT(*) > 1`,
      [orgA.org_id]
    );
    assert.equal(dups.rowCount, 0);
    assert.equal((await pool.query("SELECT COUNT(*)::int AS c FROM yakit_anomalileri WHERE yakit_id = $1 AND durum = 'acik'", [rawY3])).rows[0].c >= 1, true);

    const preserved = (await pool.query('SELECT anomali_id, durum, inceleme_notu FROM yakit_anomalileri WHERE anomali_id = ANY($1::int[])', [[a1Id, a2Id]])).rows;
    assert.equal(preserved.find((r) => r.anomali_id === a1Id)?.durum, 'incelendi');
    assert.equal(preserved.find((r) => r.anomali_id === a1Id)?.inceleme_notu, 'Saha rampa yükü onaylandı');
    assert.equal(preserved.find((r) => r.anomali_id === a2Id)?.durum, 'yoksayildi');
    assert.equal(preserved.find((r) => r.anomali_id === a2Id)?.inceleme_notu, 'Kalibrasyon testi yoksayıldı');
  });

  it('2) Son iki SYSTEM_ADMIN paralel deleteAccount + rol düşürme + pasife alma yarışı: aktif admin sayısı >= 1 sabit kalır', async () => {
    const closureBody = { mevcut_sifre: kvkkAdm1.rawPassword, onay_metni: 'HESABIMI SIL' };
    const [del1, del2] = await Promise.all([
      requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokKvkk1, body: closureBody }),
      requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokKvkk2, body: closureBody }),
    ]);
    assert.deepEqual([del1.status, del2.status].sort((a, b) => a - b), [200, 409]);

    const closedUser = del1.status === 200 ? kvkkAdm1 : kvkkAdm2;
    const closedTok = del1.status === 200 ? tokKvkk1 : tokKvkk2;
    const survivorUser = del1.status === 409 ? kvkkAdm1 : kvkkAdm2;
    const survivorTok = del1.status === 409 ? tokKvkk1 : tokKvkk2;
    assert.equal((del1.status === 409 ? del1 : del2).body.code, 'LAST_SYSTEM_ADMIN');

    const dbClosed = (await pool.query('SELECT email, aktif_mi, token_version FROM users WHERE user_id = $1', [closedUser.user_id])).rows[0];
    assert.equal(dbClosed.email, `deleted.${closedUser.user_id}@anon.truss.local`);
    assert.equal(dbClosed.aktif_mi, false);
    assert.ok(Number(dbClosed.token_version) >= 1);
    assert.equal((await requestJson(srv.baseUrl, '/api/araclar', { token: closedTok })).status, 401);

    // (b1) 2 aktif admin varken çapraz uç: Admin A kendini silerken aynı anda Admin B'nin rolünü düşürme yarışı
    kvkkAdm3 = await createTestUser({ orgId: orgKvkk.org_id, role: 'SYSTEM_ADMIN', tag: 'e3kAdm3' });
    tokKvkk3 = (await loginUser(srv.baseUrl, kvkkAdm3.email)).body.token;
    const [crossDel, crossDemote] = await Promise.all([
      requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: tokKvkk3, body: closureBody }),
      requestJson(srv.baseUrl, `/api/admin/users/${kvkkAdm3.user_id}/role`, { method: 'PUT', token: survivorTok, body: { role: 'FLEET_MANAGER' } }),
    ]);
    assert.equal([crossDel.status, crossDemote.status].some((s) => s >= 500), false);
    if (crossDemote.status === 200 && crossDel.status !== 200) {
      await pool.query('DELETE FROM denetim_kayitlari WHERE user_id = $1 OR varlik_id = $1', [kvkkAdm3.user_id]);
      await pool.query('DELETE FROM users WHERE user_id = $1', [kvkkAdm3.user_id]);
    }

    // (b2) Kalan son SYSTEM_ADMIN üzerinde paralel deleteAccount + rol düşürme + pasife alma -> üçü de 409 LAST_SYSTEM_ADMIN
    const [lastDel, lastDemote, lastDisable] = await Promise.all([
      requestJson(srv.baseUrl, '/api/users/settings/account', { method: 'DELETE', token: survivorTok, body: closureBody }),
      requestJson(srv.baseUrl, `/api/admin/users/${survivorUser.user_id}/role`, { method: 'PUT', token: survivorTok, body: { role: 'FLEET_MANAGER' } }),
      requestJson(srv.baseUrl, `/api/admin/users/${survivorUser.user_id}/status`, { method: 'PATCH', token: survivorTok, body: { aktif_mi: false } }),
    ]);
    for (const r of [lastDel, lastDemote, lastDisable]) {
      assert.equal(r.status, 409);
      assert.equal(r.body.code, 'LAST_SYSTEM_ADMIN');
    }
    const activeAdmins = await pool.query(
      `SELECT COUNT(*)::int AS cnt FROM users WHERE org_id = $1 AND role = 'SYSTEM_ADMIN' AND aktif_mi = TRUE`,
      [orgKvkk.org_id]
    );
    assert.equal(activeAdmins.rows[0].cnt, 1);
  });

  it('3) belge_kasasi yetim TTL temizliği, ORG-B çapraz kiracı sızıntısız 404 duvarı ve DİKİŞ-2 kanonik demo korunumu', async () => {
    const expiredDoc = await presignAndPut(tokAdminA, { arac_id: aracAId, ad: 'yetim-eski.pdf' });
    const freshDoc = await presignAndPut(tokAdminA, { arac_id: aracAId, ad: 'taze-yukleniyor.pdf' });
    const activeDoc = await presignAndPut(tokAdminA, { arac_id: aracAId, ad: 'aktif-ruhsat.pdf' });
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${activeDoc.belge_id}/bagla`, {
      method: 'POST', token: tokAdminA, body: { varlik_tipi: 'arac', varlik_id: aracAId },
    })).status, 200);

    await pool.query(`UPDATE belge_kasasi SET olusturma_tarihi = NOW() - INTERVAL '30 minutes' WHERE belge_id = $1`, [expiredDoc.belge_id]);

    // ORG-B çapraz kiracı okuma/indirme/bağlama/silme denemeleri -> sızıntısız 404 / boş liste
    assert.equal((await requestJson(srv.baseUrl, '/api/belgeler', { token: tokAdminB })).body.belgeler.length, 0);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler?arac_id=${aracAId}`, { token: tokAdminB })).status, 404);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${activeDoc.belge_id}/erisim`, { token: tokAdminB })).status, 404);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${activeDoc.belge_id}/erisim?indir=1`, { token: tokAdminB })).status, 404);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/erisim?anahtar=${encodeURIComponent(activeDoc.nesne_anahtari)}`, { token: tokAdminB })).status, 404);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${freshDoc.belge_id}/bagla`, { method: 'POST', token: tokAdminB, body: { varlik_tipi: 'arac', varlik_id: aracAId } })).status, 404);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${activeDoc.belge_id}`, { method: 'DELETE', token: tokAdminB })).status, 404);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${expiredDoc.belge_id}`, { method: 'DELETE', token: tokAdminB })).status, 404);

    // TTL temizleyici: yalnız süresi geçmiş 'yukleniyor' satırı ve .local-vault dosyası silinir
    const cleanOut = await cleanupExpiredUploadingDocs({ ttlSeconds: 900, orgId: orgA.org_id });
    assert.equal(cleanOut.silinen_satir, 1);
    assert.equal(cleanOut.silinen_dosya, 1);
    assert.equal(fs.existsSync(resolveSafeVaultPath(expiredDoc.nesne_anahtari)), false);
    assert.equal(fs.existsSync(resolveSafeVaultPath(freshDoc.nesne_anahtari)), true);
    assert.equal(fs.existsSync(resolveSafeVaultPath(activeDoc.nesne_anahtari)), true);

    const remRows = (await pool.query('SELECT belge_id, durum FROM belge_kasasi WHERE org_id = $1 ORDER BY belge_id ASC', [orgA.org_id])).rows;
    assert.deepEqual(remRows.map((r) => [r.belge_id, r.durum]), [[freshDoc.belge_id, 'yukleniyor'], [activeDoc.belge_id, 'aktif']]);

    await cleanupTestSuite();
    const snapNow = await takeExternalSnapshot();
    assert.deepEqual(snapNow, beforeSnap);
    if (snapNow.organizations === 2) {
      const demo = (await pool.query(
        `SELECT (SELECT COUNT(*)::int FROM organizations) AS orgs, (SELECT COUNT(*)::int FROM users) AS users,
                (SELECT COUNT(*)::int FROM araclar) AS vehicles, (SELECT COUNT(*)::int FROM yakitlar) AS yakit,
                (SELECT COUNT(*)::int FROM bakimlar) AS bakim, (SELECT COUNT(*)::int FROM yakit_anomalileri) AS anomali`
      )).rows[0];
      assert.deepEqual(demo, { orgs: 2, users: 9, vehicles: 12, yakit: 203, bakim: 46, anomali: 3 });
    }
  });
});
