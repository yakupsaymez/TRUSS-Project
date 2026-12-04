const AppError = require('../utils/AppError');
const { bugunTR, gunEkleTR, gunFarkiTR, tarihStr } = require('../utils/dateUtils');
const { serializeCsv } = require('../utils/csvSerializer');
const { resolveActorHasFinance } = require('./raporPeriodHelpers');

const ALLOWED_HORIZONS = new Set([30, 60, 90]);
const ALLOWED_POOLS = new Set(['TUMU', 'KM', 'SMH']);
const LEGAL_FIELDS = Object.freeze([
  ['MUAYENE', 'Zorunlu Araç Muayenesi', 'muayene_tarihi'],
  ['SIGORTA', 'Zorunlu Trafik Sigortası', 'sigorta_tarihi'],
  ['KASKO', 'Kasko Poliçesi', 'kasko_tarihi'],
]);
const BUCKET_META = Object.freeze([
  ['ACIL_0_30G', '0-30 Gün (Acil)'], ['ORTA_31_60G', '31-60 Gün (Orta Vadeli)'], ['PLAN_61_90G', '61-90 Gün (Planlı)'],
]);
const BUCKET_LABEL_MAP = Object.freeze(Object.fromEntries(BUCKET_META));
const TUR_LABEL_MAP = Object.freeze({ PARCA_BAKIM: 'Parça Bakımı', YASAL_VADE: 'Yasal Vade' });
const COST_SOURCE_TR = Object.freeze({
  ACIK_IS_EMRI: 'Açık İş Emri', PARCA_KAYDI: 'Parça Kaydı', GECMIS_MEDYAN: 'Havuz Geçmiş Medyanı',
  BELIRSIZ_MALIYET: 'Belirsiz Maliyet', FINANS_KILITLI: 'FİNANS KİLİTLİ',
});
const CSV_COLUMNS = Object.freeze([
  { key: 'dilim_etiket', header: 'Öncelik Dilimi', type: 'string' }, { key: 'tahmini_tarih', header: 'Tahmini Tarih', type: 'string' },
  { key: 'kalan_gun', header: 'Kalan Gün', type: 'number' }, { key: 'plaka', header: 'Plaka', type: 'string' },
  { key: 'marka_model', header: 'Marka / Model', type: 'string' }, { key: 'saha', header: 'Şantiye / Saha', type: 'string' },
  { key: 'sayac_tipi', header: 'Sayaç Havuzu', type: 'string' }, { key: 'guncel_sayac', header: 'Güncel Sayaç', type: 'number' },
  { key: 'gunluk_hiz', header: 'Günlük Hız', type: 'string' }, { key: 'tur_etiket', header: 'Duruş Türü', type: 'string' },
  { key: 'kalem_adi', header: 'Bakım / Belge Kalemi', type: 'string' }, { key: 'tahmini_maliyet', header: 'Tahmini Maliyet (TL)', type: 'string' },
  { key: 'maliyet_kaynagi', header: 'Maliyet Kaynağı', type: 'string' },
]);

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const resolveBucket = (days) => (days <= 30 ? 'ACIL_0_30G' : days <= 60 ? 'ORTA_31_60G' : 'PLAN_61_90G');
const resolveWoAmount = (w) => {
  const realCost = Number(w?.gerceklesen_maliyet);
  if (Number.isFinite(realCost) && realCost > 0) return realCost;
  const estCost = Number(w?.tahmini_maliyet);
  return Number.isFinite(estCost) && estCost > 0 ? estCost : 0;
};

const assertPredictiveActor = (actor) => {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (actor.role !== 'SYSTEM_ADMIN' && actor.role !== 'FLEET_MANAGER') throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu işlem için yetkiniz bulunmamaktadır.');
  const y = actor.yetkiler && typeof actor.yetkiler === 'object' && !Array.isArray(actor.yetkiler) ? actor.yetkiler : {};
  if (actor.role === 'FLEET_MANAGER' && y.envanter === false && y.zimmet === false && y.bakim === false) {
    throw new AppError(403, 'FORBIDDEN_PERMISSION', 'Kestirimci bakım takvimine erişim yetkiniz bulunmamaktadır.');
  }
};

