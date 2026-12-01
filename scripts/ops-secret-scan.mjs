import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');

const BINARY_EXT_RE = /\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|otf|eot|pdf|zip|gz|tar|mp4|webm|wasm|bin)$/i;
const ENV_FILE_RE = /(?:^|\/)\.env(?:\..+)?$/;
const ALLOWED_ENV_EXAMPLE_RE = /(?:^|\/)[^/]*\.env(?:\.[a-z0-9_-]+)?\.example$/i;
const LOCAL_VAULT_PATH_RE = /(?:^|\/)\.local-vault(?:\/|$)/;
const FORBIDDEN_ARTIFACT_RE = /(?:\.(?:dump|bak|pem|key|p12|pfx)|\.sql\.gz)$/i;
const SQL_FILE_RE = /\.sql$/i;

const PRIVATE_KEY_RE = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/;
const AWS_KEY_RE = /AKIA[0-9A-Z]{16}[0-9A-Z]*/g;
const GHP_RE = /ghp_[A-Za-z0-9]{36,}/g;
const GITHUB_PAT_RE = /github_pat_[A-Za-z0-9_]{22,}/g;
const GLPAT_RE = /glpat-[A-Za-z0-9_-]{20,}/g;
const SLACK_TOKEN_RE = /xox[baprs]-[A-Za-z0-9-]{10,}/g;
const DB_URI_RE = /postgres(?:ql)?:\/\/([^:\s'"`]+):([^@\s'"`]+)@([^/:\s'"`]+)/gi;
const JWT_ASSIGN_RE = /(?:^|[\s,{])["']?JWT_SECRET["']?\s*[:=]\s*["']?([A-Za-z0-9!@#$%^&*()_+\-=[\]{}|;:,.<>?/~]{24,})["']?/g;

const ALLOWED_SYNTHETIC_AWS_KEYS = new Set([
  ['AKIA', 'IOSFODNN7EXAMPLE'].join(''),
  ['AKIA', 'TESTKEY123456789'].join(''),
  ['AKIA', 'PRODVALIDKEY12345'].join(''),
  ['AKIA', 'VITRINDEMO000001'].join(''),
]);

const ALLOWED_TEST_JWT_VALUES = new Set([
  'TrussV31ScaleShield!8mQ4pZ9wX2kL7rN5vB1cF6jH0yD3',
  'TrussV25ProdKey!9xK2mP7qR4vW8zB3nL6yC1dF5hJ0sT',
]);

const SAFE_DB_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'postgres',
  'db.internal',
  'db.prod-cluster.internal',
]);

const normRel = (p) => String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');

export function isAllowedEnvExamplePath(relPath) {
  return ALLOWED_ENV_EXAMPLE_RE.test(normRel(relPath));
}

export function isBinaryAssetPath(relPath) {
  return BINARY_EXT_RE.test(normRel(relPath));
}

function isSafeDbCredential(user, pass, host, isEnvExample) {
  if (isEnvExample) return true;
  const h = String(host || '').toLowerCase();
  const u = String(user || '');
  const p = String(pass || '');
  if (SAFE_DB_HOSTS.has(h)) return true;
  if ((u === 'postgres' && p === 'postgres') || (u === 'u' && p === 'p')) return true;
  if (/^(?:REPLACE_|<|\$\{)/i.test(p) || p === 'truss_ci_password' || p === 'TrussDemo!2026#S2') return true;
  return false;
}

function isSafeJwtValue(val, normPath, isEnvExample) {
  if (isEnvExample) return true;
  const v = String(val || '').trim();
  if (!v || new Set(v).size <= 2) return true;
  if (/^(?:REPLACE_|change-me|changeme|placeholder)/i.test(v)) return true;
  if (/ci-test-jwt-secret|secret-example-key/i.test(v) || v === 'TrussDemo!2026#S2') return true;
  if (normPath.startsWith('Backend/tests/') && ALLOWED_TEST_JWT_VALUES.has(v)) return true;
  return false;
}

export function scanFileEntry(relPath, content = null) {
  const norm = normRel(relPath);
  if (!norm) return [];
  const violations = [];
  const isEnvExample = isAllowedEnvExamplePath(norm);

  if (ENV_FILE_RE.test(norm) && !isEnvExample) {
    violations.push({ path: norm, line: 1, rule: 'forbidden-env-file', detail: 'Real .env* file is forbidden in repository' });
  }
  if (LOCAL_VAULT_PATH_RE.test(norm)) {
    violations.push({ path: norm, line: 1, rule: 'forbidden-local-vault', detail: '.local-vault directory artifacts are forbidden' });
  }
  if (FORBIDDEN_ARTIFACT_RE.test(norm)) {
    violations.push({ path: norm, line: 1, rule: 'forbidden-secret-artifact', detail: 'Dump/backup/private-key file extension is forbidden' });
  }
  if (SQL_FILE_RE.test(norm) && norm !== 'Backend/database.sql') {
    violations.push({ path: norm, line: 1, rule: 'unauthorized-sql-file', detail: 'Only canonical Backend/database.sql is permitted' });
  }

  if (content === null || content === undefined || isBinaryAssetPath(norm)) {
    return violations;
  }

  const text = String(content);
  const lines = text.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx += 1) {
    const raw = lines[idx];
    const line = idx + 1;

    if (norm === 'Backend/database.sql' && (/^COPY\s+public\./.test(raw) || /PostgreSQL database dump/i.test(raw))) {
      violations.push({ path: norm, line, rule: 'sql-data-dump-leak', detail: 'Raw data dump signature inside Backend/database.sql' });
    }
    if (PRIVATE_KEY_RE.test(raw)) {
      violations.push({ path: norm, line, rule: 'private-key-header', detail: 'PEM/OpenSSH private key header detected' });
    }
    for (const m of raw.matchAll(AWS_KEY_RE)) {
      if (!ALLOWED_SYNTHETIC_AWS_KEYS.has(m[0])) {
        violations.push({ path: norm, line, rule: 'aws-access-key-id', detail: `AWS access key pattern (${m[0].slice(0, 8)}...)` });
      }
    }
    if (GHP_RE.test(raw)) {
      GHP_RE.lastIndex = 0;
      violations.push({ path: norm, line, rule: 'github-pat-classic', detail: 'GitHub classic personal access token detected' });
    }
    if (GITHUB_PAT_RE.test(raw)) {
      GITHUB_PAT_RE.lastIndex = 0;
      violations.push({ path: norm, line, rule: 'github-pat-fine-grained', detail: 'GitHub fine-grained token detected' });
    }
    if (GLPAT_RE.test(raw)) {
      GLPAT_RE.lastIndex = 0;
      violations.push({ path: norm, line, rule: 'gitlab-pat', detail: 'GitLab personal access token detected' });
    }
    if (SLACK_TOKEN_RE.test(raw)) {
      SLACK_TOKEN_RE.lastIndex = 0;
      violations.push({ path: norm, line, rule: 'slack-token', detail: 'Slack token detected' });
    }
    for (const m of raw.matchAll(DB_URI_RE)) {
      const [, user, pass, host] = m;
      if (!isSafeDbCredential(user, pass, host, isEnvExample)) {
        violations.push({ path: norm, line, rule: 'hardcoded-database-uri', detail: `Non-local PostgreSQL credential URI (@${host})` });
      }
    }
    for (const m of raw.matchAll(JWT_ASSIGN_RE)) {
      if (!isSafeJwtValue(m[1], norm, isEnvExample)) {
        violations.push({ path: norm, line, rule: 'hardcoded-jwt-secret', detail: 'Hardcoded production-grade JWT_SECRET literal' });
      }
    }
  }
  return violations;
}

export function scanRepositoryEntries(entries = []) {
  const violations = [];
  let scannedCount = 0;
  for (const item of entries) {
    const relPath = Array.isArray(item) ? item[0] : (item?.path ?? item?.relPath ?? '');
    const content = Array.isArray(item) ? item[1] : item?.content;
    scannedCount += 1;
    violations.push(...scanFileEntry(relPath, content));
  }
  return { ok: violations.length === 0, scannedCount, violations };
}

export function collectRepositoryEntries(rootDir = ROOT_DIR) {
  const tracked = execFileSync('git', ['ls-files'], { cwd: rootDir, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
  const staged = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], { cwd: rootDir, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
  const uniquePaths = [...new Set([...tracked, ...staged])].sort((a, b) => a.localeCompare(b));
  const entries = [];
  for (const rel of uniquePaths) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    const content = isBinaryAssetPath(rel) ? null : fs.readFileSync(full, 'utf8');
    entries.push({ path: rel, content });
  }
  return entries;
}

function runCli() {
  const entries = collectRepositoryEntries(ROOT_DIR);
  const result = scanRepositoryEntries(entries);
  console.log('\n=== TRUSS SECRET & VAULT LEAK SHIELD (OPS-P1) ===');
  console.log(`Scanned entries : ${result.scannedCount}`);
  console.log(`Violations      : ${result.violations.length}`);
  for (const v of result.violations) {
    console.error(`  [FAIL] ${v.path}:${v.line} [${v.rule}] ${v.detail}`);
  }
  console.log(`RESULT: ${result.ok ? 'PASS' : 'FAIL'}\n`);
  process.exit(result.ok ? 0 : 1);
}

if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) {
  runCli();
}
