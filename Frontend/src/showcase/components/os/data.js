import { mulberry32 } from '../../lib/rand.js';

/** TRUSS OS önizlemesi için deterministik ÖRNEK veri (gerçek müşteri verisi değildir). */
export const SITES = [
  { id: 'KUZ', name: 'Kuzey Taş Ocağı' },
  { id: 'LMN', name: 'Liman Lojistik Sahası' },
  { id: 'OTY', name: 'Otoyol Şantiyesi · K3' },
];

export const TYPES = [
  { id: 'EKS', name: 'Paletli Ekskavatör', meter: 'SMH', rate: [6, 11] },
  { id: 'LDR', name: 'Lastikli Yükleyici', meter: 'SMH', rate: [5, 10] },
  { id: 'DMP', name: 'Damperli Kamyon', meter: 'KM', rate: [120, 380] },
  { id: 'CKC', name: 'Çekici', meter: 'KM', rate: [300, 700] },
  { id: 'VNC', name: 'Mobil Vinç', meter: 'SMH', rate: [3, 8] },
  { id: 'HFT', name: 'Hafif Ticari', meter: 'KM', rate: [60, 220] },
];

export const STATUS = {
  AKTIF: { label: 'AKTİF' },
  BOSTA: { label: 'BOŞTA' },
  BAKIM: { label: 'BAKIMDA' },
  ARSIV: { label: 'ARŞİV' },
};

export const STAGES = ['AÇIK', 'SERVİSTE', 'TAMAMLANDI'];

export function makeFleet() {
  const r = mulberry32(2026);
  const assets = [];
  let n = 0;
  SITES.forEach((site, si) => {
    const count = [10, 8, 9][si];
    for (let i = 0; i < count; i++) {
      const type = TYPES[Math.floor(r() * TYPES.length)];
      n++;
      const code = `${type.id}-${String(n).padStart(2, '0')}`;
      const smh = type.meter === 'SMH';
      const meter = smh ? Math.round(1200 + r() * 8000) : Math.round(40000 + r() * 260000);
      const interval = smh ? 500 : 15000;
      const nextService = (Math.floor(meter / interval) + 1) * interval;
      const roll = r();
      const status = roll < 0.64 ? 'AKTIF' : roll < 0.8 ? 'BOSTA' : roll < 0.93 ? 'BAKIM' : 'ARSIV';
      const fuelDev = Math.round((r() * 2 - 1) * 8 + (status === 'BAKIM' ? 18 : 0));
      assets.push({
        code,
        type,
        site,
        siteIndex: si,
        meter,
        interval,
        nextService,
        status,
        fuelDev,
        util: Math.round(28 + r() * 68),
        rate: Math.round(type.rate[0] + r() * (type.rate[1] - type.rate[0])),
        operator: `OP-${String(Math.floor(r() * 90) + 10)}`,
        plate: smh ? null : `34 ${['TRS', 'KFS', 'YKT'][si]} ${Math.floor(100 + r() * 899)}`,
      });
    }
  });
  return assets;
}

const DEFECTS = ['Hidrolik hortum sızıntısı', 'Fren balatası aşınması', 'Palet gerginliği', 'Kabin camı çatlak', 'Turbo basınç kaybı', 'Lastik yanak hasarı', 'Kova dişi kırık'];

export function makeOrders(assets) {
  const r = mulberry32(77);
  const pool = assets.filter((a) => a.status === 'BAKIM' || a.status === 'BOSTA').concat(assets.slice(0, 4));
  return pool.slice(0, 8).map((a, i) => ({
    id: `İE-2026-${String(388 + i * 3).padStart(4, '0')}`,
    asset: a.code,
    site: a.site.name,
    defect: DEFECTS[Math.floor(r() * DEFECTS.length)],
    origin: `M-${String(9100 + i * 7)}`,
    stage: Math.min(2, Math.floor(r() * 3)),
    priority: r() < 0.35 ? 'YÜKSEK' : 'NORMAL',
  }));
}

const DOC_TYPES = ['Muayene', 'Trafik Sigortası', 'Kasko'];

export function makeDocs(assets) {
  const r = mulberry32(31);
  const [ty, tm, td] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date()).split('-').map(Number);
  return assets.slice(0, 22).map((a, i) => {
    const days = Math.round(4 + Math.pow(r(), 1.4) * 196);
    const d = new Date(Date.UTC(ty, tm - 1, td + days));
    return {
      id: `D-${String(500 + i)}`,
      asset: a.code,
      type: DOC_TYPES[i % DOC_TYPES.length],
      days,
      expiry: d.toISOString().slice(0, 10),
      angle: (i / 22) * Math.PI * 2 + r() * 0.15,
    };
  });
}
