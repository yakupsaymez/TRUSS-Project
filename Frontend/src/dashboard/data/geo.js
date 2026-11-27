/** Koordinat koruması: (0,0) "Null Island", null ve operasyon bölgesi dışı konumlar haritaya çizilmez. */
export const TR_BOUNDS = { latMin: 35.8, latMax: 42.2, lonMin: 25.6, lonMax: 44.9 };
export const MAP_BOUNDS = { latMin: 40.7, latMax: 41.32, lonMin: 28.58, lonMax: 29.66 };

export const COORD_REASON = {
  KOORDINAT_YOK: 'Konum verisi yok (null) — cihaz hiç bildirmedi',
  GECERSIZ_0_0: '(0,0) Null Island — GPS ilk-kilit hatası, reddedildi',
  ARALIK_DISI: 'Operasyon bölgesi dışı — cihaz yapılandırma hatası',
};

export function coordStatus(lat, lon) {
  if (lat == null || lon == null || !Number.isFinite(+lat) || !Number.isFinite(+lon)) return 'KOORDINAT_YOK';
  if (+lat === 0 && +lon === 0) return 'GECERSIZ_0_0';
  const b = TR_BOUNDS;
  if (lat < b.latMin || lat > b.latMax || lon < b.lonMin || lon > b.lonMax) return 'ARALIK_DISI';
  return 'OK';
}

export const fmtCoord = (v, pos, neg) => (v == null ? '—' : `${Math.abs(v).toFixed(4)}°${v >= 0 ? pos : neg}`);
