const crypto = require('node:crypto');
const AppError = require('../utils/AppError');
const { getJwtSecret } = require('../utils/jwtSecret');
const { isOrgReadOnlySuspended } = require('./tenantProvisioningService');
const { SUSPENDED_READ_ONLY_MESSAGE } = require('../middlewares/tenantReadOnlyGuard');
const { normalizeMeterValue, assertMeterChronologyTx } = require('./meterSyncService');
const { normalizeTrPlateKey } = require('./uttsFuelStatementParser');
const { parseTelematicsPayload } = require('./telematicsPayloadParser');

const REPLAY_WINDOW_SECONDS = 300;
const HEX_SIG_RE = /^sha256=([0-9a-fA-F]{64})$/;

function resolveTelematicsMasterSecret(env = process.env) {
  const explicit = typeof env?.TELEMATICS_WEBHOOK_SECRET === 'string' ? env.TELEMATICS_WEBHOOK_SECRET.trim() : '';
  return explicit || crypto.createHmac('sha256', getJwtSecret(env)).update('truss-telematics-master-v1').digest('hex');
}

function resolveTenantTelematicsEpoch(orgId, env = process.env) {
  const raw = env?.TELEMATICS_TENANT_EPOCHS;
  if (!raw) return '1';
  let mapObj = null;
  if (typeof raw === 'object' && !Array.isArray(raw)) mapObj = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) { try { mapObj = JSON.parse(trimmed); } catch { mapObj = null; } }
    else mapObj = Object.fromEntries(trimmed.split(',').map((p) => p.split(/[:=]/).map((s) => s.trim())).filter(([k, v]) => k && v));
  }
  const clean = mapObj?.[String(orgId)] !== undefined && mapObj?.[String(orgId)] !== null ? String(mapObj[String(orgId)]).trim() : '';
  return clean && /^[A-Za-z0-9._-]{1,32}$/.test(clean) ? clean : '1';
}

function deriveTenantTelematicsSecret(orgId, { env = process.env } = {}) {
  const parsedOrgId = Number(orgId);
  if (!Number.isInteger(parsedOrgId) || parsedOrgId <= 0) throw new AppError(400, 'INVALID_ORG_ID', 'Geçerli pozitif kurum kimliği zorunludur.');
  const epoch = resolveTenantTelematicsEpoch(parsedOrgId, env);
  return crypto.createHmac('sha256', resolveTelematicsMasterSecret(env)).update(`truss-telematics:org:${parsedOrgId}:v:${epoch}`).digest('hex');
}

function signTelematicsWebhookPayload({ secret, timestampSec, rawBodyString }) {
  return `sha256=${crypto.createHmac('sha256', String(secret)).update(`${timestampSec}.${String(rawBodyString ?? '')}`).digest('hex')}`;
}

function verifyTelematicsWebhookSignature({ orgId, timestampHeader, signatureHeader, rawBodyString, nowSec = Math.floor(Date.now() / 1000), env = process.env }) {
  const tsRaw = typeof timestampHeader === 'number' ? String(timestampHeader) : String(timestampHeader ?? '').trim();
  if (!/^\d{9,12}$/.test(tsRaw)) throw new AppError(401, 'TELEMATICS_TIMESTAMP_EXPIRED', 'Telematik zaman damgası geçerli saniye biçiminde olmalıdır.');
  const ts = Number(tsRaw);
  if (!Number.isSafeInteger(ts) || Math.abs(nowSec - ts) > REPLAY_WINDOW_SECONDS) {
    throw new AppError(401, 'TELEMATICS_TIMESTAMP_EXPIRED', 'Telematik zaman damgası 5 dakikalık geçerlilik penceresi dışındadır.');
  }
  const sigMatch = typeof signatureHeader === 'string' ? HEX_SIG_RE.exec(signatureHeader.trim()) : null;
  if (!sigMatch) throw new AppError(401, 'TELEMATICS_SIGNATURE_INVALID', 'Telematik güvenlik imzası başlığı geçersiz biçimdedir.');
  const expected = signTelematicsWebhookPayload({ secret: deriveTenantTelematicsSecret(orgId, { env }), timestampSec: ts, rawBodyString });
  const expectedBuf = Buffer.from(expected, 'utf8'), providedBuf = Buffer.from(`sha256=${sigMatch[1].toLowerCase()}`, 'utf8');
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    throw new AppError(401, 'TELEMATICS_SIGNATURE_INVALID', 'Telematik güvenlik imzası doğrulanamadı.');
  }
  return { orgId: Number(orgId), timestampSec: ts, epoch: resolveTenantTelematicsEpoch(orgId, env) };
}

