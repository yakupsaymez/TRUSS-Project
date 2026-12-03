const Joi = require('joi');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const withTransaction = require('../utils/withTransaction');
const { extractClientIp } = require('../services/auditService');
const { vaultKeyJoiField } = require('../utils/docVaultSchema');
const { listZimmetler, getZimmetDetail } = require('../services/handoverQueryService');
const { recordHandoverInspectionTx } = require('../services/handoverWriteService');
const { mapPgErrorToAppError } = require('../middlewares/errorHandler');

const listQuerySchema = Joi.object({
  arac_id: Joi.number().integer().positive().allow('', null).optional(),
  sofor_user_id: Joi.number().integer().positive().allow('', null).optional(),
  aktif: Joi.boolean().truthy('1', 'true').falsy('0', 'false').optional(),
  limit: Joi.number().integer().min(1).max(200).default(100),
  offset: Joi.number().integer().min(0).default(0),
});

const inspectionBodySchema = Joi.object({
  muayene_tipi: Joi.any().optional(),
  muayene_turu: Joi.any().optional(),
  muayene_tarihi: Joi.any().optional(),
  sayac_degeri: Joi.any().optional(),
  genel_sonuc: Joi.any().optional(),
  lastik_durumu: Joi.any().optional(),
  fren_durumu: Joi.any().optional(),
  aydinlatma_durumu: Joi.any().optional(),
  sivi_sizinti_durumu: Joi.any().optional(),
  kaporta_cam_durumu: Joi.any().optional(),
  guvenlik_ekipman_durumu: Joi.any().optional(),
  evrak_ruhsat_durumu: Joi.any().optional(),
  kabin_temizlik_durumu: Joi.any().optional(),
  notlar: Joi.string().max(2000).allow('', null).optional(),
  belge_anahtarlari: Joi.array().items(vaultKeyJoiField).optional(),
  kapat_zimmet: Joi.boolean().default(false),
  otomatik_is_emri: Joi.boolean().default(true),
});

const parseAtamaId = (raw) => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, 'INVALID_ID', 'Geçersiz zimmet kimliği.');
  return id;
};

const handleError = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  const pgMapped = mapPgErrorToAppError(err);
  if (pgMapped) return res.status(pgMapped.statusCode).json(pgMapped.toBody());
  console.error(`${label} hatası:`, err);
  return res.status(500).json({ message: 'Sunucu hatası' });
};

const getZimmetler = async (req, res) => {
  const { error, value } = listQuerySchema.validate(req.query || {}, { convert: true, stripUnknown: true });
  if (error) return res.status(400).json({ message: formatJoiError(error) });
  try { return res.status(200).json(await listZimmetler(req.user, value)); }
  catch (err) { return handleError(res, err, 'Zimmet listeleme'); }
};

const getZimmetById = async (req, res) => {
  try { return res.status(200).json(await getZimmetDetail(req.user, parseAtamaId(req.params.atama_id))); }
  catch (err) { return handleError(res, err, 'Zimmet detay'); }
};

const createMuayene = async (req, res) => {
  let atamaId;
  try { atamaId = parseAtamaId(req.params.atama_id); }
  catch (err) { return handleError(res, err, 'Zimmet muayene'); }

  const { error, value } = inspectionBodySchema.validate(req.body || {}, { convert: true, stripUnknown: true });
  if (error) {
    const d = error.details[0];
    if (d?.type === 'belge.presigned') return res.status(400).json({ code: 'PRESIGNED_URL_FORBIDDEN', message: d.message });
    return res.status(400).json({ message: formatJoiError(error) });
  }
  try {
    const ipAdresi = extractClientIp(req);
    const out = await withTransaction((client) => recordHandoverInspectionTx(client, req.user, { ...value, atamaId, ipAdresi }));
    return res.status(201).json({
      message: 'Zimmet muayenesi kaydedildi.',
      muayene_id: out.row.muayene_id,
      muayene: out.row,
      is_emri: out.is_emri,
      assignment: out.assignment,
    });
  } catch (err) { return handleError(res, err, 'Zimmet muayene'); }
};

module.exports = { getZimmetler, getZimmetById, createMuayene };
