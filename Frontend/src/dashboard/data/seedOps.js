import { mulberry32 } from '../../lib/rand.js';
import { addDays } from './format.js';
import { createSeed, pick } from './seed.js';

/**
 * Operasyon katmanı önizleme verisi: iş emirleri (maliyet kalemli), ekip/yetki, ADR-43 talepleri, organizasyon profili.
 * Alan adları backend şemasıyla birebir: is_emirleri, is_emri_kalemleri, kullanicilar, geri_bildirim (mesajlar JSONB).
 */
const WO_TEMPLATES = [
  ['ARIZA', 'Hidrolik hortum sızıntısı'],
  ['BAKIM', 'Periyodik bakım — yağ + filtre'],
  ['ARIZA', 'Fren balatası aşınması'],
  ['MUAYENE_KUSURU', 'Kabin camı çatlak (zimmet muayenesi)'],
  ['BAKIM', 'Hidrolik filtre değişimi'],
  ['ARIZA', 'Turbo basınç kaybı'],
  ['ARIZA', 'Palet gerginliği ayarı'],
  ['MUAYENE_KUSURU', 'Sağ arka lastik yanak hasarı'],
  ['BAKIM', 'Ağır bakım — periyodik revizyon'],
  ['ARIZA', 'Klima kompresörü arızası'],
];
const WO_POOL = [4, 0, 9, 2, 13, 5, 21, 17, 8, 26, 11, 31, 1, 19];
const WO_STATES = ['ACIK', 'DEVAM_EDIYOR', 'ACIK', 'DEVAM_EDIYOR', 'TAMAMLANDI', 'ACIK', 'DEVAM_EDIYOR', 'TAMAMLANDI', 'ACIK', 'IPTAL', 'ACIK', 'TAMAMLANDI', 'DEVAM_EDIYOR', 'TAMAMLANDI'];
const COST = {
  ARIZA: [['Yedek parça', 'PARCA', 1, 3800, 24000], ['Atölye işçiliği', 'ISCILIK', 3, 650, 950]],
  BAKIM: [['Yağ + filtre seti', 'PARCA', 1, 2400, 9800], ['Periyodik bakım işçiliği', 'ISCILIK', 2, 650, 900]],
  MUAYENE_KUSURU: [['Hasar onarımı (harici servis)', 'HARICI', 1, 4500, 18000]],
};
const isoAgo = (h) => new Date(Date.now() - h * 3600000).toISOString();

function workOrders(r, assets, today) {
  return WO_POOL.map((ai, k) => {
    const a = assets[ai];
    const [kategori, baslik] = WO_TEMPLATES[k % WO_TEMPLATES.length];
    const olusturma = addDays(today, -(2 + Math.floor(r() * 26)));
    const durum = WO_STATES[k];
    const stamp = (d, hh) => `${addDays(olusturma, d)}T${String(hh).padStart(2, '0')}:${String(10 + k).padStart(2, '0')}:00+03:00`;
    const gecmis = [{ durum: 'ACIK', zaman: stamp(0, 8) }];
    if (durum !== 'ACIK' && durum !== 'IPTAL') gecmis.push({ durum: 'DEVAM_EDIYOR', zaman: stamp(1, 9) });
    if (durum === 'TAMAMLANDI' || durum === 'IPTAL') gecmis.push({ durum, zaman: stamp(2, 16) });
    const kalemler = durum === 'ACIK' ? [] : COST[kategori].map(([ad, tur, miktar, lo, hi], j) => ({ id: `K-${412 + k * 3}-${j + 1}`, ad, tur, miktar, birim_fiyat: Math.round(lo + r() * (hi - lo)) }));
    return {
      id: `İE-${today.slice(0, 4)}-${String(412 + k * 3).padStart(4, '0')}`,
      arac_id: a.id,
      surucu_id: null,
      belge_id: null,
      parca_id: kategori === 'BAKIM' && a.parca_takip[0] ? a.parca_takip[0].id : null,
      baslik,
      kategori,
      durum,
      oncelik: k % 4 === 0 ? 'YUKSEK' : k % 3 === 0 ? 'DUSUK' : 'NORMAL',
      olusturma,
      termin: addDays(olusturma, 7 + Math.floor(r() * 14)),
      kaynak: kategori === 'MUAYENE_KUSURU' ? `Zimmet muayenesi ${a.zimmet_muayeneleri[0].id}` : k % 2 ? 'Parça ömrü eşiği' : 'Manuel',
      atanan: pick(r, ['Atölye · Ekip A', 'Atölye · Ekip B', 'Yetkili servis', 'Saha mekanikeri']),
      aciklama: '',
      kalemler,
      gecmis,
    };
  });
}

