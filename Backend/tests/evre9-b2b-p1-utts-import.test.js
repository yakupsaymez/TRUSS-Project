const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { runMigrations } = require('../scripts/migrate');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { normalizeTrPlateKey } = require('../services/uttsFuelStatementParser');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser,
  loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

describe('EVRE 9 — PAKET 1 (B2B-P1: 2026 UTTS & TR Dağıtıcı İcmal Dönüştürücüsü + Mükerrer İkmal Kalkanı)', () => {
  let srv, beforeSnap, orgA, adminA, tokAdmin;
  let arac34Id, arac06Id, arac35SmhId;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();

    orgA = await createTestOrg('e9B2bP1');
    adminA = await createTestUser({
      orgId: orgA.org_id,
      role: 'SYSTEM_ADMIN',
      tag: 'e9Adm',
      yetkiler: { yakit: true, bakim: true, finans: true, envanter: true, zimmet: true },
    });
    tokAdmin = (await loginUser(srv.baseUrl, adminA.email)).body.token;

    const ins = await pool.query(
      `INSERT INTO araclar (plaka, marka, model, yil, guncel_km, guncel_calisma_saati, sayac_tipi, arsivlendi_mi, org_id)
       VALUES ('34 TRS 901', 'Mercedes-Benz', 'Actros', 2025, 120000, 0, 'KM', FALSE, $1),
              ('06 TRS 42', 'Ford', 'F-Max', 2025, 45000, 0, 'KM', FALSE, $1),
              ('35 TRS 703', 'Caterpillar', '336', 2025, 0, 1250.0, 'SMH', FALSE, $1),
              ('16 TRS 888', 'MAN', 'TGX', 2023, 90000, 0, 'KM', TRUE, $1)
       RETURNING arac_id`,
      [orgA.org_id]
    );
    [arac34Id, arac06Id, arac35SmhId] = ins.rows.map((r) => r.arac_id);
  });

  after(async () => {
    if (srv) await srv.close();
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) 4 Gerçek TR Dağıtıcı & UTTS İcmal Formatı: AUTO algılama, BOM, tr-TR ondalık, plaka sıfır dolgusu ve NUMERIC doğruluk', async () => {
    assert.equal(normalizeTrPlateKey('34-abc-0123'), '34ABC0123');
    assert.equal(normalizeTrPlateKey('34 abc 123'), '34ABC123');
    assert.equal(normalizeTrPlateKey('6 trs 42'), '06TRS42');

    const today = bugunTR();
    const d4 = gunEkleTR(today, -4), d3 = gunEkleTR(today, -3), d2 = gunEkleTR(today, -2), d1 = gunEkleTR(today, -1);

    const uttsCsv = `\uFEFFTTB No;UTTS Fiş No;Araç Plaka;İşlem Tarihi;Litre;Birim Fiyat;KDV Dahil Tutar;Kilometre;İstasyon Adı\nTTB-2026-9901;UTTS-FIS-01;34trs901;${d4};48,25;38,35;1.850,40;120350;Opet Tuzla Kuzey`;
    const pUtts = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: uttsCsv } });
    assert.equal(pUtts.status, 200);
    assert.equal(pUtts.body.detectedProfile, 'UTTS_GIB');
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: uttsCsv } })).status, 201);

    const opetCsv = `\uFEFFOtobil Kart No;Plaka No;İşlem Tarihi;Miktar (Lt);Birim Fiyat;Toplam Tutar;KM;İstasyon;Fiş No\nOTB-771;"6-trs-42";${d3};"62,50 L";45,00;"2.812,50 TL";45300;Opet Kazan Tesisleri;OP-2026-1`;
    const pOpet = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: opetCsv } });
    assert.equal(pOpet.body.detectedProfile, 'OPET_OTOBIL');
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: opetCsv } })).status, 201);

    const poCsv = `\uFEFFAutoMatic No\tAraç Plakası\tDolum Tarihi\tLitre\tKDV Dahil Tutar\tSayaç\tBayi Adı\tBelge No\nPO-881\t35-trs-703\t${d2}\t110,40\t4.968,00\t1255,4\tPO Aliağa Saha\tPO-FIS-9`;
    const pPo = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: poCsv } });
    assert.equal(pPo.body.detectedProfile, 'PO_AUTOMATIC');
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: poCsv } })).status, 201);

    // Shell TTS: virgül ayraçlı, tırnak içi virgüllü istasyon, toplam_tutar yok -> litre * birim_fiyat (40.5 * 45.20 = 1830.60)
    const shellCsv = `\uFEFFTTS Kart No,Plaka,Alım Tarihi,Miktar,Birim Fiyat,KM,Shell İstasyon,Dekont No\nTTS-551,34-trs-901,${d1},40.5,45.20,120800,"Shell Gebze, Doğu",SHL-2026-4`;
    const pShell = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: shellCsv } });
    assert.equal(pShell.body.detectedProfile, 'SHELL_TTS');
    assert.equal(pShell.body.satirlar[0].tutar, 1830.6);
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: shellCsv } })).status, 201);

    const dbRows = await pool.query(
      `SELECT arac_id, litre::text AS l, tutar::text AS t, km::text AS k, notlar, fatura_no
       FROM yakitlar WHERE arac_id = ANY($1::int[]) ORDER BY yakit_id ASC`,
      [[arac34Id, arac06Id, arac35SmhId]]
    );
    assert.equal(dbRows.rowCount, 4);
    assert.deepEqual([dbRows.rows[0].l, dbRows.rows[0].t, dbRows.rows[0].fatura_no], ['48.25', '1850.40', 'UTTS-FIS-01']);
    assert.match(dbRows.rows[0].notlar, /\[UTTS:TTB-2026-9901\]/);
    assert.deepEqual([dbRows.rows[1].arac_id, dbRows.rows[1].l, dbRows.rows[1].t], [arac06Id, '62.50', '2812.50']);
    assert.deepEqual([dbRows.rows[2].arac_id, dbRows.rows[2].l, dbRows.rows[2].t, dbRows.rows[2].k], [arac35SmhId, '110.40', '4968.00', '1255.4']);
    assert.deepEqual([dbRows.rows[3].arac_id, dbRows.rows[3].l, dbRows.rows[3].t], [arac34Id, '40.50', '1830.60']);
  });

  it('2) Çift Katmanlı Mükerrer İkmal Kalkanı: DUPLICATE_IN_BATCH + ALREADY_IMPORTED, TCO çiftlenmemesi ve +1 yeni satır', async () => {
    const today = bugunTR();
    const batchWithInFileDup = [
      'TTB No;UTTS Fiş No;Araç Plaka;İşlem Tarihi;Litre;KDV Dahil Tutar;Kilometre;İstasyon Adı',
      `TTB-DUP-1;UF-101;6 trs 42;${today};50,00;2.250,00;45600;UTTS Ankara Batı`,
      `TTB-DUP-1;UF-101-KOPYA;06-TRS-42;${today};50;2250,00;45600;UTTS Ankara Batı`,
      `TTB-DUP-2;UF-102;34 TRS 901;${today};70,20;3.159,00;121200;UTTS Kocaeli`,
    ].join('\n');

    const prev1 = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: batchWithInFileDup } });
    assert.equal(prev1.status, 200);
    assert.equal(prev1.body.skippedDuplicates, 1);
    assert.equal(prev1.body.duplicateRows[0].neden_kodu, 'DUPLICATE_IN_BATCH');

    const imp1 = await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: batchWithInFileDup } });
    assert.equal(imp1.status, 201);
    assert.equal(imp1.body.insertedCount, 2);
    assert.equal(imp1.body.skippedDuplicates, 1);

    const tcoBefore = Number((await requestJson(srv.baseUrl, '/api/raporlar/genel-ozet', { token: tokAdmin })).body.toplam_gider);

    const monthlyClean = [
      'TTB No;UTTS Fiş No;Araç Plaka;İşlem Tarihi;Litre;KDV Dahil Tutar;Kilometre;İstasyon Adı',
      `TTB-DUP-1;UF-101;06 TRS 42;${today};50,00;2.250,00;45600;UTTS Ankara Batı`,
      `TTB-DUP-2;UF-102;34 TRS 901;${today};70,20;3.159,00;121200;UTTS Kocaeli`,
    ].join('\n');
    const prev2 = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: monthlyClean } });
    assert.equal(prev2.body.skippedDuplicates, 2);
    assert.equal(prev2.body.duplicateRows.every((r) => r.neden_kodu === 'ALREADY_IMPORTED'), true);

    const imp2 = await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: monthlyClean } });
    assert.equal(imp2.status, 200);
    assert.equal(imp2.body.insertedCount, 0);
    assert.equal(imp2.body.skippedDuplicates, 2);

    const tcoAfterReupload = Number((await requestJson(srv.baseUrl, '/api/raporlar/genel-ozet', { token: tokAdmin })).body.toplam_gider);
    assert.equal(tcoAfterReupload, tcoBefore);

    const monthlyPlusOne = `${monthlyClean}\nTTB-DUP-3;UF-103;6 trs 42;${today};30,00;1.350,00;45850;UTTS Bolu Dağı`;
    const imp3 = await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: monthlyPlusOne } });
    assert.equal(imp3.status, 201);
    assert.equal(imp3.body.insertedCount, 1);
    assert.equal(imp3.body.skippedDuplicates, 2);
    const tcoAfterPlusOne = Number((await requestJson(srv.baseUrl, '/api/raporlar/genel-ozet', { token: tokAdmin })).body.toplam_gider);
    assert.equal(tcoAfterPlusOne, tcoBefore + 1350);
  });

  it('3) KARAR-3 Geriye Dönük Uyumluluk, TUR_UYUSMAZLIGI, VEHICLE_ARCHIVED, 5000 satır tavanı ve OWASP =CMD hijyeni', async () => {
    const today = bugunTR();
    const canonicalFuel = `PLAKA;TARİH;LİTRE;TUTAR;KM;İSTASYON;FİŞ NO\n34 TRS 901;${today};25,0;1.125,00;121500;=CMD('calc');FİŞ-K3-01`;
    const prevK3 = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: canonicalFuel } });
    assert.equal(prevK3.body.detectedProfile, 'TRUSS_CANONICAL');
    assert.equal(prevK3.body.satirlar[0].istasyon.startsWith("'="), true);
    assert.equal(prevK3.body.satirlar[0].formul_notrlendi.includes('istasyon'), true);
    assert.equal((await requestJson(srv.baseUrl, '/api/yakitlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: canonicalFuel } })).status, 201);

    const bakimCsv = `PLAKA;TARİH;İŞLEM;MALİYET;SAYAÇ;SERVİS ADI;FATURA NO;AÇIKLAMA\n06 TRS 42;${today};Periyodik Bakım;7.500,00;46000;Ankara Servis;BKM-E9-1;Filtre seti`;
    assert.equal((await requestJson(srv.baseUrl, '/api/bakimlar/toplu', { method: 'POST', token: tokAdmin, body: { csv_text: bakimCsv } })).status, 201);

    const turErr = await requestJson(srv.baseUrl, '/api/yakitlar/toplu', {
      method: 'POST', token: tokAdmin,
      body: { csv_text: `PLAKA;TARİH;TÜR;LİTRE;TUTAR\n34 TRS 901;${today};BAKIM;10;500` },
    });
    assert.equal(turErr.status, 422);
    assert.equal(turErr.body.code, 'TUR_UYUSMAZLIGI');

    const archErr = await requestJson(srv.baseUrl, '/api/yakitlar/toplu', {
      method: 'POST', token: tokAdmin,
      body: { csv_text: `PLAKA;TARİH;LİTRE;TUTAR\n16 TRS 888;${today};40;1800` },
    });
    assert.equal(archErr.status, 422);
    assert.equal(archErr.body.code, 'VEHICLE_ARCHIVED');

    const overRows = ['PLAKA;TARİH;LİTRE;TUTAR', ...Array.from({ length: 5001 }, () => `34 TRS 901;${today};10;450`)].join('\n');
    const rowLim = await requestJson(srv.baseUrl, '/api/yakitlar/toplu-onizleme', { method: 'POST', token: tokAdmin, body: { csv_text: overRows } });
    assert.equal(rowLim.status, 422);
    assert.equal(rowLim.body.code, 'IMPORT_ROW_LIMIT_EXCEEDED');
  });

  it('4) Üçlü Mühendislik Bütçesi: op <= 188.5 KB (leaks=0), yeni dosyalar <= 225L ve LedgerImport V2 seçicileri', async () => {
    const gateMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href);
    const distDir = path.join(ROOT_DIR, 'Frontend', 'dist');
    if (fs.existsSync(path.join(distDir, 'assets'))) {
      const chunkAudit = gateMod.auditDistChunks(distDir);
      assert.equal(chunkAudit.violations.length, 0);
      assert.ok(chunkAudit.maxOperationalChunkKb <= 188.5, `op bütçesi aşıldı: ${chunkAudit.maxOperationalChunkKb} KB`);
    }

    for (const [rel, cap] of [
      ['Backend/services/uttsFuelStatementParser.js', 215],
      ['Backend/services/fuelImportDedupeShield.js', 160],
      ['Backend/services/fuelImportService.js', 250],
      ['Backend/tests/evre9-b2b-p1-utts-import.test.js', 225],
      ['Frontend/src/services/api.js', 160],
    ]) {
      const lines = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(lines <= cap, `${rel} satır tavanı aşıldı: ${lines} > ${cap}`);
    }

    const uiImp = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/views/movements/LedgerImport.jsx'), 'utf8');
    const uiPrev = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/views/movements/LedgerImportPreview.jsx'), 'utf8');
    assert.match(uiImp, /data-testid="ledger-profile-select"/);
    assert.match(uiPrev, /data-testid="ledger-detected-profile"/);
    assert.match(uiPrev, /data-testid="ledger-skipped-duplicates"/);
  });
});
