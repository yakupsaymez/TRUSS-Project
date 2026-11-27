import { mulberry32 } from '../lib/rand.js';

/**
 * TRUSS ana kafesi: üçgen kesitli uzay kafes kiriş (3 kordon), 24 göz,
 * 4 modül (her modül = bir kiracı / organizasyon), 4 adet konik kafes ayak.
 * kind: 0 kordon · 1 düğüm çerçevesi · 2 diyagonal · 3 ayak dikmesi · 4 beton temel · 5 düğüm levhası
 */
export const TRUSS = {
  BAYS: 24,
  BAY: 2.6,
  Y: 6,
  H: 2.6,
  W: 1.5,
  GROUP_BAYS: 6,
  SPLIT: 3.6,
};
TRUSS.X0 = (-TRUSS.BAYS * TRUSS.BAY) / 2;
TRUSS.LEN = TRUSS.BAYS * TRUSS.BAY;

export function groupCenterX(g) {
  return TRUSS.X0 + (g * TRUSS.GROUP_BAYS + TRUSS.GROUP_BAYS / 2) * TRUSS.BAY;
}

export function buildMembers() {
  const { BAYS, BAY, Y, H, W, GROUP_BAYS, X0 } = TRUSS;
  const rand = mulberry32(7);
  const M = [];
  const push = (a, b, kind, group, thick, r = rand()) => M.push({ a, b, kind, group, thick, r });
  const node = (i, c, dx = 0) => {
    const x = X0 + i * BAY + dx;
    if (c === 0) return [x, Y, -W];
    if (c === 1) return [x, Y, W];
    return [x, Y + H, 0];
  };
  const SPLICE = 0.075;

  for (let i = 0; i < BAYS; i++) {
    const g = Math.floor(i / GROUP_BAYS);
    const ds = i % GROUP_BAYS === 0 && i > 0 ? SPLICE : 0;
    const de = (i + 1) % GROUP_BAYS === 0 && i + 1 < BAYS ? -SPLICE : 0;
    for (let c = 0; c < 3; c++) push(node(i, c, ds), node(i + 1, c, de), 0, g, 0.15, c * 0.37);
    [
      [0, 1],
      [0, 2],
      [1, 2],
    ].forEach(([p, q], f) => {
      const flip = (i + f) % 2 === 0;
      push(
        flip ? node(i, p, ds) : node(i, q, ds),
        flip ? node(i + 1, q, de) : node(i + 1, p, de),
        2,
        g,
        0.075,
      );
    });
  }

  for (let i = 0; i <= BAYS; i++) {
    const boundary = i % GROUP_BAYS === 0 && i > 0 && i < BAYS;
    const variants = boundary
      ? [
          [i / GROUP_BAYS - 1, -SPLICE],
          [i / GROUP_BAYS, SPLICE],
        ]
      : [[Math.min(Math.floor(i / GROUP_BAYS), 3), 0]];
    for (const [g, dx] of variants) {
      const th = boundary ? 0.13 : 0.085;
      push(node(i, 0, dx), node(i, 1, dx), 1, g, th);
      push(node(i, 1, dx), node(i, 2, dx), 1, g, th);
      push(node(i, 2, dx), node(i, 0, dx), 1, g, th);
      for (let c = 0; c < 3; c++) {
        const p = node(i, c, dx);
        push([p[0], p[1] - 0.14, p[2]], [p[0], p[1] + 0.14, p[2]], 5, g, 0.28);
      }
    }
  }

  // Konik kafes ayaklar (her modülün merkezinde)
  const C = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (let g = 0; g < 4; g++) {
    const px = groupCenterX(g);
    const levels = 4;
    const corner = (l, sx, sz) => {
      const t = l / levels;
      const hx = 1.15 + (0.5 - 1.15) * t;
      const hz = 2.1 + (W - 2.1) * t;
      return [px + sx * hx, Y * t, sz * hz];
    };
    for (let l = 0; l < levels; l++) {
      C.forEach(([sx, sz], k) => push(corner(l, sx, sz), corner(l + 1, sx, sz), 3, g, 0.13, k * 0.25));
      for (let k = 0; k < 4; k++) {
        const [ax, az] = C[k];
        const [bx, bz] = C[(k + 1) % 4];
        const flip = (l + k) % 2 === 0;
        push(corner(l + (flip ? 0 : 1), ax, az), corner(l + (flip ? 1 : 0), bx, bz), 2, g, 0.06);
      }
    }
    for (let l = 1; l < levels; l++) {
      for (let k = 0; k < 4; k++) {
        const [ax, az] = C[k];
        const [bx, bz] = C[(k + 1) % 4];
        push(corner(l, ax, az), corner(l, bx, bz), 1, g, 0.07);
      }
    }
    push([px, -0.7, 0], [px, 0.3, 0], 4, g, 5.2);
  }

  // Patlatılmış montaj vektörleri
  return M.map((m) => {
    const mx = (m.a[0] + m.b[0]) / 2;
    const my = (m.a[1] + m.b[1]) / 2;
    const mz = (m.a[2] + m.b[2]) / 2;
    let ex = 0;
    let ey = 0;
    let ez = 0;
    if (m.kind === 4) {
      ey = -4;
    } else {
      const dx = mx * 0.15;
      const dy = my - 3;
      const dz = mz + (rand() - 0.5) * 3;
      const l = Math.hypot(dx, dy, dz) || 1;
      const dist = 7 + rand() * 16;
      ex = (dx / l) * dist + (rand() - 0.5) * 6;
      ey = (dy / l) * dist + 4 + rand() * 8;
      ez = (dz / l) * dist;
    }
    return { ...m, exp: [ex, ey, ez] };
  });
}