/** Zimmetsiz yedek sürücüler — zimmet devri yalnız boştaki sürücüye yapılabilir (aksi 409 DRIVER_ALREADY_ASSIGNED). */
const RESERVE_DRIVERS = [
  { id: 'DRV-19', ad: 'Gökhan Ateş', yedek: true },
  { id: 'DRV-20', ad: 'Sinan Avcı', yedek: true },
  { id: 'DRV-21', ad: 'İsmail Tunç', yedek: true },
];

const U = (id, ad, eposta, rol, finans, aktif_mi, surucu_id, sonH) => ({ id, ad, eposta: `${eposta}@orga.com.tr`, rol, finans, aktif_mi, surucu_id, son_giris: isoAgo(sonH), token_version: 3 });
function team() {
  return [
    U('USR-01', 'Aylin Demir', 'aylin.demir', 'SYSTEM_ADMIN', true, true, null, 0.2),
    U('USR-02', 'Kaan Erdem', 'kaan.erdem', 'SYSTEM_ADMIN', true, false, null, 940),
    U('USR-03', 'Selin Aksoy', 'selin.aksoy', 'FLEET_MANAGER', true, true, null, 1.5),
    U('USR-04', 'Deniz Yıldırım', 'deniz.yildirim', 'FLEET_MANAGER', false, true, null, 26),
    U('USR-05', 'Ozan Kılıç', 'ozan.kilic', 'FLEET_MANAGER', false, true, null, 70),
    U('USR-06', 'Murat Kaya', 'murat.kaya', 'DRIVER', false, true, 'DRV-01', 5),
    U('USR-07', 'Hakan Demir', 'hakan.demir', 'DRIVER', false, true, 'DRV-03', 0.6),
    U('USR-08', 'Serkan Aydın', 'serkan.aydin', 'DRIVER', false, true, 'DRV-04', 11),
    U('USR-09', 'Burak Şahin', 'burak.sahin', 'DRIVER', false, false, 'DRV-06', 610),
    U('USR-10', 'Tolga Kurt', 'tolga.kurt', 'DRIVER', false, true, 'DRV-09', 30),
  ];
}

