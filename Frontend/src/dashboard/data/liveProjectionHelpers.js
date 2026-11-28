import { coordStatus } from './geo.js';

export const TR_SITES = [
  { id: 'MER', ad: 'Mersin Liman Sahası', enlem: 36.8019, boylam: 34.6415, r: 0.28 },
  { id: 'GBZ', ad: 'Gebze Lojistik Üssü', enlem: 40.8028, boylam: 29.4307, r: 0.25 },
  { id: 'ANK', ad: 'Ankara Kazan Şantiyesi', enlem: 40.2014, boylam: 32.6839, r: 0.28 },
  { id: 'IZM', ad: 'İzmir Aliağa Terminali', enlem: 38.7996, boylam: 26.9718, r: 0.26 },
  { id: 'GAZ', ad: 'Gaziantep OSB Sahası', enlem: 37.1485, boylam: 37.3324, r: 0.26 },
  { id: 'SAM', ad: 'Samsun Liman Sahası', enlem: 41.2928, boylam: 36.3313, r: 0.26 },
];

export const SITE_PROXIMITY_KM = 15;

const toRad = (deg) => (deg * Math.PI) / 180;

export function haversineKm(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function slugSiteId(rawName, enlem, boylam) {
  const clean = String(rawName || '')
    .normalize('NFC')
    .toLocaleUpperCase('tr-TR')
    .replace(/İ/g, 'I')
    .replace(/Ş/g, 'S')
    .replace(/Ğ/g, 'G')
    .replace(/Ü/g, 'U')
    .replace(/Ö/g, 'O')
    .replace(/Ç/g, 'C')
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (clean) {
    const parts = clean.split('-').filter(Boolean);
    return parts.length >= 2 ? `${parts[0].slice(0, 3)}-${parts[1].slice(0, 3)}` : parts[0].slice(0, 6);
  }
  return `BLG-${enlem.toFixed(1)}-${boylam.toFixed(1)}`;
}

/**
 * BUG-11: Koordinatı olmayan araçlara "Saha atanmadı" / "Konum yok" döner;
 * koordinatlı araçlarda yalnız <= 15 km gerçek yakınlıkta referans tesis eşler,
 * aksi halde yanlış ORG-A şehri yamamak yerine aracın gerçek bölge/koordinat etiketini üretir.
 */
export function resolveVehicleSite(row, enlem, boylam) {
  if (coordStatus(enlem, boylam) !== 'OK') {
    return {
      id: 'KONUM_YOK',
      ad: 'Saha atanmadı',
      detay: 'Konum yok',
      enlem: null,
      boylam: null,
      r: 0.22,
      unmapped: true,
    };
  }

  let bestSite = null;
  let bestDist = Infinity;
  for (const s of TR_SITES) {
    const dist = haversineKm(enlem, boylam, s.enlem, s.boylam);
    if (dist < bestDist) {
      bestDist = dist;
      bestSite = s;
    }
  }
  if (bestSite && bestDist <= SITE_PROXIMITY_KM) {
    return { ...bestSite, unmapped: false };
  }

  const locName = String(row?.son_konum_adi || '').trim();
  const ad = locName || `Bölge (${enlem.toFixed(2)}°K, ${boylam.toFixed(2)}°D)`;
  return {
    id: slugSiteId(locName, enlem, boylam),
    ad,
    enlem,
    boylam,
    r: 0.24,
    unmapped: false,
  };
}

export function buildTenantSites(assets = []) {
  const byId = new Map();
  for (const a of assets) {
    const s = a?.saha;
    if (!s || s.unmapped || coordStatus(s.enlem, s.boylam) !== 'OK') continue;
    if (!byId.has(s.id)) {
      byId.set(s.id, { id: s.id, ad: s.ad, enlem: s.enlem, boylam: s.boylam, r: s.r || 0.24 });
    }
  }
  return [...byId.values()];
}

/**
 * BUG-19: Sunucu yakit_anomalileri kayıtlarını yakit_id bazında indeksler;
 * yalnız durum === 'acik' olan anomalileri aktif kırmızı alarm olarak işaretler.
 */
export function indexAnomaliesByYakit(anomRows = []) {
  const grouped = new Map();
  for (const a of anomRows) {
    const yid = Number(a?.yakit_id);
    if (!Number.isInteger(yid) || yid <= 0) continue;
    if (!grouped.has(yid)) grouped.set(yid, []);
    grouped.get(yid).push(a);
  }
  const out = new Map();
  for (const [yid, list] of grouped.entries()) {
    const openRows = list.filter((x) => String(x?.durum || '').toLowerCase() === 'acik');
    const reviewedRows = list.filter((x) => String(x?.durum || '').toLowerCase() === 'incelendi');
    const pool = openRows.length ? openRows : (reviewedRows.length ? reviewedRows : list);
    const primary = pool.find((x) => x.tip === 'yuksek_tuketim') || pool[0];
    const durum = openRows.length ? 'acik' : (reviewedRows.length ? 'incelendi' : 'yoksayildi');
    out.set(yid, { durum, primary, acikSayisi: openRows.length });
  }
  return out;
}

export function projectFuelFill({ y, prev, id, sayac_turu, guncel_sayac, hedef, fin, anomEntry }) {
  const t = String(y.tarih).slice(0, 10);
  const kmVal = Number(y.km || 0);
  const lit = Number(y.litre || 0);
  const delta = prev && kmVal > Number(prev.km || 0) ? kmVal - Number(prev.km || 0) : 0;
  const tuketim = delta > 0 ? +(sayac_turu === 'SMH' ? lit / delta : (lit / delta) * 100).toFixed(2) : null;

  const srvEsik = anomEntry?.primary?.beklenen_esik != null && Number(anomEntry.primary.beklenen_esik) > 0
    ? Number(anomEntry.primary.beklenen_esik)
    : null;
  const beklenen_esik = srvEsik ?? (hedef != null && hedef > 0 ? +(hedef * 1.25).toFixed(2) : null);
  const olculen = anomEntry?.primary?.olculen_deger != null ? Number(anomEntry.primary.olculen_deger) : tuketim;
  const srvSapma = anomEntry?.primary?.sapma_yuzdesi != null && Number.isFinite(Number(anomEntry.primary.sapma_yuzdesi))
    ? Number(anomEntry.primary.sapma_yuzdesi)
    : null;
  const sapma_yuzdesi = srvSapma ?? (beklenen_esik != null && beklenen_esik > 0 && olculen != null
    ? +(((olculen - beklenen_esik) / beklenen_esik) * 100).toFixed(1)
    : null);

  const anomali_durum = anomEntry?.durum || null;
  const aktif_anomali = anomali_durum === 'acik';
  const tutarVal = fin && y.tutar != null ? Number(y.tutar) : null;
  const rawStation = String(y.notlar || '').replace(/^İstasyon:\s*/i, '').trim();

  return {
    fillObj: {
      id: `YK-${y.yakit_id}`,
      yakit_id: Number(y.yakit_id),
      arac_id: id,
      arac_num_id: y.arac_id != null ? Number(y.arac_id) : null,
      tarih: t,
      litre: +lit.toFixed(1),
      tutar: tutarVal,
      sayac: kmVal || guncel_sayac,
      km_raw: y.km != null ? Number(y.km) : null,
      tuketim,
      olculen_deger: olculen,
      beklenen_esik,
      sapma_yuzdesi,
      anomali_id: anomEntry?.primary?.anomali_id ? Number(anomEntry.primary.anomali_id) : null,
      anomali_durum,
      anomali_tipi: anomEntry?.primary?.tip || null,
      anomali_seviye: anomEntry?.primary?.seviye || null,
      anomali_aciklama: anomEntry?.primary?.aciklama || null,
      inceleme_notu: anomEntry?.primary?.inceleme_notu || null,
      inceleyen_ad: anomEntry?.primary?.inceleyen_ad || null,
      aktif_anomali,
      istasyon: rawStation || String(y.yakit_tipi || 'Saha İstasyonu').trim(),
      yakit_tipi: y.yakit_tipi || '',
      notlar: y.notlar || '',
      fatura_no: y.fatura_no || null,
      belge_url: fin ? (y.belge_url || null) : null,
    },
    delta,
    kmVal,
    lit,
    tutarVal,
    ym: t.slice(0, 7),
  };
}
