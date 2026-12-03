const pool = require('../db');
const Joi = require('joi');
const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const withTransaction = require('../utils/withTransaction');
const { mapPgErrorToAppError } = require('../middlewares/errorHandler');
const { createYakitTx, updateYakitTx, deleteYakitTx } = require('../services/yakitWriteService');
const { evaluateFuelRecordAnomalies } = require('../services/fuelAnomalyService');
const { logAuditEvent } = require('../services/auditService');
const { vaultKeyJoiField } = require('../utils/docVaultSchema');
const { hasFinanceAccess } = require('../services/docVaultService');

const yakitBaseFields = {
  yakit_tipi: Joi.string().trim().max(50).allow('', null).optional(),
  tarih: Joi.alternatives().try(Joi.string().trim().min(1).max(64), Joi.date().options({ convert: false })).required(),
  litre: Joi.number().greater(0).max(99999999.99).required(),
  tutar: Joi.number().greater(0).max(9999999999.99).required(),
  km: Joi.number().precision(1).min(0).max(99999999999.9).allow(null, '').optional(),
  istasyon: Joi.string().trim().max(160).allow('', null).optional(),
  notlar: Joi.string().max(2000).allow('', null).optional(),
  fatura_no: Joi.string().trim().max(80).allow('', null).optional(),
  belge_anahtari: vaultKeyJoiField.allow('', null).optional(),
};

const yakitCreateSchema = Joi.object({ ...yakitBaseFields, arac_id: Joi.number().integer().positive().required() });

const yakitUpdateSchema = Joi.object({
  ...yakitBaseFields,
  tutar: Joi.number().min(0).max(9999999999.99).allow(null, '').optional(),
  arac_id: Joi.number().integer().positive().allow(null, '').optional(),
});

const sendJoiError = (res, error) => {
  const detail = error.details[0];
  if (detail?.type === 'belge.presigned') {
    return res.status(400).json({ code: 'PRESIGNED_URL_FORBIDDEN', message: detail.message });
  }
  return res.status(400).json({ message: formatJoiError(error) });
};

const maskYakitRow = (user, r) =>
  hasFinanceAccess(user) ? r : { ...r, tutar: null, fatura_no: null };

const maskYakitRows = (user, rows) =>
  hasFinanceAccess(user) ? rows : rows.map((r) => maskYakitRow(user, r));

const handleWriteError = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  const pgMapped = mapPgErrorToAppError(err);
  if (pgMapped) return res.status(pgMapped.statusCode).json(pgMapped.toBody());
  console.error(`${label} hatası:`, err);
  return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
};

const evaluateAnomaliesSafe = async (anomalyCtx) => {
  try {
    return await evaluateFuelRecordAnomalies(anomalyCtx.yakitId, { mode: anomalyCtx.mode });
  } catch (anomErr) {
    console.error(`Yakıt anomali değerlendirme hatası (${anomalyCtx.mode}):`, anomErr);
    return [];
  }
};

const { tarihStr } = require('../utils/dateUtils');

const yakitListQuerySchema = Joi.object({
  limit: Joi.number().integer().min(1).max(1000).default(250),
  offset: Joi.number().integer().min(0).default(0),
  arac_id: Joi.number().integer().positive().optional(),
  baslangic: Joi.string().trim().pattern(/^\d{4}-\d{2}-\d{2}$/).optional(),
  bitis: Joi.string().trim().pattern(/^\d{4}-\d{2}-\d{2}$/).optional(),
  with_meta: Joi.alternatives().try(Joi.boolean(), Joi.string().valid('0', '1', 'true', 'false')).optional(),
});

// KULLANICININ ERİŞEBİLDİĞİ TÜM YAKIT KAYITLARINI LİSTELE (RBAC + Sayfalama + Tarih/Araç Filtreli)
const getAllYakitlar = async (req, res) => {
  const { error, value } = yakitListQuerySchema.validate(req.query || {}, { convert: true, stripUnknown: true });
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
    if (value.arac_id) { params.push(value.arac_id); conds.push(`y.arac_id = $${params.length}`); }
    if (start) { params.push(start); conds.push(`y.tarih >= $${params.length}::date`); }
    if (end) { params.push(end); conds.push(`y.tarih <= $${params.length}::date`); }
    const whereSql = conds.join(' AND ');

    const [countRes, result] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS toplam FROM yakitlar y INNER JOIN araclar a ON a.arac_id = y.arac_id WHERE ${whereSql}`,
        params
      ),
      pool.query(
        `SELECT y.*, ou.ad_soyad AS olusturan_ad, a.plaka, a.marka, a.model, a.sayac_tipi
         FROM yakitlar y
         INNER JOIN araclar a ON a.arac_id = y.arac_id
         LEFT JOIN users ou ON ou.user_id = y.olusturan_user_id
         WHERE ${whereSql}
         ORDER BY y.tarih DESC, y.yakit_id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, value.limit, value.offset]
      ),
    ]);

    const toplam = Number(countRes.rows[0]?.toplam || 0);
    const kayitlar = maskYakitRows(req.user, result.rows);
    res.setHeader('X-Total-Count', String(toplam));
    const withMeta = value.with_meta === true || value.with_meta === '1' || String(value.with_meta).toLowerCase() === 'true';
    if (withMeta) {
      return res.status(200).json({ kayitlar, yakitlar: kayitlar, toplam, limit: value.limit, offset: value.offset });
    }
    return res.status(200).json(kayitlar);
  } catch (err) {
    console.error('Yakıt listeleme hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
  }
};

