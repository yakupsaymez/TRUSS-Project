const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT_DIR = path.resolve(__dirname, '../../..');
const loadEsm = (relPath) => import(pathToFileURL(path.join(ROOT_DIR, relPath)).href);

const SPLIT_IDS = new Set(['BUG-03', 'BUG-13', 'BUG-15', 'BUG-25']);

function buildExpectedCatalogIds() {
  const ids = [];
  for (let i = 1; i <= 28; i += 1) ids.push(`BUG-${String(i).padStart(2, '0')}`);
  for (let i = 1; i <= 16; i += 1) ids.push(`FE-BUG-${String(i).padStart(2, '0')}`);
  for (let i = 1; i <= 20; i += 1) ids.push(`PG-BUG-${String(i).padStart(2, '0')}`);
  return ids;
}

function assertBugLedgerContract() {
  const ledgerPath = path.join(ROOT_DIR, 'docs', 'audit', 'bug-ledger.json');
  assert.equal(fs.existsSync(ledgerPath), true, 'docs/audit/bug-ledger.json mevcut olmalı');
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));

  assert.deepEqual(ledger.summary, {
    total_cataloged_ids: 64,
    root_bugs_total: 60,
    root_bugs_closed: 60,
    root_bugs_open: 0,
    split_items_total: 4,
  });

  assert.equal(Array.isArray(ledger.root_bugs), true);
  assert.equal(ledger.root_bugs.length, 60);
  assert.equal(Array.isArray(ledger.split_and_feature_items), true);
  assert.equal(ledger.split_and_feature_items.length, 4);

  const rootIds = new Set();
  for (const b of ledger.root_bugs) {
    assert.equal(SPLIT_IDS.has(b.id), false, `${b.id} split_and_feature_items içinde olmalı`);
    assert.equal(b.status, 'CLOSED', `${b.id} CLOSED olmalı`);
    assert.ok(['P0', 'P1', 'P2'].includes(b.severity), `${b.id} severity geçersiz`);
    assert.ok(typeof b.wave === 'string' && b.wave.length > 0, `${b.id} wave zorunlu`);
    assert.ok(typeof b.summary === 'string' && b.summary.length >= 15, `${b.id} summary zorunlu`);
    assert.ok(Array.isArray(b.files) && b.files.length >= 1, `${b.id} files zorunlu`);
    for (const rel of b.files) {
      assert.equal(fs.existsSync(path.join(ROOT_DIR, rel)), true, `${b.id} eksik dosya: ${rel}`);
    }
    assert.equal(fs.existsSync(path.join(ROOT_DIR, b.regression_test)), true, `${b.id} eksik test: ${b.regression_test}`);
    rootIds.add(b.id);
  }
  assert.equal(rootIds.size, 60);
  assert.equal([...rootIds].filter((id) => id.startsWith('BUG-')).length, 24);
  assert.equal([...rootIds].filter((id) => id.startsWith('FE-BUG-')).length, 16);
  assert.equal([...rootIds].filter((id) => id.startsWith('PG-BUG-')).length, 20);

  const expectedSplitMap = {
    'BUG-03': { status: 'DEFERRED_PURE_FEATURE', ref: 'ADD-01' },
    'BUG-13': { status: 'CLOSED', ref: 'ADD-13 + OPUS-07' },
    'BUG-15': { status: 'CLOSED', ref: 'ADD-15' },
    'BUG-25': { status: 'CLOSED', ref: 'ADD-21' },
  };
  const splitMap = new Map(ledger.split_and_feature_items.map((x) => [x.id, x]));
  assert.equal(splitMap.size, 4);
  for (const [id, exp] of Object.entries(expectedSplitMap)) {
    const item = splitMap.get(id);
    assert.ok(item, `Eksik ayrık kayıt: ${id}`);
    assert.equal(item.evre1_cleanup_status, exp.status);
    assert.equal(item.evre2_feature_ref, exp.ref);
    for (const rel of item.files) {
      assert.equal(fs.existsSync(path.join(ROOT_DIR, rel)), true, `${id} eksik dosya: ${rel}`);
    }
    assert.equal(fs.existsSync(path.join(ROOT_DIR, item.regression_test)), true, `${id} eksik test: ${item.regression_test}`);
  }

  const allExpected = buildExpectedCatalogIds();
  const unionIds = new Set([...rootIds, ...splitMap.keys()]);
  assert.equal(unionIds.size, 64);
  for (const id of allExpected) {
    assert.equal(unionIds.has(id), true, `Matristeki ${id} bug-ledger.json içinde eksik`);
  }
}

async function assertW4ShowcaseContracts() {
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'Frontend/src/store/useVehicleStore.js')), false, 'useVehicleStore.js silinmiş olmalı');

  const loginSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/Login.jsx'), 'utf8');
  assert.equal(loginSrc.includes('organizasyon_kodu'), false);
  assert.equal(loginSrc.includes('Önizleme Oturumu Aç'), false);
  assert.equal(loginSrc.includes('useVehicleStore'), false);
  assert.equal(loginSrc.includes('to="/register"'), true);
  assert.equal(loginSrc.includes('to="/forgot-password"'), true);

  const submitSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/lib/submitLead.js'), 'utf8');
  assert.equal(/\b(?:readLedger|writeLedger|allocRef|contactKind|ticketRef|localStorage)\b/.test(submitSrc), false);

  const termSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/components/Terminal.jsx'), 'utf8');
  assert.equal(/\bgetHours\s*\(|\bgetMinutes\s*\(|\bgetSeconds\s*\(/.test(termSrc), false);
  assert.equal(/getUTCHours\(\)/.test(termSrc) && /getUTCMinutes\(\)/.test(termSrc) && /getUTCSeconds\(\)/.test(termSrc), true);
  const sampleDate = new Date('2026-11-28T22:05:09+03:00');
  const pad2 = (n) => String(n).padStart(2, '0');
  const expectedUtc = `${pad2(sampleDate.getUTCHours())}:${pad2(sampleDate.getUTCMinutes())}:${pad2(sampleDate.getUTCSeconds())} UTC`;
  assert.equal(expectedUtc, '19:05:09 UTC');
  assert.equal(termSrc.includes('formatTerminalUtc'), true);

  const stageSrc = fs.readFileSync(path.join(ROOT_DIR, 'Frontend/src/showcase/gl/Stage.js'), 'utf8');
  const onLostMatch = stageSrc.match(/const onLost\s*=\s*\(e\)\s*=>\s*\{([\s\S]*?)\};/);
  assert.ok(onLostMatch && onLostMatch[1].includes('cancelAnimationFrame(raf)') && /raf\s*=\s*0/.test(onLostMatch[1]));
  assert.equal(stageSrc.includes('rt?.depthTexture?.dispose()'), true);

  const dualMod = await loadEsm('scripts/seal-command-theme.mjs');
  const dualRes = dualMod.verifyDualDesignSeals({ rootDir: ROOT_DIR });
  assert.equal(dualRes.status, 'PASS', dualRes.details.join('; '));
}

module.exports = {
  ROOT_DIR,
  loadEsm,
  assertBugLedgerContract,
  assertW4ShowcaseContracts,
};
