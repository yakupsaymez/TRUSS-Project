const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { presignPutObject, presignGetObject } = require('../utils/s3Presigner');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const loadEsm = (rel) => import(pathToFileURL(path.join(ROOT_DIR, rel)).href);

describe('V3-S3 (ADR-48): 05..09 Canlı Köprü, 409/403 Mutasyon Kilitleri, SigV4 Kasa & Tam Mühür', () => {
  let srv, beforeSnap, tmpVaultDir, prevVaultDir;
  let liveAdapter, opsAdapter;
  let orgA, orgB, sysAdm, fmFinA, fmNoFinA, drv1A, drv2A, fmB;
  let tokSys, tokFmFinA, tokFmNoFinA, tokDrv1A, tokFmB;
  let aracActiveA, aracSecondA, aracArchivedA, aracOrgB;
  const createdFeedbackIds = [];

  before(async () => {
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    prevVaultDir = process.env.DOC_VAULT_LOCAL_DIR;
    tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'truss-v3s3-vault-'));
    process.env.DOC_VAULT_LOCAL_DIR = tmpVaultDir;

    srv = await startTestServer();
    [liveAdapter, opsAdapter] = await Promise.all([
      loadEsm('Frontend/src/dashboard/data/liveAdapter.js'),
      loadEsm('Frontend/src/dashboard/data/liveOpsAdapter.js'),
    ]);

    orgA = await createTestOrg('s3A');
    orgB = await createTestOrg('s3B');
    sysAdm = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 's3Sys' });
    fmFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 's3FmFin', yetkiler: { yakit: true, bakim: true, finans: true } });
    fmNoFinA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 's3FmNoFin', yetkiler: { yakit: true, bakim: true, finans: false } });
    drv1A = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 's3Drv1', yetkiler: { yakit: true, bakim: false, finans: false } });
    drv2A = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 's3Drv2', yetkiler: { yakit: true, bakim: false, finans: false } });
    fmB = await createTestUser({ orgId: orgB.org_id, role: 'FLEET_MANAGER', tag: 's3FmB', yetkiler: { yakit: true, bakim: true, finans: true } });

    tokSys = (await loginUser(srv.baseUrl, sysAdm.email)).body.token;
    tokFmFinA = (await loginUser(srv.baseUrl, fmFinA.email)).body.token;
    tokFmNoFinA = (await loginUser(srv.baseUrl, fmNoFinA.email)).body.token;
    tokDrv1A = (await loginUser(srv.baseUrl, drv1A.email)).body.token;
    tokFmB = (await loginUser(srv.baseUrl, fmB.email)).body.token;

    const addVeh = async (tok, plaka, sayac = 24000) => {
      const r = await requestJson(srv.baseUrl, '/api/araclar/ekle', {
        method: 'POST', token: tok, body: { plaka, marka: 'Mercedes', model: 'Actros', yil: 2024, guncel_km: sayac, sayac_tipi: 'KM' },
      });
      assert.equal(r.status, 201);
      return r.body.arac.arac_id;
    };
    aracActiveA = await addVeh(tokFmFinA, '34S3ACT1', 24000);
    aracSecondA = await addVeh(tokFmFinA, '34S3ACT2', 31000);
    aracArchivedA = await addVeh(tokFmFinA, '34S3ARC1', 88000);
    aracOrgB = await addVeh(tokFmB, '16S3ORGB', 15000);

    const arcRes = await requestJson(srv.baseUrl, `/api/araclar/${aracArchivedA}/arsiv`, {
      method: 'PATCH', token: tokSys, body: { arsiv_nedeni: 'S3 test arşivi' },
    });
    assert.equal(arcRes.status, 200);
  });

  after(async () => {
    if (createdFeedbackIds.length > 0) {
      await pool.query('DELETE FROM geri_bildirimler WHERE id = ANY($1::int[])', [createdFeedbackIds]);
    }
    if (prevVaultDir === undefined) delete process.env.DOC_VAULT_LOCAL_DIR;
    else process.env.DOC_VAULT_LOCAL_DIR = prevVaultDir;
    if (tmpVaultDir && fs.existsSync(tmpVaultDir)) fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) 05..09 saf adaptörler: küçük harf is_emirleri durumları, finans:false maskesi, TRS-000xx 30-mesaj sınırı ve boş kiracı 0 mock sızıntısı', () => {
    const emptyState = liveAdapter.adaptLiveCommandData({}, { user: { user_id: 99, ad_soyad: 'Boş', email: 'b@t.tr', role: 'FLEET_MANAGER', org_id: 77, yetkiler: { finans: false } }, today: '2026-11-28' });
    assert.equal(emptyState.assets.length, 0);
    assert.equal(emptyState.belgeler.length, 0);
    assert.equal(emptyState.hareketler.length, 0);
    assert.equal(emptyState.is_emirleri.length, 0);
    assert.equal(emptyState.talepler.length, 0);
    assert.equal(emptyState.bildirimler.length, 0);

    const wosLocked = opsAdapter.adaptWorkOrders(
      [
        { is_emri_id: 11, arac_id: 1, baslik: 'Balata', kategori: 'ariza', oncelik: 'kritik', durum: 'acik', tahmini_maliyet: 12000 },
        { is_emri_id: 12, arac_id: 1, baslik: 'Bakım', kategori: 'periyodik_bakim', oncelik: 'normal', durum: 'serviste', tahmini_maliyet: 9500 },
        { is_emri_id: 13, arac_id: 1, baslik: 'Kapanış', kategori: 'hasar', oncelik: 'yuksek', durum: 'tamamlandi', gerceklesen_maliyet: 18400, olusulan_bakim_id: 55 },
        { is_emri_id: 14, arac_id: 1, baslik: 'İptal', kategori: 'diger', oncelik: 'dusuk', durum: 'iptal', tahmini_maliyet: 3000 },
      ],
      { fin: false, today: '2026-11-28' }
    );
    assert.deepEqual(wosLocked.map((w) => [w.raw_durum, w.durum]), [['acik', 'ACIK'], ['serviste', 'DEVAM_EDIYOR'], ['tamamlandi', 'TAMAMLANDI'], ['iptal', 'IPTAL']]);
    assert.ok(wosLocked.every((w) => w.tahmini_maliyet === null && w.gerceklesen_maliyet === null && w.kalemler.length === 0));

    const vaultLocked = opsAdapter.adaptVaultDocuments(
      [
        { belge_id: 1, arac_id: 1, varlik_tipi: 'yakit', orijinal_ad: 'yakit.pdf', boyut_bayt: 100 },
        { belge_id: 2, arac_id: 1, varlik_tipi: 'bakim', orijinal_ad: 'bakim.pdf', boyut_bayt: 100 },
        { belge_id: 3, arac_id: 1, varlik_tipi: 'is_emri', orijinal_ad: 'ariza.pdf', boyut_bayt: 100 },
      ],
      { fin: false }
    );
    assert.deepEqual(vaultLocked.map((d) => d.varlik_tipi), ['is_emri']);

    const msgs35 = Array.from({ length: 35 }, (_, i) => ({ id: `m${i}`, gonderen_tip: i % 2 ? 'ADMIN' : 'USER', gonderen_ad: 'Test', metin: `Mesaj ${i}`, tarih: '2026-11-28T10:00:00Z' }));
    const tickets = opsAdapter.adaptFeedbackTickets([{ id: 42, user_id: 7, rol: 'DRIVER', kategori: 'HATA', durum: 'ACIK', ad_soyad: 'Murat Kaya', email: 'murat@t.tr', mesaj: 'İlk kayıt', mesajlar: msgs35 }]);
    assert.equal(tickets[0].ref, 'TRS-00042');
    assert.equal(tickets[0].mesajlar.length, 30);
  });

  it('2) completeWorkOrderTx atomik bakimlar üretimi + 409 VEHICLE_ARCHIVED & 409 DRIVER_ALREADY_ASSIGNED', async () => {
    const archWo = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFinA, body: { arac_id: aracArchivedA, baslik: 'Arşivli araca iş emri', kategori: 'ariza' },
    });
    assert.equal(archWo.status, 409);
    assert.equal(archWo.body.code, 'VEHICLE_ARCHIVED');

    const archAssign = await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokFmFinA, body: { arac_id: aracArchivedA, sofor_user_id: drv1A.user_id },
    });
    assert.equal(archAssign.status, 409);
    assert.equal(archAssign.body.code, 'VEHICLE_ARCHIVED');

    const okAssign = await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokFmFinA, body: { arac_id: aracActiveA, sofor_user_id: drv1A.user_id },
    });
    assert.equal(okAssign.status, 201);

    const dupAssign = await requestJson(srv.baseUrl, '/api/admin/assign', {
      method: 'POST', token: tokFmFinA, body: { arac_id: aracSecondA, sofor_user_id: drv1A.user_id },
    });
    assert.equal(dupAssign.status, 409);
    assert.equal(dupAssign.body.code, 'DRIVER_ALREADY_ASSIGNED');

    const woCreate = await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmFinA, body: { arac_id: aracActiveA, baslik: 'Turbo hortum yenileme', kategori: 'ariza', oncelik: 'yuksek', tahmini_maliyet: 14500 },
    });
    assert.equal(woCreate.status, 201);
    const woId = woCreate.body.is_emri.is_emri_id;

    const toServ = await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}`, {
      method: 'PATCH', token: tokFmFinA, body: { durum: 'serviste', servis_adi: 'Gebze Merkez Atölye' },
    });
    assert.equal(toServ.status, 200);
    assert.equal(toServ.body.is_emri.durum, 'serviste');

    const comp = await requestJson(srv.baseUrl, `/api/is-emirleri/${woId}/tamamla`, {
      method: 'POST', token: tokFmFinA, body: { tarih: '2026-11-28', sayac_degeri: 24650, tutar: 15200, notlar: 'Tamamlandı' },
    });
    assert.equal(comp.status, 200);
    assert.equal(comp.body.is_emri.durum, 'tamamlandi');
    assert.ok(comp.body.bakim.bakim_id > 0);
    assert.equal(comp.body.is_emri.olusulan_bakim_id, comp.body.bakim.bakim_id);

    const noFinBakim = await requestJson(srv.baseUrl, `/api/bakimlar/arac/${aracActiveA}`, { token: tokFmNoFinA });
    assert.equal(noFinBakim.status, 200);
    assert.ok(noFinBakim.body.bakimlar.some((b) => b.bakim_id === comp.body.bakim.bakim_id && b.maliyet === null));
  });

  it('3) 409 LAST_SYSTEM_ADMIN (FOR UPDATE rol + durum), PATCH /users/me ve 403 ACCOUNT_DISABLED anlık kesinti', async () => {
    const profRes = await requestJson(srv.baseUrl, '/api/users/me', {
      method: 'PATCH', token: tokFmFinA, body: { ad_soyad: 'Selin Aksoy Güncel', telefon: '+90 532 999 88 77', dil: 'TR', para_birimi: 'TRY', olcu_birimi: 'KM' },
    });
    assert.equal(profRes.status, 200);
    assert.equal(profRes.body.user.ad_soyad, 'Selin Aksoy Güncel');
    assert.equal(profRes.body.user.telefon, '+90 532 999 88 77');

    // Başka aktif SYSTEM_ADMIN yokken son aktif SYSTEM_ADMIN pasife alınamaz / rolü düşürülemez
    const otherAdmins = await pool.query("SELECT user_id FROM users WHERE role = 'SYSTEM_ADMIN' AND aktif_mi = TRUE AND user_id <> $1", [sysAdm.user_id]);
    if (otherAdmins.rowCount > 0) {
      await pool.query('UPDATE users SET aktif_mi = FALSE WHERE user_id = ANY($1::int[])', [otherAdmins.rows.map((r) => r.user_id)]);
    }
    try {
      const demoteLast = await requestJson(srv.baseUrl, `/api/admin/users/${sysAdm.user_id}/role`, {
        method: 'PUT', token: tokSys, body: { role: 'FLEET_MANAGER' },
      });
      assert.equal(demoteLast.status, 409);
      assert.equal(demoteLast.body.code, 'LAST_SYSTEM_ADMIN');

      const disableLast = await requestJson(srv.baseUrl, `/api/admin/users/${sysAdm.user_id}/status`, {
        method: 'PATCH', token: tokSys, body: { aktif_mi: false },
      });
      assert.equal(disableLast.status, 409);
      assert.equal(disableLast.body.code, 'LAST_SYSTEM_ADMIN');
    } finally {
      if (otherAdmins.rowCount > 0) {
        await pool.query('UPDATE users SET aktif_mi = TRUE WHERE user_id = ANY($1::int[])', [otherAdmins.rows.map((r) => r.user_id)]);
      }
    }

    const tokDrv2 = (await loginUser(srv.baseUrl, drv2A.email)).body.token;
    const freezeRes = await requestJson(srv.baseUrl, `/api/admin/users/${drv2A.user_id}/status`, {
      method: 'PATCH', token: tokSys, body: { aktif_mi: false },
    });
    assert.equal(freezeRes.status, 200);
    assert.equal(freezeRes.body.user.aktif_mi, false);

    const cutCheck = await requestJson(srv.baseUrl, '/api/users/me', { token: tokDrv2 });
    assert.equal(cutCheck.status, 403);
    assert.equal(cutCheck.body.code, 'ACCOUNT_DISABLED');
  });

  it('4) S3 SigV4 imzalı URL sözleşmesi + belge_kasasi ve geri_bildirimler Kiracı A / ORG-B izolasyonu', async () => {
    const fixedDate = () => new Date('2026-11-28T10:00:00.000Z');
    const s3Put = new URL(presignPutObject({
      endpoint: 'https://s3.eu-central-1.amazonaws.com', bucket: 'truss-vault',
      key: 'org_1/is_emri/2026-11/00000000-0000-4000-8000-000000000999.pdf',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'eu-central-1', contentType: 'application/pdf', expiresIn: 300, nowFn: fixedDate,
    }));
    assert.equal(s3Put.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
    assert.equal(s3Put.searchParams.get('X-Amz-SignedHeaders'), 'content-type;host');
    const s3Get = new URL(presignGetObject({
      endpoint: 'https://s3.eu-central-1.amazonaws.com', bucket: 'truss-vault',
      key: 'org_1/is_emri/2026-11/00000000-0000-4000-8000-000000000999.pdf',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'eu-central-1', disposition: 'attachment', filename: 'ekspertiz.pdf', expiresIn: 300, nowFn: fixedDate,
    }));
    assert.match(s3Get.searchParams.get('response-content-disposition'), /^attachment; filename="ekspertiz\.pdf"$/);
    assert.match(s3Get.searchParams.get('X-Amz-Signature'), /^[0-9a-f]{64}$/);

    // ORG-B belge_kasasi oluştur ve Kiracı A'dan erişilemediğini kanıtla
    const woB = (await requestJson(srv.baseUrl, '/api/is-emirleri', {
      method: 'POST', token: tokFmB, body: { arac_id: aracOrgB, baslik: 'ORG-B özel iş emri', kategori: 'ariza' },
    })).body.is_emri.is_emri_id;
    const pdfBuf = Buffer.from('%PDF-1.4\norg-b-secret-doc');
    const preB = await requestJson(srv.baseUrl, '/api/belgeler/yukleme-url', {
      method: 'POST', token: tokFmB, body: { arac_id: aracOrgB, varlik_tipi: 'is_emri', varlik_id: woB, orijinal_ad: 'orgb.pdf', mime_tipi: 'application/pdf', boyut_bayt: pdfBuf.byteLength },
    });
    assert.equal(preB.status, 201);
    assert.equal((await fetch(preB.body.yukleme.url, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: pdfBuf })).status, 200);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${preB.body.belge_id}/bagla`, {
      method: 'POST', token: tokFmB, body: { varlik_tipi: 'is_emri', varlik_id: woB },
    })).status, 200);

    const listA = await requestJson(srv.baseUrl, '/api/belgeler', { token: tokFmFinA });
    assert.equal(listA.status, 200);
    assert.equal(listA.body.belgeler.some((d) => d.belge_id === preB.body.belge_id), false);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${preB.body.belge_id}/erisim`, { token: tokFmFinA })).status, 404);
    assert.equal((await requestJson(srv.baseUrl, `/api/belgeler/${preB.body.belge_id}/erisim`, { token: tokSys })).status, 404);

    // ORG-B geri_bildirimler Kiracı A FLEET_MANAGER ve DRIVER oturumuna sızmaz
    const fbB = await requestJson(srv.baseUrl, '/api/geri-bildirim', {
      method: 'POST', token: tokFmB, body: { kategori: 'DESTEK', baslik: 'ORG-B gizli talep', mesaj: 'ORG-B iç operasyon destek talebi metnidir.' },
    });
    assert.equal(fbB.status, 201);
    createdFeedbackIds.push(fbB.body.geri_bildirim.id);

    const [gbFmA, gbDrvA] = await Promise.all([
      requestJson(srv.baseUrl, '/api/geri-bildirim', { token: tokFmFinA }),
      requestJson(srv.baseUrl, '/api/geri-bildirim', { token: tokDrv1A }),
    ]);
    assert.equal(gbFmA.body.geri_bildirimler.some((g) => g.id === fbB.body.geri_bildirim.id), false);
    assert.equal(gbDrvA.body.geri_bildirimler.some((g) => g.id === fbB.body.geri_bildirim.id), false);
  });
});
