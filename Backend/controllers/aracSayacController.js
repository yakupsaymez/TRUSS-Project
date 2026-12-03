const Joi = require('joi');
const pool = require('../db');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const withTransaction = require('../utils/withTransaction');
const { bugunTR } = require('../utils/dateUtils');
const { logAuditEvent } = require('../services/auditService');
const { syncVehicleMeterTx, listVehicleMeterHistory } = require('../services/meterSyncService');
const { mapPgErrorToAppError } = require('../middlewares/errorHandler');

const idParamSchema = Joi.object({
  id: Joi.number().integer().positive().required(),
});

const createMeterSchema = Joi.object({
  sayac_degeri: Joi.number().precision(1).min(0).max(99999999999.9).optional(),
  deger: Joi.number().precision(1).min(0).max(99999999999.9).optional(),
  okuma_tarihi: Joi.alternatives().try(Joi.string().trim().min(1).max(64), Joi.date().options({ convert: false })).optional(),
  tarih: Joi.alternatives().try(Joi.string().trim().min(1).max(64), Joi.date().options({ convert: false })).optional(),
  notlar: Joi.string().trim().max(500).allow('', null).optional(),
}).or('sayac_degeri', 'deger');

const historyQuerySchema = Joi.object({
  limit: Joi.number().integer().min(1).max(500).default(100),
});

const handleErr = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  const pgMapped = mapPgErrorToAppError(err);
  if (pgMapped) return res.status(pgMapped.statusCode).json(pgMapped.toBody());
  console.error(`${label}:`, err);
  return res.status(500).json({ message: 'Sunucu hatası' });
};

// POST /api/araclar/:id/sayac — SYSTEM_ADMIN, FLEET_MANAGER ve aktif zimmetli DRIVER
const createAracSayacOkuma = async (req, res) => {
  const paramCheck = idParamSchema.validate(req.params);
  if (paramCheck.error) return res.status(400).json({ message: 'Geçersiz araç kimliği.' });

  const { error, value } = createMeterSchema.validate(req.body || {}, { convert: false, stripUnknown: true });
  if (error) {
    // Sayısal string gönderildiyse kontrollü dönüştür (precision(1) kırpmadan doğrulamak için)
    const converted = createMeterSchema.validate(req.body || {}, { convert: true, stripUnknown: true });
    if (converted.error) return res.status(400).json({ message: formatJoiError(converted.error) });
    Object.assign(value || {}, converted.value);
  }
  const rawBody = req.body || {};
  const rawVal = rawBody.sayac_degeri !== undefined ? rawBody.sayac_degeri : rawBody.deger;
  const rawDate = rawBody.okuma_tarihi || rawBody.tarih || bugunTR();

  try {
    const out = await withTransaction((client) =>
      syncVehicleMeterTx(client, req.user, {
        aracId: paramCheck.value.id,
        sayacDegeri: rawVal,
        okumaTarihi: rawDate,
        kaynak: 'MANUEL',
        notlar: rawBody.notlar,
      })
    );
    await logAuditEvent(req, {
      eylem: 'SAYAC_OKUMA_KAYDEDILDI',
      varlik_tipi: 'arac',
      varlik_id: out.arac.arac_id,
      org_id: req.user?.org_id || null,
      ozet: `${out.arac.plaka} aracı için ${out.okuma.sayac_degeri} ${out.okuma.sayac_tipi} sayaç okuması kaydedildi.`,
      detay: {
        okuma_id: out.okuma.okuma_id,
        sayac_tipi: out.okuma.sayac_tipi,
        sayac_degeri: out.okuma.sayac_degeri,
        okuma_tarihi: out.okuma.okuma_tarihi,
      },
    });
    return res.status(201).json({
      message: 'Sayaç okuması doğrulandı ve kaydedildi.',
      okuma: out.okuma,
      arac: out.arac,
    });
  } catch (err) {
    return handleErr(res, err, 'Sayaç Okuma Kaydetme Hatası');
  }
};

// GET /api/araclar/:id/sayac-gecmisi — Kiracı ve DRIVER zimmet kontrolüyle tarihçe döner
const getAracSayacGecmisi = async (req, res) => {
  const paramCheck = idParamSchema.validate(req.params);
  if (paramCheck.error) return res.status(400).json({ message: 'Geçersiz araç kimliği.' });
  const { error, value } = historyQuerySchema.validate(req.query || {}, { convert: true, stripUnknown: true });
  if (error) return res.status(400).json({ message: formatJoiError(error) });

  try {
    const data = await listVehicleMeterHistory(pool, req.user, paramCheck.value.id, { limit: value.limit });
    return res.status(200).json(data);
  } catch (err) {
    return handleErr(res, err, 'Sayaç Geçmişi Okuma Hatası');
  }
};

module.exports = { createAracSayacOkuma, getAracSayacGecmisi };
