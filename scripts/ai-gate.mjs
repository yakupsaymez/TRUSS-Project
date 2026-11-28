import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyHomepageSeal } from './seal-homepage.mjs';
import { verifyCommandThemeSeal, verifyDualDesignSeals } from './seal-command-theme.mjs';

export { verifyHomepageSeal, verifyCommandThemeSeal, verifyDualDesignSeals };

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const BASELINE_PATH = path.join(ROOT_DIR, '.ai', 'gate-baseline.json');

export const DEFAULT_EXEMPT_PATHS = ['Backend/scripts/seedKatalog.js'];
export const FORBIDDEN_LEGACY_PATHS = [
  'Frontend/src/pages/v2', 'Frontend/src/components/v2', 'Frontend/src/components/ui',
  'Frontend/src/components/shadcn-studio', 'Frontend/src/components/theme-provider.js',
  'Frontend/src/components/theme-provider.jsx', 'Frontend/components.json',
];
export const MAX_OPERATIONAL_CHUNK_KB = 228;
export const MAX_LAZY_3D_CHUNK_KB = 850;

const LAZY_3D_CHUNK_RE = /^(?:vendor-3d|Showcase)-[^/]+\.js$/i;
const STAGE_CONSUMER_CHUNK_RE = /^(?:Dashboard|CommandStage|Stage)-[^/]+\.js$/i;
const ENTRY_CHUNK_RE = /^index-[^/]+\.js$/i;
const LAZY_3D_REF_RE = /(?:vendor-3d|Showcase|Stage)-[^"'\s)>]+\.js/i;
const SHOWCASE_ONLY_REF_RE = /Showcase-[^"'\s)>]+\.js/i;
const STATIC_3D_IMPORT_RE = /\bimport\s*(?:[^;]*?\sfrom\s*)?["']\.\/(?:vendor-3d|Showcase|Stage)-[^"']+\.js["']/i;

const normRel = (p) => String(p ?? '').replace(/\\/g, '/');
const toRel = (fullPath) => path.relative(ROOT_DIR, fullPath).replace(/\\/g, '/');
const countLines = (c) => (!c ? 0 : c.endsWith('\n') ? c.split('\n').length - 1 : c.split('\n').length);
const isExemptPath = (rel, list = DEFAULT_EXEMPT_PATHS) => list.some((p) => (p.endsWith('/**') ? normRel(rel) === p.slice(0, -3) || normRel(rel).startsWith(`${p.slice(0, -3)}/`) : normRel(rel) === p));

export const isShowcasePath = (relPath) => normRel(relPath) === 'Frontend/src/showcase' || normRel(relPath).startsWith('Frontend/src/showcase/');
export const isDashboardPath = (relPath) => normRel(relPath) === 'Frontend/src/dashboard' || normRel(relPath).startsWith('Frontend/src/dashboard/');
export const isLazy3dChunkFile = (fileName) => LAZY_3D_CHUNK_RE.test(String(fileName ?? ''));
export const isAllowedRawColorPath = (relPath) => normRel(relPath) === 'Frontend/src/index.css' || /^Frontend\/src\/(?:.+\/)?tokens\.css$/.test(normRel(relPath)) || isShowcasePath(relPath) || isDashboardPath(relPath);

export function loadSealedShowcaseFiles(rootDir = ROOT_DIR) {
  const sealFile = path.join(rootDir, '.ai', 'homepage-seal.json');
  if (!fs.existsSync(sealFile)) return new Set();
  try {
    const m = JSON.parse(fs.readFileSync(sealFile, 'utf8'));
    return m?.sealed === true && m?.files && typeof m.files === 'object' ? new Set(Object.keys(m.files).filter(isShowcasePath)) : new Set();
  } catch { return new Set(); }
}

function walkFiles(dirPath, filterFn, acc = []) {
  if (!fs.existsSync(dirPath)) return acc;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) walkFiles(full, filterFn, acc);
    else if (entry.isFile() && filterFn(full)) acc.push(full);
  }
  return acc;
}

