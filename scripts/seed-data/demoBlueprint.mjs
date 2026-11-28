const TR_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Istanbul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const DEMO_PASSWORD = 'TrussDemo!2026#S2';
export const DEMO_LEAD_PREFIX = 'seed-demo-lead-';

export const todayTR = (now = new Date()) => TR_FMT.format(now);
export const addDaysISO = (iso, days) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

export const DEMO_ORGS = {
  ORG_A: {
    key: 'ORG_A',
    unvan: 'TRUSS Ağır Nakliyat & İnşaat A.Ş.',
    vergi_no: '7840551923',
    plan_tipi: 'ENTERPRISE',
    aylik_yakit_butcesi: 680000,
    aylik_bakim_butcesi: 240000,
  },
  ORG_B: {
    key: 'ORG_B',
    unvan: 'ORG-B Marmara Lojistik A.Ş.',
    vergi_no: '6190448215',
    plan_tipi: 'ENTERPRISE',
    aylik_yakit_butcesi: 160000,
    aylik_bakim_butcesi: 65000,
  },
};

const FULL_PERMS = { yakit: true, bakim: true, finans: true, zimmet: true, envanter: true, ekip: true };
const NO_FIN_MGR_PERMS = { yakit: true, bakim: true, finans: false, zimmet: true, envanter: true, ekip: true };
const DRV_PERMS = { yakit: true, bakim: false, finans: false };

export const DEMO_USERS = [
  { key: 'ADMIN_A', orgKey: 'ORG_A', ad_soyad: 'Aylin Demir', email: 'aylin.demir@trussdemo.com.tr', telefon: '+90 532 410 10 01', role: 'SYSTEM_ADMIN', yetkiler: FULL_PERMS, aktif_mi: true },
  { key: 'FM_FIN_A', orgKey: 'ORG_A', ad_soyad: 'Selin Aksoy', email: 'selin.aksoy@trussdemo.com.tr', telefon: '+90 532 410 10 02', role: 'FLEET_MANAGER', yetkiler: FULL_PERMS, aktif_mi: true },
  { key: 'FM_NOFIN_A', orgKey: 'ORG_A', ad_soyad: 'Deniz Yıldırım', email: 'deniz.yildirim@trussdemo.com.tr', telefon: '+90 532 410 10 03', role: 'FLEET_MANAGER', yetkiler: NO_FIN_MGR_PERMS, aktif_mi: true },
  { key: 'DRV_KM_A', orgKey: 'ORG_A', ad_soyad: 'Murat Kaya', email: 'murat.kaya@trussdemo.com.tr', telefon: '+90 532 410 10 04', role: 'DRIVER', yetkiler: DRV_PERMS, aktif_mi: true },
  { key: 'DRV_SMH_A', orgKey: 'ORG_A', ad_soyad: 'Hakan Demir', email: 'hakan.demir@trussdemo.com.tr', telefon: '+90 532 410 10 05', role: 'DRIVER', yetkiler: DRV_PERMS, aktif_mi: true },
  { key: 'DRV_IDLE_A', orgKey: 'ORG_A', ad_soyad: 'Gökhan Ateş', email: 'gokhan.ates@trussdemo.com.tr', telefon: '+90 532 410 10 06', role: 'DRIVER', yetkiler: DRV_PERMS, aktif_mi: true },
  { key: 'DRV_DISABLED_A', orgKey: 'ORG_A', ad_soyad: 'Burak Şahin', email: 'burak.sahin@trussdemo.com.tr', telefon: '+90 532 410 10 07', role: 'DRIVER', yetkiler: { yakit: false, bakim: false, finans: false }, aktif_mi: false },
  { key: 'FM_B', orgKey: 'ORG_B', ad_soyad: 'Kemal Özkan', email: 'kemal.ozkan@orgb-demo.com.tr', telefon: '+90 533 620 20 01', role: 'SYSTEM_ADMIN', yetkiler: FULL_PERMS, aktif_mi: true },
  { key: 'DRV_B', orgKey: 'ORG_B', ad_soyad: 'Tarık Acar', email: 'tarik.acar@orgb-demo.com.tr', telefon: '+90 533 620 20 02', role: 'DRIVER', yetkiler: DRV_PERMS, aktif_mi: true },
];

