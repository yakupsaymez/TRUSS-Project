const Joi = require('joi');
const pool = require('../db');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const withTransaction = require('../utils/withTransaction');
const { mapPgErrorToAppError } = require('../middlewares/errorHandler');
const { logAuditEvent } = require('../services/auditService');
const { listParcalar, listParcalarByArac } = require('../services/parcaQueryService');
const { createParcaTx, updateParcaTx, deleteParcaTx } = require('../services/parcaWriteService');

const dateField = Joi.alternatives().try(Joi.string().trim().min(1).max(64), Joi.date().options({ convert: false }));
const baseFields = {
  degisim_araligi_km: Joi.number().precision(1).max(99999999999.9).allow(null, '').optional(),
  degisim_periyodu: Joi.number().precision(1).max(99999999999.9).allow(null, '').optional(),
  maliyet: Joi.number().precision(2).min(0).max(9999999999.99).optional().allow(null),
  notlar: Joi.string().max(1000).optional().allow(null, ''),
};
const parcaEkleSchema = Joi.object({
  ...baseFields,
  arac_id: Joi.number().integer().positive().required(),
  parca_adi: Joi.string().trim().min(1).max(120).required(),
  son_degisim_km: Joi.number().precision(1).min(0).max(99999999999.9).optional(),
  son_degisim_tarihi: dateField.optional(),
});
const parcaGuncelleSchema = Joi.object({
  ...baseFields,
  arac_id: Joi.number().integer().optional(),
  parca_adi: Joi.string().trim().min(1).max(120).optional(),
  son_degisim_km: Joi.number().precision(1).min(0).max(99999999999.9).optional(),
  son_degisim_tarihi: dateField.optional(),
  sifirla: Joi.boolean().optional(),
}).min(1);

const normalizeParcaInput = (val) => ({
  ...val,
  degisim_araligi_km: val.degisim_araligi_km !== undefined ? val.degisim_araligi_km : val.degisim_periyodu,
});

const handleError = (res, err, label, fallbackMsg) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  const pgMapped = mapPgErrorToAppError(err);
  if (pgMapped) return res.status(pgMapped.statusCode).json(pgMapped.toBody());
  console.error(`${label} hatası:`, err);
  return res.status(500).json({ message: fallbackMsg });
};

const getAllParcalar = async (req, res) => {
  try { return res.status(200).json({ message: 'Parçalar listelendi', parcalar: (await listParcalar(pool, req.user)).parcalar }); }
  catch (err) { return handleError(res, err, 'Parça listeleme', 'Parca listesi alinamadi'); }
};

const getParcalarByArac = async (req, res) => {
  try { return res.status(200).json({ parcalar: (await listParcalarByArac(pool, req.user, req.params.arac_id)).parcalar }); }
  catch (err) { return handleError(res, err, 'Araç parçaları listeleme', 'Parça listesi alınamadı.'); }
};

const createParca = async (req, res) => {
  const { error, value } = parcaEkleSchema.validate(req.body || {}, { convert: true, stripUnknown: true });
  if (error) return res.status(400).json({ message: formatJoiError(error) });
  try {
    const out = await withTransaction((client) => createParcaTx(client, req.user, normalizeParcaInput(value)));
    await logAuditEvent(req, out.auditCtx);
    return res.status(201).json({ id: out.parca.parca_id, message: 'Parça takibe alındı.', parca: out.parca });
  } catch (err) {
    return handleError(res, err, 'Parça ekleme', 'Parça eklenemedi.');
  }
};

const updateParca = async (req, res) => {
  const parcaId = Number(req.params.parca_id);
  if (!Number.isInteger(parcaId) || parcaId <= 0) return res.status(400).json({ message: 'Geçersiz parça kimliği.' });
  const { error, value } = parcaGuncelleSchema.validate(req.body || {}, { convert: true, stripUnknown: true });
  if (error) return res.status(400).json({ message: formatJoiError(error) });
  try {
    const out = await withTransaction((client) => updateParcaTx(client, req.user, { ...normalizeParcaInput(value), parcaId }));
    await logAuditEvent(req, out.auditCtx);
    return res.status(200).json({ id: out.parca.parca_id, message: 'Parça kaydı güncellendi.', parca: out.parca });
  } catch (err) {
    return handleError(res, err, 'Parça güncelleme', 'Parça güncellenemedi.');
  }
};

const deleteParca = async (req, res) => {
  const parcaId = Number(req.params.parca_id);
  if (!Number.isInteger(parcaId) || parcaId <= 0) return res.status(400).json({ message: 'Geçersiz parça kimliği.' });
  try {
    const out = await withTransaction((client) => deleteParcaTx(client, req.user, { parcaId }));
    await logAuditEvent(req, out.auditCtx);
    return res.status(200).json({ message: 'Parça kaydı silindi.' });
  } catch (err) {
    return handleError(res, err, 'Parça silme', 'Parça silinemedi.');
  }
};

module.exports = { getAllParcalar, getParcalarByArac, createParca, updateParca, deleteParca };
