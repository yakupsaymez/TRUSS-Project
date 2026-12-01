const cron = require('node-cron');
const pool = require('../db');
const { cleanupExpiredUploadingDocs } = require('./docVaultCleanupService');
const { dispatchScheduledNotificationEmails } = require('./notificationEmailDispatchService');
const { notifyCronHeartbeat, reportServerError, scrubPiiText } = require('./opsTelemetryService');
const { scanDailyNotificationsCore, scanWeeklySummaryCore } = require('./notificationScanCoreService');

const CRON_ADVISORY_LOCK_KEY = '6076574518398402661';
const CRON_LOCKS = {
  daily: [1414681939, 101],
  weekly: [1414681939, 102],
};

const inFlightTicks = new Set();
const trackTick = (work) => {
  const p = Promise.resolve().then(work);
  inFlightTicks.add(p);
  return p.finally(() => inFlightTicks.delete(p));
};

const reportCronFailure = (jobName, label, error, env = null) => {
  const safeMsg = scrubPiiText(error?.message || 'cron_failed');
  console.error(`[Cron] ${label}:`, safeMsg);
  void reportServerError({
    err: error,
    statusCode: 500,
    method: 'CRON',
    route: `cron:${jobName}`,
  }, env);
  return safeMsg;
};

const withAdvisoryLock = async (lockKey, fn, { dbPool = pool, onLockAcquired = null, jobName = null, env = null } = {}) => {
  let lockClient = null;
  let locked = false;
  let broken = false;
  const isPair = Array.isArray(lockKey);
  const lockArgs = isPair ? lockKey : [String(lockKey ?? CRON_ADVISORY_LOCK_KEY)];
  const trySql = isPair ? 'SELECT pg_try_advisory_lock($1, $2) AS ok' : 'SELECT pg_try_advisory_lock($1::bigint) AS ok';
  const unlockSql = isPair ? 'SELECT pg_advisory_unlock($1, $2)' : 'SELECT pg_advisory_unlock($1::bigint)';
  try {
    lockClient = await dbPool.connect();
    const lockOut = await lockClient.query(trySql, lockArgs);
    locked = lockOut.rows[0]?.ok === true;
    if (!locked) return { skipped: 'LOCK_HELD' };
    if (onLockAcquired) await onLockAcquired();
    const startedAt = Date.now();
    try {
      const result = await fn();
      if (jobName) {
        void notifyCronHeartbeat({ job: jobName, status: 'ok', durationMs: Date.now() - startedAt, summary: result }, env);
      }
      return { skipped: false, result };
    } catch (runErr) {
      if (jobName) {
        void notifyCronHeartbeat({
          job: jobName,
          status: 'fail',
          durationMs: Date.now() - startedAt,
          error: scrubPiiText(runErr?.message),
        }, env);
      }
      throw runErr;
    }
  } catch (err) {
    broken = true;
    throw err;
  } finally {
    if (lockClient) {
      if (locked) {
        await lockClient.query(unlockSql, lockArgs).catch(() => { broken = true; });
      }
      lockClient.release(broken);
    }
  }
};

const runNotificationChecks = (options = {}) => trackTick(async () => {
  const {
    skipEmail = false, now = new Date(), dbPool = pool,
    lockKey = CRON_LOCKS.daily, onLockAcquired = null, includeSkipReason = false, env = null,
  } = options;
  try {
    const lockOut = await withAdvisoryLock(lockKey, async () => {
      await cleanupExpiredUploadingDocs({ now }).catch(() => null);
      const { belge, parca, bakim, insertedEvents } = await scanDailyNotificationsCore(dbPool, {
        now,
        onRowError: (err) => console.error('[Cron] Tahmini bakım bildirim hatası:', scrubPiiText(err?.message)),
      });
      if (!skipEmail && insertedEvents.length > 0) {
        await dispatchScheduledNotificationEmails(dbPool, insertedEvents, { env });
      }
      console.log('[Cron] Akıllı bildirim taraması tamamlandı.', { belge, parca, bakim });
      return { belge, parca, bakim };
    }, { dbPool, onLockAcquired, jobName: 'daily_notifications', env });
    if (lockOut.skipped) return { belge: 0, parca: 0, bakim: 0, skipped: includeSkipReason ? lockOut.skipped : true };
    return lockOut.result;
  } catch (error) {
    const safeError = reportCronFailure('daily_notifications', 'Bildirim taraması sırasında hata', error, env);
    return { belge: 0, parca: 0, bakim: 0, error: safeError };
  }
});

const runWeeklySummaryCheck = (options = {}) => trackTick(async () => {
  const {
    skipEmail = false, now = new Date(), dbPool = pool,
    lockKey = CRON_LOCKS.weekly, onLockAcquired = null, includeSkipReason = false, env = null,
  } = options;
  try {
    const lockOut = await withAdvisoryLock(lockKey, async () => {
      const { organizations, dispatched, insertedEvents } = await scanWeeklySummaryCore(dbPool, { now });
      if (!skipEmail && insertedEvents.length > 0) {
        await dispatchScheduledNotificationEmails(dbPool, insertedEvents, { env });
      }
      return { organizations, dispatched };
    }, { dbPool, onLockAcquired, jobName: 'weekly_summary', env });
    if (lockOut.skipped) return { organizations: 0, dispatched: 0, skipped: includeSkipReason ? lockOut.skipped : true };
    return lockOut.result;
  } catch (error) {
    const safeError = reportCronFailure('weekly_summary', 'Haftalık maliyet özeti hatası', error, env);
    return { organizations: 0, dispatched: 0, error: safeError };
  }
});

let scheduledTasks = [];

const startNotificationCron = () => {
  if (scheduledTasks.length > 0) return scheduledTasks;
  const timezone = process.env.CRON_TIMEZONE || 'Europe/Istanbul';
  scheduledTasks.push(cron.schedule('0 9 * * *', () => runNotificationChecks(), { timezone }));
  scheduledTasks.push(cron.schedule('0 9 * * 1', () => runWeeklySummaryCheck(), { timezone }));
  console.log('[Cron] Günlük (09:00) ve haftalık Pazartesi (09:00) bildirim görevleri planlandı.');
  return scheduledTasks;
};

const stopNotificationScheduler = () => {
  for (const task of scheduledTasks) { task?.stop?.(); task?.destroy?.(); }
  scheduledTasks = [];
  return inFlightTicks.size > 0 ? Promise.allSettled([...inFlightTicks]).then(() => {}) : undefined;
};

const getInFlightCronTickCount = () => inFlightTicks.size;

module.exports = {
  CRON_ADVISORY_LOCK_KEY,
  CRON_LOCKS,
  withAdvisoryLock,
  startNotificationCron,
  stopNotificationScheduler,
  getInFlightCronTickCount,
  runNotificationChecks,
  runWeeklySummaryCheck,
};
