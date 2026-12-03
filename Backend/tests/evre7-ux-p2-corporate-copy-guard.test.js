const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Joi = require('joi');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { renderVehicleIsgHtml, serializeFleetIsgCsv } = require('../services/isgExportFormatter');
const { validateClosureInput } = require('../services/accountLifecycleService');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

const RED_EXCLUDED_FE = new Set([
  'Frontend/src/dashboard/data/liveAdapter.js',
  'Frontend/src/dashboard/data/liveOpsAdapter.js',
]);

const HARD_DB_LEAK_RE = /\b(?:parca_takip|acik_sayisi|token_versiyon|sayac_okumalari|denetim_kayitlari|zimmet_muayeneleri|arac_sofor_atamalari)\b/;

function walkJsxFiles(relDir, out = []) {
  const absDir = path.join(ROOT_DIR, relDir);
  if (!fs.existsSync(absDir)) return out;
  for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
    const abs = path.join(absDir, ent.name);
    const rel = path.relative(ROOT_DIR, abs).replace(/\\/g, '/');
    if (ent.isDirectory()) walkJsxFiles(rel, out);
    else if (/\.(?:js|jsx)$/.test(ent.name) && !RED_EXCLUDED_FE.has(rel)) out.push(rel);
  }
  return out;
}

function stripJsComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

