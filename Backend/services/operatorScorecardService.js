const AppError = require('../utils/AppError');
const { bugunTR, gunEkleTR } = require('../utils/dateUtils');
const { resolveActorHasFinance } = require('./raporPeriodHelpers');
const { maskKvkkUser } = require('./isgComplianceService');
const { computeVehicleFuelIntervals, computeOperatorScoreRow, serializeOperatorScorecardCsv } = require('./operatorScorecardMath');

const ALLOWED_DAYS = new Set([30, 90, 180, 365]);
const ALLOWED_POOLS = new Set(['TUMU', 'KM', 'SMH']);

const parseScorecardFilters = (filters = {}) => {
  const gun = filters.gun === undefined || filters.gun === null || filters.gun === '' ? 90 : Number(filters.gun);
  if (!Number.isInteger(gun) || !ALLOWED_DAYS.has(gun)) throw new AppError(400, 'INVALID_PERIOD', 'Dönem yalnızca 30, 90, 180 veya 365 gün olabilir.');
  const havuz = filters.havuz === undefined || filters.havuz === null || filters.havuz === '' ? 'TUMU' : String(filters.havuz).trim().toUpperCase();
  if (!ALLOWED_POOLS.has(havuz)) throw new AppError(400, 'INVALID_POOL_FILTER', 'Sayaç havuzu yalnızca TUMU, KM veya SMH olabilir.');
  const hasUid = filters.userId !== undefined && filters.userId !== null && filters.userId !== '';
  const userId = hasUid ? Number(filters.userId) : null;
  if (hasUid && (!Number.isInteger(userId) || userId <= 0)) throw new AppError(400, 'INVALID_USER_ID', 'Geçersiz operatör kimliği.');
  return { gun, havuz, userId };
};

const assertScorecardActor = (actor, requestedUserId) => {
  const actorUserId = Number(actor?.user_id ?? actor?.id);
  if (!Number.isInteger(actorUserId) || actorUserId <= 0) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  const isDriver = actor.role === 'DRIVER';
  if (!isDriver && actor.role !== 'SYSTEM_ADMIN' && actor.role !== 'FLEET_MANAGER') {
    throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu işlem için yetkiniz bulunmamaktadır.');
  }
  if (isDriver && requestedUserId !== null && requestedUserId !== actorUserId) {
    throw new AppError(403, 'FORBIDDEN_SELF_ONLY', 'Sürücü rolü yalnızca kendi performans karnesini görüntüleyebilir.');
  }
  if (actor.role === 'FLEET_MANAGER') {
    const y = actor.yetkiler && typeof actor.yetkiler === 'object' && !Array.isArray(actor.yetkiler) ? actor.yetkiler : {};
    if (y.ekip === false && y.zimmet === false && y.envanter === false && y.yakit === false && y.bakim === false) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Operatör verimlilik karnesine erişim yetkiniz bulunmamaktadır.');
    }
  }
  return { actorUserId, orgId: Number(actor.org_id), isDriver };
};

const pushMap = (map, key, val) => {
  if (key === null || key === undefined || !Number.isFinite(Number(key))) return;
  const k = Number(key);
  if (!map.has(k)) map.set(k, []);
  map.get(k).push(val);
};

