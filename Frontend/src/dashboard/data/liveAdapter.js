import { TR_BOUNDS, coordStatus } from './geo.js';
import { todayISO, nf } from './format.js';
import {
  adaptOrganization,
  adaptWorkOrders,
  adaptTeamAndDrivers,
  adaptFeedbackTickets,
  adaptNotifications,
} from './liveOpsAdapter.js';

export const TR_SITES = [
  { id: 'MER', ad: 'Mersin Liman Sahası', enlem: 36.8019, boylam: 34.6415, r: 0.28, match: 'mersin' },
  { id: 'GBZ', ad: 'Gebze Lojistik Üssü', enlem: 40.8028, boylam: 29.4307, r: 0.25, match: 'gebze' },
  { id: 'ANK', ad: 'Ankara Kazan Şantiyesi', enlem: 40.2014, boylam: 32.6839, r: 0.28, match: 'kazan|ankara' },
  { id: 'IZM', ad: 'İzmir Aliağa Terminali', enlem: 38.7996, boylam: 26.9718, r: 0.26, match: 'aliağa|aliaga|izmir' },
  { id: 'GAZ', ad: 'Gaziantep OSB Sahası', enlem: 37.1485, boylam: 37.3324, r: 0.26, match: 'gaziantep' },
  { id: 'SAM', ad: 'Samsun Liman Sahası', enlem: 41.2928, boylam: 36.3313, r: 0.26, match: 'samsun' },
];
export const SITES = TR_SITES;

export function monthsBack(today, n) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  const out = [];
  for (let k = n - 1; k >= 0; k -= 1) out.push(new Date(Date.UTC(y, m - k, 1)).toISOString().slice(0, 7));
  return out;
}

export function resolveHasFinanceAccess(user) {
  if (!user) return false;
  const rol = user.role || user.rol;
  if (rol === 'SYSTEM_ADMIN') return true;
  if (typeof user.hasFinanceAccess === 'boolean') return user.hasFinanceAccess;
  return Boolean(user.yetkiler?.finans);
}

export function safeDivide(numerator, denominator, fallback = 0) {
  const n = Number(numerator);
  const d = Number(denominator);
  return Number.isFinite(n) && Number.isFinite(d) && d > 0 ? n / d : fallback;
}

export function formatMeterReading(value, sayacTipi = 'KM') {
  const unit = sayacTipi === 'SMH' ? 'SMH' : 'KM';
  const raw = Number(value);
  const safeVal = Number.isFinite(raw) && raw >= 0
    ? (unit === 'SMH' ? Math.round(raw * 10) / 10 : Math.round(raw))
    : 0;
  return { value: safeVal, unit, formatted: `${nf(safeVal)} ${unit}` };
}

