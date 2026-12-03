import { createContext, useContext } from 'react';

export const DashCtx = createContext(null);
export const useDash = () => useContext(DashCtx);

/** 10 kanonik /app/* operasyon yüzeyi. */
export const VIEWS = [
  { key: '', idx: '00', ad: 'Genel Bakış & Analitik', kisa: 'GENEL' },
  { key: 'filo', idx: '01', ad: 'Filo & Teknik Araç Dosyası', kisa: 'FİLO' },
  { key: 'harita', idx: '02', ad: 'Topografik Saha Haritası', kisa: 'HARİTA' },
  { key: 'hareketler', idx: '03', ad: 'Hareketler & Yakıt/Sayaç Defteri', kisa: 'HAREKET' },
  { key: 'parcalar', idx: '04', ad: 'Parça Ömrü & Değişim Takibi', kisa: 'PARÇA' },
  { key: 'is-emirleri', idx: '05', ad: 'İş Emirleri', kisa: 'İŞ EMRİ' },
  { key: 'takvim', idx: '06', ad: 'Uyumluluk & Planlama Takvimi', kisa: 'TAKVİM' },
  { key: 'ekip', idx: '07', ad: 'Ekip & Yetki Matrisi', kisa: 'EKİP' },
  { key: 'talepler', idx: '08', ad: 'Kurumsal Talepler Konsolu', kisa: 'TALEP' },
  { key: 'ayarlar', idx: '09', ad: 'Ayarlar & Yetki Denetçisi', kisa: 'AYAR' },
];
