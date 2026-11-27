import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
export const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'Frontend', 'public');

export const COLORS = {
  bg: [0x0b, 0x0b, 0x0a],
  bone: [0xe9, 0xe4, 0xd8],
  sodium: [0xff, 0x5b, 0x14],
};

// Canonical Mark.jsx Warren truss geometry pixel-grid-aligned on a 48x48 square viewBox
const CHORD_SEGMENTS = [
  [4, 37.5, 44, 37.5, 3.4],
  [9, 10.5, 39, 10.5, 3.4],
];
const WEB_SEGMENTS = [
  [4, 37.5, 9, 10.5, 2.5],
  [9, 10.5, 16, 37.5, 2.5],
  [16, 37.5, 24, 10.5, 2.5],
  [24, 10.5, 32, 37.5, 2.5],
  [32, 37.5, 39, 10.5, 2.5],
  [39, 10.5, 44, 37.5, 2.5],
];
// 6x6 apex node -> exact integer pixel bounds at 16x16 (x:7..9, y:3..5) and 32x32 (x:14..18, y:6..10)
const NODE_BOX = { x0: 21, y0: 9, x1: 27, y1: 15 };

function distToSegmentSq(px, py, x1, y1, x2, y2, extendCap = false) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return (px - x1) ** 2 + (py - y1) ** 2;
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (extendCap) {
    const ext = 1.8 / Math.sqrt(lenSq);
    t = Math.max(-ext, Math.min(1 + ext, t));
  } else {
    t = Math.max(0, Math.min(1, t));
  }
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

function sampleViewBoxColor(vx, vy) {
  if (vx >= NODE_BOX.x0 && vx <= NODE_BOX.x1 && vy >= NODE_BOX.y0 && vy <= NODE_BOX.y1) {
    return COLORS.sodium;
  }
  for (const [x1, y1, x2, y2, w] of CHORD_SEGMENTS) {
    const hw = w / 2;
    if (y1 === y2 && Math.abs(vy - y1) <= hw && vx >= x1 - hw && vx <= x2 + hw) {
      return COLORS.bone;
    }
  }
  for (const [x1, y1, x2, y2, w] of WEB_SEGMENTS) {
    if (vy >= 8.8 && vy <= 39.2 && distToSegmentSq(vx, vy, x1, y1, x2, y2, false) <= (w / 2) ** 2) {
      return COLORS.bone;
    }
  }
  return COLORS.bg;
}

export function rasterizeMarkRgba(size, supersample = 8) {
  const buf = Buffer.alloc(size * size * 4);
  const scale = 48 / size;
  const invSamples = 1 / (supersample * supersample);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < supersample; sy += 1) {
        const vy = (py + (sy + 0.5) / supersample) * scale;
        for (let sx = 0; sx < supersample; sx += 1) {
          const vx = (px + (sx + 0.5) / supersample) * scale;
          const c = sampleViewBoxColor(vx, vy);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const off = (py * size + px) * 4;
      buf[off] = Math.round(r * invSamples);
      buf[off + 1] = Math.round(g * invSamples);
      buf[off + 2] = Math.round(b * invSamples);
      buf[off + 3] = 255;
    }
  }
  return buf;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function encodePngRgba(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

export function encodeIcoFromPngs(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dirEntries = [];
  let offset = 6 + entries.length * 16;
  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

function segmentPolygonPath(x1, y1, x2, y2, width) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const nx = (-dy / len) * (width / 2);
  const ny = (dx / len) * (width / 2);
  const f = (n) => Number(n.toFixed(2));
  return `M${f(x1 + nx)} ${f(y1 + ny)}L${f(x2 + nx)} ${f(y2 + ny)}L${f(x2 - nx)} ${f(y2 - ny)}L${f(x1 - nx)} ${f(y1 - ny)}Z`;
}

export function buildTrussMarkSvg() {
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">',
    '  <rect width="48" height="48" fill="#0b0b0a"/>',
    '  <path d="M4 37.5H44M9 10.5H39" stroke="#e9e4d8" stroke-width="3.4" stroke-linecap="square" fill="none"/>',
    '  <path d="M4 37.5L9 10.5L16 37.5L24 10.5L32 37.5L39 10.5L44 37.5" stroke="#e9e4d8" stroke-width="2.5" stroke-linejoin="miter" fill="none"/>',
    '  <rect x="21" y="9" width="6" height="6" fill="#ff5b14"/>',
    '</svg>\n',
  ].join('\n');
}

