const { serializeCsv } = require('../utils/csvSerializer');

const WEIGHTS = Object.freeze({
  fuelEfficiencyScore: 35, anomalyDisciplineScore: 25, custodyDisciplineScore: 25, damageFreeScore: 15,
});

const CSV_COLUMNS = Object.freeze([
  { key: 'operator_adi', header: 'Operatör', type: 'string' },
  { key: 'aktif_plakalar', header: 'Aktif Zimmet Plakaları', type: 'string' },
  { key: 'genel_puan', header: 'Genel Puan', type: 'string' },
  { key: 'seviye', header: 'Performans Seviyesi', type: 'string' },
  { key: 'yakit_puani', header: 'Yakıt Verimliliği Puanı', type: 'string' },
  { key: 'km_tuketim', header: 'KM Tüketim (L/100km)', type: 'string' },
  { key: 'km_sapma', header: 'KM Sapma (%)', type: 'string' },
  { key: 'smh_tuketim', header: 'SMH Tüketim (L/Saat)', type: 'string' },
  { key: 'smh_sapma', header: 'SMH Sapma (%)', type: 'string' },
  { key: 'muayene_uyumu', header: 'Zimmet Muayene Uyumu', type: 'string' },
  { key: 'seffaf_kusur', header: 'Şeffaf Kusur Bildirimi', type: 'number' },
  { key: 'aktif_anomali', header: 'Aktif Anomali', type: 'number' },
  { key: 'muaf_anomali', header: 'Muaf Yanlış Alarm', type: 'number' },
  { key: 'hasar_is_emri', header: 'Hasar İş Emri', type: 'number' },
  { key: 'toplam_yakit_tutari', header: 'Toplam Yakıt Tutarı (TL)', type: 'string' },
]);

const computeMedian = (values) => {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = values.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const resolveGrade = (score) => {
  if (score === null || !Number.isFinite(score)) return { grade: 'YETERSIZ_VERI', gradeLabel: 'Yetersiz Veri' };
  if (score >= 85) return { grade: 'UZMAN', gradeLabel: 'Uzman Operatör' };
  if (score >= 70) return { grade: 'DENGELI', gradeLabel: 'Dengeli Operasyon' };
  if (score >= 50) return { grade: 'GELISTIRILMELI', gradeLabel: 'Geliştirilmeli' };
  return { grade: 'RISKLI', gradeLabel: 'Yüksek Risk' };
};

const computeVehicleFuelIntervals = (vehicleRows = [], vehicleMap = new Map(), startDate = null) => {
  const byArac = new Map();
  for (const r of vehicleRows) {
    const id = Number(r.arac_id);
    if (!Number.isFinite(id)) continue;
    if (!byArac.has(id)) byArac.set(id, []);
    byArac.get(id).push(r);
  }
  const emitted = [];
  for (const [aracId, rows] of byArac.entries()) {
    const arac = (vehicleMap instanceof Map ? vehicleMap.get(aracId) : vehicleMap?.[aracId]) || {};
    const sayacTipi = arac.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
    const sorted = rows
      .filter((r) => Number(r.km) > 0 && Number(r.litre) > 0)
      .sort((a, b) => {
        const ta = String(a.tarih_str || a.tarih || '').slice(0, 10), tb = String(b.tarih_str || b.tarih || '').slice(0, 10);
        return ta.localeCompare(tb) || Number(a.km) - Number(b.km) || Number(a.yakit_id || 0) - Number(b.yakit_id || 0);
      });
    const rawIntervals = [];
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1], cur = sorted[i];
      const delta = +(Number(cur.km) - Number(prev.km)).toFixed(1);
      if (!(delta > 0)) continue;
      const litre = Number(cur.litre);
      const measuredRate = sayacTipi === 'SMH' ? litre / delta : (litre / delta) * 100;
      const opRaw = cur.operator_id ?? cur.operatorId ?? null;
      rawIntervals.push({
        yakitId: Number(cur.yakit_id || 0), aracId, operatorId: opRaw != null ? Number(opRaw) : null,
        sayacTipi, tarih: String(cur.tarih_str || cur.tarih || '').slice(0, 10), litre, delta, measuredRate,
      });
    }
    const target = Number(arac.hedef_tuketim);
    const baselineRate = Number.isFinite(target) && target > 0 ? target : computeMedian(rawIntervals.map((iv) => iv.measuredRate));
    for (const iv of rawIntervals) {
      if (startDate && iv.tarih < startDate) continue;
      const deviationPct = baselineRate > 0 ? +(((iv.measuredRate - baselineRate) / baselineRate) * 100).toFixed(2) : 0;
      emitted.push({ ...iv, measuredRate: +iv.measuredRate.toFixed(2), baselineRate: baselineRate > 0 ? +baselineRate.toFixed(2) : null, deviationPct });
    }
  }
  return emitted;
};

