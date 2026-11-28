/** Koordinat koruması: (0,0) "Null Island", null ve operasyon bölgesi dışı konumlar haritaya çizilmez. */
export const TR_BOUNDS = { latMin: 35.8, latMax: 42.2, lonMin: 25.6, lonMax: 44.9 };
export const MAP_BOUNDS = { latMin: 40.7, latMax: 41.32, lonMin: 28.58, lonMax: 29.66 };

export const COORD_REASON = {
  KOORDINAT_YOK: 'Konum verisi yok (null) — cihaz hiç bildirmedi',
  GECERSIZ_0_0: '(0,0) Null Island — GPS ilk-kilit hatası, reddedildi',
  ARALIK_DISI: 'Operasyon bölgesi dışı — cihaz yapılandırma hatası',
};

export function coordStatus(lat, lon) {
  if (lat == null || lon == null) return 'KOORDINAT_YOK';
  if (typeof lat === 'string' && lat.trim() === '') return 'KOORDINAT_YOK';
  if (typeof lon === 'string' && lon.trim() === '') return 'KOORDINAT_YOK';
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return 'KOORDINAT_YOK';
  if (la === 0 && lo === 0) return 'GECERSIZ_0_0';
  const b = TR_BOUNDS;
  if (la < b.latMin || la > b.latMax || lo < b.lonMin || lo > b.lonMax) return 'ARALIK_DISI';
  return 'OK';
}

export const fmtCoord = (v, pos, neg) => (v == null || !Number.isFinite(Number(v)) ? '—' : `${Math.abs(Number(v)).toFixed(4)}°${Number(v) >= 0 ? pos : neg}`);