const AI_CLICHE_PALETTE_RE = /(?:^|[\s"'`:])(?:bg|text|border|ring|from|via|to|fill|stroke|divide|outline|decoration|shadow|accent|caret)-(?:purple|violet|fuchsia|indigo|cyan|teal|sky)(?:-[\w/]+)?\b/;
const LEGACY_PALETTE_RE = /(?:^|[\s"'`:])(?:bg|text|border|ring|from|via|to|fill|stroke|divide|outline|decoration|shadow)-(?:zinc|slate|emerald|amber|rose|truss)(?:-[\w/]+)?\b/;
const LEGACY_TRUSS_TOKEN_RE = /\btruss-(?:bg|surface|purple|text|muted|border)\b/;
const LEGACY_LUMA_TOKEN_RE = /\b(?:bg-background|text-foreground|bg-card|text-card-foreground|bg-popover|text-popover-foreground|bg-muted|text-muted-foreground|bg-destructive|text-destructive|border-border|outline-ring|vite-ui-theme)\b|--(?:sidebar-primary|popover-foreground)\b/;
const BLUR_3XL_RE = /(?:^|[\s"'`:])blur-3xl\b/;
const HEX_COLOR_RE = /(?<![\w/$-])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F\w-])/;

export function scanThemeHygiene(content, options = {}) {
  const allowRawColors = Boolean(options?.allowRawColors);
  const violations = [];
  const lines = String(content ?? '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i], line = i + 1;
    if (AI_CLICHE_PALETTE_RE.test(rawLine)) violations.push({ line, rule: 'forbidden-ai-palette', match: rawLine.match(AI_CLICHE_PALETTE_RE)[0].trim() });
    if (LEGACY_PALETTE_RE.test(rawLine)) violations.push({ line, rule: 'legacy-palette', match: rawLine.match(LEGACY_PALETTE_RE)[0].trim() });
    if (LEGACY_TRUSS_TOKEN_RE.test(rawLine)) violations.push({ line, rule: 'legacy-truss-token', match: rawLine.match(LEGACY_TRUSS_TOKEN_RE)[0] });
    if (LEGACY_LUMA_TOKEN_RE.test(rawLine)) violations.push({ line, rule: 'legacy-luma-token', match: rawLine.match(LEGACY_LUMA_TOKEN_RE)[0] });
    if (BLUR_3XL_RE.test(rawLine)) violations.push({ line, rule: 'heavy-blur-3xl', match: 'blur-3xl' });
    if (!allowRawColors) {
      if (/\brgba?\s*\(/i.test(rawLine)) violations.push({ line, rule: 'raw-rgb', match: rawLine.match(/\brgba?\s*\(/i)[0] });
      if (/\bhsla?\s*\(/i.test(rawLine)) violations.push({ line, rule: 'raw-hsl', match: rawLine.match(/\bhsla?\s*\(/i)[0] });
      if (/\boklch\s*\(/i.test(rawLine)) violations.push({ line, rule: 'raw-oklch', match: rawLine.match(/\boklch\s*\(/i)[0] });
      const stripped = rawLine.replace(/(?:href|to)\s*=\s*["']#[^"']*["']/g, '');
      if (HEX_COLOR_RE.test(stripped)) violations.push({ line, rule: 'raw-hex-color', match: stripped.match(HEX_COLOR_RE)[0] });
    }
  }
  return violations;
}

const SHARED_3D_IMPORT_RE = /(?:from\s+['"]|import\s*\(\s*['"]|^\s*import\s+['"]|require\s*\(\s*['"])(?:three|gsap|(?:\.\.?\/|@\/)?(?:src\/)?showcase\/gl)(?:\/[^'"]*)?['"]/;
const LENIS_IMPORT_RE = /(?:from\s+['"]|import\s*\(\s*['"]|^\s*import\s+['"]|require\s*\(\s*['"])lenis(?:\/[^'"]*)?['"]/;
const IMPORT_RULES = [
  { name: 'recharts-tombstone', re: /\brecharts\b/i },
  { name: 'use-client-directive', re: /^\s*['"]use client['"]\s*;?/ },
  { name: 'next-import', re: /from\s+['"]next\// },
  { name: 'sonner-import', re: /from\s+['"]sonner['"]/ },
  { name: 'legacy-ui-calendar', re: /components\/ui\/calendar/ },
  { name: 'legacy-v2-import', re: /(?:@\/|\.\.?\/)+(?:src\/)?(?:pages\/v2|components\/v2)(?:\/|['"])/ },
  { name: 'shadcn-ui-import', re: /(?:@\/|\.\.?\/)+(?:src\/)?components\/(?:ui|shadcn-studio)(?:\/|['"])/ },
  { name: 'theme-provider-import', re: /(?:@\/|\.\.?\/)+(?:src\/)?components\/theme-provider\b/ },
  { name: 'radix-ui-import', re: /(?:from\s+['"]|import\s*\(\s*['"])(?:@radix-ui\/|radix-ui\b)/ },
  { name: 'shadcn-css-import', re: /@import\s+['"](?:shadcn\/|tw-animate-css)/ },
  { name: 'dead-package-import', re: /from\s+['"](?:react-toastify|mapbox-gl|leaflet)['"]/ },
  { name: 'native-browser-dialog', re: /\bwindow\.(?:confirm|alert)\s*\(/ },
];

export function scanForbiddenImports(content, relPath = '') {
  const violations = [], norm = normRel(relPath), inShowcase = isShowcasePath(norm), isLogin = norm === 'Frontend/src/showcase/Login.jsx';
  const allowShared3d = (inShowcase && !isLogin) || isDashboardPath(norm), allowLenis = inShowcase && !isLogin;
  const lines = String(content ?? '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const r of IMPORT_RULES) { const m = line.match(r.re); if (m) violations.push({ line: i + 1, rule: r.name, match: m[0].trim() }); }
    const mLenis = !allowLenis ? line.match(LENIS_IMPORT_RE) : null;
    if (mLenis) violations.push({ line: i + 1, rule: 'showcase-3d-isolation', match: mLenis[0].trim() });
    else if (!allowShared3d) { const m3d = line.match(SHARED_3D_IMPORT_RE); if (m3d) violations.push({ line: i + 1, rule: 'showcase-3d-isolation', match: m3d[0].trim() }); }
  }
  return violations;
}

export function scanLegacyResurrection(rootDir = ROOT_DIR) {
  const out = FORBIDDEN_LEGACY_PATHS.filter((rel) => fs.existsSync(path.join(rootDir, rel))).map((rel) => `${rel}:1 [legacy-v2-resurrection] Purged V2/Shadcn path must not exist`);
  const fePkgPath = path.join(rootDir, 'Frontend', 'package.json');
  if (fs.existsSync(fePkgPath)) {
    const raw = fs.readFileSync(fePkgPath, 'utf8');
    if (/\brecharts\b/i.test(raw)) out.push('Frontend/package.json:1 [recharts-tombstone] recharts package is forbidden');
    const bannedPkg = raw.match(/"(?:@radix-ui\/[^"]+|radix-ui|shadcn|tw-animate-css|class-variance-authority)"/);
    if (bannedPkg) out.push(`Frontend/package.json:1 [legacy-shadcn-package] Forbidden legacy UI package ${bannedPkg[0]}`);
  }
  return out;
}

export function evaluateLineRatchet(fileLineMap, baselineFiles = {}, options = {}) {
  const maxNew = options?.maxNewFileLines ?? 300, warnLim = options?.warnFileLines ?? 300, exempt = options?.exemptPaths ?? DEFAULT_EXEMPT_PATHS;
  const sealedSet = options?.sealedShowcaseFiles instanceof Set ? options.sealedShowcaseFiles : new Set(options?.sealedShowcaseFiles || []);
  const failures = [], warnings = [], shrinkHints = [];
  const entries = fileLineMap instanceof Map ? Array.from(fileLineMap.entries()) : Object.entries(fileLineMap || {});
  for (const [relPath, lines] of entries) {
    const norm = normRel(relPath);
    if (isExemptPath(norm, exempt) || (isShowcasePath(norm) && sealedSet.has(norm))) continue;
    const lim = baselineFiles && Object.prototype.hasOwnProperty.call(baselineFiles, relPath) ? baselineFiles[relPath] : undefined;
    if (typeof lim === 'number') {
      if (lines > lim) failures.push({ file: relPath, lines, limit: lim, reason: `Ratchet violated: ${lines} > baseline ${lim}` });
      else if (lines < lim) shrinkHints.push({ file: relPath, lines, limit: lim, reason: `Shrunk ${lim} -> ${lines}` });
    } else if (lines > maxNew) failures.push({ file: relPath, lines, limit: maxNew, reason: `Exceeds hard limit: ${lines} > ${maxNew}` });
    else if (lines > warnLim) warnings.push({ file: relPath, lines, limit: warnLim, reason: `Warning zone: ${lines} lines` });
  }
  return { status: failures.length > 0 ? 'FAIL' : warnings.length > 0 ? 'WARN' : 'PASS', failures, warnings, shrinkHints };
}

export function computeNextBaseline(currentBaseline, fileLineMap, measuredMaxChunkKb = null, sealedShowcaseFiles = null) {
  const isInitial = !currentBaseline || typeof currentBaseline !== 'object';
  const maxNewFileLines = currentBaseline?.maxNewFileLines ?? 300, warnFileLines = currentBaseline?.warnFileLines ?? 300;
  const targetChunkKb = currentBaseline?.targetChunkKb ?? 450, exemptPaths = currentBaseline?.exemptPaths ?? DEFAULT_EXEMPT_PATHS;
  const sealedSet = sealedShowcaseFiles instanceof Set ? sealedShowcaseFiles : new Set(sealedShowcaseFiles || []);
  const prevFiles = currentBaseline?.files ?? {}, nextUnsorted = {};
  const currentMap = new Map(fileLineMap instanceof Map ? Array.from(fileLineMap.entries()) : Object.entries(fileLineMap || {}));
  for (const [rel, lines] of currentMap.entries()) {
    if (isExemptPath(rel, exemptPaths) || (isShowcasePath(rel) && sealedSet.has(rel))) continue;
    const eff = typeof prevFiles[rel] === 'number' ? Math.min(prevFiles[rel], lines) : lines;
    if (eff > warnFileLines) nextUnsorted[rel] = eff;
  }
  const files = Object.fromEntries(Object.keys(nextUnsorted).sort().map((k) => [k, nextUnsorted[k]]));
  let maxChunkKb = currentBaseline?.maxChunkKb ?? MAX_OPERATIONAL_CHUNK_KB;
  if (typeof measuredMaxChunkKb === 'number' && Number.isFinite(measuredMaxChunkKb) && measuredMaxChunkKb > 0) {
    maxChunkKb = isInitial || typeof currentBaseline?.maxChunkKb !== 'number' ? Math.ceil(measuredMaxChunkKb + 25) : Math.min(currentBaseline.maxChunkKb, Math.ceil(measuredMaxChunkKb));
  }
  return { maxNewFileLines, warnFileLines, targetChunkKb, maxChunkKb, exemptPaths, files };
}

export function auditDistChunks(distDir = path.join(ROOT_DIR, 'Frontend', 'dist'), options = {}) {
  const operationalLimitKb = options.operationalLimitKb ?? MAX_OPERATIONAL_CHUNK_KB, lazy3dLimitKb = options.lazy3dLimitKb ?? MAX_LAZY_3D_CHUNK_KB;
  const assetsDir = path.join(distDir, 'assets');
  if (!fs.existsSync(assetsDir)) return { status: 'FAIL', maxOperationalChunkKb: 0, maxOperationalChunkFile: null, operationalLimitKb, maxLazy3dChunkKb: 0, maxLazy3dChunkFile: null, lazy3dLimitKb, operationalChunkCount: 0, lazy3dChunkCount: 0, violations: ['Frontend/dist/assets:1 [missing-dist] Build assets directory missing'] };
  const violations = [];
  let maxOpBytes = 0, maxOpFile = null, max3dBytes = 0, max3dFile = null, opCount = 0, lazy3dCount = 0;
  const indexHtml = path.join(distDir, 'index.html');
  if (fs.existsSync(indexHtml)) { const mHtml = fs.readFileSync(indexHtml, 'utf8').match(LAZY_3D_REF_RE); if (mHtml) violations.push(`Frontend/dist/index.html:1 [3d-preload-leak] ${mHtml[0]}`); }
  for (const name of fs.readdirSync(assetsDir).sort()) {
    if (!name.endsWith('.js')) continue;
    const full = path.join(assetsDir, name), size = fs.statSync(full).size, kb = +(size / 1024).toFixed(1);
    if (isLazy3dChunkFile(name)) { lazy3dCount += 1; if (size > max3dBytes) { max3dBytes = size; max3dFile = name; } if (kb > lazy3dLimitKb) violations.push(`Frontend/dist/assets/${name}:1 [lazy-3d-ceiling] ${kb} KB > ${lazy3dLimitKb} KB`); continue; }
    opCount += 1; if (size > maxOpBytes) { maxOpBytes = size; maxOpFile = name; }
    if (kb > operationalLimitKb) violations.push(`Frontend/dist/assets/${name}:1 [operational-chunk-ceiling] ${kb} KB > ${operationalLimitKb} KB`);
    const code = fs.readFileSync(full, 'utf8');
    if (ENTRY_CHUNK_RE.test(name)) { const m = code.match(STATIC_3D_IMPORT_RE); if (m) violations.push(`Frontend/dist/assets/${name}:1 [3d-entry-static-import] ${m[0]}`); }
    else if (STAGE_CONSUMER_CHUNK_RE.test(name)) { const m = code.match(SHOWCASE_ONLY_REF_RE); if (m) violations.push(`Frontend/dist/assets/${name}:1 [showcase-chunk-leak] ${m[0]}`); }
    else { const m = code.match(LAZY_3D_REF_RE); if (m) violations.push(`Frontend/dist/assets/${name}:1 [3d-operational-chunk-leak] ${m[0]}`); if (code.includes('WebGLRenderer')) violations.push(`Frontend/dist/assets/${name}:1 [3d-operational-chunk-leak] WebGLRenderer leaked`); }
  }
  return { status: violations.length > 0 ? 'FAIL' : 'PASS', maxOperationalChunkKb: +(maxOpBytes / 1024).toFixed(1), maxOperationalChunkFile: maxOpFile, operationalLimitKb, maxLazy3dChunkKb: +(max3dBytes / 1024).toFixed(1), maxLazy3dChunkFile: max3dFile, lazy3dLimitKb, operationalChunkCount: opCount, lazy3dChunkCount: lazy3dCount, violations };
}

function runCli() {
  const args = new Set(process.argv.slice(2)), isFast = args.has('--fast'), shouldUpdate = args.has('--update-baseline');
  const existingBaseline = fs.existsSync(BASELINE_PATH) ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) : null;
  const sealedShowcaseFiles = loadSealedShowcaseFiles(ROOT_DIR);
  const srcFiles = [...walkFiles(path.join(ROOT_DIR, 'Frontend', 'src'), (p) => /\.(?:js|jsx|ts|tsx)$/.test(p)), ...walkFiles(path.join(ROOT_DIR, 'Backend'), (p) => p.endsWith('.js')), ...walkFiles(path.join(ROOT_DIR, 'scripts'), (p) => /\.(?:js|mjs)$/.test(p))];
  const fileLineMap = Object.fromEntries(srcFiles.map((f) => [toRel(f), countLines(fs.readFileSync(f, 'utf8'))]));
  const gateResults = [];
  let buildDurationMs = 0, buildError = null, chunkAudit = null;
  if (!isFast) {
    const t0 = Date.now();
    try {
      execSync('npm --prefix Frontend run build', { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'production', VITE_API_URL: process.env.VITE_API_URL || '/api' } });
      chunkAudit = auditDistChunks(path.join(ROOT_DIR, 'Frontend', 'dist'), { operationalLimitKb: Math.min(existingBaseline?.maxChunkKb ?? MAX_OPERATIONAL_CHUNK_KB, MAX_OPERATIONAL_CHUNK_KB) });
    } catch (err) { buildError = err.stderr ? err.stderr.toString().trim() : err.message; }
    buildDurationMs = Date.now() - t0;
  }
  let activeBaseline = existingBaseline || computeNextBaseline(null, fileLineMap, chunkAudit?.maxOperationalChunkKb || MAX_OPERATIONAL_CHUNK_KB, sealedShowcaseFiles);
  if (shouldUpdate) { activeBaseline = computeNextBaseline(existingBaseline, fileLineMap, chunkAudit?.maxOperationalChunkKb || null, sealedShowcaseFiles); fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(activeBaseline, null, 2)}\n`, 'utf8'); }

  const ratchetCount = Object.keys(activeBaseline.files || {}).length;
  const lineRes = evaluateLineRatchet(fileLineMap, activeBaseline.files, { ...activeBaseline, sealedShowcaseFiles });
  const lineDetails = lineRes.failures.map((f) => `${f.file}:${f.lines} (${f.reason})`);
  if (!shouldUpdate && ratchetCount > 0) lineDetails.push(`.ai/gate-baseline.json:1 (0-ratchet violated: ${ratchetCount})`);
  gateResults.push({ id: '1. Line Limit (<=300) & Ratchet', status: lineDetails.length > 0 ? 'FAIL' : 'PASS', ms: 1, summary: `${lineDetails.length} fail, ${ratchetCount} ratchet (${sealedShowcaseFiles.size} showcase exempt)`, details: lineDetails });

  const themeTargets = walkFiles(path.join(ROOT_DIR, 'Frontend', 'src'), (p) => /\.(?:js|jsx|ts|tsx|css)$/.test(p) && !isExemptPath(toRel(p), activeBaseline.exemptPaths) && !isShowcasePath(toRel(p)));
  const themeViolations = themeTargets.flatMap((full) => scanThemeHygiene(fs.readFileSync(full, 'utf8'), { allowRawColors: isAllowedRawColorPath(toRel(full)) }).map((v) => `${toRel(full)}:${v.line} [${v.rule}] ${v.match}`));
  gateResults.push({ id: '2. V3 Theme & Luma Purge Lock', status: themeViolations.length > 0 ? 'FAIL' : 'PASS', ms: 1, summary: `${themeTargets.length} FE files scanned, ${themeViolations.length} violations`, details: themeViolations });

  const allFeSrc = walkFiles(path.join(ROOT_DIR, 'Frontend', 'src'), (p) => /\.(?:js|jsx|ts|tsx|css)$/.test(p));
  const impViolations = [...scanLegacyResurrection(ROOT_DIR), ...allFeSrc.flatMap((full) => scanForbiddenImports(fs.readFileSync(full, 'utf8'), toRel(full)).map((v) => `${toRel(full)}:${v.line} [${v.rule}] ${v.match}`))];
  gateResults.push({ id: '3. V2/Shadcn/Recharts & 3D Lock', status: impViolations.length > 0 ? 'FAIL' : 'PASS', ms: 1, summary: `${allFeSrc.length} files + tree scanned, ${impViolations.length} violations`, details: impViolations });

  const dualSeal = verifyDualDesignSeals({ rootDir: ROOT_DIR });
  gateResults.push({ id: '4. Dual SHA-256 Design Seal', status: dualSeal.status, ms: 1, summary: dualSeal.summary, details: dualSeal.details });

  const beFiles = walkFiles(path.join(ROOT_DIR, 'Backend'), (p) => p.endsWith('.js')), syntaxErrors = [];
  for (const full of beFiles) { try { execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' }); } catch (e) { syntaxErrors.push(`${toRel(full)}:1 ${(e.stderr || e.message).toString().split('\n')[0]}`); } }
  gateResults.push({ id: '5. Backend Syntax (node --check)', status: syntaxErrors.length > 0 ? 'FAIL' : 'PASS', ms: 1, summary: `${beFiles.length} Backend JS files checked`, details: syntaxErrors });

  if (isFast) gateResults.push({ id: '6. Frontend Build & Chunk Budget', status: 'SKIP', ms: 0, summary: 'SKIP (--fast)', details: [] });
  else if (buildError) gateResults.push({ id: '6. Frontend Build & Chunk Budget', status: 'FAIL', ms: buildDurationMs, summary: 'vite build failed', details: [buildError] });
  else gateResults.push({ id: '6. Frontend Build & Chunk Budget', status: chunkAudit.status, ms: buildDurationMs, summary: `op=${chunkAudit.maxOperationalChunkKb}/${chunkAudit.operationalLimitKb} KB (${chunkAudit.maxOperationalChunkFile || 'n/a'}) | lazy3d=${chunkAudit.maxLazy3dChunkKb}/${MAX_LAZY_3D_CHUNK_KB} KB | leaks=${chunkAudit.violations.length}`, details: chunkAudit.violations });

  const pageFiles = [...walkFiles(path.join(ROOT_DIR, 'Frontend', 'src', 'dashboard', 'views'), (p) => /\.(?:js|jsx)$/.test(p)), ...walkFiles(path.join(ROOT_DIR, 'Frontend', 'src', 'pages'), (p) => /\.(?:js|jsx)$/.test(p))];
  const allFeJs = walkFiles(path.join(ROOT_DIR, 'Frontend', 'src'), (p) => /\.(?:js|jsx)$/.test(p)), byFile = new Map(allFeJs.map((f) => [f, fs.readFileSync(f, 'utf8')]));
  const deadPages = pageFiles.filter((pf) => !Array.from(byFile.entries()).some(([o, c]) => o !== pf && c.includes(path.basename(pf, path.extname(pf))))).map((pf) => `${toRel(pf)}:1 [dead-page] Unreferenced`);
  gateResults.push({ id: '7. Dead Page Check', status: deadPages.length > 0 ? 'FAIL' : 'PASS', ms: 1, summary: `${pageFiles.length} pages verified, ${deadPages.length} dead`, details: deadPages });

  let gitStatus = ''; try { gitStatus = execSync('git status --short', { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { gitStatus = ''; }
  const sLines = gitStatus ? gitStatus.split('\n') : [], needWarn = sLines.some((l) => /\b(?:Frontend|Backend)\//.test(l)) && !sLines.some((l) => l.includes('.ai/PROGRESS.md'));
  gateResults.push({ id: '8. PROGRESS.md Freshness', status: needWarn ? 'WARN' : 'PASS', ms: 1, summary: needWarn ? 'Update .ai/PROGRESS.md before commit' : 'Clean or .ai/PROGRESS.md updated', details: [] });

  console.log('\n=== TRUSS AI QUALITY GATE (ADR-44 / ADR-45 / ADR-46) ===');
  for (const g of gateResults) { console.log(`${g.id.padEnd(34)} | ${g.status.padEnd(6)} | ${g.summary}`); for (const d of g.details) console.log(`   -> ${d}`); }
  const failCount = gateResults.filter((g) => g.status === 'FAIL').length;
  console.log(`RESULT: ${failCount > 0 ? 'FAIL' : 'PASS'} (${failCount} failed)\n`);
  process.exit(failCount > 0 ? 1 : 0);
}

if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) runCli();
