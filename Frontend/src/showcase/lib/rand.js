/** Deterministik PRNG — örnek veriler her yüklemede aynı kalır. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Türkçe karakterleri komut eşleştirme için sadeleştirir. */
export function fold(s) {
  return String(s)
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export const fmt1 = (v) =>
  v.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const fmt0 = (v) => Math.round(v).toLocaleString('tr-TR');