// BELİRLİ ARACIN TÜM YAKIT KAYITLARINI LİSTELE (RBAC Filtreli)
const getYakitlarByArac = async (req, res) => {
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
      `SELECT y.*, ou.ad_soyad AS olusturan_ad, a.plaka, a.marka, a.model, a.sayac_tipi
       FROM yakitlar y
       INNER JOIN araclar a ON a.arac_id = y.arac_id
       LEFT JOIN users ou ON ou.user_id = y.olusturan_user_id
       WHERE y.arac_id = $1 AND (${clause})
       ORDER BY y.tarih DESC, y.yakit_id DESC`,
      [aracId, ...params]
    );
    return res.status(200).json({ message: 'Yakıt kayıtları listelendi.', yakitlar: maskYakitRows(req.user, result.rows) });
  } catch (err) {
    console.error('Araç yakıt kayıtları listeleme hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
  }
};

// YENİ YAKIT KAYDI EKLE
const createYakit = async (req, res) => {
  const { error, value } = yakitCreateSchema.validate(req.body || {}, { convert: true, stripUnknown: true });
  if (error) return sendJoiError(res, error);

  try {
    const out = await withTransaction((client) => createYakitTx(client, req.user, value));
    if (out.auditCtx) await logAuditEvent(req, out.auditCtx);
    const anomaliler = await evaluateAnomaliesSafe(out.anomalyCtx);
    const masked = maskYakitRow(req.user, out.row);
    return res.status(201).json({
      id: out.row.yakit_id,
      yakit_id: out.row.yakit_id,
      message: 'Yakıt kaydı eklendi.',
      yakit: { ...masked, id: out.row.yakit_id },
      anomaliler,
    });
  } catch (err) {
    return handleWriteError(res, err, 'Yakıt ekleme');
  }
};

// BELİRLİ YAKIT KAYDINI GÜNCELLE
const updateYakit = async (req, res) => {
  const yakitId = Number(req.params.yakit_id);
  if (!Number.isInteger(yakitId) || yakitId <= 0) {
    return res.status(400).json({ message: 'Geçersiz yakıt kimliği.' });
  }
  const { error, value } = yakitUpdateSchema.validate(req.body || {}, { convert: true, stripUnknown: true });
  if (error) return sendJoiError(res, error);

  try {
    const out = await withTransaction((client) => updateYakitTx(client, req.user, { ...value, yakitId }));
    if (out.auditCtx) await logAuditEvent(req, out.auditCtx);
    const anomaliler = await evaluateAnomaliesSafe(out.anomalyCtx);
    const masked = maskYakitRow(req.user, out.row);
    return res.status(200).json({
      id: out.row.yakit_id,
      yakit_id: out.row.yakit_id,
      message: 'Yakıt kaydı güncellendi.',
      yakit: { ...masked, id: out.row.yakit_id },
      anomaliler,
    });
  } catch (err) {
    return handleWriteError(res, err, 'Yakıt güncelleme');
  }
};

// BELİRLİ YAKIT KAYDINI SİL
const deleteYakit = async (req, res) => {
  const yakitId = Number(req.params.yakit_id);
  if (!Number.isInteger(yakitId) || yakitId <= 0) {
    return res.status(400).json({ message: 'Geçersiz yakıt kimliği.' });
  }

  try {
    const out = await withTransaction((client) => deleteYakitTx(client, req.user, { yakitId }));
    await logAuditEvent(req, out.auditCtx);
    return res.status(200).json({ message: 'Yakıt kaydı silindi.' });
  } catch (err) {
    return handleWriteError(res, err, 'Yakıt silme');
  }
};

module.exports = { getAllYakitlar, getYakitlarByArac, createYakit, updateYakit, deleteYakit };
