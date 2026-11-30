const AppError = require('../utils/AppError');
const { reportServerError } = require('../services/opsTelemetryService');

const UNIQUE_CONSTRAINT_MAP = Object.freeze({
  organizations_vergi_no_key: { code: 'TAX_NUMBER_EXISTS', message: 'Bu vergi numarası başka bir organizasyonda kayıtlı.' },
  users_email_key: { code: 'EMAIL_EXISTS', message: 'Bu e-posta adresi zaten kayıtlı.' },
  uq_araclar_org_plaka: { code: 'PLATE_ALREADY_EXISTS', message: 'Bu plaka organizasyonunuzda zaten kayıtlı.' },
  araclar_plaka_key: { code: 'PLATE_ALREADY_EXISTS', message: 'Bu plaka zaten kayıtlı.' },
  uq_sofor_tek_aktif_zimmet: { code: 'DRIVER_ALREADY_ASSIGNED', message: 'Bu şoförün başka bir araçta aktif zimmeti bulunmaktadır.' },
  uq_arac_tek_aktif_zimmet: { code: 'VEHICLE_ASSIGNMENT_CONFLICT', message: 'Bu araçta zaten aktif bir şoför zimmeti bulunmaktadır.' },
  uq_parca_takip_arac_adi: { code: 'DUPLICATE_PARCA', message: 'Bu araçta aynı isimli parça zaten mevcut.' },
  parca_takip_arac_id_parca_adi_key: { code: 'DUPLICATE_PARCA', message: 'Bu araçta aynı isimli parça zaten mevcut.' },
  uq_zimmet_muayene_tip: { code: 'HANDOVER_ALREADY_RECORDED', message: 'Bu zimmet için bu muayene tipi zaten kaydedilmiş.' },
  uq_is_emirleri_bakim: { code: 'WORKORDER_ALREADY_CLOSED', message: 'Bu iş emri zaten bir bakım kaydına bağlanarak kapatılmış.' },
});

/**
 * PostgreSQL SQLSTATE kodlarını tablo/sütun iç yapısını sızdırmadan kurumsal AppError nesnesine eşler.
 */
function mapPgErrorToAppError(err) {
  if (!err || typeof err.code !== 'string') return null;
  if (err.code === '23505') {
    const mapped = UNIQUE_CONSTRAINT_MAP[err.constraint] || {
      code: 'CONFLICT_DUPLICATE',
      message: 'Benzersizlik kısıtı ihlali: bu kayıt zaten mevcut.',
    };
    return new AppError(409, mapped.code, mapped.message);
  }
  if (err.code === '23503' || err.code === '23001') {
    return new AppError(409, 'REFERENCED_RECORD_LOCKED', 'İlişkili kayıtlar bulunduğu veya referans geçersiz olduğu için işlem tamamlanamadı.');
  }
  if (err.code === '23514') {
    return new AppError(422, 'CHECK_CONSTRAINT_VIOLATION', 'Gönderilen veri iş kurallarına ve alan sınırlarına uymuyor.');
  }
  if (err.code === '22P02' || err.code === '22003') {
    return new AppError(400, 'INVALID_DATA_FORMAT', 'Gönderilen veri biçimi veya sayısal aralık geçersiz.');
  }
  if (err.code === '22007' || err.code === '22008') {
    return new AppError(400, 'INVALID_DATE', 'Geçersiz tarih veya saat değeri.');
  }
  if (err.code === '22012') {
    return new AppError(422, 'DIVISION_BY_ZERO', 'Sıfıra bölme hatası engellendi.');
  }
  if (err.code === '40P01' || err.code === '40001') {
    return new AppError(409, 'CONCURRENCY_CONFLICT', 'Eşzamanlı işlem çakışması oluştu. Lütfen işlemi tekrar deneyin.');
  }
  return null;
}

/**
 * Eşleşmeyen /api/* rotaları için standart 404 JSON yanıtı döner.
 */
function apiNotFoundHandler(req, res) {
  return res.status(404).json({
    error: 'İstenen API uç noktası bulunamadı.',
    message: 'İstenen API uç noktası bulunamadı.',
    code: 'ENDPOINT_NOT_FOUND',
    requestId: req.requestId,
  });
}

/**
 * Express 5 merkezi hata yakalayıcı: iç detayları (SQLSTATE, stack, table) her ortamda gizler.
 */
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  const requestId = req.requestId;

  if (err?.status === 413 || err?.statusCode === 413 || err?.type === 'entity.too.large') {
    const msg = 'İstek boyutu izin verilen sınırı aşıyor.';
    return res.status(413).json({ error: msg, message: msg, code: 'PAYLOAD_TOO_LARGE', requestId });
  }
  if ((err instanceof SyntaxError || err?.type === 'entity.parse.failed') && (err?.status === 400 || err?.statusCode === 400) && 'body' in err) {
    const msg = 'Geçersiz JSON gövdesi.';
    return res.status(400).json({ error: msg, message: msg, code: 'INVALID_JSON', requestId });
  }
  if ((err instanceof AppError || (Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 500)) && err.statusCode >= 400 && err.statusCode < 500) {
    const body = typeof err.toBody === 'function'
      ? { ...err.toBody(), requestId }
      : { error: err.message, message: err.message, code: err.code, requestId };
    return res.status(err.statusCode).json(body);
  }

  const pgMapped = mapPgErrorToAppError(err);
  if (pgMapped) {
    return res.status(pgMapped.statusCode).json({ ...pgMapped.toBody(), requestId });
  }

  const statusCode = 500;
  if (statusCode >= 500) {
    void reportServerError({
      err,
      statusCode,
      method: req.method,
      path: req.originalUrl || req.url,
      orgId: req.user?.org_id || null,
      requestId,
    });
  }
  console.error('[TRUSS ERROR]', { requestId, message: err?.message, code: err?.code, detail: err?.detail, constraint: err?.constraint, table: err?.table, stack: err?.stack });
  const msg = 'Sunucu hatası oluştu.';
  return res.status(statusCode).json({ error: msg, message: msg, code: 'INTERNAL_ERROR', requestId });
}

module.exports = { apiNotFoundHandler, errorHandler, mapPgErrorToAppError };
