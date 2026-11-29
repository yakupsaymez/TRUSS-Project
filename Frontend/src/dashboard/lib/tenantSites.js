import { TR_BOUNDS, coordStatus } from '../data/geo.js';
import { compareTr } from './parseMeter.js';

export const SITE_CLUSTER_RADIUS_KM = 15;
export const MIN_SITE_BUFFER_DEG = 0.08;

export const TR_REFERENCE_HUBS = [
  { id: 'GBZ', ad: 'Gebze Lojistik Üssü', enlem: 40.8028, boylam: 29.4307, r: 0.22 },
  { id: 'BUR-NIL', ad: 'Bursa Nilüfer Lojistik', enlem: 40.2215, boylam: 28.9432, r: 0.22 },
  { id: 'BUR-GEM', ad: 'Bursa Gemlik Liman', enlem: 40.4321, boylam: 29.1562, r: 0.22 },
  { id: 'ANK', ad: 'Ankara Kazan Şantiyesi', enlem: 40.2014, boylam: 32.6839, r: 0.24 },
  { id: 'IZM', ad: 'İzmir Aliağa Terminali', enlem: 38.7996, boylam: 26.9718, r: 0.24 },
  { id: 'MER', ad: 'Mersin Liman Sahası', enlem: 36.8019, boylam: 34.6415, r: 0.24 },
  { id: 'GAZ', ad: 'Gaziantep OSB Sahası', enlem: 37.1485, boylam: 37.3324, r: 0.24 },
  { id: 'SAM', ad: 'Samsun Liman Sahası', enlem: 41.2928, boylam: 36.3313, r: 0.24 },
  { id: 'IST-HAD', ad: 'İstanbul Hadımköy Üssü', enlem: 41.1583, boylam: 28.6256, r: 0.22 },
  { id: 'KON-OSB', ad: 'Konya OSB Lojistik', enlem: 37.9714, boylam: 32.5968, r: 0.24 },
  { id: 'ADA-CEY', ad: 'Adana Ceyhan Terminali', enlem: 36.9854, boylam: 35.8152, r: 0.24 },
];

const INVALID_LABEL_RE = /(?:gps.*0\s*[,;]\s*0|ilk[-\s]?kilit|saha\s+atanmad|konum\s+yok)/i;
const toRad = (deg) => (deg * Math.PI) / 180;

export function haversineKm(lat1, lon1, lat2, lon2) {
  const la1 = Number(lat1), lo1 = Number(lon1), la2 = Number(lat2), lo2 = Number(lon2);
  if (!Number.isFinite(la1) || !Number.isFinite(lo1) || !Number.isFinite(la2) || !Number.isFinite(lo2)) return Infinity;
  const dLat = toRad(la2 - la1);
  const dLon = toRad(lo2 - lo1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(la1)) * Math.cos(toRad(la2)) * Math.sin(dLon / 2) ** 2;
  const dist = 6371 * 2 * Math.atan2(Math.sqrt(Math.max(0, a)), Math.sqrt(Math.max(0, 1 - a)));
  return Number.isFinite(dist) ? dist : 0;
}

export function sanitizeSiteLabel(raw) {
  const s = String(raw ?? '').trim();
  return !s || INVALID_LABEL_RE.test(s) ? '' : s;
}

export function slugSiteCode(rawName, lat, lng, fallbackIdx = 1) {
  const clean = String(rawName || '')
    .normalize('NFC').toLocaleUpperCase('tr-TR')
    .replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G')
    .replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C')
    .replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (clean && !clean.startsWith('SAHA-KUMESI')) {
    const parts = clean.split('-').filter(Boolean);
    return parts.length >= 2 ? `${parts[0].slice(0, 3)}-${parts[1].slice(0, 3)}` : parts[0].slice(0, 6);
  }
  return Number.isFinite(lat) && Number.isFinite(lng) ? `SH-${String(fallbackIdx).padStart(2, '0')}` : 'KONUM_YOK';
}

function matchReferenceHub(lat, lng) {
  let best = null, bestDist = Infinity;
  for (const h of TR_REFERENCE_HUBS) {
    const d = haversineKm(lat, lng, h.enlem, h.boylam);
    if (d < bestDist) { bestDist = d; best = h; }
  }
  return best && bestDist <= SITE_CLUSTER_RADIUS_KM ? best : null;
}

