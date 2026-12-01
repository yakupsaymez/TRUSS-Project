const AppError = require('../utils/AppError');
const withTransaction = require('../utils/withTransaction');
const { logAuditEvent } = require('../services/auditService');
const { isOrgReadOnlySuspended } = require('../services/tenantProvisioningService');
const { SUSPENDED_READ_ONLY_MESSAGE } = require('../middlewares/tenantReadOnlyGuard');
const { mapPgErrorToAppError } = require('../middlewares/errorHandler');
const { SUPPORTED_PROVIDERS, MAX_TELEMATICS_BATCH } = require('../services/telematicsPayloadParser');
const {
  REPLAY_WINDOW_SECONDS, resolveTenantTelematicsEpoch, deriveTenantTelematicsSecret,
  verifyTelematicsWebhookSignature, ingestTelematicsBatch,
} = require('../services/telematicsIngestService');

const handleTelematicsError = (res, err, label) => {
  if (err instanceof AppError) return res.status(err.statusCode).json({ ...err.toBody(), error: err.message });
  const pgMapped = mapPgErrorToAppError(err);
  if (pgMapped) return res.status(pgMapped.statusCode).json({ ...pgMapped.toBody(), error: pgMapped.message });
  console.error(`${label}:`, err);
  return res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Sunucu hatası' });
};

const canManageTelematicsIngest = (user) => {
  if (!user?.org_id || !user?.user_id) return false;
  if (user.role === 'SYSTEM_ADMIN') return true;
  if (user.role !== 'FLEET_MANAGER') return false;
  const y = user.yetkiler && typeof user.yetkiler === 'object' && !Array.isArray(user.yetkiler) ? user.yetkiler : {};
  return !(y.envanter === false && y.bakim === false && y.yakit === false);
};

const getTelematicsConfig = async (req, res) => {
  try {
    const orgId = Number(req.user?.org_id);
    const epoch = resolveTenantTelematicsEpoch(orgId);
    const signingSecret = deriveTenantTelematicsSecret(orgId);
    const webhookPath = `/api/telematik/webhook/${orgId}`;
    const host = typeof req.get === 'function' ? req.get('host') : null;
    const webhookUrl = host ? `${req.protocol || 'https'}://${host}${webhookPath}` : webhookPath;

    await logAuditEvent(req, {
      eylem: 'TELEMATIK_ANAHTAR_GORUNTULENDI',
      varlik_tipi: 'organizations',
      varlik_id: orgId,
      org_id: orgId,
      ozet: `Kurum (#${orgId}) telematik webhook imzalama yapılandırması görüntülendi.`,
      detay: { epoch, webhook_path: webhookPath },
    });

    return res.status(200).json({
      orgId, epoch, webhookPath, webhookUrl, signingSecret,
      replayWindowSeconds: REPLAY_WINDOW_SECONDS, maxBatchSize: MAX_TELEMATICS_BATCH, supportedProviders: SUPPORTED_PROVIDERS,
      headers: { timestamp: 'X-Truss-Timestamp', signature: 'X-Truss-Signature' },
      signatureTemplate: 'sha256=HMAC_SHA256(signingSecret, "<unix_ts>.<raw_body>")',
    });
  } catch (err) {
    return handleTelematicsError(res, err, 'Telematik Yapılandırma Hatası');
  }
};

const postTelematicsIngest = async (req, res) => {
  try {
    if (!canManageTelematicsIngest(req.user)) {
      throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Telematik veri aktarımı için filo-operasyon yetkiniz bulunmamaktadır.');
    }
    const rawBody = req.body;
    const provider = (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody) && rawBody.provider) || req.query?.provider || 'AUTO';
    const rawInput = typeof rawBody === 'string' ? { csvText: rawBody } : rawBody;
    const summary = await withTransaction((client) =>
      ingestTelematicsBatch(client, {
        orgId: req.user.org_id, actorUserId: req.user.user_id, actorRole: req.user.role,
        actorEmail: req.user.email, ipAddress: req.ip, provider, rawInput,
      })
    );
    return res.status(200).json(summary);
  } catch (err) {
    return handleTelematicsError(res, err, 'Telematik Aktarım Hatası');
  }
};

const postTelematicsWebhook = async (req, res) => {
  try {
    const orgId = Number(req.params?.orgId);
    if (!Number.isInteger(orgId) || orgId <= 0) throw new AppError(400, 'INVALID_ORG_ID', 'Geçersiz kurum kimliği.');
    if (await isOrgReadOnlySuspended(orgId)) {
      return res.status(403).json({ code: 'TENANT_READ_ONLY_SUSPENDED', error: SUSPENDED_READ_ONLY_MESSAGE, message: SUSPENDED_READ_ONLY_MESSAGE });
    }
    const rawBodyString = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : (typeof req.rawBody === 'string' ? req.rawBody : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {})));

    verifyTelematicsWebhookSignature({
      orgId, timestampHeader: req.headers?.['x-truss-timestamp'],
      signatureHeader: req.headers?.['x-truss-signature'], rawBodyString,
    });

    let provider = req.query?.provider || 'AUTO';
    if (!req.query?.provider && rawBodyString.trim().startsWith('{')) {
      try { const parsed = JSON.parse(rawBodyString); if (parsed?.provider) provider = parsed.provider; } catch { /* parser handles */ }
    }
    const summary = await withTransaction((client) =>
      ingestTelematicsBatch(client, { orgId, actorUserId: null, actorRole: 'WEBHOOK', ipAddress: req.ip, provider, rawInput: rawBodyString })
    );
    return res.status(200).json(summary);
  } catch (err) {
    return handleTelematicsError(res, err, 'Telematik Webhook Hatası');
  }
};

module.exports = { getTelematicsConfig, postTelematicsIngest, postTelematicsWebhook };