const buildPoolMetrics = (fills, intervals, isSmh) => {
  const fillCount = fills.length, totalLitres = +fills.reduce((s, f) => s + Number(f.litre || 0), 0).toFixed(2);
  const intervalCount = intervals.length;
  if (intervalCount === 0) {
    return isSmh ? { fillCount, intervalCount: 0, totalLitres, avgLPerHour: null, avgDeviationPct: null } : { fillCount, intervalCount: 0, totalLitres, avgL100Km: null, avgDeviationPct: null };
  }
  const ivLitres = intervals.reduce((s, x) => s + x.litre, 0), ivDelta = intervals.reduce((s, x) => s + x.delta, 0);
  const avgRate = ivDelta > 0 ? +(isSmh ? ivLitres / ivDelta : (ivLitres / ivDelta) * 100).toFixed(2) : null;
  const avgDeviationPct = ivLitres > 0 ? +(intervals.reduce((s, x) => s + x.deviationPct * x.litre, 0) / ivLitres).toFixed(2) : 0;
  return isSmh ? { fillCount, intervalCount, totalLitres, avgLPerHour: avgRate, avgDeviationPct } : { fillCount, intervalCount, totalLitres, avgL100Km: avgRate, avgDeviationPct };
};

const computeOperatorScoreRow = (input = {}) => {
  const {
    userId, name, email = null, kvkkAnonymized = false, aktifMi = true, activePlates = [],
    assignmentCount = 0, fills = [], intervals = [], anomalies = [],
    expectedInspections = 0, completedInspections = 0, reportedDefectInspections = 0,
    damageWoCount = 0, routineWoCount = 0, canFinance = false,
  } = input;

  const kmPool = buildPoolMetrics(fills.filter((f) => f.sayacTipi !== 'SMH'), intervals.filter((x) => x.sayacTipi !== 'SMH'), false);
  const smhPool = buildPoolMetrics(fills.filter((f) => f.sayacTipi === 'SMH'), intervals.filter((x) => x.sayacTipi === 'SMH'), true);
  const fuelFillCount = fills.length, totalIntervalCount = intervals.length;
  const ignoredAnomalyCount = anomalies.filter((a) => a.durum === 'yoksayildi').length;
  const activeAnoms = anomalies.filter((a) => a.durum === 'acik' || a.durum === 'incelendi');
  const activeAnomalyCount = activeAnoms.length;
  const criticalAnomalyCount = activeAnoms.filter((a) => a.seviye === 'kritik').length;
  const warningAnomalyCount = activeAnoms.filter((a) => a.seviye === 'uyari').length;
  const totalSpend = +fills.reduce((s, f) => s + Number(f.tutar || 0), 0).toFixed(2);
  const ivLitres = intervals.reduce((s, x) => s + x.litre, 0);
  const avgDeviationPct = totalIntervalCount > 0 && ivLitres > 0
    ? +(intervals.reduce((s, x) => s + x.deviationPct * x.litre, 0) / ivLitres).toFixed(2) : null;

  const insufficient = assignmentCount === 0 && fuelFillCount === 0 && completedInspections === 0 && damageWoCount === 0;
  let fuelEfficiencyScore = null, anomalyDisciplineScore = null, custodyDisciplineScore = null, damageFreeScore = null, overallScore = null;

  if (!insufficient) {
    if (totalIntervalCount > 0 && avgDeviationPct !== null) {
      fuelEfficiencyScore = avgDeviationPct <= 0 ? 100 : Math.max(0, Math.min(100, Math.round(100 - avgDeviationPct * 2)));
    }
    if (fuelFillCount > 0 || activeAnomalyCount > 0) anomalyDisciplineScore = Math.max(0, 100 - (criticalAnomalyCount * 25 + warningAnomalyCount * 12));
    const effExpected = completedInspections > 0 && expectedInspections === 0 ? completedInspections : expectedInspections;
    if (effExpected > 0) custodyDisciplineScore = Math.min(100, Math.round((completedInspections / effExpected) * 100));
    if (assignmentCount > 0 || damageWoCount > 0) damageFreeScore = Math.max(0, 100 - damageWoCount * 30);
    const entries = Object.entries({ fuelEfficiencyScore, anomalyDisciplineScore, custodyDisciplineScore, damageFreeScore }).filter(([, v]) => v !== null && Number.isFinite(v));
    if (entries.length > 0) {
      const wSum = entries.reduce((s, [k]) => s + WEIGHTS[k], 0);
      overallScore = Math.round(entries.reduce((s, [k, v]) => s + v * WEIGHTS[k], 0) / wSum);
    }
  }

  const { grade, gradeLabel } = resolveGrade(overallScore);
  return {
    userId, name, email: kvkkAnonymized ? null : email, kvkkAnonymized, aktifMi, activePlates, assignmentCount,
    overallScore, grade, gradeLabel, fuelEfficiencyScore, anomalyDisciplineScore, custodyDisciplineScore, damageFreeScore,
    scores: { fuelEfficiencyScore, anomalyDisciplineScore, custodyDisciplineScore, damageFreeScore },
    kmPool, smhPool, fuelFillCount, totalIntervalCount, avgDeviationPct,
    expectedInspections, completedInspections, reportedDefectInspections,
    activeAnomalyCount, criticalAnomalyCount, warningAnomalyCount, ignoredAnomalyCount,
    damageWoCount, routineWoCount, totalFuelSpendTl: canFinance ? totalSpend : null,
  };
};

