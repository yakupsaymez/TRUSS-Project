const AppError = require('../utils/AppError');
const withTransaction = require('../utils/withTransaction');
const { serializeCsv } = require('../utils/csvSerializer');
const { resolveReportDateWindow } = require('./raporPeriodHelpers');

const DEFAULT_ACCOUNTING_PLAN = Object.freeze({
  yakit_hesap_kodu: '760.01.001',
  bakim_hesap_kodu: '760.02.001',
  kdv_hesap_kodu: '191.01.020',
  satici_hesap_kodu: '320.01.001',
  sirket_kodu: '1000',
  varsayilan_kdv_orani: 20,
});

const ACCOUNT_CODE_KEYS = ['yakit_hesap_kodu', 'bakim_hesap_kodu', 'kdv_hesap_kodu', 'satici_hesap_kodu', 'sirket_kodu'];
const ALLOWED_KDV_RATES = new Set([0, 1, 10, 20]);
const ALLOWED_SCOPES = new Set(['TUMU', 'YAKIT', 'BAKIM']);
const ALLOWED_PROFILES = new Set(['LOGO_TIGER', 'MIKRO', 'SAP_FI']);
const ACCOUNT_CODE_RE = /^[A-Za-z0-9._-]{2,32}$/;
const FORMULA_PREFIX_RE = /^\s*[=+\-@|\t\r\n]/;

const toCols = (names) => names.map((h) => ({ header: h, key: h, type: 'string' }));
const PROFILE_COLUMNS = Object.freeze({
  LOGO_TIGER: toCols(['FIS_NO', 'FIS_TARIHI', 'HESAP_KODU', 'MASRAF_MERKEZI', 'VARLIK_SINIFI', 'BORC_TUTAR', 'ALACAK_TUTAR', 'PARA_BIRIMI', 'BELGE_ADEDI', 'ACIKLAMA']),
  MIKRO: toCols(['EVRAK_SERI', 'EVRAK_SIRA', 'TARIH', 'MUH_KODU', 'SORUMLULUK_MERKEZI', 'NORMAL_IADE', 'BORC', 'ALACAK', 'DOVIZ_CINSI', 'ACIKLAMA']),
  SAP_FI: toCols(['BUKRS', 'BLDAT', 'BUDAT', 'BLART', 'WAERS', 'BSCHL', 'HKONT', 'KOSTL', 'WRBTR', 'SHKZG', 'SGTXT']),
});

const formatKurusStr = (kurus) => (Number(kurus || 0) / 100).toFixed(2);

function ensureOrgId(rawOrgId) {
  const orgId = Number(rawOrgId);
  if (!Number.isInteger(orgId) || orgId <= 0) {
    throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  }
  return orgId;
}

function validateAccountCode(raw) {
  const s = String(raw ?? '').trim();
  if (FORMULA_PREFIX_RE.test(s) || !ACCOUNT_CODE_RE.test(s)) {
    throw new AppError(422, 'INVALID_ACCOUNT_CODE', 'Muhasebe hesap kodu 2-32 karakter olmalı ve formül öneki içermemelidir.');
  }
  return s;
}

function validateVatRate(raw) {
  const n = Number(raw);
  if (raw === '' || raw === null || raw === undefined || typeof raw === 'boolean' || !Number.isInteger(n) || !ALLOWED_KDV_RATES.has(n)) {
    throw new AppError(422, 'INVALID_VAT_RATE', 'KDV oranı yalnızca 0, 1, 10 veya 20 olabilir.');
  }
  return n;
}

function sanitizeStoredPlan(rawJson) {
  let obj = rawJson;
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj); } catch { obj = null; }
  }
  const merged = { ...DEFAULT_ACCOUNTING_PLAN };
  if (!obj || typeof obj !== 'object') return merged;
  for (const key of ACCOUNT_CODE_KEYS) {
    const val = obj[key];
    if (typeof val === 'string' && !FORMULA_PREFIX_RE.test(val.trim()) && ACCOUNT_CODE_RE.test(val.trim())) {
      merged[key] = val.trim();
    }
  }
  const kdv = Number(obj.varsayilan_kdv_orani);
  if (Number.isInteger(kdv) && ALLOWED_KDV_RATES.has(kdv)) merged.varsayilan_kdv_orani = kdv;
  return merged;
}

async function queryLatestPlan(queryable, orgId) {
  const res = await queryable.query(
    `SELECT detay_json
     FROM denetim_kayitlari
     WHERE org_id = $1
       AND eylem = 'MUHASEBE_PLANI_GUNCELLENDI'
       AND detay_json IS NOT NULL
     ORDER BY olusturma_tarihi DESC, denetim_id DESC
     LIMIT 1`,
    [orgId]
  );
  return sanitizeStoredPlan(res.rows[0]?.detay_json);
}

