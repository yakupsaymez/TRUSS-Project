const Joi = require('joi');
const pool = require('../db');
const AppError = require('../utils/AppError');
const { formatJoiError } = require('../utils/joiTrFormatter');
const { extractClientIp, logAuditEvent } = require('../services/auditService');
const { reconcileEfaturaBatch } = require('../services/efaturaReconcileService');
const {
  getTenantAccountingPlan,
  updateTenantAccountingPlan,
  generateErpJournalCsv,
} = require('../services/erpAccountingExportService');

const MAX_TOTAL_XML_CHARS = 2 * 1024 * 1024;

const CUSTOM_LABELS = Object.freeze({
  faturalar: 'Fatura listesi',
  dosya_adi: 'Dosya adı',
  xml_metni: 'e-Fatura XML içeriği',
  yakit_hesap_kodu: 'Yakıt gider hesap kodu',
  bakim_hesap_kodu: 'Bakım gider hesap kodu',
  kdv_hesap_kodu: 'İndirilecek KDV hesap kodu',
  satici_hesap_kodu: 'Satıcı cari hesap kodu',
  sirket_kodu: 'Şirket kodu',
  varsayilan_kdv_orani: 'Varsayılan KDV oranı',
  kapsam: 'Gider kapsamı',
  profil: 'ERP şablon profili',
  kdvOrani: 'KDV oranı',
  kdv_orani: 'KDV oranı',
  donem: 'Dönem',
  donem_gun: 'Dönem gün sayısı',
  ay_sayisi: 'Ay sayısı',
  baslangic: 'Başlangıç tarihi',
  bitis: 'Bitiş tarihi',
});

const faturaItemSchema = Joi.object({
  dosya_adi: Joi.string().trim().max(180).allow('', null).optional().label('Dosya adı'),
  xml_metni: Joi.string().min(1).max(MAX_TOTAL_XML_CHARS).required().label('e-Fatura XML içeriği'),
});

const mutabakatBatchSchema = Joi.object({
  faturalar: Joi.array().items(faturaItemSchema).min(1).max(20).required().label('Fatura listesi'),
});

const muhasebePlaniSchema = Joi.object({
  yakit_hesap_kodu: Joi.string().trim().min(1).max(64).label('Yakıt gider hesap kodu'),
  bakim_hesap_kodu: Joi.string().trim().min(1).max(64).label('Bakım gider hesap kodu'),
  kdv_hesap_kodu: Joi.string().trim().min(1).max(64).label('İndirilecek KDV hesap kodu'),
  satici_hesap_kodu: Joi.string().trim().min(1).max(64).label('Satıcı cari hesap kodu'),
  sirket_kodu: Joi.string().trim().min(1).max(64).label('Şirket kodu'),
  varsayilan_kdv_orani: Joi.number().integer().label('Varsayılan KDV oranı'),
}).min(1);

const mahsupQuerySchema = Joi.object({
  baslangic: Joi.string().trim().allow('').optional().label('Başlangıç tarihi'),
  bitis: Joi.string().trim().allow('').optional().label('Bitiş tarihi'),
  donem: Joi.string().trim().allow('').optional().label('Dönem'),
  donem_gun: Joi.alternatives().try(Joi.number(), Joi.string().trim().allow('')).optional().label('Dönem gün sayısı'),
  ay_sayisi: Joi.alternatives().try(Joi.number(), Joi.string().trim().allow('')).optional().label('Ay sayısı'),
  kapsam: Joi.string().trim().allow('').optional().label('Gider kapsamı'),
  profil: Joi.string().trim().allow('').optional().label('ERP şablon profili'),
  kdvOrani: Joi.alternatives().try(Joi.number(), Joi.string().trim().allow('')).optional().label('KDV oranı'),
  kdv_orani: Joi.alternatives().try(Joi.number(), Joi.string().trim().allow('')).optional().label('KDV oranı'),
}).unknown(true);

const handleControllerError = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  console.error(`${label} HATASI:`, err);
  return res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Sunucu hatası oluştu.' });
};

