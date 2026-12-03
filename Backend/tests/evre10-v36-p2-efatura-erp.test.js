const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { bugunTR } = require('../utils/dateUtils');
const { resetAllRateLimiters, stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const { setTenantReadOnlyState, invalidateTenantReadOnlyCache } = require('../services/tenantProvisioningService');
const {
  pool, startTestServer, requestJson, createTestOrg, createTestUser, loginUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

function parseCsvRow(line) {
  const cols = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQ) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') inQ = false; else cur += ch; }
    else if (ch === '"') inQ = true;
    else if (ch === ',') { cols.push(cur); cur = ''; }
    else cur += ch;
  }
  cols.push(cur);
  return cols;
}

function buildUblXml({ id, ettn, date, note = '', currency = 'TRY', netTl, kdvTl, brutTl, b64 = '', lines = [] }) {
  const ext = b64 ? `<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent>EXT</ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>` : '';
  const att = b64 ? `<cac:AdditionalDocumentReference><cbc:ID>XSLT</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/xml" encodingCode="Base64">${b64}</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>` : '';
  const lineXml = lines.map((l, i) => `<cac:InvoiceLine><cbc:ID>${i + 1}</cbc:ID><cbc:InvoicedQuantity unitCode="${l.unit || 'C62'}">${l.qty ?? 1}</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="${currency}">${l.net}</cbc:LineExtensionAmount><cbc:Note>${l.note || ''}</cbc:Note><cac:TaxTotal><cbc:TaxAmount currencyID="${currency}">${l.kdv || '0.00'}</cbc:TaxAmount><cac:TaxSubtotal><cbc:Percent>20</cbc:Percent></cac:TaxSubtotal></cac:TaxTotal><cac:Item><cbc:Name>${l.ad}</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="${currency}">${l.net}</cbc:PriceAmount></cac:Price></cac:InvoiceLine>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">${ext}<cbc:ProfileID>TICARIFATURA</cbc:ProfileID><cbc:ID>${id}</cbc:ID><cbc:UUID>${ettn}</cbc:UUID><cbc:IssueDate>${date}</cbc:IssueDate><cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode><cbc:Note>${note}</cbc:Note><cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>${att}<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">9876543210</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Anadolu Servis ve Enerji A.Ş.</cbc:Name></cac:PartyName></cac:Party></cac:AccountingSupplierParty><cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Test Filo A.Ş.</cbc:Name></cac:PartyName></cac:Party></cac:AccountingCustomerParty><cac:TaxTotal><cbc:TaxAmount currencyID="${currency}">${kdvTl}</cbc:TaxAmount></cac:TaxTotal><cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="${currency}">${netTl}</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="${currency}">${netTl}</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="${currency}">${brutTl}</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="${currency}">${brutTl}</cbc:PayableAmount></cac:LegalMonetaryTotal>${lineXml}</Invoice>`;
}

describe('EVRE 10 — V3.6-P2: GİB UBL-TR 2.1 e-Fatura Mutabakat Denetçisi & Kuruş-Dengeli Logo/Mikro/SAP ERP İhracı', () => {
  let srv, beforeSnap, org, tokAdm, tokNoFin, tokDrv, today, v201, v202;

  before(async () => {
    invalidateTenantReadOnlyCache();
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();
    srv = await startTestServer();
    today = bugunTR();
    org = await createTestOrg('v36p2');
    await pool.query('UPDATE organizations SET vergi_no = $1 WHERE org_id = $2', ['1234567890', org.org_id]);
    const adm = await createTestUser({ orgId: org.org_id, role: 'SYSTEM_ADMIN', tag: 'p2Adm' });
    const noFin = await createTestUser({ orgId: org.org_id, role: 'FLEET_MANAGER', tag: 'p2NoFin', yetkiler: { finans: false, yakit: true, bakim: true, envanter: true } });
    const drv = await createTestUser({ orgId: org.org_id, role: 'DRIVER', tag: 'p2Drv', yetkiler: { yakit: true } });
    tokAdm = (await loginUser(srv.baseUrl, adm.email)).body.token;
    tokNoFin = (await loginUser(srv.baseUrl, noFin.email)).body.token;
    tokDrv = (await loginUser(srv.baseUrl, drv.email)).body.token;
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
          ['DELETE FROM yakit_anomalileri WHERE org_id = $1 OR arac_id = ANY($2::int[])', [org.org_id, aracIds]],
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

  it('1) XXE Güvenlik Kalkanı (422 UBL_XML_UNSAFE_ENTITY), İstemci Ön-Sıyırma & 300 KB Base64 XSLT Sıyırma', async () => {
    const clientSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/efaturaErpClient.js'), 'utf8');
    const fnMatch = clientSrc.match(/export function compactUblXmlForWire\(xml\)\s*\{[\s\S]*?\n\}/);
    assert.ok(fnMatch, 'compactUblXmlForWire bulunamadı');
    const ctx = {};
    vm.runInNewContext(`${fnMatch[0].replace('export ', '')}\nthis.compact = compactUblXmlForWire;`, ctx);

    const xxeXml = '<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Invoice><cbc:ID>XXE1</cbc:ID></Invoice>';
    assert.equal(ctx.compact(xxeXml), xxeXml);
    const rXxe = await requestJson(srv.baseUrl, '/api/raporlar/efatura-mutabakat', { method: 'POST', token: tokAdm, body: { faturalar: [{ dosya_adi: 'xxe.xml', xml_metni: xxeXml }] } });
    assert.deepEqual([rXxe.status, rXxe.body.code], [422, 'UBL_XML_UNSAFE_ENTITY']);

    const heavyXml = buildUblXml({ id: 'EFA2026000000100', ettn: 'aaaa1111-2222-3333-4444-555555555100', date: today, netTl: '1000.00', kdvTl: '200.00', brutTl: '1200.00', b64: 'A'.repeat(310_000), lines: [{ ad: 'Genel Kontrol', net: '1000.00', kdv: '200.00' }] });
    assert.ok(heavyXml.length > 300_000 && ctx.compact(heavyXml).length < 3_500);
    const rHeavy = await requestJson(srv.baseUrl, '/api/raporlar/efatura-mutabakat', { method: 'POST', token: tokAdm, body: { faturalar: [{ dosya_adi: 'heavy.xml', xml_metni: heavyXml }] } });
    assert.deepEqual([rHeavy.status, rHeavy.body.results[0].verdict], [200, 'PLAKA_BULUNAMADI']);
  });

  it('2) Servis İş Emri Kalem Denetimi, Fazla Fatura Sapması, Tam Mutabakat & Parti İçi Mükerrer ETTN', async () => {
    const rVeh = await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdm, body: { plaka: '34 EFA 201', kategori: 'Çekici', marka: 'Mercedes-Benz', model: 'Actros', yil: 2024, guncel_km: 40000, sayac_tipi: 'KM' } });
    v201 = rVeh.body.arac.arac_id;
    await pool.query('UPDATE araclar SET son_konum_adi = $1 WHERE arac_id = $2', ['Mersin Liman Şantiyesi', v201]);
    await pool.query(
      `INSERT INTO is_emirleri (org_id, arac_id, baslik, kategori, durum, tahmini_maliyet, kalemler, planlanan_tarih)
       VALUES ($1, $2, 'Ön Fren Revizyonu', 'ariza', 'serviste', 9000, $3::jsonb, $4::date)`,
      [org.org_id, v201, JSON.stringify([{ ad: 'Ön Fren Balata Seti', miktar: 1, birim_fiyat: 9000, tutar: 9000 }]), today]
    );

    const overXml = buildUblXml({ id: 'EFA2026000000201', ettn: 'bbbb1111-2222-3333-4444-555555555201', date: today, note: 'Plaka: 34 EFA 201', netTl: '11500.00', kdvTl: '2300.00', brutTl: '13800.00', lines: [{ ad: 'Ön Fren Balata Seti', net: '9000.00', kdv: '1800.00' }, { ad: 'Klima Gazı Dolumu', net: '2500.00', kdv: '500.00' }] });
    const rOver = await requestJson(srv.baseUrl, '/api/raporlar/efatura-mutabakat', { method: 'POST', token: tokAdm, body: { faturalar: [{ dosya_adi: 'over.xml', xml_metni: overXml }] } });
    assert.deepEqual([rOver.status, rOver.body.results[0].verdict, rOver.body.results[0].trussEslesenTl, rOver.body.results[0].unapprovedLines[0]?.ad], [200, 'FAZLA_FATURA_SAPMASI', 9000, 'Klima Gazı Dolumu']);

    const exactXml = buildUblXml({ id: 'EFA2026000000202', ettn: 'bbbb1111-2222-3333-4444-555555555202', date: today, note: '34 EFA 201', netTl: '9000.00', kdvTl: '1800.00', brutTl: '10800.00', lines: [{ ad: 'Ön Fren Balata Seti', net: '9000.00', kdv: '1800.00' }] });
    const rMatch = await requestJson(srv.baseUrl, '/api/raporlar/efatura-mutabakat', { method: 'POST', token: tokAdm, body: { faturalar: [{ dosya_adi: 'ok.xml', xml_metni: exactXml }, { dosya_adi: 'dup.xml', xml_metni: exactXml }] } });
    assert.deepEqual(rMatch.body.results.map((x) => x.verdict), ['TAM_MUTABAKAT_KDV_HARIC', 'MUKERRER_FATURA']);
  });

  it('3) Çok-Plakalı UTTS Akaryakıt Faturası: Yabancı Plaka (35 YAB 999) & Kayıtsız Harcama Yakalayıcı', async () => {
    const rSmh = await requestJson(srv.baseUrl, '/api/araclar/ekle', { method: 'POST', token: tokAdm, body: { plaka: '06 EFA 202', kategori: 'İş Makinesi', marka: 'CAT', model: '336', yil: 2024, guncel_calisma_saati: 1200, sayac_tipi: 'SMH' } });
    v202 = rSmh.body.arac.arac_id;
    await pool.query('UPDATE araclar SET son_konum_adi = $1 WHERE arac_id = $2', ['Ankara Metro Şantiyesi', v202]);
    await requestJson(srv.baseUrl, '/api/yakitlar', { method: 'POST', token: tokAdm, body: { arac_id: v201, tarih: today, litre: 28.5, tutar: 1234.57, km: 40450 } });

    const uttsForeign = buildUblXml({ id: 'EFA2026000000301', ettn: 'cccc1111-2222-3333-4444-555555555301', date: today, netTl: '4528.81', kdvTl: '905.76', brutTl: '5434.57', lines: [{ ad: 'Motorin UTTS 34 EFA 201', unit: 'LTR', qty: 28.5, net: '1028.81', kdv: '205.76' }, { ad: 'Motorin UTTS 06 EFA 202', unit: 'LTR', qty: 50, net: '2000.00', kdv: '400.00' }, { ad: 'Motorin UTTS 35 YAB 999', unit: 'LTR', qty: 35, net: '1500.00', kdv: '300.00' }] });
    const rFor = await requestJson(srv.baseUrl, '/api/raporlar/efatura-mutabakat', { method: 'POST', token: tokAdm, body: { faturalar: [{ dosya_adi: 'utts-foreign.xml', xml_metni: uttsForeign }] } });
    assert.deepEqual([rFor.body.results[0].verdict, rFor.body.results[0].foreignPlates], ['YABANCI_PLAKA', ['35 YAB 999']]);

    const uttsUnreg = buildUblXml({ id: 'EFA2026000000302', ettn: 'cccc1111-2222-3333-4444-555555555302', date: today, netTl: '2000.00', kdvTl: '400.00', brutTl: '2400.00', lines: [{ ad: 'Motorin UTTS 06 EFA 202', unit: 'LTR', qty: 50, net: '2000.00', kdv: '400.00' }] });
    const rUnreg = await requestJson(srv.baseUrl, '/api/raporlar/efatura-mutabakat', { method: 'POST', token: tokAdm, body: { faturalar: [{ dosya_adi: 'utts-unreg.xml', xml_metni: uttsUnreg }] } });
    assert.equal(rUnreg.body.results[0].verdict, 'KAYITSIZ_HARCAMA');
  });

  it('4) Sıfır-Şema TDHP Hesap Planı & 3 ERP Profilinde (LOGO_TIGER, MIKRO, SAP_FI) Tam Kuruş Dengesi', async () => {
    const customPlan = { yakit_hesap_kodu: '760.10.001', bakim_hesap_kodu: '760.20.001', kdv_hesap_kodu: '191.10.020', satici_hesap_kodu: '320.99.001', sirket_kodu: '2400', varsayilan_kdv_orani: 20 };
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/muhasebe-plani', { method: 'PUT', token: tokAdm, body: customPlan })).status, 200);
    assert.deepEqual((await requestJson(srv.baseUrl, '/api/raporlar/muhasebe-plani', { token: tokAdm })).body.plan, customPlan);
    await requestJson(srv.baseUrl, '/api/bakimlar', { method: 'POST', token: tokAdm, body: { arac_id: v202, bakim_tipi: 'Hidrolik Bakım', tarih: today, km: 1210, maliyet: 4321.13 } });

    for (const profil of ['LOGO_TIGER', 'MIKRO', 'SAP_FI']) {
      const res = await fetch(`${srv.baseUrl}/api/raporlar/export/muhasebe-mahsup?profil=${profil}&baslangic=${today}&bitis=${today}&kapsam=TUMU&kdv_orani=20`, { headers: { Authorization: `Bearer ${tokAdm}` } });
      const buf = Buffer.from(await res.arrayBuffer());
      const text = buf.toString('utf8');
      assert.deepEqual([res.status, buf[0], buf[1], buf[2], res.headers.get('x-journal-balanced')], [200, 0xef, 0xbb, 0xbf, '1']);
      for (const token of ['760.10.001', '760.20.001', '191.10.020', '320.99.001', 'Mersin Liman Şantiyesi', 'Ankara Metro Şantiyesi']) assert.ok(text.includes(token), `${profil} '${token}' eksik`);
      let borcKurus = 0, alacakKurus = 0;
      for (const line of text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1)) {
        const c = parseCsvRow(line);
        if (profil === 'LOGO_TIGER') { borcKurus += Math.round(Number(c[5]) * 100); alacakKurus += Math.round(Number(c[6]) * 100); }
        else if (profil === 'MIKRO') { borcKurus += Math.round(Number(c[6]) * 100); alacakKurus += Math.round(Number(c[7]) * 100); }
        else { const amt = Math.round(Number(c[8]) * 100); if (c[9] === 'S') borcKurus += amt; else alacakKurus += amt; }
      }
      assert.deepEqual([borcKurus, alacakKurus], [555570, 555570]);
    }
  });

  it('5) MODEL 3 RBAC (403), Askıdaki Kiracı Kalkanı, Satır Tavanları & Paket (dash-core < 184.0 KB, op <= 188.5 KB) Kilidi', async () => {
    const minXml = buildUblXml({ id: 'EFA2026000000501', ettn: 'dddd1111-2222-3333-4444-555555555501', date: today, note: '34 EFA 201', netTl: '9000.00', kdvTl: '1800.00', brutTl: '10800.00', lines: [{ ad: 'Ön Fren Balata Seti', net: '9000.00', kdv: '1800.00' }] });
    for (const tok of [tokDrv, tokNoFin]) {
      assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/efatura-mutabakat', { method: 'POST', token: tok, body: { faturalar: [{ dosya_adi: 't.xml', xml_metni: minXml }] } })).status, 403);
      assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/muhasebe-plani', { token: tok })).status, 403);
      assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/muhasebe-plani', { method: 'PUT', token: tok, body: { sirket_kodu: '1000' } })).status, 403);
      assert.equal((await fetch(`${srv.baseUrl}/api/raporlar/export/muhasebe-mahsup`, { headers: { Authorization: `Bearer ${tok}` } })).status, 403);
    }

    await setTenantReadOnlyState({ orgId: org.org_id, suspended: true, reason: 'P2 askı testi', actorLabel: 'test' });
    assert.equal((await requestJson(srv.baseUrl, '/api/raporlar/efatura-mutabakat', { method: 'POST', token: tokAdm, body: { faturalar: [{ dosya_adi: 't.xml', xml_metni: minXml }] } })).status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/api/raporlar/export/muhasebe-mahsup`, { headers: { Authorization: `Bearer ${tokAdm}` } })).status, 200);
    const suspPut = await requestJson(srv.baseUrl, '/api/raporlar/muhasebe-plani', { method: 'PUT', token: tokAdm, body: { sirket_kodu: '3000' } });
    assert.deepEqual([suspPut.status, suspPut.body.code], [403, 'TENANT_READ_ONLY_SUSPENDED']);
    await setTenantReadOnlyState({ orgId: org.org_id, suspended: false, reason: 'P2 askı kaldırıldı', actorLabel: 'test' });

    for (const [rel, cap] of [
      ['Frontend/src/dashboard/components/ShellActionHost.jsx', 95], ['Frontend/src/dashboard/components/CommandPaletteModal.jsx', 190],
      ['Frontend/src/dashboard/charts/TcoPanels.jsx', 245], ['Frontend/src/dashboard/views/Movements.jsx', 255],
      ['Frontend/src/dashboard/Dashboard.jsx', 230], ['Frontend/src/services/api.js', 160],
      ['Backend/services/ublTrInvoiceParser.js', 205], ['Backend/services/efaturaReconcileService.js', 215],
      ['Backend/services/erpAccountingExportService.js', 215], ['Backend/controllers/efaturaErpController.js', 130],
      ['Frontend/src/dashboard/components/drawers/efaturaErpClient.js', 100], ['Frontend/src/dashboard/components/drawers/EfaturaAuditTab.jsx', 195],
      ['Frontend/src/dashboard/components/drawers/ErpJournalExportTab.jsx', 190], ['Frontend/src/dashboard/components/drawers/EfaturaErpDrawer.jsx', 95],
      ['Backend/tests/evre10-v36-p2-efatura-erp.test.js', 215],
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
