const pool = require('../db');
const { bugunTR } = require('../utils/dateUtils');
const { araclariKilitle } = require('../utils/odometerGuard');
const { syncVehicleMeterTx } = require('./meterSyncService');
const { hasFinanceAccess } = require('./docVaultService');
const { createCsvError } = require('../utils/csvTrHelpers');
const { loadUnifiedOdometerPoints, checkChronologyPoint, applyLockedVehicles } = require('../utils/csvImportDbHelpers');
const { toPosNum, evalTankOverflowRule, evalConsecutiveFillRule, evalHighConsumptionRule } = require('./fuelAnomalyRules');
const { evaluateBatchFuelAnomalies } = require('./fuelAnomalyService');
const { parseUttsFuelStatement } = require('./uttsFuelStatementParser');
const {
  normalizeDedupeMode, to2DecString, loadAccessibleVehiclesByTrPlate,
  collectLockableVehicleIds, loadExistingFuelFingerprintsTx, partitionDedupeCandidates,
  stripInternalFuelRows, summarizeFuelImport,
} = require('./fuelImportDedupeShield');

const cmpImportOrder = (a, b) => {
  if (a.tarih !== b.tarih) return a.tarih < b.tarih ? -1 : 1;
  const aNull = a.km === null ? 1 : 0, bNull = b.km === null ? 1 : 0;
  if (aNull !== bNull) return aNull - bNull;
  return a.km !== null && a.km !== b.km ? a.km - b.km : a.satir_no - b.satir_no;
};

const findPrevFuelPoint = (fuelPoints, tarih, km) => {
  let best = null;
  for (const p of fuelPoints) {
    if (p.tarih > tarih || (p.tarih === tarih && km !== null && p.km > km)) continue;
    if (!best || p.tarih > best.tarih || (p.tarih === best.tarih && p.km > best.km)) best = p;
  }
  return best;
};

const formatRow = (row, durum, extra = {}, canFinance = true) => ({
  satir_no: row.satir_no, plaka: row.plaka, plaka_ham: row.plaka_ham,
  arac_id: extra.arac_id ?? null, tarih: row.tarih, litre: row.litre,
  tutar: canFinance ? row.tutar : null, km: row.km, sayac: row.km,
  yakit_tipi: extra.yakit_tipi !== undefined ? extra.yakit_tipi : row.yakit_tipi,
  istasyon: row.istasyon, fatura_no: canFinance ? row.fatura_no : null, durum,
  onizleme_durumu: extra.onizleme_durumu ?? (durum === 'gecerli' ? 'READY' : 'ERROR'),
  neden_kodu: extra.neden_kodu ?? row.neden_kodu ?? null,
  neden_mesaj: extra.neden_mesaj ?? row.neden_mesaj ?? null,
  formul_notrlendi: row.formul_notrlendi || [],
  uyarilar: extra.uyarilar ?? [], yakit_id: extra.yakit_id ?? null,
});

