import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const DEFAULT_BACKEND_ENV = path.join(ROOT_DIR, 'Backend', '.env');

const require = createRequire(import.meta.url);
const { Pool } = require('../Backend/node_modules/pg');
const bcrypt = require('../Backend/node_modules/bcrypt');

export const BOOTSTRAP_ADMIN_LOCK_KEY = [1414681939, 2];
const SCHEMA_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PLACEHOLDER_EMAIL_RE = /(^replace_|@example\.com$|\.example\.com$)/i;
const WEAK_PASSWORD_RE = /(password|changeme|replace_with|placeholder|qwerty|12345678|admin123)/i;

function loadEnvFile(filePath) {
  const abs = path.resolve(process.cwd(), filePath);
  if (!fs.existsSync(abs)) throw new Error(`Env dosyasi bulunamadi: ${filePath}`);
  const parsed = {};
  for (const rawLine of fs.readFileSync(abs, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

export function parseBootstrapCliArgs(argv = process.argv.slice(2)) {
  const opts = { json: false, envFile: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--env-file') {
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith('--')) {
        throw new Error('--env-file icin dosya yolu zorunludur.');
      }
      opts.envFile = argv[++i];
    } else if (arg.startsWith('--env-file=')) {
      const val = arg.slice('--env-file='.length);
      if (!val) throw new Error('--env-file icin dosya yolu zorunludur.');
      opts.envFile = val;
    } else {
      throw new Error(`Gecersiz bayrak: ${arg}`);
    }
  }
  return opts;
}

export function validateBootstrapEnv(env = {}) {
  const rawEmail = typeof env.BOOTSTRAP_ADMIN_EMAIL === 'string' ? env.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase() : '';
  if (!rawEmail || rawEmail.length > 254 || !EMAIL_RE.test(rawEmail) || PLACEHOLDER_EMAIL_RE.test(rawEmail)) {
    throw Object.assign(
      new Error('BOOTSTRAP_ADMIN_EMAIL zorunludur ve gecerli/gercek bir e-posta olmalidir.'),
      { code: 'INVALID_BOOTSTRAP_EMAIL' }
    );
  }

  const rawPass = typeof env.BOOTSTRAP_ADMIN_PASSWORD === 'string' ? env.BOOTSTRAP_ADMIN_PASSWORD : '';
  if (rawPass.length < 12 || rawPass.length > 128 || WEAK_PASSWORD_RE.test(rawPass) || new Set(rawPass).size < 6) {
    throw Object.assign(
      new Error('BOOTSTRAP_ADMIN_PASSWORD zorunludur (>= 12 karakter, yuksek entropili ve yer tutucusuz olmalidir).'),
      { code: 'WEAK_BOOTSTRAP_PASSWORD' }
    );
  }

  const rawName = typeof env.BOOTSTRAP_ADMIN_NAME === 'string' && env.BOOTSTRAP_ADMIN_NAME.trim()
    ? env.BOOTSTRAP_ADMIN_NAME.trim()
    : 'TRUSS Sistem Yöneticisi';
  if (rawName.length < 3 || rawName.length > 150) {
    throw Object.assign(
      new Error('BOOTSTRAP_ADMIN_NAME 3..150 karakter araliginda olmalidir.'),
      { code: 'INVALID_BOOTSTRAP_NAME' }
    );
  }

  return { email: rawEmail, password: rawPass, adSoyad: rawName };
}

function createPoolFromEnv(env) {
  const dbUrl = typeof env.DATABASE_URL === 'string' ? env.DATABASE_URL.trim() : '';
  if (dbUrl) return new Pool({ connectionString: dbUrl });
  if (!env.DB_HOST) {
    throw Object.assign(
      new Error('DATABASE_URL veya DB_HOST tanimli degil.'),
      { code: 'MISSING_DB_CONFIG' }
    );
  }
  return new Pool({
    host: env.DB_HOST,
    port: Number(env.DB_PORT || 5432),
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
  });
}

export async function bootstrapSystemAdmin(options = {}) {
  const env = options.env || process.env;
  const { email, password, adSoyad } = validateBootstrapEnv(env);
  const bcryptRounds = Number.isInteger(options.bcryptRounds) ? options.bcryptRounds : 12;

  let schemaIdent = null;
  if (options.schema !== undefined && options.schema !== null && options.schema !== '') {
    if (typeof options.schema !== 'string' || !SCHEMA_NAME_RE.test(options.schema)) {
      throw Object.assign(new Error(`Gecersiz sema adi: ${options.schema}`), { code: 'INVALID_SCHEMA_NAME' });
    }
    schemaIdent = `"${options.schema}"`;
  }

  const pool = options.pool || createPoolFromEnv(env);
  const ownsPool = !options.pool;
  let client = null;
  let settled = false;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    if (schemaIdent) {
      await client.query(`SET LOCAL search_path TO ${schemaIdent}`);
    }

    await client.query('SELECT pg_advisory_xact_lock($1, $2)', BOOTSTRAP_ADMIN_LOCK_KEY);

    const activeRes = await client.query(
      `SELECT user_id, ad_soyad, email, org_id, role, aktif_mi
       FROM users
       WHERE role = 'SYSTEM_ADMIN' AND aktif_mi = TRUE
       ORDER BY user_id ASC
       LIMIT 1`
    );

    if (activeRes.rowCount > 0) {
      await client.query('COMMIT');
      settled = true;
      return {
        ok: true,
        created: false,
        status: 'NOOP',
        message: 'Aktif SYSTEM_ADMIN zaten mevcut; hicbir veri degistirilmedi (NO-OP).',
        user: activeRes.rows[0],
      };
    }

    const emailConflict = await client.query(
      'SELECT user_id, role, aktif_mi FROM users WHERE email = $1 LIMIT 1',
      [email]
    );
    if (emailConflict.rowCount > 0) {
      await client.query('ROLLBACK');
      settled = true;
      throw Object.assign(
        new Error('BOOTSTRAP_EMAIL_CONFLICT: Belirtilen e-posta mevcut bir kullaniciya ait; hicbir veri ezilmedi.'),
        { code: 'BOOTSTRAP_EMAIL_CONFLICT' }
      );
    }

    let orgId = (await client.query('SELECT org_id FROM organizations ORDER BY org_id ASC LIMIT 1')).rows[0]?.org_id || null;
    if (!orgId) {
      orgId = (
        await client.query(
          `INSERT INTO organizations (unvan, plan_tipi, aktif)
           VALUES ('TRUSS Merkez Kurumu', 'ENTERPRISE', TRUE)
           RETURNING org_id`
        )
      ).rows[0].org_id;
    }

    const hashedPassword = await bcrypt.hash(password, bcryptRounds);
    const insRes = await client.query(
      `INSERT INTO users (ad_soyad, email, sifre, org_id, role, yetkiler, aktif_mi)
       VALUES ($1, $2, $3, $4, 'SYSTEM_ADMIN'::user_role_type, '{"yakit":true,"bakim":true,"finans":true,"zimmet":true,"envanter":true,"ekip":true}'::jsonb, TRUE)
       RETURNING user_id, ad_soyad, email, org_id, role, aktif_mi`,
      [adSoyad, email, hashedPassword, orgId]
    );

    await client.query('COMMIT');
    settled = true;
    return {
      ok: true,
      created: true,
      status: 'CREATED',
      message: 'Ilk aktif SYSTEM_ADMIN olusturuldu.',
      user: insRes.rows[0],
    };
  } catch (err) {
    if (client && !settled) {
      await client.query('ROLLBACK').catch(() => null);
      settled = true;
    }
    throw err;
  } finally {
    if (client) client.release();
    if (ownsPool) await pool.end().catch(() => null);
  }
}

async function runCli() {
  try {
    const opts = parseBootstrapCliArgs(process.argv.slice(2));
    const fallbackEnv = !opts.envFile && fs.existsSync(DEFAULT_BACKEND_ENV) ? loadEnvFile(DEFAULT_BACKEND_ENV) : {};
    const explicitEnv = opts.envFile ? loadEnvFile(opts.envFile) : {};
    const mergedEnv = { ...fallbackEnv, ...process.env, ...explicitEnv };

    const result = await bootstrapSystemAdmin({ env: mergedEnv });
    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`[bootstrap-admin] ${result.status} | user_id=${result.user.user_id} | email=${result.user.email} | ${result.message}`);
    }
    process.exitCode = 0;
  } catch (err) {
    console.error(`BOOTSTRAP ADMIN ERROR [${err.code || 'ERROR'}]: ${err.message}`);
    process.exitCode = 1;
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;
if (isMain) runCli();
