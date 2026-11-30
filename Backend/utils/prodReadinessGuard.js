const { parseTrustProxy } = require('./validateEnv');

const MIN_PROD_JWT_LENGTH = 32;
const MIN_PROD_JWT_ENTROPY_CHARS = 10;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;
const WEAK_JWT_PATTERN = /(secret|change-me|changeme|change_me|replace_with|placeholder|example|default|test|123456|password|qwerty)/i;
const PLACEHOLDER_RE = /^(?:replace_|changeme|change-me|example|placeholder)/i;

function resolveShutdownTimeoutMs(raw, fallback = DEFAULT_SHUTDOWN_TIMEOUT_MS) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(String(raw).trim());
  return Number.isInteger(n) && n >= 100 && n <= 300_000 ? n : fallback;
}

function resolveClusterTopology(env = process.env) {
  const modeRaw = typeof env.CLUSTER_MODE === 'string' ? env.CLUSTER_MODE.trim().toLowerCase() : '';
  const repRaw = env.REPLICA_COUNT === undefined || env.REPLICA_COUNT === null ? '' : String(env.REPLICA_COUNT).trim();
  const errors = [];
  if (modeRaw && modeRaw !== 'single' && modeRaw !== 'multi') {
    errors.push({ code: 'INVALID_CLUSTER_MODE', key: 'CLUSTER_MODE', message: "CLUSTER_MODE yalnız 'single' veya 'multi' olabilir." });
  }
  let replicaCount = modeRaw === 'multi' ? 2 : 1;
  if (repRaw !== '') {
    if (!/^\d+$/.test(repRaw) || Number(repRaw) < 1) errors.push({ code: 'INVALID_REPLICA_COUNT', key: 'REPLICA_COUNT', message: 'REPLICA_COUNT >= 1 tamsayı olmalıdır.' });
    else replicaCount = Number(repRaw);
  }
  const multiInstance = modeRaw === 'multi' || replicaCount > 1;
  return { clusterMode: multiInstance ? 'multi' : 'single', replicaCount, multiInstance, errors };
}

