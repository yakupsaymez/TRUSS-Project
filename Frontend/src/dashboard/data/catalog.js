/** Sabit katalog: sürücü havuzu, istasyonlar, parça ömür tabloları, muayene bölgeleri (önizleme verisi). */
export const DRIVER_NAMES = ['Murat Kaya', 'Emre Yıldız', 'Hakan Demir', 'Serkan Aydın', 'Okan Çelik', 'Burak Şahin', 'Cem Arslan', 'Volkan Koç', 'Tolga Kurt', 'Erdem Öztürk', 'Kemal Aksoy', 'Selim Polat', 'Yusuf Erdoğan', 'Onur Güneş', 'Barış Tekin', 'Caner Yalçın', 'Levent Uçar', 'Mert Bulut'];
export const DRIVER_DOCS = ['Ehliyet (CE)', 'SRC-4 Belgesi', 'Psikoteknik', 'Operatör Belgesi (G)'];
export const STATIONS = ['Opet · Çatalca', 'Shell · Kemerburgaz', 'PO · Gebze OSB', 'BP · Ümraniye', 'Saha tankı T-02', 'Saha tankı T-05'];

export const KM_PARTS = [
  ['Ön fren balatası', 40000],
  ['Arka fren balatası', 60000],
  ['Motor yağı + filtre', 15000],
  ['Hava filtresi', 30000],
  ['Ağır bakım (periyodik)', 60000],
];
export const SMH_PARTS = [
  ['Motor yağı + filtre', 500],
  ['Hidrolik filtre', 1000],
  ['Yakıt filtresi', 500],
  ['Yürüyüş takımı', 4000],
  ['Ağır bakım (periyodik)', 2000],
];
export const CAR_ZONES = [['Ön tampon', 0.5, 0.05], ['Sol ön çamurluk', 0.17, 0.2], ['Sağ ön çamurluk', 0.83, 0.2], ['Ön cam', 0.5, 0.27], ['Sol kapı', 0.13, 0.45], ['Sağ kapı', 0.87, 0.45], ['Kasa sol yan', 0.13, 0.7], ['Sağ arka lastik', 0.85, 0.82], ['Arka kasa', 0.5, 0.95]];
export const MACH_ZONES = [['Kova / ataşman', 0.5, 0.05], ['Bom silindiri', 0.5, 0.22], ['Hidrolik hortum', 0.64, 0.36], ['Kabin camı', 0.36, 0.5], ['Sol palet', 0.1, 0.62], ['Sağ palet', 0.9, 0.62], ['Karşı ağırlık', 0.5, 0.93]];
export const DEFECT_NOTES = ['Çizik / boya hasarı', 'Göçük', 'Çatlak', 'Sızıntı izi', 'Aşınma', 'Eksik parça'];