const reconcileEfaturaXmlBatch = async (req, res) => {
  const raw = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const rawList = Array.isArray(raw.faturalar) ? raw.faturalar
    : Array.isArray(raw.invoices) ? raw.invoices.map((x) => ({ dosya_adi: x?.dosya_adi ?? x?.fileName, xml_metni: x?.xml_metni ?? x?.xmlText }))
    : (raw.xml_metni !== undefined || raw.xmlText !== undefined) ? [{ dosya_adi: raw.dosya_adi ?? raw.fileName ?? 'fatura-1.xml', xml_metni: raw.xml_metni ?? raw.xmlText }]
    : raw.faturalar;
  const { error, value } = mutabakatBatchSchema.validate({ faturalar: rawList }, { convert: false, stripUnknown: true });
  if (error) return res.status(400).json({ code: 'INVALID_REQUEST', message: formatJoiError(error, CUSTOM_LABELS) });
  const totalChars = value.faturalar.reduce((s, f) => s + f.xml_metni.length, 0);
  if (totalChars > MAX_TOTAL_XML_CHARS) {
    return res.status(413).json({ code: 'PAYLOAD_TOO_LARGE', message: 'Toplam e-Fatura XML boyutu 2 MB sınırını aşıyor.' });
  }
  try {
    const invoices = value.faturalar.map((f, i) => ({ fileName: f.dosya_adi || `fatura-${i + 1}.xml`, xmlText: f.xml_metni }));
    return res.status(200).json(await reconcileEfaturaBatch(pool, req.user, { invoices }));
  } catch (err) {
    return handleControllerError(res, err, 'EFATURA MUTABAKAT');
  }
};

const getMuhasebePlani = async (req, res) => {
  try {
    return res.status(200).json({ plan: await getTenantAccountingPlan(pool, req.user?.org_id) });
  } catch (err) {
    return handleControllerError(res, err, 'MUHASEBE PLANI OKUMA');
  }
};

const updateMuhasebePlani = async (req, res) => {
  const { error, value } = muhasebePlaniSchema.validate(req.body || {}, { abortEarly: true });
  if (error) return res.status(400).json({ code: 'INVALID_REQUEST', message: formatJoiError(error, CUSTOM_LABELS) });
  try {
    const plan = await updateTenantAccountingPlan(pool, req.user, value, { ip_adresi: extractClientIp(req) });
    return res.status(200).json({ message: 'Muhasebe hesap planı güncellendi.', code: 'MUHASEBE_PLANI_GUNCELLENDI', plan });
  } catch (err) {
    return handleControllerError(res, err, 'MUHASEBE PLANI GUNCELLEME');
  }
};

const exportMuhasebeMahsupCsv = async (req, res) => {
  const { error, value } = mahsupQuerySchema.validate(req.query || {}, { abortEarly: true });
  if (error) return res.status(400).json({ code: 'INVALID_REQUEST', message: formatJoiError(error, CUSTOM_LABELS) });
  try {
    const out = await generateErpJournalCsv(pool, req.user, value);
    await logAuditEvent(req, { eylem: 'MUHASEBE_MAHSUP_DISA_AKTARIM', varlik_tipi: 'rapor', varlik_id: req.user?.org_id ?? null, ozet: `ERP mahsup fişi dışa aktarıldı (${out.rowCount} satır).`, detay: { profil: value.profil || 'LOGO_TIGER', kapsam: value.kapsam || 'TUMU', satir_sayisi: out.rowCount, dengeli: out.balanced } });
    const enc = encodeURIComponent(out.fileName);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.fileName}"; filename*=UTF-8''${enc}`, 'X-Export-Count': String(out.rowCount), 'X-Journal-Balanced': out.balanced ? '1' : '0', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Expose-Headers': 'Content-Disposition, X-Export-Count, X-Journal-Balanced' });
    return res.status(200).send(out.csvText);
  } catch (err) {
    return handleControllerError(res, err, 'ERP MAHSUP EXPORT');
  }
};

module.exports = { reconcileEfaturaXmlBatch, getMuhasebePlani, updateMuhasebePlani, exportMuhasebeMahsupCsv };
