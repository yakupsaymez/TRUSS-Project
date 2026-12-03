const pool = require('../../db');
const Joi = require('joi');
const AppError = require('../../utils/AppError');
const { formatJoiError } = require('../../utils/joiTrFormatter');
const withTransaction = require('../../utils/withTransaction');
const { logAuditEvent, extractClientIp, sanitizeDetail } = require('../../services/auditService');
const { assignVehicleTx, unassignVehicleTx } = require('../../services/handoverWriteService');
const { isOrgReadOnlySuspended } = require('../../services/tenantProvisioningService');
const { ensureManagerOrgId } = require('./adminHelpers');
const { mapPgErrorToAppError } = require('../../middlewares/errorHandler');

const DURUM_VAL = ['OK', 'KUSURLU', 'KRITIK'];
const assignSchema = Joi.object({
  arac_id: Joi.number().integer().positive().required(),
  sofor_user_id: Joi.number().integer().positive().required(),
  atanma_tarihi: Joi.string().trim().optional().allow(null, ''),
  muayene: Joi.object({
    muayene_tarihi: Joi.alternatives().try(Joi.string().trim().min(10).max(32), Joi.date()).required(),
    sayac_degeri: Joi.number().min(0).max(2147483647).required(),
    genel_sonuc: Joi.string().valid('TEMIZ', 'KUSURLU', 'KRITIK').optional(),
    lastik_durumu: Joi.string().valid(...DURUM_VAL).default('OK'),
    fren_durumu: Joi.string().valid(...DURUM_VAL).default('OK'),
    aydinlatma_durumu: Joi.string().valid(...DURUM_VAL).default('OK'),
    sivi_sizinti_durumu: Joi.string().valid(...DURUM_VAL).default('OK'),
    kaporta_cam_durumu: Joi.string().valid(...DURUM_VAL).default('OK'),
    guvenlik_ekipman_durumu: Joi.string().valid(...DURUM_VAL).default('OK'),
    evrak_ruhsat_durumu: Joi.string().valid(...DURUM_VAL).default('OK'),
    kabin_temizlik_durumu: Joi.string().valid(...DURUM_VAL).default('OK'),
    notlar: Joi.string().max(2000).allow('', null).optional(),
    belge_anahtarlari: Joi.array().items(Joi.string().trim().max(255)).optional(),
  }).optional(),
});

const updateOrgSchema = Joi.object({
  unvan: Joi.string().trim().min(2).max(200).required(),
  vergi_no: Joi.string().trim().pattern(/^\d{10,11}$/).allow('', null).optional()
    .messages({ 'string.pattern.base': 'Vergi numarası 10 veya 11 haneli rakamlardan oluşmalıdır.' }),
  fatura_eposta: Joi.string().trim().lowercase().email({ tlds: { allow: false } }).max(160).allow('', null).optional()
    .messages({ 'string.email': 'Fatura e-posta adresi geçerli bir formatta olmalıdır.' }),
  adres: Joi.string().trim().max(400).allow('', null).optional(),
});

const handleErr = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
  const pgMapped = mapPgErrorToAppError(err);
  if (pgMapped) return res.status(pgMapped.statusCode).json(pgMapped.toBody());
  console.error(`${label} hatası:`, err);
  return res.status(500).json({ message: 'Sunucu hatası oluştu.' });
};

const resolveActorWithOrg = async (req) => {
  const orgId = req.user?.org_id || (await ensureManagerOrgId(req.user?.user_id));
  if (!orgId) throw new AppError(404, 'ORG_NOT_FOUND', 'Yönetici organizasyonu bulunamadı.');
  return { ...req.user, org_id: orgId };
};

const assignVehicleToDriver = async (req, res) => {
  const { error, value } = assignSchema.validate(req.body || {}, { convert: true, stripUnknown: true });
  if (error) return res.status(400).json({ message: formatJoiError(error) });
  try {
    const actor = await resolveActorWithOrg(req);
    const out = await withTransaction((client) => assignVehicleTx(client, actor, value));
    if (out.auditCtx) await logAuditEvent(req, out.auditCtx);
    if (out.woAuditCtx) await logAuditEvent(req, out.woAuditCtx);
    const body = { message: 'Araç şoföre başarıyla zimmetlendi.', assignment: out.assignment };
    if (out.muayene) body.muayene = out.muayene;
    if (out.is_emri) body.is_emri = out.is_emri;
    return res.status(201).json(body);
  } catch (err) {
    return handleErr(res, err, 'Araç zimmetleme');
  }
};

const unassignVehicle = async (req, res) => {
  const paramCheck = Joi.object({ arac_id: Joi.number().integer().positive().required() }).validate(req.params);
  if (paramCheck.error) return res.status(400).json({ message: formatJoiError(paramCheck.error) });
  try {
    const actor = await resolveActorWithOrg(req);
    const out = await withTransaction((client) => unassignVehicleTx(client, actor, paramCheck.value));
    if (out.auditCtx) await logAuditEvent(req, out.auditCtx);
    return res.status(200).json({ message: 'Araç zimmeti kaldırıldı.', assignment: out.assignment });
  } catch (err) {
    return handleErr(res, err, 'Araç zimmet kaldırma');
  }
};

