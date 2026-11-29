const pool = require('../db');
const AppError = require('../utils/AppError');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { bugunTR, ayAraligiTR } = require('../utils/dateUtils');
const { parseArsivDahil, safePct, resolveReportDateWindow } = require('./raporPeriodHelpers');

const MAX_BUDGET_AMOUNT = 999999999.99;
const buildBudgetMtdQuery = (clause, arsivSql, sIdx, eIdx) => `
  SELECT
    ROUND(COALESCE(SUM(ya.s), 0), 2)::numeric AS yakit_gerceklesen,
    ROUND(COALESCE(SUM(ba.s), 0), 2)::numeric AS bakim_gerceklesen
  FROM araclar a
  LEFT JOIN LATERAL (
    SELECT SUM(y.tutar) AS s FROM yakitlar y
    WHERE y.arac_id = a.arac_id AND y.tarih >= $${sIdx}::date AND y.tarih <= $${eIdx}::date
  ) ya ON TRUE
  LEFT JOIN LATERAL (
    SELECT SUM(b.maliyet) AS s FROM bakimlar b
    WHERE b.arac_id = a.arac_id AND b.tarih >= $${sIdx}::date AND b.tarih <= $${eIdx}::date
  ) ba ON TRUE
  WHERE (${clause}) ${arsivSql}
`;
const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

const parseBudgetAmount = (raw, fieldName) => {
  if (raw === undefined || raw === null || raw === '' || typeof raw === 'boolean' || typeof raw === 'object') {
    throw new AppError(422, 'INVALID_BUDGET_AMOUNT', `${fieldName} geçerli bir sayısal tutar olmalıdır.`);
  }
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(n) || n < 0 || n > MAX_BUDGET_AMOUNT) {
    throw new AppError(
      422,
      'INVALID_BUDGET_AMOUNT',
      `${fieldName} 0 ile 999.999.999,99 arasında geçerli bir sayı olmalıdır.`
    );
  }
  return round2(n);
};

const validateBudgetInput = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(422, 'INVALID_BUDGET_AMOUNT', 'Bütçe verisi geçersiz.');
  }
  const aylik_yakit_butcesi = parseBudgetAmount(input.aylik_yakit_butcesi, 'Aylık yakıt bütçesi');
  const aylik_bakim_butcesi = parseBudgetAmount(input.aylik_bakim_butcesi, 'Aylık bakım bütçesi');
  return { aylik_yakit_butcesi, aylik_bakim_butcesi };
};

const resolveActorOrgId = async (db, actor) => {
  const direct = Number(actor?.org_id);
  if (Number.isInteger(direct) && direct > 0) return direct;
  if (!actor?.user_id) return null;
  const userRes = await db.query('SELECT org_id FROM users WHERE user_id = $1 LIMIT 1', [actor.user_id]);
  const resolved = Number(userRes.rows[0]?.org_id);
  return Number.isInteger(resolved) && resolved > 0 ? resolved : null;
};

const buildBudgetRow = (ay, yakit, bakim, yakitButce, bakimButce) => {
  const toplamButce = round2(yakitButce + bakimButce);
  const yGerc = round2(Number(yakit) || 0);
  const bGerc = round2(Number(bakim) || 0);
  const toplam = round2(yGerc + bGerc);
  const kullanim = safePct(toplam, toplamButce);
  const asim = toplamButce > 0 && toplam > toplamButce;
  const durum = toplamButce <= 0 ? 'TANIMSIZ' : asim ? 'ASIM' : toplam / toplamButce >= 0.8 ? 'RISK' : 'NORMAL';
  return {
    ay,
    yakit_butce: yakitButce,
    bakim_butce: bakimButce,
    toplam_butce: toplamButce,
    yakit_gerceklesen: yGerc,
    bakim_gerceklesen: bGerc,
    toplam_gerceklesen: toplam,
    kalan_butce: round2(toplamButce - toplam),
    kullanim_yuzdesi: kullanim,
    yakit_kullanim_yuzdesi: safePct(yGerc, yakitButce),
    bakim_kullanim_yuzdesi: safePct(bGerc, bakimButce),
    durum,
    asim,
  };
};

