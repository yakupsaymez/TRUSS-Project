import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const require = createRequire(import.meta.url);

export const CANONICAL_TABLE_CEILING = 21;
export const CANONICAL_COLUMN_COUNT = 241;
export const CANONICAL_CONSTRAINT_COUNT = 309;
export const CANONICAL_INDEX_COUNT = 75;
export const PRUNED_KARAR4_COLUMNS = [
  ['araclar', 'kullanici_id'],
  ['araclar', 'triger_degisim_km'],
  ['ref_markalar', 'kategori_id'],
  ['ref_markalar', 'logo_url'],
  ['ref_arac_varyantlari', 'uretim_yili_baslangic'],
  ['ref_arac_varyantlari', 'uretim_yili_bitis'],
  ['bakimlar', 'belge_url'],
  ['yakitlar', 'belge_url'],
];

const STRICT_ORG_NOT_NULL_TABLES = [
  'users', 'araclar', 'yakit_anomalileri', 'is_emirleri',
  'sayac_okumalari', 'belge_kasasi', 'zimmet_muayeneleri',
];

const FINANCIAL_LEGAL_TABLES = [
  'users', 'araclar', 'parca_takip', 'bakimlar', 'yakitlar',
  'arac_sofor_atamalari', 'zimmet_muayeneleri', 'is_emirleri',
  'belge_kasasi', 'sayac_okumalari', 'denetim_kayitlari', 'geri_bildirimler',
];

function stripSchemaPrefix(text, schemaName) {
  if (!text) return '';
  const esc = schemaName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(text).replace(new RegExp(`"?${esc}"?\\.`, 'g'), '').replace(/\bpublic\./g, '').replace(/\s+/g, ' ').trim();
}

async function snapshotSchemaCatalog(client, schemaName) {
  const tblRes = await client.query(
    `SELECT c.relname AS table_name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relkind = 'r' ORDER BY c.relname`,
    [schemaName]
  );
  const colRes = await client.query(
    `SELECT c.relname AS table_name, a.attname AS column_name, format_type(a.atttypid, a.atttypmod) AS data_type,
            a.attnotnull AS not_null, a.attidentity::text AS identity_mode, pg_get_expr(ad.adbin, ad.adrelid) AS col_default
     FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
     WHERE n.nspname = $1 AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY c.relname, a.attname`,
    [schemaName]
  );
  const conRes = await client.query(
    `SELECT rel.relname AS table_name, con.conname, con.contype::text AS contype, con.confdeltype::text AS confdeltype,
            frel.relname AS foreign_table, pg_get_constraintdef(con.oid, true) AS condef
     FROM pg_constraint con JOIN pg_class rel ON rel.oid = con.conrelid JOIN pg_namespace n ON n.oid = con.connamespace
     LEFT JOIN pg_class frel ON frel.oid = con.confrelid
     WHERE n.nspname = $1 AND rel.relkind = 'r' AND con.contype <> 'n' ORDER BY rel.relname, con.conname`,
    [schemaName]
  );
  const idxRes = await client.query(
    `SELECT tbl.relname AS table_name, idx.relname AS index_name, i.indisunique, i.indisvalid, pg_get_indexdef(i.indexrelid) AS indexdef
     FROM pg_index i JOIN pg_class tbl ON tbl.oid = i.indrelid JOIN pg_class idx ON idx.oid = i.indexrelid
     JOIN pg_namespace n ON n.oid = tbl.relnamespace WHERE n.nspname = $1 AND tbl.relkind = 'r' ORDER BY tbl.relname, idx.relname`,
    [schemaName]
  );
  const explicitConstraints = Object.fromEntries(conRes.rows.map((r) => [`${r.table_name}.${r.conname}`, `${r.contype}|del=${r.confdeltype || ''}|${stripSchemaPrefix(r.condef, schemaName)}`]));
  const notNullCols = colRes.rows.filter((r) => r.not_null === true).length;
  return {
    tables: tblRes.rows.map((r) => r.table_name),
    columns: Object.fromEntries(colRes.rows.map((r) => [`${r.table_name}.${r.column_name}`, `${stripSchemaPrefix(r.data_type, schemaName)}|nn=${r.not_null}|id=${r.identity_mode || ''}|def=${stripSchemaPrefix(r.col_default, schemaName)}`])),
    constraints: explicitConstraints,
    explicitConstraintCount: Object.keys(explicitConstraints).length,
    notNullCols,
    constraintCount: Object.keys(explicitConstraints).length + notNullCols,
    indexes: Object.fromEntries(idxRes.rows.map((r) => [`${r.table_name}.${r.index_name}`, `uq=${r.indisunique}|valid=${r.indisvalid}|${stripSchemaPrefix(r.indexdef, schemaName)}`])),
    rawConstraints: conRes.rows,
    rawColumns: colRes.rows,
  };
}