const evaluateImportRows = async (db, parsedRows, byPlate, canFinance = true) => {
  const results = [], plateMatched = [];
  for (const row of parsedRows) {
    if (row.neden_kodu) { results.push(formatRow(row, 'hatali', {}, canFinance)); continue; }
    const vehicle = byPlate.get(row.plaka);
    if (!vehicle) {
      results.push(formatRow(row, 'hatali', { neden_kodu: 'PLAKA_BULUNAMADI', neden_mesaj: 'Plaka erişilebilir araçlar arasında bulunamadı.' }, canFinance));
      continue;
    }
    if (vehicle.arsivlendi_mi) {
      results.push(formatRow(row, 'hatali', { arac_id: vehicle.arac_id, neden_kodu: 'VEHICLE_ARCHIVED', neden_mesaj: 'Arşivlenmiş araca yakıt kaydı aktarılamaz.' }, canFinance));
      continue;
    }
    if (vehicle.sayac_tipi !== 'SMH' && row.km !== null && !Number.isInteger(row.km)) {
      results.push(formatRow(row, 'hatali', { arac_id: vehicle.arac_id, neden_kodu: 'GECERSIZ_SAYI', neden_mesaj: 'KM sayaçlı araçlarda sayaç değeri tam sayı olmalıdır.' }, canFinance));
      continue;
    }
    const yakitTipi = row.yakit_tipi || (vehicle.arac_yakit_tipi ? String(vehicle.arac_yakit_tipi).trim().slice(0, 50) : null);
    plateMatched.push({ row: { ...row, yakit_tipi: yakitTipi }, vehicle });
  }

  let uniqueCandidates = [];
  if (plateMatched.length > 0) {
    const aracIds = [...new Set(plateMatched.map((m) => m.vehicle.arac_id))];
    const orgIds = [...new Set(plateMatched.map((m) => m.vehicle.org_id).filter(Boolean))];
    const tarihler = plateMatched.map((m) => m.row.tarih).sort();
    const existingSet = await loadExistingFuelFingerprintsTx(db, orgIds, aracIds, tarihler[0], tarihler[tarihler.length - 1]);
    const part = partitionDedupeCandidates(plateMatched, existingSet);
    uniqueCandidates = part.uniqueCandidates;
    for (const dup of part.duplicateItems) {
      results.push(formatRow(dup.item.row, 'mukerrer', {
        arac_id: dup.item.vehicle.arac_id, onizleme_durumu: dup.neden_kodu,
        neden_kodu: dup.neden_kodu, neden_mesaj: dup.neden_mesaj,
      }, canFinance));
    }
  }

  const accepted = [];
  if (uniqueCandidates.length > 0) {
    const { allPoints, fuelPoints } = await loadUnifiedOdometerPoints(db, [...new Set(uniqueCandidates.map((c) => c.vehicle.arac_id))]);
    const todayTR = bugunTR(), byArac = new Map();
    for (const item of uniqueCandidates) {
      const list = byArac.get(item.vehicle.arac_id) || [];
      list.push(item); byArac.set(item.vehicle.arac_id, list);
    }
    for (const [aracId, items] of byArac.entries()) {
      items.sort((a, b) => cmpImportOrder(a.row, b.row));
      const pts = allPoints.get(aracId) || [], fPts = fuelPoints.get(aracId) || [];
      for (const { row, vehicle } of items) {
        const sayacTipi = vehicle.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
        if (row.km !== null) {
          const chk = checkChronologyPoint(pts, vehicle, row.tarih, row.km, todayTR);
          if (!chk.ok) { results.push(formatRow(row, 'hatali', { arac_id: aracId, neden_kodu: chk.neden_kodu, neden_mesaj: chk.neden_mesaj }, canFinance)); continue; }
          pts.push({ tarih: row.tarih, km: row.km });
        }
        const prevFuel = row.km !== null && row.km > 0 ? findPrevFuelPoint(fPts, row.tarih, row.km) : null;
        const uyarilar = [
          row.formul_notrlendi?.length ? { tip: 'formul_notrlendi', seviye: 'uyari', aciklama: `OWASP formül öneki nötrlendi (${row.formul_notrlendi.join(', ')}).` } : null,
          evalTankOverflowRule({ plaka: vehicle.plaka, depo: toPosNum(vehicle.depo_kapasitesi_l), litre: row.litre }),
          evalConsecutiveFillRule({ plaka: vehicle.plaka, curTarih: row.tarih, curKm: row.km, prev: prevFuel, sayacTipi }),
          evalHighConsumptionRule({ plaka: vehicle.plaka, curKm: row.km, prev: prevFuel, litre: row.litre, sayacTipi, hedef: toPosNum(vehicle.hedef_tuketim) }),
        ].filter(Boolean).map(({ tip, seviye, aciklama }) => ({ tip, seviye, aciklama }));

        if (row.km !== null && row.km > 0) fPts.push({ tarih: row.tarih, km: row.km });
        const validRow = formatRow(row, 'gecerli', { arac_id: aracId, uyarilar }, canFinance);
        validRow._rawLitre2Dec = row.litre2Dec || to2DecString(row.litre);
        validRow._rawTutar2Dec = row.tutar2Dec || to2DecString(row.tutar);
        validRow._rawTutar = row.tutar;
        validRow._rawFaturaNo = row.fatura_no;
        accepted.push(validRow);
        results.push(validRow);
      }
    }
  }
  accepted.sort(cmpImportOrder);
  results.sort((a, b) => a.satir_no - b.satir_no);
  return { accepted, results };
};

const previewFuelCsv = async (user, csvText, options = {}) => {
  const canFinance = hasFinanceAccess(user);
  const dedupeMode = normalizeDedupeMode(options.dedupeMode);
  const { sourceProfile, detectedProfile, rows: parsedRows } = parseUttsFuelStatement(csvText, options);
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const byPlate = await loadAccessibleVehiclesByTrPlate(client, user);
    const lockIds = collectLockableVehicleIds(parsedRows, byPlate);
    const lockMap = lockIds.length > 0 ? new Map((await araclariKilitle(client, lockIds)).map((l) => [l.arac_id, l])) : new Map();
    applyLockedVehicles(byPlate, lockMap);
    const { accepted, results } = await evaluateImportRows(client, parsedRows, byPlate, canFinance);
    await client.query('COMMIT');
    const cleanRows = stripInternalFuelRows(results);
    const duplicateRows = cleanRows.filter((r) => r.durum === 'mukerrer');
    return {
      sourceProfile, detectedProfile, dedupeMode, skippedDuplicates: duplicateRows.length, duplicateRows,
      ozet: { ...summarizeFuelImport(results, accepted, canFinance, detectedProfile, duplicateRows.length), gecerli: accepted.length },
      satirlar: cleanRows,
    };
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    if (client) client.release();
  }
};

