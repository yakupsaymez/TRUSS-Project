const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });
const pool = require('./db');
const { getJwtSecret } = require('./utils/jwtSecret');
const { validateEnv } = require('./utils/validateEnv');
const { assertProdReadiness, normalizeServerTrustProxy } = require('./utils/prodReadinessGuard');
const { createGracefulShutdown } = require('./utils/gracefulShutdown');
const { stopAllRateLimiterCleanups } = require('./middlewares/rateLimiter');
const {
  startNotificationCron,
  stopNotificationScheduler,
} = require('./services/notificationScheduler');
const { createSecurityHeadersMiddleware } = require('./middlewares/securityHeaders');
const { requestIdMiddleware } = require('./middlewares/requestIdMiddleware');
const { createTenantReadOnlyGuard } = require('./middlewares/tenantReadOnlyGuard');
const { idempotencyGuard } = require('./middlewares/idempotencyGuard');
const { apiNotFoundHandler, errorHandler } = require('./middlewares/errorHandler');
const userRoutes = require('./routes/userRoutes');
const aracRoutes = require('./routes/aracRoutes');
const bakimRoutes = require('./routes/bakimRoutes');
const yakitRoutes = require('./routes/yakitRoutes');
const parcaRoutes = require('./routes/parcaRoutes');
const raporRoutes = require('./routes/raporRoutes');
const adminRoutes = require('./routes/adminRoutes');
const katalogRoutes = require('./routes/katalogRoutes');
const bildirimRoutes = require('./routes/bildirimRoutes');
const denetimRoutes = require('./routes/denetimRoutes');
const isEmriRoutes = require('./routes/isEmriRoutes');
const belgeRoutes = require('./routes/belgeRoutes');
const zimmetRoutes = require('./routes/zimmetRoutes');
const geriBildirimRoutes = require('./routes/geriBildirimRoutes');
const telematicsRoutes = require('./routes/telematicsRoutes');

getJwtSecret();

/**
 * Tekil-uçuş (single-flight) sağlık denetimi ve güvenlik zırhlı Express uygulaması üretir.
 */