export function buildDemoVehicles(today) {
  const d = (off) => (off == null ? null : addDaysISO(today, off));
  return [
    { key: 'A_TRK_1', orgKey: 'ORG_A', ownerKey: 'FM_FIN_A', plaka: '34 TRS 101', kategori: 'Çekici', marka: 'Mercedes-Benz', model: 'Actros 1851 LS', yil: 2024, sayac_tipi: 'KM', guncel_km: 184200, guncel_calisma_saati: 0, onerilen_bakim_km: 60000, triger_degisim_km: 300000, calisma_saati_bakim: null, depo_kapasitesi_l: 880, hedef_tuketim: 31.5, muayene_tarihi: d(140), sigorta_tarihi: d(11), kasko_tarihi: d(95), son_enlem: 40.8028, son_boylam: 29.4307, son_konum_adi: 'Gebze Lojistik Üssü', arsivlendi_mi: false, spike: true },
    { key: 'A_TRK_2', orgKey: 'ORG_A', ownerKey: 'FM_FIN_A', plaka: '33 TRS 202', kategori: 'Çekici', marka: 'Volvo', model: 'FH 500 Globetrotter', yil: 2023, sayac_tipi: 'KM', guncel_km: 246800, guncel_calisma_saati: 0, onerilen_bakim_km: 60000, triger_degisim_km: 300000, calisma_saati_bakim: null, depo_kapasitesi_l: 850, hedef_tuketim: 30.8, muayene_tarihi: d(-6), sigorta_tarihi: d(88), kasko_tarihi: d(22), son_enlem: 36.8019, son_boylam: 34.6415, son_konum_adi: 'Mersin Liman Sahası', arsivlendi_mi: false, spike: true },
    { key: 'A_DMP_1', orgKey: 'ORG_A', ownerKey: 'FM_FIN_A', plaka: '06 TRS 303', kategori: 'Damperli Kamyon', marka: 'Ford Trucks', model: 'F-MAX 4142D', yil: 2024, sayac_tipi: 'KM', guncel_km: 128400, guncel_calisma_saati: 0, onerilen_bakim_km: 45000, triger_degisim_km: 250000, calisma_saati_bakim: null, depo_kapasitesi_l: 600, hedef_tuketim: 35.2, muayene_tarihi: d(24), sigorta_tarihi: d(110), kasko_tarihi: d(-11), son_enlem: 40.2014, son_boylam: 32.6839, son_konum_adi: 'Ankara Kazan Şantiyesi', arsivlendi_mi: false },
    { key: 'A_TNK_1', orgKey: 'ORG_A', ownerKey: 'FM_FIN_A', plaka: '35 TRS 404', kategori: 'Tanker', marka: 'Scania', model: 'R 500 ADR', yil: 2022, sayac_tipi: 'KM', guncel_km: 312500, guncel_calisma_saati: 0, onerilen_bakim_km: 60000, triger_degisim_km: 300000, calisma_saati_bakim: null, depo_kapasitesi_l: 750, hedef_tuketim: 32.4, muayene_tarihi: d(8), sigorta_tarihi: d(75), kasko_tarihi: d(130), son_enlem: 38.7996, son_boylam: 26.9718, son_konum_adi: 'İzmir Aliağa Terminali', arsivlendi_mi: false },
    { key: 'A_KMY_1', orgKey: 'ORG_A', ownerKey: 'FM_NOFIN_A', plaka: '27 TRS 505', kategori: 'Ağır Kamyon', marka: 'MAN', model: 'TGS 41.430', yil: 2024, sayac_tipi: 'KM', guncel_km: 96400, guncel_calisma_saati: 0, onerilen_bakim_km: 45000, triger_degisim_km: 250000, calisma_saati_bakim: null, depo_kapasitesi_l: 480, hedef_tuketim: 36.0, muayene_tarihi: d(180), sigorta_tarihi: d(19), kasko_tarihi: d(210), son_enlem: 37.1485, son_boylam: 37.3324, son_konum_adi: 'Gaziantep OSB Sahası', arsivlendi_mi: false },
    { key: 'A_EKS_1', orgKey: 'ORG_A', ownerKey: 'FM_FIN_A', plaka: '06 TRS 601', kategori: 'İş Makinesi · Ekskavatör', marka: 'CAT', model: '336 Next Gen', yil: 2023, sayac_tipi: 'SMH', guncel_km: 0, guncel_calisma_saati: 6420, onerilen_bakim_km: null, triger_degisim_km: null, calisma_saati_bakim: 250, depo_kapasitesi_l: 600, hedef_tuketim: 18.5, muayene_tarihi: d(6), sigorta_tarihi: null, kasko_tarihi: d(145), son_enlem: 40.2052, son_boylam: 32.6891, son_konum_adi: 'Ankara Kazan Şantiyesi', arsivlendi_mi: false, spike: true },
    { key: 'A_LDR_1', orgKey: 'ORG_A', ownerKey: 'FM_FIN_A', plaka: '55 TRS 602', kategori: 'İş Makinesi · Loder', marka: 'Volvo', model: 'L120H', yil: 2024, sayac_tipi: 'SMH', guncel_km: 0, guncel_calisma_saati: 4180, onerilen_bakim_km: null, triger_degisim_km: null, calisma_saati_bakim: 250, depo_kapasitesi_l: 380, hedef_tuketim: 13.4, muayene_tarihi: d(115), sigorta_tarihi: null, kasko_tarihi: d(27), son_enlem: 41.2928, son_boylam: 36.3313, son_konum_adi: 'Samsun Liman Sahası', arsivlendi_mi: false },
    { key: 'A_VNC_0', orgKey: 'ORG_A', ownerKey: 'FM_FIN_A', plaka: '41 TRS 603', kategori: 'İş Makinesi · Mobil Vinç', marka: 'Liebherr', model: 'LTM 1090-4.2', yil: 2022, sayac_tipi: 'SMH', guncel_km: 0, guncel_calisma_saati: 2890, onerilen_bakim_km: null, triger_degisim_km: null, calisma_saati_bakim: 250, depo_kapasitesi_l: 450, hedef_tuketim: 10.2, muayene_tarihi: d(90), sigorta_tarihi: d(120), kasko_tarihi: d(90), son_enlem: null, son_boylam: null, son_konum_adi: 'GPS İlk-Kilit Hatası (0,0)', arsivlendi_mi: false },
    { key: 'A_EKS_NULL', orgKey: 'ORG_A', ownerKey: 'FM_NOFIN_A', plaka: '34 TRS 701', kategori: 'İş Makinesi · Ekskavatör', marka: 'Hidromek', model: 'HMK 370 LC HD', yil: 2023, sayac_tipi: 'SMH', guncel_km: 0, guncel_calisma_saati: 5120, onerilen_bakim_km: null, triger_degisim_km: null, calisma_saati_bakim: 250, depo_kapasitesi_l: 520, hedef_tuketim: 17.8, muayene_tarihi: d(-3), sigorta_tarihi: null, kasko_tarihi: d(80), son_enlem: null, son_boylam: null, son_konum_adi: null, arsivlendi_mi: false },
    { key: 'A_ARCH_1', orgKey: 'ORG_A', ownerKey: 'FM_FIN_A', plaka: '34 TRS 999', kategori: 'Çekici', marka: 'Iveco', model: 'Stralis AS440', yil: 2018, sayac_tipi: 'KM', guncel_km: 488000, guncel_calisma_saati: 0, onerilen_bakim_km: 60000, triger_degisim_km: 300000, calisma_saati_bakim: null, depo_kapasitesi_l: 800, hedef_tuketim: 33.0, muayene_tarihi: d(-95), sigorta_tarihi: d(-60), kasko_tarihi: null, son_enlem: 40.7992, son_boylam: 29.4255, son_konum_adi: 'Gebze Lojistik Üssü', arsivlendi_mi: true, arsiv_nedeni: 'Ekonomik ömür sonu — filo yenileme devri' },
    { key: 'B_TRK_1', orgKey: 'ORG_B', ownerKey: 'FM_B', plaka: '16 ORB 801', kategori: 'Çekici', marka: 'Renault Trucks', model: 'T 480 High', yil: 2024, sayac_tipi: 'KM', guncel_km: 152000, guncel_calisma_saati: 0, onerilen_bakim_km: 60000, triger_degisim_km: 300000, calisma_saati_bakim: null, depo_kapasitesi_l: 800, hedef_tuketim: 31.2, muayene_tarihi: d(120), sigorta_tarihi: d(95), kasko_tarihi: d(150), son_enlem: 40.2215, son_boylam: 28.9432, son_konum_adi: 'Bursa Nilüfer Lojistik', arsivlendi_mi: false },
    { key: 'B_EKS_1', orgKey: 'ORG_B', ownerKey: 'FM_B', plaka: '16 ORB 802', kategori: 'İş Makinesi · Ekskavatör', marka: 'Komatsu', model: 'PC290LC-11', yil: 2023, sayac_tipi: 'SMH', guncel_km: 0, guncel_calisma_saati: 3450, onerilen_bakim_km: null, triger_degisim_km: null, calisma_saati_bakim: 250, depo_kapasitesi_l: 400, hedef_tuketim: 16.4, muayene_tarihi: d(85), sigorta_tarihi: null, kasko_tarihi: d(110), son_enlem: 40.4321, son_boylam: 29.1562, son_konum_adi: 'Bursa Gemlik Liman', arsivlendi_mi: false },
  ];
}

