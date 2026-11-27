import * as THREE from 'three';
import { mulberry32 } from '../lib/rand.js';
import { TRUSS } from './truss.js';

/* ---------- CPU tarafı prosedürel arazi (GLSL ile aynı alanı paylaşan kontur kaynağı) ---------- */
function hash2(ix, iz) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function fbm(x, z) {
  let s = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < 5; i++) {
    s += a * vnoise(x * f, z * f);
    f *= 2.03;
    a *= 0.5;
  }
  return s;
}
const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

export function heightAt(x, z) {
  const corridor = smooth(5, 34, Math.abs(z));
  const n = fbm(x * 0.016 + 3.1, z * 0.016 - 1.7);
  const ridge = 1 - Math.abs(fbm(x * 0.008 - 7.0, z * 0.008 + 2.0) * 2 - 1);
  const h = (n * 16 - 6 + ridge * 10) * corridor;
  const quarry = -6 * smooth(26, 8, Math.hypot((x + 2) * 0.7, z - 34));
  return h + quarry * corridor;
}

export function buildTerrainGeometry(size = 340, seg = 200) {
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();
  return geo;
}

/* ---------- Sahadaki filo varlıkları (kamyon / iş makinesi gövdeleri) ---------- */
export function buildFleet() {
  const r = mulberry32(42);
  const items = [];
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 12; i++) {
      const x = -22 + i * 3.9 + (row % 2) * 1.3;
      const z = -13 - row * 4.4;
      const truck = r() < 0.7;
      items.push({
        x,
        z,
        sx: truck ? 3.1 : 2.2,
        sy: truck ? 1.3 : 1.05,
        sz: truck ? 1.3 : 1.5,
        ry: (r() - 0.5) * 0.08,
        beacon: r() < 0.22 ? 1 : 0,
        uplink: i % 3 === row % 3,
      });
    }
  }
  for (let i = 0; i < 9; i++) {
    const x = -24 + i * 5.8 + (r() - 0.5) * 2;
    const z = 27 + r() * 14;
    const ry = r() * Math.PI * 2;
    items.push({ x, z, sx: 2.1, sy: 1.35, sz: 1.7, ry, beacon: i % 4 === 1 ? 1 : 0, uplink: i % 2 === 0, arm: true });
  }
  return items;
}

export function buildFleetMeshes(material) {
  const items = buildFleet();
  const extra = items.filter((it) => it.arm).length;
  const count = items.length + extra;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const beacon = new Float32Array(count);
  const mesh = new THREE.InstancedMesh(geo, material, count);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  let k = 0;
  const beams = [];
  for (const it of items) {
    const h = heightAt(it.x, it.z);
    e.set(0, it.ry, 0);
    q.setFromEuler(e);
    p.set(it.x, h + it.sy / 2, it.z);
    s.set(it.sx, it.sy, it.sz);
    m.compose(p, q, s);
    mesh.setMatrixAt(k, m);
    beacon[k] = it.beacon;
    k++;
    if (it.arm) {
      e.set(0, it.ry, 0.62, 'YXZ');
      q.setFromEuler(e);
      const fx = Math.cos(-it.ry) * 1.9;
      const fz = Math.sin(-it.ry) * 1.9;
      p.set(it.x + fx, h + it.sy + 0.9, it.z + fz);
      s.set(3.4, 0.34, 0.38);
      m.compose(p, q, s);
      mesh.setMatrixAt(k, m);
      beacon[k] = 0;
      k++;
    }
    if (it.uplink && Math.abs(it.x) < TRUSS.LEN / 2 - 1) {
      const i = Math.round((it.x - TRUSS.X0) / TRUSS.BAY);
      const nx = TRUSS.X0 + i * TRUSS.BAY;
      beams.push([it.x, h + it.sy, it.z, nx, TRUSS.Y, it.z > 0 ? TRUSS.W : -TRUSS.W]);
    }
  }
  geo.setAttribute('aBeacon', new THREE.InstancedBufferAttribute(beacon, 1));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;

  const bpos = new Float32Array(beams.length * 6);
  const bt = new Float32Array(beams.length * 2);
  const br = new Float32Array(beams.length * 2);
  const rr = mulberry32(9);
  beams.forEach((b, i) => {
    bpos.set(b, i * 6);
    bt[i * 2] = 0;
    bt[i * 2 + 1] = 1;
    const v = rr();
    br[i * 2] = v;
    br[i * 2 + 1] = v;
  });
  const bgeo = new THREE.BufferGeometry();
  bgeo.setAttribute('position', new THREE.BufferAttribute(bpos, 3));
  bgeo.setAttribute('aT', new THREE.BufferAttribute(bt, 1));
  bgeo.setAttribute('aR', new THREE.BufferAttribute(br, 1));
  return { mesh, beamGeometry: bgeo };
}
