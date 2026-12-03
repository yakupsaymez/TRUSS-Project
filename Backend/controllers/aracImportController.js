const Joi = require('joi');
const pool = require('../db');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { mapPgErrorToAppError } = require('../middlewares/errorHandler');
const { extractClientIp, logAuditEvent } = require('../services/auditService');
const { ensureManagerOrgId } = require('./admin/adminHelpers');
const { previewFleetCsv, commitFleetCsv } = require('../services/fleetOnboardingService');

const MAX_CSV_CHARS = 2 * 1024 * 1024;

const fleetCsvSchema = Joi.object({
  csv_metni: Joi.string().min(1).max(MAX_CSV_CHARS).required().label('CSV içeriği'),
});

const validateFleetCsvBody = (body) => {
  const rawObj = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const rawCsv = rawObj.csv_metni !== undefined
    ? rawObj.csv_metni
    : (rawObj.csvText !== undefined ? rawObj.csvText : rawObj.csv_text);
  const { error, value } = fleetCsvSchema.validate({ csv_metni: rawCsv }, { convert: false, stripUnknown: true });
  if (error) {
    return { errorStatus: 400, errorBody: { error: 'INVALID_REQUEST', code: 'INVALID_REQUEST', message: formatJoiError(error) } };
  }
  return { csvText: value.csv_metni };
};

const resolveActor = async (req) => {
  const userId = req.user?.user_id ?? req.user?.id ?? null;
  const orgId = req.user?.org_id || (userId ? await ensureManagerOrgId(userId) : null);
  if (!orgId) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  return {
    orgId,
    userId,
    email: req.user?.eposta ?? req.user?.email ?? null,
    role: req.user?.rol ?? req.user?.role ?? null,
  };
};

const handleAracImportError = (res, err, label) => {
  if (err instanceof AppError) {
    const code = err.code || 'FLEET_IMPORT_ERROR';
    return res.status(err.statusCode || 400).json({ error: code, code, message: err.message });
  }
  const pgErr = mapPgErrorToAppError(err);
  if (pgErr) {
    const code = pgErr.code || 'DB_CONSTRAINT_ERROR';
    return res.status(pgErr.statusCode).json({ error: code, code, message: pgErr.message });
  }
  console.error(`${label}:`, err);
  return res.status(500).json({ error: 'INTERNAL_ERROR', code: 'INTERNAL_ERROR', message: 'Sunucu hatası oluştu.' });
};

const previewAracImport = async (req, res) => {
  const check = validateFleetCsvBody(req.body);
  if (check.errorStatus) return res.status(check.errorStatus).json(check.errorBody);
  try {
    const actor = await resolveActor(req);
    return res.status(200).json(await previewFleetCsv(pool, actor, { csvText: check.csvText }));
  } catch (err) {
    return handleAracImportError(res, err, 'Araç CSV önizleme hatası');
  }
};

const commitAracImport = async (req, res) => {
  const check = validateFleetCsvBody(req.body);
  if (check.errorStatus) return res.status(check.errorStatus).json(check.errorBody);
  try {
    const actor = await resolveActor(req);
    const data = await commitFleetCsv(pool, actor, { csvText: check.csvText, ipAddress: extractClientIp(req) });
    await logAuditEvent(
      { ...req, user: { ...req.user, user_id: actor.userId, email: actor.email, role: actor.role, org_id: actor.orgId } },
      {
        eylem: 'ARAC_TOPLU_AKTARIM', varlik_tipi: 'arac', org_id: actor.orgId,
        ozet: `Toplu filo CSV kurulumu: ${data.summary.createdCount} eklendi, ${data.summary.duplicateCount} mükerrer, ${data.summary.errorCount} hatalı.`,
        detay: data.summary,
      }
    );
    return res.status(201).json(data);
  } catch (err) {
    return handleAracImportError(res, err, 'Araç CSV aktarım hatası');
  }
};

module.exports = { previewAracImport, commitAracImport };
