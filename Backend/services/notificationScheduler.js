const cron = require('node-cron');
const pool = require('../db');
const { bugunTR, gunEkleTR, isoHaftaTR } = require('../utils/dateUtils');
const { fetchPredictiveCandidates, computePredictiveSummaryFromRow } = require('./predictiveService');
const { NOTIFY_DAY_THRESHOLD, PREDICTIVE_NOTIFY_DAY_THRESHOLD, evaluateEvrakAlerts, evaluateParcaAlerts } = require('./alertEvaluators');
const { dispatchNotificationToUser } = require('./notificationService');
const { dispatchScheduledNotificationEmails } = require('./notificationEmailDispatchService');
const { cleanupExpiredUploadingDocs } = require('./docVaultCleanupService');
const { notifyCronHeartbeat } = require('./opsTelemetryService');
const { loadNotificationRecipientDirectory, resolveVehicleRecipientsFromDirectory, resolveOrgFinanceRecipientsFromDirectory, loadWeeklyOrgSpendMap } = require('./notificationBatchHelpers');

const dispatchToMany = async (recipients, payload, options, insertedEvents = null) => {
  let count = 0;
  for (const user of recipients) {
    const res = await dispatchNotificationToUser(user, payload, { ...options, skipEmail: true });
    if (res.event && insertedEvents) insertedEvents.push(res.event);
    if (res.created || res.emailSent) count += 1;
  }
  return count;
};

const notifyEvraklar = async ({ skipEmail = false, now = new Date(), directory = null, dbPool = pool, insertedEvents = null } = {}) => {
  const dir = directory || (await loadNotificationRecipientDirectory(dbPool));
  const bugun = bugunTR(now);
  const sinirTarih = gunEkleTR(bugun, NOTIFY_DAY_THRESHOLD);

  const { rows } = await dbPool.query(
    `SELECT a.arac_id, a.org_id, a.plaka,
            a.muayene_tarihi, a.kasko_tarihi, a.sigorta_tarihi
     FROM araclar a
     WHERE a.arsivlendi_mi = FALSE
       AND (
         (a.muayene_tarihi IS NOT NULL AND a.muayene_tarihi <= $1::date)
         OR (a.kasko_tarihi IS NOT NULL AND a.kasko_tarihi <= $1::date)
         OR (a.sigorta_tarihi IS NOT NULL AND a.sigorta_tarihi <= $1::date)
       )`,
    [sinirTarih]
  );

  let dispatched = 0;
  for (const arac of rows) {
    const alerts = evaluateEvrakAlerts(arac, bugun);
    if (!alerts.length) continue;
    const recipients = resolveVehicleRecipientsFromDirectory(dir, arac);
    if (!recipients.length) continue;

    for (const alert of alerts) {
      dispatched += await dispatchToMany(recipients, {
        org_id: arac.org_id, arac_id: arac.arac_id, kategori: 'belge', seviye: alert.seviye,
        referans_anahtar: alert.referans_anahtar, baslik: alert.baslik, mesaj: alert.mesaj,
        link_url: '/app/takvim', meta_json: alert.meta,
      }, { skipEmail, db: dbPool }, insertedEvents);
    }
  }
  return dispatched;
};

const notifyParcalar = async ({ skipEmail = false, now = new Date(), directory = null, dbPool = pool, insertedEvents = null } = {}) => {
  const dir = directory || (await loadNotificationRecipientDirectory(dbPool));
  const bugun = bugunTR(now);
  const { rows } = await dbPool.query(`
    SELECT p.parca_id, p.parca_adi, p.son_degisim_km, p.degisim_araligi_km, p.son_degisim_tarihi,
           a.arac_id, a.org_id, a.plaka, a.sayac_tipi,
           GREATEST(
             COALESCE(CASE WHEN a.sayac_tipi = 'SMH' THEN a.guncel_calisma_saati ELSE a.guncel_km END, 0),
             COALESCE((SELECT MAX(y.km) FROM yakitlar y WHERE y.arac_id = a.arac_id), 0),
             COALESCE((SELECT MAX(b.km) FROM bakimlar b WHERE b.arac_id = a.arac_id), 0),
             COALESCE((SELECT MAX(so.sayac_degeri) FROM sayac_okumalari so WHERE so.arac_id = a.arac_id), 0)
           )::numeric(12,1) AS guncel_km
    FROM parca_takip p
    INNER JOIN araclar a ON a.arac_id = p.arac_id
    WHERE a.arsivlendi_mi = FALSE
  `);

  let dispatched = 0;
  for (const item of rows) {
    const alerts = evaluateParcaAlerts(item, bugun);
    if (!alerts.length) continue;
    const recipients = resolveVehicleRecipientsFromDirectory(dir, item);
    if (!recipients.length) continue;

    for (const alert of alerts) {
      dispatched += await dispatchToMany(recipients, {
        org_id: item.org_id, arac_id: item.arac_id, kategori: 'parca', seviye: alert.seviye,
        referans_anahtar: alert.referans_anahtar, baslik: alert.baslik, mesaj: alert.mesaj,
        link_url: '/app/parcalar', meta_json: alert.meta,
      }, { skipEmail, db: dbPool }, insertedEvents);
    }
  }
  return dispatched;
};

