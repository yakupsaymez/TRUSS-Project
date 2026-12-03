const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Joi = require('joi');
const { runMigrations } = require('../scripts/migrate');
const { stopAllRateLimiterCleanups } = require('../middlewares/rateLimiter');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { deleteAccount } = require('../services/accountLifecycleService');
const { renderVehicleIsgHtml } = require('../services/isgExportFormatter');
const { exportHareketlerCsv } = require('../services/raporQueryService');
const {
  pool, createTestOrg, createTestUser, takeExternalSnapshot, cleanupTestSuite,
} = require('./helpers/pgTestHarness');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

describe('EVRE 7 — PAKET 4A (UX-P2A): joiTrFormatter, KVKK HESABIMI SİL, İSG/CSV D-14 & Vitrin Gerçeklik Hizalaması', () => {
  let beforeSnap, orgA, sysAdmin, drvTr, drvAscii;

  before(async () => {
    await runMigrations(pool);
    await cleanupTestSuite();
    beforeSnap = await takeExternalSnapshot();

    orgA = await createTestOrg('uxp2a');
    sysAdmin = await createTestUser({ orgId: orgA.org_id, role: 'SYSTEM_ADMIN', tag: 'uxSys' });
    drvTr = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'uxDrvTr' });
    drvAscii = await createTestUser({ orgId: orgA.org_id, role: 'DRIVER', tag: 'uxDrvAsc' });

    const vehRes = await pool.query(
      `INSERT INTO araclar (org_id, plaka, marka, model, yil, guncel_km, sayac_tipi)
       VALUES ($1, '34UXP201', 'Ford', 'Transit', 2025, 14500, 'KM') RETURNING arac_id`,
      [orgA.org_id]
    );
    const aracId = vehRes.rows[0].arac_id;
    await pool.query(
      `INSERT INTO yakitlar (arac_id, yakit_tipi, tarih, litre, tutar, km, olusturan_user_id)
       VALUES ($1, 'Motorin', '2026-11-10', 45, 1980, 14200, $2)`,
      [aracId, sysAdmin.user_id]
    );
    await pool.query(
      `INSERT INTO bakimlar (arac_id, bakim_tipi, tarih, km, maliyet, olusturan_user_id)
       VALUES ($1, 'Periyodik Bakım', '2026-11-12', 14400, 4200, $2)`,
      [aracId, sysAdmin.user_id]
    );
  });

  after(async () => {
    await cleanupTestSuite();
    const afterSnap = await takeExternalSnapshot();
    stopAllRateLimiterCleanups();
    await pool.end();
    assert.deepEqual(afterSnap, beforeSnap);
  });

  it('1) joiTrFormatter (<= 80L): İngilizce Joi dönüşümü, 0 snake_case tırnak sızıntısı ve özel Türkçe .messages korunumu', () => {
    const formatterSrc = fs.readFileSync(path.join(ROOT_DIR, 'Backend/utils/joiTrFormatter.js'), 'utf8');
    assert.ok(countLines(formatterSrc) <= 80, 'joiTrFormatter.js <= 80L olmalı');

    const stdSchema = Joi.object({
      email: Joi.string().email({ tlds: { allow: false } }).required(),
      mevcut_sifre: Joi.string().min(8).required(),
      sayac_degeri: Joi.number().positive().required(),
      aktif_mi: Joi.boolean().required(),
    });

    const rReq = stdSchema.validate({});
    assert.equal(formatJoiError(rReq.error), 'E-posta adresi alanı zorunludur.');
    assert.equal(/"/.test(formatJoiError(rReq.error)), false);

    const rEmail = stdSchema.validate({ email: 'bozuk-eposta', mevcut_sifre: '12345678', sayac_degeri: 10, aktif_mi: true });
    assert.match(formatJoiError(rEmail.error), /E-posta adresi geçerli bir e-posta biçiminde olmalıdır/);

    const rMin = stdSchema.validate({ email: 'ali@firma.com', mevcut_sifre: '123', sayac_degeri: 10, aktif_mi: true });
    assert.equal(formatJoiError(rMin.error), 'Parola en az 8 karakter olmalıdır.');

    const rBool = stdSchema.validate({ email: 'ali@firma.com', mevcut_sifre: '12345678', sayac_degeri: 10, aktif_mi: 'evet' }, { convert: false });
    assert.match(formatJoiError(rBool.error), /Hesap durumu mantıksal/);

    const customTrSchema = Joi.object({
      belge_anahtari: Joi.string().custom((v, helpers) => (v.startsWith('http') ? helpers.error('belge.presigned') : v))
        .messages({ 'belge.presigned': 'Ön-imzalı belge URL’si kaydedilemez.' }),
    });
    const rCustom = customTrSchema.validate({ belge_anahtari: 'https://s3.example/x' });
    assert.equal(formatJoiError(rCustom.error), 'Ön-imzalı belge URL’si kaydedilemez.');
  });

  it('2) accountLifecycleService: "HESABIMI SİL" ve "HESABIMI SIL" çift kabulü + 409 LAST_SYSTEM_ADMIN mesaj kilidi', async () => {
    const outTr = await deleteAccount(
      { user_id: drvTr.user_id, org_id: orgA.org_id, role: 'DRIVER' },
      { mevcut_sifre: drvTr.rawPassword, onay_metni: 'HESABIMI SİL' }
    );
    assert.equal(outTr.islem, 'silindi');

    const outAscii = await deleteAccount(
      { user_id: drvAscii.user_id, org_id: orgA.org_id, role: 'DRIVER' },
      { mevcut_sifre: drvAscii.rawPassword, onay_metni: 'HESABIMI SIL' }
    );
    assert.equal(outAscii.islem, 'silindi');

    await assert.rejects(
      () => deleteAccount(
        { user_id: sysAdmin.user_id, org_id: orgA.org_id, role: 'SYSTEM_ADMIN' },
        { mevcut_sifre: sysAdmin.rawPassword, onay_metni: 'HESABIMI SİL' }
      ),
      (err) => {
        assert.equal(err.statusCode, 409);
        assert.equal(err.code, 'LAST_SYSTEM_ADMIN');
        assert.ok(err.message.includes('409') && err.message.includes('son aktif Sistem Yöneticisi'));
        return true;
      }
    );
  });

  it('3) isgExportFormatter A4 HTML (<= 145L, TSİ, Türkçe etiketler) ve Hareketler CSV YAKIT/BAKIM korunumu (D-14)', async () => {
    const fmtSrc = fs.readFileSync(path.join(ROOT_DIR, 'Backend/services/isgExportFormatter.js'), 'utf8');
    const isgSvcSrc = fs.readFileSync(path.join(ROOT_DIR, 'Backend/services/isgComplianceService.js'), 'utf8');
    assert.ok(countLines(fmtSrc) <= 145, 'isgExportFormatter.js <= 145L olmalı');
    assert.ok(countLines(isgSvcSrc) <= 215, 'isgComplianceService.js <= 215L olmalı');

    const html = renderVehicleIsgHtml({
      orgUnvan: 'Demir Saha A.Ş.',
      todayTr: '2026-12-03',
      generatedAt: '2026-12-03 15:30',
      gateVerdict: 'SAHA_GIRIS_UYGUN',
      blockingReasons: [],
      warnings: [],
      vehicle: { plaka: '34 UXP 201', marka: 'Ford', model: 'Transit', yil: 2025, kategori: 'Panelvan', aktif: true, guncelSayac: 14500, sayacTipi: 'KM', sahaAdi: 'Merkez Saha' },
      activeCustody: null,
      legalDates: {
        muayene: { date: '2027-05-01', daysRemaining: 149, status: 'GECERLI' },
        sigorta: { date: '2027-04-01', daysRemaining: 119, status: 'GECERLI' },
        kasko: { date: '2027-04-15', daysRemaining: 133, status: 'GECERLI' },
      },
      openComplianceWorkOrders: [],
      lastInspection: {
        muayeneTarihi: '2026-12-01', muayeneTipi: 'TESLIM_ALMA', genelSonuc: 'TEMIZ', inspectorName: 'Ali Veli', defectCount: 0,
        items: [{ label: 'Lastikler', status: 'OK' }],
      },
      vaultSummary: { totalCount: 0 },
      vaultDocuments: [],
      verificationHash: 'a'.repeat(64),
    });

    assert.match(html, /ŞANTİYE \/ İSG VARLIK UYGUNLUK BELGESİ/);
    assert.match(html, /@media print/);
    assert.match(html, /\(TSİ\)/);
    assert.match(html, /Teslim Alma/);
    assert.match(html, /TEMİZ/);
    assert.match(html, /SAĞLAM/);
    assert.equal(html.includes('(SAHA_GIRIS_UYGUN)'), false);

    const csvOut = await exportHareketlerCsv({
      user_id: sysAdmin.user_id, org_id: orgA.org_id, role: 'SYSTEM_ADMIN', yetkiler: { finans: true },
    }, { tip: 'TUMU' });
    assert.match(csvOut.csv, /Tutar \(₺\)/);
    assert.match(csvOut.csv, /Kayıt No/);
    assert.ok(csvOut.csv.includes('YAKIT') && csvOut.csv.includes('BAKIM'));
  });

  it('4) Vitrin gerçeklik/Türkçe hizalaması ve gl/** + styles.css 0 B diff dokunulmazlığı', () => {
    const chapterSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/components/Chapter.jsx'), 'utf8');
    const cockpitSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/components/os/Cockpit.jsx'), 'utf8');
    const chronoSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/components/chapters/ChronoChart.jsx'), 'utf8');
    const vaultSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/components/chapters/VaultSigner.jsx'), 'utf8');
    const termSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/components/Terminal.jsx'), 'utf8');
    const forgotSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/pages/ForgotPasswordPage.jsx'), 'utf8');

    assert.ok(chapterSrc.includes('İNTERAKTİF MİMARİ ÖNİZLEME'));
    assert.ok(cockpitSrc.includes('İNTERAKTİF MİMARİ ÖNİZLEME'));
    assert.ok(chronoSrc.includes('422 SAYAC_KRONOLOJİ İHLALİ'));
    assert.ok(chronoSrc.includes('YÜKSEK GÜNLÜK ARTIŞ UYARISI (1500 KM / 24 SMH)'));
    assert.ok(countLines(chronoSrc) < 300);
    assert.ok(vaultSrc.includes('expires: 300') && vaultSrc.includes('300 sn'));
    assert.equal(vaultSrc.includes('900 sn'), false);
    assert.ok(termSrc.includes('v3.5 · PostgreSQL 16 (Kurum İzolasyonu + Satır Kilidi) · Bellek-içi Hız Kalkanı · Step-Up 2FA'));
    assert.equal(forgotSrc.includes('yapılandırıldığında'), false);

    const diffStat = execFileSync('git', ['diff', '--name-only', 'Frontend/src/showcase/gl', 'Frontend/src/showcase/styles.css'], {
      cwd: ROOT_DIR, encoding: 'utf8',
    }).trim();
    assert.equal(diffStat, '');
  });
});