const getButceAnaliziQuery = async (db, actor, queryParams = {}, queryTrendFn = null) => {
  const arsivDahil = parseArsivDahil(queryParams?.arsiv_dahil);
  const orgId = await resolveActorOrgId(db, actor);
  if (!orgId) throw new AppError(403, 'ORG_REQUIRED', 'Organizasyon kapsamı doğrulanamadı.');

  const orgRes = await db.query(
    'SELECT org_id, unvan, aylik_yakit_butcesi, aylik_bakim_butcesi FROM organizations WHERE org_id = $1 LIMIT 1',
    [orgId]
  );
  if (orgRes.rowCount === 0) throw new AppError(404, 'ORG_NOT_FOUND', 'Organizasyon bulunamadı.');

  const yakitButce = round2(Number(orgRes.rows[0].aylik_yakit_butcesi ?? 0));
  const bakimButce = round2(Number(orgRes.rows[0].aylik_bakim_butcesi ?? 0));
  const toplamButce = round2(yakitButce + bakimButce);

  const bugun = bugunTR();
  let winStart = `${bugun.slice(0, 7)}-01`;
  let winEnd = bugun;
  let ayKey = bugun.slice(0, 7);
  let customWindow = false;

  if (queryParams?.ay !== undefined && queryParams?.ay !== null && queryParams?.ay !== '') {
    const ayWin = ayAraligiTR(queryParams.ay);
    if (!ayWin) throw new AppError(422, 'INVALID_DATE_RANGE', 'Geçersiz ay parametresi (YYYY-MM beklenir).');
    winStart = ayWin.start;
    winEnd = ayWin.end;
    ayKey = ayWin.ay;
    customWindow = true;
  } else if (
    queryParams?.baslangic !== undefined ||
    queryParams?.bitis !== undefined ||
    queryParams?.donem !== undefined ||
    queryParams?.donem_gun !== undefined ||
    queryParams?.ay_sayisi !== undefined
  ) {
    const resolved = resolveReportDateWindow(queryParams, { defaultDays: null });
    if (resolved.hasDateFilter) {
      winStart = resolved.start;
      winEnd = resolved.end;
      ayKey = winStart.slice(0, 7);
      customWindow = true;
    }
  }

  const scopedActor = { ...actor, org_id: orgId };
  const { clause, params } = buildVehicleAccessFilter(scopedActor, 1);
  const arsivSql = arsivDahil ? '' : 'AND a.arsivlendi_mi = FALSE';
  const sIdx = params.length + 1;
  const eIdx = sIdx + 1;

  const mtdRes = await db.query(
    buildBudgetMtdQuery(clause, arsivSql, sIdx, eIdx),
    [...params, winStart, winEnd]
  );
  const mtdRow = mtdRes.rows[0] || {};
  const mevcutAy = {
    ...buildBudgetRow(ayKey, mtdRow.yakit_gerceklesen, mtdRow.bakim_gerceklesen, yakitButce, bakimButce),
    baslangic: winStart,
    bitis: winEnd,
  };

  let aylikSerisi = [mevcutAy];
  if (typeof queryTrendFn === 'function') {
    const trendOpts = customWindow ? { arsivDahil, baslangic: winStart, bitis: winEnd } : { arsivDahil };
    const trendRows = await queryTrendFn(scopedActor, trendOpts, db);
    aylikSerisi = trendRows.map((r) => buildBudgetRow(r.ay, r.toplam_yakit, r.toplam_bakim, yakitButce, bakimButce));
  }

  return {
    butce: {
      org_id: orgId,
      aylik_yakit_butcesi: yakitButce,
      aylik_bakim_butcesi: bakimButce,
      toplam_butce: toplamButce,
      tanimli_mi: toplamButce > 0,
    },
    mevcut_ay: mevcutAy,
    aylik_serisi: aylikSerisi,
  };
};

const updateOrgBudgetTx = async (client, actor, input, meta = {}, queryTrendFn = null) => {
  const { aylik_yakit_butcesi, aylik_bakim_butcesi } = validateBudgetInput(input);
  const orgId = await resolveActorOrgId(client, actor);
  if (!orgId) throw new AppError(403, 'ORG_REQUIRED', 'Organizasyon kapsamı doğrulanamadı.');

  const lockRes = await client.query(
    `SELECT org_id, unvan, aylik_yakit_butcesi, aylik_bakim_butcesi
     FROM organizations
     WHERE org_id = $1
     FOR UPDATE`,
    [orgId]
  );
  if (lockRes.rowCount === 0) throw new AppError(404, 'ORG_NOT_FOUND', 'Organizasyon bulunamadı.');

  const prevYakit = round2(Number(lockRes.rows[0].aylik_yakit_butcesi ?? 0));
  const prevBakim = round2(Number(lockRes.rows[0].aylik_bakim_butcesi ?? 0));

  const updRes = await client.query(
    `UPDATE organizations
     SET aylik_yakit_butcesi = $1::numeric(12,2),
         aylik_bakim_butcesi = $2::numeric(12,2)
     WHERE org_id = $3
     RETURNING org_id, aylik_yakit_butcesi, aylik_bakim_butcesi`,
    [aylik_yakit_butcesi, aylik_bakim_butcesi, orgId]
  );

  const yakit = round2(Number(updRes.rows[0].aylik_yakit_butcesi));
  const bakim = round2(Number(updRes.rows[0].aylik_bakim_butcesi));
  const toplam = round2(yakit + bakim);
  const detay = {
    onceki: { aylik_yakit_butcesi: prevYakit, aylik_bakim_butcesi: prevBakim, toplam_butce: round2(prevYakit + prevBakim) },
    aylik_yakit_butcesi: yakit,
    aylik_bakim_butcesi: bakim,
    toplam_butce: toplam,
  };

  await client.query(
    `INSERT INTO denetim_kayitlari (
       org_id, user_id, kullanici_eposta, kullanici_rol,
       eylem, varlik_tipi, varlik_id, ozet, detay_json, ip_adresi
     )
     VALUES ($1, $2, $3, $4, 'BUTCE_GUNCELLENDI', 'organization', $5, $6, $7::jsonb, $8)`,
    [
      orgId,
      actor?.user_id ?? null,
      actor?.email ? String(actor.email).trim().slice(0, 160) : null,
      actor?.role ? String(actor.role).trim().slice(0, 40) : null,
      orgId,
      `Aylık bütçe hedefleri güncellendi (Yakıt: ${yakit} ₺, Bakım: ${bakim} ₺).`,
      JSON.stringify(detay),
      meta?.ip_adresi ? String(meta.ip_adresi).trim().slice(0, 64) : null,
    ]
  );

  const summary = await getButceAnaliziQuery(client, { ...actor, org_id: orgId }, {}, queryTrendFn);
  return {
    message: 'Aylık bütçe hedefleri güncellendi.',
    ...summary,
  };
};

module.exports = {
  validateBudgetInput,
  buildBudgetMtdQuery,
  getButceAnaliziQuery,
  updateOrgBudgetTx,
  getButceAnalizi: (actor, queryParams, queryTrendFn) => getButceAnaliziQuery(pool, actor, queryParams, queryTrendFn),
};