const OFFSETS_DAYS = [-335, -305, -275, -245, -215, -185, -155, -125, -86, -77, -68, -59, -50, -41, -32, -23, -14, -6, -2];
const STATIONS = ['Opet Gebze İstasyonu', 'Shell Mersin Liman', 'Petrol Ofisi Kazan', 'TotalEnergies Aliağa', 'Aytemiz Gaziantep OSB', 'Saha Mobil Tanker #2'];

export function buildVehicleSeries(v, today) {
  const isSmh = v.sayac_tipi === 'SMH';
  const endVal = isSmh ? v.guncel_calisma_saati : v.guncel_km;
  const activeOffsets = v.arsivlendi_mi ? OFFSETS_DAYS.slice(0, 6) : OFFSETS_DAYS;
  const stepBase = isSmh ? 24 : 1850;
  const points = [];
  let cursor = endVal;
  for (let i = activeOffsets.length - 1; i >= 0; i -= 1) {
    points.unshift({ dayOff: activeOffsets[i], tarih: addDaysISO(today, activeOffsets[i]), sayac: cursor });
    const mult = activeOffsets[i] < -95 ? 2.6 : 1 + ((i % 3) - 1) * 0.12;
    cursor = Math.max(isSmh ? 120 : 4000, Math.round(cursor - stepBase * mult));
  }
  const yakitlar = [];
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1], cur = points[i], delta = cur.sayac - prev.sayac;
    const isSpike = Boolean(v.spike && i === points.length - 2);
    const wave = ((i % 5) - 2) * 0.012;
    const cons = v.hedef_tuketim * (isSpike ? 1.52 : 1 + wave);
    const litre = +(Math.max(12, isSmh ? delta * cons : (delta * cons) / 100)).toFixed(2);
    const unitTl = 43.2 + (i / points.length) * 4.4;
    const tutar = +(litre * unitTl).toFixed(2);
    const station = STATIONS[(i + v.plaka.length) % STATIONS.length];
    yakitlar.push({
      tarih: cur.tarih,
      km: cur.sayac,
      litre,
      tutar,
      yakit_tipi: 'Motorin (EuroDiesel)',
      fatura_no: `YKT-${cur.tarih.replace(/-/g, '')}-${String(i).padStart(2, '0')}`,
      notlar: `${station}${isSpike ? ' · Yüksek saha tüketim sapması (+2σ)' : ''}`,
      isSpike,
      olculenTuketim: +(cons).toFixed(2),
      beklenenEsik: +(v.hedef_tuketim * 1.25).toFixed(2),
    });
  }
  const bakimIdxs = v.arsivlendi_mi ? [2, 4] : [2, 5, 9, 14];
  const bakimlar = bakimIdxs
    .filter((idx) => points[idx])
    .map((idx, bi) => ({
      tarih: points[idx].tarih,
      km: points[idx].sayac,
      bakim_tipi: bi % 2 === 0 ? 'Periyodik Yağ & Filtre Bakımı' : 'Fren & Yürüyüş Aksı Kontrolü',
      maliyet: isSmh ? 18500 + bi * 6400 : 14200 + bi * 5300,
      fatura_no: `BKM-${points[idx].tarih.replace(/-/g, '')}-${bi + 1}`,
      notlar: `${v.son_konum_adi || 'Merkez Atölye'} yetkili servis kaydı`,
    }));
  return { yakitlar, bakimlar };
}

