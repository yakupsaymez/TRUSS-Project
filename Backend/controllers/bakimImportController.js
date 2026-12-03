const Joi = require('joi');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { previewBakimCsv, importBakimCsv } = require('../services/bakimImportService');
const { logAuditEvent } = require('../services/auditService');
const { ensureManagerOrgId } = require('./admin/adminHelpers');

const MAX_CSV_CHARS = 5 * 1024 * 1024;

const csvImportSchema = Joi.object({
  csv_text: Joi.string().min(1).max(MAX_CSV_CHARS).required(),
});

const validateCsvBody = (body) => {
  const { error, value } = csvImportSchema.validate(body || {}, {
    convert: false,
    stripUnknown: true,
  });
  if (error) {
    return { errorStatus: 400, errorBody: { code: 'INVALID_REQUEST', message: formatJoiError(error) } };
  }
  if (!value.csv_text.trim()) {
    return { errorStatus: 400, errorBody: { code: 'CSV_EMPTY', message: 'CSV içeriği boş olamaz.' } };
  }
  return { csvText: value.csv_text };
};

const handleImportError = (res, err, label) => {
  if (err && [400, 403, 413, 422].includes(err.status)) {
    return res.status(err.status).json({
      code: err.code || 'CSV_ERROR',
      message: err.message,
      ...(err.eksik_basliklar ? { eksik_basliklar: err.eksik_basliklar } : {}),
      ...(err.ozet ? { ozet: err.ozet } : {}),
      ...(err.satirlar ? { satirlar: err.satirlar } : {}),
    });
  }
  console.error(`${label}:`, err);
  return res.status(500).json({ message: 'Sunucu hatası' });
};

// POST /api/bakimlar/toplu-onizleme
const previewBakimImport = async (req, res) => {
  const check = validateCsvBody(req.body);
  if (check.errorStatus) return res.status(check.errorStatus).json(check.errorBody);

  try {
    const data = await previewBakimCsv(req.user, check.csvText);
    return res.status(200).json(data);
  } catch (err) {
    return handleImportError(res, err, 'Bakım CSV önizleme hatası');
  }
};

// POST /api/bakimlar/toplu
const commitBakimImport = async (req, res) => {
  const check = validateCsvBody(req.body);
  if (check.errorStatus) return res.status(check.errorStatus).json(check.errorBody);

  try {
    const orgId = req.user?.org_id || (await ensureManagerOrgId(req.user?.user_id));
    const actor = orgId ? { ...req.user, org_id: orgId } : req.user;
    const data = await importBakimCsv(actor, check.csvText);
    await logAuditEvent(
      { ...req, user: actor },
      {
        eylem: 'BAKIM_TOPLU_AKTARIM',
        varlik_tipi: 'bakim',
        org_id: orgId || null,
        ozet: `Toplu bakım CSV aktarımı: ${data.ozet?.eklenen || 0} eklendi, ${data.ozet?.mukerrer || 0} mükerrer, ${data.ozet?.hatali || 0} hatalı.`,
        detay: data.ozet,
      }
    );
    return res.status(201).json(data);
  } catch (err) {
    return handleImportError(res, err, 'Bakım CSV aktarım hatası');
  }
};

module.exports = { previewBakimImport, commitBakimImport };