const importFuelCsv = async (user, csvText, options = {}) => {
  const canFinance = hasFinanceAccess(user);
  const dedupeMode = normalizeDedupeMode(options.dedupeMode);
  const { sourceProfile, detectedProfile, rows: parsedRows } = parseUttsFuelStatement(csvText, options);
  let client, accepted = [], results = [], insertedIds = [], insertedAracIds = [], resolvedOrgId = user?.org_id || null;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const byPlate = await loadAccessibleVehiclesByTrPlate(client, user);
    if (!resolvedOrgId) { for (const v of byPlate.values()) { if (v?.org_id) { resolvedOrgId = v.org_id; break; } } }
    const lockIds = collectLockableVehicleIds(parsedRows, byPlate);
    const lockMap = lockIds.length > 0 ? new Map((await araclariKilitle(client, lockIds)).map((l) => [l.arac_id, l])) : new Map();
    applyLockedVehicles(byPlate, lockMap);

    ({ accepted, results } = await evaluateImportRows(client, parsedRows, byPlate, canFinance));
    const throwValidation422 = (code, msg) => {
      const clean = stripInternalFuelRows(results), dups = clean.filter((r) => r.durum === 'mukerrer');
      throw createCsvError(422, code, msg, {
        detectedProfile, skippedDuplicates: dups.length, duplicateRows: dups,
        ozet: { ...summarizeFuelImport(results, [], canFinance, detectedProfile, dups.length), eklenen: 0, insertedCount: 0 },
        satirlar: clean,
      });
    };
    if (dedupeMode === 'reject' && results.some((r) => r.durum === 'mukerrer')) {
      const dup = results.find((r) => r.durum === 'mukerrer');
      throwValidation422(dup.neden_kodu, dup.neden_mesaj);
    }
    if (accepted.length === 0 && results.some((r) => r.durum === 'hatali')) {
      const firstErr = results.find((r) => r.durum === 'hatali');
      throwValidation422(firstErr.neden_kodu || 'CSV_VALIDATION_FAILED', firstErr.neden_mesaj || 'Aktarılacak geçerli satır bulunamadı.');
    }

    if (accepted.length > 0) {
      const ins = await client.query(
        `INSERT INTO yakitlar (arac_id, yakit_tipi, tarih, litre, tutar, km, notlar, fatura_no, olusturan_user_id)
         SELECT * FROM UNNEST($1::int[], $2::varchar[], $3::date[], $4::numeric[], $5::numeric[], $6::numeric[], $7::text[], $8::varchar[], $9::int[])
         RETURNING yakit_id, arac_id`,
        [
          accepted.map((r) => r.arac_id), accepted.map((r) => r.yakit_tipi), accepted.map((r) => r.tarih),
          accepted.map((r) => r._rawLitre2Dec), accepted.map((r) => r._rawTutar2Dec), accepted.map((r) => r.km),
          accepted.map((r) => (r.istasyon ? `İstasyon: ${r.istasyon}`.slice(0, 2000) : null)),
          accepted.map((r) => r._rawFaturaNo), accepted.map(() => user.user_id || null),
        ]
      );
      ins.rows.forEach((dbRow, i) => { accepted[i].yakit_id = dbRow.yakit_id; });
      insertedIds = ins.rows.map((r) => r.yakit_id);
      insertedAracIds = [...new Set(ins.rows.map((r) => r.arac_id))];

      for (const r of accepted) {
        if (r.km !== null && r.km !== undefined) {
          const lockedArac = lockMap.get(r.arac_id);
          await syncVehicleMeterTx(client, user, {
            aracId: r.arac_id, sayacDegeri: r.km, okumaTarihi: r.tarih, kaynak: 'YAKIT',
            notlar: r.istasyon ? `İstasyon: ${r.istasyon}` : 'Toplu yakıt CSV', lockedArac,
          });
          if (lockedArac) {
            if (lockedArac.sayac_tipi === 'SMH') lockedArac.guncel_calisma_saati = Math.max(Number(lockedArac.guncel_calisma_saati || 0), r.km);
            else lockedArac.guncel_km = Math.max(Number(lockedArac.guncel_km || 0), r.km);
          }
        }
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    if (client) client.release();
  }

  let yeniAnomali = 0;
  if (insertedIds.length > 0) {
    try { yeniAnomali = (await evaluateBatchFuelAnomalies({ aracIds: insertedAracIds, targetYakitIds: insertedIds, minTarih: accepted[0].tarih })).yeni_anomali || 0; }
    catch (anomErr) { console.error('Toplu yakıt anomali değerlendirme hatası:', anomErr); }
  }
  const cleanRows = stripInternalFuelRows(results);
  const duplicateRows = cleanRows.filter((r) => r.durum === 'mukerrer');
  return {
    org_id: resolvedOrgId, sourceProfile, detectedProfile, dedupeMode,
    insertedCount: accepted.length, skippedDuplicates: duplicateRows.length, duplicateRows,
    ozet: { ...summarizeFuelImport(results, accepted, canFinance, detectedProfile, duplicateRows.length), eklenen: accepted.length, insertedCount: accepted.length, yeni_anomali: yeniAnomali },
    satirlar: cleanRows,
  };
};

module.exports = { previewFuelCsv, importFuelCsv };
