import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyHomepageSeal } from './seal-homepage.mjs';

export { verifyHomepageSeal };

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const BASELINE_PATH = path.join(ROOT_DIR, '.ai', 'gate-baseline.json');

export const DEFAULT_EXEMPT_PATHS = ['Backend/scripts/seedKatalog.js', 'Frontend/src/components/ui/**'];

function isExemptPath(relPath, exemptPaths = DEFAULT_EXEMPT_PATHS) {
  const norm = relPath.replace(/\\/g, '/');
  return exemptPaths.some((p) => (p.endsWith('/**') ? norm === p.slice(0, -3) || norm.startsWith(`${p.slice(0, -3)}/`) : norm === p));
}

export function isShowcasePath(relPath) {
  const norm = String(relPath ?? '').replace(/\\/g, '/');
  return norm === 'Frontend/src/showcase' || norm.startsWith('Frontend/src/showcase/');
}

export function isAllowedRawColorPath(relPath) {
  const norm = String(relPath ?? '').replace(/\\/g, '/');
  return norm === 'Frontend/src/index.css' || /^Frontend\/src\/(?:.+\/)?tokens\.css$/.test(norm) || isShowcasePath(norm);
}

function walkFiles(dirPath, filterFn, acc = []) {
  if (!fs.existsSync(dirPath)) return acc;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) walkFiles(fullPath, filterFn, acc);
    else if (entry.isFile() && filterFn(fullPath)) acc.push(fullPath);
  }
  return acc;
}

const toRel = (fullPath) => path.relative(ROOT_DIR, fullPath).replace(/\\/g, '/');
const countLines = (c) => (!c ? 0 : c.endsWith('\n') ? c.split('\n').length - 1 : c.split('\n').length);

