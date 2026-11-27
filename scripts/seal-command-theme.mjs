import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyHomepageSeal } from './seal-homepage.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');
export const DEFAULT_COMMAND_SEAL_PATH = path.join(DEFAULT_ROOT_DIR, '.ai', 'command-theme-seal.json');

const EXACT_SEAL_TARGETS = [
  'Frontend/index.html',
  'Frontend/public/favicon.ico',
  'Frontend/src/components/Mark.jsx',
  'Frontend/src/dashboard/CommandStage.jsx',
  'Frontend/src/dashboard/dashboard.css',
  'Frontend/src/index.css',
];

const REQUIRED_BRAND_PUBLIC_FILES = [
  'Frontend/public/truss-mark-16.png',
  'Frontend/public/truss-mark-32.png',
  'Frontend/public/truss-mark-180.png',
  'Frontend/public/truss-mark.svg',
  'Frontend/public/truss-mask.svg',
];

export function isForbiddenCommandSealScope(relPath) {
  const norm = String(relPath ?? '').replace(/\\/g, '/');
  return (
    norm === 'Frontend/src/dashboard/Dashboard.jsx' ||
    norm === 'Frontend/src/dashboard/shell/TopBar.jsx' ||
    norm === 'Frontend/src/dashboard/shell/Shell.jsx' ||
    norm.startsWith('Frontend/src/dashboard/views/') ||
    norm.startsWith('Frontend/src/dashboard/data/')
  );
}

function walkCssFiles(dirPath, acc = []) {
  if (!fs.existsSync(dirPath)) return acc;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) walkCssFiles(full, acc);
    else if (entry.isFile() && entry.name.endsWith('.css')) acc.push(full);
  }
  return acc;
}

export function sha256File(fullPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(fullPath)).digest('hex');
}

export function collectCommandThemeTargets(rootDir = DEFAULT_ROOT_DIR) {
  const relSet = new Set([...EXACT_SEAL_TARGETS, ...REQUIRED_BRAND_PUBLIC_FILES]);
  const stylesDir = path.join(rootDir, 'Frontend', 'src', 'dashboard', 'styles');
  for (const full of walkCssFiles(stylesDir)) {
    relSet.add(path.relative(rootDir, full).replace(/\\/g, '/'));
  }
  const publicDir = path.join(rootDir, 'Frontend', 'public');
  if (fs.existsSync(publicDir)) {
    for (const entry of fs.readdirSync(publicDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.startsWith('truss-')) {
        relSet.add(`Frontend/public/${entry.name}`);
      }
    }
  }
  return Array.from(relSet).sort();
}

export function computeCommandThemeHashes(rootDir = DEFAULT_ROOT_DIR) {
  const targets = collectCommandThemeTargets(rootDir);
  const files = {};
  const missing = [];
  for (const rel of targets) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) missing.push(rel);
    else files[rel] = sha256File(full);
  }
  return { files, missing };
}