const getOrganization = async (req, res) => {
  try {
    const actor = await resolveActorWithOrg(req);
    const result = await pool.query(
      `SELECT o.org_id, o.unvan, o.vergi_no, o.plan_tipi, o.aktif, o.olusturulma_tarihi,
              meta.detay_json->>'fatura_eposta' AS fatura_eposta,
              meta.detay_json->>'adres' AS adres,
              (SELECT COUNT(*)::int FROM users u WHERE u.org_id = o.org_id) AS uye_sayisi,
              (SELECT COUNT(*)::int FROM araclar a WHERE a.org_id = o.org_id AND a.arsivlendi_mi = FALSE) AS arac_sayisi
       FROM organizations o
       LEFT JOIN LATERAL (
         SELECT dk.detay_json FROM denetim_kayitlari dk
         WHERE dk.org_id = o.org_id AND dk.eylem IN ('ORGANIZASYON_GUNCELLENDI', 'TENANT_PROVISIONED') AND dk.detay_json IS NOT NULL
           AND (dk.detay_json ? 'fatura_eposta' OR dk.detay_json ? 'adres')
         ORDER BY dk.olusturma_tarihi DESC, dk.denetim_id DESC LIMIT 1
       ) meta ON TRUE
       WHERE o.org_id = $1 LIMIT 1`,
      [actor.org_id]
    );
    if (result.rowCount === 0) return res.status(404).json({ message: 'Organizasyon bulunamadı.' });
    const row = result.rows[0];
    const orgSuspended = await isOrgReadOnlySuspended(actor.org_id);
    const orgAktif = Boolean(row.aktif !== false && !orgSuspended);
    return res.status(200).json({
      message: 'Organizasyon bilgisi alındı.',
      org_aktif: orgAktif,
      organization: { ...row, org_aktif: orgAktif, fatura_eposta: row.fatura_eposta || null, adres: row.adres || null },
    });
  } catch (err) {
    return handleErr(res, err, 'Organizasyon okuma');
  }
};

const updateOrganization = async (req, res) => {
  if (req.user?.role !== 'SYSTEM_ADMIN') {
    return res.status(403).json({ code: 'FORBIDDEN_ROLE', message: 'Organizasyon profilini yalnızca Sistem Yöneticisi güncelleyebilir.' });
  }
  const rawBody = req.body || {};
  const { error, value } = updateOrgSchema.validate(rawBody, { stripUnknown: true });
  if (error) return res.status(422).json({ code: 'VALIDATION_ERROR', message: formatJoiError(error) });

  try {
    const actor = await resolveActorWithOrg(req);
    const hasFaturaProp = Object.prototype.hasOwnProperty.call(rawBody, 'fatura_eposta');
    const hasAdresProp = Object.prototype.hasOwnProperty.call(rawBody, 'adres');
    const vergiNo = value.vergi_no ? value.vergi_no.trim() : null;
    const ipAdresi = extractClientIp(req);

    const updatedOrg = await withTransaction(async (client) => {
      const lockRes = await client.query('SELECT org_id FROM organizations WHERE org_id = $1 FOR UPDATE', [actor.org_id]);
      if (lockRes.rowCount === 0) throw new AppError(404, 'ORG_NOT_FOUND', 'Organizasyon bulunamadı.');

      const prevMetaRes = await client.query(
        `SELECT detay_json FROM denetim_kayitlari
         WHERE org_id = $1 AND eylem IN ('ORGANIZASYON_GUNCELLENDI', 'TENANT_PROVISIONED') AND detay_json IS NOT NULL
           AND (detay_json ? 'fatura_eposta' OR detay_json ? 'adres')
         ORDER BY olusturma_tarihi DESC, denetim_id DESC LIMIT 1`,
        [actor.org_id]
      );
      const prevMeta = prevMetaRes.rows[0]?.detay_json || {};
      const nextFaturaEposta = hasFaturaProp
        ? (value.fatura_eposta ? value.fatura_eposta.trim().toLowerCase() : null)
        : (prevMeta.fatura_eposta ?? null);
      const nextAdres = hasAdresProp
        ? (value.adres ? value.adres.trim() : null)
        : (prevMeta.adres ?? null);

      const updRes = await client.query(
        `UPDATE organizations SET unvan = $1, vergi_no = $2 WHERE org_id = $3
         RETURNING org_id, unvan, vergi_no, plan_tipi, aktif, olusturulma_tarihi`,
        [value.unvan.trim(), vergiNo, actor.org_id]
      );
      const orgRow = updRes.rows[0];
      const detay = sanitizeDetail({
        unvan: orgRow.unvan,
        vergi_no: orgRow.vergi_no,
        fatura_eposta: nextFaturaEposta,
        adres: nextAdres,
      });

      await client.query(
        `INSERT INTO denetim_kayitlari (
           org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json, ip_adresi
         ) VALUES ($1, $2, $3, $4, 'ORGANIZASYON_GUNCELLENDI', 'organization', $5, $6, $7::jsonb, $8)`,
        [
          actor.org_id,
          actor.user_id ?? null,
          actor.email ? String(actor.email).trim().slice(0, 160) : null,
          actor.role ? String(actor.role).trim().slice(0, 40) : null,
          actor.org_id,
          `"${orgRow.unvan}" organizasyon profili güncellendi.`,
          JSON.stringify(detay),
          ipAdresi,
        ]
      );

      return { ...orgRow, fatura_eposta: nextFaturaEposta, adres: nextAdres };
    });

    return res.status(200).json({ message: 'Organizasyon profili güncellendi.', organization: updatedOrg });
  } catch (err) {
    return handleErr(res, err, 'Organizasyon güncelleme');
  }
};

module.exports = { assignVehicleToDriver, unassignVehicle, getOrganization, updateOrganization };
