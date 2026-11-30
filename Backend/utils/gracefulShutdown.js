const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

function parseTimeoutMs(raw, fallback = DEFAULT_SHUTDOWN_TIMEOUT_MS) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(String(raw).trim());
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
}

/**
 * İdempotent, çift sinyal korumalı (paylaşılan Promise) ve zaman aşımı emniyetli zarif sunucu kapatma yöneticisi.
 * Sıra: (a) scheduler durdur + in-flight cron turunu bekle -> (b) HTTP yeni bağlantıları kapat + aktif istekleri bekle -> (c) PG16 pool.end().
 */
function createGracefulShutdown({
  setShuttingDown,
  stopScheduler,
  stopRateLimiters,
  httpServer,
  pool,
  exitFn = (code) => process.exit(code),
  timeoutMs = parseTimeoutMs(process.env.SHUTDOWN_TIMEOUT_MS, DEFAULT_SHUTDOWN_TIMEOUT_MS),
  logger = console,
} = {}) {
  let isShuttingDown = false;
  let shutdownPromise = null;
  let poolEnded = false;

  async function runShutdownSequence(signal) {
    logger?.log?.(`[Shutdown] ${signal} sinyali alındı, zarif kapatma başlatılıyor.`);
    setShuttingDown?.(true);

    const effectiveTimeoutMs = parseTimeoutMs(timeoutMs, DEFAULT_SHUTDOWN_TIMEOUT_MS);
    const timer = setTimeout(() => {
      logger?.error?.('[Shutdown] Zaman aşımı doldu, zorla çıkılıyor.');
      httpServer?.closeAllConnections?.();
      exitFn(1);
    }, effectiveTimeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    try {
      const schedResult = stopScheduler?.();
      if (schedResult && typeof schedResult.then === 'function') {
        await schedResult;
      }
      stopRateLimiters?.();

      if (httpServer && typeof httpServer.close === 'function') {
        await new Promise((resolve, reject) => {
          let settled = false;
          let idleSweep = null;
          const finish = (err) => {
            if (settled) return;
            settled = true;
            if (idleSweep) clearInterval(idleSweep);
            if (err && err.code !== 'ERR_SERVER_NOT_RUNNING') reject(err);
            else resolve();
          };
          httpServer.close(finish);
          httpServer.closeIdleConnections?.();
          if (!settled && typeof httpServer.closeIdleConnections === 'function') {
            idleSweep = setInterval(() => httpServer.closeIdleConnections?.(), 25);
            if (typeof idleSweep.unref === 'function') idleSweep.unref();
          }
        });
      }

      if (!poolEnded && pool && typeof pool.end === 'function') {
        poolEnded = true;
        await pool.end();
      }

      clearTimeout(timer);
      exitFn(0);
    } catch (err) {
      clearTimeout(timer);
      logger?.error?.('[Shutdown] Kapatma hatası:', err?.message || err);
      exitFn(1);
    }
  }

  function shutdown(signal = 'SIGTERM') {
    if (isShuttingDown) return shutdownPromise;
    isShuttingDown = true;
    shutdownPromise = runShutdownSequence(signal);
    return shutdownPromise;
  }

  shutdown.isShuttingDown = () => isShuttingDown;
  return shutdown;
}

module.exports = { createGracefulShutdown, DEFAULT_SHUTDOWN_TIMEOUT_MS };