export const DEMO_PARTS = [
  { vKey: 'A_TRK_2', parca_adi: 'Fren Balataları (Ön Aks)', son_degisim_km: 185000, degisim_araligi_km: 60000, dayOff: -190, maliyet: 18500, notlar: 'Ömür eşiği aşıldı (-1.800 km)' },
  { vKey: 'A_EKS_1', parca_adi: 'Hidrolik Pompa Filtresi', son_degisim_km: 5940, degisim_araligi_km: 500, dayOff: -85, maliyet: 14200, notlar: 'Kritik aşınma (%96 kullanıldı)' },
  { vKey: 'A_TNK_1', parca_adi: 'Triger & Gergi Seti', son_degisim_km: 22000, degisim_araligi_km: 300000, dayOff: -310, maliyet: 42000, notlar: 'Kritik eşik (%96,8 kullanıldı)' },
  { vKey: 'A_TRK_1', parca_adi: 'Ağır Hizmet Lastik Seti', son_degisim_km: 86200, degisim_araligi_km: 120000, dayOff: -220, maliyet: 96000, notlar: 'Yaklaşan değişim (%81,7 kullanıldı)' },
  { vKey: 'A_DMP_1', parca_adi: 'Şanzıman Yağı & Filtresi', son_degisim_km: 58400, degisim_araligi_km: 90000, dayOff: -175, maliyet: 21500, notlar: 'Yaklaşan değişim (%77,8 kullanıldı)' },
  { vKey: 'A_LDR_1', parca_adi: 'Cer & Kule Dişli Yağı', son_degisim_km: 3340, degisim_araligi_km: 1000, dayOff: -140, maliyet: 19800, notlar: 'Yaklaşan değişim (%84 kullanıldı)' },
  { vKey: 'A_TRK_1', parca_adi: 'Motor Yağı & Filtre Seti', son_degisim_km: 168000, degisim_araligi_km: 60000, dayOff: -45, maliyet: 12400, notlar: 'Sağlam (%27 kullanıldı)' },
  { vKey: 'A_KMY_1', parca_adi: 'Hava & Kurutucu Filtre', son_degisim_km: 82000, degisim_araligi_km: 40000, dayOff: -60, maliyet: 6800, notlar: 'Sağlam (%36 kullanıldı)' },
  { vKey: 'A_EKS_1', parca_adi: 'Palet Gergi & Yürüyüş Takımı', son_degisim_km: 5600, degisim_araligi_km: 2000, dayOff: -130, maliyet: 84000, notlar: 'Sağlam (%41 kullanıldı)' },
  { vKey: 'B_TRK_1', parca_adi: 'Motor Yağı & Filtre Seti', son_degisim_km: 140000, degisim_araligi_km: 60000, dayOff: -40, maliyet: 11500, notlar: 'ORG-B izolasyon kaydı' },
];