async function ingestTelematicsBatch(client, {
  orgId, actorUserId = null, actorRole = 'WEBHOOK', actorEmail = null, ipAddress = null,
  provider = 'AUTO', rawInput, now = new Date(), env = process.env,
} = {}) {
  const parsedOrgId = Number(orgId);
  if (!Number.isInteger(parsedOrgId) || parsedOrgId <= 0) throw new AppError(400, 'INVALID_ORG_ID', 'Geçerli kurum kimliği zorunludur.');
  const orgRes = await client.query('SELECT org_id, unvan, aktif FROM organizations WHERE org_id = $1', [parsedOrgId]);
  if (orgRes.rowCount === 0) throw new AppError(404, 'ORGANIZATION_NOT_FOUND', 'Kurum bulunamadı.');
  if (orgRes.rows[0].aktif === false || (await isOrgReadOnlySuspended(parsedOrgId, { dbPool: client, env }))) {
    throw new AppError(403, 'TENANT_READ_ONLY_SUSPENDED', SUSPENDED_READ_ONLY_MESSAGE);
  }

  const { detectedProvider, records } = parseTelematicsPayload(rawInput, { provider, now });
  const fleetRes = await client.query('SELECT arac_id, plaka FROM araclar WHERE org_id = $1', [parsedOrgId]);
  const plateMap = new Map();
  for (const row of fleetRes.rows) {
    const norm = normalizeTrPlateKey(row.plaka);
    if (norm && !plateMap.has(norm)) plateMap.set(norm, Number(row.arac_id));
  }

  const matchedIds = [...new Set(records.filter((r) => r.valid && plateMap.has(r.plate)).map((r) => plateMap.get(r.plate)))].sort((a, b) => a - b);
  const lockedVehicles = new Map();
  if (matchedIds.length > 0) {
    const lockRes = await client.query(
      `SELECT arac_id, org_id, plaka, sayac_tipi, guncel_km, guncel_calisma_saati, son_enlem, son_boylam, son_konum_adi, son_konum_zamani, arsivlendi_mi
       FROM araclar WHERE org_id = $1 AND arac_id = ANY($2::int[]) ORDER BY arac_id ASC FOR UPDATE`,
      [parsedOrgId, matchedIds]
    );
    for (const row of lockRes.rows) lockedVehicles.set(Number(row.arac_id), { ...row });
  }

  const results = new Array(records.length);
  let updatedCount = 0, coordsOnlyCount = 0, skippedCount = 0;
  const execQueue = [...records].sort((a, b) => ((a.epochMs ?? 0) - (b.epochMs ?? 0)) || (a.index - b.index));

  for (let stepIdx = 0; stepIdx < execQueue.length; stepIdx += 1) {
    const rec = execQueue[stepIdx];
    if (!rec.valid) {
      skippedCount += 1;
      results[rec.index] = { index: rec.index, plaka: rec.plate || rec.rawPlate, aracId: null, status: rec.errorCode, message: rec.reason };
      continue;
    }
    const aracId = plateMap.get(rec.plate), arac = aracId ? lockedVehicles.get(aracId) : null;
    if (!arac) {
      skippedCount += 1;
      results[rec.index] = { index: rec.index, plaka: rec.plate, aracId: null, status: 'UNMATCHED_PLATE', message: 'Plaka bu kuruma ait envanterde bulunamadı.' };
      continue;
    }
    if (arac.arsivlendi_mi) {
      skippedCount += 1;
      results[rec.index] = { index: rec.index, plaka: arac.plaka, aracId, status: 'SKIPPED_ARCHIVED', message: 'Arşivlenmiş araç güncellenemez.' };
      continue;
    }
    const unit = arac.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
    if ((unit === 'KM' && !rec.hasKm && rec.hasSmh) || (unit === 'SMH' && !rec.hasSmh && rec.hasKm)) {
      skippedCount += 1;
      results[rec.index] = { index: rec.index, plaka: arac.plaka, aracId, unit, status: 'SKIPPED_UNIT_MISMATCH', message: `Araç sayaç tipi (${unit}) ile gönderilen birim uyuşmuyor.` };
      continue;
    }

    const rawMeter = unit === 'SMH' ? (rec.hasSmh ? rec.smh : null) : (rec.hasKm ? rec.km : null);
    const currentMeter = Number(unit === 'SMH' ? arac.guncel_calisma_saati || 0 : arac.guncel_km || 0);
    const spName = `sp_tel_${stepIdx}`;
    await client.query(`SAVEPOINT ${spName}`);
    try {
      if (rawMeter === null || Math.abs(rawMeter - currentMeter) < 1e-6) {
        if (rec.hasCoords) {
          await client.query(
            `UPDATE araclar SET son_enlem = $1, son_boylam = $2, son_konum_adi = COALESCE($3, son_konum_adi), son_konum_zamani = $4::timestamptz WHERE arac_id = $5 AND org_id = $6`,
            [rec.lat, rec.lng, rec.locationName, rec.recordedAtIso, aracId, parsedOrgId]
          );
          await client.query(`RELEASE SAVEPOINT ${spName}`);
          Object.assign(arac, { son_enlem: rec.lat, son_boylam: rec.lng, son_konum_adi: rec.locationName ?? arac.son_konum_adi, son_konum_zamani: rec.recordedAtIso });
          coordsOnlyCount += 1;
          results[rec.index] = { index: rec.index, plaka: arac.plaka, aracId, unit, meterValue: currentMeter, lat: rec.lat, lng: rec.lng, status: 'COORDS_ONLY' };
        } else {
          await client.query(`RELEASE SAVEPOINT ${spName}`);
          skippedCount += 1;
          results[rec.index] = { index: rec.index, plaka: arac.plaka, aracId, unit, meterValue: currentMeter, status: 'NO_OP_UNCHANGED' };
        }
        continue;
      }

      const normalized = normalizeMeterValue(rawMeter, unit);
      if (normalized < currentMeter - 1e-6) throw new AppError(422, 'SAYAC_KRONOLOJI_IHLALI', 'Sayaç geriye gidemez.');
      await assertMeterChronologyTx(client, { aracId, tarih: rec.okumaTarihi, deger: normalized, sayacTipi: unit });

      const note = `[TELEMATIK:${detectedProvider}]${rec.deviceId ? ` cihaz:${rec.deviceId}` : ''}${rec.locationName ? ` konum:${rec.locationName}` : ''}`.slice(0, 500);
      await client.query(
        `INSERT INTO sayac_okumalari (org_id, arac_id, okuyan_user_id, sayac_tipi, sayac_degeri, onceki_deger, kaynak, okuma_tarihi, notlar) VALUES ($1, $2, $3, $4, $5, $6, 'MANUEL', $7::date, $8)`,
        [parsedOrgId, aracId, actorUserId || null, unit, normalized, currentMeter, rec.okumaTarihi, note]
      );
      const col = unit === 'SMH' ? 'guncel_calisma_saati' : 'guncel_km';
      if (rec.hasCoords) {
        await client.query(
          `UPDATE araclar SET ${col} = GREATEST(COALESCE(${col}, 0), $1::numeric(12,1)), son_enlem = $2, son_boylam = $3, son_konum_adi = COALESCE($4, son_konum_adi), son_konum_zamani = $5::timestamptz WHERE arac_id = $6 AND org_id = $7`,
          [normalized, rec.lat, rec.lng, rec.locationName, rec.recordedAtIso, aracId, parsedOrgId]
        );
        Object.assign(arac, { [col]: normalized, son_enlem: rec.lat, son_boylam: rec.lng, son_konum_adi: rec.locationName ?? arac.son_konum_adi, son_konum_zamani: rec.recordedAtIso });
      } else {
        await client.query(`UPDATE araclar SET ${col} = GREATEST(COALESCE(${col}, 0), $1::numeric(12,1)) WHERE arac_id = $2 AND org_id = $3`, [normalized, aracId, parsedOrgId]);
        arac[col] = normalized;
      }
      await client.query(`RELEASE SAVEPOINT ${spName}`);
      updatedCount += 1;
      results[rec.index] = { index: rec.index, plaka: arac.plaka, aracId, unit, previousMeter: currentMeter, meterValue: normalized, lat: rec.lat, lng: rec.lng, status: 'UPDATED' };
    } catch (err) {
      await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
      await client.query(`RELEASE SAVEPOINT ${spName}`);
      if (err instanceof AppError && err.code === 'SAYAC_KRONOLOJI_IHLALI') {
        skippedCount += 1;
        results[rec.index] = { index: rec.index, plaka: arac.plaka, aracId, unit, previousMeter: currentMeter, attemptedMeter: rawMeter, status: 'SKIPPED_STALE_METER', message: err.message };
      } else if (err instanceof AppError && err.code === 'INVALID_ODOMETER') {
        skippedCount += 1;
        results[rec.index] = { index: rec.index, plaka: arac.plaka, aracId, unit, status: 'INVALID_METER', message: err.message };
      } else throw err;
    }
  }

  await client.query(
    `INSERT INTO denetim_kayitlari (org_id, user_id, kullanici_eposta, kullanici_rol, eylem, varlik_tipi, varlik_id, ozet, detay_json, ip_adresi) VALUES ($1, $2, $3, $4, 'TELEMATIK_PAKET_ISLENDI', 'arac', NULL, $5, $6::jsonb, $7)`,
    [
      parsedOrgId, actorUserId || null, actorEmail ? String(actorEmail).slice(0, 160) : null, String(actorRole || 'WEBHOOK').slice(0, 40),
      `${detectedProvider} telematik paketi işlendi (${updatedCount} sayaç, ${coordsOnlyCount} konum, ${skippedCount} atlanan).`,
      JSON.stringify({ provider: detectedProvider, totalReceived: records.length, updatedCount, coordsOnlyCount, skippedCount }),
      ipAddress ? String(ipAddress).slice(0, 64) : null,
    ]
  );
  return { detectedProvider, totalReceived: records.length, updatedCount, coordsOnlyCount, skippedCount, results };
}

module.exports = {
  REPLAY_WINDOW_SECONDS, resolveTelematicsMasterSecret, resolveTenantTelematicsEpoch,
  deriveTenantTelematicsSecret, signTelematicsWebhookPayload, verifyTelematicsWebhookSignature, ingestTelematicsBatch,
};
