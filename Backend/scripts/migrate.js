const crypto = require('crypto');
const defaultPool = require('../db');
const { MIGRATIONS } = require('./migrations');

const MIGRATE_LOCK_KEY = [1414681939, 1];

const SCHEMA_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const LEGACY_PG_BUG01_CHECKSUMS = Object.freeze({
  '001_v21_mp1r_contract': 'ec3b39f78eda15fafcaa755a0667bafb91ef4510393776e0e254b0168db30626',
  '005_v22_anomaly_table': 'bc20df40b55177292b48aabb679aaddefac8a991a9ea4193761f8ac4e11a3874',
  '007_forge_m1_integrity': '45127d21356c04109a0b71e3ea52a7b35ebbd3472ad3339baf666bb84ad3159b',
  '010_v23_handover_inspection': 'd7a4ad4d22215f81ab311a83d7a1d1536890825be27bd58f79b36eb09648c2ea',
  '012_v251_support_chat_and_leads': 'aa3d64f1a3c1b996a91ad20dd4d6b3c858c644ae7cd242aa49f80ed0f413d3c0',
});

const computeChecksum = (sql) =>
  crypto
    .createHash('sha256')
    .update(String(sql).trim().replace(/\r\n/g, '\n'))
    .digest('hex');

async function runMigrations(targetPool = defaultPool, options = {}) {
  const schemaRaw = options?.schema;
  let schemaIdent = null;
  if (schemaRaw !== undefined && schemaRaw !== null && schemaRaw !== '') {
    if (typeof schemaRaw !== 'string' || !SCHEMA_NAME_RE.test(schemaRaw)) {
      throw Object.assign(
        new Error(`Geçersiz şema adı: ${schemaRaw}`),
        { code: 'INVALID_SCHEMA_NAME', schema: schemaRaw }
      );
    }
    schemaIdent = `"${schemaRaw}"`;
  }
  const migrationsTable = schemaIdent ? `${schemaIdent}.schema_migrations` : 'schema_migrations';

  let lockClient = null;
  let lockAcquired = false;
  let hadError = false;
  const applied = [];
  const skipped = [];

  try {
    lockClient = await targetPool.connect();
    await lockClient.query('SELECT pg_advisory_lock($1, $2)', MIGRATE_LOCK_KEY);
    lockAcquired = true;

    await lockClient.query(`
      CREATE TABLE IF NOT EXISTS ${migrationsTable} (
        version VARCHAR(80) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        checksum VARCHAR(64) NOT NULL
      )
    `);

    const existingRes = await lockClient.query(`SELECT version, checksum FROM ${migrationsTable}`);
    const existingMap = new Map(existingRes.rows.map((r) => [r.version, r.checksum]));

    for (const migration of MIGRATIONS) {
      const checksum = computeChecksum(migration.sql);
      if (existingMap.has(migration.version)) {
        const prevChecksum = existingMap.get(migration.version);
        if (prevChecksum !== checksum) {
          if (LEGACY_PG_BUG01_CHECKSUMS[migration.version] === prevChecksum) {
            await lockClient.query(
              `UPDATE ${migrationsTable} SET checksum = $2 WHERE version = $1`,
              [migration.version, checksum]
            );
          } else {
            throw Object.assign(
              new Error(`Migrasyon checksum uyuşmazlığı: ${migration.version}`),
              { code: 'MIGRATION_CHECKSUM_MISMATCH', version: migration.version }
            );
          }
        }
        skipped.push(migration.version);
        continue;
      }

      await lockClient.query('BEGIN');
      try {
        if (schemaIdent) {
          await lockClient.query(`SET LOCAL search_path TO ${schemaIdent}`);
        }
        await lockClient.query(migration.sql);
        await lockClient.query(
          `INSERT INTO ${migrationsTable} (version, checksum) VALUES ($1, $2)`,
          [migration.version, checksum]
        );
        await lockClient.query('COMMIT');
        applied.push(migration.version);
      } catch (txErr) {
        await lockClient.query('ROLLBACK').catch(() => null);
        throw txErr;
      }
    }

    return { ok: true, total: MIGRATIONS.length, applied, skipped };
  } catch (err) {
    hadError = true;
    throw err;
  } finally {
    if (lockClient) {
      if (lockAcquired) {
        await lockClient
          .query('SELECT pg_advisory_unlock($1, $2)', MIGRATE_LOCK_KEY)
          .catch(() => {
            hadError = true;
          });
      }
      lockClient.release(hadError);
    }
  }
}

if (require.main === module) {
  (async () => {
    try {
      const result = await runMigrations(defaultPool);
      console.log(JSON.stringify(result));
    } catch (err) {
      console.error('Migrasyon hatasi:', err);
      process.exitCode = 1;
    } finally {
      await defaultPool.end();
    }
  })();
}

module.exports = { runMigrations, computeChecksum, MIGRATE_LOCK_KEY };