async function getTenantAccountingPlan(dbPool, orgId) {
  return queryLatestPlan(dbPool, ensureOrgId(orgId));
}

async function updateTenantAccountingPlan(dbPool, actor, input = {}, meta = {}) {
  const orgId = ensureOrgId(actor?.org_id ?? actor?.orgId);
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const patch = {};
  for (const key of ACCOUNT_CODE_KEYS) {
    if (src[key] !== undefined) patch[key] = validateAccountCode(src[key]);
  }
  if (src.varsayilan_kdv_orani !== undefined) {
    patch.varsayilan_kdv_orani = validateVatRate(src.varsayilan_kdv_orani);
  }
  if (Object.keys(patch).length === 0) {
    throw new AppError(422, 'EMPTY_ACCOUNTING_PLAN', 'Güncellenecek en az bir muhasebe hesap planı alanı gönderilmelidir.');
  }

  return withTransaction(async (client) => {
    const lockRes = await client.query('SELECT org_id FROM organizations WHERE org_id = $1 FOR UPDATE', [orgId]);
    if (lockRes.rowCount === 0) throw new AppError(404, 'ORG_NOT_FOUND', 'Organizasyon bulunamadı.');
    const current = await queryLatestPlan(client, orgId);
    const nextPlan = { ...current, ...patch };
    const userId = actor?.user_id ?? actor?.userId ?? actor?.id ?? null;
    const email = actor?.email ? String(actor.email).trim().slice(0, 160) : null;
    const role = actor?.role ? String(actor.role).trim().slice(0, 40) : null;
    await client.query(
      `INSERT INTO denetim_kayitlari (
         org_id, user_id, kullanici_eposta, kullanici_rol,
         eylem, varlik_tipi, varlik_id, ozet, detay_json, ip_adresi
       )
       VALUES ($1, $2, $3, $4, 'MUHASEBE_PLANI_GUNCELLENDI', 'organization', $1, $5, $6::jsonb, $7)`,
      [orgId, userId, email, role, 'Kurumsal muhasebe hesap planı güncellendi.', JSON.stringify(nextPlan), meta.ip_adresi || null]
    );
    return nextPlan;
  }, dbPool);
}

function buildProfileRow(profil, ctx, hesapKodu, borcKurus, alacakKurus) {
  const borc = formatKurusStr(borcKurus);
  const alacak = formatKurusStr(alacakKurus);
  if (profil === 'MIKRO') {
    return { EVRAK_SERI: 'TRS', EVRAK_SIRA: String(ctx.sira), TARIH: ctx.fisTarihi, MUH_KODU: hesapKodu, SORUMLULUK_MERKEZI: ctx.masrafMerkezi, NORMAL_IADE: '0', BORC: borc, ALACAK: alacak, DOVIZ_CINSI: 'TRY', ACIKLAMA: ctx.aciklama };
  }
  if (profil === 'SAP_FI') {
    const isDebit = borcKurus > 0;
    return { BUKRS: ctx.sirketKodu, BLDAT: ctx.fisTarihi, BUDAT: ctx.fisTarihi, BLART: 'KR', WAERS: 'TRY', BSCHL: isDebit ? '40' : '31', HKONT: hesapKodu, KOSTL: ctx.masrafMerkezi, WRBTR: isDebit ? borc : alacak, SHKZG: isDebit ? 'S' : 'H', SGTXT: ctx.aciklama };
  }
  return { FIS_NO: ctx.fisNo, FIS_TARIHI: ctx.fisTarihi, HESAP_KODU: hesapKodu, MASRAF_MERKEZI: ctx.masrafMerkezi, VARLIK_SINIFI: ctx.varlikSinifi, BORC_TUTAR: borc, ALACAK_TUTAR: alacak, PARA_BIRIMI: 'TRY', BELGE_ADEDI: String(ctx.belgeAdedi), ACIKLAMA: ctx.aciklama };
}

