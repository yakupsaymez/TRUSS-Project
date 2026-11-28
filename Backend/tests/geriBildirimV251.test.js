const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { runMigrations } = require('../scripts/migrate');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

describe('FORGE-E5 V2.5.1 Support Chat & Visitor Lead Tests', () => {
  let srv, beforeSnap;
  let orgA, orgB, sysAdm, mgrA, drvA, drvB;
  let tokSys, tokMgrA, tokDrvA, tokDrvB;
  const createdIds = [];

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    orgA = await createTestOrg('e5A');
    orgB = await createTestOrg('e5B');
    sysAdm = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'e5Sys' });
    mgrA = await createTestUser({ orgId: orgA.org_id, role: 'FLEET_MANAGER', tag: 'e5Mgr' });
    drvA = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'e5DrvA' });
    drvB = await createTestUser({ orgId: orgB.org_id, role: 'DRIVER', tag: 'e5DrvB' });

    tokSys = (await loginUser(srv.baseUrl, sysAdm.email)).body.token;
    tokMgrA = (await loginUser(srv.baseUrl, mgrA.email)).body.token;
    tokDrvA = (await loginUser(srv.baseUrl, drvA.email)).body.token;
    tokDrvB = (await loginUser(srv.baseUrl, drvB.email)).body.token;
  });

  after(async () => {
    if (createdIds.length > 0) {
      await pool.query('DELETE FROM geri_bildirimler WHERE id = ANY($1::int[])', [createdIds]);
    }
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    if (srv) await srv.close();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) POST /vitrin: honeypot (422), <2500ms (422), DEMO/ILETISIM/DESTEK (201) ve 5/30dk rate-limit (429)', async () => {
    const spamRes = await requestJson(srv.baseUrl, '/api/geri-bildirim/vitrin', {
      method: 'POST',
      body: {
        kategori: 'DEMO', ziyaretci_ad: 'Bot', ziyaretci_iletisim: 'bot@spam.test',
        mesaj: 'Otomatik bot mesaji denemesi.', website: 'https://spam.example', elapsed_ms: 4000,
      },
    });
    assert.equal(spamRes.status, 422);
    assert.equal(spamRes.body.code, 'SPAM_REJECTED');

    const fastRes = await requestJson(srv.baseUrl, '/api/geri-bildirim/vitrin', {
      method: 'POST',
      body: {
        kategori: 'ILETISIM', ziyaretci_ad: 'Hizli Kullanici', ziyaretci_iletisim: 'hizli@firma.com',
        mesaj: 'Cok hizli gonderilen form testi.', website: '', elapsed_ms: 1200,
      },
    });
    assert.equal(fastRes.status, 422);
    assert.equal(fastRes.body.code, 'FORM_TOO_FAST');

    for (const kat of ['DEMO', 'ILETISIM', 'DESTEK']) {
      const okRes = await requestJson(srv.baseUrl, '/api/geri-bildirim/vitrin', {
        method: 'POST',
        body: {
          kategori: kat,
          ziyaretci_ad: 'Ahmet Demir',
          ziyaretci_firma: 'Demir Lojistik',
          ziyaretci_iletisim: 'ahmet@demirlojistik.com',
          mesaj: `${kat} talebi icin detayli filo gorusmesi istiyoruz.`,
          website: '',
          elapsed_ms: 3200,
        },
      });
      assert.equal(okRes.status, 201);
      assert.equal(okRes.body.talep.kategori, kat);
      assert.equal(okRes.body.talep.durum, 'ACIK');
      assert.equal(okRes.body.talep.referans_kodu, `TRS-${String(okRes.body.talep.id).padStart(5, '0')}`);
      createdIds.push(okRes.body.talep.id);
    }

    const limitedRes = await requestJson(srv.baseUrl, '/api/geri-bildirim/vitrin', {
      method: 'POST',
      body: {
        kategori: 'DEMO', ziyaretci_ad: 'Alti', ziyaretci_iletisim: 'alti@firma.com',
        mesaj: 'Altinci istek rate limit testidir.', website: '', elapsed_ms: 3500,
      },
    });
    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.body.code, 'RATE_LIMITED');
  });

  it('2) POST /:id/mesaj: RBAC (ADMIN/owner vs 403), kontrol karakteri temizligi ve 30 mesaj limiti', async () => {
    const fbRes = await requestJson(srv.baseUrl, '/api/geri-bildirim', {
      method: 'POST',
      token: tokDrvA,
      body: { kategori: 'DESTEK', baslik: 'Sohbet testi', mesaj: 'Ilk mesaj metni burada yer aliyor.' },
    });
    assert.equal(fbRes.status, 201);
    const fbId = fbRes.body.geri_bildirim.id;
    createdIds.push(fbId);
    assert.equal(Array.isArray(fbRes.body.geri_bildirim.mesajlar), true);
    assert.equal(fbRes.body.geri_bildirim.mesajlar.length, 1);

    // Baska org surucusu (404) ve kendi org muduru (403) baskasinin talebine yazamaz
    const otherDrv = await requestJson(srv.baseUrl, `/api/geri-bildirim/${fbId}/mesaj`, {
      method: 'POST', token: tokDrvB, body: { metin: 'Yetkisiz mesaj' },
    });
    assert.equal(otherDrv.status, 404);

    const mgrOther = await requestJson(srv.baseUrl, `/api/geri-bildirim/${fbId}/mesaj`, {
      method: 'POST', token: tokMgrA, body: { metin: 'Mudur baskasinin talebine yazamaz' },
    });
    assert.equal(mgrOther.status, 403);

    // SYSTEM_ADMIN (ADMIN) ve sahip DRIVER (USER) yazabilir; kontrol karakteri temizlenir
    const adminMsg = await requestJson(srv.baseUrl, `/api/geri-bildirim/${fbId}/mesaj`, {
      method: 'POST', token: tokSys, body: { metin: '  \x00\x07Incelendi, kontrol ediliyor.  ' },
    });
    assert.equal(adminMsg.status, 201);
    const lastAdm = adminMsg.body.geri_bildirim.mesajlar.at(-1);
    assert.equal(lastAdm.gonderen_tip, 'ADMIN');
    assert.equal(lastAdm.metin, 'Incelendi, kontrol ediliyor.');

    const ownerMsg = await requestJson(srv.baseUrl, `/api/geri-bildirim/${fbId}/mesaj`, {
      method: 'POST', token: tokDrvA, body: { metin: 'Tesekkurler, bekliyorum.' },
    });
    assert.equal(ownerMsg.status, 201);
    assert.equal(ownerMsg.body.geri_bildirim.mesajlar.at(-1).gonderen_tip, 'USER');

    // 30 mesaj siniri kontrolu (29'a doldur -> 30. gecer -> 31. 422 MESSAGE_LIMIT_REACHED)
    const filled = Array.from({ length: 29 }, (_, idx) => ({
      id: `msg_fill_${idx}`, gonderen_tip: 'USER', gonderen_ad: 'Test', metin: `Dolgu ${idx}`, tarih: new Date().toISOString(),
    }));
    await pool.query('UPDATE geri_bildirimler SET mesajlar = $2::jsonb WHERE id = $1', [fbId, JSON.stringify(filled)]);

    const msg30 = await requestJson(srv.baseUrl, `/api/geri-bildirim/${fbId}/mesaj`, {
      method: 'POST', token: tokDrvA, body: { metin: 'Otuzuncu mesaj' },
    });
    assert.equal(msg30.status, 201);
    assert.equal(msg30.body.geri_bildirim.mesajlar.length, 30);

    const msg31 = await requestJson(srv.baseUrl, `/api/geri-bildirim/${fbId}/mesaj`, {
      method: 'POST', token: tokSys, body: { metin: 'Otuz birinci mesaj' },
    });
    assert.equal(msg31.status, 422);
    assert.equal(msg31.body.code, 'MESSAGE_LIMIT_REACHED');
  });

  it('3) GET /: acik_sayisi filtresiz RBAC kapsami & FLEET_MANAGER vitrin izolasyonu', async () => {
    const mgrList = await requestJson(srv.baseUrl, '/api/geri-bildirim?durum=COZULDU', {
      method: 'GET', token: tokMgrA,
    });
    assert.equal(mgrList.status, 200);
    assert.equal(typeof mgrList.body.acik_sayisi, 'number');
    assert.ok(mgrList.body.acik_sayisi >= 1);
    assert.equal(mgrList.body.geri_bildirimler.some((x) => x.user_id === null), false);

    // PG-BUG-07: SYSTEM_ADMIN yalniz kendi org_id kayitlarini gorur; org_id IS NULL vitrin kayitlari sizmaz
    const sysVitrin = await requestJson(srv.baseUrl, '/api/geri-bildirim?kaynak=VITRIN&arama=Demir', {
      method: 'GET', token: tokSys,
    });
    assert.equal(sysVitrin.status, 200);
    assert.equal(sysVitrin.body.geri_bildirimler.length, 0);
    assert.equal(sysVitrin.body.acik_sayisi, 1);

    const sysCloseVitrin = await requestJson(srv.baseUrl, `/api/geri-bildirim/${createdIds[0]}/durum`, {
      method: 'PATCH', token: tokSys, body: { durum: 'COZULDU' },
    });
    assert.equal(sysCloseVitrin.status, 404);
  });
});