export async function seedDemoVaultAndNotifications(client, { orgIds, userIds, aracIds, woIds, muayeneIds, latestBakimByVKey, today, writeLocalObjectFn }) {
  const ym = today.slice(0, 7);
  const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntruss-demo-vault\n%%EOF\n');
  const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  const docs = [
    { orgId: orgIds.ORG_A, aracId: aracIds.A_TRK_1, varlik_tipi: 'bakim', varlik_id: latestBakimByVKey.A_TRK_1, uuid: '00000000-0000-4000-8000-000000000101', ext: 'pdf', ad: 'actros-180k-agir-bakim-faturasi.pdf', mime: 'application/pdf', buf: pdfBytes, userId: userIds.FM_FIN_A },
    { orgId: orgIds.ORG_A, aracId: aracIds.A_TRK_2, varlik_tipi: 'is_emri', varlik_id: woIds[0], uuid: '00000000-0000-4000-8000-000000000102', ext: 'pdf', ad: 'fh500-on-aks-fren-ekspertiz.pdf', mime: 'application/pdf', buf: pdfBytes, userId: userIds.FM_FIN_A },
    { orgId: orgIds.ORG_A, aracId: aracIds.A_TRK_1, varlik_tipi: 'zimmet', varlik_id: muayeneIds[0], uuid: '00000000-0000-4000-8000-000000000103', ext: 'jpg', ad: 'gebze-teslim-muayene-on-gorunum.jpg', mime: 'image/jpeg', buf: jpgBytes, userId: userIds.DRV_KM_A },
    { orgId: orgIds.ORG_B, aracId: aracIds.B_TRK_1, varlik_tipi: 'is_emri', varlik_id: woIds[5], uuid: '00000000-0000-4000-8000-000000000201', ext: 'pdf', ad: 'orgb-bursa-servis-raporu.pdf', mime: 'application/pdf', buf: pdfBytes, userId: userIds.FM_B },
  ];
  const vaultKeys = [];
  for (const d of docs) {
    const key = `org_${d.orgId}/${d.varlik_tipi}/${ym}/${d.uuid}.${d.ext}`;
    vaultKeys.push(key);
    await client.query(
      `INSERT INTO belge_kasasi (org_id, arac_id, varlik_tipi, varlik_id, nesne_anahtari, orijinal_ad, mime_tipi, boyut_bayt, durum, yukleyen_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'aktif',$9)`,
      [d.orgId, d.aracId, d.varlik_tipi, d.varlik_id, key, d.ad, d.mime, d.buf.byteLength, d.userId]
    );
    if (d.varlik_tipi === 'bakim' && d.varlik_id) {
      await client.query('UPDATE bakimlar SET belge_url = $1 WHERE bakim_id = $2', [key, d.varlik_id]);
    }
    if (typeof writeLocalObjectFn === 'function') await writeLocalObjectFn(key, d.buf);
  }

  const notifs = [
    [userIds.ADMIN_A, orgIds.ORG_A, aracIds.A_TRK_2, 'belge', 'kritik', 'evrak:muayene:33TRS202', '33 TRS 202 muayene vadesi geçti', 'Mersin Liman Sahası çekicisinin muayene süresi 6 gün aşıldı.', '/app/takvim'],
    [userIds.ADMIN_A, orgIds.ORG_A, aracIds.A_EKS_1, 'parca', 'uyari', 'parca:hidrolik:06TRS601', '06 TRS 601 hidrolik filtre kritik eşikte', 'Kalan ömür 20 SMH (%96 kullanım).', '/app/parcalar'],
    [userIds.FM_NOFIN_A, orgIds.ORG_A, aracIds.A_KMY_1, 'sistem', 'uyari', 'is_emri:serviste:27TRS505', '27 TRS 505 serviste işlem görüyor', 'Şanzıman basınç sensörü iş emri devam ediyor.', '/app/is-emirleri'],
    [userIds.DRV_KM_A, orgIds.ORG_A, aracIds.A_TRK_1, 'belge', 'uyari', 'evrak:sigorta:34TRS101', '34 TRS 101 trafik sigortası yaklaşıyor', 'Zimmetli aracınızın sigorta bitişine 11 gün kaldı.', '/app/takvim'],
  ];
  for (const n of notifs) {
    await client.query(
      `INSERT INTO bildirim_olaylari (user_id, org_id, arac_id, kategori, seviye, referans_anahtar, baslik, mesaj, link_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (user_id, kategori, referans_anahtar) DO NOTHING`,
      n
    );
  }
  return { belgeler: docs.length, bildirimler: notifs.length, vaultKeys };
}
