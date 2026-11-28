const { bugunTR } = require('../utils/dateUtils');

const normalizePlakaTR = (raw) =>
  String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleUpperCase('tr-TR');

const olusturDinamikParcaSablonu = ({
  yakitTipi,
  kategoriAdi,
  sayacTipi,
  onerilenBakimKm,
  trigerDegisimKm,
  calismaSaatiBakim,
}) => {
  const normalizedYakit = String(yakitTipi || '').toLocaleLowerCase('tr-TR');
  const normalizedKategori = String(kategoriAdi || '').toLocaleLowerCase('tr-TR');
  const isElektrik =
    normalizedYakit.includes('elektrik') || normalizedKategori.includes('elektrik');
  const isIsMakinesi =
    sayacTipi === 'SMH'
    || (sayacTipi !== 'KM' && (
      Boolean(calismaSaatiBakim)
      || normalizedKategori.includes('iş makine')
      || normalizedKategori.includes('is makine')
    ));
  const isAgirVasita =
    normalizedKategori.includes('ağır vasıta') || normalizedKategori.includes('agir vasita');

  if (isIsMakinesi) {
    const saatPeriyot = Number(calismaSaatiBakim) > 0 ? Number(calismaSaatiBakim) : 250;
    return [
      { parca_adi: 'Motor Yağı', degisim_araligi_km: saatPeriyot },
      { parca_adi: 'Yağ Filtresi', degisim_araligi_km: saatPeriyot },
      { parca_adi: 'Hidrolik Yağ & Filtre', degisim_araligi_km: saatPeriyot * 2 },
      { parca_adi: 'Hava Filtresi (İç/Dış)', degisim_araligi_km: saatPeriyot },
      { parca_adi: 'Yakıt / Su Ayırıcı Filtre', degisim_araligi_km: saatPeriyot },
      { parca_adi: 'Şanzıman / Cer Yağı', degisim_araligi_km: saatPeriyot * 4 },
      { parca_adi: 'Akü', degisim_araligi_km: null },
      { parca_adi: 'Lastikler / Palet Takımı', degisim_araligi_km: null },
    ];
  }

  if (isElektrik) {
    const evBakimKm = Number(onerilenBakimKm) > 0 ? Number(onerilenBakimKm) : 20000;
    return [
      { parca_adi: 'Polen / Kabin Filtresi', degisim_araligi_km: evBakimKm },
      { parca_adi: 'Fren Balataları', degisim_araligi_km: 40000 },
      { parca_adi: 'Fren Hidroliği', degisim_araligi_km: evBakimKm * 2 },
      { parca_adi: 'Batarya Soğutma Sıvısı', degisim_araligi_km: evBakimKm * 4 },
      { parca_adi: '12V Yardımcı Akü', degisim_araligi_km: null },
      { parca_adi: 'Lastikler', degisim_araligi_km: null },
    ];
  }

  const bakimKm =
    Number(onerilenBakimKm) > 0
      ? Number(onerilenBakimKm)
      : isAgirVasita
        ? 60000
        : 15000;
  const frenBalataKm = isAgirVasita ? 100000 : 30000;

  const parcalar = [
    { parca_adi: 'Motor Yağı', degisim_araligi_km: bakimKm },
    { parca_adi: 'Yağ Filtresi', degisim_araligi_km: bakimKm },
    { parca_adi: 'Hava Filtresi', degisim_araligi_km: bakimKm },
    { parca_adi: 'Polen Filtresi', degisim_araligi_km: bakimKm },
    { parca_adi: 'Fren Balataları', degisim_araligi_km: frenBalataKm },
    { parca_adi: 'Akü', degisim_araligi_km: null },
    { parca_adi: 'Lastikler', degisim_araligi_km: null },
  ];

  if (sayacTipi === 'KM' && trigerDegisimKm !== null) {
    const trigerKm =
      Number(trigerDegisimKm) > 0
        ? Number(trigerDegisimKm)
        : isAgirVasita
          ? 300000
          : 90000;
    parcalar.splice(5, 0, { parca_adi: 'Triger Kayışı', degisim_araligi_km: trigerKm });
  }

  return parcalar;
};

const seedVehicleDefaultPartsTx = async (client, {
  aracId,
  sayacTipi,
  baslangicSayaci,
  yakitTipi,
  kategoriAdi,
  onerilenBakimKm,
  trigerDegisimKm,
  calismaSaatiBakim,
  bugun,
}) => {
  const dinamikParcalar = olusturDinamikParcaSablonu({
    yakitTipi,
    kategoriAdi,
    sayacTipi,
    onerilenBakimKm,
    trigerDegisimKm,
    calismaSaatiBakim,
  });
  if (dinamikParcalar.length === 0) return [];

  const parcaAdlari = dinamikParcalar.map((p) => p.parca_adi);
  const degisimAraliklari = dinamikParcalar.map((p) => p.degisim_araligi_km);
  const tarih = bugun || bugunTR();

  const res = await client.query(
    `INSERT INTO parca_takip (arac_id, parca_adi, son_degisim_km, degisim_araligi_km, son_degisim_tarihi)
     SELECT $1, u.parca_adi, $2::numeric(12,1), u.degisim_araligi_km, $5::date
     FROM UNNEST($3::varchar[], $4::numeric[]) AS u(parca_adi, degisim_araligi_km)
     ON CONFLICT (arac_id, parca_adi) DO NOTHING
     RETURNING *`,
    [aracId, Number(baslangicSayaci) || 0, parcaAdlari, degisimAraliklari, tarih]
  );
  return res.rows;
};

const backfillKmDefaultPartsTx = async (client, { orgId = null, bugun = null } = {}) => {
  const tarih = bugun || bugunTR();
  const params = [tarih];
  const orgClause = orgId ? 'AND a.org_id = $2' : '';
  if (orgId) params.push(Number(orgId));

  const res = await client.query(
    `INSERT INTO parca_takip (arac_id, parca_adi, son_degisim_km, degisim_araligi_km, son_degisim_tarihi)
     SELECT a.arac_id, p.parca_adi, COALESCE(a.guncel_km, 0), p.degisim_araligi_km, $1::date
     FROM araclar a
     CROSS JOIN (
       VALUES
         ('Motor Yağı', 10000::numeric),
         ('Yağ Filtresi', 10000::numeric),
         ('Hava Filtresi', 10000::numeric),
         ('Polen Filtresi', 10000::numeric),
         ('Fren Balataları', 30000::numeric),
         ('Triger Kayışı', 80000::numeric),
         ('Akü', NULL::numeric),
         ('Lastikler', NULL::numeric)
     ) AS p(parca_adi, degisim_araligi_km)
     WHERE a.sayac_tipi = 'KM' ${orgClause}
     ON CONFLICT (arac_id, parca_adi) DO NOTHING`,
    params
  );
  return res.rowCount;
};

module.exports = {
  normalizePlakaTR,
  olusturDinamikParcaSablonu,
  seedVehicleDefaultPartsTx,
  backfillKmDefaultPartsTx,
};
