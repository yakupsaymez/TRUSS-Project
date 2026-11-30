import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const require = createRequire(import.meta.url);
process.env.DOTENV_CONFIG_QUIET = 'true';

const USAGE_TEXT = `TRUSS Atomic Tenant Lifecycle CLI (MODEL 3 — DIS-KALKAN-6)
Usage:
  npm run ops:tenant -- --help
  npm run ops:tenant -- create --org-name "<Unvan>" --slug "<slug>" --admin-name "<Ad Soyad>" --admin-email "<eposta>" [--admin-password "<sifre>" | --generate-password] [--billing-email "<eposta>"] [--budget "<tutar>"] [--tax-no "<vkn>"] [--address "<adres>"] [--dry-run]
  npm run ops:tenant -- suspend --org-id <id> --reason "<neden>"
  npm run ops:tenant -- resume --org-id <id> --reason "<neden>"
  npm run ops:tenant -- status --org-id <id>
`;

const VALUE_FLAGS = new Map([
  ['--org-name', 'orgName'], ['--slug', 'slug'], ['--tax-no', 'vergiNo'], ['--vergi-no', 'vergiNo'],
  ['--admin-name', 'adminName'], ['--admin-email', 'adminEmail'], ['--admin-password', 'adminPassword'],
  ['--billing-email', 'billingEmail'], ['--address', 'adres'], ['--adres', 'adres'], ['--budget', 'budget'],
  ['--org-id', 'orgId'], ['--reason', 'reason'], ['--actor', 'actorLabel'],
]);

export function parseTenantCliArgs(argv = process.argv.slice(2)) {
  if (!Array.isArray(argv) || argv.length === 0) return { help: true, command: null };
  const opts = { help: false, command: null, dryRun: false, generatePassword: false, json: true };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] ?? '').trim();
    if (!arg) continue;
    if (arg === '--help' || arg === '-h' || arg === 'help') { opts.help = true; continue; }
    if (!arg.startsWith('-') && !opts.command) {
      if (!['create', 'suspend', 'resume', 'status'].includes(arg)) {
        throw Object.assign(new Error(`Gecersiz alt komut: ${arg}`), { code: 'INVALID_COMMAND' });
      }
      opts.command = arg;
      continue;
    }
    if (arg === '--dry-run') { opts.dryRun = true; continue; }
    if (arg === '--generate-password') { opts.generatePassword = true; continue; }
    if (arg === '--json') { opts.json = true; continue; }

    const eqIdx = arg.indexOf('=');
    const flagName = eqIdx > 0 ? arg.slice(0, eqIdx) : arg;
    const targetProp = VALUE_FLAGS.get(flagName);
    if (!targetProp) throw Object.assign(new Error(`Gecersiz bayrak: ${arg}`), { code: 'INVALID_FLAG' });
    const val = eqIdx > 0 ? arg.slice(eqIdx + 1) : argv[++i];
    if (val === undefined || String(val).startsWith('--')) {
      throw Object.assign(new Error(`${flagName} icin deger zorunludur.`), { code: 'MISSING_FLAG_VALUE' });
    }
    opts[targetProp] = String(val);
  }
  if (!opts.command) opts.help = true;
  return opts;
}

