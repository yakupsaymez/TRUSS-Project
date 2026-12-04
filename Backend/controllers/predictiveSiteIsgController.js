const Joi = require('joi');
const pool = require('../db');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { buildPredictiveHorizonReport, serializePredictiveHorizonCsv } = require('../services/predictiveHorizonService');
const { buildSiteIsgManifesto, renderSiteIsgManifestoHtml } = require('../services/siteIsgManifestoService');

const CUSTOM_LABELS = Object.freeze({
  ufuk: 'Projeksiyon ufku', saha: 'Şantiye / Saha', havuz: 'Sayaç havuzu', format: 'Çıktı biçimi', verdict: 'Kapı kararı filtresi',
});

const kestirimciQuerySchema = Joi.object({
  ufuk: Joi.number().integer().valid(30, 60, 90).empty('').optional().label('Projeksiyon ufku'),
  saha: Joi.string().trim().max(160).allow('').optional().label('Şantiye / Saha'),
  havuz: Joi.string().trim().uppercase().valid('TUMU', 'KM', 'SMH').empty('').optional().label('Sayaç havuzu'),
});

const manifestoQuerySchema = Joi.object({
  format: Joi.string().trim().lowercase().valid('json', 'html').empty('').default('json').label('Çıktı biçimi'),
  saha: Joi.string().trim().max(160).allow('').optional().label('Şantiye / Saha'),
  verdict: Joi.string().trim().uppercase().valid('SAHA_GIRIS_UYGUN', 'SARTLI_UYARI', 'SAHA_GIRIS_ENGELLI').empty('').optional().label('Kapı kararı filtresi'),
});

const TR_CHAR_MAP = Object.freeze({ ı: 'i', ğ: 'g', ş: 's', ü: 'u', ö: 'o', ç: 'c' });
const toSafeSlug = (raw) =>
  String(raw || 'tum-santiyeler')
    .normalize('NFC')
    .toLocaleLowerCase('tr-TR')
    .replace(/[ığşüöç]/g, (ch) => TR_CHAR_MAP[ch] || ch)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'tum-santiyeler';

const handleError = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  console.error(`${label} HATASI:`, err);
  return res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Sunucu hatası oluştu.' });
};

const getKestirimciTakvim = async (req, res) => {
  const { error, value } = kestirimciQuerySchema.validate(req.query || {}, { abortEarly: true });
  if (error) return res.status(400).json({ code: 'INVALID_QUERY', message: formatJoiError(error, CUSTOM_LABELS) });
  try {
    return res.status(200).json(await buildPredictiveHorizonReport(pool, req.user, value));
  } catch (err) {
    return handleError(res, err, 'RAPOR KESTIRIMCI TAKVIM');
  }
};

const exportKestirimciTakvimCsv = async (req, res) => {
  const { error, value } = kestirimciQuerySchema.validate(req.query || {}, { abortEarly: true });
  if (error) return res.status(400).json({ code: 'INVALID_QUERY', message: formatJoiError(error, CUSTOM_LABELS) });
  try {
    const report = await buildPredictiveHorizonReport(pool, req.user, value);
    const csv = serializePredictiveHorizonCsv(report);
    const filename = `kestirimci-bakim-takvimi-${report.ufuk}g-${report.todayTr}.csv`;
    const encoded = encodeURIComponent(filename);
    res.status(200);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encoded}`);
    res.setHeader('X-Export-Count', String(report.events.length));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Count');
    return res.send(csv);
  } catch (err) {
    return handleError(res, err, 'RAPOR KESTIRIMCI TAKVIM CSV');
  }
};

const getSantiyeIsgManifesto = async (req, res) => {
  const { error, value } = manifestoQuerySchema.validate(req.query || {}, { abortEarly: true });
  if (error) return res.status(400).json({ code: 'INVALID_QUERY', message: formatJoiError(error, CUSTOM_LABELS) });
  try {
    const manifesto = await buildSiteIsgManifesto(pool, req.user, value);
    if (value.format === 'html') {
      const html = renderSiteIsgManifestoHtml(manifesto);
      const filename = `santiye-isg-manifesto-${toSafeSlug(value.saha || 'tum-santiyeler')}-${manifesto.todayTr}.html`;
      const encoded = encodeURIComponent(filename);
      res.status(200);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encoded}`);
      res.setHeader('X-Isg-Verification-Hash', manifesto.manifestoHash);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; sandbox");
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Isg-Verification-Hash');
      return res.send(html);
    }
    return res.status(200).json(manifesto);
  } catch (err) {
    return handleError(res, err, 'RAPOR SANTIYE ISG MANIFESTO');
  }
};

module.exports = { getKestirimciTakvim, exportKestirimciTakvimCsv, getSantiyeIsgManifesto };
