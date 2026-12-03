const pool = require('../db');
const Joi = require('joi');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const withTransaction = require('../utils/withTransaction');
const { mapPgErrorToAppError } = require('../middlewares/errorHandler');
const { createBakimTx, updateBakimTx, deleteBakimTx } = require('../services/bakimWriteService');
const { logAuditEvent } = require('../services/auditService');
const { vaultKeyJoiField } = require('../utils/docVaultSchema');
const { hasFinanceAccess } = require('../services/docVaultService');

const bakimBaseFields = {
  bakim_tipi: Joi.string().trim().min(1).max(150).optional(),
  bakim_turu: Joi.string().trim().min(1).max(150).optional(),
  servis_adi: Joi.string().trim().max(120).allow('', null).optional(),
  tarih: Joi.alternatives().try(Joi.string().trim().min(1).max(64), Joi.date().options({ convert: false })).optional(),
  km: Joi.number().precision(1).min(0).max(99999999999.9).optional(),
  sayac: Joi.number().precision(1).min(0).max(99999999999.9).optional(),
  maliyet: Joi.number().min(0).max(9999999999.99).allow(null).optional(),
  tutar: Joi.number().min(0).max(9999999999.99).allow(null).optional(),
  notlar: Joi.string().max(2000).allow('', null).optional(),
  aciklama: Joi.string().max(2000).allow('', null).optional(),
  sifirla_parcalar: Joi.alternatives()
    .try(Joi.boolean(), Joi.array().items(Joi.number().integer().positive()).max(100))
    .optional(),
  fatura_no: Joi.string().trim().max(80).allow('', null).optional(),
  belge_anahtari: vaultKeyJoiField.allow('', null).optional(),
};

const sendJoiError = (res, error) => {
  const detail = error.details[0];
  if (detail?.type === 'belge.presigned') {
    return res.status(400).json({ code: 'PRESIGNED_URL_FORBIDDEN', message: detail.message });
  }
  return res.status(400).json({ message: formatJoiError(error) });
};

const maskBakimRow = (user, r) =>
  hasFinanceAccess(user) ? r : { ...r, maliyet: null, fatura_no: null };

const maskBakimRows = (user, rows) =>
  hasFinanceAccess(user) ? rows : rows.map((r) => maskBakimRow(user, r));

const bakimCreateSchema = Joi.object({
  ...bakimBaseFields,
  arac_id: Joi.number().integer().positive().required(),
});

const bakimUpdateSchema = Joi.object({
  ...bakimBaseFields,
  arac_id: Joi.number().integer().positive().allow(null, '').optional(),
});

const handleWriteError = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  const pgMapped = mapPgErrorToAppError(err);
  if (pgMapped) return res.status(pgMapped.statusCode).json(pgMapped.toBody());
  console.error(`${label} hatası:`, err);
  return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
};

const { tarihStr, bugunTR } = require('../utils/dateUtils');

const normalizeBakimInput = (val) => ({
  ...val,
  bakim_tipi: val.bakim_tipi || val.bakim_turu,
  tarih: val.tarih || bugunTR(),
  km: val.km !== undefined ? val.km : val.sayac,
  maliyet: val.maliyet !== undefined ? val.maliyet : val.tutar,
});

const bakimListQuerySchema = Joi.object({
  limit: Joi.number().integer().min(1).max(1000).default(250),
  offset: Joi.number().integer().min(0).default(0),
  arac_id: Joi.number().integer().positive().optional(),
  baslangic: Joi.string().trim().pattern(/^\d{4}-\d{2}-\d{2}$/).optional(),
  bitis: Joi.string().trim().pattern(/^\d{4}-\d{2}-\d{2}$/).optional(),
  with_meta: Joi.alternatives().try(Joi.boolean(), Joi.string().valid('0', '1', 'true', 'false')).optional(),
});

// KULLANICININ ERİŞEBİLDİĞİ TÜM BAKIMLARI LİSTELE (RBAC + Sayfalama + Tarih/Araç Filtreli)
const getAllBakimlar = async (req, res) => {
  const { error, value } = bakimListQuerySchema.validate(req.query || {}, { convert: true, stripUnknown: true });
  if (error) return res.status(400).json({ code: 'INVALID_QUERY_PARAMS', message: formatJoiError(error) });

  const start = value.baslangic ? tarihStr(value.baslangic) : null;
  const end = value.bitis ? tarihStr(value.bitis) : null;
  if ((value.baslangic && !start) || (value.bitis && !end)) {
    return res.status(400).json({ code: 'INVALID_DATE', message: 'Geçersiz tarih filtresi (YYYY-MM-DD beklenir).' });
  }
  if (start && end && start > end) {
    return res.status(422).json({ code: 'INVALID_DATE_RANGE', message: 'Başlangıç tarihi bitiş tarihinden büyük olamaz.' });
  }

  try {
    const access = buildVehicleAccessFilter(req.user, 1);
    const params = [...access.params];
    const conds = [`(${access.clause})`];
    if (value.arac_id) { params.push(value.arac_id); conds.push(`b.arac_id = $${params.length}`); }
    if (start) { params.push(start); conds.push(`b.tarih >= $${params.length}::date`); }
    if (end) { params.push(end); conds.push(`b.tarih <= $${params.length}::date`); }
    const whereSql = conds.join(' AND ');

    const [countRes, result] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS toplam FROM bakimlar b INNER JOIN araclar a ON a.arac_id = b.arac_id WHERE ${whereSql}`,
        params
      ),
      pool.query(
        `SELECT b.*, ou.ad_soyad AS olusturan_ad, a.plaka, a.marka, a.model, a.sayac_tipi
         FROM bakimlar b
         INNER JOIN araclar a ON a.arac_id = b.arac_id
         LEFT JOIN users ou ON ou.user_id = b.olusturan_user_id
         WHERE ${whereSql}
         ORDER BY b.tarih DESC, b.bakim_id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, value.limit, value.offset]
      ),
    ]);

    const toplam = Number(countRes.rows[0]?.toplam || 0);
    const kayitlar = maskBakimRows(req.user, result.rows);
    res.setHeader('X-Total-Count', String(toplam));
    const withMeta = value.with_meta === true || value.with_meta === '1' || String(value.with_meta).toLowerCase() === 'true';
    if (withMeta) {
      return res.status(200).json({ kayitlar, bakimlar: kayitlar, toplam, limit: value.limit, offset: value.offset });
    }
    return res.status(200).json(kayitlar);
  } catch (err) {
    console.error('Bakım listeleme hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası' });
  }
};

