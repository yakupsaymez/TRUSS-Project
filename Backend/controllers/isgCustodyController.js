const pool = require('../db');
const AppError = require('../utils/AppError');
const { buildVehicleIsgDossier, buildFleetIsgMatrix } = require('../services/isgComplianceService');
const { renderVehicleIsgHtml, serializeFleetIsgCsv } = require('../services/isgExportFormatter');
const { lookupCustodyByTimestamp } = require('../services/custodyLookupService');

const handleError = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  console.error(`${label} HATASI:`, err);
  return res.status(500).json({ message: 'Sunucu hatası' });
};

const toSafeSlug = (raw) =>
  String(raw || 'arac')
    .normalize('NFC')
    .toLocaleLowerCase('tr-TR')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'arac';

const getVehicleIsgDossier = async (req, res) => {
  try {
    const format = String(req.query?.format || 'json').trim().toLowerCase();
    if (format !== 'json' && format !== 'html') {
      throw new AppError(400, 'INVALID_FORMAT', 'Çıktı biçimi yalnızca JSON veya HTML olabilir.');
    }
    const dossier = await buildVehicleIsgDossier(pool, req.user, { vehicleId: req.params?.id });
    if (format === 'html') {
      const html = renderVehicleIsgHtml(dossier);
      const filename = `isg-uygunluk-${toSafeSlug(dossier.vehicle.plaka)}-${dossier.todayTr}.html`;
      const encoded = encodeURIComponent(filename);
      res.status(200);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encoded}`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Isg-Verification-Hash', dossier.verificationHash);
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; sandbox");
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Isg-Verification-Hash');
      return res.send(html);
    }
    return res.status(200).json(dossier);
  } catch (err) {
    return handleError(res, err, 'ARAC ISG DOSYASI');
  }
};

const exportFleetIsgCsv = async (req, res) => {
  try {
    const matrix = await buildFleetIsgMatrix(pool, req.user, req.query || {});
    const csvPayload = serializeFleetIsgCsv(matrix.rows);
    const encoded = encodeURIComponent(matrix.filename);
    res.status(200);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${matrix.filename}"; filename*=UTF-8''${encoded}`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Export-Count', String(matrix.rows.length));
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Count');
    return res.send(csvPayload);
  } catch (err) {
    return handleError(res, err, 'RAPOR ISG UYGUNLUK CSV');
  }
};

const queryCustodyLookup = async (req, res) => {
  try {
    const result = await lookupCustodyByTimestamp(pool, req.user, req.body || {});
    return res.status(200).json(result);
  } catch (err) {
    return handleError(res, err, 'RAPOR ZIMMET SORGU');
  }
};

module.exports = { getVehicleIsgDossier, exportFleetIsgCsv, queryCustodyLookup };
