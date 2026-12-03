const AppError = require('../utils/AppError');
const { tarihStr, gunEkleTR } = require('../utils/dateUtils');
const { normalizePlakaTR } = require('./parcaSablonService');
const { parseAmountToKurus, kurusToTl, parseUblTrInvoiceXml } = require('./ublTrInvoiceParser');

const TOLERANCE_KURUS = 100;
const OVERCHARGE_SET = new Set(['FAZLA_FATURA_SAPMASI', 'EKSIK_FATURA_SAPMASI', 'YABANCI_PLAKA', 'KAYITSIZ_HARCAMA']);
const digitsOnly = (v) => String(v ?? '').replace(/\D+/g, '');
const compactPlate = (v) => String(v ?? '').replace(/[\s-]+/g, '').toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');
const normInvNo = (v) => String(v ?? '').trim().toUpperCase();

const tokenizeMeaningfulTr = (text) =>
  String(text ?? '').toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .split(/[^a-z0-9]+/).filter((w) => w.length >= 3);

function resolveWorkOrderCandidateKurus(ie) {
  if (ie.gerceklesen_maliyet != null && Number(ie.gerceklesen_maliyet) > 0) return parseAmountToKurus(ie.gerceklesen_maliyet);
  if (ie.tahmini_maliyet != null && Number(ie.tahmini_maliyet) > 0) return parseAmountToKurus(ie.tahmini_maliyet);
  const itemsKurus = Array.isArray(ie.kalemler)
    ? ie.kalemler.reduce((sum, it) => {
        if (!it || typeof it !== 'object') return sum;
        if (it.tutar != null && it.tutar !== '') return sum + parseAmountToKurus(it.tutar);
        const q = Number(it.miktar ?? it.adet ?? 1);
        return sum + Math.round((Number.isFinite(q) && q > 0 ? q : 1) * parseAmountToKurus(it.birim_fiyat ?? 0));
      }, 0)
    : 0;
  return itemsKurus > 0 ? itemsKurus : parseAmountToKurus(ie.gerceklesen_maliyet ?? ie.tahmini_maliyet ?? 0);
}

function auditUnapprovedLines(invLines, ieKalemler) {
  if (!Array.isArray(ieKalemler) || ieKalemler.length === 0) return [];
  const approved = new Set(ieKalemler.flatMap((it) => tokenizeMeaningfulTr(`${it?.ad || ''} ${it?.aciklama || ''}`)));
  if (approved.size === 0) return [];
  return invLines
    .filter((l) => { const toks = tokenizeMeaningfulTr(l.ad); return toks.length === 0 || !toks.some((t) => approved.has(t)); })
    .map((l) => ({ satirNo: l.satirNo, ad: l.ad, miktar: l.miktar, satirNetTl: kurusToTl(l.satirNetKurus), neden: 'İş emrinde karşılığı olmayan kalem' }));
}

function computeLineGrossAllocations(kalemler, odenecekKurus) {
  if (kalemler.length === 0) return [];
  const rawGross = kalemler.map((k) => k.satirNetKurus + k.satirKdvKurus);
  const sumRaw = rawGross.reduce((a, b) => a + b, 0);
  if (sumRaw <= 0) return kalemler.map((_, i) => (i === 0 ? odenecekKurus : 0));
  const out = Math.abs(sumRaw - odenecekKurus) <= kalemler.length ? [...rawGross] : rawGross.map((g) => Math.round((g * odenecekKurus) / sumRaw));
  out[out.length - 1] += odenecekKurus - out.reduce((a, b) => a + b, 0);
  return out;
}

const finishResult = (base, plakalar, verdict, trussKurus = 0, farkKurus = 0, extras = {}) => ({
  ...base, plakalar, foreignPlates: [], verdict,
  trussEslesenTl: kurusToTl(trussKurus), farkTl: kurusToTl(farkKurus), trussKurus, farkKurus,
  matchedRecord: null, plateBreakdown: [], unapprovedLines: [], ...extras,
});

