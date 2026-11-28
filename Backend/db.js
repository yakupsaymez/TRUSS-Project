const path = require('path');
const pg = require('pg');
const { Pool } = pg;
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

// DATE (OID 1082) kolonlarını UTC Date yerine saf 'YYYY-MM-DD' string olarak döndür (UTC-1 gün kaymasını önler)
pg.types.setTypeParser(1082, (val) => val);

// NUMERIC (OID 1700) kolonlarını JavaScript number olarak döndür (finansal aritmetik SQL içinde yapılır)
pg.types.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));

// BIGINT / INT8 (OID 20) kolonlarını güvenli tam sayı sınırındaysa number olarak döndür
pg.types.setTypeParser(20, (val) => {
  if (val === null) return null;
  const num = Number(val);
  return Number.isSafeInteger(num) ? num : val;
});

const databaseUrl = (process.env.DATABASE_URL || '').trim();
const basePoolOptions = {
  max: parseInt(process.env.DB_POOL_MAX, 10) || 20,
  connectionTimeoutMillis: parseInt(process.env.DB_CONNECT_TIMEOUT_MS, 10) || 5000,
  idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT_MS, 10) || 30000,
  query_timeout: parseInt(process.env.DB_QUERY_TIMEOUT_MS, 10) || 15000,
  statement_timeout: parseInt(process.env.DB_STATEMENT_TIMEOUT_MS, 10) || 15000,
};

const poolConfig = databaseUrl
  ? { connectionString: databaseUrl, ...basePoolOptions }
  : {
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      host: process.env.DB_HOST,
      port: parseInt(process.env.DB_PORT, 10) || 5432,
      database: process.env.DB_NAME,
      ...basePoolOptions,
    };

const pool = new Pool(poolConfig);

module.exports = pool;
