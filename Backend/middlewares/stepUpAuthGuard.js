const express = require('express');
const AppError = require('../utils/AppError');
const { idempotencyGuard } = require('./idempotencyGuard');
const { resolveCleanApiPath } = require('./tenantReadOnlyGuard');
const { logAuditEvent } = require('../services/auditService');
const {
  resolveStepUpMode,
  resolveStepUpTtlSeconds,
  issueStepUpChallenge,
  verifyStepUpChallenge,
  verifyStepUpToken,
} = require('../services/stepUpOtpService');

const STEP_UP_REQUIRED_MESSAGE = 'Bu kritik işlem için 2FA doğrulaması gereklidir.';

const PROTECTED_ROUTE_PATTERNS = [
  { method: 'PUT', re: /^\/api\/admin\/users\/[^/]+\/role$/, scope: 'admin.user.role' },
  { method: 'PATCH', re: /^\/api\/admin\/users\/[^/]+\/status$/, scope: 'admin.user.status' },
  { method: 'PUT', re: /^\/api\/admin\/users\/[^/]+\/password$/, scope: 'admin.user.password' },
  { method: 'PUT', re: /^\/api\/admin\/users\/[^/]+\/permissions$/, scope: 'admin.user.permissions' },
  { method: 'PUT', re: /^\/api\/admin\/organization$/, scope: 'admin.organization.update' },
  { method: 'DELETE', re: /^\/api\/(?:users|auth)\/settings\/account$/, scope: 'account.kvkk.delete' },
  { method: 'GET', re: /^\/api\/telematik\/config$/, scope: 'TELEMATICS_CONFIG' },
];

function resolveProtectedStepUpScope(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  const cleanPath = resolveCleanApiPath(req);
  for (const rule of PROTECTED_ROUTE_PATTERNS) {
    if (rule.method === method && rule.re.test(cleanPath)) return rule.scope;
  }
  return null;
}

function isStepUpProtectedRequest(req) {
  return Boolean(resolveProtectedStepUpScope(req));
}

function requireStepUpAuth(scopeName = 'critical_action') {
  return (req, res, next) => {
    if (resolveStepUpMode() !== 'enforced') {
      return idempotencyGuard(req, res, next);
    }
    const rawHeader = req.headers?.['x-step-up-token'];
    const rawToken = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const verified = verifyStepUpToken(req.user, typeof rawToken === 'string' ? rawToken : '');
    if (!verified.ok) {
      return res.status(403).json({
        code: 'STEP_UP_REQUIRED',
        scope: scopeName,
        error: STEP_UP_REQUIRED_MESSAGE,
        message: STEP_UP_REQUIRED_MESSAGE,
      });
    }
    req.stepUp = verified.payload;
    return idempotencyGuard(req, res, next);
  };
}

function handleStepUpError(res, next, err) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ ...err.toBody(), error: err.message });
  }
  return next(err);
}

const stepUpRouter = express.Router();

stepUpRouter.get('/status', (req, res) => {
  const mode = resolveStepUpMode();
  const rawHeader = req.headers?.['x-step-up-token'];
  const rawToken = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  const verified = verifyStepUpToken(req.user, typeof rawToken === 'string' ? rawToken : '');
  return res.status(200).json({
    mode,
    enforced: mode === 'enforced',
    verified: verified.ok,
    expiresAt: verified.ok ? new Date(verified.payload.exp * 1000).toISOString() : null,
    ttlSeconds: resolveStepUpTtlSeconds(),
  });
});

stepUpRouter.post('/challenge', async (req, res, next) => {
  try {
    const out = await issueStepUpChallenge(req.user, { scope: req.body?.scope });
    return res.status(200).json({ message: 'Doğrulama kodu kurumsal e-posta adresinize iletildi.', ...out });
  } catch (err) {
    return handleStepUpError(res, next, err);
  }
});

stepUpRouter.post('/verify', async (req, res, next) => {
  try {
    const out = verifyStepUpChallenge(req.user, { challengeId: req.body?.challengeId, code: req.body?.code });
    await logAuditEvent(req, {
      eylem: 'STEP_UP_2FA_DOGRULANDI',
      varlik_tipi: 'user',
      varlik_id: req.user?.user_id,
      org_id: req.user?.org_id,
      ozet: `${req.user?.email || 'kullanici'} kritik işlem için 2FA oturumunu yükseltti.`,
      detay: { jti: out.jti, expires_at: out.expiresAt },
    });
    return res.status(200).json({
      message: '2FA doğrulaması tamamlandı.',
      stepUpToken: out.stepUpToken,
      expiresAt: out.expiresAt,
      expiresInSeconds: out.expiresInSeconds,
    });
  } catch (err) {
    return handleStepUpError(res, next, err);
  }
});

module.exports = {
  STEP_UP_REQUIRED_MESSAGE,
  resolveProtectedStepUpScope,
  isStepUpProtectedRequest,
  requireStepUpAuth,
  stepUpRouter,
};
