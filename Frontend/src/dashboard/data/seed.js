import { mulberry32 } from '../../lib/rand.js';
import { todayISO, addDays, dayDiff } from './format.js';
import { DRIVER_NAMES, DRIVER_DOCS, STATIONS, KM_PARTS, SMH_PARTS, CAR_ZONES, MACH_ZONES, DEFECT_NOTES } from './catalog.js';

/**
 * Deterministik ÖNİZLEME veri seti — gerçek müşteri verisi değildir.
 * Alan adları TRUSS B2B şemasıyla birebir aynıdır (araclar, sayac_okumalari, yakit_kayitlari,
 * belgeler, parca_takip, zimmet_muayeneleri, is_emirleri, hareketler); backend bağlandığında
 * yalnız kaynak değişir, enstrümanlar değişmez.
 */
export const FUEL_TL = 52.8;

export const SITES = [
  { id: 'KUZ', ad: 'Kuzey Taş Ocağı', enlem: 41.205, boylam: 28.8, r: 0.045 },
  { id: 'OTY', ad: 'Otoyol Şantiyesi · K3', enlem: 41.07, boylam: 29.2, r: 0.05 },
  { id: 'LMN', ad: 'Liman Lojistik Sahası', enlem: 40.83, boylam: 29.44, r: 0.04 },
  { id: 'MRK', ad: 'Merkez Atölye', enlem: 40.965, boylam: 28.9, r: 0.03 },
];

export const CLASSES = {
  HFT: { id: 'HFT', ad: 'Hafif Ticari', tip: 'ARAC', sayac: 'KM', baz: 9.4, sigma: 0.85, ayl: [2600, 4200], marka: ['Ford Transit Custom', 'Fiat Doblo Cargo', 'Renault Trafic'] },
  PKP: { id: 'PKP', ad: 'Servis Pikabı', tip: 'ARAC', sayac: 'KM', baz: 11.8, sigma: 1.05, ayl: [2200, 3800], marka: ['Toyota Hilux', 'Isuzu D-Max', 'Ford Ranger'] },
  DMP: { id: 'DMP', ad: 'Damperli Kamyon', tip: 'ARAC', sayac: 'KM', baz: 36, sigma: 3.2, ayl: [3800, 6400], marka: ['Mercedes Arocs 4142', 'Ford F-MAX 4142D', 'MAN TGS 41.430'] },
  CKC: { id: 'CKC', ad: 'Çekici', tip: 'ARAC', sayac: 'KM', baz: 31.5, sigma: 2.6, ayl: [7000, 11000], marka: ['Volvo FH 500', 'Scania R 450'] },
  EKS: { id: 'EKS', ad: 'Paletli Ekskavatör', tip: 'IS_MAKINESI', sayac: 'SMH', baz: 18.5, sigma: 1.9, ayl: [150, 230], marka: ['CAT 336', 'Komatsu PC360', 'Hidromek HMK 370'] },
  LDR: { id: 'LDR', ad: 'Lastikli Yükleyici', tip: 'IS_MAKINESI', sayac: 'SMH', baz: 13.2, sigma: 1.4, ayl: [140, 210], marka: ['Volvo L120H', 'CAT 950 GC'] },
  GRD: { id: 'GRD', ad: 'Greyder', tip: 'IS_MAKINESI', sayac: 'SMH', baz: 15.4, sigma: 1.6, ayl: [110, 180], marka: ['CAT 140K', 'Hidromek HMK 600 MG'] },
  VNC: { id: 'VNC', ad: 'Mobil Vinç', tip: 'IS_MAKINESI', sayac: 'SMH', baz: 9.6, sigma: 1.1, ayl: [80, 150], marka: ['Liebherr LTM 1090', 'Tadano GR-1000'] },
};

const PLAN = 'DMP EKS EKS HFT DMP LDR CKC PKP EKS DMP GRD HFT EKS DMP VNC CKC LDR EKS PKP DMP HFT EKS DMP GRD LDR CKC DMP EKS HFT PKP DMP VNC EKS LDR DMP HFT CKC EKS DMP PKP GRD DMP LDR EKS'.split(' ');
const ARCHIVED = new Set([11, 29, 40]);
const NOCOORD = { 7: 'zero', 23: 'zero', 34: 'null', 38: 'range' };
const ANOM_HIGH = { 4: 2, 13: 1, 21: 2, 31: 1, 9: 1, 26: 1 };
const ANOM_LOW = new Set([17, 35]);