const parseFilters = (filters = {}) => {
  const ufuk = filters.ufuk === undefined || filters.ufuk === null || filters.ufuk === '' ? 90 : Number(filters.ufuk);
  if (!Number.isInteger(ufuk) || !ALLOWED_HORIZONS.has(ufuk)) throw new AppError(400, 'INVALID_HORIZON', 'Projeksiyon ufku yalnızca 30, 60 veya 90 gün olabilir.');
  const havuz = filters.havuz === undefined || filters.havuz === null || filters.havuz === '' ? 'TUMU' : String(filters.havuz).trim().toUpperCase();
  if (!ALLOWED_POOLS.has(havuz)) throw new AppError(400, 'INVALID_POOL_FILTER', 'Sayaç havuzu yalnızca TUMU, KM veya SMH olabilir.');
  const sahaRaw = filters.saha != null ? String(filters.saha).trim() : '';
  return { ufuk, havuz, sahaRaw, sahaKey: sahaRaw.toLocaleLowerCase('tr-TR') };
};

const groupRowsByArac = (rows) => {
  const map = new Map();
  for (const r of rows) { const id = Number(r.arac_id); if (!map.has(id)) map.set(id, []); map.get(id).push(r); }
  return map;
};

const buildPredictiveHorizonReport = async (db, actor, filters = {}, now = new Date()) => {
  assertPredictiveActor(actor);
  const { ufuk, havuz, sahaRaw, sahaKey } = parseFilters(filters);
  const canFinance = resolveActorHasFinance(actor), financeMasked = !canFinance;
  const orgId = Number(actor.org_id), todayTr = bugunTR(now), windowStartTr = gunEkleTR(todayTr, -180);

  const vehRes = await db.query(
    `SELECT a.arac_id, a.plaka, a.marka, a.model, a.kategori, a.sayac_tipi, a.guncel_km, a.guncel_calisma_saati, a.son_konum_adi,
            a.muayene_tarihi::text AS muayene_tarihi, a.sigorta_tarihi::text AS sigorta_tarihi, a.kasko_tarihi::text AS kasko_tarihi
     FROM araclar a WHERE a.org_id = $1 AND a.arsivlendi_mi = FALSE ORDER BY a.plaka ASC, a.arac_id ASC`,
    [orgId]
  );
  const meterRes = await db.query(
    `WITH birlesik AS (
       SELECT so.arac_id, so.okuma_tarihi AS gun_tarihi, so.sayac_degeri::numeric(12,1) AS deger FROM sayac_okumalari so
       INNER JOIN araclar a ON a.arac_id = so.arac_id WHERE a.org_id = $1 AND a.arsivlendi_mi = FALSE AND so.org_id = $1 AND so.sayac_degeri IS NOT NULL AND so.okuma_tarihi >= $2::date AND so.okuma_tarihi <= $3::date
       UNION ALL
       SELECT y.arac_id, y.tarih AS gun_tarihi, y.km::numeric(12,1) AS deger FROM yakitlar y
       INNER JOIN araclar a ON a.arac_id = y.arac_id WHERE a.org_id = $1 AND a.arsivlendi_mi = FALSE AND y.km IS NOT NULL AND y.tarih >= $2::date AND y.tarih <= $3::date
       UNION ALL
       SELECT b.arac_id, b.tarih AS gun_tarihi, b.km::numeric(12,1) AS deger FROM bakimlar b
       INNER JOIN araclar a ON a.arac_id = b.arac_id WHERE a.org_id = $1 AND a.arsivlendi_mi = FALSE AND b.km IS NOT NULL AND b.tarih >= $2::date AND b.tarih <= $3::date
       UNION ALL
       SELECT zm.arac_id, zm.muayene_tarihi AS gun_tarihi, zm.sayac_degeri::numeric(12,1) AS deger FROM zimmet_muayeneleri zm
       INNER JOIN araclar a ON a.arac_id = zm.arac_id WHERE a.org_id = $1 AND a.arsivlendi_mi = FALSE AND zm.org_id = $1 AND zm.sayac_degeri IS NOT NULL AND zm.muayene_tarihi >= $2::date AND zm.muayene_tarihi <= $3::date
     )
     SELECT arac_id, gun_tarihi::text AS gun_tarihi, MAX(deger)::numeric(12,1) AS deger
     FROM birlesik GROUP BY arac_id, gun_tarihi ORDER BY arac_id ASC, gun_tarihi ASC`,
    [orgId, windowStartTr, todayTr]
  );
  const partRes = await db.query(
    `SELECT p.parca_id, p.arac_id, p.parca_adi, p.son_degisim_km, p.degisim_araligi_km, p.maliyet
     FROM parca_takip p INNER JOIN araclar a ON a.arac_id = p.arac_id
     WHERE a.org_id = $1 AND a.arsivlendi_mi = FALSE AND p.degisim_araligi_km > 0 ORDER BY p.arac_id ASC, p.parca_id ASC`,
    [orgId]
  );
  const woRes = await db.query(
    `SELECT ie.is_emri_id, ie.arac_id, ie.durum, ie.parca_id, ie.kaynak_belge_anahtari, ie.tahmini_maliyet, ie.gerceklesen_maliyet
     FROM is_emirleri ie INNER JOIN araclar a ON a.arac_id = ie.arac_id
     WHERE ie.org_id = $1 AND a.org_id = $1 AND a.arsivlendi_mi = FALSE AND ie.durum IN ('acik', 'serviste')
     ORDER BY ie.olusturma_tarihi DESC, ie.is_emri_id DESC`,
    [orgId]
  );

  let poolMedians = null;
  if (canFinance) {
    const medRes = await db.query(
      `SELECT a.sayac_tipi, ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY b.maliyet))::numeric, 2) AS medyan_maliyet
       FROM bakimlar b INNER JOIN araclar a ON a.arac_id = b.arac_id WHERE a.org_id = $1 AND b.maliyet > 0 GROUP BY a.sayac_tipi`,
      [orgId]
    );
    poolMedians = { KM: null, SMH: null };
    for (const r of medRes.rows) if (r.sayac_tipi === 'KM' || r.sayac_tipi === 'SMH') poolMedians[r.sayac_tipi] = round2(r.medyan_maliyet);
  }

  const velocityByVehicle = new Map();
  for (const [id, pts] of groupRowsByArac(meterRes.rows).entries()) {
    if (pts.length >= 2) {
      const gunFarki = gunFarkiTR(pts[pts.length - 1].gun_tarihi, pts[0].gun_tarihi);
      const delta = Number(pts[pts.length - 1].deger) - Number(pts[0].deger);
      const rawVel = gunFarki >= 1 && delta > 0 ? +(delta / gunFarki).toFixed(2) : null;
      velocityByVehicle.set(id, rawVel && rawVel > 0 ? rawVel : null);
    }
  }
  const partsByVehicle = groupRowsByArac(partRes.rows), wosByVehicle = groupRowsByArac(woRes.rows);
  const events = [], unprojectedMap = new Map(), filteredVehicles = [];

  for (const a of vehRes.rows) {
    const aracId = Number(a.arac_id), sayacTipi = a.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
    const sahaAdi = (a.son_konum_adi && String(a.son_konum_adi).trim()) || 'Merkez Saha';
    if ((havuz !== 'TUMU' && sayacTipi !== havuz) || (sahaKey && !sahaAdi.toLocaleLowerCase('tr-TR').includes(sahaKey))) continue;
    filteredVehicles.push(a);
    const guncelSayac = sayacTipi === 'SMH' ? Number(a.guncel_calisma_saati || 0) : Number(a.guncel_km || 0);
    const gunlukHiz = velocityByVehicle.get(aracId) ?? null, vehWos = wosByVehicle.get(aracId) || [];
    const baseVeh = { aracId, plaka: a.plaka, marka: a.marka, model: a.model, markaModel: `${a.marka} ${a.model}`.trim(), kategori: a.kategori || 'Otomobil', sahaAdi, sayacTipi, guncelSayac, gunlukHiz };

    for (const p of partsByVehicle.get(aracId) || []) {
      const hedefSayac = +((Number(p.son_degisim_km) || 0) + Number(p.degisim_araligi_km)).toFixed(1);
      const kalanSayac = +(hedefSayac - guncelSayac).toFixed(1);
      const kalanGun = kalanSayac <= 0 ? 0 : gunlukHiz > 0 ? Math.ceil(kalanSayac / gunlukHiz) : null;
      if (kalanGun === null) {
        const prev = unprojectedMap.get(aracId);
        if (prev) prev.eksikParcaSayisi += 1;
        else unprojectedMap.set(aracId, { ...baseVeh, durum: 'YETERSIZ_SAYAC_GECMISI', eksikParcaSayisi: 1 });
        continue;
      }
      if (kalanGun > ufuk) continue;
      const partWos = vehWos.filter((w) => Number(w.parca_id) === Number(p.parca_id));
      const linkedWo = partWos.find((w) => resolveWoAmount(w) > 0) || partWos[0] || null;
      const woAmt = resolveWoAmount(linkedWo), partAmt = Number(p.maliyet) || 0, medAmt = canFinance ? Number(poolMedians?.[sayacTipi] || 0) : 0;
      let tahminiMaliyetTl = null, maliyetKaynagi = 'FINANS_KILITLI';
      if (canFinance) {
        if (woAmt > 0) { tahminiMaliyetTl = round2(woAmt); maliyetKaynagi = 'ACIK_IS_EMRI'; }
        else if (partAmt > 0) { tahminiMaliyetTl = round2(partAmt); maliyetKaynagi = 'PARCA_KAYDI'; }
        else if (medAmt > 0) { tahminiMaliyetTl = round2(medAmt); maliyetKaynagi = 'GECMIS_MEDYAN'; }
        else maliyetKaynagi = 'BELIRSIZ_MALIYET';
      }
      events.push({ ...baseVeh, eventKey: `PARCA:${p.parca_id}`, tur: 'PARCA_BAKIM', altTur: p.parca_adi, kalemAdi: p.parca_adi, hedefSayac, kalanSayac, vadeTarihi: null, kalanGun, tahminiTarih: gunEkleTR(todayTr, Math.max(0, kalanGun)), dilim: resolveBucket(kalanGun), acikIsEmriId: linkedWo ? Number(linkedWo.is_emri_id) : null, tahminiMaliyetTl, maliyetKaynagi });
    }

    for (const [docCode, docLabel, col] of LEGAL_FIELDS) {
      const vadeTarihi = tarihStr(a[col]);
      if (!vadeTarihi) continue;
      const kalanGun = gunFarkiTR(vadeTarihi, todayTr);
      if (kalanGun === null || kalanGun > ufuk) continue;
      const docWos = vehWos.filter((w) => { const k = String(w.kaynak_belge_anahtari || '').trim().toUpperCase(); return k === docCode || k.startsWith(`${docCode}:`); });
      const linkedWo = docWos.find((w) => resolveWoAmount(w) > 0) || docWos[0] || null, woAmt = resolveWoAmount(linkedWo);
      events.push({ ...baseVeh, eventKey: `${docCode}:${aracId}`, tur: 'YASAL_VADE', altTur: docCode, kalemAdi: docLabel, hedefSayac: null, kalanSayac: null, vadeTarihi, kalanGun, tahminiTarih: kalanGun <= 0 ? todayTr : vadeTarihi, dilim: resolveBucket(kalanGun), acikIsEmriId: linkedWo ? Number(linkedWo.is_emri_id) : null, tahminiMaliyetTl: !canFinance ? null : woAmt > 0 ? round2(woAmt) : null, maliyetKaynagi: !canFinance ? 'FINANS_KILITLI' : woAmt > 0 ? 'ACIK_IS_EMRI' : 'BELIRSIZ_MALIYET' });
    }
  }

  events.sort((x, y) => x.kalanGun - y.kalanGun || x.plaka.localeCompare(y.plaka, 'tr-TR') || x.kalemAdi.localeCompare(y.kalemAdi, 'tr-TR'));
  const buckets = BUCKET_META.map(([dilim, label]) => {
    const sub = events.filter((e) => e.dilim === dilim);
    return { dilim, label, eventCount: sub.length, vehicleCount: new Set(sub.map((e) => e.aracId)).size, estimatedCashTl: canFinance ? round2(sub.reduce((s, e) => s + (e.tahminiMaliyetTl || 0), 0)) : null };
  });
  const siteMap = new Map();
  for (const e of events) {
    if (!siteMap.has(e.sahaAdi)) siteMap.set(e.sahaAdi, { sahaAdi: e.sahaAdi, eventCount: 0, kmSet: new Set(), smhSet: new Set(), urgent30dCount: 0, cashSum: 0 });
    const st = siteMap.get(e.sahaAdi);
    st.eventCount += 1;
    if (e.sayacTipi === 'SMH') st.smhSet.add(e.aracId); else st.kmSet.add(e.aracId);
    if (e.dilim === 'ACIL_0_30G') st.urgent30dCount += 1;
    if (canFinance && e.tahminiMaliyetTl != null) st.cashSum += e.tahminiMaliyetTl;
  }
  const siteDowntime = Array.from(siteMap.values()).map((s) => ({ sahaAdi: s.sahaAdi, eventCount: s.eventCount, vehicleCount: s.kmSet.size + s.smhSet.size, kmVehicleCount: s.kmSet.size, smhMachineCount: s.smhSet.size, urgent30dCount: s.urgent30dCount, estimatedCashTl: canFinance ? round2(s.cashSum) : null })).sort((a, b) => b.urgent30dCount - a.urgent30dCount || b.eventCount - a.eventCount || a.sahaAdi.localeCompare(b.sahaAdi, 'tr-TR'));
  const totalCash = canFinance ? round2(events.reduce((s, e) => s + (e.tahminiMaliyetTl || 0), 0)) : null;
  const unprojectedVehicles = Array.from(unprojectedMap.values());
  return { orgId, todayTr, ufuk, havuz, sahaFilter: sahaRaw || null, canFinance, financeMasked, poolMedians, summary: { activeVehicleCount: filteredVehicles.length, projectedVehicleCount: new Set(events.map((e) => e.aracId)).size, unprojectedVehicleCount: unprojectedVehicles.length, totalEventCount: events.length, urgent30dCount: buckets[0].eventCount, medium31to60dCount: buckets[1].eventCount, planned61to90dCount: buckets[2].eventCount, totalEstimatedCashTl: totalCash, estimatedCashTl: totalCash }, buckets, siteDowntime, events, unprojectedVehicles };
};

