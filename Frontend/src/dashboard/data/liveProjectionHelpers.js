import {
  TR_REFERENCE_HUBS,
  SITE_CLUSTER_RADIUS_KM,
  haversineKm,
  resolveVehicleSite,
  buildTenantSiteModel,
} from '../lib/tenantSites.js';

export const TR_SITES = TR_REFERENCE_HUBS;
export const SITE_PROXIMITY_KM = SITE_CLUSTER_RADIUS_KM;
export { haversineKm, resolveVehicleSite };

export function buildTenantSites(assets = []) {
  const model = buildTenantSiteModel(assets);
  for (const a of assets) {
    const s = model.siteByVehicleId.get(a.id);
    if (s) {
      a.saha = { id: s.id, ad: s.ad, enlem: s.centroidLat, boylam: s.centroidLng, r: s.r, unmapped: false };
    } else if (a.durum === 'ARSIV' && Number.isFinite(a.enlem) && Number.isFinite(a.boylam)) {
      const near = model.sites.find((c) => haversineKm(a.enlem, a.boylam, c.centroidLat, c.centroidLng) <= SITE_CLUSTER_RADIUS_KM);
      if (near) a.saha = { id: near.id, ad: near.ad, enlem: near.centroidLat, boylam: near.centroidLng, r: near.r, unmapped: false };
    }
  }
  return model.sites;
}

export function resolveTenantMapBounds(assets = []) {
  return buildTenantSiteModel(assets).bounds;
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