const AI_CLICHE_PALETTE_RE =
  /(?:^|[\s"'`:])(?:bg|text|border|ring|from|via|to|fill|stroke|divide|outline|decoration|shadow|accent|caret)-(?:purple|violet|fuchsia|indigo|cyan|teal|sky)(?:-[\w/]+)?\b/;
const LEGACY_PALETTE_RE =
  /(?:^|[\s"'`:])(?:bg|text|border|ring|from|via|to|fill|stroke|divide|outline|decoration|shadow)-(?:zinc|slate|emerald|amber|rose|truss)(?:-[\w/]+)?\b/;
const LEGACY_TRUSS_TOKEN_RE = /\btruss-(?:bg|surface|purple|text|muted|border)\b/;
const BLUR_3XL_RE = /(?:^|[\s"'`:])blur-3xl\b/;
const RGBA_RE = /\brgba?\s*\(/i;
const HSLA_RE = /\bhsla?\s*\(/i;
const OKLCH_RE = /\boklch\s*\(/i;
const HEX_COLOR_RE = /(?<![\w/$-])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F\w-])/;

export function scanThemeHygiene(content, options = {}) {
  const allowRawColors = Boolean(options?.allowRawColors);
  const violations = [];
  const lines = String(content ?? '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const lineNo = i + 1;
    if (AI_CLICHE_PALETTE_RE.test(rawLine)) violations.push({ line: lineNo, rule: 'forbidden-ai-palette', match: rawLine.match(AI_CLICHE_PALETTE_RE)[0].trim() });
    if (LEGACY_PALETTE_RE.test(rawLine)) violations.push({ line: lineNo, rule: 'legacy-palette', match: rawLine.match(LEGACY_PALETTE_RE)[0].trim() });
    if (LEGACY_TRUSS_TOKEN_RE.test(rawLine)) violations.push({ line: lineNo, rule: 'legacy-truss-token', match: rawLine.match(LEGACY_TRUSS_TOKEN_RE)[0] });
    if (BLUR_3XL_RE.test(rawLine)) violations.push({ line: lineNo, rule: 'heavy-blur-3xl', match: 'blur-3xl' });
    if (!allowRawColors) {
      if (RGBA_RE.test(rawLine)) violations.push({ line: lineNo, rule: 'raw-rgb', match: rawLine.match(RGBA_RE)[0] });
      if (HSLA_RE.test(rawLine)) violations.push({ line: lineNo, rule: 'raw-hsl', match: rawLine.match(HSLA_RE)[0] });
      if (OKLCH_RE.test(rawLine)) violations.push({ line: lineNo, rule: 'raw-oklch', match: rawLine.match(OKLCH_RE)[0] });
      const stripped = rawLine.replace(/href\s*=\s*["']#[^"']*["']/g, '').replace(/to\s*=\s*["']#[^"']*["']/g, '');
      if (HEX_COLOR_RE.test(stripped)) violations.push({ line: lineNo, rule: 'raw-hex-color', match: stripped.match(HEX_COLOR_RE)[0] });
    }
  }
  return violations;
}

const SHOWCASE_3D_IMPORT_RE =
  /(?:from\s+['"]|import\s*\(\s*['"]|^\s*import\s+['"]|require\s*\(\s*['"])(?:three|gsap|lenis)(?:\/[^'"]*)?['"]/;

export function scanForbiddenImports(content, relPath = '') {
  const violations = [];
  const lines = String(content ?? '').split('\n');
  const inShowcase = isShowcasePath(relPath);
  const rules = [
    { name: 'recharts-tombstone', re: /\brecharts\b/i },
    { name: 'use-client-directive', re: /^\s*['"]use client['"]\s*;?/ },
    { name: 'next-import', re: /from\s+['"]next\// },
    { name: 'sonner-import', re: /from\s+['"]sonner['"]/ },
    { name: 'legacy-ui-calendar', re: /components\/ui\/calendar/ },
    { name: 'dead-package-import', re: /from\s+['"](?:react-toastify|mapbox-gl|leaflet)['"]/ },
    { name: 'native-browser-dialog', re: /\bwindow\.(?:confirm|alert)\s*\(/ },
  ];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    for (const rule of rules) {
      const m = line.match(rule.re);
      if (m) violations.push({ line: lineNo, rule: rule.name, match: m[0].trim() });
    }
    if (!inShowcase) {
      const m3d = line.match(SHOWCASE_3D_IMPORT_RE);
      if (m3d) violations.push({ line: lineNo, rule: 'showcase-3d-isolation', match: m3d[0].trim() });
    }
  }
  return violations;
}

export function evaluateLineRatchet(
  fileLineMap,
  baselineFiles = {},
  options = { maxNewFileLines: 300, warnFileLines: 300, exemptPaths: DEFAULT_EXEMPT_PATHS }
) {
  const maxNewFileLines = options?.maxNewFileLines ?? 300;
  const warnFileLines = options?.warnFileLines ?? 300;
  const exemptPaths = options?.exemptPaths ?? DEFAULT_EXEMPT_PATHS;
  const failures = [];
  const warnings = [];
  const shrinkHints = [];
  const entries = fileLineMap instanceof Map ? Array.from(fileLineMap.entries()) : Object.entries(fileLineMap || {});

  for (const [relPath, lines] of entries) {
    if (isExemptPath(relPath, exemptPaths)) continue;
    const baselineLimit = baselineFiles && Object.prototype.hasOwnProperty.call(baselineFiles, relPath) ? baselineFiles[relPath] : undefined;
    if (typeof baselineLimit === 'number') {
      if (lines > baselineLimit) failures.push({ file: relPath, lines, limit: baselineLimit, reason: `Ratchet violated: ${lines} > baseline ${baselineLimit} (+${lines - baselineLimit})` });
      else if (lines < baselineLimit) shrinkHints.push({ file: relPath, lines, limit: baselineLimit, reason: `Shrunk ${baselineLimit} -> ${lines} (run with --update-baseline to lock in)` });
    } else if (lines > maxNewFileLines) {
      failures.push({ file: relPath, lines, limit: maxNewFileLines, reason: `Exceeds hard limit: ${lines} > ${maxNewFileLines}` });
    } else if (lines > warnFileLines) {
      warnings.push({ file: relPath, lines, limit: warnFileLines, reason: `Warning zone (${warnFileLines + 1}-${maxNewFileLines}): ${lines} lines` });
    }
  }
  return { status: failures.length > 0 ? 'FAIL' : warnings.length > 0 ? 'WARN' : 'PASS', failures, warnings, shrinkHints };
}

export function computeNextBaseline(currentBaseline, fileLineMap, measuredMaxChunkKb = null) {
  const isInitial = !currentBaseline || typeof currentBaseline !== 'object';
  const maxNewFileLines = currentBaseline?.maxNewFileLines ?? 300;
  const warnFileLines = currentBaseline?.warnFileLines ?? 300;
  const targetChunkKb = currentBaseline?.targetChunkKb ?? 450;
  const exemptPaths = currentBaseline?.exemptPaths ?? DEFAULT_EXEMPT_PATHS;
  const prevFiles = currentBaseline?.files ?? {};
  const currentMap = new Map(fileLineMap instanceof Map ? Array.from(fileLineMap.entries()) : Object.entries(fileLineMap || {}));
  const nextFilesUnsorted = {};

  if (isInitial) {
    for (const [rel, lines] of currentMap.entries()) {
      if (!isExemptPath(rel, exemptPaths) && lines > warnFileLines) nextFilesUnsorted[rel] = lines;
    }
  } else {
    for (const [rel, prevLimit] of Object.entries(prevFiles)) {
      if (isExemptPath(rel, exemptPaths) || !currentMap.has(rel)) continue;
      const tightened = Math.min(prevLimit, currentMap.get(rel));
      if (tightened > warnFileLines) nextFilesUnsorted[rel] = tightened;
    }
    for (const [rel, lines] of currentMap.entries()) {
      if (isExemptPath(rel, exemptPaths) || Object.prototype.hasOwnProperty.call(nextFilesUnsorted, rel)) continue;
      if (lines > warnFileLines && !Object.prototype.hasOwnProperty.call(prevFiles, rel)) nextFilesUnsorted[rel] = lines;
    }
  }
  const sortedFiles = {};
  for (const k of Object.keys(nextFilesUnsorted).sort()) sortedFiles[k] = nextFilesUnsorted[k];
  let nextMaxChunkKb = currentBaseline?.maxChunkKb ?? 550;
  if (typeof measuredMaxChunkKb === 'number' && Number.isFinite(measuredMaxChunkKb) && measuredMaxChunkKb > 0) {
    nextMaxChunkKb = isInitial || typeof currentBaseline?.maxChunkKb !== 'number' ? Math.ceil(measuredMaxChunkKb + 25) : Math.min(currentBaseline.maxChunkKb, Math.ceil(measuredMaxChunkKb));
  }
  return { maxNewFileLines, warnFileLines, targetChunkKb, maxChunkKb: nextMaxChunkKb, exemptPaths, files: sortedFiles };
}

function collectSourceFileLines() {
  const files = [...walkFiles(path.join(ROOT_DIR, 'Frontend', 'src'), (p) => /\.(?:js|jsx|ts|tsx)$/.test(p)), ...walkFiles(path.join(ROOT_DIR, 'Backend'), (p) => p.endsWith('.js'))];
  return Object.fromEntries(files.map((full) => [toRel(full), countLines(fs.readFileSync(full, 'utf8'))]));
}

function measureDistMaxChunkKb() {
  const assetsDir = path.join(ROOT_DIR, 'Frontend', 'dist', 'assets');
  if (!fs.existsSync(assetsDir)) return { maxChunkKb: 0, maxChunkFile: null };
  let maxBytes = 0;
  let maxFile = null;
  for (const name of fs.readdirSync(assetsDir)) {
    if (!name.endsWith('.js')) continue;
    const size = fs.statSync(path.join(assetsDir, name)).size;
    if (size > maxBytes) { maxBytes = size; maxFile = name; }
  }
  return { maxChunkKb: +(maxBytes / 1024).toFixed(1), maxChunkFile: maxFile };
}

function runCli() {
  const args = new Set(process.argv.slice(2));
  const isFast = args.has('--fast');
  const shouldUpdateBaseline = args.has('--update-baseline');
  const existingBaseline = fs.existsSync(BASELINE_PATH) ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) : null;
  const fileLineMap = collectSourceFileLines();
  const gateResults = [];

  let buildDurationMs = 0;
  let buildError = null;
  let measuredChunk = { maxChunkKb: 0, maxChunkFile: null };
  if (!isFast) {
    const t0 = Date.now();
    try {
      execSync('npm --prefix Frontend run build', {
        cwd: ROOT_DIR,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, NODE_ENV: 'production', VITE_API_URL: process.env.VITE_API_URL || '/api' },
      });
      measuredChunk = measureDistMaxChunkKb();
    } catch (err) {
      buildError = err.stderr ? err.stderr.toString().trim() : err.message;
    }
    buildDurationMs = Date.now() - t0;
  }

  let activeBaseline = existingBaseline;
  if (shouldUpdateBaseline) {
    activeBaseline = computeNextBaseline(existingBaseline, fileLineMap, measuredChunk.maxChunkKb > 0 ? measuredChunk.maxChunkKb : null);
    fs.mkdirSync(path.dirname(BASELINE_PATH), { recursive: true });
    fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(activeBaseline, null, 2)}\n`, 'utf8');
  } else if (!activeBaseline) {
    activeBaseline = computeNextBaseline(null, fileLineMap, measuredChunk.maxChunkKb || 550);
  }

  // Gate 1: <=300 Line Limit & 0-Ratchet
  const t1 = Date.now();
  const ratchetCount = Object.keys(activeBaseline.files || {}).length;
  const lineRes = evaluateLineRatchet(fileLineMap, activeBaseline.files, { ...activeBaseline, maxNewFileLines: Math.min(activeBaseline.maxNewFileLines ?? 300, 300), warnFileLines: Math.min(activeBaseline.warnFileLines ?? 300, 300) });
  const lineDetails = lineRes.failures.map((f) => `${f.file}:${f.lines} (${f.reason})`);
  if (!shouldUpdateBaseline && ratchetCount > 0) lineDetails.push(`.ai/gate-baseline.json:1 (0-ratchet violated: ${ratchetCount} legacy file entries present)`);
  gateResults.push({ id: '1. Line Limit (<=300) & Ratchet', status: lineDetails.length > 0 ? 'FAIL' : lineRes.warnings.length > 0 ? 'WARN' : 'PASS', ms: Date.now() - t1, summary: `${lineDetails.length} fail, ${lineRes.warnings.length} warn, ${ratchetCount} ratchet`, details: lineDetails });

  // Gate 2: ADR-44 Theme & Token Lock
  const t2 = Date.now();
  const themeTargets = walkFiles(path.join(ROOT_DIR, 'Frontend', 'src'), (p) => /\.(?:js|jsx|ts|tsx|css)$/.test(p) && !isExemptPath(toRel(p), activeBaseline.exemptPaths) && !isShowcasePath(toRel(p)));
  const themeViolations = [];
  for (const full of themeTargets) {
    const rel = toRel(full);
    for (const v of scanThemeHygiene(fs.readFileSync(full, 'utf8'), { allowRawColors: isAllowedRawColorPath(rel) })) themeViolations.push(`${rel}:${v.line} [${v.rule}] ${v.match}`);
  }
  gateResults.push({ id: '2. V3 Theme & Token Lock', status: themeViolations.length > 0 ? 'FAIL' : 'PASS', ms: Date.now() - t2, summary: `${themeTargets.length} FE files scanned, ${themeViolations.length} violations`, details: themeViolations });

  // Gate 3: Recharts Tombstone & 3D Isolation
  const t3 = Date.now();
  const impViolations = [];
  const fePkgPath = path.join(ROOT_DIR, 'Frontend', 'package.json');
  if (fs.existsSync(fePkgPath) && /\brecharts\b/i.test(fs.readFileSync(fePkgPath, 'utf8'))) impViolations.push('Frontend/package.json:1 [recharts-tombstone] recharts package is forbidden');
  const allFeSrc = walkFiles(path.join(ROOT_DIR, 'Frontend', 'src'), (p) => /\.(?:js|jsx|ts|tsx|css)$/.test(p));
  for (const full of allFeSrc) {
    const rel = toRel(full);
    for (const v of scanForbiddenImports(fs.readFileSync(full, 'utf8'), rel)) {
      if (v.rule === 'recharts-tombstone' || v.rule === 'showcase-3d-isolation' || !isExemptPath(rel, activeBaseline.exemptPaths)) impViolations.push(`${rel}:${v.line} [${v.rule}] ${v.match}`);
    }
  }
  gateResults.push({ id: '3. Recharts & 3D Isolation', status: impViolations.length > 0 ? 'FAIL' : 'PASS', ms: Date.now() - t3, summary: `${allFeSrc.length} files + package.json scanned, ${impViolations.length} violations`, details: impViolations });

  // Gate 4: Homepage SHA-256 Seal
  const t4 = Date.now();
  const sealRes = verifyHomepageSeal({ rootDir: ROOT_DIR });
  gateResults.push({ id: '4. Homepage SHA-256 Seal', status: sealRes.status, ms: Date.now() - t4, summary: sealRes.summary, details: sealRes.details });

  // Gate 5: Backend Syntax
  const t5 = Date.now();
  const beFiles = walkFiles(path.join(ROOT_DIR, 'Backend'), (p) => p.endsWith('.js'));
  const syntaxErrors = [];
  for (const full of beFiles) {
    try { execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' }); } catch (err) { syntaxErrors.push(`${toRel(full)}:1 [syntax-error] ${(err.stderr || err.message).toString().split('\n')[0]}`); }
  }
  gateResults.push({ id: '5. Backend Syntax (node --check)', status: syntaxErrors.length > 0 ? 'FAIL' : 'PASS', ms: Date.now() - t5, summary: `${beFiles.length} Backend JS files checked`, details: syntaxErrors });

  // Gate 6: Frontend Build & Chunk Budget
  if (isFast) gateResults.push({ id: '6. Frontend Build & Chunk Budget', status: 'SKIP', ms: 0, summary: 'SKIP (--fast)', details: [] });
  else if (buildError) gateResults.push({ id: '6. Frontend Build & Chunk Budget', status: 'FAIL', ms: buildDurationMs, summary: 'vite build failed', details: [buildError] });
  else {
    const { maxChunkKb, maxChunkFile } = measuredChunk;
    const limitKb = activeBaseline.maxChunkKb;
    const targetKb = activeBaseline.targetChunkKb ?? 450;
    gateResults.push({ id: '6. Frontend Build & Chunk Budget', status: maxChunkKb > limitKb ? 'FAIL' : maxChunkKb > targetKb ? 'WARN' : 'PASS', ms: buildDurationMs, summary: `largest=${maxChunkKb} KB (${maxChunkFile || 'n/a'}) | ceiling=${limitKb} KB | target=${targetKb} KB`, details: maxChunkKb > limitKb ? [`Frontend/dist/assets/${maxChunkFile}:1 ${maxChunkKb} KB exceeds ceiling ${limitKb} KB`] : [] });
  }

  // Gate 7: Dead Page Check
  const t7 = Date.now();
  const pageFiles = walkFiles(path.join(ROOT_DIR, 'Frontend', 'src', 'pages'), (p) => /\.(?:js|jsx)$/.test(p));
  const allFeJs = walkFiles(path.join(ROOT_DIR, 'Frontend', 'src'), (p) => /\.(?:js|jsx)$/.test(p));
  const contentsByFile = new Map(allFeJs.map((full) => [full, fs.readFileSync(full, 'utf8')]));
  const deadPages = pageFiles.filter((pf) => !Array.from(contentsByFile.entries()).some(([other, c]) => other !== pf && c.includes(path.basename(pf, path.extname(pf))))).map((pf) => `${toRel(pf)}:1 [dead-page] Not referenced anywhere in Frontend/src/**`);
  gateResults.push({ id: '7. Dead Page Check', status: deadPages.length > 0 ? 'FAIL' : 'PASS', ms: Date.now() - t7, summary: `${pageFiles.length} pages verified, ${deadPages.length} dead`, details: deadPages });

  // Gate 8: PROGRESS.md Freshness
  const t8 = Date.now();
  let gitStatus = '';
  try { gitStatus = execSync('git status --short', { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { gitStatus = ''; }
  const statusLines = gitStatus ? gitStatus.split('\n') : [];
  const needWarn = statusLines.some((l) => /\b(?:Frontend|Backend)\//.test(l)) && !statusLines.some((l) => l.includes('.ai/PROGRESS.md'));
  gateResults.push({ id: '8. PROGRESS.md Freshness', status: needWarn ? 'WARN' : 'PASS', ms: Date.now() - t8, summary: needWarn ? 'Frontend/Backend modified without .ai/PROGRESS.md update' : 'Clean or .ai/PROGRESS.md updated', details: needWarn ? ['.ai/PROGRESS.md:1 Remember to record sprint delta before final commit'] : [] });

  console.log('\n=== TRUSS AI QUALITY GATE (ADR-44) ===');
  console.log(`${'GATE'.padEnd(34)} | ${'STATUS'.padEnd(6)} | ${'TIME'.padStart(7)} | SUMMARY\n${'-'.repeat(100)}`);
  for (const g of gateResults) {
    console.log(`${g.id.padEnd(34)} | ${g.status.padEnd(6)} | ${`${g.ms}ms`.padStart(7)} | ${g.summary}`);
    for (const d of g.details) console.log(`   -> ${d}`);
  }
  console.log('-'.repeat(100));
  const failCount = gateResults.filter((g) => g.status === 'FAIL').length;
  const warnCount = gateResults.filter((g) => g.status === 'WARN').length;
  console.log(`RESULT: ${failCount > 0 ? 'FAIL' : 'PASS'} (${failCount} failed, ${warnCount} warnings)${shouldUpdateBaseline ? ' [baseline updated]' : ''}\n`);
  process.exit(failCount > 0 ? 1 : 0);
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;
if (isMain) runCli();