export function resolveVehicleSite(row, enlem, boylam) {
  if (coordStatus(enlem, boylam) !== 'OK') {
    return { id: 'KONUM_YOK', ad: 'Saha atanmadı', detay: 'Konum yok', enlem: null, boylam: null, r: 0.22, unmapped: true };
  }
  const lat = Number(enlem), lng = Number(boylam);
  const label = sanitizeSiteLabel(row?.son_konum_adi ?? row?.konum_adi);
  const hub = matchReferenceHub(lat, lng);
  if (label) {
    const id = hub && compareTr(hub.ad, label) === 0 ? hub.id : slugSiteCode(label, lat, lng);
    return { id, ad: label, enlem: lat, boylam: lng, r: hub?.r || 0.22, unmapped: false };
  }
  if (hub) return { ...hub, unmapped: false };
  const ad = `Bölge (${lat.toFixed(2)}°K, ${lng.toFixed(2)}°D)`;
  return { id: slugSiteCode('', lat, lng, 1), ad, enlem: lat, boylam: lng, r: 0.22, unmapped: false };
}

export function computeDynamicMapBounds(sites = [], located = []) {
  if (!located.length) return { ...TR_BOUNDS };
  let latMin = Infinity, latMax = -Infinity, lonMin = Infinity, lonMax = -Infinity;
  for (const p of located) {
    latMin = Math.min(latMin, p.lat); latMax = Math.max(latMax, p.lat);
    lonMin = Math.min(lonMin, p.lng); lonMax = Math.max(lonMax, p.lng);
  }
  for (const s of sites) {
    const pad = Math.max(MIN_SITE_BUFFER_DEG / 2, (Number(s.r) || 0.12) * 1.15);
    latMin = Math.min(latMin, s.centroidLat - pad); latMax = Math.max(latMax, s.centroidLat + pad);
    lonMin = Math.min(lonMin, s.centroidLng - pad); lonMax = Math.max(lonMax, s.centroidLng + pad);
  }
  const latSpan = Math.max(MIN_SITE_BUFFER_DEG, (latMax - latMin) * 1.16);
  const lonSpan = Math.max(MIN_SITE_BUFFER_DEG, (lonMax - lonMin) * 1.16);
  const latMid = (latMin + latMax) / 2, lonMid = (lonMin + lonMax) / 2;
  return {
    latMin: +(latMid - latSpan / 2).toFixed(6),
    latMax: +(latMid + latSpan / 2).toFixed(6),
    lonMin: +(lonMid - lonSpan / 2).toFixed(6),
    lonMax: +(lonMid + lonSpan / 2).toFixed(6),
  };
}

