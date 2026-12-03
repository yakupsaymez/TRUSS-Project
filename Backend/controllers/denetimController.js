const Joi = require('joi');
const pool = require('../db');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { tarihStr } = require('../utils/dateUtils');

const querySchema = Joi.object({
  eylem: Joi.string().trim().max(60).allow('', null).optional(),
  varlik_tipi: Joi.string().trim().max(40).allow('', null).optional(),
  user_id: Joi.number().integer().positive().optional(),
  kullanici_id: Joi.number().integer().positive().optional(),
  q: Joi.string().trim().max(120).allow('', null).optional(),
  baslangic: Joi.string().trim().max(32).allow('', null).optional(),
  bitis: Joi.string().trim().max(32).allow('', null).optional(),
  limit: Joi.number().integer().min(1).max(200).default(50),
  offset: Joi.number().integer().min(0).default(0),
});

const buildDenetimListQuery = (orgId, value = {}) => {
  const params = [orgId];
  const conditions = ['dk.org_id = $1'];
  if (value.eylem) {
    params.push(value.eylem);
    conditions.push(`dk.eylem = $${params.length}`);
  }
  if (value.varlik_tipi) {
    params.push(value.varlik_tipi);
    conditions.push(`dk.varlik_tipi = $${params.length}`);
  }
  const targetUserId = value.kullanici_id || value.user_id || null;
  if (targetUserId) {
    params.push(targetUserId);
    conditions.push(`dk.user_id = $${params.length}`);
  }
  if (value.q) {
    params.push(`%${value.q}%`);
    const pIdx = `$${params.length}`;
    conditions.push(
      `(dk.ozet ILIKE ${pIdx} OR dk.eylem ILIKE ${pIdx} OR dk.varlik_tipi ILIKE ${pIdx} OR COALESCE(dk.kullanici_eposta, '') ILIKE ${pIdx} OR COALESCE(dk.varlik_id::text, '') ILIKE ${pIdx})`
    );
  }
  if (value.baslangicGun) {
    params.push(value.baslangicGun);
    conditions.push(`dk.olusturma_tarihi >= ($${params.length}::timestamp AT TIME ZONE 'Europe/Istanbul')`);
  }
  if (value.bitisGun) {
    params.push(value.bitisGun);
    conditions.push(`dk.olusturma_tarihi < (($${params.length}::timestamp + INTERVAL '1 day') AT TIME ZONE 'Europe/Istanbul')`);
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const limit = Number(value.limit || 50);
  const offset = Number(value.offset || 0);
  const limitIdx = params.length + 1;
  const offsetIdx = params.length + 2;
  const listSql = `SELECT dk.*, (SELECT u.ad_soyad FROM users u WHERE u.user_id = dk.user_id) AS kullanici_ad_soyad
    FROM denetim_kayitlari dk
    ${whereClause}
    ORDER BY dk.olusturma_tarihi DESC, dk.denetim_id DESC
    LIMIT $${limitIdx} OFFSET $${offsetIdx}`;
  const countSql = `SELECT COUNT(*)::int AS toplam FROM denetim_kayitlari dk ${whereClause}`;
  return { listSql, listParams: [...params, limit, offset], countSql, countParams: params };
};

// GET /api/denetim-kayitlari — Yalnız SYSTEM_ADMIN ve org_id = actor.org_id (ADR-13 / ADD-22)
const getDenetimKayitlari = async (req, res) => {
  if (req.user?.role !== 'SYSTEM_ADMIN') {
    return res.status(403).json({
      code: 'FORBIDDEN_ROLE',
      message: 'Denetim kayıtlarına yalnızca Sistem Yöneticisi erişebilir.',
    });
  }
  if (!req.user?.org_id) {
    return res.status(403).json({
      code: 'FORBIDDEN_ORG_REQUIRED',
      message: 'Organizasyon bilgisi bulunamadı.',
    });
  }

  const { error, value } = querySchema.validate(req.query || {}, { convert: true, stripUnknown: true });
  if (error) {
    return res.status(400).json({ message: formatJoiError(error) });
  }

  const baslangicGun = value.baslangic ? tarihStr(value.baslangic) : null;
  if (value.baslangic && !baslangicGun) {
    return res.status(400).json({ code: 'INVALID_DATE', message: 'Geçersiz başlangıç tarihi formatı.' });
  }
  const bitisGun = value.bitis ? tarihStr(value.bitis) : null;
  if (value.bitis && !bitisGun) {
    return res.status(400).json({ code: 'INVALID_DATE', message: 'Geçersiz bitiş tarihi formatı.' });
  }
  if (baslangicGun && bitisGun && baslangicGun > bitisGun) {
    return res.status(422).json({ code: 'INVALID_DATE_RANGE', message: 'Başlangıç tarihi bitiş tarihinden büyük olamaz.' });
  }

  try {
    const built = buildDenetimListQuery(req.user.org_id, { ...value, baslangicGun, bitisGun });
    const [listRes, countRes, actionsRes] = await Promise.all([
      pool.query(built.listSql, built.listParams),
      pool.query(built.countSql, built.countParams),
      pool.query(
        `SELECT DISTINCT dk.eylem FROM denetim_kayitlari dk WHERE dk.org_id = $1 ORDER BY dk.eylem ASC LIMIT 100`,
        [req.user.org_id]
      ),
    ]);

    const toplam = countRes.rows[0]?.toplam || 0;
    res.setHeader('X-Total-Count', String(toplam));
    return res.status(200).json({
      kayitlar: listRes.rows,
      eylemler: actionsRes.rows.map((r) => r.eylem),
      toplam,
      limit: value.limit,
      offset: value.offset,
    });
  } catch (err) {
    console.error('Denetim kayıtları listeleme hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası' });
  }
};

module.exports = { getDenetimKayitlari, buildDenetimListQuery };