async function generateErpJournalCsv(dbPool, actor, query = {}) {
  const orgId = ensureOrgId(actor?.org_id ?? actor?.orgId);
  const win = resolveReportDateWindow(query, { defaultDays: 30 });
  const kapsam = query.kapsam ? String(query.kapsam).trim().toUpperCase() : 'TUMU';
  if (!ALLOWED_SCOPES.has(kapsam)) {
    throw new AppError(422, 'INVALID_ERP_SCOPE', 'Gider kapsamı yalnızca TUMU, YAKIT veya BAKIM olabilir.');
  }
  const profil = query.profil ? String(query.profil).trim().toUpperCase() : 'LOGO_TIGER';
  if (!ALLOWED_PROFILES.has(profil)) {
    throw new AppError(422, 'INVALID_ERP_PROFILE', 'ERP şablon profili yalnızca LOGO_TIGER, MIKRO veya SAP_FI olabilir.');
  }
  const plan = await getTenantAccountingPlan(dbPool, orgId);
  const rawKdv = query.kdvOrani ?? query.kdv_orani;
  const kdvOrani = rawKdv === undefined || rawKdv === null || rawKdv === '' ? plan.varsayilan_kdv_orani : validateVatRate(rawKdv);

  const groupedRes = await dbPool.query(
    `SELECT kalem.gider_turu, kalem.masraf_merkezi, kalem.varlik_sinifi,
            COUNT(*)::int AS belge_adedi, SUM(kalem.tutar_kurus)::bigint AS brut_kurus
     FROM (
       SELECT 'YAKIT'::text AS gider_turu,
              COALESCE(NULLIF(BTRIM(a.son_konum_adi), ''), 'MERKEZ SAHA') AS masraf_merkezi,
              CASE WHEN a.sayac_tipi = 'SMH' THEN 'IS_MAKINESI' ELSE 'ARAC' END AS varlik_sinifi,
              ROUND(y.tutar * 100)::bigint AS tutar_kurus
       FROM yakitlar y JOIN araclar a ON a.arac_id = y.arac_id
       WHERE a.org_id = $1 AND $4::boolean = TRUE AND y.tarih >= $2::date AND y.tarih <= $3::date AND y.tutar > 0
       UNION ALL
       SELECT 'BAKIM'::text AS gider_turu,
              COALESCE(NULLIF(BTRIM(a.son_konum_adi), ''), 'MERKEZ SAHA') AS masraf_merkezi,
              CASE WHEN a.sayac_tipi = 'SMH' THEN 'IS_MAKINESI' ELSE 'ARAC' END AS varlik_sinifi,
              ROUND(b.maliyet * 100)::bigint AS tutar_kurus
       FROM bakimlar b JOIN araclar a ON a.arac_id = b.arac_id
       WHERE a.org_id = $1 AND $5::boolean = TRUE AND b.tarih >= $2::date AND b.tarih <= $3::date AND b.maliyet > 0
     ) kalem
     GROUP BY kalem.gider_turu, kalem.masraf_merkezi, kalem.varlik_sinifi
     ORDER BY kalem.gider_turu DESC, kalem.masraf_merkezi ASC, kalem.varlik_sinifi ASC`,
    [orgId, win.start, win.end, kapsam === 'TUMU' || kapsam === 'YAKIT', kapsam === 'TUMU' || kapsam === 'BAKIM']
  );

  const rows = [];
  let totalDebitKurus = 0;
  let totalCreditKurus = 0;
  const compactEnd = win.end.replace(/-/g, '');

  groupedRes.rows.forEach((grp, idx) => {
    const brutKurus = Number(grp.brut_kurus || 0);
    if (brutKurus <= 0) return;
    const matrahKurus = kdvOrani > 0 ? Math.round((brutKurus * 100) / (100 + kdvOrani)) : brutKurus;
    const kdvKurus = brutKurus - matrahKurus;
    const sira = idx + 1;
    const giderHesap = grp.gider_turu === 'YAKIT' ? plan.yakit_hesap_kodu : plan.bakim_hesap_kodu;
    const turEtiket = grp.gider_turu === 'YAKIT' ? 'Akaryakıt Gideri' : 'Bakım Onarım Gideri';
    const ctx = {
      sira,
      fisNo: `TRS-${compactEnd}-${String(sira).padStart(3, '0')}`,
      fisTarihi: win.end,
      sirketKodu: plan.sirket_kodu,
      masrafMerkezi: grp.masraf_merkezi,
      varlikSinifi: grp.varlik_sinifi,
      belgeAdedi: Number(grp.belge_adedi || 0),
      aciklama: `${win.start}..${win.end} ${turEtiket} (${grp.masraf_merkezi} - ${grp.belge_adedi} belge)`,
    };
    rows.push(buildProfileRow(profil, ctx, giderHesap, matrahKurus, 0));
    if (kdvKurus > 0) rows.push(buildProfileRow(profil, ctx, plan.kdv_hesap_kodu, kdvKurus, 0));
    rows.push(buildProfileRow(profil, ctx, plan.satici_hesap_kodu, 0, brutKurus));
    totalDebitKurus += matrahKurus + kdvKurus;
    totalCreditKurus += brutKurus;
  });

  const csvText = serializeCsv(PROFILE_COLUMNS[profil], rows);
  const fileName = `truss-muhasebe-mahsup-${profil.toLowerCase().replace(/_/g, '-')}-${win.start}_${win.end}.csv`;
  return { csvText, fileName, rowCount: rows.length, balanced: totalDebitKurus === totalCreditKurus, totalDebitKurus, totalCreditKurus };
}

module.exports = { DEFAULT_ACCOUNTING_PLAN, getTenantAccountingPlan, updateTenantAccountingPlan, generateErpJournalCsv };
