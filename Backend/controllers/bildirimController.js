const Joi = require('joi');
const pool = require('../db');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { hasFinanceAccess } = require('../services/notificationService');
const { buildActionCenterData } = require('../services/actionCenterService');

const VISIBLE_COND = "COALESCE((meta_json->>'uygulama_gizli')::boolean, FALSE) = FALSE";
const VISIBLE_COND_B = "COALESCE((b.meta_json->>'uygulama_gizli')::boolean, FALSE) = FALSE";

const getBildirimler = async (req, res) => {
  if (!req.user?.org_id) {
    return res.status(403).json({ code: 'FORBIDDEN_ORG_REQUIRED', message: 'Organizasyon bilgisi bulunamadı.' });
  }
  const schema = Joi.object({
    limit: Joi.number().integer().min(1).max(100).default(30),
    offset: Joi.number().integer().min(0).default(0),
    sadece_okunmamis: Joi.boolean().truthy('true', '1').falsy('false', '0').default(false),
    kategori: Joi.string().valid('belge', 'bakim', 'parca', 'maliyet_ozeti', 'sistem').optional(),
  });

  const { error, value } = schema.validate(req.query);
  if (error) return res.status(400).json({ message: formatJoiError(error) });

  try {
    const finansYetkisi = hasFinanceAccess(req.user);
    const conditions = ['b.user_id = $1', 'COALESCE(b.org_id, $2) = $2', VISIBLE_COND_B];
    const params = [req.user.user_id, req.user.org_id];
    if (!finansYetkisi) conditions.push("b.kategori <> 'maliyet_ozeti'");
    if (value.sadece_okunmamis) conditions.push('b.okundu_mu = FALSE');
    if (value.kategori) {
      params.push(value.kategori);
      conditions.push(`b.kategori = $${params.length}`);
    }

    const whereClause = conditions.join(' AND ');
    const listParams = [...params, value.limit, value.offset];
    const unreadFinance = finansYetkisi ? '' : " AND kategori <> 'maliyet_ozeti'";

    const [listRes, countRes, unreadRes] = await Promise.all([
      pool.query(
        `SELECT b.*, a.plaka
         FROM bildirim_olaylari b
         LEFT JOIN araclar a ON a.arac_id = b.arac_id
         WHERE ${whereClause}
         ORDER BY b.okundu_mu ASC, b.olusturma_tarihi DESC, b.bildirim_id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        listParams
      ),
      pool.query(`SELECT COUNT(*)::int AS toplam FROM bildirim_olaylari b WHERE ${whereClause}`, params),
      pool.query(
        `SELECT COUNT(*)::int AS okunmamis
         FROM bildirim_olaylari
         WHERE user_id = $1 AND COALESCE(org_id, $2) = $2 AND okundu_mu = FALSE AND ${VISIBLE_COND}${unreadFinance}`,
        [req.user.user_id, req.user.org_id]
      ),
    ]);

    return res.status(200).json({
      bildirimler: listRes.rows,
      okunmamis_sayisi: unreadRes.rows[0]?.okunmamis || 0,
      toplam: countRes.rows[0]?.toplam || 0,
    });
  } catch (err) {
    console.error('Bildirim listeleme hatası:', err);
    return res.status(500).json({ message: 'Bildirimler alınamadı' });
  }
};

const markBildirimOkundu = async (req, res) => {
  if (!req.user?.org_id) {
    return res.status(403).json({ code: 'FORBIDDEN_ORG_REQUIRED', message: 'Organizasyon bilgisi bulunamadı.' });
  }
  const paramCheck = Joi.object({ id: Joi.number().integer().positive().required() }).validate(req.params);
  if (paramCheck.error) return res.status(400).json({ message: 'Geçersiz bildirim kimliği.' });

  try {
    const finansYetkisi = hasFinanceAccess(req.user);
    const financeFilter = finansYetkisi ? '' : " AND kategori <> 'maliyet_ozeti'";

    const updateRes = await pool.query(
      `UPDATE bildirim_olaylari
       SET okundu_mu = TRUE, okunma_tarihi = COALESCE(okunma_tarihi, NOW())
       WHERE bildirim_id = $1 AND user_id = $2 AND COALESCE(org_id, $3) = $3 AND ${VISIBLE_COND}${financeFilter}
       RETURNING *`,
      [paramCheck.value.id, req.user.user_id, req.user.org_id]
    );
    if (updateRes.rowCount === 0) {
      return res.status(404).json({ code: 'NOTIFICATION_NOT_FOUND', message: 'Bildirim bulunamadı.' });
    }

    const unreadRes = await pool.query(
      `SELECT COUNT(*)::int AS okunmamis
       FROM bildirim_olaylari
       WHERE user_id = $1 AND COALESCE(org_id, $2) = $2 AND okundu_mu = FALSE AND ${VISIBLE_COND}${financeFilter}`,
      [req.user.user_id, req.user.org_id]
    );
    return res.status(200).json({ bildirim: updateRes.rows[0], okunmamis_sayisi: unreadRes.rows[0]?.okunmamis || 0 });
  } catch (err) {
    console.error('Bildirim okundu işaretleme hatası:', err);
    return res.status(500).json({ message: 'Bildirim güncellenemedi' });
  }
};

const markTumBildirimlerOkundu = async (req, res) => {
  if (!req.user?.org_id) {
    return res.status(403).json({ code: 'FORBIDDEN_ORG_REQUIRED', message: 'Organizasyon bilgisi bulunamadı.' });
  }
  try {
    const finansYetkisi = hasFinanceAccess(req.user);
    const financeFilter = finansYetkisi ? '' : " AND kategori <> 'maliyet_ozeti'";

    const result = await pool.query(
      `UPDATE bildirim_olaylari
       SET okundu_mu = TRUE, okunma_tarihi = COALESCE(okunma_tarihi, NOW())
       WHERE user_id = $1 AND COALESCE(org_id, $2) = $2 AND okundu_mu = FALSE AND ${VISIBLE_COND}${financeFilter}`,
      [req.user.user_id, req.user.org_id]
    );
    return res.status(200).json({
      message: 'Tüm bildirimler okundu olarak işaretlendi.',
      guncellenen_sayisi: result.rowCount || 0,
      okunmamis_sayisi: 0,
    });
  } catch (err) {
    console.error('Toplu bildirim okundu hatası:', err);
    return res.status(500).json({ message: 'Bildirimler güncellenemedi' });
  }
};

const getAksiyonMerkezi = async (req, res) => {
  try {
    const data = await buildActionCenterData(pool, req.user, new Date());
    return res.status(200).json(data);
  } catch (err) {
    if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
    console.error('Aksiyon merkezi hatası:', err);
    return res.status(500).json({ message: 'Aksiyon merkezi verileri alınamadı' });
  }
};

module.exports = {
  getBildirimler,
  markBildirimOkundu,
  markTumBildirimlerOkundu,
  getAksiyonMerkezi,
};