const serializeOperatorScorecardCsv = (report) => {
  const masked = !report?.canFinance || Boolean(report?.financeMasked);
  const rows = (report?.operators || []).map((op) => ({
    operator_adi: op.name, aktif_plakalar: op.activePlates?.length ? op.activePlates.join(' | ') : '-',
    genel_puan: op.overallScore !== null ? String(op.overallScore) : 'Yetersiz Veri', seviye: op.gradeLabel,
    yakit_puani: op.fuelEfficiencyScore !== null ? String(op.fuelEfficiencyScore) : '-',
    km_tuketim: op.kmPool?.avgL100Km !== null ? String(op.kmPool.avgL100Km) : '-',
    km_sapma: op.kmPool?.avgDeviationPct !== null ? String(op.kmPool.avgDeviationPct) : '-',
    smh_tuketim: op.smhPool?.avgLPerHour !== null ? String(op.smhPool.avgLPerHour) : '-',
    smh_sapma: op.smhPool?.avgDeviationPct !== null ? String(op.smhPool.avgDeviationPct) : '-',
    muayene_uyumu: op.expectedInspections > 0 ? `${op.completedInspections}/${op.expectedInspections}` : '-',
    seffaf_kusur: op.reportedDefectInspections, aktif_anomali: op.activeAnomalyCount,
    muaf_anomali: op.ignoredAnomalyCount, hasar_is_emri: op.damageWoCount,
    toplam_yakit_tutari: masked ? 'FİNANS KİLİTLİ' : (op.totalFuelSpendTl ?? 0).toFixed(2),
  }));
  return serializeCsv(CSV_COLUMNS, rows);
};

module.exports = { computeMedian, computeVehicleFuelIntervals, computeOperatorScoreRow, serializeOperatorScorecardCsv };