export async function runTenantLifecycleCommand(opts, runtime = {}) {
  const AppError = require('../Backend/utils/AppError.js');
  const svc = require('../Backend/services/tenantProvisioningService.js');
  const dbPool = runtime.pool || require('../Backend/db.js');
  const ownsPool = !runtime.pool;
  const env = runtime.env || process.env;

  try {
    if (opts.command === 'create') {
      if (!opts.slug) throw new AppError(422, 'INVALID_TENANT_SLUG', '--slug parametresi zorunludur.');
      if (opts.dryRun) {
        const parsed = svc.validateTenantProvisionInput(opts);
        const client = await dbPool.connect();
        try {
          await client.query('BEGIN');
          await svc.assertNoTenantOrAdminConflict(client, parsed);
          await client.query('ROLLBACK');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => null);
          throw err;
        } finally {
          client.release();
        }
        return {
          ok: true, command: 'create', dryRun: true, rolledBack: true,
          plan: {
            orgName: parsed.orgName, slug: parsed.slug, vergiNo: parsed.vergiNo, planTipi: parsed.planTipi,
            faturaEposta: parsed.faturaEposta, adres: parsed.adres, aylikYakitButcesi: parsed.aylikYakitButcesi,
            aylikBakimButcesi: parsed.aylikBakimButcesi, adminName: parsed.adminName, adminEmail: parsed.adminEmail,
            passwordMode: parsed.generatedPassword ? 'generated' : 'provided',
          },
        };
      }
      const created = await svc.createTenantWithAdmin(opts, dbPool);
      return {
        ok: true, command: 'create', dryRun: false, organization: created.organization, adminUser: created.adminUser,
        ...(created.generatedPassword ? { generatedPassword: created.generatedPassword } : {}),
      };
    }

    if (opts.command === 'suspend' || opts.command === 'resume') {
      if (!opts.reason || !String(opts.reason).trim()) {
        throw new AppError(422, 'REASON_REQUIRED', `${opts.command} islemi icin --reason zorunludur.`);
      }
      const out = await svc.setTenantReadOnlyState(
        { orgId: opts.orgId, suspended: opts.command === 'suspend', reason: opts.reason, actorLabel: opts.actorLabel || 'ops-cli' },
        dbPool
      );
      return { ok: true, command: opts.command, ...out };
    }

    if (opts.command === 'status') {
      const parsedOrgId = Number(opts.orgId);
      if (!Number.isInteger(parsedOrgId) || parsedOrgId <= 0) throw new AppError(422, 'INVALID_ORG_ID', 'Gecerli pozitif --org-id zorunludur.');
      const orgOut = await dbPool.query('SELECT org_id, unvan, vergi_no, plan_tipi, aktif, olusturulma_tarihi FROM organizations WHERE org_id = $1', [parsedOrgId]);
      if (orgOut.rowCount === 0) throw new AppError(404, 'ORGANIZATION_NOT_FOUND', 'Kurum bulunamadi.');
      const [state, usrOut, vehOut] = await Promise.all([
        svc.getTenantReadOnlyState(dbPool, parsedOrgId, env),
        dbPool.query('SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE aktif_mi = TRUE)::int AS active FROM users WHERE org_id = $1', [parsedOrgId]),
        dbPool.query('SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE arsivlendi_mi = FALSE)::int AS active FROM araclar WHERE org_id = $1', [parsedOrgId]),
      ]);
      const org = orgOut.rows[0];
      return {
        ok: true, command: 'status', orgId: org.org_id, orgName: org.unvan, planTipi: org.plan_tipi,
        accessMode: state.accessMode, suspended: state.suspended, envSuspended: state.envSuspended,
        reason: state.reason, updatedAt: state.updatedAt,
        counts: { users: usrOut.rows[0].total, activeUsers: usrOut.rows[0].active, vehicles: vehOut.rows[0].total, activeVehicles: vehOut.rows[0].active },
      };
    }

    throw new AppError(400, 'INVALID_COMMAND', 'Desteklenmeyen komut.');
  } finally {
    if (ownsPool) await dbPool.end().catch(() => null);
  }
}

async function main() {
  try {
    const opts = parseTenantCliArgs(process.argv.slice(2));
    if (opts.help) { process.stdout.write(USAGE_TEXT); process.exitCode = 0; return; }
    console.log(JSON.stringify(await runTenantLifecycleCommand(opts), null, 2));
    process.exitCode = 0;
  } catch (err) {
    console.error(JSON.stringify({ ok: false, code: err.code || 'CLI_ERROR', error: err.message }));
    process.exitCode = 1;
  }
}

if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) main();