// BELİRLİ ARACIN TÜM BAKIMLARINI LİSTELE (RBAC Filtreli)
const getBakimlarByArac = async (req, res) => {
  const aracId = Number(req.params.arac_id);
  if (!Number.isInteger(aracId) || aracId <= 0) {
    return res.status(400).json({ message: 'Geçersiz araç kimliği.' });
  }

  try {
    const { clause, params } = buildVehicleAccessFilter(req.user, 2);
    const sahiplik = await pool.query(
      `SELECT a.arac_id FROM araclar a WHERE a.arac_id = $1 AND (${clause})`,
      [aracId, ...params]
    );
    if (sahiplik.rowCount === 0) {
      return res.status(403).json({ message: 'Bu araca erişim yetkiniz yoktur.' });
    }

    const result = await pool.query(
      `SELECT b.*, ou.ad_soyad AS olusturan_ad, a.plaka, a.marka, a.model, a.sayac_tipi
       FROM bakimlar b
       INNER JOIN araclar a ON a.arac_id = b.arac_id
       LEFT JOIN users ou ON ou.user_id = b.olusturan_user_id
       WHERE b.arac_id = $1 AND (${clause})
       ORDER BY b.tarih DESC, b.bakim_id DESC`,
      [aracId, ...params]
    );
    return res.status(200).json({ message: 'Bakım kayıtları listelendi.', bakimlar: maskBakimRows(req.user, result.rows) });
  } catch (err) {
    console.error('Araç bakımları listeleme hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
  }
};

// YENİ BAKIM KAYDI EKLE
const createBakim = async (req, res) => {
  const { error, value } = bakimCreateSchema.validate(req.body || {}, { convert: true, stripUnknown: true });
  if (error) return sendJoiError(res, error);
  const norm = normalizeBakimInput(value);
  if (!norm.bakim_tipi) return res.status(400).json({ message: 'Bakım türü zorunludur.' });
  if (norm.km === undefined || norm.km === null) return res.status(400).json({ message: 'Sayaç değeri zorunludur.' });

  try {
    const out = await withTransaction((client) => createBakimTx(client, req.user, norm));
    if (out.auditCtx) await logAuditEvent(req, out.auditCtx);
    const masked = maskBakimRow(req.user, out.row);
    return res.status(201).json({
      id: out.row.bakim_id,
      bakim_id: out.row.bakim_id,
      sifirlanan_parca_sayisi: out.resetCount || 0,
      message: 'Bakım kaydı eklendi.',
      bakim: { ...masked, id: out.row.bakim_id },
    });
  } catch (err) {
    return handleWriteError(res, err, 'Bakım ekleme');
  }
};

// BELİRLİ BAKIM KAYDINI GÜNCELLE
const updateBakim = async (req, res) => {
  const bakimId = Number(req.params.bakim_id);
  if (!Number.isInteger(bakimId) || bakimId <= 0) {
    return res.status(400).json({ message: 'Geçersiz bakım kimliği.' });
  }
  const { error, value } = bakimUpdateSchema.validate(req.body || {}, { convert: true, stripUnknown: true });
  if (error) return sendJoiError(res, error);
  const norm = normalizeBakimInput(value);
  if (!norm.bakim_tipi) return res.status(400).json({ message: 'Bakım türü zorunludur.' });
  if (norm.km === undefined || norm.km === null) return res.status(400).json({ message: 'Sayaç değeri zorunludur.' });

  try {
    const out = await withTransaction((client) => updateBakimTx(client, req.user, { ...norm, bakimId }));
    if (out.auditCtx) await logAuditEvent(req, out.auditCtx);
    const masked = maskBakimRow(req.user, out.row);
    return res.status(200).json({
      id: out.row.bakim_id,
      bakim_id: out.row.bakim_id,
      sifirlanan_parca_sayisi: out.resetCount || 0,
      message: 'Bakım kaydı güncellendi.',
      bakim: { ...masked, id: out.row.bakim_id },
    });
  } catch (err) {
    return handleWriteError(res, err, 'Bakım güncelleme');
  }
};

// BELİRLİ BAKIM KAYDINI SİL
const deleteBakim = async (req, res) => {
  const bakimId = Number(req.params.bakim_id);
  if (!Number.isInteger(bakimId) || bakimId <= 0) {
    return res.status(400).json({ message: 'Geçersiz bakım kimliği.' });
  }

  try {
    const out = await withTransaction((client) => deleteBakimTx(client, req.user, { bakimId }));
    await logAuditEvent(req, out.auditCtx);
    return res.status(200).json({ message: 'Bakım kaydı silindi.' });
  } catch (err) {
    return handleWriteError(res, err, 'Bakım silme');
  }
};

module.exports = { getAllBakimlar, getBakimlarByArac, createBakim, updateBakim, deleteBakim };
