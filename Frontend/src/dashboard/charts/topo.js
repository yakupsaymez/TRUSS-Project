import { mulberry32 } from '../../lib/rand.js';

/**
 * Sıfır-kütüphane topografya: deterministik yükseklik alanı + marching-squares eş yükselti eğrileri.
 * FE-BUG-16: Tek nokta / çakışık koordinat durumunda 0/0 = NaN bölmesini imha etmek için minimum 0.08° tampon uygulanır.
 */
export const MAP_W = 1000;
export const MAP_H = 760;
export const MIN_BOUNDS_BUFFER_DEG = 0.08;

export function normalizeBounds(B) {
  const rawLatMin = Number.isFinite(Number(B?.latMin)) ? Number(B.latMin) : 39.0;
  const rawLatMax = Number.isFinite(Number(B?.latMax)) ? Number(B.latMax) : rawLatMin;
  const rawLonMin = Number.isFinite(Number(B?.lonMin)) ? Number(B.lonMin) : 32.0;
  const rawLonMax = Number.isFinite(Number(B?.lonMax)) ? Number(B.lonMax) : rawLonMin;
  const loLat = Math.min(rawLatMin, rawLatMax);
  const hiLat = Math.max(rawLatMin, rawLatMax);
  const loLon = Math.min(rawLonMin, rawLonMax);
  const hiLon = Math.max(rawLonMin, rawLonMax);
  const latMid = (loLat + hiLat) / 2;
  const lonMid = (loLon + hiLon) / 2;
  const halfLat = Math.max(MIN_BOUNDS_BUFFER_DEG / 2, (hiLat - loLat) / 2);
  const halfLon = Math.max(MIN_BOUNDS_BUFFER_DEG / 2, (hiLon - loLon) / 2);
  return {
    latMin: latMid - halfLat,
    latMax: latMid + halfLat,
    lonMin: lonMid - halfLon,
    lonMax: lonMid + halfLon,
  };
}

export function projector(B) {
  const SB = normalizeBounds(B);
  const kx = MAP_W / (SB.lonMax - SB.lonMin);
  const ky = MAP_H / (SB.latMax - SB.latMin);
  const f = (lat, lon) => [(lon - SB.lonMin) * kx, (SB.latMax - lat) * ky];
  f.inv = (x, y) => [SB.latMax - y / ky, SB.lonMin + x / kx];
  const cosLat = Math.max(0.1, Math.cos((((SB.latMin + SB.latMax) / 2) * Math.PI) / 180));
  f.kmPx = kx / (111.32 * cosLat);
  f.bounds = SB;
  return f;
}

export function heightField(sites, proj) {
  const r = mulberry32(410029);
  const hills = (Array.isArray(sites) ? sites : [])
    .filter((s) => Number.isFinite(Number(s?.enlem)) && Number.isFinite(Number(s?.boylam)))
    .map((s) => {
      const [x, y] = proj(s.enlem, s.boylam);
      return { x, y, h: 0.9 + r() * 0.5, s: 70 + r() * 50 };
    });
  for (let i = 0; i < 14; i++) hills.push({ x: r() * MAP_W, y: r() * MAP_H, h: 0.35 + r() * 0.8, s: 60 + r() * 140 });
  return (x, y) => {
    let v = 0.55 - (y / MAP_H) * 0.5 - (x / MAP_W) * 0.15;
    for (const k of hills) {
      const dx = x - k.x;
      const dy = y - k.y;
      v += k.h * Math.exp(-(dx * dx + dy * dy) / (2 * k.s * k.s));
    }
    return v + 0.04 * Math.sin(x / 37) * Math.cos(y / 53);
  };
}

const CASES = [[], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[3, 0], [2, 1]], [[0, 2]], [[3, 0]], [[3, 0]], [[0, 2]], [[0, 1], [3, 2]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], []];

export function contours(h, levels, cols = 110, rows = 84) {
  const cw = MAP_W / cols;
  const ch = MAP_H / rows;
  const grid = [];
  for (let j = 0; j <= rows; j++) {
    const row = new Float32Array(cols + 1);
    for (let i = 0; i <= cols; i++) row[i] = h(i * cw, j * ch);
    grid.push(row);
  }
  return levels.map((L) => {
    let d = '';
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const tl = grid[j][i];
        const tr = grid[j][i + 1];
        const br = grid[j + 1][i + 1];
        const bl = grid[j + 1][i];
        const idx = (tl > L ? 8 : 0) | (tr > L ? 4 : 0) | (br > L ? 2 : 0) | (bl > L ? 1 : 0);
        if (!idx || idx === 15) continue;
        const x0 = i * cw;
        const y0 = j * ch;
        const t = (a, b) => (L - a) / (b - a || 1e-6);
        const edge = (e) => (e === 0 ? [x0 + t(tl, tr) * cw, y0] : e === 1 ? [x0 + cw, y0 + t(tr, br) * ch] : e === 2 ? [x0 + t(bl, br) * cw, y0 + ch] : [x0, y0 + t(tl, bl) * ch]);
        for (const [a, b] of CASES[idx]) {
          const p = edge(a);
          const q = edge(b);
          d += `M${p[0].toFixed(1)} ${p[1].toFixed(1)}L${q[0].toFixed(1)} ${q[1].toFixed(1)}`;
        }
      }
    }
    return { level: L, d };
  });
}
