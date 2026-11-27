/**
 * Kamera koreografisi: her hikâye anahtarı bir kamera pozu + kafesin mekanik durumu.
 * Konum/hedef Catmull-Rom üzerinden, parametreler yumuşatılmış doğrusal karışımla örneklenir.
 */
import * as THREE from 'three';

export const CHAPTERS = [
  { code: '00', label: 'YAPI' },
  { code: '01', label: 'İZOLASYON' },
  { code: '02', label: 'KRONOLOJİ' },
  { code: '03', label: 'ZİMMET' },
  { code: '04', label: 'KASA' },
  { code: '05', label: 'TRUSS OS' },
  { code: '06', label: 'TERMİNAL' },
];

const D = {
  split: 0,
  tint: 0,
  stress: 0.12,
  flow: 0.55,
  scan: 0,
  ring: 0,
  dim: 0,
  beams: 0.25,
  radar: 0.6,
  map: 0,
  aperture: 0.9,
  parallax: 1,
};

export const KEYS = [
  { ...D, pos: [-31, 2.2, 23], tgt: [-3, 7.4, 0], fov: 40, aperture: 1.0 },
  { ...D, pos: [1.5, 9.5, 54], tgt: [0, 6.6, 0], fov: 30, split: 1, tint: 1, stress: 0, flow: 0.25, beams: 0, aperture: 0.5 },
  { ...D, pos: [15, 5.0, 10.5], tgt: [-1, 7.6, -0.5], fov: 44, stress: 1, flow: 1, beams: 1, aperture: 1.5 },
  { ...D, pos: [-17, 15.5, 17], tgt: [-5, 5.6, 0], fov: 38, scan: 1, flow: 0.4, aperture: 0.8 },
  { ...D, pos: [29.5, 7.15, 0.05], tgt: [-12, 7.35, 0], fov: 58, ring: 1, flow: 0.8, beams: 0, aperture: 1.6, parallax: 0.22 },
  { ...D, pos: [0.5, 80, 12], tgt: [0, 0, 0], fov: 34, dim: 0.55, beams: 1, flow: 0.9, radar: 1, map: 1, aperture: 0.15, parallax: 0.6 },
  { ...D, pos: [46, 1.6, 33], tgt: [6, 7.4, 0], fov: 36, dim: 0.12, flow: 0.7, beams: 0.6, aperture: 1.0 },
];

const PARAMS = Object.keys(D);
const posCurve = new THREE.CatmullRomCurve3(KEYS.map((k) => new THREE.Vector3(...k.pos)), false, 'catmullrom', 0.5);
const tgtCurve = new THREE.CatmullRomCurve3(KEYS.map((k) => new THREE.Vector3(...k.tgt)), false, 'catmullrom', 0.5);

const ease = (f) => {
  const s = f * f * f * (f * (f * 6 - 15) + 10);
  return f + (s - f) * 0.7;
};

export function createSample() {
  return { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 40, ...D };
}

export function sampleStory(s, out) {
  const n = KEYS.length - 1;
  const c = Math.min(n, Math.max(0, s));
  const i = Math.min(Math.floor(c), n - 1);
  const f = ease(c - i);
  const u = (i + f) / n;
  posCurve.getPoint(u, out.pos);
  tgtCurve.getPoint(u, out.tgt);
  const a = KEYS[i];
  const b = KEYS[i + 1];
  out.fov = a.fov + (b.fov - a.fov) * f;
  for (const p of PARAMS) out[p] = a[p] + (b[p] - a[p]) * f;
  return out;
}
