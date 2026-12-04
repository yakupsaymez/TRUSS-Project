const express = require('express');
const router = express.Router();
const authMiddleware = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/rbacMiddleware');
const { createRateLimiter, devDirectFeedbackLimiter } = require('../middlewares/rateLimiter');
const ctrl = require('../controllers/geriBildirimController');

const visitorLeadLimiter = createRateLimiter({
  windowMs: 30 * 60 * 1000,
  max: 5,
  maxEntries: 5000,
  keyFn: (req) => `visitor|${req.ip || req.socket?.remoteAddress || 'unknown'}`,
  messageFn: (sec) => `Çok fazla vitrin talebi gönderildi. Lütfen ${sec} saniye sonra tekrar deneyin.`,
});

const feedbackPostLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  maxEntries: 5000,
  keyFn: (req) => `${req.user?.user_id || 'anon'}|${req.ip || req.socket?.remoteAddress || 'unknown'}`,
  messageFn: (sec) => `Çok fazla geri bildirim gönderildi. Lütfen ${sec} saniye sonra tekrar deneyin.`,
});

const rawDevDirectParser = express.json({ limit: '512kb' });
const devDirectJsonParser = (req, res, next) => (
  req.body !== undefined ? next() : rawDevDirectParser(req, res, next)
);

router.post('/vitrin', visitorLeadLimiter, ctrl.createVisitor);

router.use(authMiddleware);

router.get('/', authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER', 'DRIVER'), ctrl.list);
router.get('/gelistirici/benim', authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER', 'DRIVER'), ctrl.listMyDeveloperDirect);
router.post('/gelistirici', authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER', 'DRIVER'), devDirectFeedbackLimiter, devDirectJsonParser, ctrl.createDeveloperDirect);
router.post('/', authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER', 'DRIVER'), feedbackPostLimiter, ctrl.create);
router.post('/:id/mesaj', authorizeRoles('SYSTEM_ADMIN', 'FLEET_MANAGER', 'DRIVER'), feedbackPostLimiter, ctrl.addMessage);
router.patch('/:id/durum', authorizeRoles('SYSTEM_ADMIN'), ctrl.updateStatus);

module.exports = router;