function createApp({
  dbPool = pool,
  nodeEnv = process.env.NODE_ENV,
  trustProxyRaw = process.env.TRUST_PROXY,
  corsOriginRaw = process.env.CORS_ORIGIN,
  healthTimeoutMs = 1500,
  staticDistDir = path.resolve(__dirname, '../Frontend/dist'),
} = {}) {
  const app = express();
  let shuttingDown = false;
  let inFlightHealthPromise = null;

  app.setShuttingDown = (val) => { shuttingDown = Boolean(val); };
  app.isShuttingDown = () => shuttingDown;
  app.disable('x-powered-by');

  const parsedProxy = normalizeServerTrustProxy(trustProxyRaw, {
    nodeEnv,
    onWarn: (msg) => { if (nodeEnv !== 'test') console.warn(msg); },
  });
  if (parsedProxy.ok && parsedProxy.value !== false) app.set('trust proxy', parsedProxy.value);

  app.use((req, res, next) => {
    if (shuttingDown && !res.headersSent) res.setHeader('Connection', 'close');
    next();
  });
  app.use(requestIdMiddleware);
  app.use(createSecurityHeadersMiddleware({ nodeEnv }));
  const devCorsOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173'];
  const corsOrigins = corsOriginRaw
    ? String(corsOriginRaw).split(',').map((o) => o.trim()).filter(Boolean)
    : devCorsOrigins;
  app.use(cors({
    origin: corsOrigins.length > 0 ? corsOrigins : devCorsOrigins,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Requested-With', 'X-Request-Id', 'Idempotency-Key', 'X-Step-Up-Token'],
    exposedHeaders: ['Retry-After', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'X-Request-Id', 'Content-Disposition', 'X-Total-Count', 'X-Idempotent-Replayed'],
  }));

  const defaultJsonParser = express.json({ limit: '100kb' });
  const telematicsIngestJsonParser = express.json({ limit: '1mb' });
  app.use((req, res, next) => {
    if (
      req.originalUrl
      && (
        /^\/api\/(?:(?:araclar|yakitlar|bakimlar)\/toplu(?:-|$|\?)|raporlar\/efatura-mutabakat(?:\/|$|\?)|geri-bildirim\/gelistirici(?:\/|$|\?))/.test(req.originalUrl)
        || req.originalUrl.startsWith('/api/belgeler/local-nesne')
        || /^\/api\/telematik\/webhook(?:\/|$|\?)/.test(req.originalUrl)
      )
    ) {
      return next();
    }
    if (req.originalUrl && /^\/api\/telematik\/ingest(?:\/|$|\?)/.test(req.originalUrl)) {
      return telematicsIngestJsonParser(req, res, next);
    }
    return defaultJsonParser(req, res, next);
  });

  const runSingleFlightHealth = () => {
    if (!inFlightHealthPromise) {
      inFlightHealthPromise = (async () => {
        let timer = null;
        const queryPromise = Promise.resolve().then(() => dbPool.query('SELECT 1'));
        queryPromise.catch(() => {});
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('HEALTH_TIMEOUT')), healthTimeoutMs);
          if (typeof timer.unref === 'function') timer.unref();
        });
        try {
          await Promise.race([queryPromise, timeoutPromise]);
          return true;
        } catch {
          return false;
        } finally {
          if (timer) clearTimeout(timer);
          inFlightHealthPromise = null;
        }
      })();
    }
    return inFlightHealthPromise;
  };

  app.get('/api/health', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (shuttingDown) {
      return res.status(503).json({ status: 'shutting_down', db: 'draining', timestamp: new Date().toISOString() });
    }
    const ok = await runSingleFlightHealth();
    const timestamp = new Date().toISOString();
    return res.status(ok ? 200 : 503).json(
      ok ? { status: 'ok', db: 'up', timestamp } : { status: 'degraded', db: 'down', timestamp }
    );
  });

  app.use('/api', createTenantReadOnlyGuard({ dbPool }));
  app.use('/api', idempotencyGuard);
  app.use('/api/users', userRoutes);
  app.use('/api/auth', userRoutes);
  app.use('/api/araclar', aracRoutes);
  app.use('/api/bakimlar', bakimRoutes);
  app.use('/api/yakitlar', yakitRoutes);
  app.use('/api/parcalar', parcaRoutes);
  app.use('/api/raporlar', raporRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/katalog', katalogRoutes);
  app.use('/api/bildirimler', bildirimRoutes);
  app.use('/api/denetim-kayitlari', denetimRoutes);
  app.use('/api/is-emirleri', isEmriRoutes);
  app.use('/api/belgeler', belgeRoutes);
  app.use('/api/zimmetler', zimmetRoutes);
  app.use('/api/geri-bildirim', geriBildirimRoutes);
  app.use('/api/telematik', telematicsRoutes);

  app.use('/api', apiNotFoundHandler);

  const resolvedDistDir = staticDistDir ? path.resolve(staticDistDir) : null;
  const distIndexHtml = resolvedDistDir ? path.join(resolvedDistDir, 'index.html') : null;
  if (nodeEnv === 'production' && distIndexHtml && fs.existsSync(distIndexHtml)) {
    app.use(express.static(resolvedDistDir, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }));
    app.use((req, res, next) => {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api') || path.extname(req.path)) {
        return next();
      }
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(distIndexHtml);
    });
  } else {
    app.get('/', (req, res) => res.send('TRUSS Backend Çalışıyor'));
  }

  app.use(errorHandler);

  return app;
}

const app = createApp();

function startServer(env = process.env) {
  const cfg = validateEnv(env);
  const readiness = assertProdReadiness(env);
  const httpServer = app.listen(cfg.port, () => {
    console.log(`Sunucu http://localhost:${cfg.port} adresinde calisiyor.`);
  });

  startNotificationCron();

  const shutdown = createGracefulShutdown({
    setShuttingDown: app.setShuttingDown,
    stopScheduler: stopNotificationScheduler,
    stopRateLimiters: stopAllRateLimiterCleanups,
    httpServer,
    pool,
    timeoutMs: readiness.shutdownTimeoutMs,
  });

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return { httpServer, shutdown, cfg, readiness };
}

if (require.main === module) {
  startServer();
}

app.createApp = createApp;
app.startServer = startServer;
module.exports = app;