const serializePredictiveHorizonCsv = (report) => {
  const canFin = Boolean(report?.canFinance) && !report?.financeMasked;
  const rows = (report?.events || []).map((e) => ({
    dilim_etiket: BUCKET_LABEL_MAP[e.dilim] || e.dilim, tahmini_tarih: e.tahminiTarih || '', kalan_gun: e.kalanGun, plaka: e.plaka, marka_model: e.markaModel, saha: e.sahaAdi, sayac_tipi: e.sayacTipi, guncel_sayac: e.guncelSayac,
    gunluk_hiz: e.gunlukHiz != null ? `${e.gunlukHiz} ${e.sayacTipi}/gün` : 'Yetersiz Sayaç Geçmişi', tur_etiket: TUR_LABEL_MAP[e.tur] || e.tur, kalem_adi: e.kalemAdi,
    tahmini_maliyet: !canFin ? 'FİNANS KİLİTLİ' : e.tahminiMaliyetTl != null ? Number(e.tahminiMaliyetTl).toFixed(2) : 'Belirsiz',
    maliyet_kaynagi: !canFin ? 'FİNANS KİLİTLİ' : COST_SOURCE_TR[e.maliyetKaynagi] || 'Belirsiz Maliyet',
  }));
  return serializeCsv(CSV_COLUMNS, rows);
};

module.exports = { buildPredictiveHorizonReport, serializePredictiveHorizonCsv };
