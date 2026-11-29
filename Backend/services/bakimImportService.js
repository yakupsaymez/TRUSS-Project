const pool = require('../db');
const { tarihStr, bugunTR } = require('../utils/dateUtils');
const { araclariKilitle } = require('../utils/odometerGuard');
const { syncVehicleMeterTx } = require('./meterSyncService');
const { PERIYODIK_SIFIRLAMA_HARITASI } = require('./bakimWriteService');
const { hasFinanceAccess } = require('./docVaultService');
const { parseBakimCsv } = require('../utils/csvBakimParser');
const { normalizeHeaderKey, createCsvError } = require('../utils/csvTrHelpers');
const { round2, loadAccessibleVehicles, loadUnifiedOdometerPoints, checkChronologyPoint, applyLockedVehicles } = require('../utils/csvImportDbHelpers');

const buildSig = (aracId, tarih, bakimTipi, km, maliyet) =>
  `${aracId}|${tarih}|${normalizeHeaderKey(bakimTipi)}|${Number(km).toFixed(1)}|${Number(maliyet || 0).toFixed(2)}`;

const cmpImportOrder = (a, b) => {
  if (a.tarih !== b.tarih) return a.tarih < b.tarih ? -1 : 1;
  return a.sayac !== b.sayac ? a.sayac - b.sayac : a.satir_no - b.satir_no;
};

const loadExistingBakimSignatures = async (db, aracIds, minTarih, maxTarih) => {
  const sigs = new Set();
  if (aracIds.length === 0) return sigs;
  const res = await db.query(
    `SELECT arac_id, tarih, bakim_tipi, km::numeric(12,1) AS km_key, ROUND(maliyet, 2)::text AS mal_r
     FROM bakimlar WHERE arac_id = ANY($1::int[]) AND tarih >= $2::date AND tarih <= $3::date`,
    [aracIds, minTarih, maxTarih]
  );
  for (const r of res.rows) sigs.add(buildSig(r.arac_id, tarihStr(r.tarih), r.bakim_tipi, r.km_key, r.mal_r));
  return sigs;
};

const formatRow = (row, durum, extra = {}, canFinance = true) => ({
  satir_no: row.satir_no, plaka: row.plaka, plaka_ham: row.plaka_ham,
  arac_id: extra.arac_id ?? null, tarih: row.tarih, bakim_turu: row.bakim_turu,
  maliyet: canFinance ? row.maliyet : null, tutar: canFinance ? row.maliyet : null,
  sayac: row.sayac, km: row.sayac, servis_adi: row.servis_adi,
  fatura_no: canFinance ? row.fatura_no : null, aciklama: row.aciklama, durum,
  neden_kodu: extra.neden_kodu ?? row.neden_kodu ?? null,
  neden_mesaj: extra.neden_mesaj ?? row.neden_mesaj ?? null,
  formul_notrlendi: row.formul_notrlendi || [], uyarilar: extra.uyarilar ?? [],
  bakim_id: extra.bakim_id ?? null,
});

