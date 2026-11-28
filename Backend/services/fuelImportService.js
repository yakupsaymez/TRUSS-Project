const pool = require('../db');
const { tarihStr, bugunTR } = require('../utils/dateUtils');
const { araclariKilitle } = require('../utils/odometerGuard');
const { syncVehicleMeterTx } = require('./meterSyncService');
const { hasFinanceAccess } = require('./docVaultService');
const { parseFuelCsv, createCsvError } = require('../utils/csvFuelParser');
const { round2, loadAccessibleVehicles, loadUnifiedOdometerPoints, checkChronologyPoint, applyLockedVehicles } = require('../utils/csvImportDbHelpers');
const { toPosNum, evalTankOverflowRule, evalConsecutiveFillRule, evalHighConsumptionRule } = require('./fuelAnomalyRules');
const { evaluateBatchFuelAnomalies } = require('./fuelAnomalyService');

const buildSig = (aracId, tarih, litre, tutar, km) =>
  `${aracId}|${tarih}|${Number(litre).toFixed(2)}|${Number(tutar).toFixed(2)}|${km !== null && km !== undefined && Number(km) >= 0 ? Number(km).toFixed(1) : '-1'}`;

const cmpImportOrder = (a, b) => {
  if (a.tarih !== b.tarih) return a.tarih < b.tarih ? -1 : 1;
  const aNull = a.km === null ? 1 : 0;
  const bNull = b.km === null ? 1 : 0;
  if (aNull !== bNull) return aNull - bNull;
  return a.km !== null && a.km !== b.km ? a.km - b.km : a.satir_no - b.satir_no;
};

const loadExistingSignatures = async (db, aracIds, minTarih, maxTarih) => {
  const sigs = new Set();
  if (aracIds.length === 0) return sigs;
  const res = await db.query(
    `SELECT arac_id, tarih, ROUND(litre, 2)::text AS litre_r, ROUND(tutar, 2)::text AS tutar_r, COALESCE(km, -1)::numeric(12,1) AS km_key
     FROM yakitlar WHERE arac_id = ANY($1::int[]) AND tarih >= $2::date AND tarih <= $3::date`,
    [aracIds, minTarih, maxTarih]
  );
  for (const r of res.rows) sigs.add(buildSig(r.arac_id, tarihStr(r.tarih), r.litre_r, r.tutar_r, r.km_key));
  return sigs;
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
  neden_kodu: extra.neden_kodu ?? row.neden_kodu ?? null,
  neden_mesaj: extra.neden_mesaj ?? row.neden_mesaj ?? null,
  formul_notrlendi: row.formul_notrlendi || [],
  uyarilar: extra.uyarilar ?? [], yakit_id: extra.yakit_id ?? null,
});

