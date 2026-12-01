const pool = require('../db');
const { bugunTR, gunEkleTR, isoHaftaTR } = require('../utils/dateUtils');
const { fetchPredictiveCandidates, computePredictiveSummaryFromRow } = require('./predictiveService');
const { NOTIFY_DAY_THRESHOLD, PREDICTIVE_NOTIFY_DAY_THRESHOLD, evaluateEvrakAlerts, evaluateParcaAlerts } = require('./alertEvaluators');
const { dispatchNotificationToUser } = require('./notificationService');
const {
  loadNotificationRecipientDirectory, resolveVehicleRecipientsFromDirectory,
  resolveOrgFinanceRecipientsFromDirectory, loadWeeklyOrgSpendMap,
} = require('./notificationBatchHelpers');

const dispatchAlertBatch = async (client, recipients, payload, insertedEvents = null) => {
  const db = client || pool;
  let count = 0;
  for (const user of recipients) {
    const out = await dispatchNotificationToUser(user, payload, { db, skipEmail: true });
    if (out.event && Array.isArray(insertedEvents)) insertedEvents.push(out.event);
    if (out.created || out.emailSent) count += 1;
  }
  return count;
};

const scanEvrakNotifications = async (client, options = {}) => {
  const db = client || pool;
  const { now = new Date(), directory = null, insertedEvents = null } = options;
  const dir = directory || (await loadNotificationRecipientDirectory(db));
  const bugun = bugunTR(now);
  const sinirTarih = gunEkleTR(bugun, NOTIFY_DAY_THRESHOLD);

  const { rows } = await db.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.muayene_tarihi, a.kasko_tarihi, a.sigorta_tarihi
     FROM araclar a
     WHERE a.org_id IS NOT NULL AND a.arsivlendi_mi = FALSE
       AND ((a.muayene_tarihi IS NOT NULL AND a.muayene_tarihi <= $1::date)
         OR (a.kasko_tarihi IS NOT NULL AND a.kasko_tarihi <= $1::date)
         OR (a.sigorta_tarihi IS NOT NULL AND a.sigorta_tarihi <= $1::date))
     ORDER BY a.arac_id ASC`,
    [sinirTarih]
  );

  let dispatched = 0;
  for (const arac of rows) {
    const alerts = evaluateEvrakAlerts(arac, bugun);
    if (!alerts.length) continue;
    const recipients = resolveVehicleRecipientsFromDirectory(dir, arac);
    if (!recipients.length) continue;
    for (const alert of alerts) {
      dispatched += await dispatchAlertBatch(db, recipients, {
        org_id: arac.org_id, arac_id: arac.arac_id, kategori: 'belge', seviye: alert.seviye,
        referans_anahtar: alert.referans_anahtar, baslik: alert.baslik, mesaj: alert.mesaj,
        link_url: '/app/takvim', meta_json: alert.meta,
      }, insertedEvents);
    }
  }
  return dispatched;
};

const scanParcaNotifications = async (client, options = {}) => {
  const db = client || pool;
  const { now = new Date(), directory = null, insertedEvents = null } = options;
  const dir = directory || (await loadNotificationRecipientDirectory(db));
  const bugun = bugunTR(now);

  const { rows } = await db.query(
    `SELECT p.parca_id, p.parca_adi, p.son_degisim_km, p.degisim_araligi_km, p.son_degisim_tarihi,
            a.arac_id, a.org_id, a.plaka, a.sayac_tipi,
            GREATEST(
              COALESCE(CASE WHEN a.sayac_tipi = 'SMH' THEN a.guncel_calisma_saati ELSE a.guncel_km END, 0),
              COALESCE((SELECT MAX(y.km) FROM yakitlar y WHERE y.arac_id = a.arac_id), 0),
              COALESCE((SELECT MAX(b.km) FROM bakimlar b WHERE b.arac_id = a.arac_id), 0),
              COALESCE((SELECT MAX(so.sayac_degeri) FROM sayac_okumalari so WHERE so.arac_id = a.arac_id), 0)
            )::numeric(12,1) AS guncel_km
     FROM parca_takip p INNER JOIN araclar a ON a.arac_id = p.arac_id
     WHERE a.org_id IS NOT NULL AND a.arsivlendi_mi = FALSE
     ORDER BY p.parca_id ASC`
  );

  let dispatched = 0;
  for (const item of rows) {
    const alerts = evaluateParcaAlerts(item, bugun);
    if (!alerts.length) continue;
    const recipients = resolveVehicleRecipientsFromDirectory(dir, item);
    if (!recipients.length) continue;
    for (const alert of alerts) {
      dispatched += await dispatchAlertBatch(db, recipients, {
        org_id: item.org_id, arac_id: item.arac_id, kategori: 'parca', seviye: alert.seviye,
        referans_anahtar: alert.referans_anahtar, baslik: alert.baslik, mesaj: alert.mesaj,
        link_url: '/app/parcalar', meta_json: alert.meta,
      }, insertedEvents);
    }
  }
  return dispatched;
};

const scanPredictiveNotifications = async (client, options = {}) => {
  const db = client || pool;
  const { now = new Date(), directory = null, insertedEvents = null, onRowError = null } = options;
  const dir = directory || (await loadNotificationRecipientDirectory(db));
  const araclar = await fetchPredictiveCandidates({ systemCronScope: true, db });
  let dispatched = 0;

  for (const item of araclar) {
    try {
      const prediction = computePredictiveSummaryFromRow(item, now);
      if (!prediction || (prediction.kalanKm > 0 && prediction.kalanGun > PREDICTIVE_NOTIFY_DAY_THRESHOLD)) continue;
      const recipients = resolveVehicleRecipientsFromDirectory(dir, item);
      if (!recipients.length) continue;

      const durum = prediction.kalanKm <= 0 ? 'asildi' : 'yaklasti';
      const seviye = prediction.kalanKm <= 0 || prediction.kalanGun <= 3 ? 'kritik' : 'uyari';
      const mesaj = prediction.kalanKm <= 0
        ? `${item.plaka} plakalı aracın tahmini bakım sayacı ${Math.abs(prediction.kalanKm).toLocaleString('tr-TR')} ${prediction.birim} aşıldı.`
        : `${item.plaka} plakalı araçta tahmini bakım ${prediction.kalanGun} gün içinde (${prediction.tahminiTarihTR}). Kalan: ${Math.max(0, prediction.kalanKm).toLocaleString('tr-TR')} ${prediction.birim}.`;

      dispatched += await dispatchAlertBatch(db, recipients, {
        org_id: item.org_id, arac_id: item.arac_id, kategori: 'bakim', seviye,
        referans_anahtar: `bakim:${item.arac_id}:${Number(item.son_bakim_km) || 0}:${prediction.hedefKm}:${durum}`,
        baslik: `${item.plaka} — Tahmini Bakım ${prediction.kalanKm <= 0 ? 'Aşıldı' : 'Yaklaştı'}`,
        mesaj, link_url: '/app/hareketler',
        meta_json: {
          kalan_km: prediction.kalanKm, kalan_gun: prediction.kalanGun, hedef_km: prediction.hedefKm,
          tahmini_tarih: prediction.tahminiTarih, birim: prediction.birim, plaka: item.plaka,
        },
      }, insertedEvents);
    } catch (err) {
      if (typeof onRowError === 'function') onRowError(err);
    }
  }
  return dispatched;
};

const scanDailyNotificationsCore = async (client, options = {}) => {
  const db = client || pool;
  const now = options.now || new Date();
  const directory = options.directory || (await loadNotificationRecipientDirectory(db));
  const insertedEvents = Array.isArray(options.insertedEvents) ? options.insertedEvents : [];
  const belge = await scanEvrakNotifications(db, { now, directory, insertedEvents });
  const parca = await scanParcaNotifications(db, { now, directory, insertedEvents });
  const bakim = await scanPredictiveNotifications(db, { now, directory, insertedEvents, onRowError: options.onRowError });
  return { belge, parca, bakim, insertedEvents };
};

const scanWeeklySummaryCore = async (client, options = {}) => {
  const db = client || pool;
  const now = options.now || new Date();
  const bugun = bugunTR(now);
  const haftaBaslangic = gunEkleTR(bugun, -7);
  const ayBaslangic = `${bugun.slice(0, 7)}-01`;
  const haftaAnahtar = isoHaftaTR(now);
  const [directory, orgSpends] = await Promise.all([
    options.directory || loadNotificationRecipientDirectory(db),
    loadWeeklyOrgSpendMap({ haftaBaslangic, ayBaslangic, bugun }, db),
  ]);
  const insertedEvents = Array.isArray(options.insertedEvents) ? options.insertedEvents : [];
  let dispatched = 0;

  for (const org of orgSpends) {
    const recipients = resolveOrgFinanceRecipientsFromDirectory(directory, org.org_id);
    if (!recipients.length) continue;
    const haftaToplam = Number(org.hafta_toplam || 0);
    const ayToplam = Number(org.ay_toplam || 0);
    const toplamButce = Number(org.toplam_butce || 0);
    const kullanimYuzdesi = toplamButce > 0 ? Math.round((ayToplam / toplamButce) * 100) : (ayToplam > 0 ? 101 : 0);
    const seviye = ayToplam > toplamButce ? 'kritik' : (kullanimYuzdesi >= 80 ? 'uyari' : 'bilgi');

    dispatched += await dispatchAlertBatch(db, recipients, {
      org_id: org.org_id, arac_id: null, kategori: 'maliyet_ozeti', seviye,
      referans_anahtar: `maliyet_ozeti:org:${org.org_id}:${haftaAnahtar}`,
      baslik: `${org.unvan ? `${org.unvan} — ` : ''}Haftalık Filo Maliyet Özeti (${haftaAnahtar})`,
      mesaj: `Son 7 gün toplam harcama: ${haftaToplam.toLocaleString('tr-TR')} ₺. Aylık bütçe kullanımı: %${kullanimYuzdesi} (${ayToplam.toLocaleString('tr-TR')} / ${toplamButce.toLocaleString('tr-TR')} ₺).`,
      link_url: '/app',
      meta_json: { unvan: org.unvan || null, hafta: haftaAnahtar, hafta_toplam: haftaToplam, ay_toplam: ayToplam, toplam_butce: toplamButce, kullanim_yuzdesi: kullanimYuzdesi },
    }, insertedEvents);
  }
  return { organizations: orgSpends.length, dispatched, insertedEvents };
};

module.exports = {
  scanEvrakNotifications, scanParcaNotifications, scanPredictiveNotifications,
  scanDailyNotificationsCore, scanWeeklySummaryCore,
};