const evaluateBakimRows = async (db, parsedRows, byPlate, canFinance = true) => {
  const results = [];
  const plateMatched = [];
  for (const row of parsedRows) {
    if (row.neden_kodu) { results.push(formatRow(row, 'hatali', {}, canFinance)); continue; }
    if (!canFinance && Number(row.maliyet) > 0) {
      results.push(formatRow(row, 'hatali', { neden_kodu: 'FINANS_YETKISI_YOK', neden_mesaj: 'Finans yetkisi olmayan kullanıcı maliyetli bakım satırı aktaramaz.' }, canFinance));
      continue;
    }
    const vehicle = byPlate.get(row.plaka);
    if (!vehicle) {
      results.push(formatRow(row, 'hatali', { neden_kodu: 'PLAKA_BULUNAMADI', neden_mesaj: 'Plaka erişilebilir araçlar arasında bulunamadı.' }, canFinance));
      continue;
    }
    if (vehicle.arsivlendi_mi) {
      results.push(formatRow(row, 'hatali', { arac_id: vehicle.arac_id, neden_kodu: 'ARAC_ARSIVLI', neden_mesaj: 'Arşivlenmiş araca bakım kaydı aktarılamaz.' }, canFinance));
      continue;
    }
    if (vehicle.sayac_tipi !== 'SMH' && !Number.isInteger(row.sayac)) {
      results.push(formatRow(row, 'hatali', { arac_id: vehicle.arac_id, neden_kodu: 'GECERSIZ_SAYI', neden_mesaj: 'KM sayaçlı araçlarda sayaç değeri tam sayı olmalıdır.' }, canFinance));
      continue;
    }
    plateMatched.push({ row, vehicle });
  }

  const uniqueCandidates = [];
  if (plateMatched.length > 0) {
    const aracIds = [...new Set(plateMatched.map((m) => m.vehicle.arac_id))];
    const tarihler = plateMatched.map((m) => m.row.tarih).sort();
    const seen = await loadExistingBakimSignatures(db, aracIds, tarihler[0], tarihler[tarihler.length - 1]);
    for (const item of plateMatched) {
      const sig = buildSig(item.vehicle.arac_id, item.row.tarih, item.row.bakim_turu, item.row.sayac, item.row.maliyet);
      if (seen.has(sig)) {
        results.push(formatRow(item.row, 'mukerrer', { arac_id: item.vehicle.arac_id, neden_kodu: 'MUKERRER_KAYIT', neden_mesaj: 'Aynı araç, tarih, bakım türü, sayaç ve maliyette kayıt zaten mevcut.' }, canFinance));
      } else {
        seen.add(sig);
        uniqueCandidates.push(item);
      }
    }
  }

  const accepted = [];
  if (uniqueCandidates.length > 0) {
    const { allPoints } = await loadUnifiedOdometerPoints(db, [...new Set(uniqueCandidates.map((c) => c.vehicle.arac_id))]);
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
      for (const { row, vehicle } of items) {
        const chk = checkChronologyPoint(pts, vehicle, row.tarih, row.sayac, todayTR);
        if (!chk.ok) {
          results.push(formatRow(row, 'hatali', { arac_id: aracId, neden_kodu: chk.neden_kodu, neden_mesaj: chk.neden_mesaj }, canFinance));
          continue;
        }
        pts.push({ tarih: row.tarih, km: row.sayac });
        const uyarilar = row.formul_notrlendi?.length
          ? [{ tip: 'formul_notrlendi', seviye: 'uyari', aciklama: `OWASP formül öneki nötrlendi (${row.formul_notrlendi.join(', ')}).` }]
          : [];
        const validRow = formatRow(row, 'gecerli', { arac_id: aracId, uyarilar }, canFinance);
        validRow._rawMaliyet = canFinance ? Number(row.maliyet || 0) : 0;
        validRow._rawFaturaNo = canFinance ? row.fatura_no : null;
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
  toplam_tutar: canFinance ? round2(accepted.reduce((s, r) => s + Number(r._rawMaliyet ?? r.maliyet ?? 0), 0)) : null,
});

const stripInternal = (rows) => rows.map(({ _rawMaliyet, _rawFaturaNo, ...rest }) => { void _rawMaliyet; void _rawFaturaNo; return rest; });

const previewBakimCsv = async (user, csvText) => {
  const canFinance = hasFinanceAccess(user);
  const parsedRows = parseBakimCsv(csvText);
  const byPlate = await loadAccessibleVehicles(pool, user);
  const { accepted, results } = await evaluateBakimRows(pool, parsedRows, byPlate, canFinance);
  return { ozet: { ...summarizeRows(results, accepted, canFinance), gecerli: accepted.length }, satirlar: stripInternal(results) };
};

const importBakimCsv = async (user, csvText) => {
  const canFinance = hasFinanceAccess(user);
  const parsedRows = parseBakimCsv(csvText);
  let client, accepted = [], results = [];

  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const byPlate = await loadAccessibleVehicles(client, user);
    const lockIds = [...new Set(parsedRows.filter((r) => !r.neden_kodu && byPlate.has(r.plaka)).map((r) => byPlate.get(r.plaka).arac_id))];
    const lockMap = lockIds.length > 0 ? new Map((await araclariKilitle(client, lockIds)).map((l) => [l.arac_id, l])) : new Map();
    applyLockedVehicles(byPlate, lockMap);

    ({ accepted, results } = await evaluateBakimRows(client, parsedRows, byPlate, canFinance));
    if (accepted.length === 0 && results.some((r) => r.durum === 'hatali')) {
      const firstErr = results.find((r) => r.durum === 'hatali');
      const errStatus = firstErr.neden_kodu === 'FINANS_YETKISI_YOK' ? 403 : 422;
      throw createCsvError(errStatus, firstErr.neden_kodu || 'CSV_VALIDATION_FAILED', firstErr.neden_mesaj || 'Aktarılacak geçerli bakım satırı bulunamadı.', {
        ozet: { ...summarizeRows(results, accepted, canFinance), eklenen: 0 },
        satirlar: stripInternal(results),
      });
    }

    for (const r of accepted) {
      const notlar = [r.servis_adi ? `Servis: ${r.servis_adi}` : null, r.aciklama].filter(Boolean).join(' · ').slice(0, 2000) || null;
      const ins = await client.query(
        `INSERT INTO bakimlar (arac_id, bakim_tipi, tarih, km, maliyet, notlar, fatura_no, olusturan_user_id)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8) RETURNING bakim_id`,
        [r.arac_id, r.bakim_turu, r.tarih, r.sayac, r._rawMaliyet, notlar, r._rawFaturaNo, user.user_id || null]
      );
      r.bakim_id = ins.rows[0].bakim_id;

      const sifirlanacakParcalar = PERIYODIK_SIFIRLAMA_HARITASI[r.bakim_turu] || null;
      if (sifirlanacakParcalar) {
        await client.query(
          `UPDATE parca_takip SET son_degisim_km = $1, son_degisim_tarihi = $2::date
           WHERE parca_id IN (
             SELECT parca_id FROM parca_takip
             WHERE arac_id = $3 AND COALESCE(son_degisim_km, 0) <= $1 AND parca_adi = ANY($4::text[])
             ORDER BY parca_id ASC FOR UPDATE
           )`,
          [r.sayac, r.tarih, r.arac_id, sifirlanacakParcalar]
        );
      }

      const lockedArac = lockMap.get(r.arac_id);
      await syncVehicleMeterTx(client, user, {
        aracId: r.arac_id, sayacDegeri: r.sayac, okumaTarihi: r.tarih, kaynak: 'BAKIM', notlar: r.bakim_turu, lockedArac,
      });
      if (lockedArac) {
        if (lockedArac.sayac_tipi === 'SMH') lockedArac.guncel_calisma_saati = Math.max(Number(lockedArac.guncel_calisma_saati || 0), r.sayac);
        else lockedArac.guncel_km = Math.max(Number(lockedArac.guncel_km || 0), r.sayac);
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    if (client) client.release();
  }

  return { ozet: { ...summarizeRows(results, accepted, canFinance), eklenen: accepted.length }, satirlar: stripInternal(results) };
};

module.exports = { previewBakimCsv, importBakimCsv };
