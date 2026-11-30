import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const require = createRequire(import.meta.url);
process.env.DOTENV_CONFIG_QUIET = 'true';
const pool = require('../Backend/db.js');
const { scrubPiiText } = require('../Backend/services/opsTelemetryService.js');

function quoteIdent(ident) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(ident || ''))) {
    throw new Error(`Invalid SQL identifier: ${ident}`);
  }
  return `"${ident}"`;
}

export async function runPgDiagnostics(options = {}) {
  const dbPool = options.pool || pool;
  const ownsPool = !options.pool;
  const enableExtension = Boolean(options.enableExtension);
  const allowProdCreate = String(options.allowProdExtensionCreate ?? process.env.ALLOW_PROD_EXTENSION_CREATE ?? '') === '1';

  if (enableExtension && !allowProdCreate) {
    const err = new Error('Refusing CREATE EXTENSION without ALLOW_PROD_EXTENSION_CREATE=1 (protects seal:schema).');
    err.code = 'EXTENSION_CREATE_GUARDED';
    throw err;
  }

  const client = await dbPool.connect();
  try {
    if (enableExtension && allowProdCreate) {
      await client.query('CREATE EXTENSION IF NOT EXISTS pg_stat_statements');
    }

    await client.query('BEGIN TRANSACTION READ ONLY');
    try {
      const preloadRes = await client.query('SHOW shared_preload_libraries');
      const sharedPreloadLibraries = String(preloadRes.rows[0]?.shared_preload_libraries || '');
      const preloaded = sharedPreloadLibraries
        .split(',')
        .map((s) => s.trim())
        .includes('pg_stat_statements');

      const extRes = await client.query(
        `SELECT e.extversion, n.nspname AS schema_name
         FROM pg_extension e
         JOIN pg_namespace n ON n.oid = e.extnamespace
         WHERE e.extname = 'pg_stat_statements'`
      );

      const extRow = extRes.rows[0] || null;
      if (!extRow || !preloaded) {
        await client.query('COMMIT');
        return {
          ok: true,
          readOnly: !(enableExtension && allowProdCreate),
          sharedPreloadLibraries,
          preloaded,
          extensionInstalled: Boolean(extRow),
          extensionSchema: extRow?.schema_name || null,
          extensionVersion: extRow?.extversion || null,
          topStatements: [],
          note: !preloaded
            ? 'pg_stat_statements is not in shared_preload_libraries; skipping query stats.'
            : 'pg_stat_statements extension is not installed; skipping query stats (seal:schema safe).',
        };
      }

      const extSchema = quoteIdent(extRow.schema_name);
      const topRes = await client.query(
        `SELECT queryid::text AS query_id,
                calls::bigint AS calls,
                ROUND(total_exec_time::numeric, 2) AS total_ms,
                ROUND(mean_exec_time::numeric, 2) AS mean_ms,
                rows::bigint AS total_rows,
                query
         FROM ${extSchema}.pg_stat_statements
         ORDER BY total_exec_time DESC, mean_exec_time DESC
         LIMIT 15`
      );
      await client.query('COMMIT');

      const topStatements = topRes.rows.map((r, idx) => ({
        rank: idx + 1,
        queryId: r.query_id,
        calls: Number(r.calls || 0),
        totalMs: Number(r.total_ms || 0),
        meanMs: Number(r.mean_ms || 0),
        rows: Number(r.total_rows || 0),
        query: scrubPiiText(String(r.query || '').replace(/\s+/g, ' ').trim()).slice(0, 240),
      }));

      return {
        ok: true,
        readOnly: !(enableExtension && allowProdCreate),
        sharedPreloadLibraries,
        preloaded,
        extensionInstalled: true,
        extensionSchema: extRow.schema_name,
        extensionVersion: extRow.extversion,
        topStatements,
      };
    } catch (innerErr) {
      await client.query('ROLLBACK').catch(() => null);
      throw innerErr;
    }
  } finally {
    client.release();
    if (ownsPool) await dbPool.end().catch(() => null);
  }
}

async function runCli() {
  const args = new Set(process.argv.slice(2));
  const report = await runPgDiagnostics({ enableExtension: args.has('--enable-extension') });
  if (args.has('--json')) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log('\n=== TRUSS PG16 QUERY DIAGNOSTICS (OPS-P3) ===');
  console.log(`Mode                     : ${report.readOnly ? 'READ-ONLY (seal:schema safe)' : 'EXTENSION-ENABLE'}`);
  console.log(`shared_preload_libraries : ${report.sharedPreloadLibraries || '(empty)'}`);
  console.log(`pg_stat_statements       : ${report.extensionInstalled ? `INSTALLED (${report.extensionSchema} v${report.extensionVersion})` : 'NOT INSTALLED'}`);
  if (report.note) console.log(`Info                     : ${report.note}`);
  if (report.topStatements.length > 0) console.table(report.topStatements);
}

if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) {
  runCli().catch((err) => {
    console.error(`[ops-pg-diagnostics] FAIL: ${err.message}`);
    process.exit(1);
  });
}