const LETTERS = 'ABCDEFGHJKLMNPRSTUVYZ';

function gauss(r) {
  let u = 0;
  let v = 0;
  while (!u) u = r();
  while (!v) v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

export function monthsBack(today, n) {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  const out = [];
  for (let k = n - 1; k >= 0; k--) out.push(new Date(Date.UTC(y, m - k, 1)).toISOString().slice(0, 7));
  return out;
}

function docOffset(r) {
  const u = r();
  if (u < 0.06) return -(1 + Math.floor(r() * 21));
  if (u < 0.15) return Math.floor(r() * 16);
  if (u < 0.25) return 16 + Math.floor(r() * 15);
  return 31 + Math.floor(r() * 320);
}

export function createSeed() {
  const r = mulberry32(20261127);
  const today = todayISO();
  const months = monthsBack(today, 12);
  const priceAt = (k) => 47.6 + (FUEL_TL - 47.6) * (k / 11);
  const drivers = DRIVER_NAMES.map((ad, i) => ({ id: `DRV-${String(i + 1).padStart(2, '0')}`, ad }));
  const DOC_PREFIX = { MUAYENE: 'MUA', TRAFIK_SIGORTASI: 'TRF', KASKO: 'KSK', SURUCU_BELGESI: 'SRB' };
  let seq = 1;
  const belgeler = [];

  const assets = PLAN.map((cid, i) => {
    const cls = CLASSES[cid];
    const km = cls.sayac === 'KM';
    const id = `VH-${1001 + i}`;
    const kod = `${cid}-${String(i + 1).padStart(2, '0')}`;
    const site = km ? SITES[[1, 2, 3, 0, 2][i % 5]] : SITES[r() < 0.58 ? 0 : 1];
    const archived = ARCHIVED.has(i);
    const roll = r();
    const durum = archived ? 'ARSIV' : roll < 0.68 ? 'AKTIF' : roll < 0.84 ? 'BOSTA' : 'BAKIMDA';
    const dailyRate = (cls.ayl[0] + r() * (cls.ayl[1] - cls.ayl[0])) / 30;
    const guncel = km ? Math.round(38000 + r() * 290000) : Math.round(1800 + r() * 12000);
    const driver = i === 2 || i === 4 ? drivers[2] : drivers[(i * 7 + 3) % drivers.length];
    const marka = pick(r, cls.marka);

    // --- Sayaç kronolojisi (monoton, doğrulanmış) ---
    const lastGap = archived ? 170 + Math.floor(r() * 60) : Math.floor(r() * 3);
    let d = addDays(today, -lastGap);
    let v = guncel;
    const okumalar = [];
    for (let k = 0; k < 11; k++) {
      okumalar.unshift({ tarih: d, deger: v, kaynak: k === 0 ? 'Sürücü uygulaması' : k % 3 ? 'Saha okuması' : 'Atölye girişi' });
      const gap = 9 + Math.floor(r() * 8);
      v = Math.max(0, Math.round(v - dailyRate * gap * (0.7 + r() * 0.6)));
      d = addDays(d, -gap);
    }
    const reddedilen = [];
    if (i % 6 === 1 && !archived) {
      const ref = okumalar[7];
      reddedilen.push({ tarih: ref.tarih, deger: Math.round(ref.deger * 0.93), kod: 'SAYAC_GERILEME', status: 422 });
    }
    if (i % 9 === 4 && !archived) {
      const ref = okumalar[4];
      reddedilen.push({ tarih: ref.tarih, deger: Math.round(ref.deger + (km ? 9000 : 160)), kod: 'FIZIKSEL_SINIR', status: 422 });
    }

    // --- Konum ---
    let enlem = +(site.enlem + gauss(r) * site.r * 0.45).toFixed(5);
    let boylam = +(site.boylam + gauss(r) * site.r * 0.55).toFixed(5);
    if (NOCOORD[i] === 'zero') {
      enlem = 0;
      boylam = 0;
    } else if (NOCOORD[i] === 'null') {
      enlem = null;
      boylam = null;
    } else if (NOCOORD[i] === 'range') {
      enlem = 52.37022;
      boylam = 4.89517;
    }

    // --- 12 aylık TCO ---
    const archMonth = archived ? 11 - Math.ceil(lastGap / 30) : 99;
    const tco = months.map((ym, k) => {
      if (k > archMonth) return { ym, kullanim: 0, litre: 0, yakit: 0, bakim: 0 };
      const statusF = durum === 'BAKIMDA' && k === 11 ? 0.45 : durum === 'BOSTA' ? 0.72 : 1;
      const season = 1 + 0.13 * Math.sin(((k + 3) / 12) * Math.PI * 2);
      const use = dailyRate * 30 * season * statusF * (0.85 + r() * 0.3);
      let cons = cls.baz * (1 + gauss(r) * 0.035);
      if (ANOM_HIGH[i] && k === 10) cons *= 1.24;
      const litre = km ? (use * cons) / 100 : use * cons;
      let bakim = (km ? use * (cid === 'HFT' || cid === 'PKP' ? 0.55 : 1.55) : use * 185) * (0.6 + r() * 0.8);
      if (r() < 0.07) bakim += 30000 + r() * 140000;
      if (k === 8 && !km && r() < 0.6) bakim += 130000 + r() * 170000;
      return { ym, kullanim: Math.round(use), litre: Math.round(litre), yakit: Math.round(litre * priceAt(k)), bakim: Math.round(bakim) };
    });

    // --- Yakıt dolumları (son 90 gün) ---
    const dolumlar = [];
    if (!archived) {
      let t = addDays(today, -88 + Math.floor(r() * 5));
      let sayac = guncel - dailyRate * dayDiff(t, today);
      while (dayDiff(t, today) >= 0) {
        const gap = km ? 6 + Math.floor(r() * 5) : 4 + Math.floor(r() * 3);
        const use = dailyRate * gap * (0.8 + r() * 0.4);
        sayac += use;
        let z = Math.max(-1.95, Math.min(1.95, gauss(r) * 0.8));
        dolumlar.push({ z, use, t, sayac });
        t = addDays(t, gap);
      }
      const n = dolumlar.length;
      if (ANOM_HIGH[i]) {
        dolumlar[n - 2].z = 2.3 + r() * 1.7;
        if (ANOM_HIGH[i] > 1) dolumlar[n - 5].z = 2.15 + r() * 1.1;
      }
      if (ANOM_LOW.has(i)) dolumlar[n - 3].z = -2.15 - r() * 0.7;
      dolumlar.forEach((f, k) => {
        const tuketim = cls.baz + f.z * cls.sigma;
        const litre = km ? (f.use * tuketim) / 100 : f.use * tuketim;
        dolumlar[k] = {
          id: `YK-${String(seq++).padStart(5, '0')}`,
          arac_id: id,
          tarih: f.t,
          litre: Math.round(litre * 10) / 10,
          tutar: Math.round(litre * FUEL_TL * 100) / 100,
          sayac: Math.min(guncel, Math.round(f.sayac)),
          tuketim: Math.round(tuketim * 100) / 100,
          z: Math.round(f.z * 100) / 100,
          istasyon: pick(r, STATIONS),
        };
      });
    }

    // --- Belgeler ---
    if (!archived) {
      const types = km || r() < 0.5 ? ['MUAYENE', 'TRAFIK_SIGORTASI', 'KASKO'] : ['MUAYENE', 'KASKO'];
      types.forEach((tur) => {
        let off = docOffset(r);
        if (i === 4 && tur === 'MUAYENE') off = 9;
        if (i === 2 && tur === 'KASKO') off = -4;
        const no = `${DOC_PREFIX[tur]}-${today.slice(0, 4)}-${String(10000 + Math.floor(r() * 89999))}`;
        belgeler.push({ id: `BLG-${String(seq++).padStart(5, '0')}`, belge_turu: tur, alt_tur: null, arac_id: id, surucu_id: null, belge_no: no, bitis_tarihi: addDays(today, off), s3_anahtar: `org-a/belge/${id}/${tur.toLowerCase()}-${no}.pdf` });
      });
    }

    // --- Parça takip (araç üzerindeki ömür; depo stoğu değil) ---
    const parca_takip = [];
    if (!archived) {
      const pool = (km ? KM_PARTS : SMH_PARTS).slice();
      const count = 3 + Math.floor(r() * 2);
      for (let k = 0; k < count; k++) {
        const [ad, omur] = pool.splice(Math.floor(r() * pool.length), 1)[0];
        const used = 0.12 + Math.pow(r(), 0.8) * 0.98;
        const takilma = Math.round(guncel - omur * used);
        parca_takip.push({ id: `PRC-${seq++}`, parca_adi: ad, takilma_sayac: takilma, omur, kalan: takilma + omur - guncel });
      }
    }

    // --- Zimmet muayeneleri (fotoğraflı teslim/iade) ---
    const zones = km ? CAR_ZONES : MACH_ZONES;
    const zimmet_muayeneleri = [0, 1].map((k) => {
      const nk = Math.floor(r() * (k ? 2 : 4));
      const kusurlar = Array.from({ length: nk }, () => {
        const [bolge, x, y] = pick(r, zones);
        return { bolge, x, y, seviye: pick(r, ['HAFİF', 'HAFİF', 'ORTA', 'AĞIR']), not: pick(r, DEFECT_NOTES) };
      });
      return {
        id: `M-${9100 + i * 3 + k}`,
        tur: k ? 'IADE' : 'TESLIM',
        tarih: addDays(today, -(k ? 8 + Math.floor(r() * 30) : 60 + Math.floor(r() * 90))),
        surucu: driver.ad,
        foto_sayisi: 8 + Math.floor(r() * 5),
        kusurlar,
        imza_ozeti: Array.from({ length: 16 }, () => '0123456789abcdef'[Math.floor(r() * 16)]).join(''),
      };
    });

    return {
      id,
      kod,
      plaka: km ? `34 ${LETTERS[Math.floor(r() * 21)]}${LETTERS[Math.floor(r() * 21)]}${LETTERS[Math.floor(r() * 21)]} ${100 + Math.floor(r() * 899)}` : null,
      seri_no: km ? null : `${marka.split(' ')[0].slice(0, 3).toUpperCase()}${String(Math.floor(r() * 1e7)).padStart(7, '0')}`,
      tip: cls.tip,
      sinif: cls,
      sayac_turu: cls.sayac,
      marka_model: marka,
      model_yili: 2016 + Math.floor(r() * 10),
      saha: site,
      durum,
      zimmetli_surucu: driver,
      guncel_sayac: guncel,
      gunluk_ort: Math.round(dailyRate),
      okumalar,
      reddedilen,
      enlem,
      boylam,
      rota: Math.floor(r() * 360),
      konum_zamani: archived ? Date.parse(addDays(today, -lastGap)) : Date.now() - Math.floor(r() * 540000),
      tco,
      dolumlar,
      parca_takip,
      zimmet_muayeneleri,
    };
  });

  drivers.forEach((dr, i) => {
    const n = i % 3 === 0 ? 2 : 1;
    for (let k = 0; k < n; k++) {
      let off = docOffset(r);
      if (dr.id === 'DRV-03' && k === 0) off = 12;
      const no = `SRB-${String(100000 + Math.floor(r() * 899999))}`;
      belgeler.push({ id: `BLG-${String(seq++).padStart(5, '0')}`, belge_turu: 'SURUCU_BELGESI', alt_tur: DRIVER_DOCS[(i + k) % DRIVER_DOCS.length], arac_id: null, surucu_id: dr.id, belge_no: no, bitis_tarihi: addDays(today, off), s3_anahtar: `org-a/belge/surucu/${dr.id}/${no}.pdf` });
    }
  });

  // --- Hareket defteri (yakıt + bakım) ---
  const hareketler = [];
  assets.forEach((a) => {
    a.dolumlar.forEach((f) => hareketler.push({ id: f.id, tarih: f.tarih, arac_id: a.id, kod: a.kod, tur: 'YAKIT', aciklama: f.istasyon, miktar: f.litre, birim: 'L', sayac: f.sayac, tutar: f.tutar, belge_no: `FİŞ-${f.id.slice(3)}`, kaynak: 'sistem' }));
    if (a.durum !== 'ARSIV' && r() < 0.7) {
      const t = addDays(today, -Math.floor(r() * 85));
      const p = a.parca_takip[0];
      hareketler.push({ id: `BK-${seq++}`, tarih: t, arac_id: a.id, kod: a.kod, tur: 'BAKIM', aciklama: p ? `${p.parca_adi} değişimi` : 'Periyodik kontrol', miktar: 1, birim: 'iş', sayac: a.guncel_sayac - Math.round(a.gunluk_ort * dayDiff(t, today)), tutar: Math.round(4500 + r() * 42000), belge_no: `FTR-${String(seq).padStart(6, '0')}`, kaynak: 'sistem' });
    }
  });
  hareketler.sort((x, y) => (x.tarih < y.tarih ? 1 : x.tarih > y.tarih ? -1 : 0));

  return { today, months, assets, drivers, belgeler, hareketler, tokenVersion: 14 };
}
