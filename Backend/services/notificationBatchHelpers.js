const pool = require('../db');
const { hasFinanceAccess } = require('./notificationService');

const deduplicateByUserId = (list) => {
  const seen = new Set();
  const out = [];
  for (const u of list) {
    if (!u?.user_id || u.aktif_mi === false || seen.has(u.user_id)) continue;
    seen.add(u.user_id);
    out.push(u);
  }
  return out.sort((a, b) => Number(a.user_id) - Number(b.user_id));
};

/**
 * Zamanlayıcı turu başında aktif kiracı alıcılarını ve aktif şoför atamalarını
 * tek toplu geçişte belleğe çeker (N+1 sorgu fırtınasını sıfırlar).
 */
const loadNotificationRecipientDirectory = async (db = pool) => {
  const [usersRes, assignRes] = await Promise.all([
    db.query(
      `SELECT u.user_id, u.ad_soyad, u.email, u.telefon, u.role, u.yetkiler, u.org_id, u.aktif_mi,
              u.email_bildirim_aktif, u.sms_bildirim_aktif, u.bildirim_tercihleri
       FROM users u
       WHERE u.aktif_mi = TRUE
       ORDER BY u.user_id ASC`
    ),
    db.query(
      `SELECT asa.arac_id, asa.sofor_user_id
       FROM arac_sofor_atamalari asa
       INNER JOIN users u ON u.user_id = asa.sofor_user_id
       WHERE asa.aktif = TRUE AND u.aktif_mi = TRUE
       ORDER BY asa.sofor_user_id ASC`
    ),
  ]);

  const userById = new Map();
  const managersByOrg = new Map();
  const financeByOrg = new Map();
  const driversByArac = new Map();

  for (const u of usersRes.rows) {
    const uid = Number(u.user_id);
    userById.set(uid, u);
    const oid = u.org_id != null ? Number(u.org_id) : null;
    if (oid !== null) {
      if (u.role === 'SYSTEM_ADMIN' || u.role === 'FLEET_MANAGER') {
        if (!managersByOrg.has(oid)) managersByOrg.set(oid, []);
        managersByOrg.get(oid).push(u);
      }
      if (hasFinanceAccess(u)) {
        if (!financeByOrg.has(oid)) financeByOrg.set(oid, []);
        financeByOrg.get(oid).push(u);
      }
    }
  }

  for (const row of assignRes.rows) {
    const aid = Number(row.arac_id);
    const driver = userById.get(Number(row.sofor_user_id));
    if (!driver) continue;
    if (!driversByArac.has(aid)) driversByArac.set(aid, []);
    driversByArac.get(aid).push(driver);
  }

  return { userById, managersByOrg, financeByOrg, driversByArac };
};

const resolveVehicleRecipientsFromDirectory = (directory, arac) => {
  if (!directory || !arac?.arac_id) return [];
  const aid = Number(arac.arac_id);
  const assignedDrivers = directory.driversByArac.get(aid) || [];

  if (!arac.org_id && !arac.kullanici_id) {
    return deduplicateByUserId(assignedDrivers);
  }

  const owners = arac.org_id
    ? (directory.managersByOrg.get(Number(arac.org_id)) || [])
    : [directory.userById.get(Number(arac.kullanici_id))].filter(Boolean);

  return deduplicateByUserId([...owners, ...assignedDrivers]);
};

const resolveOrgFinanceRecipientsFromDirectory = (directory, orgId) => {
  if (!directory || !orgId) return [];
  return deduplicateByUserId(directory.financeByOrg.get(Number(orgId)) || []);
};

const loadWeeklyOrgSpendMap = async ({ haftaBaslangic, ayBaslangic, bugun }, db = pool) => {
  const res = await db.query(
    `WITH yakit_ozet AS (
       SELECT a.org_id,
              COALESCE(SUM(y.tutar) FILTER (WHERE y.tarih >= $1::date AND y.tarih <= $2::date), 0)::numeric AS hafta_yakit,
              COALESCE(SUM(y.tutar) FILTER (WHERE y.tarih >= $3::date AND y.tarih <= $2::date), 0)::numeric AS ay_yakit
       FROM yakitlar y INNER JOIN araclar a ON a.arac_id = y.arac_id
       WHERE a.org_id IS NOT NULL AND y.tarih >= LEAST($1::date, $3::date) AND y.tarih <= $2::date
       GROUP BY a.org_id
     ),
     bakim_ozet AS (
       SELECT a.org_id,
              COALESCE(SUM(b.maliyet) FILTER (WHERE b.tarih >= $1::date AND b.tarih <= $2::date), 0)::numeric AS hafta_bakim,
              COALESCE(SUM(b.maliyet) FILTER (WHERE b.tarih >= $3::date AND b.tarih <= $2::date), 0)::numeric AS ay_bakim
       FROM bakimlar b INNER JOIN araclar a ON a.arac_id = b.arac_id
       WHERE a.org_id IS NOT NULL AND b.tarih >= LEAST($1::date, $3::date) AND b.tarih <= $2::date
       GROUP BY a.org_id
     )
     SELECT o.org_id, o.unvan,
            ROUND(COALESCE(y.hafta_yakit, 0) + COALESCE(b.hafta_bakim, 0), 2)::numeric AS hafta_toplam,
            ROUND(COALESCE(y.ay_yakit, 0) + COALESCE(b.ay_bakim, 0), 2)::numeric AS ay_toplam,
            ROUND(COALESCE(o.aylik_yakit_butcesi, 50000) + COALESCE(o.aylik_bakim_butcesi, 25000), 2)::numeric AS toplam_butce
     FROM organizations o
     LEFT JOIN yakit_ozet y ON y.org_id = o.org_id
     LEFT JOIN bakim_ozet b ON b.org_id = o.org_id
     ORDER BY o.org_id ASC`,
    [haftaBaslangic, bugun, ayBaslangic]
  );
  return res.rows;
};

module.exports = {
  loadNotificationRecipientDirectory,
  resolveVehicleRecipientsFromDirectory,
  resolveOrgFinanceRecipientsFromDirectory,
  loadWeeklyOrgSpendMap,
};
