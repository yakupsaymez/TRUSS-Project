import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DEMO_ORGS, DEMO_USERS } from './seed-data/demoBlueprint.mjs';
import { verifyLiveEmailDns } from './ops-verify-email-dns.mjs';

const __filename = fileURLToPath(import.meta.url);
const require = createRequire(import.meta.url);
const { Pool } = require('../Backend/node_modules/pg');
const {
  MIN_PROD_JWT_LENGTH, MIN_PROD_JWT_ENTROPY_CHARS, WEAK_JWT_PATTERN,
  validateProdJwtSecret, validateProdCorsOrigins, resolveUnifiedVaultConfig,
} = require('../Backend/utils/prodReadinessGuard.js');
const { parseSentryDsn } = require('../Backend/services/opsTelemetryService.js');

export const FOREIGN_SUBPROCESSOR_DOMAINS = [
  'amazonaws.com', 'r2.cloudflarestorage.com', 'backblazeb2.com', 'digitaloceanspaces.com',
  'sentry.io', 'ingest.sentry.io', 'resend.com', 'sendgrid.net', 'mailgun.org', 'postmarkapp.com', 'betterstack.com', 'hc-ping.com',
];
const CANONICAL_TABLES = [
  'users', 'araclar', 'parca_takip', 'bakimlar', 'yakitlar', 'organizations', 'arac_sofor_atamalari',
  'ref_kategoriler', 'ref_markalar', 'ref_kategori_marka', 'ref_modeller', 'ref_arac_varyantlari',
  'bildirim_olaylari', 'yakit_anomalileri', 'denetim_kayitlari', 'is_emirleri', 'belge_kasasi',
  'zimmet_muayeneleri', 'geri_bildirimler', 'sayac_okumalari', 'schema_migrations',
];
const REQUIRED_MIGS = Array.from({ length: 15 }, (_, i) => `${String(i).padStart(3, '0')}_`);
const PLACEHOLDER_RE = /(?:^replace_|replace_with|changeme|change-me|placeholder)/i;
const RESIDENCY_URL_KEYS = ['S3_ENDPOINT', 'VAULT_S3_ENDPOINT', 'S3_PUBLIC_BASE_URL', 'VAULT_PUBLIC_ORIGIN', 'ERROR_TRACKER_DSN', 'ERROR_WEBHOOK_URL', 'CRON_HEARTBEAT_URL', 'CRON_HEARTBEAT_FAIL_URL', 'SMTP_HOST', 'EMAIL_WEBHOOK_URL'];

export function loadEnvFile(filePath) {
  const abs = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(abs)) throw new Error(`Env dosyasi bulunamadi: ${filePath}`);
  const out = {};
  for (const raw of fs.readFileSync(abs, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[line.slice(0, eq).trim()] = val;
  }
  return out;
}

function isInternalDbHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return !h.includes('.') || ['localhost', '127.0.0.1', '::1'].includes(h) || /\.(?:internal|local)$/.test(h) || /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(h);
}

function findForeignDomain(rawVal) {
  const val = String(rawVal || '').trim().toLowerCase();
  if (!val) return null;
  let host = val;
  try { host = new URL(val).hostname.toLowerCase(); } catch { host = val.replace(/^[^@]+@/, '').split(/[/:?]/)[0]; }
  return FOREIGN_SUBPROCESSOR_DOMAINS.find((d) => host === d || host.endsWith(`.${d}`) || val.includes(d)) || null;
}

function extractSenderDomain(env) {
  if (String(env.DKIM_DOMAIN || '').trim()) return String(env.DKIM_DOMAIN).trim();
  const m = /@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(String(env.EMAIL_FROM || env.SMTP_FROM || '').trim());
  return m ? m[1].toLowerCase() : '';
}

