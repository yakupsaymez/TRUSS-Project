const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT_DIR = path.resolve(__dirname, '../..');
const countLines = (raw) => (!raw ? 0 : raw.endsWith('\n') ? raw.split('\n').length - 1 : raw.split('\n').length);

function verifyFinderAt(modules, r0, c0) {
  for (let dr = 0; dr < 7; dr += 1) {
    for (let dc = 0; dc < 7; dc += 1) {
      const exp = dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
      assert.equal(modules[r0 + dr][c0 + dc], exp, `Finder sapmasi (${r0 + dr},${c0 + dc})`);
    }
  }
}

describe('EVRE 10 — V3.6-P1B: PWA Saha Kipi, ISO/IEC 18004 QR Etiketi & ?qr_arac Derin Bağlantı Zırhı', () => {
  let qrMod;
  let pwaMod;
  let rbacMod;
  let gateMod;

  before(async () => {
    qrMod = await import(pathToFileURL(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/qrSvgEncoder.js')).href);
    pwaMod = await import(pathToFileURL(path.join(ROOT_DIR, 'Frontend/src/dashboard/components/drawers/pwaFieldRuntime.js')).href);
    rbacMod = await import(pathToFileURL(path.join(ROOT_DIR, 'Frontend/src/dashboard/data/rbac.js')).href);
    gateMod = await import(pathToFileURL(path.join(ROOT_DIR, 'scripts/ai-gate.mjs')).href);
  });

  it('1) ISO/IEC 18004 QR Matematik, Finder/Timing Desenleri & Reed-Solomon Doğrulaması', () => {
    const sampleUrl = 'https://app.trussfleet.com/app?qr_arac=ARAC-101';
    const { version, size, modules } = qrMod.encodeQrMatrix(sampleUrl);
    assert.ok(version >= 1 && version <= 5, `Beklenmeyen QR sürümü: ${version}`);
    assert.equal(size, 17 + 4 * version);
    assert.equal(modules.length, size);
    assert.ok(modules.every((row) => Array.isArray(row) && row.length === size));

    verifyFinderAt(modules, 0, 0);
    verifyFinderAt(modules, 0, size - 7);
    verifyFinderAt(modules, size - 7, 0);

    for (let i = 0; i < 8; i += 1) {
      assert.equal(modules[7][i], false, 'Sol-ust yatay ayirici beyaz olmali');
      assert.equal(modules[i][7], false, 'Sol-ust dikey ayirici beyaz olmali');
    }
    for (let i = 8; i < size - 8; i += 1) {
      assert.equal(modules[6][i], i % 2 === 0, `Yatay timing hatasi i=${i}`);
      assert.equal(modules[i][6], i % 2 === 0, `Dikey timing hatasi i=${i}`);
    }
    assert.equal(modules[4 * version + 9][8], true, 'Dark module aktif olmali');

    const svg = qrMod.renderQrSvgMarkup(sampleUrl, { margin: 4 });
    assert.ok(svg.startsWith('<svg ') && svg.includes('shape-rendering="crispEdges"') && svg.includes('<path d="M'));

    const sampleBytes = [0x40, 0xd2, 0x75, 0x47, 0x76, 0x17, 0x32, 0x06, 0x27, 0x26, 0x96, 0xc6, 0xc6, 0x96, 0x70, 0xec, 0x11, 0xec, 0x11];
    const ec1 = qrMod.computeRsRemainder(sampleBytes, 7);
    const ec2 = qrMod.computeRsRemainder(sampleBytes, 7);
    assert.deepEqual(ec1, ec2);
    assert.equal(ec1.length, 7);
    assert.throws(() => qrMod.computeRsRemainder(new Uint8Array(115), 26), /kapasite|110/i);
    assert.throws(() => qrMod.encodeQrMatrix('X'.repeat(115)), /kapasite|106/i);
  });

  it('2) Yazdırılabilir QR Etiket XSS & Print Zırhı', () => {
    const asset = {
      id: 'ARAC-101',
      plaka: '<script>alert(1)</script> 34 TRS 101',
      marka_model: 'Ford "><img src=x onerror=alert(2)>',
      kategori_adi: 'Ağır Vasıta',
      sayac_turu: 'SMH',
    };
    const url = qrMod.buildAssetQrUrl('https://app.trussfleet.com/', asset);
    assert.equal(url, 'https://app.trussfleet.com/app?qr_arac=ARAC-101');
    const html = qrMod.buildPrintableQrLabelHtml(asset, url, '<script>evil()</script> A.Ş.');
    assert.equal(/<script/i.test(html), false, 'Ham <script> etiketi sızmamalı');
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(html.includes('&lt;script&gt;evil()&lt;/script&gt;'));
    assert.ok(html.includes('@page') && html.includes('@media print') && html.includes('<svg ') && html.includes('TRUSS SAHA KİMLİK ETİKETİ'));
  });

  it('3) PWA manifest.json, sw.js NetworkOnly /api Zırhı & Mühürlü Dosya 0-Diff Kalkanı', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'Frontend/public/manifest.json'), 'utf8'));
    assert.equal(manifest.start_url, '/app');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.lang, 'tr');
    assert.equal(manifest.icons.length, 4);

    const swPath = path.join(ROOT_DIR, 'Frontend/public/sw.js');
    const swRaw = fs.readFileSync(swPath, 'utf8');
    assert.doesNotThrow(() => new vm.Script(swRaw, { filename: 'sw.js' }));
    assert.ok(swRaw.includes("url.pathname.startsWith('/api/')") && swRaw.includes("url.pathname === '/health'"));
    assert.ok(swRaw.includes('TRUSS_CLEAR_SW_CACHE'));

    const handlers = {};
    const store = new Map([['truss-shell-v36-p1b', new Map()], ['truss-shell-legacy', new Map()]]);
    const ctx = vm.createContext({
      URL,
      Promise,
      Response: { error: () => ({ status: 0, type: 'error' }) },
      fetch: async (req) => ({ status: 200, type: 'basic', url: req.url, clone: () => ({ cached: req.url }) }),
      caches: {
        keys: async () => [...store.keys()],
        delete: async (k) => store.delete(k),
        open: async (k) => {
          if (!store.has(k)) store.set(k, new Map());
          return { put: async (req, val) => store.get(k).set(req.url, val) };
        },
        match: async (req) => store.get('truss-shell-v36-p1b')?.get(typeof req === 'string' ? req : req.url) || null,
      },
      self: {
        location: { origin: 'https://app.trussfleet.com' },
        skipWaiting: async () => {},
        clients: { claim: async () => {} },
        addEventListener: (ev, fn) => { handlers[ev] = fn; },
      },
    });
    new vm.Script(swRaw).runInContext(ctx);

    for (const bypassUrl of [
      'https://app.trussfleet.com/api/araclar',
      'https://app.trussfleet.com/api',
      'https://app.trussfleet.com/health',
      'https://evil.example/assets/app.js',
    ]) {
      let intercepted = false;
      handlers.fetch({ request: { method: 'GET', url: bypassUrl, mode: 'cors' }, respondWith: () => { intercepted = true; } });
      assert.equal(intercepted, false, `Bypass ihlali: ${bypassUrl}`);
    }

    let clearPromise = null;
    handlers.message({ data: { type: 'TRUSS_CLEAR_SW_CACHE' }, waitUntil: (p) => { clearPromise = p; } });
    await clearPromise;
    assert.equal(store.size, 0, 'TRUSS_CLEAR_SW_CACHE tüm SW önbelleğini temizlemeli');

    const dualSeals = gateMod.verifyDualDesignSeals({ rootDir: ROOT_DIR });
    assert.equal(dualSeals.status, 'PASS', 'HOMEPAGE_SEAL veya COMMAND_THEME_SEAL bozuldu');
    const baseRef = ['main', 'origin/main', 'HEAD~1', 'HEAD'].find((r) => {
      try { execSync(`git rev-parse --verify ${r}`, { cwd: ROOT_DIR, stdio: 'ignore' }); return true; } catch { return false; }
    }) || 'HEAD';
    const sealedDiff = execSync(`git diff ${baseRef} -- Frontend/index.html Frontend/src/showcase/Login.jsx`, { cwd: ROOT_DIR, encoding: 'utf8' });
    assert.equal(sealedDiff.length, 0, 'index.html ve Login.jsx 0 B diff kalmalı');
  });

  it('4) Derin Bağlantı & DRIVER / Kiracı Kapsam İzolasyonu', () => {
    const sampleAssets = [
      { id: 'ARAC-101', arac_id: 101, plaka: '34 TRS 101', kod: '34 TRS 101', zimmetli_surucu: { id: 'DRV-7', user_id: 7 } },
      { id: 'ARAC-102', arac_id: 102, plaka: '06 ANK 202', kod: '06 ANK 202', zimmetli_surucu: { id: 'DRV-8', user_id: 8 } },
      { id: 'ARAC-999', arac_id: 999, plaka: '35 IZM 999', kod: '35 IZM 999', zimmetli_surucu: { id: 'UNASSIGNED-999', user_id: null } },
    ];
    const driverRole = { ...rbacMod.makeRole('DRIVER', false), surucu_id: 'DRV-7' };
    const fmRole = rbacMod.makeRole('FLEET_MANAGER', true);
    const adminRole = rbacMod.makeRole('SYSTEM_ADMIN', true);

    assert.equal(pwaMod.resolveScopedQrAsset('ARAC-101', driverRole, sampleAssets)?.id, 'ARAC-101');
    assert.equal(pwaMod.resolveScopedQrAsset('101', driverRole, sampleAssets)?.id, 'ARAC-101');
    assert.equal(pwaMod.resolveScopedQrAsset('34 trs 101', driverRole, sampleAssets)?.id, 'ARAC-101');
    assert.equal(pwaMod.resolveScopedQrAsset('ARAC-999', driverRole, sampleAssets), null);
    assert.equal(pwaMod.resolveScopedQrAsset('06 ANK 202', driverRole, sampleAssets), null);

    for (const mgrRole of [fmRole, adminRole]) {
      assert.equal(pwaMod.resolveScopedQrAsset('ARAC-101', mgrRole, sampleAssets)?.id, 'ARAC-101');
      assert.equal(pwaMod.resolveScopedQrAsset('101', mgrRole, sampleAssets)?.id, 'ARAC-101');
      assert.equal(pwaMod.resolveScopedQrAsset('34 trs 101', mgrRole, sampleAssets)?.id, 'ARAC-101');
      assert.equal(pwaMod.resolveScopedQrAsset('35 izm 999', mgrRole, sampleAssets)?.id, 'ARAC-999');
      assert.equal(pwaMod.resolveScopedQrAsset('ARAC-404', mgrRole, sampleAssets), null);
    }
  });

  it('5) Satır Tavanları & Paket (dash-core < 184.0 KB, op <= 188.5 KB) Kilidi', () => {
    for (const [rel, cap] of [
      ['Frontend/public/manifest.json', 40],
      ['Frontend/public/sw.js', 95],
      ['Frontend/src/App.js', 140],
      ['Frontend/src/dashboard/components/ShellActionHost.jsx', 95],
      ['Frontend/src/dashboard/components/CommandPaletteModal.jsx', 190],
      ['Frontend/src/dashboard/views/dossier/DossierHead.jsx', 250],
      ['Frontend/src/dashboard/components/drawers/qrSvgEncoder.js', 200],
      ['Frontend/src/dashboard/components/drawers/pwaFieldRuntime.js', 120],
      ['Frontend/src/dashboard/components/drawers/AssetQrLabelDrawer.jsx', 185],
      ['Frontend/src/dashboard/components/drawers/QrFieldActionDrawer.jsx', 205],
      ['Backend/tests/evre10-v36-p1b-pwa-qr-field.test.js', 215],
    ]) {
      const lines = countLines(fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8'));
      assert.ok(lines > 0 && lines <= cap, `${rel} satır tavanı aşıldı: ${lines} > ${cap}`);
    }

    const distDir = path.join(ROOT_DIR, 'Frontend/dist');
    if (!fs.existsSync(path.join(distDir, 'assets'))) {
      execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: 'pipe' });
    }
    const chunkRes = gateMod.auditDistChunks(distDir);
    assert.ok(chunkRes.status === 'PASS' && chunkRes.maxOperationalChunkKb <= 188.5, `Operasyonel paket aşıldı: ${chunkRes.maxOperationalChunkKb} KB`);
    const dashCoreName = fs.readdirSync(path.join(distDir, 'assets')).find((n) => /^dash-core-[^/]+\.js$/.test(n));
    assert.ok(dashCoreName, 'dash-core paketi bulunamadı');
    const dashCoreKb = +(fs.statSync(path.join(distDir, 'assets', dashCoreName)).size / 1024).toFixed(1);
    assert.ok(dashCoreKb < 184.0, `dash-core sınırı aşıldı: ${dashCoreKb} KB >= 184.0 KB`);
  });
});