export function buildTrussMaskSvg() {
  // Single-layer #000000 silhouette on transparent ground with collar around apex node so Safari color="#ff5b14" renders crisp geometry
  const parts = [
    'M2.3 35.8H45.7V39.2H2.3Z',
    'M7.3 8.8H19.5V12.2H7.3Z',
    'M28.5 8.8H40.7V12.2H28.5Z',
    'M20.5 7.5H27.5V14.5H20.5Z',
    ...WEB_SEGMENTS.map(([x1, y1, x2, y2, w]) => {
      if (x2 === 24 && y2 === 10.5) return segmentPolygonPath(x1, y1, 22.1, 16.0, w);
      if (x1 === 24 && y1 === 10.5) return segmentPolygonPath(25.9, 16.0, x2, y2, w);
      return segmentPolygonPath(x1, y1, x2, y2, w);
    }),
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">\n  <path fill="#000000" d="${parts.join('')}"/>\n</svg>\n`;
}

export function decodeAndVerifyPng(buf, expectedSize) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(sig)) {
    throw new Error(`PNG_SIGNATURE_INVALID (expected 89 50 4E 47)`);
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (chunkType !== 'IHDR' || width !== expectedSize || height !== expectedSize || bitDepth !== 8 || colorType !== 6) {
    throw new Error(`PNG_IHDR_MISMATCH (${width}x${height}, expected ${expectedSize}x${expectedSize})`);
  }
  const idatParts = [];
  let pos = 8;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    if (type === 'IDAT') idatParts.push(buf.subarray(pos + 8, pos + 8 + len));
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const stride = 1 + width * 4;
  const hexAt = (x, y) => {
    const o = y * stride + 1 + x * 4;
    return `#${[raw[o], raw[o + 1], raw[o + 2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  };
  const bgHex = hexAt(1, 1);
  const centerGroundHex = hexAt(Math.floor(width / 2), height - 1);
  const apexX = Math.floor(width / 2);
  const apexY = Math.floor(height / 4);
  const sodiumHex = hexAt(apexX, apexY);
  const chordHex = hexAt(Math.floor(width / 2), Math.floor((height * 37.5) / 48));
  if (bgHex !== '#0b0b0a' || centerGroundHex !== '#0b0b0a') {
    throw new Error(`PNG_BG_MISMATCH (${expectedSize}px: got ${bgHex}/${centerGroundHex}, expected #0b0b0a)`);
  }
  if (sodiumHex !== '#ff5b14') {
    throw new Error(`PNG_SODIUM_NODE_MISMATCH (${expectedSize}px @(${apexX},${apexY}): got ${sodiumHex}, expected #ff5b14)`);
  }
  if (chordHex !== '#e9e4d8') {
    throw new Error(`PNG_CHORD_MISMATCH (${expectedSize}px: got ${chordHex}, expected #e9e4d8)`);
  }
  return { width, height, bgHex, sodiumHex, chordHex, bytes: buf.length };
}

export function generateBrandIcons(publicDir = PUBLIC_DIR) {
  fs.mkdirSync(publicDir, { recursive: true });
  for (const legacy of ['favicon.svg', 'logo192.png', 'logo512.png']) {
    const p = path.join(publicDir, legacy);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  const markSvg = buildTrussMarkSvg();
  const maskSvg = buildTrussMaskSvg();
  fs.writeFileSync(path.join(publicDir, 'truss-mark.svg'), markSvg, 'utf8');
  fs.writeFileSync(path.join(publicDir, 'truss-mask.svg'), maskSvg, 'utf8');

  const pngBySize = {};
  const verified = {};
  for (const size of [16, 32, 180]) {
    const png = encodePngRgba(size, size, rasterizeMarkRgba(size, 8));
    const outPath = path.join(publicDir, `truss-mark-${size}.png`);
    fs.writeFileSync(outPath, png);
    pngBySize[size] = png;
    verified[size] = decodeAndVerifyPng(fs.readFileSync(outPath), size);
  }

  const icoBuf = encodeIcoFromPngs([
    { size: 16, png: pngBySize[16] },
    { size: 32, png: pngBySize[32] },
  ]);
  fs.writeFileSync(path.join(publicDir, 'favicon.ico'), icoBuf);
  return { verified, icoBytes: icoBuf.length };
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const res = generateBrandIcons();
  console.log('[generate-brand-icons] OK:', JSON.stringify(res));
}