function resolveUnifiedVaultConfig(env = process.env) {
  const nodeEnv = String(env.NODE_ENV || 'development').trim() || 'development';
  const topology = resolveClusterTopology(env);
  const vRaw = typeof env.VAULT_DRIVER === 'string' ? env.VAULT_DRIVER.trim().toLowerCase() : '';
  const docRaw = typeof env.DOC_VAULT_DRIVER === 'string' ? env.DOC_VAULT_DRIVER.trim().toLowerCase() : '';
  const driverRaw = vRaw || docRaw;
  const driverKey = vRaw ? 'VAULT_DRIVER' : 'DOC_VAULT_DRIVER';
  const errors = [...topology.errors];

  if (vRaw && docRaw && vRaw !== docRaw) errors.push({ code: 'VAULT_DRIVER_CONFLICT', key: 'VAULT_DRIVER', message: 'VAULT_DRIVER ve DOC_VAULT_DRIVER çelişiyor.' });
  if (driverRaw && driverRaw !== 'local' && driverRaw !== 's3') errors.push({ code: 'INVALID_VAULT_DRIVER', key: driverKey, message: `${driverKey} yalnız 'local' veya 's3' olabilir.` });

  const s3 = {
    bucket: String(env.VAULT_S3_BUCKET || env.S3_BUCKET || '').trim(),
    endpoint: String(env.VAULT_S3_ENDPOINT || env.S3_ENDPOINT || '').trim(),
    region: String(env.VAULT_S3_REGION || env.S3_REGION || '').trim(),
    accessKeyId: String(env.VAULT_S3_ACCESS_KEY_ID || env.S3_ACCESS_KEY_ID || '').trim(),
    secretAccessKey: String(env.VAULT_S3_SECRET_ACCESS_KEY || env.S3_SECRET_ACCESS_KEY || '').trim(),
  };
  const effectiveDriver = driverRaw || (s3.bucket && s3.endpoint ? 's3' : (nodeEnv === 'production' ? 'disabled' : 'local'));

  if (topology.multiInstance && (driverRaw === 'local' || effectiveDriver === 'local' || (nodeEnv === 'production' && effectiveDriver !== 's3'))) {
    errors.push({ code: 'SHARED_VAULT_REQUIRED_FOR_MULTI_INSTANCE', key: driverKey, message: 'Çoklu kopya topolojisinde local kasa split-brain yaratır; s3 zorunludur.' });
  } else if (nodeEnv === 'production' && driverRaw === 'local') {
    errors.push({ code: 'LOCAL_VAULT_FORBIDDEN_IN_PRODUCTION', key: driverKey, message: "Production ortamında 'local' belge kasası sürücüsü yasaktır." });
  }

  if (driverRaw === 's3' || (nodeEnv === 'production' && effectiveDriver === 's3')) {
    for (const [k, val] of [['VAULT_S3_BUCKET', s3.bucket], ['VAULT_S3_REGION', s3.region], ['VAULT_S3_ENDPOINT', s3.endpoint], ['VAULT_S3_ACCESS_KEY_ID', s3.accessKeyId], ['VAULT_S3_SECRET_ACCESS_KEY', s3.secretAccessKey]]) {
      if (!val || PLACEHOLDER_RE.test(val)) errors.push({ code: 'VAULT_S3_CONFIG_INCOMPLETE', key: k, message: `${k} geçerli değerle tanımlanmalıdır.` });
    }
    if (s3.endpoint) {
      let urlOk = false;
      try { const u = new URL(s3.endpoint); urlOk = (u.protocol === 'https:' || u.protocol === 'http:') && Boolean(u.hostname) && !/replace_/i.test(u.hostname); } catch { urlOk = false; }
      if (!urlOk) errors.push({ code: 'VAULT_S3_CONFIG_INCOMPLETE', key: 'VAULT_S3_ENDPOINT', message: 'S3 uç noktası geçerli bir URL olmalıdır.' });
    }
  }
  return { driver: errors.length === 0 ? effectiveDriver : driverRaw || 'invalid', s3, topology, errors };
}

function validateProdJwtSecret(rawSecret, { nodeEnv = 'production' } = {}) {
  const secret = typeof rawSecret === 'string' ? rawSecret.trim() : '';
  if (!secret) return { ok: false, code: 'JWT_SECRET_MISSING', message: 'JWT_SECRET zorunludur.' };
  if (nodeEnv !== 'production') return { ok: true, uniqueChars: new Set(secret).size };
  if (secret.length < MIN_PROD_JWT_LENGTH) return { ok: false, code: 'JWT_SECRET_TOO_SHORT', message: `JWT_SECRET en az ${MIN_PROD_JWT_LENGTH} karakter olmalıdır.` };
  const uniqueChars = new Set(secret).size;
  if (uniqueChars < MIN_PROD_JWT_ENTROPY_CHARS || WEAK_JWT_PATTERN.test(secret)) {
    return { ok: false, code: 'JWT_SECRET_LOW_ENTROPY', message: `JWT_SECRET >= ${MIN_PROD_JWT_ENTROPY_CHARS} benzersiz karakter içermeli ve yer tutucusuz olmalıdır.` };
  }
  return { ok: true, uniqueChars };
}

function validateProdCorsOrigins(rawCors, { nodeEnv = 'production', requireHttps = false } = {}) {
  const raw = typeof rawCors === 'string' ? rawCors.trim() : '';
  const origins = raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (nodeEnv !== 'production') return { ok: true, origins };
  if (origins.length === 0) return { ok: false, code: 'CORS_ORIGIN_EMPTY', origins: [], message: 'Production ortamında CORS_ORIGIN boş olamaz.' };
  for (const origin of origins) {
    if (origin === '*') return { ok: false, code: 'CORS_WILDCARD_FORBIDDEN', origins, message: 'Production ortamında CORS_ORIGIN=* yasaktır.' };
    try {
      const u = new URL(origin), host = u.hostname.toLowerCase();
      const protoOk = requireHttps ? u.protocol === 'https:' : (u.protocol === 'https:' || u.protocol === 'http:');
      const hostOk = !requireHttps || (host !== 'localhost' && host !== '127.0.0.1' && host !== '::1');
      if (!protoOk || !hostOk) return { ok: false, code: 'CORS_ORIGIN_INSECURE', origins, message: `Geçersiz/güvensiz CORS_ORIGIN: ${origin}` };
    } catch { return { ok: false, code: 'CORS_ORIGIN_INVALID', origins, message: `Geçersiz CORS_ORIGIN URL: ${origin}` }; }
  }
  return { ok: true, origins };
}

