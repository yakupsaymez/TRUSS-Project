const express = require('express');
const authMiddleware = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/rbacMiddleware');
const { requireStepUpAuth } = require('../middlewares/stepUpAuthGuard');
const { idempotencyGuard } = require('../middlewares/idempotencyGuard');
const { createRateLimiter } = require('../middlewares/rateLimiter');
const {
  getTelematicsConfig,
  postTelematicsIngest,
  postTelematicsWebhook,
} = require('../controllers/telematicsController');

const router = express.Router();

const telematicsWebhookRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  maxEntries: 5000,
  keyFn: (req) => `telwh:${req.params?.orgId || '0'}:${req.ip || req.socket?.remoteAddress || 'unknown'}`,
  messageFn: (sec) => `Çok sık telematik webhook isteği gönderildi. Lütfen ${sec} saniye sonra tekrar deneyin.`,
});

const rawWebhookBodyParser = express.raw({ type: '*/*', limit: '1mb' });
const csvIngestBodyParser = express.text({ type: ['text/csv', 'text/plain'], limit: '1mb' });

router.get(
  '/config',
  authMiddleware,
  authorizeRoles('SYSTEM_ADMIN'),
  requireStepUpAuth('TELEMATICS_CONFIG'),
  getTelematicsConfig
);

router.post(
  '/ingest',
  csvIngestBodyParser,
  authMiddleware,
  authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER'),
  idempotencyGuard,
  postTelematicsIngest
);

router.post(
  '/webhook/:orgId',
  telematicsWebhookRateLimiter,
  rawWebhookBodyParser,
  postTelematicsWebhook
);

module.exports = router;