async function reconcileEfaturaBatch(dbPool, actor, { invoices } = {}) {
  const orgId = Number(actor?.org_id ?? actor?.orgId);
  if (!Number.isInteger(orgId) || orgId <= 0) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  if (!Array.isArray(invoices) || invoices.length < 1 || invoices.length > 20) {
    throw new AppError(422, 'EFATURA_BATCH_LIMIT', 'Tek seferde en az 1, en fazla 20 adet e-Fatura XML incelenebilir.');
  }

  const parsedList = invoices.map((item, idx) => ({
    fileName: String(item?.fileName || item?.dosya_adi || `fatura-${idx + 1}.xml`).trim(),
    inv: parseUblTrInvoiceXml(item?.xmlText ?? item?.xml_metni ?? ''),
  }));
  const dates = parsedList.map((p) => p.inv.faturaTarihi).sort();
  const [winStart, winEnd] = [gunEkleTR(dates[0], -45), gunEkleTR(dates[dates.length - 1], 15)];

  const [orgRes, aracRes, yakitRes, bakimRes, openWoRes] = await Promise.all([
    dbPool.query('SELECT unvan, vergi_no FROM organizations WHERE org_id = $1 LIMIT 1', [orgId]),
    dbPool.query('SELECT arac_id, plaka, marka, model, sayac_tipi, son_konum_adi, arsivlendi_mi FROM araclar WHERE org_id = $1', [orgId]),
    dbPool.query('SELECT y.yakit_id, y.arac_id, y.tarih, y.litre, y.tutar, y.fatura_no, y.notlar FROM yakitlar y JOIN araclar a ON a.arac_id = y.arac_id WHERE a.org_id = $1 AND y.tarih >= $2::date AND y.tarih <= $3::date', [orgId, winStart, winEnd]),
    dbPool.query('SELECT b.bakim_id, b.arac_id, b.bakim_tipi, b.tarih, b.maliyet, b.fatura_no, b.notlar, ie.is_emri_id, ie.baslik AS ie_baslik, ie.durum AS ie_durum, ie.kalemler AS ie_kalemler, ie.servis_adi FROM bakimlar b JOIN araclar a ON a.arac_id = b.arac_id LEFT JOIN is_emirleri ie ON ie.olusulan_bakim_id = b.bakim_id WHERE a.org_id = $1 AND b.tarih >= $2::date AND b.tarih <= $3::date', [orgId, winStart, winEnd]),
    dbPool.query("SELECT is_emri_id, arac_id, baslik, durum, servis_adi, tahmini_maliyet, gerceklesen_maliyet, kalemler, planlanan_tarih, olusturma_tarihi FROM is_emirleri WHERE org_id = $1 AND olusulan_bakim_id IS NULL AND durum IN ('acik', 'serviste', 'tamamlandi')", [orgId]),
  ]);

  const orgVkn = digitsOnly(orgRes.rows[0]?.vergi_no);
  const plateMap = new Map();
  const vehicleById = new Map();
  for (const a of aracRes.rows) {
    vehicleById.set(a.arac_id, a);
    plateMap.set(normalizePlakaTR(a.plaka), a);
    plateMap.set(compactPlate(a.plaka), a);
  }
  const findVeh = (plaka) => plateMap.get(normalizePlakaTR(plaka)) || plateMap.get(compactPlate(plaka)) || null;

  const seenKeys = new Set();
  const results = parsedList.map(({ fileName, inv }) => {
    const aliciDigits = digitsOnly(inv.alici?.vknTckn);
    const aliciVknUyari = Boolean(orgVkn && aliciDigits && orgVkn !== aliciDigits);
    const invKey = inv.faturaNo ? `${digitsOnly(inv.satici?.vknTckn)}:${normInvNo(inv.faturaNo)}` : null;
    const isDup = (inv.ettn && seenKeys.has(`ettn:${inv.ettn}`)) || (invKey && seenKeys.has(`no:${invKey}`));
    if (inv.ettn) seenKeys.add(`ettn:${inv.ettn}`);
    if (invKey) seenKeys.add(`no:${invKey}`);

    const linePlates = Array.from(new Set(inv.kalemler.map((k) => k.plaka).filter(Boolean)));
    const isFuelMode = linePlates.length > 1 || (inv.kalemler.length > 0 && inv.kalemler.filter((k) => k.yakitKalemiMi).length * 2 > inv.kalemler.length);
    const base = {
      fileName, faturaNo: inv.faturaNo, ettn: inv.ettn, faturaTarihi: inv.faturaTarihi,
      faturaTipi: inv.faturaTipi, paraBirimi: inv.paraBirimi, satici: inv.satici, alici: inv.alici, aliciVknUyari,
      faturaKategorisi: isFuelMode ? 'AKARYAKIT_ICMAL' : 'SERVIS_BAKIM',
      kdvHaricTl: kurusToTl(inv.kdvHaricKurus), kdvTl: kurusToTl(inv.kdvKurus), odenecekTl: kurusToTl(inv.odenecekKurus),
      odenecekKurus: inv.odenecekKurus, kalemSayisi: inv.kalemler.length,
    };

    if (isDup) return finishResult(base, inv.plakalar, 'MUKERRER_FATURA');
    if (inv.paraBirimi !== 'TRY') return finishResult(base, inv.plakalar, 'DOVIZLI_FATURA');

    if (isFuelMode) {
      const allocs = computeLineGrossAllocations(inv.kalemler, inv.odenecekKurus);
      let fallbackPlate = inv.plakalar.length === 1 ? inv.plakalar[0] : null;
      if (!fallbackPlate && inv.plakalar.length === 0 && inv.faturaNo) {
        const hit = yakitRes.rows.find((y) => normInvNo(y.fatura_no) === normInvNo(inv.faturaNo));
        if (hit && vehicleById.get(hit.arac_id)) fallbackPlate = normalizePlakaTR(vehicleById.get(hit.arac_id).plaka);
      }
      const groups = new Map();
      inv.kalemler.forEach((k, idx) => {
        const p = k.plaka || fallbackPlate;
        if (!p) return;
        const cur = groups.get(p) || { plaka: p, litre: 0, brutKurus: 0 };
        cur.litre = +(cur.litre + (k.yakitKalemiMi ? Number(k.miktar || 0) : 0)).toFixed(2);
        cur.brutKurus += allocs[idx];
        groups.set(p, cur);
      });
      if (groups.size === 0) return finishResult(base, [], 'PLAKA_BULUNAMADI');

      const foreignPlates = [];
      const plateBreakdown = [];
      let totalTrussKurus = 0;
      const [fStart, fEnd] = [gunEkleTR(inv.faturaTarihi, -30), gunEkleTR(inv.faturaTarihi, 3)];
      for (const [plaka, grp] of groups.entries()) {
        const veh = findVeh(plaka);
        if (!veh) {
          foreignPlates.push(plaka);
          plateBreakdown.push({ plaka, aracId: null, litre: grp.litre, faturaTl: kurusToTl(grp.brutKurus), trussTl: 0, farkTl: kurusToTl(grp.brutKurus), durum: 'YABANCI_PLAKA' });
          continue;
        }
        const vehFuel = yakitRes.rows.filter((y) => y.arac_id === veh.arac_id);
        const exact = inv.faturaNo ? vehFuel.filter((y) => normInvNo(y.fatura_no) === normInvNo(inv.faturaNo)) : [];
        const matched = exact.length > 0 ? exact : vehFuel.filter((y) => y.tarih >= fStart && y.tarih <= fEnd);
        const pTruss = matched.reduce((s, y) => s + parseAmountToKurus(y.tutar), 0);
        totalTrussKurus += pTruss;
        const pDiff = grp.brutKurus - pTruss;
        const durum = matched.length === 0 ? 'KAYITSIZ_HARCAMA' : Math.abs(pDiff) <= TOLERANCE_KURUS ? 'TAM_MUTABAKAT_KDV_DAHIL' : pDiff > 0 ? 'FAZLA_FATURA_SAPMASI' : 'EKSIK_FATURA_SAPMASI';
        plateBreakdown.push({ plaka: normalizePlakaTR(veh.plaka), aracId: veh.arac_id, litre: grp.litre, faturaTl: kurusToTl(grp.brutKurus), trussTl: kurusToTl(pTruss), farkTl: kurusToTl(pDiff), durum });
      }
      const diffKurus = inv.odenecekKurus - totalTrussKurus;
      const verdict = foreignPlates.length > 0 ? 'YABANCI_PLAKA'
        : plateBreakdown.every((b) => b.durum === 'KAYITSIZ_HARCAMA') ? 'KAYITSIZ_HARCAMA'
        : Math.abs(diffKurus) <= TOLERANCE_KURUS && plateBreakdown.every((b) => b.durum === 'TAM_MUTABAKAT_KDV_DAHIL') ? 'TAM_MUTABAKAT_KDV_DAHIL'
        : diffKurus >= 0 ? 'FAZLA_FATURA_SAPMASI' : 'EKSIK_FATURA_SAPMASI';
      return finishResult(base, Array.from(groups.keys()), verdict, totalTrussKurus, diffKurus, { foreignPlates, plateBreakdown });
    }

    const foreignPlates = inv.plakalar.filter((p) => !findVeh(p));
    if (inv.plakalar.length > 0 && foreignPlates.length > 0) return finishResult(base, inv.plakalar, 'YABANCI_PLAKA', 0, inv.odenecekKurus, { foreignPlates });
    let veh = inv.plakalar.length > 0 ? findVeh(inv.plakalar[0]) : null;
    if (!veh && inv.faturaNo) {
      const exactBakim = bakimRes.rows.find((b) => normInvNo(b.fatura_no) === normInvNo(inv.faturaNo));
      if (exactBakim) veh = vehicleById.get(exactBakim.arac_id) || null;
    }
    if (!veh) return finishResult(base, [], 'PLAKA_BULUNAMADI');

    const resolvedPlates = [normalizePlakaTR(veh.plaka)];
    const vehBakims = bakimRes.rows.filter((b) => b.arac_id === veh.arac_id);
    const exactMatch = inv.faturaNo ? vehBakims.find((b) => normInvNo(b.fatura_no) === normInvNo(inv.faturaNo)) : null;
    let best = exactMatch ? { kaynak: 'bakim', id: exactMatch.bakim_id, tarih: exactMatch.tarih, servisAdi: exactMatch.servis_adi || null, baslik: exactMatch.ie_baslik || exactMatch.bakim_tipi, adayKurus: parseAmountToKurus(exactMatch.maliyet), kalemler: exactMatch.ie_kalemler } : null;
    if (!best) {
      const [mStart, mEnd] = [gunEkleTR(inv.faturaTarihi, -15), gunEkleTR(inv.faturaTarihi, 15)];
      const cands = [
        ...vehBakims.filter((b) => b.tarih >= mStart && b.tarih <= mEnd).map((b) => ({ kaynak: 'bakim', id: b.bakim_id, tarih: b.tarih, servisAdi: b.servis_adi || null, baslik: b.ie_baslik || b.bakim_tipi, adayKurus: parseAmountToKurus(b.maliyet), kalemler: b.ie_kalemler })),
        ...openWoRes.rows.filter((ie) => ie.arac_id === veh.arac_id && (((tarihStr(ie.planlanan_tarih) || tarihStr(ie.olusturma_tarihi)) >= mStart && (tarihStr(ie.planlanan_tarih) || tarihStr(ie.olusturma_tarihi)) <= mEnd) || ie.durum === 'acik' || ie.durum === 'serviste')).map((ie) => ({ kaynak: 'is_emri', id: ie.is_emri_id, tarih: tarihStr(ie.planlanan_tarih) || tarihStr(ie.olusturma_tarihi), servisAdi: ie.servis_adi || null, baslik: ie.baslik, adayKurus: resolveWorkOrderCandidateKurus(ie), kalemler: ie.kalemler })),
      ];
      cands.sort((a, b) => Math.min(Math.abs(inv.odenecekKurus - a.adayKurus), Math.abs(inv.kdvHaricKurus - a.adayKurus)) - Math.min(Math.abs(inv.odenecekKurus - b.adayKurus), Math.abs(inv.kdvHaricKurus - b.adayKurus)));
      best = cands[0] || null;
    }
    if (!best) return finishResult(base, resolvedPlates, 'KAYITSIZ_HARCAMA', 0, inv.odenecekKurus);

    const { adayKurus, kalemler: ieKalemler, ...matchedRecord } = best;
    const unapprovedLines = auditUnapprovedLines(inv.kalemler, ieKalemler);
    const isGrossMatch = Math.abs(inv.odenecekKurus - adayKurus) <= TOLERANCE_KURUS;
    const isNetMatch = !isGrossMatch && Math.abs(inv.kdvHaricKurus - adayKurus) <= TOLERANCE_KURUS;
    const verdict = isGrossMatch ? 'TAM_MUTABAKAT_KDV_DAHIL' : isNetMatch ? 'TAM_MUTABAKAT_KDV_HARIC' : inv.odenecekKurus > adayKurus ? 'FAZLA_FATURA_SAPMASI' : 'EKSIK_FATURA_SAPMASI';
    const farkKurus = isNetMatch ? inv.kdvHaricKurus - adayKurus : inv.odenecekKurus - adayKurus;
    return finishResult(base, resolvedPlates, verdict, adayKurus, farkKurus, { matchedRecord, unapprovedLines });
  });

  const nonDupTry = results.filter((r) => r.verdict !== 'MUKERRER_FATURA' && r.verdict !== 'DOVIZLI_FATURA');
  return {
    summary: {
      invoiceCount: results.length,
      matchedCount: results.filter((r) => r.verdict === 'TAM_MUTABAKAT_KDV_DAHIL' || r.verdict === 'TAM_MUTABAKAT_KDV_HARIC').length,
      discrepancyCount: results.filter((r) => r.verdict === 'FAZLA_FATURA_SAPMASI' || r.verdict === 'EKSIK_FATURA_SAPMASI').length,
      foreignPlateCount: results.filter((r) => r.verdict === 'YABANCI_PLAKA').length,
      unregisteredCount: results.filter((r) => r.verdict === 'KAYITSIZ_HARCAMA').length,
      totalInvoicedTl: kurusToTl(nonDupTry.reduce((s, r) => s + r.odenecekKurus, 0)),
      totalMatchedTrussTl: kurusToTl(nonDupTry.reduce((s, r) => s + r.trussKurus, 0)),
      netOverchargeTl: kurusToTl(nonDupTry.filter((r) => OVERCHARGE_SET.has(r.verdict)).reduce((s, r) => s + r.farkKurus, 0)),
    },
    results,
  };
}

module.exports = { reconcileEfaturaBatch, auditUnapprovedLines, computeLineGrossAllocations };