export function buildTenantSiteModel(vehicles = [], { alertsMap = null, includeArchived = false } = {}) {
  const pool = (Array.isArray(vehicles) ? vehicles : []).filter((v) => includeArchived || (v?.durum !== 'ARSIV' && !v?.arsivlendi_mi));
  const located = [], unlocatedVehicles = [];
  for (const v of pool) {
    const rawLat = v?.enlem ?? v?.son_enlem, rawLng = v?.boylam ?? v?.son_boylam;
    const cs = coordStatus(rawLat, rawLng);
    if (cs !== 'OK') unlocatedVehicles.push(v);
    else located.push({ v, lat: Number(rawLat), lng: Number(rawLng) });
  }
  if (!located.length) {
    return { sites: [], locatedVehicles: [], unlocatedVehicles, siteByVehicleId: new Map(), bounds: { ...TR_BOUNDS } };
  }

  located.sort((a, b) => compareTr(a.v.kod || a.v.plaka || a.v.id, b.v.kod || b.v.plaka || b.v.id));
  const rawClusters = [];
  for (const item of located) {
    let target = null, bestDist = Infinity;
    for (const c of rawClusters) {
      const d = haversineKm(item.lat, item.lng, c.centroidLat, c.centroidLng);
      if (d <= SITE_CLUSTER_RADIUS_KM && d < bestDist) { bestDist = d; target = c; }
    }
    if (!target) {
      rawClusters.push({ members: [item], centroidLat: item.lat, centroidLng: item.lng });
    } else {
      target.members.push(item);
      const n = target.members.length;
      target.centroidLat = +(target.members.reduce((s, m) => s + m.lat, 0) / n).toFixed(6);
      target.centroidLng = +(target.members.reduce((s, m) => s + m.lng, 0) / n).toFixed(6);
    }
  }

  const prelim = rawClusters.map((c) => {
    const labelCounts = new Map();
    for (const { v } of c.members) {
      const lbl = sanitizeSiteLabel(v.son_konum_adi ?? v.konum_adi ?? v.saha?.ad);
      if (lbl) labelCounts.set(lbl, (labelCounts.get(lbl) || 0) + 1);
    }
    const topLabel = [...labelCounts.entries()].sort((a, b) => b[1] - a[1] || compareTr(a[0], b[0]))[0]?.[0] || '';
    const hub = matchReferenceHub(c.centroidLat, c.centroidLng);
    const knownName = topLabel || hub?.ad || '';
    const maxDistKm = c.members.reduce((m, x) => Math.max(m, haversineKm(c.centroidLat, c.centroidLng, x.lat, x.lng)), 0);
    const radiusKm = Math.max(5.5, +(maxDistKm + 4.5).toFixed(2));
    const r = Math.max(MIN_SITE_BUFFER_DEG, +(Math.max(radiusKm / 111.32, hub?.r ? Math.min(hub.r, 0.16) : 0.1)).toFixed(4));
    const activeCount = c.members.filter(({ v }) => v.durum === 'AKTIF').length;
    const idleCount = c.members.filter(({ v }) => v.durum === 'BOSTA').length;
    const maintCount = c.members.filter(({ v }) => v.durum === 'BAKIMDA').length;
    const alertCount = c.members.filter(({ v }) => alertsMap?.get(v.id) === 'sig').length;
    const vehicleCount = c.members.length;
    const readinessPct = vehicleCount > 0 ? Math.round(((activeCount + idleCount) / vehicleCount) * 100) : 0;
    return {
      ...c, hub, knownName, sortName: knownName || `${c.centroidLat.toFixed(2)},${c.centroidLng.toFixed(2)}`,
      radiusKm, r, vehicleCount, activeCount, idleCount, maintCount, alertCount, readinessPct,
    };
  });

  prelim.sort((a, b) => b.vehicleCount - a.vehicleCount || compareTr(a.sortName, b.sortName));
  const usedIds = new Set();
  const siteByVehicleId = new Map();
  let unnamedSeq = 0;

  const sites = prelim.map((c, idx) => {
    const ad = c.knownName || `Saha Kümesi #${++unnamedSeq} (${c.centroidLat.toFixed(2)}°K, ${c.centroidLng.toFixed(2)}°D)`;
    const baseId = c.hub && compareTr(c.hub.ad, ad) === 0 ? c.hub.id : slugSiteCode(c.knownName, c.centroidLat, c.centroidLng, idx + 1);
    let id = baseId, dup = 2;
    while (usedIds.has(id)) id = `${baseId}-${dup++}`;
    usedIds.add(id);
    const site = {
      id, kod: id, ad,
      enlem: c.centroidLat, boylam: c.centroidLng,
      centroidLat: c.centroidLat, centroidLng: c.centroidLng,
      r: c.r, radiusKm: c.radiusKm,
      bbox: { latMin: +(c.centroidLat - c.r).toFixed(6), latMax: +(c.centroidLat + c.r).toFixed(6), lonMin: +(c.centroidLng - c.r).toFixed(6), lonMax: +(c.centroidLng + c.r).toFixed(6) },
      vehicleCount: c.vehicleCount, activeCount: c.activeCount, idleCount: c.idleCount, maintCount: c.maintCount, alertCount: c.alertCount, readinessPct: c.readinessPct,
      vehicleIds: c.members.map(({ v }) => v.id),
      unmapped: false,
    };
    for (const { v } of c.members) siteByVehicleId.set(v.id, site);
    return site;
  });

  return { sites, locatedVehicles: located.map((x) => x.v), unlocatedVehicles, siteByVehicleId, bounds: computeDynamicMapBounds(sites, located) };
}
