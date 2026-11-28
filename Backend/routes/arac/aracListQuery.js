const pool = require('../../db');
const { buildVehicleAccessFilter } = require('../../middlewares/rbacMiddleware.js');
const { bugunTR, gunEkleTR } = require('../../utils/dateUtils');
const { hasFinanceAccess } = require('../../services/docVaultHelpers');

const buildListAraclarSql = (clause, arsivClause, cutoffIdx) => `
  SELECT
    a.*,
    COALESCE(a.kategori, k.ad, 'Otomobil') AS kategori,
    u.telefon,
    u.email_bildirim_aktif,
    u.sms_bildirim_aktif,
    sb.son_bakim_km,
    sb.son_bakim_tarihi,
    GREATEST(
      COALESCE(CASE WHEN a.sayac_tipi = 'SMH' THEN a.guncel_calisma_saati ELSE a.guncel_km END, 0),
      COALESCE(ym.max_km, 0),
      COALESCE(sb.max_bakim_km, 0),
      COALESCE((SELECT MAX(so.sayac_degeri) FROM sayac_okumalari so WHERE so.arac_id = a.arac_id), 0),
      COALESCE((SELECT MAX(zm.sayac_degeri) FROM zimmet_muayeneleri zm WHERE zm.arac_id = a.arac_id), 0)
    )::numeric(12,1) AS guncel_sayac,
    CASE
      WHEN a.sayac_tipi = 'SMH' THEN COALESCE(NULLIF(a.calisma_saati_bakim, 0), 250)
      ELSE COALESCE(NULLIF(a.onerilen_bakim_km, 0), 15000)
    END::numeric(12,1) AS bakim_periyodu,
    COALESCE(ym.son_30_gun_yakit_tutari, 0)::numeric AS son_30_gun_yakit_tutari,
    z.zimmetli_sofor_id,
    z.zimmetli_sofor_ad
  FROM araclar a
  LEFT JOIN users u ON u.user_id = a.kullanici_id
  LEFT JOIN ref_kategoriler k ON k.kategori_id = a.kategori_id
  LEFT JOIN LATERAL (
    SELECT
      MAX(b.km) AS max_bakim_km,
      (ARRAY_AGG(b.km ORDER BY b.tarih DESC, b.km DESC NULLS LAST))[1] AS son_bakim_km,
      (ARRAY_AGG(b.tarih ORDER BY b.tarih DESC, b.km DESC NULLS LAST))[1] AS son_bakim_tarihi
    FROM bakimlar b
    WHERE b.arac_id = a.arac_id
  ) sb ON TRUE
  LEFT JOIN LATERAL (
    SELECT
      MAX(y.km) AS max_km,
      SUM(y.tutar) FILTER (WHERE y.tarih >= $${cutoffIdx}::date) AS son_30_gun_yakit_tutari
    FROM yakitlar y
    WHERE y.arac_id = a.arac_id
  ) ym ON TRUE
  LEFT JOIN LATERAL (
    SELECT
      asa.sofor_user_id AS zimmetli_sofor_id,
      COALESCE(NULLIF(TRIM(zs.ad_soyad), ''), zs.email) AS zimmetli_sofor_ad
    FROM arac_sofor_atamalari asa
    INNER JOIN users zs ON zs.user_id = asa.sofor_user_id
    WHERE asa.arac_id = a.arac_id AND asa.aktif = TRUE
    ORDER BY asa.atanma_tarihi DESC, asa.atama_id DESC
    LIMIT 1
  ) z ON TRUE
  WHERE (${clause}) ${arsivClause}
  ORDER BY a.arac_id DESC
`;

const listAraclar = async (req, res) => {
  const arsivParam = req.query?.arsiv ? String(req.query.arsiv).trim().toLowerCase() : 'aktif';
  if (!['aktif', 'sadece', 'dahil'].includes(arsivParam)) {
    return res.status(400).json({ message: 'Geçersiz arsiv parametresi.' });
  }
  const arsivClause =
    arsivParam === 'aktif' ? 'AND a.arsivlendi_mi = FALSE' : arsivParam === 'sadece' ? 'AND a.arsivlendi_mi = TRUE' : '';
  try {
    const { clause, params } = buildVehicleAccessFilter(req.user);
    const cutoff30 = gunEkleTR(bugunTR(), -30);
    const sql = buildListAraclarSql(clause, arsivClause, params.length + 1);
    const result = await pool.query(sql, [...params, cutoff30]);
    const araclar = hasFinanceAccess(req.user)
      ? result.rows
      : result.rows.map((r) => ({ ...r, son_30_gun_yakit_tutari: null }));
    return res.status(200).json({ message: 'Araçlar listelendi', araclar });
  } catch (err) {
    console.error('Araç Listeleme Hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası' });
  }
};

module.exports = { buildListAraclarSql, listAraclar };