function normalizeServerTrustProxy(raw, { nodeEnv = 'development', onWarn = null } = {}) {
  const s = raw === undefined || raw === null ? '' : String(raw).trim().toLowerCase();
  if (nodeEnv === 'production' && s === 'true') {
    const warning = "[Security] Production ortamında kör TRUST_PROXY='true' güvenli 1-hop proxy değerine normalize edildi.";
    onWarn?.(warning);
    return { ok: true, value: 1, normalized: true, warning };
  }
  return { ...parseTrustProxy(raw, { nodeEnv }), normalized: false, warning: null };
}

function evaluateProdReadiness(env = process.env, { requireHttpsCors = false, requireProdVault = false } = {}) {
  const nodeEnv = String(env.NODE_ENV || 'development').trim() || 'development';
  const errors = [];
  const jwt = validateProdJwtSecret(env.JWT_SECRET, { nodeEnv });
  if (!jwt.ok) errors.push({ code: jwt.code, key: 'JWT_SECRET', message: jwt.message });
  const cors = validateProdCorsOrigins(env.CORS_ORIGIN, { nodeEnv, requireHttps: requireHttpsCors });
  if (!cors.ok) errors.push({ code: cors.code, key: 'CORS_ORIGIN', message: cors.message });
  const trust = parseTrustProxy(env.TRUST_PROXY, { nodeEnv });
  if (!trust.ok) errors.push({ code: 'INVALID_TRUST_PROXY', key: 'TRUST_PROXY', message: trust.reason });
  const vault = resolveUnifiedVaultConfig(env);
  errors.push(...vault.errors);
  if (nodeEnv === 'production' && requireProdVault && vault.driver !== 's3' && vault.errors.length === 0) {
    errors.push({ code: 'PROD_VAULT_S3_REQUIRED', key: 'VAULT_DRIVER', message: 'Production ortamında S3 kasa sürücüsü zorunludur.' });
  }
  return {
    ok: errors.length === 0, nodeEnv, trustProxy: trust.ok ? trust.value : null, corsOrigins: cors.origins,
    vaultDriver: vault.driver, multiInstance: vault.topology.multiInstance, replicaCount: vault.topology.replicaCount,
    shutdownTimeoutMs: resolveShutdownTimeoutMs(env.SHUTDOWN_TIMEOUT_MS), errors,
  };
}

function assertProdReadiness(env = process.env, options = {}) {
  const report = evaluateProdReadiness(env, options);
  if (!report.ok) {
    const primary = report.errors.find((e) => e.code === 'SHARED_VAULT_REQUIRED_FOR_MULTI_INSTANCE') || report.errors[0];
    const err = new Error(`Üretim hazırlık doğrulaması başarısız [${primary.code}]: ${report.errors.map((e) => `${e.key}: ${e.message}`).join(' | ')}`);
    Object.assign(err, { code: primary.code, codes: report.errors.map((e) => e.code), invalidKeys: [...new Set(report.errors.map((e) => e.key))], errors: report.errors });
    throw err;
  }
  return report;
}

module.exports = {
  MIN_PROD_JWT_LENGTH, MIN_PROD_JWT_ENTROPY_CHARS, DEFAULT_SHUTDOWN_TIMEOUT_MS, WEAK_JWT_PATTERN,
  resolveShutdownTimeoutMs, resolveClusterTopology, resolveUnifiedVaultConfig,
  validateProdJwtSecret, validateProdCorsOrigins, normalizeServerTrustProxy, evaluateProdReadiness, assertProdReadiness,
};