const notifyPredictiveMaintenance = async ({ skipEmail = false, now = new Date(), directory = null, dbPool = pool, insertedEvents = null } = {}) => {
  const dir = directory || (await loadNotificationRecipientDirectory(dbPool));
  const araclar = await fetchPredictiveCandidates({ systemCronScope: true });
  let dispatched = 0;

  for (const item of araclar) {
    try {
      const prediction = computePredictiveSummaryFromRow(item, now);
      if (!prediction || (prediction.kalanKm > 0 && prediction.kalanGun > PREDICTIVE_NOTIFY_DAY_THRESHOLD)) {
        continue;
      }

      const recipients = resolveVehicleRecipientsFromDirectory(dir, item);
      if (!recipients.length) continue;

      const durum = prediction.kalanKm <= 0 ? 'asildi' : 'yaklasti';
      const seviye = prediction.kalanKm <= 0 || prediction.kalanGun <= 3 ? 'kritik' : 'uyari';
      const mesaj = prediction.kalanKm <= 0
        ? `${item.plaka} plakalı aracın tahmini bakım sayacı ${Math.abs(prediction.kalanKm).toLocaleString('tr-TR')} ${prediction.birim} aşıldı.`
        : `${item.plaka} plakalı araçta tahmini bakım ${prediction.kalanGun} gün içinde (${prediction.tahminiTarihTR}). Kalan: ${Math.max(0, prediction.kalanKm).toLocaleString('tr-TR')} ${prediction.birim}.`;

      dispatched += await dispatchToMany(recipients, {
        org_id: item.org_id, arac_id: item.arac_id, kategori: 'bakim', seviye,
        referans_anahtar: `bakim:${item.arac_id}:${Number(item.son_bakim_km) || 0}:${prediction.hedefKm}:${durum}`,
        baslik: `${item.plaka} — Tahmini Bakım ${prediction.kalanKm <= 0 ? 'Aşıldı' : 'Yaklaştı'}`,
        mesaj, link_url: '/app/hareketler',
        meta_json: {
          kalan_km: prediction.kalanKm, kalan_gun: prediction.kalanGun, hedef_km: prediction.hedefKm,
          tahmini_tarih: prediction.tahminiTarih, birim: prediction.birim, plaka: item.plaka,
        },
      }, { skipEmail, db: dbPool }, insertedEvents);
    } catch (error) {
      console.error('[Cron] Tahmini bakım bildirim hatası:', error.message);
    }
  }
  return dispatched;
};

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