export const parseCoord = (raw) => {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export function partitionMapVehicles(vehicles = []) {
  const valid = [], orphans = [];
  for (const v of vehicles) {
    const enlem = parseCoord(v.enlem ?? v.son_enlem);
    const boylam = parseCoord(v.boylam ?? v.son_boylam);
    const cs = coordStatus(enlem, boylam);
    if (cs === 'OK') valid.push({ ...v, enlem, boylam, coordStatus: 'OK' });
    else orphans.push({ ...v, enlem, boylam, coordStatus: cs });
  }
  return { valid, orphans };
}

export function computePartWear(row, guncelSayac, hasFinanceAccess = false) {
  const omur = Number(row?.degisim_araligi_km);
  const maliyet = hasFinanceAccess && row?.maliyet != null && Number.isFinite(Number(row.maliyet)) ? Number(row.maliyet) : null;
  if (!Number.isFinite(omur) || omur <= 0) {
    return { valid: false, id: `PRC-${row?.parca_id ?? 0}`, parca_adi: row?.parca_adi || 'Parça', takilma_sayac: 0, omur: 0, kalan: 0, ratio: 1, kullanimYuzdesi: 0, durum: 'SAGLAM', maliyet };
  }
  const roundM = (n) => (row?.sayac_tipi === 'SMH' ? Math.round(n * 10) / 10 : Math.round(n));
  const takilma = Number.isFinite(Number(row?.son_degisim_km)) ? roundM(Number(row.son_degisim_km)) : 0;
  const guncel = Number.isFinite(Number(guncelSayac)) ? roundM(Number(guncelSayac)) : roundM(Number(row?.guncel_km || 0));
  const kalan = roundM(takilma + omur - guncel);
  const ratio = safeDivide(kalan, omur, 0);
  const kullanimYuzdesi = Math.max(0, Math.round(safeDivide(Math.max(0, guncel - takilma), omur, 0) * 100));
  const durum = kalan <= 0 ? 'ASILDI' : ratio <= 0.1 ? 'KRITIK' : ratio <= 0.25 ? 'YAKLASAN' : 'SAGLAM';
  return { valid: true, id: `PRC-${row.parca_id}`, parca_id: row.parca_id, parca_adi: row.parca_adi, takilma_sayac: takilma, omur: roundM(omur), kalan, ratio, kullanimYuzdesi, durum, maliyet };
}

function resolveSite(row, enlem, boylam) {
  const name = String(row.son_konum_adi || '').toLocaleLowerCase('tr-TR');
  for (const s of TR_SITES) if (new RegExp(s.match, 'i').test(name)) return s;
  if (coordStatus(enlem, boylam) === 'OK') {
    let best = TR_SITES[0], bestD = Infinity;
    for (const s of TR_SITES) {
      const d = (s.enlem - enlem) ** 2 + (s.boylam - boylam) ** 2;
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }
  return { id: 'SAHA', ad: row.son_konum_adi || 'Konumsuz Saha', enlem: 39.9, boylam: 32.8, r: 0.25 };
}

const CHECKLIST_PIN_ZONES = [
  ['lastik_durumu', 'Lastikler', 0.18, 0.72],
  ['fren_durumu', 'Fren Sistemi', 0.82, 0.72],
  ['aydinlatma_durumu', 'Aydınlatma', 0.5, 0.12],
  ['sivi_sizinti_durumu', 'Sıvı / Sızıntı', 0.5, 0.42],
  ['kaporta_cam_durumu', 'Kaporta / Cam', 0.5, 0.28],
  ['guvenlik_ekipman_durumu', 'Güvenlik Ekipmanları', 0.34, 0.52],
  ['evrak_ruhsat_durumu', 'Evrak / Ruhsat', 0.66, 0.52],
  ['kabin_temizlik_durumu', 'Kabin / Temizlik', 0.5, 0.56],
];

function extractInspectionDefects(m) {
  const out = [];
  for (const [col, bolge, x, y] of CHECKLIST_PIN_ZONES) {
    const val = m?.[col];
    if (val === 'KRITIK' || val === 'KUSURLU') {
      out.push({ bolge, x, y, seviye: val === 'KRITIK' ? 'AĞIR' : 'ORTA', not: m.notlar || val });
    }
  }
  return out;
}

export function createEmptyLiveState(user = null, today = todayISO(), orgRow = null) {
  return {
    live: true, liveReady: false, loadError: null, today, months: monthsBack(today, 12),
    mapBounds: TR_BOUNDS, sites: TR_SITES, assets: [], drivers: [], belgeler: [],
    hareketler: [], yakitToplam: 0, bakimToplam: 0, genelOzet: null, aylikTrend: [],
    zimmet_devirleri: [], is_emirleri: [], woSeq: 1, ekip: [], talepler: [], bildirimler: [],
    tokenVersion: Number(user?.token_version ?? 0),
    org: adaptOrganization(orgRow, user),
  };
}

export function adaptLiveCommandData(raw = {}, { user = null, today = todayISO() } = {}) {
  const fin = resolveHasFinanceAccess(user);
  const base = createEmptyLiveState(user, today, raw.organization || null);
  const months = base.months;
  const aracRows = Array.isArray(raw.araclar) ? raw.araclar : [];
  const yakitRows = Array.isArray(raw.yakitlar) ? raw.yakitlar : [];
  const bakimRows = Array.isArray(raw.bakimlar) ? raw.bakimlar : [];
  const parcaRows = Array.isArray(raw.parcalar) ? raw.parcalar : [];
  const zimmetRows = Array.isArray(raw.zimmetler) ? raw.zimmetler : [];
  const woRows = Array.isArray(raw.isEmirleri) ? raw.isEmirleri : [];
  const anomRows = Array.isArray(raw.anomaliler) ? raw.anomaliler : [];
  const ekipRows = Array.isArray(raw.ekipUsers) ? raw.ekipUsers : [];
  const gbRows = Array.isArray(raw.geriBildirimler) ? raw.geriBildirimler : [];
  const bildirimRows = Array.isArray(raw.bildirimler) ? raw.bildirimler : [];

  const anomByYakit = new Map(
    anomRows.filter((a) => String(a?.durum || '').toLowerCase() !== 'yoksayildi').map((a) => [Number(a.yakit_id), a])
  );
  const byArac = (list) => {
    const m = new Map();
    for (const r of list) { const k = Number(r.arac_id); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return m;
  };
  const yMap = byArac(yakitRows), bMap = byArac(bakimRows), pMap = byArac(parcaRows), zMap = byArac(zimmetRows), wMap = byArac(woRows);

  const belgeler = [], hareketler = [], zimmet_devirleri = [];
  const assets = aracRows.map((row, idx) => {
    const numId = Number(row.arac_id), id = `ARAC-${numId}`, sayac_turu = row.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
    const guncel_sayac = formatMeterReading(row.guncel_sayac ?? (sayac_turu === 'SMH' ? row.guncel_calisma_saati : row.guncel_km), sayac_turu).value;
    const enlem = parseCoord(row.son_enlem), boylam = parseCoord(row.son_boylam), saha = resolveSite(row, enlem, boylam);
    const vWos = wMap.get(numId) || [], inService = vWos.some((w) => String(w.durum).toLowerCase() === 'serviste');
    const durum = row.arsivlendi_mi ? 'ARSIV' : inService ? 'BAKIMDA' : row.zimmetli_sofor_id ? 'AKTIF' : 'BOSTA';
    const baz = Number(row.hedef_tuketim) > 0 ? Number(row.hedef_tuketim) : sayac_turu === 'SMH' ? 16.5 : 32.0;
    const sigma = +(Math.max(0.8, baz * 0.09)).toFixed(2);
    const sinif = { id: sayac_turu, ad: row.kategori || (sayac_turu === 'SMH' ? 'İş Makinesi' : 'Ağır Vasıta'), tip: sayac_turu === 'SMH' ? 'IS_MAKINESI' : 'ARAC', sayac: sayac_turu, baz, sigma };

    const yAsc = (yMap.get(numId) || []).slice().sort((a, b) => String(a.tarih).localeCompare(String(b.tarih)) || Number(a.km || 0) - Number(b.km || 0));
    const bAsc = (bMap.get(numId) || []).slice().sort((a, b) => String(a.tarih).localeCompare(String(b.tarih)) || Number(a.km || 0) - Number(b.km || 0));

    const monthAgg = new Map(months.map((ym) => [ym, { ym, kullanim: 0, litre: 0, yakit: 0, bakim: 0, minK: Infinity, maxK: -Infinity }]));
    const rawFills = [], bakim_gecmisi = [];
    for (let i = 0; i < yAsc.length; i += 1) {
      const y = yAsc[i], prev = i > 0 ? yAsc[i - 1] : null, t = String(y.tarih).slice(0, 10), ym = t.slice(0, 7);
      const kmVal = Number(y.km || 0), lit = Number(y.litre || 0), delta = prev && kmVal > Number(prev.km || 0) ? kmVal - Number(prev.km || 0) : 0;
      const tuketim = delta > 0 ? (sayac_turu === 'SMH' ? lit / delta : (lit / delta) * 100) : baz;
      let z = +((tuketim - baz) / sigma).toFixed(2);
      if (anomByYakit.has(Number(y.yakit_id)) && z < 2.4) z = 2.6;
      const tutarVal = fin && y.tutar != null ? Number(y.tutar) : null;
      const rawStation = String(y.notlar || '').replace(/^İstasyon:\s*/i, '').trim();
      const fillObj = { id: `YK-${y.yakit_id}`, yakit_id: y.yakit_id, arac_id: id, tarih: t, litre: +lit.toFixed(1), tutar: tutarVal, sayac: kmVal || guncel_sayac, tuketim: +tuketim.toFixed(2), z, istasyon: rawStation || String(y.yakit_tipi || 'Saha İstasyonu').trim(), fatura_no: y.fatura_no || null };
      rawFills.push(fillObj);
      hareketler.push({ id: fillObj.id, tarih: t, arac_id: id, kod: row.plaka, tur: 'YAKIT', aciklama: String(y.notlar || y.yakit_tipi || 'Yakıt alımı'), miktar: fillObj.litre, birim: 'L', sayac: fillObj.sayac, tutar: tutarVal, belge_no: y.fatura_no || `YKT-${y.yakit_id}`, kaynak: y.olusturan_ad || 'sistem' });
      const mb = monthAgg.get(ym);
      if (mb) { mb.litre += lit; if (fin && tutarVal != null) mb.yakit += tutarVal; if (delta > 0) mb.kullanim += delta; if (kmVal > 0) { mb.minK = Math.min(mb.minK, kmVal); mb.maxK = Math.max(mb.maxK, kmVal); } }
    }
    for (const b of bAsc) {
      const t = String(b.tarih).slice(0, 10), ym = t.slice(0, 7), malVal = fin && b.maliyet != null ? Number(b.maliyet) : null;
      const bItem = { id: `BK-${b.bakim_id}`, bakim_id: Number(b.bakim_id), tarih: t, bakim_tipi: b.bakim_tipi, sayac: Number(b.km || guncel_sayac), tutar: malVal, fatura_no: b.fatura_no || `BKM-${b.bakim_id}`, notlar: b.notlar || '' };
      bakim_gecmisi.push(bItem);
      hareketler.push({ id: bItem.id, tarih: t, arac_id: id, kod: row.plaka, tur: 'BAKIM', aciklama: `${b.bakim_tipi}${b.notlar ? ` · ${b.notlar}` : ''}`, miktar: 1, birim: 'iş', sayac: bItem.sayac, tutar: malVal, belge_no: bItem.fatura_no, kaynak: b.olusturan_ad || 'servis' });
      const mb = monthAgg.get(ym);
      if (mb && fin && malVal != null) mb.bakim += malVal;
    }

    const tco = months.map((ym) => {
      const m = monthAgg.get(ym);
      const kullanim = Math.round(m.kullanim || (m.maxK > m.minK ? m.maxK - m.minK : 0));
      return { ym, kullanim, litre: Math.round(m.litre), yakit: fin ? Math.round(m.yakit) : 0, bakim: fin ? Math.round(m.bakim) : 0 };
    });

    const zInspPts = [];
    for (const z of zMap.get(numId) || []) {
      for (const m of [z.teslim_alma, z.teslim_etme].filter(Boolean)) {
        if (Number(m.sayac_degeri) > 0 && m.muayene_tarihi) {
          zInspPts.push({ tarih: String(m.muayene_tarihi).slice(0, 10), deger: Number(m.sayac_degeri), kaynak: 'Zimmet muayenesi' });
        }
      }
    }
    const meterPts = [
      ...yAsc.map((y) => ({ tarih: String(y.tarih).slice(0, 10), deger: Number(y.km || 0), kaynak: 'Yakıt fişi' })),
      ...bAsc.map((b) => ({ tarih: String(b.tarih).slice(0, 10), deger: Number(b.km || 0), kaynak: 'Bakım kaydı' })),
      ...zInspPts,
    ].filter((p) => p.deger > 0 && p.tarih).sort((a, b) => a.tarih.localeCompare(b.tarih) || a.deger - b.deger);

    if (!row.arsivlendi_mi) {
      for (const [col, tur, keyPre, pre] of [['muayene_tarihi', 'MUAYENE', 'MUAYENE', 'MUA'], ['sigorta_tarihi', 'TRAFIK_SIGORTASI', 'SIGORTA', 'TRF'], ['kasko_tarihi', 'KASKO', 'KASKO', 'KSK']]) {
        if (row[col]) {
          const docKey = `${keyPre}:${numId}`;
          belgeler.push({ id: docKey, kaynak_belge_anahtari: docKey, belge_turu: tur, alt_tur: null, arac_id: id, surucu_id: null, belge_no: `${pre}-${numId}`, bitis_tarihi: String(row[col]).slice(0, 10), s3_anahtar: `org_${row.org_id || 0}/belge/${numId}/${pre.toLowerCase()}.pdf` });
        }
      }
    }

    const parca_takip = (pMap.get(numId) || []).map((p) => computePartWear(p, guncel_sayac, fin)).filter((p) => p.valid);
    const zimmet_muayeneleri = [];
    for (const z of zMap.get(numId) || []) {
      const zDate = String(z.atanma_tarihi || today).slice(0, 10);
      zimmet_devirleri.push({ id: `ZD-${z.atama_id}`, atama_id: Number(z.atama_id), tarih: zDate, arac_id: id, kod: row.plaka, onceki: z.aktif ? 'Havuz' : z.sofor_ad_soyad, yeni: z.sofor_ad_soyad || '—', kaynak: z.aktif ? 'Aktif zimmet' : 'Tamamlanan zimmet', aktif: Boolean(z.aktif) });
      for (const m of [z.teslim_alma, z.teslim_etme].filter(Boolean)) {
        const kusurlar = extractInspectionDefects(m);
        zimmet_muayeneleri.push({
          id: `ZM-${m.muayene_id}`,
          muayene_id: Number(m.muayene_id),
          tur: m.muayene_tipi === 'TESLIM_ALMA' ? 'TESLIM' : 'IADE',
          tarih: String(m.muayene_tarihi).slice(0, 10),
          surucu: z.sofor_ad_soyad || 'Sürücü',
          sayac_degeri: m.sayac_degeri != null ? Number(m.sayac_degeri) : null,
          genel_sonuc: m.genel_sonuc || 'TEMIZ',
          notlar: m.notlar || null,
          foto_sayisi: Number(m.foto_sayisi ?? (Array.isArray(m.belgeler) ? m.belgeler.length : 0)),
          kusurlar,
        });
      }
    }

    const totalUse12 = tco.reduce((s, m) => s + m.kullanim, 0);
    return {
      id, arac_id: numId, kod: row.plaka, plaka: row.plaka, seri_no: null, alt_etiket: `${row.kategori || sinif.ad} · ${row.yil}`,
      marka: row.marka, model: row.model, kategori_id: row.kategori_id || null, kategori_adi: row.kategori || sinif.ad,
      tip: sinif.tip, sinif, sayac_turu, marka_model: `${row.marka} ${row.model}`.trim(), model_yili: Number(row.yil || 2024),
      saha, durum,
      zimmetli_surucu: row.zimmetli_sofor_id ? { id: `DRV-${row.zimmetli_sofor_id}`, user_id: Number(row.zimmetli_sofor_id), ad: row.zimmetli_sofor_ad || 'Atanmış Sürücü' } : { id: `UNASSIGNED-${numId}`, user_id: null, ad: 'Atanmadı' },
      guncel_sayac, gunluk_ort: Math.max(1, Math.round(totalUse12 / 365)),
      okumalar: meterPts.slice(-14), reddedilen: [],
      enlem, boylam, rota: (idx * 53 + 25) % 360,
      konum_zamani: row.son_konum_zamani ? Date.parse(row.son_konum_zamani) : null,
      tco, dolumlar: rawFills, bakim_gecmisi, parca_takip, zimmet_muayeneleri,
    };
  });

  hareketler.sort((a, b) => b.tarih.localeCompare(a.tarih));
  const is_emirleri = adaptWorkOrders(woRows, { fin, today });
  const { drivers, ekip } = adaptTeamAndDrivers({ ekipRows, aracRows, zimmetRows, user, fin, resolveHasFinanceAccess });
  const talepler = adaptFeedbackTickets(gbRows, { defaultOrgName: base.org.unvan });
  const bildirimler = adaptNotifications(bildirimRows, { fin });

  return {
    ...base,
    liveReady: true,
    loadError: null,
    yakitToplam: Number(raw.yakitToplam ?? yakitRows.length),
    bakimToplam: Number(raw.bakimToplam ?? bakimRows.length),
    genelOzet: fin && raw.genelOzet ? raw.genelOzet : null,
    aylikTrend: fin && Array.isArray(raw.aylikTrend) ? raw.aylikTrend : [],
    assets, drivers, belgeler, hareketler, zimmet_devirleri, is_emirleri, ekip, talepler, bildirimler,
  };
}