const msg = (yazar, rol, metin, h) => ({ yazar, rol, metin, zaman: isoAgo(h) });
const T = (n, tur, durum, kaynak, who, mesaj, h, extra = {}) => ({
  ref: `TRS-${String(n).padStart(5, '0')}`,
  tur,
  durum,
  kaynak,
  ziyaretci_ad: who[0],
  ziyaretci_firma: who[1],
  ziyaretci_iletisim: who[2],
  iletisim_turu: who[2].includes('@') ? 'eposta' : 'telefon',
  kullanici_id: who[3] || null,
  surucu_id: who[4] || null,
  mesaj,
  olusturma: isoAgo(h),
  elapsed_ms: kaynak === 'vitrin' ? 4200 + n * 1311 : null,
  mesajlar: [msg(who[0], kaynak === 'vitrin' ? 'ziyaretci' : 'kullanici', mesaj, h), ...(extra.yanit || [])],
});
function tickets() {
  return [
    T(9, 'ONERI', 'ACIK', 'uygulama', ['Deniz Yıldırım', 'ORG-A · Filo Yönetimi', 'deniz.yildirim@orga.com.tr', 'USR-04'], 'Takvim ekranına haftalık görünüm ve saha bazlı filtre eklenmesini öneriyoruz.', 3.2),
    T(8, 'DESTEK', 'COZULDU', 'vitrin', ['İlker Toprak', 'Toprak Lojistik Ltd.', '+90 533 218 44 10'], 'Mevcut GPS sağlayıcımızın verisini TRUSS içine aktarabilir miyiz? Hangi formatlar destekleniyor?', 8, { yanit: [msg('TRUSS Destek', 'destek', 'CSV/JSON ve REST entegrasyonu destekleniyor; teknik doküman e-postanıza iletildi.', 6)] }),
    T(7, 'DEMO', 'INCELENIYOR', 'vitrin', ['Nesrin Koç', 'Koç Madencilik A.Ş.', '+90 532 771 09 64'], '62 iş makinesi ve 18 kamyonluk filomuz için SMH bazlı bakım planlama demosu talep ediyoruz.', 14, { yanit: [msg('TRUSS Satış', 'destek', 'Perşembe 14:00 (UTC+3) için demo daveti gönderildi.', 12)] }),
    T(6, 'HATA', 'ACIK', 'uygulama', ['Hakan Demir', 'ORG-A · Kuzey Taş Ocağı', 'hakan.demir@orga.com.tr', 'USR-07', 'DRV-03'], 'Zimmet iade muayenesinde 12 fotoğraf yüklerken ilerleme çubuğu %80 civarında takılıyor.', 20),
    T(5, 'ONERI', 'INCELENIYOR', 'uygulama', ['Selin Aksoy', 'ORG-A · Filo Yönetimi', 'selin.aksoy@orga.com.tr', 'USR-03'], 'Yakıt sapma koridorunda istasyon bazlı kırılım görmek istiyoruz (aynı istasyonda tekrar eden +2σ).', 30, { yanit: [msg('TRUSS Ürün', 'destek', 'Yol haritasına alındı; istasyon kırılımı bir sonraki sürümde.', 26)] }),
    T(4, 'DEMO', 'ACIK', 'vitrin', ['Berk Ünal', 'Ünal İnşaat A.Ş.', 'berk.unal@unalinsaat.com.tr'], 'Taşeron firmalarımız için CSV içe aktarım ve yakıt anomali modülünün demosunu talep ediyoruz.', 51),
    T(3, 'ILETISIM', 'COZULDU', 'vitrin', ['Elif Arıkan', 'Arıkan Hafriyat', 'elif.arikan@arikanhafriyat.com'], 'Yıllık lisans için 60 ek varlık (iş makinesi) teklifi rica ediyoruz.', 75, { yanit: [msg('TRUSS Satış', 'destek', 'Teklif PDF olarak iletildi (TKL-2026-118).', 70)] }),
    T(2, 'HATA', 'ACIK', 'uygulama', ['Serkan Aydın', 'ORG-A · Liman Lojistik', '+90 532 410 22 18', 'USR-08', 'DRV-04'], 'Liman sahasındaki 2 aracın konumu (0,0) geliyor, haritada görünmüyor. Takip cihazı mı arızalı?', 96),
    T(1, 'DESTEK', 'INCELENIYOR', 'uygulama', ['Hakan Demir', 'ORG-A · Kuzey Taş Ocağı', 'hakan.demir@orga.com.tr', 'USR-07', 'DRV-03'], 'DMP-05 için girilen sayaç okuması 422 SAYAC_GERILEME ile reddedildi. Gösterge değişti; düzeltme kaydını nasıl açarız?', 120, { yanit: [msg('TRUSS Destek', 'destek', 'Gösterge değişiminde "sayaç sıfırlama" iş emri açılır; eski ve yeni değer imzalı olarak kronolojiye eklenir.', 110)] }),
  ];
}

export const ORG = {
  kod: 'ORG-A',
  unvan: 'ORG-A Altyapı ve Madencilik A.Ş.',
  vergi_dairesi: 'Büyük Mükellefler',
  vergi_no: '4810552917',
  mersis: '0481055291700015',
  adres: 'Maslak Mah. Büyükdere Cad. No:255, 34485 Sarıyer / İstanbul',
  telefon: '+90 212 555 01 00',
  eposta: 'filo@orga.com.tr',
  saat_dilimi: 'Europe/Istanbul · UTC+3 (sabit)',
  para_birimi: 'TRY · ₺',
  kvkk: { veri_sorumlusu: 'ORG-A Altyapı ve Madencilik A.Ş.', irtibat: 'kvkk@orga.com.tr', kep: 'orga.altyapi@hs01.kep.tr', metin_surumu: 'AYD-2026.3', saklama: 'Konum 2 yıl · sayaç/yakıt 10 yıl (VUK) · muayene fotoğrafı 5 yıl' },
};

export function composeSeed() {
  const base = createSeed();
  const r = mulberry32(6698);
  return {
    ...base,
    drivers: [...base.drivers, ...RESERVE_DRIVERS],
    is_emirleri: workOrders(r, base.assets, base.today),
    woSeq: 412 + WO_POOL.length * 3,
    zimmet_devirleri: [],
    ekip: team(),
    talepler: tickets(),
    org: ORG,
  };
}