const withAdvisoryLock = async (lockKey, fn, { dbPool = pool, onLockAcquired = null, jobName = null } = {}) => {
  let lockClient = null;
  let locked = false;
  let broken = false;
  const isPair = Array.isArray(lockKey);
  const lockArgs = isPair ? lockKey : [String(lockKey ?? CRON_ADVISORY_LOCK_KEY)];
  const trySql = isPair ? 'SELECT pg_try_advisory_lock($1, $2) AS ok' : 'SELECT pg_try_advisory_lock($1::bigint) AS ok';
  const unlockSql = isPair ? 'SELECT pg_advisory_unlock($1, $2)' : 'SELECT pg_advisory_unlock($1::bigint)';
  try {
    lockClient = await dbPool.connect();
    const res = await lockClient.query(trySql, lockArgs);
    locked = res.rows[0]?.ok === true;
    if (!locked) return { skipped: 'LOCK_HELD' };
    if (onLockAcquired) await onLockAcquired();
    const startedAt = Date.now();
    try {
      const result = await fn();
      if (jobName) void notifyCronHeartbeat({ job: jobName, status: 'ok', durationMs: Date.now() - startedAt, summary: result });
      return { skipped: false, result };
    } catch (runErr) {
      if (jobName) void notifyCronHeartbeat({ job: jobName, status: 'fail', durationMs: Date.now() - startedAt, error: runErr?.message });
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
  const { skipEmail = false, now = new Date(), dbPool = pool, lockKey = CRON_LOCKS.daily, onLockAcquired = null, includeSkipReason = false } = options;
  try {
    const lockRes = await withAdvisoryLock(lockKey, async () => {
      await cleanupExpiredUploadingDocs({ now }).catch(() => null);
      const directory = await loadNotificationRecipientDirectory(dbPool);
      const insertedEvents = [];
      const belge = await notifyEvraklar({ skipEmail, now, directory, dbPool, insertedEvents });
      const parca = await notifyParcalar({ skipEmail, now, directory, dbPool, insertedEvents });
      const bakim = await notifyPredictiveMaintenance({ skipEmail, now, directory, dbPool, insertedEvents });
      if (!skipEmail && insertedEvents.length > 0) await dispatchScheduledNotificationEmails(dbPool, insertedEvents, { env: options.env });
      console.log('[Cron] Akıllı bildirim taraması tamamlandı.', { belge, parca, bakim });
      return { belge, parca, bakim };
    }, { dbPool, onLockAcquired, jobName: 'daily_notifications' });
    if (lockRes.skipped) return { belge: 0, parca: 0, bakim: 0, skipped: includeSkipReason ? lockRes.skipped : true };
    return lockRes.result;
  } catch (error) {
    console.error('[Cron] Bildirim taraması sırasında hata:', error.message);
    return { belge: 0, parca: 0, bakim: 0, error: error.message };
  }
});

const runWeeklySummaryCheck = (options = {}) => trackTick(async () => {
  const { skipEmail = false, now = new Date(), dbPool = pool, lockKey = CRON_LOCKS.weekly, onLockAcquired = null, includeSkipReason = false } = options;
  const bugun = bugunTR(now);
  const haftaBaslangic = gunEkleTR(bugun, -7);
  const ayBaslangic = `${bugun.slice(0, 7)}-01`;
  const haftaAnahtar = isoHaftaTR(now);

  try {
    const lockRes = await withAdvisoryLock(lockKey, async () => {
      const [directory, orgSpends] = await Promise.all([
        loadNotificationRecipientDirectory(dbPool),
        loadWeeklyOrgSpendMap({ haftaBaslangic, ayBaslangic, bugun }, dbPool),
      ]);

      let dispatched = 0;
      const insertedEvents = [];
      for (const org of orgSpends) {
        const recipients = resolveOrgFinanceRecipientsFromDirectory(directory, org.org_id);
        if (!recipients.length) continue;

        const haftaToplam = Number(org.hafta_toplam || 0);
        const ayToplam = Number(org.ay_toplam || 0);
        const toplamButce = Number(org.toplam_butce || 0);
        const kullanimYuzdesi = toplamButce > 0 ? Math.round((ayToplam / toplamButce) * 100) : (ayToplam > 0 ? 101 : 0);
        const seviye = ayToplam > toplamButce ? 'kritik' : (kullanimYuzdesi >= 80 ? 'uyari' : 'bilgi');

        dispatched += await dispatchToMany(recipients, {
          org_id: org.org_id, arac_id: null, kategori: 'maliyet_ozeti', seviye,
          referans_anahtar: `maliyet_ozeti:org:${org.org_id}:${haftaAnahtar}`,
          baslik: `${org.unvan ? `${org.unvan} — ` : ''}Haftalık Filo Maliyet Özeti (${haftaAnahtar})`,
          mesaj: `Son 7 gün toplam harcama: ${haftaToplam.toLocaleString('tr-TR')} ₺. Aylık bütçe kullanımı: %${kullanimYuzdesi} (${ayToplam.toLocaleString('tr-TR')} / ${toplamButce.toLocaleString('tr-TR')} ₺).`,
          link_url: '/app',
          meta_json: { unvan: org.unvan || null, hafta: haftaAnahtar, hafta_toplam: haftaToplam, ay_toplam: ayToplam, toplam_butce: toplamButce, kullanim_yuzdesi: kullanimYuzdesi },
        }, { skipEmail, db: dbPool }, insertedEvents);
      }
      if (!skipEmail && insertedEvents.length > 0) await dispatchScheduledNotificationEmails(dbPool, insertedEvents, { env: options.env });
      return { organizations: orgSpends.length, dispatched };
    }, { dbPool, onLockAcquired, jobName: 'weekly_summary' });
    if (lockRes.skipped) return { organizations: 0, dispatched: 0, skipped: includeSkipReason ? lockRes.skipped : true };
    return lockRes.result;
  } catch (error) {
    console.error('[Cron] Haftalık maliyet özeti hatası:', error.message);
    return { organizations: 0, dispatched: 0, error: error.message };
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
  CRON_ADVISORY_LOCK_KEY, CRON_LOCKS, withAdvisoryLock, startNotificationCron,
  stopNotificationScheduler, getInFlightCronTickCount, runNotificationChecks, runWeeklySummaryCheck,
};