export function sealCommandTheme(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const sealPath = options.sealPath || path.join(rootDir, '.ai', 'command-theme-seal.json');
  const { files, missing } = computeCommandThemeHashes(rootDir);
  if (missing.length > 0) {
    throw new Error(`COMMAND_THEME_SEAL_ERROR: Eksik görsel çekirdek dosyaları: ${missing.join(', ')}`);
  }
  for (const rel of Object.keys(files)) {
    if (isForbiddenCommandSealScope(rel)) {
      throw new Error(`COMMAND_THEME_SEAL_SCOPE_VIOLATION: Faz S2 veri dosyası mühürlenemez (${rel})`);
    }
  }
  const payload = { sealed: true, files };
  fs.mkdirSync(path.dirname(sealPath), { recursive: true });
  fs.writeFileSync(sealPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return { sealed: true, fileCount: Object.keys(files).length, sealPath, files };
}

export function verifyCommandThemeSeal(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const sealPath = options.sealPath || path.join(rootDir, '.ai', 'command-theme-seal.json');
  if (!fs.existsSync(sealPath)) {
    return {
      status: 'FAIL',
      code: 'COMMAND_THEME_SEAL_BROKEN',
      summary: 'COMMAND_THEME_SEAL_BROKEN (.ai/command-theme-seal.json missing)',
      details: ['.ai/command-theme-seal.json:1 [COMMAND_THEME_SEAL_BROKEN] Seal manifest file is missing'],
    };
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(sealPath, 'utf8'));
  } catch (err) {
    return {
      status: 'FAIL',
      code: 'COMMAND_THEME_SEAL_BROKEN',
      summary: 'COMMAND_THEME_SEAL_BROKEN (invalid seal JSON)',
      details: [`.ai/command-theme-seal.json:1 [COMMAND_THEME_SEAL_BROKEN] Invalid JSON: ${err.message}`],
    };
  }
  const sealedFiles = manifest?.files && typeof manifest.files === 'object' && !Array.isArray(manifest.files) ? manifest.files : null;
  if (manifest?.sealed !== true || !sealedFiles) {
    return {
      status: 'FAIL',
      code: 'COMMAND_THEME_SEAL_BROKEN',
      summary: 'COMMAND_THEME_SEAL_BROKEN (sealed=true ve files nesnesi zorunlu)',
      details: ['.ai/command-theme-seal.json:1 [COMMAND_THEME_SEAL_BROKEN] Expected { "sealed": true, "files": object }'],
    };
  }

  const violations = [];
  const sealedKeys = Object.keys(sealedFiles);
  for (const rel of sealedKeys) {
    if (isForbiddenCommandSealScope(rel)) {
      violations.push(`${rel}:1 [COMMAND_THEME_SEAL_SCOPE_VIOLATION] Faz S2 dinamik görünüm/kabuk dosyası mühür kapsamına alınamaz`);
    }
  }
  const { files: liveFiles, missing } = computeCommandThemeHashes(rootDir);
  for (const rel of missing) {
    violations.push(`${rel}:1 [COMMAND_THEME_SEAL_BROKEN] Required visual/brand asset missing`);
  }
  for (const rel of sealedKeys) {
    if (!Object.prototype.hasOwnProperty.call(liveFiles, rel)) {
      if (!missing.includes(rel)) violations.push(`${rel}:1 [COMMAND_THEME_SEAL_BROKEN] Sealed file was deleted`);
    } else if (liveFiles[rel] !== sealedFiles[rel]) {
      violations.push(`${rel}:1 [COMMAND_THEME_SEAL_BROKEN] SHA-256 mismatch (expected ${sealedFiles[rel].slice(0, 12)}..., got ${liveFiles[rel].slice(0, 12)}...)`);
    }
  }
  for (const rel of Object.keys(liveFiles)) {
    if (!Object.prototype.hasOwnProperty.call(sealedFiles, rel)) {
      violations.push(`${rel}:1 [COMMAND_THEME_SEAL_BROKEN] Unsealed visual/brand file added`);
    }
  }

  if (violations.length > 0) {
    return {
      status: 'FAIL',
      code: 'COMMAND_THEME_SEAL_BROKEN',
      summary: `COMMAND_THEME_SEAL_BROKEN (${violations.length} integrity violation(s))`,
      details: violations,
    };
  }
  return {
    status: 'PASS',
    code: 'COMMAND_SEALED_OK',
    summary: `sealed=true (${sealedKeys.length} command/brand files SHA-256 verified)`,
    details: [],
  };
}

export function verifyDualDesignSeals(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const home = verifyHomepageSeal({ rootDir, sealPath: options.homepageSealPath });
  const cmd = verifyCommandThemeSeal({ rootDir, sealPath: options.commandSealPath });
  const ok = home.status === 'PASS' && cmd.status === 'PASS';
  return {
    status: ok ? 'PASS' : 'FAIL',
    code: !ok ? (home.status !== 'PASS' ? home.code : cmd.code) : 'DUAL_SEAL_OK',
    summary: `HOMEPAGE_SEAL=${home.status} (${home.summary}) | COMMAND_THEME_SEAL=${cmd.status} (${cmd.summary})`,
    details: [...home.details, ...cmd.details],
    homepage: home,
    command: cmd,
  };
}

function runCli() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--verify')) {
    const res = args.has('--command-only') ? verifyCommandThemeSeal() : verifyDualDesignSeals();
    console.log(`[seal-command-theme] ${res.status}: ${res.summary}`);
    for (const d of res.details) console.log(`  -> ${d}`);
    process.exit(res.status === 'PASS' ? 0 : 1);
  }
  const out = sealCommandTheme();
  console.log(`[seal-command-theme] SEALED ${out.fileCount} files -> ${path.relative(DEFAULT_ROOT_DIR, out.sealPath)}`);
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;
if (isMain) runCli();
