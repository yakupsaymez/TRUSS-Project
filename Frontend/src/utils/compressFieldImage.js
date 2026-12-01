export const TARGET_MAX_BYTES = 350 * 1024;
export const MAX_LONG_EDGE_PX = 1920;
export const QUALITY_STEPS = Object.freeze([0.82, 0.70, 0.58]);
export const DEFAULT_OUTPUT_MIME = 'image/jpeg';
const MAX_DECODE_INPUT_BYTES = 25 * 1024 * 1024;

const COMPRESSIBLE_EXT_MIME = Object.freeze({
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
});

const OUTPUT_MIME_EXT = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

const createAbortError = (signal) => {
  if (signal?.reason instanceof Error) {
    if (signal.reason.name === 'AbortError') return signal.reason;
  }
  if (typeof DOMException === 'function') {
    return new DOMException('Görsel sıkıştırma işlemi iptal edildi.', 'AbortError');
  }
  const err = new Error('Görsel sıkıştırma işlemi iptal edildi.');
  err.name = 'AbortError';
  return err;
};

const assertNotAborted = (signal) => {
  if (signal?.aborted) throw createAbortError(signal);
};

export function resolveCompressibleMime(file) {
  const rawType = String(file?.type || '').trim().toLowerCase();
  if (rawType === 'image/jpg') return 'image/jpeg';
  if (rawType === 'image/jpeg' || rawType === 'image/png' || rawType === 'image/webp') return rawType;
  if (rawType) return null;
  const extMatch = String(file?.name || '').trim().toLowerCase().match(/\.([a-z0-9]+)$/);
  return extMatch ? COMPRESSIBLE_EXT_MIME[extMatch[1]] || null : null;
}

export function syncFileExtension(fileName, targetExt = 'jpg') {
  const cleanExt = String(targetExt || 'jpg').replace(/^\.+/, '').toLowerCase() || 'jpg';
  const raw = String(fileName || '').trim();
  if (!raw) return `saha-gorsel.${cleanExt}`;
  const stripped = raw.replace(/\.[a-z0-9]{1,8}$/i, '') || 'saha-gorsel';
  return `${stripped}.${cleanExt}`.slice(0, 180);
}

export function computeTargetDimensions(width, height, maxLongEdge = MAX_LONG_EDGE_PX) {
  const w = Number(width);
  const h = Number(height);
  const cap = Number(maxLongEdge);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || !Number.isFinite(cap) || cap < 1) {
    return null;
  }
  const longEdge = Math.max(w, h);
  if (longEdge <= cap) {
    return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)), resized: false };
  }
  const scale = cap / longEdge;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    resized: true,
  };
}

async function decodeBrowserImage(file) {
  if (typeof globalThis.createImageBitmap === 'function') {
    const bmp = await globalThis.createImageBitmap(file);
    return {
      source: bmp,
      width: bmp.width,
      height: bmp.height,
      close: () => { if (typeof bmp.close === 'function') bmp.close(); },
    };
  }
  if (typeof globalThis.Image === 'function' && typeof URL?.createObjectURL === 'function') {
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new globalThis.Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
        el.src = objUrl;
      });
      return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        close: () => URL.revokeObjectURL(objUrl),
      };
    } catch (err) {
      URL.revokeObjectURL(objUrl);
      throw err;
    }
  }
  throw new Error('NO_IMAGE_DECODER');
}

function defaultCreateCanvas(width, height) {
  if (typeof globalThis.document?.createElement === 'function') {
    const c = globalThis.document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }
  if (typeof globalThis.OffscreenCanvas === 'function') {
    return new globalThis.OffscreenCanvas(width, height);
  }
  throw new Error('NO_CANVAS_RUNTIME');
}

async function exportCanvasBlob(canvas, mimeType, quality) {
  if (typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type: mimeType, quality });
  }
  if (typeof canvas.toBlob === 'function') {
    return new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('CANVAS_BLOB_NULL'))), mimeType, quality);
    });
  }
  throw new Error('NO_CANVAS_EXPORT');
}

export async function compressFieldImage(file, options = {}) {
  const {
    signal = null,
    maxBytes = TARGET_MAX_BYTES,
    maxLongEdge = MAX_LONG_EDGE_PX,
    qualitySteps = QUALITY_STEPS,
    outputMime = DEFAULT_OUTPUT_MIME,
    decodeImage = decodeBrowserImage,
    createCanvas = defaultCreateCanvas,
  } = options;

  assertNotAborted(signal);
  if (!file || typeof file !== 'object') return file;
  const size = Number(file.size ?? 0);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_DECODE_INPUT_BYTES) return file;
  if (!resolveCompressibleMime(file)) return file;

  let decoded = null;
  try {
    decoded = await decodeImage(file);
    assertNotAborted(signal);
    const dims = computeTargetDimensions(decoded?.width, decoded?.height, maxLongEdge);
    if (!dims) return file;
    if (size <= maxBytes && !dims.resized) return file;

    const canvas = createCanvas(dims.width, dims.height);
    const ctx = canvas?.getContext?.('2d', { alpha: false }) || canvas?.getContext?.('2d');
    if (!ctx || typeof ctx.drawImage !== 'function') return file;
    ctx.fillStyle = 'white';
    if (typeof ctx.fillRect === 'function') ctx.fillRect(0, 0, dims.width, dims.height);
    ctx.drawImage(decoded.source, 0, 0, dims.width, dims.height);

    let bestBlob = null;
    for (const q of qualitySteps) {
      assertNotAborted(signal);
      const blob = await exportCanvasBlob(canvas, outputMime, q);
      assertNotAborted(signal);
      if (!blob || !(blob.size > 0)) continue;
      if (!bestBlob || blob.size < bestBlob.size) bestBlob = blob;
      if (blob.size <= maxBytes) break;
    }

    if (!bestBlob || bestBlob.size >= size) return file;
    const finalMime = OUTPUT_MIME_EXT[bestBlob.type] ? bestBlob.type : outputMime;
    const finalName = syncFileExtension(file.name, OUTPUT_MIME_EXT[finalMime] || 'jpg');
    const lastModified = typeof file.lastModified === 'number' ? file.lastModified : Date.now();
    return new File([bestBlob], finalName, { type: finalMime, lastModified });
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') throw err?.name === 'AbortError' ? err : createAbortError(signal);
    return file;
  } finally {
    try { decoded?.close?.(); } catch { /* ignore */ }
  }
}
