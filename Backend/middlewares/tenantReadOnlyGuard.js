const pool = require('../db');
const { isOrgReadOnlySuspended } = require('../services/tenantProvisioningService');

const SAFE_READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const ALLOWED_MUTATION_PATHS = new Set([
  '/api/auth/login',
  '/api/users/login',
  '/api/auth/logout',
  '/api/users/logout',
  '/api/auth/forgot-password/request',
  '/api/users/forgot-password/request',
  '/api/auth/forgot-password/confirm',
  '/api/users/forgot-password/confirm',
  '/api/auth/step-up/challenge',
  '/api/users/step-up/challenge',
  '/api/auth/step-up/verify',
  '/api/users/step-up/verify',
  '/api/geri-bildirim/gelistirici',
  '/api/raporlar/zimmet-sorgu',
  '/api/raporlar/efatura-mutabakat',
  '/api/araclar/toplu-onizleme',
  '/api/yakitlar/toplu-onizleme',
  '/api/bakimlar/toplu-onizleme',
]);

const WHITELISTED_KVKK_DELETE_PATHS = new Set([
  '/api/users/settings/account',
  '/api/auth/settings/account',
]);

const SUSPENDED_READ_ONLY_MESSAGE =
  'Kurum aboneliği salt-okunur askıya alınmıştır. Verilerinizi görüntüleyebilir ve dışa aktarabilirsiniz; yeni kayıt veya değişiklik yapılamaz.';

function resolveCleanApiPath(req) {
  const rawUrl = req?.originalUrl || `${req?.baseUrl || ''}${req?.path || req?.url || ''}`;
  const withoutQuery = String(rawUrl || '').split('?')[0].trim();
  if (!withoutQuery || withoutQuery === '/') return '/';
  return withoutQuery.replace(/\/+$/, '') || '/';
}

function isReadOnlyWhitelistedRequest(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (SAFE_READ_METHODS.has(method)) return true;
  const cleanPath = resolveCleanApiPath(req);
  if (method === 'POST' && ALLOWED_MUTATION_PATHS.has(cleanPath)) return true;
  if (method === 'DELETE' && WHITELISTED_KVKK_DELETE_PATHS.has(cleanPath)) return true;
  return false;
}

function createTenantReadOnlyGuard({ dbPool = null, env = null } = {}) {
  return async function tenantReadOnlyMiddleware(req, res, next) {
    try {
      if (dbPool && !req._tenantDbPool) req._tenantDbPool = dbPool;
      if (env && !req._tenantEnv) req._tenantEnv = env;

      if (isReadOnlyWhitelistedRequest(req) || req._tenantReadOnlyChecked === true) {
        return next();
      }

      const orgId = Number(req?.user?.org_id);
      if (!Number.isInteger(orgId) || orgId <= 0) {
        return next();
      }

      req._tenantReadOnlyChecked = true;
      const activePool = dbPool || req._tenantDbPool || pool;
      const activeEnv = env || req._tenantEnv || process.env;
      const suspended = await isOrgReadOnlySuspended(orgId, { dbPool: activePool, env: activeEnv });

      if (suspended) {
        return res.status(403).json({
          error: SUSPENDED_READ_ONLY_MESSAGE,
          message: SUSPENDED_READ_ONLY_MESSAGE,
          code: 'TENANT_READ_ONLY_SUSPENDED',
        });
      }

      return next();
    } catch (err) {
      return next(err);
    }
  };
}

const tenantReadOnlyGuard = createTenantReadOnlyGuard();

module.exports = {
  ALLOWED_MUTATION_PATHS,
  SUSPENDED_READ_ONLY_MESSAGE,
  resolveCleanApiPath,
  isReadOnlyWhitelistedRequest,
  createTenantReadOnlyGuard,
  tenantReadOnlyGuard,
};
