const { buildVehicleAccessFilter } = require('../middlewares/rbacMiddleware');
const { normalizePlate, createCsvError } = require('../utils/csvTrHelpers');
const { round2 } = require('../utils/csvImportDbHelpers');
const { normalizeTrPlateKey } = require('./uttsFuelStatementParser');

const ALLOWED_DEDUPE_MODES = new Set(['skip', 'reject']);

const normalizeDedupeMode = (raw) => {
  const mode = String(raw || 'skip').trim().toLowerCase();
  if (!ALLOWED_DEDUPE_MODES.has(mode)) throw createCsvError(400, 'INVALID_DEDUPE_MODE', `Geçersiz tekilleştirme kipi: ${raw}`);
  return mode;
};

const to2DecString = (val) => {
  const n = Number(val);
  return Number.isFinite(n) ? (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2) : '0.00';
};

const buildFuelDedupeKey = (aracId, normalizedDateKey, litre, tutar) =>
  `${Number(aracId)}|${String(normalizedDateKey)}|${to2DecString(litre)}|${to2DecString(tutar)}`;

const loadAccessibleVehiclesByTrPlate = async (db, user) => {
  const { clause, params } = buildVehicleAccessFilter(user, 1);
  const res = await db.query(
    `SELECT a.arac_id, a.org_id, a.plaka, a.sayac_tipi, a.arsivlendi_mi,
            COALESCE(a.guncel_km, 0)::numeric(12,1) AS guncel_km,
            COALESCE(a.guncel_calisma_saati, 0)::numeric(12,1) AS guncel_calisma_saati,
            a.depo_kapasitesi_l, a.hedef_tuketim, v.yakit_tipi AS arac_yakit_tipi
     FROM araclar a
     LEFT JOIN ref_arac_varyantlari v ON v.varyant_id = a.varyant_id
     WHERE (${clause})`,
    params
  );
  const byPlate = new Map();
  for (const r of res.rows) {
    const trKey = normalizeTrPlateKey(r.plaka);
    const rawKey = normalizePlate(r.plaka);
    if (trKey) byPlate.set(trKey, r);
    if (rawKey && !byPlate.has(rawKey)) byPlate.set(rawKey, r);
  }
  return byPlate;
};

const collectLockableVehicleIds = (parsedRows, byPlate) =>
  [...new Set(parsedRows.filter((r) => !r.neden_kodu && r.plaka && byPlate.has(r.plaka)).map((r) => byPlate.get(r.plaka).arac_id))].sort((a, b) => a - b);

const loadExistingFuelFingerprintsTx = async (db, orgIds, aracIds, minTarih, maxTarih) => {
  const sigs = new Set();
  if (!aracIds.length || !orgIds.length || !minTarih || !maxTarih) return sigs;
  const res = await db.query(
    `SELECT y.arac_id,
            TO_CHAR(y.tarih, 'YYYY-MM-DD') AS istanbul_tarih_gunu,
            y.litre::numeric(12,2)::text AS litre_2dec,
            y.tutar::numeric(14,2)::text AS tutar_2dec
     FROM yakitlar y
     INNER JOIN araclar a ON a.arac_id = y.arac_id
     WHERE a.org_id = ANY($1::int[])
       AND y.arac_id = ANY($2::int[])
       AND y.tarih >= $3::date
       AND y.tarih <= $4::date`,
    [orgIds, aracIds, minTarih, maxTarih]
  );
  for (const r of res.rows) sigs.add(buildFuelDedupeKey(r.arac_id, r.istanbul_tarih_gunu, r.litre_2dec, r.tutar_2dec));
  return sigs;
};

const partitionDedupeCandidates = (plateMatched, existingSet) => {
  const uniqueCandidates = [], duplicateItems = [], batchSeen = new Set();
  for (const item of plateMatched) {
    const fp = buildFuelDedupeKey(item.vehicle.arac_id, item.row.tarih, item.row.litre2Dec ?? item.row.litre, item.row.tutar2Dec ?? item.row.tutar);
    if (batchSeen.has(fp)) {
      duplicateItems.push({ item, neden_kodu: 'DUPLICATE_IN_BATCH', neden_mesaj: 'Aynı yükleme paketi içinde aynı araç, tarih, litre ve tutara sahip mükerrer satır atlandı.' });
      continue;
    }
    batchSeen.add(fp);
    if (existingSet.has(fp)) {
      duplicateItems.push({ item, neden_kodu: 'ALREADY_IMPORTED', neden_mesaj: 'Aynı araç, tarih, litre ve tutara sahip ikmal kaydı veritabanında zaten mevcut.' });
      continue;
    }
    uniqueCandidates.push(item);
  }
  return { uniqueCandidates, duplicateItems };
};

const stripInternalFuelRows = (rows) => rows.map(({ _rawLitre2Dec, _rawTutar2Dec, _rawTutar, _rawFaturaNo, ...rest }) => {
  void _rawLitre2Dec; void _rawTutar2Dec; void _rawTutar; void _rawFaturaNo;
  return rest;
});

const summarizeFuelImport = (results, accepted, canFinance, detectedProfile, skippedDuplicates) => ({
  toplam: results.length,
  mukerrer: skippedDuplicates,
  skippedDuplicates,
  hatali: results.filter((r) => r.durum === 'hatali').length,
  toplam_litre: round2(accepted.reduce((s, r) => s + Number(r.litre || 0), 0)),
  toplam_tutar: canFinance ? round2(accepted.reduce((s, r) => s + Number(r._rawTutar ?? r.tutar ?? 0), 0)) : null,
  detectedProfile,
});

module.exports = {
  normalizeDedupeMode, to2DecString, buildFuelDedupeKey, loadAccessibleVehiclesByTrPlate,
  collectLockableVehicleIds, loadExistingFuelFingerprintsTx, partitionDedupeCandidates,
  stripInternalFuelRows, summarizeFuelImport,
};