const evaluateImportRows = async (db, parsedRows, byPlate, canFinance = true) => {
  const results = [];
  const plateMatched = [];
  for (const row of parsedRows) {
    if (row.neden_kodu) { results.push(formatRow(row, 'hatali', {}, canFinance)); continue; }
    const vehicle = byPlate.get(row.plaka);
    if (!vehicle) {
      results.push(formatRow(row, 'hatali', { neden_kodu: 'PLAKA_BULUNAMADI', neden_mesaj: 'Plaka erişilebilir araçlar arasında bulunamadı.' }, canFinance));
      continue;
    }
    if (vehicle.arsivlendi_mi) {
      results.push(formatRow(row, 'hatali', { arac_id: vehicle.arac_id, neden_kodu: 'ARAC_ARSIVLI', neden_mesaj: 'Arşivlenmiş araca yakıt kaydı aktarılamaz.' }, canFinance));
      continue;
    }
    if (vehicle.sayac_tipi !== 'SMH' && row.km !== null && !Number.isInteger(row.km)) {
      results.push(formatRow(row, 'hatali', { arac_id: vehicle.arac_id, neden_kodu: 'GECERSIZ_SAYI', neden_mesaj: 'KM sayaçlı araçlarda sayaç değeri tam sayı olmalıdır.' }, canFinance));
      continue;
    }
    const yakitTipi = row.yakit_tipi || (vehicle.arac_yakit_tipi ? String(vehicle.arac_yakit_tipi).trim().slice(0, 50) : null);
    plateMatched.push({ row: { ...row, yakit_tipi: yakitTipi }, vehicle });
  }

  const uniqueCandidates = [];
  if (plateMatched.length > 0) {
    const aracIds = [...new Set(plateMatched.map((m) => m.vehicle.arac_id))];
    const tarihler = plateMatched.map((m) => m.row.tarih).sort();
    const seen = await loadExistingSignatures(db, aracIds, tarihler[0], tarihler[tarihler.length - 1]);
    for (const item of plateMatched) {
      const sig = buildSig(item.vehicle.arac_id, item.row.tarih, item.row.litre, item.row.tutar, item.row.km);
      if (seen.has(sig)) {
        results.push(formatRow(item.row, 'mukerrer', { arac_id: item.vehicle.arac_id, neden_kodu: 'MUKERRER_KAYIT', neden_mesaj: 'Aynı araç, tarih, litre, tutar ve sayaç değerine sahip kayıt zaten mevcut.' }, canFinance));
      } else {
        seen.add(sig);
        uniqueCandidates.push(item);
      }
    }
  }

  const accepted = [];
  if (uniqueCandidates.length > 0) {
    const { allPoints, fuelPoints } = await loadUnifiedOdometerPoints(db, [...new Set(uniqueCandidates.map((c) => c.vehicle.arac_id))]);
    const todayTR = bugunTR();
    const byArac = new Map();
    for (const item of uniqueCandidates) {
      const list = byArac.get(item.vehicle.arac_id) || [];
      list.push(item);
      byArac.set(item.vehicle.arac_id, list);
    }

    for (const [aracId, items] of byArac.entries()) {
      items.sort((a, b) => cmpImportOrder(a.row, b.row));
      const pts = allPoints.get(aracId) || [];
      const fPts = fuelPoints.get(aracId) || [];

      for (const { row, vehicle } of items) {
        const sayacTipi = vehicle.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
        if (row.km !== null) {
          const chk = checkChronologyPoint(pts, vehicle, row.tarih, row.km, todayTR);
          if (!chk.ok) {
            results.push(formatRow(row, 'hatali', { arac_id: aracId, neden_kodu: chk.neden_kodu, neden_mesaj: chk.neden_mesaj }, canFinance));
            continue;
          }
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

const summarizeRows = (results, accepted, canFinance = true) => ({
  toplam: results.length,
  mukerrer: results.filter((r) => r.durum === 'mukerrer').length,
  hatali: results.filter((r) => r.durum === 'hatali').length,
  toplam_litre: round2(accepted.reduce((s, r) => s + Number(r.litre || 0), 0)),
  toplam_tutar: canFinance ? round2(accepted.reduce((s, r) => s + Number(r._rawTutar ?? r.tutar ?? 0), 0)) : null,
});

const stripInternal = (rows) => rows.map(({ _rawTutar, _rawFaturaNo, ...rest }) => { void _rawTutar; void _rawFaturaNo; return rest; });

const previewFuelCsv = async (user, csvText) => {
  const canFinance = hasFinanceAccess(user);
  const parsedRows = parseFuelCsv(csvText);
  const byPlate = await loadAccessibleVehicles(pool, user);
  const { accepted, results } = await evaluateImportRows(pool, parsedRows, byPlate, canFinance);
  return { ozet: { ...summarizeRows(results, accepted, canFinance), gecerli: accepted.length }, satirlar: stripInternal(results) };
};

const importFuelCsv = async (user, csvText) => {
  const canFinance = hasFinanceAccess(user);
  const parsedRows = parseFuelCsv(csvText);
  let client, accepted = [], results = [], insertedIds = [], insertedAracIds = [], resolvedOrgId = user?.org_id || null;

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const byPlate = await loadAccessibleVehicles(client, user);
    if (!resolvedOrgId) {
      for (const v of byPlate.values()) { if (v?.org_id) { resolvedOrgId = v.org_id; break; } }
    }
    const lockIds = [...new Set(parsedRows.filter((r) => !r.neden_kodu && byPlate.has(r.plaka)).map((r) => byPlate.get(r.plaka).arac_id))];
    const lockMap = lockIds.length > 0 ? new Map((await araclariKilitle(client, lockIds)).map((l) => [l.arac_id, l])) : new Map();
    applyLockedVehicles(byPlate, lockMap);

    ({ accepted, results } = await evaluateImportRows(client, parsedRows, byPlate, canFinance));
    if (accepted.length === 0 && results.some((r) => r.durum === 'hatali')) {
      const firstErr = results.find((r) => r.durum === 'hatali');
      throw createCsvError(422, firstErr.neden_kodu || 'CSV_VALIDATION_FAILED', firstErr.neden_mesaj || 'Aktarılacak geçerli satır bulunamadı.', {
        ozet: { ...summarizeRows(results, accepted, canFinance), eklenen: 0 },
        satirlar: stripInternal(results),
      });
    }

    if (accepted.length > 0) {
      const ins = await client.query(
        `INSERT INTO yakitlar (arac_id, yakit_tipi, tarih, litre, tutar, km, notlar, fatura_no, olusturan_user_id)
         SELECT * FROM UNNEST($1::int[], $2::varchar[], $3::date[], $4::numeric[], $5::numeric[], $6::numeric[], $7::text[], $8::varchar[], $9::int[])
         RETURNING yakit_id, arac_id, tarih, km`,
        [
          accepted.map((r) => r.arac_id), accepted.map((r) => r.yakit_tipi), accepted.map((r) => r.tarih),
          accepted.map((r) => r.litre), accepted.map((r) => r._rawTutar), accepted.map((r) => r.km),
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
    try {
      const res = await evaluateBatchFuelAnomalies({ aracIds: insertedAracIds, targetYakitIds: insertedIds, minTarih: accepted[0].tarih });
      yeniAnomali = res.yeni_anomali || 0;
    } catch (anomErr) {
      console.error('Toplu yakıt anomali değerlendirme hatası:', anomErr);
    }
  }
  return { org_id: resolvedOrgId, ozet: { ...summarizeRows(results, accepted, canFinance), eklenen: accepted.length, yeni_anomali: yeniAnomali }, satirlar: stripInternal(results) };
};

module.exports = { previewFuelCsv, importFuelCsv };
