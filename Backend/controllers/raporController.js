const AppError = require('../utils/AppError');
const withTransaction = require('../utils/withTransaction');
const svc = require('../services/raporQueryService');
const { extractClientIp } = require('../services/auditService');

const UTF8_BOM_BYTES = new Uint8Array([0xef, 0xbb, 0xbf]);

const handleError = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  console.error(`${label} HATASI:`, err);
  return res.status(500).json({ message: 'Sunucu hatası' });
};

const applyCsvHeaders = (res, session) => {
  const encoded = encodeURIComponent(session.filename);
  res.status(200);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${session.filename}"; filename*=UTF-8''${encoded}`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Export-Limit', String(session.limit));
  res.setHeader('X-Export-Count', String(session.count));
  res.setHeader('X-Export-Truncated', session.truncated ? 'true' : 'false');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Disposition, X-Export-Truncated, X-Export-Limit, X-Export-Count'
  );
};

const waitForDrainOrClose = (res, isAborted) =>
  new Promise((resolve) => {
    if (isAborted()) return resolve();
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      resolve();
    };
    res.once('drain', done);
    res.once('close', done);
  });

const streamCsv = (kind, label) => async (req, res) => {
  let session = null;
  let aborted = false;
  const onClose = () => {
    aborted = true;
  };
  const isAborted = () => aborted || req.destroyed || res.destroyed || res.writableEnded;
  req.on('close', onClose);
  res.on('close', onClose);

  try {
    session = await svc.prepareCsvExportStream(req.user, kind, req.query || {});
    if (isAborted()) return;
    applyCsvHeaders(res, session);
    res.write(UTF8_BOM_BYTES);
    res.write(session.headerLine);

    for await (const chunk of session.iterateChunks(isAborted)) {
      if (isAborted()) break;
      if (!chunk) continue;
      if (!res.write(`\r\n${chunk}`) && !isAborted()) {
        await waitForDrainOrClose(res, isAborted);
      }
    }
    if (!isAborted()) res.end();
  } catch (err) {
    if (!res.headersSent) return handleError(res, err, label);
    res.destroy();
  } finally {
    req.off('close', onClose);
    res.off('close', onClose);
    if (session) await session.close();
  }
};

const runJson = (fn, label) => async (req, res) => {
  try {
    return res.status(200).json(await fn(req.user, req.query || {}));
  } catch (err) {
    return handleError(res, err, label);
  }
};

const getGenelOzet = runJson(svc.getGenelOzet, 'RAPOR GENEL-OZET');
const getAylikHarcamaTrendi = runJson(svc.getAylikHarcamaTrendi, 'RAPOR AYLIK-TREND');
const getAracMaliyetDagilimi = runJson(svc.getAracMaliyetDagilimi, 'RAPOR ARAC-MALIYET');
const getButceAnalizi = runJson(svc.getButceAnalizi, 'RAPOR BUTCE');

const updateButceHedefi = async (req, res) => {
  try {
    const ipAdresi = extractClientIp(req);
    const payload = await withTransaction((client) =>
      svc.updateButceHedefiTx(client, req.user, req.body, { ip_adresi: ipAdresi })
    );
    return res.status(200).json(payload);
  } catch (err) {
    return handleError(res, err, 'RAPOR BUTCE GUNCELLEME');
  }
};

const exportFiloMaliyet = streamCsv('filo-maliyet', 'RAPOR EXPORT FILO-MALIYET');
const exportHareketler = streamCsv('hareketler', 'RAPOR EXPORT HAREKETLER');
const exportIsEmirleri = streamCsv('is-emirleri', 'RAPOR EXPORT IS-EMIRLERI');

module.exports = {
  getGenelOzet,
  getAylikHarcamaTrendi,
  getAracMaliyetDagilimi,
  getButceAnalizi,
  updateButceHedefi,
  exportFiloMaliyet,
  exportHareketler,
  exportIsEmirleri,
};