export async function verifyGoLiveReadiness(envMap = {}, options = {}) {
  const env = envMap || {};
  const errors = [], warnings = [];
  const fail = (code, key, message) => errors.push({ code, key, message });

  if (String(env.NODE_ENV || '').trim() !== 'production') fail('INVALID_NODE_ENV', 'NODE_ENV', 'NODE_ENV=production zorunludur.');
  const clusterMode = String(env.CLUSTER_MODE || '').trim().toLowerCase();
  const repRaw = String(env.REPLICA_COUNT ?? '1').trim();
  if (clusterMode !== 'single' || repRaw !== '1') fail('CLUSTER_MODE_SINGLE_REQUIRED', 'CLUSTER_MODE', 'Canli kesimde CLUSTER_MODE=single ve REPLICA_COUNT=1 zorunludur (DAY-2 OPS #1/#3).');
  if (String(env.TRUST_PROXY ?? '').trim() !== '1') fail('INVALID_TRUST_PROXY', 'TRUST_PROXY', 'TRUST_PROXY=1 zorunludur.');
  if (String(env.STEP_UP_OTP_MODE || '').trim().toLowerCase() !== 'enforced') fail('STEP_UP_OTP_NOT_ENFORCED', 'STEP_UP_OTP_MODE', 'STEP_UP_OTP_MODE=enforced zorunludur.');
  if (String(env.PUBLIC_SELF_REGISTER_MODE || '').trim().toLowerCase() !== 'disabled') fail('SELF_REGISTER_ENABLED_IN_PROD', 'PUBLIC_SELF_REGISTER_MODE', 'Uretimde PUBLIC_SELF_REGISTER_MODE=disabled zorunludur (K-1).');

  const jwtStr = String(env.JWT_SECRET || '').trim();
  const jwtRes = validateProdJwtSecret(jwtStr, { nodeEnv: 'production' });
  if (!jwtRes.ok) fail(jwtRes.code, 'JWT_SECRET', jwtRes.message);

  const telStr = String(env.TELEMATICS_WEBHOOK_SECRET || '').trim();
  if (!telStr) fail('TELEMATICS_SECRET_MISSING', 'TELEMATICS_WEBHOOK_SECRET', 'TELEMATICS_WEBHOOK_SECRET zorunludur.');
  else if (jwtStr && telStr === jwtStr) fail('TELEMATICS_SECRET_REUSED_JWT', 'TELEMATICS_WEBHOOK_SECRET', 'TELEMATICS_WEBHOOK_SECRET ile JWT_SECRET ayni olamaz.');
  else if (telStr.length < MIN_PROD_JWT_LENGTH || new Set(telStr).size < MIN_PROD_JWT_ENTROPY_CHARS || WEAK_JWT_PATTERN.test(telStr) || PLACEHOLDER_RE.test(telStr)) {
    fail('TELEMATICS_SECRET_WEAK', 'TELEMATICS_WEBHOOK_SECRET', 'TELEMATICS_WEBHOOK_SECRET >= 32 karakter ve >= 10 benzersiz entropiye sahip olmalidir.');
  }

  const corsRes = validateProdCorsOrigins(env.CORS_ORIGIN, { nodeEnv: 'production', requireHttps: true });
  if (!corsRes.ok) fail(corsRes.code, 'CORS_ORIGIN', corsRes.message);

  const vDriver = String(env.VAULT_DRIVER || '').trim().toLowerCase();
  const docDriver = String(env.DOC_VAULT_DRIVER || 's3').trim().toLowerCase();
  const vaultCfg = resolveUnifiedVaultConfig({ ...env, NODE_ENV: 'production', CLUSTER_MODE: 'single', REPLICA_COUNT: '1' });
  if (vDriver !== 's3' || docDriver !== 's3') fail('VAULT_DRIVER_S3_REQUIRED', 'VAULT_DRIVER', 'VAULT_DRIVER=s3 zorunludur.');
  for (const ve of vaultCfg.errors) fail(ve.code, ve.key, ve.message);

  const dbUrl = String(env.DATABASE_URL || '').trim();
  try {
    const u = new URL(dbUrl);
    if (!/^postgres(?:ql)?:$/i.test(u.protocol) || !u.hostname || PLACEHOLDER_RE.test(decodeURIComponent(u.password || ''))) throw new Error('bad');
    const poolMode = (u.searchParams.get('pool_mode') || String(env.PGBOUNCER_POOL_MODE || '')).trim().toLowerCase();
    if (poolMode === 'transaction' || /pool_mode\s*=\s*transaction/i.test(dbUrl)) {
      fail('PGBOUNCER_TRANSACTION_MODE_FORBIDDEN', 'DATABASE_URL', 'DAY-2 OPS #1: PgBouncer pool_mode=transaction yasaktir (pg_advisory_lock bozulur).');
    } else if (u.port === '6432' && poolMode !== 'session') {
      warnings.push({ code: 'PGBOUNCER_VERIFY_SESSION_MODE', key: 'DATABASE_URL', message: 'Port 6432 tespit edildi; pool_mode=session oldugunu dogrulayin.' });
    }
    const sslMode = (u.searchParams.get('sslmode') || '').toLowerCase();
    if (!isInternalDbHost(u.hostname) && !['require', 'verify-ca', 'verify-full'].includes(sslMode)) {
      fail('DB_SSL_REQUIRED', 'DATABASE_URL', 'Harici PostgreSQL aginda sslmode=require|verify-ca|verify-full zorunludur.');
    }
  } catch { fail('INVALID_DATABASE_URL', 'DATABASE_URL', 'Gecerli ve yer-tutucusuz DATABASE_URL zorunludur.'); }

  const residencyMode = String(env.KVKK_RESIDENCY_MODE || 'TR_STRICT').trim().toUpperCase();
  if (residencyMode !== 'TR_STRICT' && residencyMode !== 'GLOBAL_SCC') fail('INVALID_KVKK_RESIDENCY_MODE', 'KVKK_RESIDENCY_MODE', 'KVKK_RESIDENCY_MODE TR_STRICT veya GLOBAL_SCC olmalidir.');
  if (String(env.SENTRY_DSN || '').trim()) fail('LEGACY_SENTRY_DSN_FORBIDDEN', 'SENTRY_DSN', 'DIKIS-8: SENTRY_DSN yerine ERROR_TRACKER_DSN kullanilmalidir.');

  const dsnRaw = String(env.ERROR_TRACKER_DSN || '').trim(), hbRaw = String(env.CRON_HEARTBEAT_URL || '').trim();
  if (!dsnRaw || !hbRaw) fail('MISSING_OBSERVABILITY_ENDPOINTS', 'ERROR_TRACKER_DSN', 'ERROR_TRACKER_DSN ve CRON_HEARTBEAT_URL zorunludur.');
  else {
    if (!parseSentryDsn(dsnRaw) || PLACEHOLDER_RE.test(dsnRaw) || /replace_/i.test(dsnRaw)) fail('INVALID_ERROR_TRACKER_DSN', 'ERROR_TRACKER_DSN', 'Gecerli bir GlitchTip/Sentry DSN zorunludur.');
    try { const hu = new URL(hbRaw); if (!/^https?:$/.test(hu.protocol) || /replace_/i.test(hbRaw)) throw new Error('hb'); } catch { fail('INVALID_CRON_HEARTBEAT_URL', 'CRON_HEARTBEAT_URL', 'Gecerli CRON_HEARTBEAT_URL zorunludur.'); }
  }

  const emailProv = String(env.EMAIL_PROVIDER || '').trim().toLowerCase();
  if (!emailProv || emailProv === 'noop') fail('NOOP_EMAIL_IN_PROD', 'EMAIL_PROVIDER', 'Uretimde EMAIL_PROVIDER=noop yasaktir.');
  else if (residencyMode === 'TR_STRICT' && emailProv === 'resend') fail('KVKK_YOL_A_VIOLATION', 'EMAIL_PROVIDER', 'KVKK TR_STRICT kipinde yurt disi EMAIL_PROVIDER=resend yasaktir.');
  else if (!['smtp', 'webhook', 'resend'].includes(emailProv)) fail('INVALID_EMAIL_PROVIDER', 'EMAIL_PROVIDER', 'EMAIL_PROVIDER yalniz smtp veya webhook olabilir.');
  else if (emailProv === 'smtp' && (!String(env.SMTP_HOST || '').trim() || PLACEHOLDER_RE.test(String(env.SMTP_HOST).trim()))) fail('SMTP_CONFIG_INCOMPLETE', 'SMTP_HOST', 'EMAIL_PROVIDER=smtp icin gecerli SMTP_HOST zorunludur.');
  else if (emailProv === 'webhook' && !String(env.EMAIL_WEBHOOK_URL || '').trim()) fail('EMAIL_WEBHOOK_MISSING', 'EMAIL_WEBHOOK_URL', 'EMAIL_PROVIDER=webhook icin EMAIL_WEBHOOK_URL zorunludur.');

  if (residencyMode === 'TR_STRICT') {
    for (const key of RESIDENCY_URL_KEYS) {
      const foreign = findForeignDomain(env[key]);
      if (foreign) fail('KVKK_YOL_A_FOREIGN_SUBPROCESSOR', key, `KVKK Md. 9 Yol-A ihlali: ${key} yurt disi alt-isleyen iceriyor (${foreign}).`);
    }
  }

  if (options.checkDb || options.pgClient || options.pool) {
    let client = options.pgClient || options.pool || null, ownsPool = false;
    try {
      if (!client) { client = new Pool({ connectionString: dbUrl }); ownsPool = true; }
      const tblRows = (await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'")).rows.map((r) => r.table_name);
      const missingTbl = CANONICAL_TABLES.filter((t) => !tblRows.includes(t));
      if (missingTbl.length > 0) fail('DB_SCHEMA_INCOMPLETE', 'DATABASE_URL', `Eksik kanonik tablolar: ${missingTbl.join(', ')}`);
      const migs = (await client.query('SELECT version FROM schema_migrations')).rows.map((r) => r.version);
      if (REQUIRED_MIGS.some((p) => !migs.some((v) => v.startsWith(p)))) fail('DB_MIGRATIONS_INCOMPLETE', 'DATABASE_URL', 'schema_migrations 000..014 tam degil.');

      const demoUnvans = Object.values(DEMO_ORGS).map((o) => o.unvan), demoTaxIds = Object.values(DEMO_ORGS).map((o) => o.vergi_no);
      const demoEmails = DEMO_USERS.map((u) => u.email.toLowerCase());
      const orgHits = Number((await client.query('SELECT COUNT(*)::int AS c FROM organizations WHERE unvan = ANY($1::text[]) OR vergi_no = ANY($2::text[])', [demoUnvans, demoTaxIds])).rows[0]?.c || 0);
      const usrHits = Number((await client.query("SELECT COUNT(*)::int AS c FROM users WHERE LOWER(email) = ANY($1::text[]) OR email ILIKE '%@trussdemo.com.tr' OR email ILIKE '%@orgb-demo.com.tr' OR email ILIKE '%@truss.demo%'", [demoEmails])).rows[0]?.c || 0);
      if (orgHits > 0 || usrHits > 0) fail('PROD_DEMO_DATA_CONTAMINATION', 'DATABASE_URL', `Uretim DB icinde kanonik demo izi tespit edildi (org=${orgHits}, user=${usrHits}).`);
    } catch (err) {
      fail('DB_CHECK_FAILED', 'DATABASE_URL', `Veritabani dogrulama hatasi: ${err.code || err.message}`);
    } finally { if (ownsPool && client) await client.end().catch(() => null); }
  }

  if (options.checkLiveEndpoints) {
    const fetchFn = options.fetchImpl || globalThis.fetch;
    const dsn = parseSentryDsn(dsnRaw);
    if (dsn) {
      const r = await fetchFn(`${dsn.protocol}//${dsn.host}/`, { method: 'GET', signal: AbortSignal.timeout(3500) }).catch(() => null);
      if (!r || r.status >= 500) fail('LIVE_ERROR_TRACKER_UNREACHABLE', 'ERROR_TRACKER_DSN', 'ERROR_TRACKER_DSN kokenine erisilemedi.');
    }
    if (hbRaw) {
      const r = await fetchFn(hbRaw, { method: 'GET', signal: AbortSignal.timeout(3500) }).catch(() => null);
      if (!r || r.status >= 500) fail('LIVE_HEARTBEAT_UNREACHABLE', 'CRON_HEARTBEAT_URL', 'CRON_HEARTBEAT_URL ucuna erisilemedi.');
    }
    const domain = extractSenderDomain(env);
    if (!domain) fail('LIVE_EMAIL_DNS_INVALID', 'DKIM_DOMAIN', 'DNS kontrolu icin DKIM_DOMAIN veya EMAIL_FROM gerekli.');
    else {
      const dnsRes = await verifyLiveEmailDns({ domain, selector: env.DKIM_KEY_SELECTOR || 'truss2026', resolver: options.dnsResolver });
      if (!dnsRes.ok) fail('LIVE_EMAIL_DNS_INVALID', 'DKIM_DOMAIN', `E-posta DNS dogrulamasi basarisiz: ${dnsRes.errors.join(', ')}`);
    }
  }

  return { ok: errors.length === 0, residencyMode, codes: [...new Set(errors.map((e) => e.code))], errors, warnings };
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const opts = { envFile: null, checkDb: false, checkLiveEndpoints: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--check-db') opts.checkDb = true;
    else if (a === '--check-live-endpoints') opts.checkLiveEndpoints = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--env-file') opts.envFile = argv[++i] || '';
    else if (a.startsWith('--env-file=')) opts.envFile = a.slice('--env-file='.length);
    else throw new Error(`Gecersiz bayrak: ${a}`);
  }
  return opts;
}

async function runCli() {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const env = opts.envFile ? { ...process.env, ...loadEnvFile(opts.envFile) } : process.env;
    const report = await verifyGoLiveReadiness(env, { checkDb: opts.checkDb, checkLiveEndpoints: opts.checkLiveEndpoints });
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`=== TRUSS GO-LIVE & KVKK (${report.residencyMode}) VERIFIER ===`);
      for (const w of report.warnings) console.warn(`  [WARN] ${w.code} (${w.key}): ${w.message}`);
      for (const e of report.errors) console.error(`  [FAIL] ${e.code} (${e.key}): ${e.message}`);
      console.log(`RESULT: ${report.ok ? 'PASS' : 'FAIL'} (${report.errors.length} errors, ${report.warnings.length} warnings)`);
    }
    process.exitCode = report.ok ? 0 : 1;
  } catch (err) {
    console.error(`GOLIVE VERIFIER ERROR: ${err.message}`);
    process.exitCode = 2;
  }
}

if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) runCli();
