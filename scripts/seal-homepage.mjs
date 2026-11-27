import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');
export const DEFAULT_SHOWCASE_DIR = path.join(DEFAULT_ROOT_DIR, 'Frontend', 'src', 'showcase');
export const DEFAULT_SEAL_PATH = path.join(DEFAULT_ROOT_DIR, '.ai', 'homepage-seal.json');

function walkShowcaseFiles(dirPath, acc = []) {
  if (!fs.existsSync(dirPath)) return acc;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.DS_Store') continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkShowcaseFiles(fullPath, acc);
    } else if (entry.isFile()) {
      acc.push(fullPath);
    }
  }
  return acc;
}

export function sha256File(fullPath) {
  const buf = fs.readFileSync(fullPath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function computeShowcaseHashes(showcaseDir = DEFAULT_SHOWCASE_DIR, rootDir = DEFAULT_ROOT_DIR) {
  const files = walkShowcaseFiles(showcaseDir);
  const unsorted = {};
  for (const fullPath of files) {
    const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    unsorted[rel] = sha256File(fullPath);
  }
  const sorted = {};
  for (const key of Object.keys(unsorted).sort()) {
    sorted[key] = unsorted[key];
  }
  return sorted;
}

export function sealHomepage(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const showcaseDir = options.showcaseDir || path.join(rootDir, 'Frontend', 'src', 'showcase');
  const sealPath = options.sealPath || path.join(rootDir, '.ai', 'homepage-seal.json');

  if (!fs.existsSync(showcaseDir)) {
    throw new Error(`HOMEPAGE_SEAL_ERROR: Vitrin dizini bulunamadi (${showcaseDir})`);
  }
  const files = computeShowcaseHashes(showcaseDir, rootDir);
  const fileCount = Object.keys(files).length;
  if (fileCount === 0) {
    throw new Error('HOMEPAGE_SEAL_ERROR: Frontend/src/showcase icinde muhurlenecek dosya yok.');
  }

  const payload = {
    sealed: true,
    files,
  };
  fs.mkdirSync(path.dirname(sealPath), { recursive: true });
  fs.writeFileSync(sealPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return { sealed: true, fileCount, sealPath, files };
}

export function verifyHomepageSeal(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const showcaseDir = options.showcaseDir || path.join(rootDir, 'Frontend', 'src', 'showcase');
  const sealPath = options.sealPath || path.join(rootDir, '.ai', 'homepage-seal.json');
  const showcaseExists = fs.existsSync(showcaseDir);

  if (!fs.existsSync(sealPath)) {
    return {
      status: 'FAIL',
      code: 'HOMEPAGE_SEAL_BROKEN',
      summary: 'HOMEPAGE_SEAL_BROKEN (.ai/homepage-seal.json missing)',
      details: ['.ai/homepage-seal.json:1 [HOMEPAGE_SEAL_BROKEN] Seal manifest file is missing'],
    };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(sealPath, 'utf8'));
  } catch (err) {
    return {
      status: 'FAIL',
      code: 'HOMEPAGE_SEAL_BROKEN',
      summary: 'HOMEPAGE_SEAL_BROKEN (invalid seal JSON)',
      details: [`.ai/homepage-seal.json:1 [HOMEPAGE_SEAL_BROKEN] Invalid JSON: ${err.message}`],
    };
  }

  const sealedFlag = manifest?.sealed;
  const sealedFiles =
    manifest?.files && typeof manifest.files === 'object' && !Array.isArray(manifest.files)
      ? manifest.files
      : null;

  if (typeof sealedFlag !== 'boolean' || !sealedFiles) {
    return {
      status: 'FAIL',
      code: 'HOMEPAGE_SEAL_BROKEN',
      summary: 'HOMEPAGE_SEAL_BROKEN (malformed manifest schema)',
      details: ['.ai/homepage-seal.json:1 [HOMEPAGE_SEAL_BROKEN] Expected { "sealed": boolean, "files": object }'],
    };
  }

  const sealedKeys = Object.keys(sealedFiles);

  if (!showcaseExists) {
    if (sealedFlag === true || sealedKeys.length > 0) {
      return {
        status: 'FAIL',
        code: 'HOMEPAGE_SEAL_BROKEN',
        summary: 'HOMEPAGE_SEAL_BROKEN (showcase directory missing while sealed)',
        details: ['Frontend/src/showcase:1 [HOMEPAGE_SEAL_BROKEN] Sealed showcase directory was deleted'],
      };
    }
    return {
      status: 'PASS',
      code: 'UNSEALED_PRE_M2',
      summary: 'sealed=false (showcase absent, awaiting M2 migration)',
      details: [],
    };
  }

  if (sealedFlag !== true) {
    return {
      status: 'FAIL',
      code: 'HOMEPAGE_SEAL_BROKEN',
      summary: 'HOMEPAGE_SEAL_BROKEN (Frontend/src/showcase exists with sealed=false)',
      details: [
        '.ai/homepage-seal.json:1 [HOMEPAGE_SEAL_BROKEN] Frontend/src/showcase exists; sealed must be true (run node scripts/seal-homepage.mjs)',
      ],
    };
  }

  const liveFiles = computeShowcaseHashes(showcaseDir, rootDir);
  const liveKeys = Object.keys(liveFiles);
  const violations = [];

  if (sealedKeys.length === 0 || liveKeys.length === 0) {
    violations.push(
      'Frontend/src/showcase:1 [HOMEPAGE_SEAL_BROKEN] Showcase directory or seal manifest has 0 files'
    );
  }

  for (const relPath of sealedKeys) {
    if (!Object.prototype.hasOwnProperty.call(liveFiles, relPath)) {
      violations.push(`${relPath}:1 [HOMEPAGE_SEAL_BROKEN] Sealed file was deleted`);
    } else if (liveFiles[relPath] !== sealedFiles[relPath]) {
      violations.push(
        `${relPath}:1 [HOMEPAGE_SEAL_BROKEN] SHA-256 mismatch (expected ${sealedFiles[relPath].slice(0, 12)}..., got ${liveFiles[relPath].slice(0, 12)}...)`
      );
    }
  }

  for (const relPath of liveKeys) {
    if (!Object.prototype.hasOwnProperty.call(sealedFiles, relPath)) {
      violations.push(`${relPath}:1 [HOMEPAGE_SEAL_BROKEN] Unsealed file added to Frontend/src/showcase`);
    }
  }

  if (violations.length > 0) {
    return {
      status: 'FAIL',
      code: 'HOMEPAGE_SEAL_BROKEN',
      summary: `HOMEPAGE_SEAL_BROKEN (${violations.length} integrity violation(s))`,
      details: violations,
    };
  }

  return {
    status: 'PASS',
    code: 'SEALED_OK',
    summary: `sealed=true (${liveKeys.length} showcase files SHA-256 verified)`,
    details: [],
  };
}

function runCli() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--verify')) {
    const res = verifyHomepageSeal();
    console.log(`[seal-homepage] ${res.status}: ${res.summary}`);
    for (const d of res.details) console.log(`  -> ${d}`);
    process.exit(res.status === 'PASS' ? 0 : 1);
  }
  try {
    const out = sealHomepage();
    console.log(`[seal-homepage] SEALED ${out.fileCount} files -> ${path.relative(DEFAULT_ROOT_DIR, out.sealPath)}`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;
if (isMain) runCli();