const buildOperatorScorecardReport = async (db, actor, filters = {}, now = new Date()) => {
  const { gun, havuz, userId: reqUserId } = parseScorecardFilters(filters);
  const { actorUserId, orgId, isDriver } = assertScorecardActor(actor, reqUserId);
  const targetUserId = isDriver ? actorUserId : reqUserId;
  const canFinance = resolveActorHasFinance(actor);
  const bugun = bugunTR(now), baslangic = gunEkleTR(bugun, -gun);

  const [opRes, vehRes, asgRes, fuelRes, anomRes, woRes] = await Promise.all([
    db.query(
      `SELECT u.user_id, u.ad_soyad, u.email, u.aktif_mi FROM users u
       WHERE u.org_id = $1 AND ($2::int IS NULL OR u.user_id = $2::int)
         AND (u.role = 'DRIVER' OR (u.email ILIKE '%@anon.truss.local' AND EXISTS (
           SELECT 1 FROM arac_sofor_atamalari s INNER JOIN araclar a ON a.arac_id = s.arac_id
           WHERE s.sofor_user_id = u.user_id AND a.org_id = $1)))
       ORDER BY u.user_id ASC`,
      [orgId, targetUserId]
    ),
    db.query(
      `SELECT a.arac_id, a.plaka, a.marka, a.model, a.sayac_tipi, a.hedef_tuketim, a.arsivlendi_mi
       FROM araclar a WHERE a.org_id = $1 AND ($2 = 'TUMU' OR a.sayac_tipi = $2)`,
      [orgId, havuz]
    ),
    db.query(
      `SELECT s.atama_id, s.arac_id, s.sofor_user_id, s.aktif, s.teslim_tarihi IS NULL AS acik_mi, a.plaka, a.arsivlendi_mi,
              (s.atanma_tarihi <= ($3::text || ' 23:59:59.999999')::timestamp AT TIME ZONE 'Europe/Istanbul'
               AND (s.teslim_tarihi IS NULL OR s.teslim_tarihi >= ($2::text || ' 00:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul')) AS in_period,
              (s.teslim_tarihi IS NOT NULL AND s.teslim_tarihi >= ($2::text || ' 00:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul'
               AND s.teslim_tarihi <= ($3::text || ' 23:59:59.999999')::timestamp AT TIME ZONE 'Europe/Istanbul') AS closed_in_period
       FROM arac_sofor_atamalari s INNER JOIN araclar a ON a.arac_id = s.arac_id
       WHERE a.org_id = $1 AND ($4 = 'TUMU' OR a.sayac_tipi = $4)
         AND (s.aktif = TRUE OR (s.atanma_tarihi <= ($3::text || ' 23:59:59.999999')::timestamp AT TIME ZONE 'Europe/Istanbul'
              AND (s.teslim_tarihi IS NULL OR s.teslim_tarihi >= ($2::text || ' 00:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul')))`,
      [orgId, baslangic, bugun, havuz]
    ),
    db.query(
      `SELECT y.yakit_id, y.arac_id, y.tarih::text AS tarih_str, y.litre, y.tutar, y.km, a.sayac_tipi,
              COALESCE(cust.sofor_user_id, uo.user_id) AS operator_id, TRUE AS in_period
       FROM yakitlar y INNER JOIN araclar a ON a.arac_id = y.arac_id
       LEFT JOIN LATERAL (
         SELECT s.sofor_user_id FROM arac_sofor_atamalari s
         WHERE s.arac_id = y.arac_id AND (y.tarih::text || ' 23:59:59')::timestamp AT TIME ZONE 'Europe/Istanbul' >= s.atanma_tarihi
           AND (s.teslim_tarihi IS NULL OR s.teslim_tarihi >= (y.tarih::text || ' 00:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul')
         ORDER BY s.aktif DESC, s.atanma_tarihi DESC, s.atama_id DESC LIMIT 1
       ) cust ON TRUE
       LEFT JOIN users uo ON uo.user_id = y.olusturan_user_id AND uo.org_id = $1 AND (uo.role = 'DRIVER' OR uo.email ILIKE '%@anon.truss.local')
       WHERE a.org_id = $1 AND ($4 = 'TUMU' OR a.sayac_tipi = $4) AND y.tarih >= $2::date AND y.tarih <= $3::date
       UNION ALL
       SELECT ref.yakit_id, ref.arac_id, ref.tarih_str, ref.litre, ref.tutar, ref.km, a.sayac_tipi, NULL::int AS operator_id, FALSE AS in_period
       FROM araclar a CROSS JOIN LATERAL (
         SELECT y2.yakit_id, y2.arac_id, y2.tarih::text AS tarih_str, y2.litre, y2.tutar, y2.km
         FROM yakitlar y2 WHERE y2.arac_id = a.arac_id AND y2.tarih < $2::date AND y2.km IS NOT NULL AND y2.km > 0
         ORDER BY y2.tarih DESC, y2.km DESC, y2.yakit_id DESC LIMIT 1
       ) ref WHERE a.org_id = $1 AND ($4 = 'TUMU' OR a.sayac_tipi = $4)`,
      [orgId, baslangic, bugun, havuz]
    ),
    db.query(
      `SELECT ya.anomali_id, ya.yakit_id, ya.seviye, ya.durum
       FROM yakit_anomalileri ya INNER JOIN yakitlar y ON y.yakit_id = ya.yakit_id INNER JOIN araclar a ON a.arac_id = ya.arac_id
       WHERE ya.org_id = $1 AND a.org_id = $1 AND ($4 = 'TUMU' OR a.sayac_tipi = $4) AND y.tarih >= $2::date AND y.tarih <= $3::date`,
      [orgId, baslangic, bugun, havuz]
    ),
    db.query(
      `SELECT ie.is_emri_id, ie.kategori, COALESCE(cust.sofor_user_id, uo.user_id) AS operator_id
       FROM is_emirleri ie INNER JOIN araclar a ON a.arac_id = ie.arac_id
       LEFT JOIN LATERAL (
         SELECT s.sofor_user_id FROM arac_sofor_atamalari s
         WHERE s.arac_id = ie.arac_id AND ie.olusturma_tarihi >= s.atanma_tarihi AND (s.teslim_tarihi IS NULL OR s.teslim_tarihi >= ie.olusturma_tarihi)
         ORDER BY s.aktif DESC, s.atanma_tarihi DESC, s.atama_id DESC LIMIT 1
       ) cust ON TRUE
       LEFT JOIN users uo ON uo.user_id = ie.acan_user_id AND uo.org_id = $1 AND (uo.role = 'DRIVER' OR uo.email ILIKE '%@anon.truss.local')
       WHERE ie.org_id = $1 AND a.org_id = $1 AND ($4 = 'TUMU' OR a.sayac_tipi = $4) AND ie.durum <> 'iptal'
         AND ie.olusturma_tarihi >= ($2::text || ' 00:00:00')::timestamp AT TIME ZONE 'Europe/Istanbul'
         AND ie.olusturma_tarihi <= ($3::text || ' 23:59:59.999999')::timestamp AT TIME ZONE 'Europe/Istanbul'`,
      [orgId, baslangic, bugun, havuz]
    ),
  ]);

  const periodAtamaIds = asgRes.rows.filter((r) => r.in_period).map((r) => Number(r.atama_id));
  const inspRes = await db.query(
    `SELECT zm.muayene_id, zm.atama_id, zm.muayene_tipi, zm.genel_sonuc, COALESCE(zm.sofor_user_id, s.sofor_user_id) AS operator_id
     FROM zimmet_muayeneleri zm INNER JOIN araclar a ON a.arac_id = zm.arac_id LEFT JOIN arac_sofor_atamalari s ON s.atama_id = zm.atama_id
     WHERE zm.org_id = $1 AND a.org_id = $1 AND ($4 = 'TUMU' OR a.sayac_tipi = $4) AND zm.muayene_tarihi <= $3::date
       AND (zm.muayene_tarihi >= $2::date OR zm.atama_id = ANY($5::int[]))`,
    [orgId, baslangic, bugun, havuz, periodAtamaIds]
  );

  const vehicleMap = new Map(vehRes.rows.map((v) => [Number(v.arac_id), v]));
  const allIntervals = computeVehicleFuelIntervals(fuelRes.rows, vehicleMap, baslangic);
  const fillsByOp = new Map(), intervalsByOp = new Map(), anomsByOp = new Map(), fuelOpMap = new Map();
  const asgByOp = new Map(), inspByOp = new Map(), wosByOp = new Map();

  for (const r of fuelRes.rows) {
    if (!r.in_period) continue;
    fuelOpMap.set(Number(r.yakit_id), r.operator_id != null ? Number(r.operator_id) : null);
    pushMap(fillsByOp, r.operator_id, { yakitId: Number(r.yakit_id), sayacTipi: r.sayac_tipi === 'SMH' ? 'SMH' : 'KM', litre: Number(r.litre), tutar: Number(r.tutar) });
  }
  for (const iv of allIntervals) pushMap(intervalsByOp, iv.operatorId, iv);
  for (const a of anomRes.rows) pushMap(anomsByOp, fuelOpMap.get(Number(a.yakit_id)), a);
  for (const s of asgRes.rows) pushMap(asgByOp, s.sofor_user_id, s);
  for (const m of inspRes.rows) pushMap(inspByOp, m.operator_id, m);
  for (const w of woRes.rows) pushMap(wosByOp, w.operator_id, w);

  const operators = opRes.rows.map((u) => {
    const masked = maskKvkkUser(u.user_id, u.ad_soyad, u.email), uid = masked.userId;
    const opAsgs = asgByOp.get(uid) || [], periodAsgs = opAsgs.filter((s) => s.in_period);
    const activePlates = [...new Set(opAsgs.filter((s) => s.aktif && s.acik_mi && !s.arsivlendi_mi).map((s) => s.plaka))];
    const expectedInspections = periodAsgs.reduce((sum, s) => sum + 1 + (s.closed_in_period ? 1 : 0), 0);
    const opInsps = (inspByOp.get(uid) || []).filter((m) => m.muayene_tipi === 'TESLIM_ALMA' || m.muayene_tipi === 'TESLIM_ETME');
    const opWos = wosByOp.get(uid) || [];
    return computeOperatorScoreRow({
      userId: uid, name: masked.name, email: String(u.email || '').trim(), kvkkAnonymized: masked.kvkkAnonymized,
      aktifMi: Boolean(u.aktif_mi), activePlates, assignmentCount: periodAsgs.length,
      fills: fillsByOp.get(uid) || [], intervals: intervalsByOp.get(uid) || [], anomalies: anomsByOp.get(uid) || [],
      expectedInspections, completedInspections: opInsps.length,
      reportedDefectInspections: opInsps.filter((m) => m.genel_sonuc === 'KUSURLU' || m.genel_sonuc === 'KRITIK').length,
      damageWoCount: opWos.filter((w) => w.kategori === 'hasar').length, routineWoCount: opWos.filter((w) => w.kategori !== 'hasar').length,
      canFinance,
    });
  }).sort((a, b) => (a.overallScore === null ? 1 : 0) - (b.overallScore === null ? 1 : 0) || (b.overallScore ?? 0) - (a.overallScore ?? 0) || a.userId - b.userId);

  const scored = operators.filter((o) => o.overallScore !== null);
  return {
    periodDays: gun, startDate: baslangic, endDate: bugun, poolFilter: havuz, selfOnly: isDriver, canFinance, financeMasked: !canFinance,
    summary: {
      totalOperators: operators.length, scoredOperators: scored.length,
      expertCount: operators.filter((o) => o.grade === 'UZMAN').length, riskCount: operators.filter((o) => o.grade === 'RISKLI').length,
      averageScore: scored.length > 0 ? Math.round(scored.reduce((s, o) => s + o.overallScore, 0) / scored.length) : null,
      totalActiveAnomalies: operators.reduce((s, o) => s + o.activeAnomalyCount, 0),
      totalIgnoredAnomalies: operators.reduce((s, o) => s + o.ignoredAnomalyCount, 0),
      totalFuelSpendTl: canFinance ? +operators.reduce((s, o) => s + (o.totalFuelSpendTl || 0), 0).toFixed(2) : null,
    },
    operators,
  };
};

module.exports = { buildOperatorScorecardReport, serializeOperatorScorecardCsv };
