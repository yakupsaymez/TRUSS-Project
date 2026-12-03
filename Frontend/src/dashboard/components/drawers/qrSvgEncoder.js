const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);

const VERSIONS_L = Object.freeze([
  { v: 1, dataCw: 19, ecCw: 7, align: [] },
  { v: 2, dataCw: 34, ecCw: 10, align: [6, 18] },
  { v: 3, dataCw: 55, ecCw: 15, align: [6, 22] },
  { v: 4, dataCw: 80, ecCw: 20, align: [6, 26] },
  { v: 5, dataCw: 108, ecCw: 26, align: [6, 30] },
]);

const FORMAT_L_MASK0 = 0x77c4;

function buildRsGenerator(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

export function computeRsRemainder(dataBytes, ecLen) {
  if (!Array.isArray(dataBytes) && !(dataBytes instanceof Uint8Array)) throw new Error('RS veri dizisi geçersiz.');
  if (dataBytes.length > 110) throw new Error('RS veri bloğu tek-blok V5-L kapasitesini (110 bayt) aşıyor.');
  if (!Number.isInteger(ecLen) || ecLen < 1 || ecLen > 68) throw new Error('RS hata düzeltme uzunluğu geçersiz.');
  const gen = buildRsGenerator(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < dataBytes.length; i += 1) {
    const factor = (dataBytes[i] ^ rem[0]) & 0xff;
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j += 1) rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return Array.from(rem);
}

const pushBits = (arr, val, len) => {
  for (let i = len - 1; i >= 0; i -= 1) arr.push(Boolean((val >>> i) & 1));
};

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  if (!bytes.length) throw new Error('QR içeriği boş olamaz.');
  const spec = VERSIONS_L.find((s) => bytes.length + 2 <= s.dataCw);
  if (!spec) throw new Error('QR veri uzunluğu V5-L kapasitesini (106 bayt) aşıyor.');

  const capBits = spec.dataCw * 8;
  const bits = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, bytes.length, 8);
  for (let i = 0; i < bytes.length; i += 1) pushBits(bits, bytes[i], 8);
  pushBits(bits, 0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(false);

  const dataCw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | (bits[i + j] ? 1 : 0);
    dataCw.push(b);
  }
  for (let padIdx = 0; dataCw.length < spec.dataCw; padIdx += 1) dataCw.push(padIdx % 2 === 0 ? 0xec : 0x11);

  const allCw = [...dataCw, ...computeRsRemainder(dataCw, spec.ecCw)];
  const allBits = [];
  for (const cw of allCw) pushBits(allBits, cw, 8);

  const size = 17 + 4 * spec.v;
  const modules = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunc = Array.from({ length: size }, () => Array(size).fill(false));
  const setFunc = (r, c, dark) => {
    if (r >= 0 && r < size && c >= 0 && c < size) { modules[r][c] = Boolean(dark); isFunc[r][c] = true; }
  };

  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        setFunc(r0 + dr, c0 + dc, inBox && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)));
      }
    }
  }
  for (let i = 8; i < size - 8; i += 1) { setFunc(6, i, i % 2 === 0); setFunc(i, 6, i % 2 === 0); }
  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if (isFunc[ar][ac]) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) setFunc(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
      }
    }
  }

  const tlFmt = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const spFmt = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
  ];
  for (let i = 0; i < 15; i += 1) {
    const bit = Boolean((FORMAT_L_MASK0 >>> (14 - i)) & 1);
    setFunc(tlFmt[i][0], tlFmt[i][1], bit);
    setFunc(spFmt[i][0], spFmt[i][1], bit);
  }
  setFunc(4 * spec.v + 9, 8, true);

  let bitIdx = 0;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = rightCol - dc;
        if (!isFunc[r][c]) {
          const dataBit = bitIdx < allBits.length ? allBits[bitIdx] : false;
          bitIdx += 1;
          modules[r][c] = (r + c) % 2 === 0 ? !dataBit : dataBit;
        }
      }
    }
    upward = !upward;
  }
  return { version: spec.v, size, modules };
}

export function buildQrSvgPath(modules, margin = 4) {
  let d = '';
  for (let r = 0; r < modules.length; r += 1) {
    for (let c = 0; c < modules[r].length; c += 1) {
      if (modules[r][c]) d += `M${c + margin} ${r + margin}h1v1h-1z`;
    }
  }
  return d;
}

export function renderQrSvgMarkup(text, { margin = 4 } = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const m = Math.max(0, Number.isInteger(margin) ? margin : 4);
  const total = size + m * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="TRUSS QR"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${buildQrSvgPath(modules, m)}" fill="#0b0b0a"/></svg>`;
}

export function buildAssetQrUrl(origin, asset) {
  const base = String(origin || '').replace(/\/+$/, '');
  const id = asset?.id || (asset?.arac_id != null ? `ARAC-${asset.arac_id}` : '');
  return `${base}/app?qr_arac=${encodeURIComponent(id)}`;
}

const escapeHtml = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

export function buildPrintableQrLabelHtml(asset, qrUrl, orgName = '') {
  const svg = renderQrSvgMarkup(qrUrl, { margin: 2 });
  const plaka = escapeHtml(asset?.plaka || asset?.kod || '—');
  const markaModel = escapeHtml(asset?.marka_model || '—');
  const kategori = escapeHtml(asset?.kategori_adi || asset?.sinif?.ad || 'Kurumsal Varlık');
  const sayac = escapeHtml(asset?.sayac_turu === 'SMH' ? 'SMH (Çalışma Saati)' : 'KM (Kilometre)');
  const kod = escapeHtml(asset?.id || '—');
  const org = escapeHtml(orgName || 'TRUSS Kurumsal Filo');
  const safeUrl = escapeHtml(qrUrl);
  return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"/><title>TRUSS Saha Kimlik Etiketi — ${plaka}</title><style>@page{size:105mm 74mm;margin:5mm}*{box-sizing:border-box}body{margin:0;padding:12px;font-family:system-ui,-apple-system,sans-serif;background:#f4f2ec;color:#0b0b0a}.card{max-width:396px;border:2px solid #0b0b0a;background:#ffffff;padding:12px;display:grid;grid-template-columns:132px 1fr;gap:12px;align-items:center}.qr{width:132px;height:132px;border:1px solid #0b0b0a;padding:4px}.qr svg{width:100%;height:100%;display:block}.kicker{font-size:10px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;border-bottom:2px solid #ff5b14;padding-bottom:3px;margin:0 0 6px}.plate{font-size:20px;font-weight:800;letter-spacing:.04em;margin:0 0 4px}.meta{font-size:11px;line-height:1.45;margin:0}.url{margin-top:6px;font-family:monospace;font-size:9px;word-break:break-all;color:#333}@media print{body{background:#ffffff;padding:0}.card{max-width:none;width:100%;height:100%}}</style></head><body><section class="card"><div class="qr">${svg}</div><div><p class="kicker">TRUSS SAHA KİMLİK ETİKETİ</p><h1 class="plate">${plaka}</h1><p class="meta"><b>${markaModel}</b><br/>Sınıf: ${kategori}<br/>Sayaç: ${sayac} · Sicil: ${kod}<br/>Kurum: ${org}</p><p class="url">${safeUrl}</p></div></section></body></html>`;
}
