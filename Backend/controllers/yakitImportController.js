const Joi = require('joi');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { previewFuelCsv, importFuelCsv } = require('../services/fuelImportService');
const { logAuditEvent } = require('../services/auditService');
const { ensureManagerOrgId } = require('./admin/adminHelpers');

const MAX_CSV_CHARS = 5 * 1024 * 1024;

const csvImportSchema = Joi.object({
  csv_text: Joi.string().min(1).max(MAX_CSV_CHARS).required(),
  sourceProfile: Joi.string().trim().max(40).optional(),
  source_profile: Joi.string().trim().max(40).optional(),
  dedupeMode: Joi.string().trim().max(20).optional(),
  dedupe_mode: Joi.string().trim().max(20).optional(),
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
  return {
    csvText: value.csv_text,
    options: {
      sourceProfile: value.sourceProfile || value.source_profile || 'AUTO',
      dedupeMode: value.dedupeMode || value.dedupe_mode || 'skip',
    },
  };
};

const handleImportError = (res, err, label) => {
  if (err && [400, 403, 413, 422].includes(err.status)) {
    return res.status(err.status).json({
      code: err.code || 'CSV_ERROR',
      message: err.message,
      ...(err.detectedProfile ? { detectedProfile: err.detectedProfile } : {}),
      ...(err.skippedDuplicates !== undefined ? { skippedDuplicates: err.skippedDuplicates } : {}),
      ...(err.duplicateRows ? { duplicateRows: err.duplicateRows } : {}),
      ...(err.eksik_basliklar ? { eksik_basliklar: err.eksik_basliklar } : {}),
      ...(err.ozet ? { ozet: err.ozet } : {}),
      ...(err.satirlar ? { satirlar: err.satirlar } : {}),
    });
  }
  console.error(`${label}:`, err);
  return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
};

// POST /api/yakitlar/toplu-onizleme
const previewYakitImport = async (req, res) => {
  const check = validateCsvBody(req.body);
  if (check.errorStatus) return res.status(check.errorStatus).json(check.errorBody);

  try {
    const data = await previewFuelCsv(req.user, check.csvText, check.options);
    return res.status(200).json(data);
  } catch (err) {
    return handleImportError(res, err, 'Yakıt CSV önizleme hatası');
  }
};

// POST /api/yakitlar/toplu (& /toplu-aktar)
const commitYakitImport = async (req, res) => {
  const check = validateCsvBody(req.body);
  if (check.errorStatus) return res.status(check.errorStatus).json(check.errorBody);

  try {
    const orgId = req.user?.org_id || (await ensureManagerOrgId(req.user?.user_id));
    const actor = orgId ? { ...req.user, org_id: orgId } : req.user;
    const data = await importFuelCsv(actor, check.csvText, check.options);
    const resolvedOrgId = data.org_id ?? orgId ?? null;
    await logAuditEvent(
      { ...req, user: { ...actor, org_id: resolvedOrgId } },
      {
        eylem: 'YAKIT_TOPLU_AKTARIM',
        varlik_tipi: 'yakit',
        org_id: resolvedOrgId,
        ozet: `Toplu yakıt CSV aktarımı (${data.detectedProfile || 'AUTO'}): ${data.ozet?.eklenen || 0} eklendi, ${data.ozet?.mukerrer || 0} mükerrer, ${data.ozet?.hatali || 0} hatalı.`,
        detay: data.ozet,
      }
    );
    const { org_id: _omitOrg, ...responsePayload } = data;
    void _omitOrg;
    const insertedCount = Number(data.insertedCount ?? data.ozet?.eklenen ?? 0);
    const httpStatus = insertedCount > 0 ? 201 : 200;
    return res.status(httpStatus).json(responsePayload);
  } catch (err) {
    return handleImportError(res, err, 'Yakıt CSV aktarım hatası');
  }
};

module.exports = { previewYakitImport, commitYakitImport };
