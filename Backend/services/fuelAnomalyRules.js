const { tarihStr, gunFarkiTR, gunEkleTR } = require('../utils/dateUtils');

const MAX_NUM_12_2 = 9999999999.99;

const toPosNum = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const round2 = (v) => {
  if (!Number.isFinite(v)) return null;
  const r = Math.round(v * 100) / 100;
  if (!Number.isFinite(r)) return null;
  return Math.min(MAX_NUM_12_2, Math.max(-MAX_NUM_12_2, r));
};

const parseOptionalTimestampMs = (raw) => {
  if (!raw) return null;
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim();
  if (!/[T ]\d{2}:\d{2}/.test(s)) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
};

const computeMedian = (values) => {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = values.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const evalTankOverflowRule = ({ plaka, depo, litre }) => {
  if (depo === null || litre === null || !(litre > depo * 1.05)) return null;
  const olculen = round2(litre);
  const esik = round2(depo * 1.05);
  return {
    tip: 'depo_asimi',
    seviye: 'kritik',
    olculen_deger: olculen,
    beklenen_esik: esik,
    aciklama: `${plaka}: ${olculen} L dolum, depo kapasitesi (${round2(depo)} L) +%5 eşiği (${esik} L) aşıldı.`,
  };
};

const evalConsecutiveFillRule = ({ plaka, curTarih, curZaman, curKm, prev, sayacTipi }) => {
  if (curKm === null || curKm === undefined || !prev) return null;
  const curNumKm = Number(curKm);
  const prevKm = Number(prev.km);
  if (!Number.isFinite(curNumKm) || !Number.isFinite(prevKm) || prevKm <= 0) return null;

  const delta = Math.round((curNumKm - prevKm) * 10) / 10;
  if (delta < 0) return null;

  const curDate = tarihStr(curTarih || curZaman);
  const prevDate = tarihStr(prev.tarih || prev.zaman);
  const gunFarki = curDate && prevDate ? gunFarkiTR(curDate, prevDate) : null;
  if (gunFarki !== null && gunFarki < 0) return null;

  const curMs = parseOptionalTimestampMs(curZaman ?? curTarih);
  const prevMs = parseOptionalTimestampMs(prev.zaman ?? prev.tarih);
  const saatFarki = curMs !== null && prevMs !== null && curMs >= prevMs ? (curMs - prevMs) / 3600000 : null;

  const esik = sayacTipi === 'SMH' ? 2 : 50;
  const birim = sayacTipi === 'SMH' ? 'saat' : 'km';

  // Sıfır-delta sayaç (sayac_farki === 0): gün/gece yarısı farkından bağımsız kritik anomali
  if (delta === 0) {
    return {
      tip: 'ardisik_dolum',
      seviye: 'kritik',
      olculen_deger: 0,
      beklenen_esik: esik,
      aciklama: `${plaka}: Sıfır sayaç değişimi (0 ${birim}) ile tekrarlı yakıt dolumu tespit edildi (eşik: ${esik} ${birim}).`,
    };
  }

  // Gece yarısını aşan zaman penceresi (<= 24 saat veya takvimde 0..1 gün fark) + düşük sayaç artışı
  const withinTimeWindow = saatFarki !== null ? saatFarki <= 24 : (gunFarki !== null && gunFarki <= 1);
  if (withinTimeWindow && delta < esik) {
    const zamanEtiketi = saatFarki !== null
      ? `${round2(saatFarki)} saat arayla`
      : (gunFarki === 0 ? 'Aynı gün' : 'Gece yarısı / 1 gün arayla');
    return {
      tip: 'ardisik_dolum',
      seviye: saatFarki !== null && saatFarki <= 2 ? 'kritik' : 'uyari',
      olculen_deger: round2(delta),
      beklenen_esik: esik,
      aciklama: `${plaka}: ${zamanEtiketi} yalnızca ${round2(delta)} ${birim} farkla ardışık dolum (eşik: ${esik} ${birim}).`,
    };
  }
  return null;
};

const evalUnitPriceRule = ({ plaka, litre, tutar, cnt, medyanBirimFiyat, ortBirimFiyat }) => {
  if (!litre || !tutar) return null;
  const refFiyat = toPosNum(medyanBirimFiyat ?? ortBirimFiyat);
  const birimFiyat = tutar / litre;
  if (Number(cnt) >= 3 && refFiyat !== null && Number.isFinite(birimFiyat) && birimFiyat > refFiyat * 1.2) {
    const olculen = round2(birimFiyat);
    const esik = round2(refFiyat * 1.2);
    return {
      tip: 'birim_fiyat_sapma',
      seviye: 'uyari',
      olculen_deger: olculen,
      beklenen_esik: esik,
      aciklama: `${plaka}: Birim yakıt fiyatı (${olculen} ₺/L), 30 günlük kurum medyanının (${round2(refFiyat)} ₺/L) +%20 eşiği (${esik} ₺/L) üzerinde.`,
    };
  }
  return null;
};

const evalHighConsumptionRule = ({ plaka, curKm, prev, litre, sayacTipi, hedef, cnt, ortTuketim }) => {
  if (curKm === null || !prev || !litre) return null;
  const prevKm = Number(prev.km);
  const delta = Number.isFinite(prevKm) ? Math.round((curKm - prevKm) * 10) / 10 : 0;
  if (delta <= 0) return null;

  const tuketim = sayacTipi === 'SMH' ? litre / delta : (litre / delta) * 100;
  if (!Number.isFinite(tuketim) || tuketim <= 0) return null;

  const birimStr = sayacTipi === 'SMH' ? 'L/saat' : 'L/100km';
  if (hedef !== null) {
    if (tuketim > hedef * 1.25) {
      const olculen = round2(tuketim);
      const esik = round2(hedef * 1.25);
      return {
        tip: 'yuksek_tuketim',
        seviye: tuketim > hedef * 1.5 ? 'kritik' : 'uyari',
        olculen_deger: olculen,
        beklenen_esik: esik,
        aciklama: `${plaka}: Tüketim (${olculen} ${birimStr}), hedef tüketimin (${round2(hedef)} ${birimStr}) +%25 eşiği (${esik} ${birimStr}) üzerinde.`,
      };
    }
    return null;
  }

  const ort = toPosNum(ortTuketim);
  if (Number(cnt) >= 3 && ort !== null && tuketim > ort * 1.35) {
    const olculen = round2(tuketim);
    const esik = round2(ort * 1.35);
    return {
      tip: 'yuksek_tuketim',
      seviye: tuketim > ort * 1.65 ? 'kritik' : 'uyari',
      olculen_deger: olculen,
      beklenen_esik: esik,
      aciklama: `${plaka}: Tüketim (${olculen} ${birimStr}), 90 günlük araç ortalamasının (${round2(ort)} ${birimStr}) +%35 eşiği (${esik} ${birimStr}) üzerinde.`,
    };
  }
  return null;
};

const computeOrg30DayMedian = (orgPrices, curYakitId, start30, curTarih) => {
  const vals = [];
  for (const pr of orgPrices) {
    if (pr.tarih > curTarih) break;
    if (pr.tarih >= start30 && pr.yakit_id !== curYakitId && Number.isFinite(pr.birimFiyat) && pr.birimFiyat > 0) {
      vals.push(pr.birimFiyat);
    }
  }
  const medyan = computeMedian(vals);
  return { cnt: vals.length, medyanBirimFiyat: medyan, ortBirimFiyat: medyan };
};

const computeVehicle90DayAvg = (vehicleRows, curYakitId, start90, curTarih, sayacTipi) => {
  let prevKm = null;
  let cnt = 0;
  let sum = 0;
  for (const r of vehicleRows) {
    if (r.tarihStr > curTarih) break;
    if (r.tarihStr < start90 || r.yakit_id === curYakitId) continue;
    if (r.kmPos === null || r.litrePos === null || r.tutarPos === null) continue;
    if (prevKm !== null && r.kmPos > prevKm) {
      const delta = r.kmPos - prevKm;
      sum += sayacTipi === 'SMH' ? r.litrePos / delta : (r.litrePos / delta) * 100;
      cnt += 1;
    }
    prevKm = r.kmPos;
  }
  return { cnt, ortTuketim: cnt > 0 ? sum / cnt : null };
};

const collectScanAnomalies = (byVehicle, pricesByOrg, baslangic) => {
  const allDetected = [];
  for (const vehicleRows of byVehicle.values()) {
    let prevKmRow = null;
    for (const cur of vehicleRows) {
      const prev = cur.kmPos !== null ? prevKmRow : null;
      if (cur.tarihStr && cur.tarihStr >= baslangic) {
        const sayacTipi = cur.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
        const depo = toPosNum(cur.depo_kapasitesi_l);
        const hedef = toPosNum(cur.hedef_tuketim);
        const candidates = [
          evalTankOverflowRule({ plaka: cur.plaka, depo, litre: cur.litrePos }),
          evalConsecutiveFillRule({ plaka: cur.plaka, curTarih: cur.tarihStr, curZaman: cur.zaman, curKm: cur.kmPos, prev, sayacTipi }),
        ];

        if (cur.org_id !== null && cur.org_id !== undefined && cur.litrePos && cur.tutarPos) {
          const start30 = gunEkleTR(cur.tarihStr, -30);
          const orgPrices = pricesByOrg.get(Number(cur.org_id)) || [];
          const stats30 = start30 ? computeOrg30DayMedian(orgPrices, cur.yakit_id, start30, cur.tarihStr) : { cnt: 0, medyanBirimFiyat: null };
          candidates.push(evalUnitPriceRule({ plaka: cur.plaka, litre: cur.litrePos, tutar: cur.tutarPos, ...stats30 }));
        }

        if (cur.kmPos !== null && prev && cur.litrePos && cur.kmPos - Number(prev.km) > 0) {
          let stats = { cnt: 0, ortTuketim: null };
          if (hedef === null) {
            const start90 = gunEkleTR(cur.tarihStr, -90);
            if (start90) stats = computeVehicle90DayAvg(vehicleRows, cur.yakit_id, start90, cur.tarihStr, sayacTipi);
          }
          candidates.push(evalHighConsumptionRule({ plaka: cur.plaka, curKm: cur.kmPos, prev, litre: cur.litrePos, sayacTipi, hedef, ...stats }));
        }

        for (const a of candidates) {
          if (a) allDetected.push({ org_id: cur.org_id || null, arac_id: cur.arac_id, yakit_id: cur.yakit_id, ...a });
        }
      }
      if (cur.kmPos !== null) prevKmRow = cur;
    }
  }
  return allDetected;
};

module.exports = {
  PRICE_WINDOW_DAYS: 30,
  toPosNum,
  round2,
  computeMedian,
  computeOrg30DayMedian,
  evalTankOverflowRule,
  evalConsecutiveFillRule,
  evalUnitPriceRule,
  evalHighConsumptionRule,
  collectScanAnomalies,
};