function diffMaps(label, ddlSchema, migSchema, mapA, mapB) {
  const diffs = [];
  for (const k of Array.from(new Set([...Object.keys(mapA), ...Object.keys(mapB)])).sort()) {
    if (!(k in mapA)) diffs.push(`${label} missing in ${ddlSchema}: ${k}`);
    else if (!(k in mapB)) diffs.push(`${label} missing in ${migSchema}: ${k}`);
    else if (mapA[k] !== mapB[k]) diffs.push(`${label} mismatch [${k}]: ddl="${mapA[k]}" !== mig="${mapB[k]}"`);
  }
  return diffs;
}

export async function verifyPgSchemaParity(options = {}) {
  const rootDir = options.rootDir || ROOT_DIR;
  const ddlSchema = `__seal_ddl_${process.pid}`;
  const migSchema = `__seal_mig_${process.pid}`;
  const { runMigrations } = require('../Backend/scripts/migrate.js');
  const defaultPool = options.pool || require('../Backend/db.js');
  const ownsPool = !options.pool;
  const ddlSql = fs.readFileSync(path.join(rootDir, 'Backend', 'database.sql'), 'utf8');
  const violations = [];

  const client = await defaultPool.connect();
  try {
    await client.query(`DROP SCHEMA IF EXISTS "${ddlSchema}" CASCADE`);
    await client.query(`DROP SCHEMA IF EXISTS "${migSchema}" CASCADE`);
    await client.query(`CREATE SCHEMA "${ddlSchema}"`);
    await client.query(`CREATE SCHEMA "${migSchema}"`);

    await client.query('BEGIN');
    try {
      await client.query(`SET LOCAL search_path TO "${ddlSchema}"`);
      await client.query(ddlSql);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => null);
      throw err;
    }

    await runMigrations(defaultPool, { schema: migSchema });

    const ddlSnap = await snapshotSchemaCatalog(client, ddlSchema);
    const migSnap = await snapshotSchemaCatalog(client, migSchema);
    const pubSnap = await snapshotSchemaCatalog(client, 'public');

    for (const [name, snap] of [[ddlSchema, ddlSnap], [migSchema, migSnap], ['public', pubSnap]]) {
      if (snap.tables.length !== CANONICAL_TABLE_CEILING) violations.push(`table-ceiling (${name}): expected ${CANONICAL_TABLE_CEILING}, got ${snap.tables.length}`);
      if (Object.keys(snap.columns).length !== CANONICAL_COLUMN_COUNT) violations.push(`column-count (${name}): expected ${CANONICAL_COLUMN_COUNT}, got ${Object.keys(snap.columns).length}`);
      if (snap.constraintCount !== CANONICAL_CONSTRAINT_COUNT) violations.push(`constraint-count (${name}): expected ${CANONICAL_CONSTRAINT_COUNT}, got ${snap.constraintCount}`);
    }
    if (Object.keys(ddlSnap.indexes).length !== CANONICAL_INDEX_COUNT) violations.push(`index-count: expected ${CANONICAL_INDEX_COUNT}, got ${Object.keys(ddlSnap.indexes).length}`);

    if (ddlSnap.tables.join(',') !== migSnap.tables.join(',')) violations.push(`tables mismatch: ddl=[${ddlSnap.tables.join(',')}] vs mig=[${migSnap.tables.join(',')}]`);
    violations.push(...diffMaps('column', ddlSchema, migSchema, ddlSnap.columns, migSnap.columns));
    violations.push(...diffMaps('constraint', ddlSchema, migSchema, ddlSnap.constraints, migSnap.constraints));
    violations.push(...diffMaps('index', ddlSchema, migSchema, ddlSnap.indexes, migSnap.indexes));

    const droppedRes = await client.query(
      `SELECT table_schema, table_name, column_name FROM information_schema.columns
       WHERE table_schema = ANY($1::text[])
         AND (table_name, column_name) IN (
           ('araclar', 'kullanici_id'), ('araclar', 'triger_degisim_km'),
           ('ref_markalar', 'kategori_id'), ('ref_markalar', 'logo_url'),
           ('ref_arac_varyantlari', 'uretim_yili_baslangic'), ('ref_arac_varyantlari', 'uretim_yili_bitis'),
           ('bakimlar', 'belge_url'), ('yakitlar', 'belge_url')
         )`,
      [[ddlSchema, migSchema, 'public']]
    );
    for (const r of droppedRes.rows) violations.push(`pruned KARAR-4 column still exists: ${r.table_schema}.${r.table_name}.${r.column_name}`);

    for (const tbl of STRICT_ORG_NOT_NULL_TABLES) {
      const col = ddlSnap.rawColumns.find((c) => c.table_name === tbl && c.column_name === 'org_id');
      if (!col || col.not_null !== true) violations.push(`org_id NOT NULL violated on ${tbl}`);
    }
    const denetimFk = ddlSnap.rawConstraints.find((c) => c.table_name === 'denetim_kayitlari' && c.conname === 'fk_denetim_kayitlari_org');
    const nullAuditRows = (await client.query(`SELECT COUNT(*)::int AS c FROM public.denetim_kayitlari WHERE org_id IS NULL`)).rows[0]?.c || 0;
    if (!denetimFk || nullAuditRows > 0) violations.push(`denetim_kayitlari org_id integrity violated (fk=${Boolean(denetimFk)}, nullRows=${nullAuditRows})`);

    const illegalCascades = ddlSnap.rawConstraints.filter((c) => {
      if (c.contype !== 'f' || c.confdeltype !== 'c') return false;
      if (FINANCIAL_LEGAL_TABLES.includes(c.table_name)) return true;
      return c.table_name === 'yakit_anomalileri' && (c.foreign_table === 'organizations' || c.foreign_table === 'araclar');
    });
    for (const c of illegalCascades) violations.push(`forbidden ON DELETE CASCADE: ${c.table_name}.${c.conname} -> ${c.foreign_table}`);

    return {
      status: violations.length === 0 ? 'PASS' : 'FAIL',
      tables: ddlSnap.tables.length,
      columns: Object.keys(ddlSnap.columns).length,
      constraints: ddlSnap.constraintCount,
      explicitConstraints: ddlSnap.explicitConstraintCount,
      notNullCols: ddlSnap.notNullCols,
      indexes: Object.keys(ddlSnap.indexes).length,
      droppedCols: droppedRes.rowCount,
      illegalCascades: illegalCascades.length,
      violations,
    };
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${ddlSchema}" CASCADE`).catch(() => null);
    await client.query(`DROP SCHEMA IF EXISTS "${migSchema}" CASCADE`).catch(() => null);
    client.release();
    if (ownsPool) await defaultPool.end().catch(() => null);
  }
}

if (Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename) {
  verifyPgSchemaParity()
    .then((res) => {
      console.log(`[seal-pg-schema-diff] ${res.status} | tables=${res.tables}/21 | cols=${res.columns} | constraints=${res.constraints} | indexes=${res.indexes} | diffs=${res.violations.length} | droppedCols=${res.droppedCols}/8 | cascade=${res.illegalCascades}`);
      for (const v of res.violations) console.error(`  -> ${v}`);
      process.exit(res.status === 'PASS' ? 0 : 1);
    })
    .catch((err) => {
      console.error(`[seal-pg-schema-diff] ERROR: ${err.message}`);
      process.exit(1);
    });
}