describe('EVRE 7 — UX-P2B (4/4): Kurumsal Türkçe Görünür Yüzey, Joi/ASCII Hata ve İSG/KVKK CI Dil Kalkanı', () => {
  it('1) Görünür JSX Metin Yüzeyi & 18 Çekmece (B-06..B-62): 0 ham tablo/alan, HTTP şeridi veya rol enum sızıntısı', () => {
    const feFiles = ['pages', 'components', 'showcase', 'dashboard'].flatMap((d) => walkJsxFiles(`Frontend/src/${d}`));
    assert.ok(feFiles.length >= 140, `Taranan FE dosya sayısı beklenenden düşük: ${feFiles.length}`);

    const violations = [];
    for (const rel of feFiles) {
      const clean = stripJsComments(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      for (const m of clean.matchAll(/<[A-Za-z][^<>]*>([^<>{}]+)<(?=\/?[A-Za-z])/g)) {
        if (HARD_DB_LEAK_RE.test(m[1])) violations.push(`${rel} [JSX]: ${m[1].trim().slice(0, 80)}`);
      }
      for (const m of clean.matchAll(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g)) {
        if (HARD_DB_LEAK_RE.test(m[0])) violations.push(`${rel} [STR]: ${m[0].slice(0, 80)}`);
      }
    }
    assert.deepEqual(violations, [], `Görünür JSX / UI sabitlerinde ham şema sızıntısı:\n${violations.join('\n')}`);

    for (const roleFile of [
      'Frontend/src/dashboard/components/drawers/TeamUserCreateDrawer.jsx',
      'Frontend/src/dashboard/components/drawers/TeamPasswordResetModal.jsx',
    ]) {
      const src = fs.readFileSync(path.join(ROOT_DIR, roleFile), 'utf8');
      for (const trRole of ['Sistem Yöneticisi', 'Filo Yöneticisi', 'Sürücü / Operatör']) {
        assert.equal(src.includes(trRole), true, `${roleFile} içinde '${trRole}' etiketi eksik`);
      }
      assert.equal(/DRIVER\s*·|FLEET_MANAGER\s*·|SYSTEM_ADMIN\s*·|token_version/.test(src), false, `${roleFile} ham rol/token_version sızdırıyor`);
    }
    const createSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/TeamUserCreateDrawer.jsx'), 'utf8');
    for (const val of ["['DRIVER',", "['FLEET_MANAGER',", "['SYSTEM_ADMIN',"]) {
      assert.equal(createSrc.includes(val), true, `TeamUserCreateDrawer form value anahtarı korunmalı: ${val}`);
    }

    const wave4Drawers = [
      'AssetFormFields.jsx', 'FuelEntryDrawer.jsx', 'FuelDeleteModal.jsx', 'MaintEntryDrawer.jsx',
      'MaintDeleteModal.jsx', 'PartFormDrawer.jsx', 'PartActionModal.jsx', 'InspectionComposerDrawer.jsx',
      'LocationUpdateDrawer.jsx', 'OfflineOutboxDrawer.jsx', 'StepUpOtpDrawer.jsx', 'TeamUserCreateDrawer.jsx',
      'TeamPermissionsDrawer.jsx', 'TeamPasswordResetModal.jsx', 'TelematicsBridgeDrawer.jsx',
      'WoCancelModal.jsx', 'WoCompleteDrawer.jsx', 'WoEditDrawer.jsx',
    ];
    for (const name of wave4Drawers) {
      const rel = `Frontend/src/dashboard/components/drawers/${name}`;
      const raw = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
      assert.ok(countLines(raw) < 300, `${rel} 300L sınırını aştı`);
      assert.equal(/(?:POST|PUT|PATCH|DELETE|GET)\s+\/api\//.test(raw), false, `${rel} ham HTTP /api şeridi içeriyor`);
      assert.equal(/SIFIRLA_PARCALAR|red_iptal_nedeni\s*\(|telematik_paketi|webhook_url|hmac_secret|NUMERIC\(12,1\)|ORDER BY id ASC|BTRIM \+ LOWER|KALEMLER JSONB/.test(raw), false, `${rel} ham SQL/snake_case içeriyor`);
    }
  });

  it('2) Joi & ASCII Hata Kalkanı: 0 İngilizce Joi / "snake_case" sızıntısı ve bakimWriteService istemci Türkçe çevirisi', () => {
    const schema = Joi.object({
      arac_id: Joi.number().integer().positive().required(),
      kurumsal_eposta: Joi.string().trim().empty('').email().required(),
      sayac_degeri: Joi.number().min(0).required(),
      depo_kapasitesi_l: Joi.number().positive().required(),
      hedef_tuketim: Joi.string().min(3).required(),
      aktif_mi: Joi.boolean().required(),
      yetkiler: Joi.string().valid('OKU', 'YAZ').required(),
    });
    const badInputs = [
      {},
      { arac_id: 'abc' },
      { arac_id: 1, kurumsal_eposta: '' },
      { arac_id: 1, kurumsal_eposta: 'a@b.tr', sayac_degeri: 'x' },
      { arac_id: 1, kurumsal_eposta: 'a@b.tr', sayac_degeri: 10, depo_kapasitesi_l: -5 },
      { arac_id: 1, kurumsal_eposta: 'a@b.tr', sayac_degeri: 10, depo_kapasitesi_l: 50, hedef_tuketim: 'a' },
      { arac_id: 1, kurumsal_eposta: 'a@b.tr', sayac_degeri: 10, depo_kapasitesi_l: 50, hedef_tuketim: 'abc', aktif_mi: true, yetkiler: 'YOK' },
      { arac_id: 1, kurumsal_eposta: 'a@b.tr', sayac_degeri: 10, depo_kapasitesi_l: 50, hedef_tuketim: 'abc', aktif_mi: true, yetkiler: 'OKU', gizli_sutun: 1 },
    ];
    for (const sample of badInputs) {
      const { error } = schema.validate(sample);
      const msg = formatJoiError(error);
      assert.ok(msg.length >= 6);
      assert.equal(/must be a|is required|is not allowed to be empty/i.test(msg), false, `İngilizce Joi sızıntısı: ${msg}`);
      assert.equal(/"[a-z0-9_.]+"/i.test(msg), false, `Tırnaklı snake_case sızıntısı: ${msg}`);
    }

    const woMutSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/data/workOrderMutations.js'), 'utf8');
    const maintClientSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/maintPartsClient.js'), 'utf8');
    const bakimWriteSrc = fs.readFileSync(path.join(ROOT_DIR, 'Backend/services/bakimWriteService.js'), 'utf8');
    assert.match(maintClientSrc, /import\s*\{[^}]*localizeApiMessage[^}]*\}\s*from\s*'\.\.\/\.\.\/data\/workOrderMutations\.js'/);
    assert.match(maintClientSrc, /localizeApiMessage\(/);
    assert.equal(bakimWriteSrc.includes('Bakim kaydi bulunamadi'), true);

    const blockMatch = woMutSrc.match(/const TR_ERR_WORDS = \{[\s\S]*?export const localizeApiMessage = [^\n]+;/);
    assert.ok(blockMatch, 'workOrderMutations.js içinde localizeApiMessage bloğu bulunamadı');
    const ctx = {};
    vm.runInNewContext(`${blockMatch[0].replace('export const ', 'const ')}\nthis.localizeApiMessage = localizeApiMessage;`, ctx);

    assert.equal(ctx.localizeApiMessage('Arac bulunamadi'), 'Araç bulunamadı');
    assert.equal(ctx.localizeApiMessage('Bakim kaydi bulunamadi veya yetkiniz yok.'), 'Bakım kaydı bulunamadı veya yetkiniz yok.');
    assert.equal(ctx.localizeApiMessage('Bu aracı duzenlemek icin yetkiniz yoktur.'), 'Bu aracı düzenlemek için yetkiniz yoktur.');
    assert.equal(ctx.localizeApiMessage('Parca kaydi bulunamadi'), 'Parça kaydı bulunamadı');
    assert.equal(ctx.localizeApiMessage('Gecersiz sayac hatasi'), 'Geçersiz sayaç hatası');
  });

  it('3) İSG HTML / CSV, Satır Tavanları ve KVKK HESABIMI SİL / HESABIMI SIL Çift Kabul Kilidi', () => {
    const caps = [
      ['Backend/services/isgExportFormatter.js', 145],
      ['Backend/services/isgComplianceService.js', 215],
      ['Frontend/src/dashboard/components/dossier/IsgComplianceDrawer.jsx', 185],
      ['Frontend/src/dashboard/components/drawers/CustodyLookupDrawer.jsx', 195],
      ['Frontend/src/dashboard/Dashboard.jsx', 230],
      ['Frontend/src/services/api.js', 160],
      ['Backend/tests/evre7-ux-p2-corporate-copy-guard.test.js', 210],
    ];
    for (const [rel, cap] of caps) {
      const lines = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(lines > 0 && lines <= cap, `${rel} satır tavanı aşıldı: ${lines} > ${cap}`);
    }

    const html = renderVehicleIsgHtml({
      orgUnvan: 'TRUSS Lojistik <A.Ş.>', todayTr: '2026-12-03', generatedAt: '2026-12-03 18:00',
      gateVerdict: 'SAHA_GIRIS_UYGUN', blockingReasons: [], warnings: ['Kasko yaklaşıyor'],
      vehicle: { plaka: '34 TRS 101', marka: 'Mercedes', model: 'Actros', yil: 2024, kategori: 'Çekici', aktif: true, guncelSayac: 182400, sayacTipi: 'KM', sahaAdi: 'Gebze' },
      activeCustody: { driverName: 'Murat Kaya' },
      legalDates: {
        muayene: { date: '2027-05-01', daysRemaining: 149, status: 'GECERLI' },
        sigorta: { date: '2026-12-20', daysRemaining: 17, status: 'YAKLASIYOR_30G' },
        kasko: { date: null, daysRemaining: null, status: 'TANIMSIZ' },
      },
      lastInspection: { muayeneTarihi: '2026-12-01', muayeneTipi: 'TESLIM_ALMA', genelSonuc: 'TEMIZ', inspectorName: 'Murat Kaya', defectCount: 0, items: [{ label: 'Fren', status: 'OK' }] },
      vaultSummary: { totalCount: 1 },
      vaultDocuments: [{ varlikTipi: 'is_emri', orijinalAd: 'rapor.pdf', mimeTipi: 'application/pdf', boyutBayt: 2048, yuklenmeTarihi: '2026-12-01T10:00:00Z' }],
      openComplianceWorkOrders: [{ isEmriId: 42, baslik: 'Far ayarı', durum: 'serviste' }],
      verificationHash: 'a'.repeat(64),
    });
    assert.equal(html.includes('SAHA GİRİŞİNE UYGUN') && html.includes('Teslim Alma') && html.includes('30 GÜN İÇİNDE DOLUYOR') && html.includes('İş Emri'), true);
    assert.equal(html.includes('<A.Ş.>') || /SAHA_GIRIS_UYGUN|TESLIM_ALMA|YAKLASIYOR_30G/.test(html), false);

    const csv = serializeFleetIsgCsv([{ plaka: '34 TRS 101', kapi_karari: 'SAHA GİRİŞİNE UYGUN' }]);
    assert.equal(csv.startsWith('\uFEFFPlaka,Marka / Model,Kategori,Saha / Konum,Varlık Durumu,Sayaç Tipi,Güncel Sayaç,İSG Kapı Kararı,'), true);

    const kvkkCardSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/dashboard/views/settings/SettingsKvkkDeleteCard.jsx'), 'utf8');
    const kvkkMatch = kvkkCardSrc.match(/const CONFIRM_PHRASE = [^\n]+;\nconst isValidConfirmPhrase = [^\n]+;/);
    assert.ok(kvkkMatch, 'SettingsKvkkDeleteCard çift kabul doğrulayıcısı bulunamadı');
    const feKvkk = {};
    vm.runInNewContext(`${kvkkMatch[0]}\nthis.isValid = isValidConfirmPhrase;`, feKvkk);

    for (const okPhrase of ['HESABIMI SİL', 'HESABIMI SIL', '  hesabımı sil  ']) {
      assert.equal(feKvkk.isValid(okPhrase), true, `FE KVKK '${okPhrase}' kabul etmeli`);
      assert.equal(validateClosureInput({ mevcut_sifre: 'Guvenli123!', onay_metni: okPhrase }).requireCredentials, true);
    }
    assert.equal(feKvkk.isValid('HESABIMI KAPAT'), false);
    assert.throws(() => validateClosureInput({ mevcut_sifre: 'Guvenli123!', onay_metni: 'HESABIMI KAPAT' }), { code: 'INVALID_CONFIRMATION_PHRASE' });
  });
});
