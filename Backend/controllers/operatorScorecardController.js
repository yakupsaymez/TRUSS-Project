const Joi = require('joi');
const pool = require('../db');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const {
  buildOperatorScorecardReport,
  serializeOperatorScorecardCsv,
} = require('../services/operatorScorecardService');

const CUSTOM_LABELS = Object.freeze({
  gun: 'Dönem gün sayısı',
  havuz: 'Sayaç havuzu',
  userId: 'Operatör kimliği',
});

const scorecardQuerySchema = Joi.object({
  gun: Joi.number().integer().valid(30, 90, 180, 365).empty('').optional().label('Dönem gün sayısı'),
  havuz: Joi.string().trim().uppercase().valid('TUMU', 'KM', 'SMH').empty('').optional().label('Sayaç havuzu'),
  userId: Joi.number().integer().positive().empty('').optional().label('Operatör kimliği'),
});

const handleError = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  console.error(`${label} HATASI:`, err);
  return res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Sunucu hatası oluştu.' });
};

const getOperatorKarnesi = async (req, res) => {
  const { error, value } = scorecardQuerySchema.validate(req.query || {}, { abortEarly: true });
  if (error) return res.status(400).json({ code: 'INVALID_QUERY', message: formatJoiError(error, CUSTOM_LABELS) });
  try {
    const report = await buildOperatorScorecardReport(pool, req.user, value);
    return res.status(200).json(report);
  } catch (err) {
    return handleError(res, err, 'RAPOR OPERATOR KARNESI');
  }
};

const exportOperatorKarnesiCsv = async (req, res) => {
  if (req.user?.role !== 'SYSTEM_ADMIN' && req.user?.role !== 'FLEET_MANAGER') {
    return res.status(403).json({ code: 'FORBIDDEN_ROLE', message: 'Karne CSV dışa aktarımı yalnızca yöneticilere açıktır.' });
  }
  const { error, value } = scorecardQuerySchema.validate(req.query || {}, { abortEarly: true });
  if (error) return res.status(400).json({ code: 'INVALID_QUERY', message: formatJoiError(error, CUSTOM_LABELS) });
  try {
    const report = await buildOperatorScorecardReport(pool, req.user, value);
    const csv = serializeOperatorScorecardCsv(report);
    const filename = `operator-verimlilik-karnesi-${report.periodDays}g-${report.endDate}.csv`;
    const encoded = encodeURIComponent(filename);
    res.status(200);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encoded}`);
    res.setHeader('X-Export-Count', String(report.operators.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Count');
    return res.send(csv);
  } catch (err) {
    return handleError(res, err, 'RAPOR OPERATOR KARNESI CSV');
  }
};

module.exports = { getOperatorKarnesi, exportOperatorKarnesiCsv };
