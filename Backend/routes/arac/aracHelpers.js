const Joi = require('joi');
const {
  normalizePlakaTR,
  olusturDinamikParcaSablonu,
  seedVehicleDefaultPartsTx,
} = require('../../services/parcaSablonService');

const optDate = Joi.alternatives().try(Joi.string().trim().max(64), Joi.date().options({ convert: false })).optional().allow(null, '');
const VALID_MULKIYET_TIPLERI = new Set(['OZMAL', 'KIRALIK', 'TASERON', 'ALT_YUKLENICI']);
const MULKIYET_TR_FOLD = { Ö: 'O', İ: 'I', I: 'I', Ş: 'S', Ğ: 'G', Ü: 'U', Ç: 'C' };
const normalizeMulkiyetTipi = (raw, fallback = 'OZMAL') => {
  const clean = String(raw ?? '')
    .trim()
    .toLocaleUpperCase('tr-TR')
    .replace(/[ÖİŞĞÜÇI]/g, (ch) => MULKIYET_TR_FOLD[ch] || ch)
    .replace(/[\s\-_]+/g, '_');
  return VALID_MULKIYET_TIPLERI.has(clean) ? clean : fallback;
};

const aracSchema = Joi.object({
  plaka: Joi.string().trim().min(4).max(20).required(),
  kategori_id: Joi.number().integer().optional().allow(null, ''),
  kategori: Joi.string().max(100).optional().allow(null, ''),
  marka: Joi.string().trim().min(2).required(),
  model: Joi.string().trim().min(1).required(),
  yil: Joi.number().integer().min(1950).max(2100).required(),
  guncel_km: Joi.number().precision(1).min(0).max(99999999999.9).optional().allow(null, ''),
  guncel_calisma_saati: Joi.number().precision(1).min(0).max(99999999999.9).optional().allow(null, ''),
  sayac_tipi: Joi.string().valid('KM', 'SMH').optional().allow(null, ''),
  varyant_id: Joi.number().integer().positive().optional().allow(null, ''),
  onerilen_bakim_km: Joi.number().precision(1).positive().max(99999999999.9).optional().allow(null, ''),
  calisma_saati_bakim: Joi.number().precision(1).positive().max(99999999999.9).optional().allow(null, ''),
  muayene_tarihi: optDate,
  kasko_tarihi: optDate,
  sigorta_tarihi: optDate,
  muayene: optDate,
  kasko: optDate,
  sigorta: optDate,
  depo_kapasitesi_l: Joi.number().min(0.1).max(99999.9).optional().allow(null, ''),
  hedef_tuketim: Joi.number().min(0.01).max(9999.99).optional().allow(null, ''),
  son_konum_adi: Joi.string().trim().max(160).optional().allow(null, ''),
  mulkiyet_tipi: Joi.string().trim().max(40).optional().allow(null, ''),
  sasi_no: Joi.string().trim().max(40).optional().allow(null, ''),
  notlar: Joi.string().trim().max(1000).optional().allow(null, ''),
  aciklama: Joi.string().trim().max(1000).optional().allow(null, ''),
});

const cozumleVaryantBilgileri = async (client, {
  varyant_id,
  onerilen_bakim_km,
  calisma_saati_bakim,
}) => {
  let varyantRow = null;
  if (varyant_id) {
    const vRes = await client.query(
      `SELECT varyant_id, yakit_tipi, onerilen_bakim_km, triger_degisim_km, calisma_saati_bakim
       FROM ref_arac_varyantlari
       WHERE varyant_id = $1
       LIMIT 1`,
      [Number(varyant_id)]
    );
    if (vRes.rowCount === 0) {
      const err = new Error('Geçersiz varyant kimliği.');
      err.status = 400;
      err.code = 'INVALID_VARYANT_ID';
      throw err;
    }
    varyantRow = vRes.rows[0];
  }

  const cozulmusBakimKm =
    onerilen_bakim_km !== undefined && onerilen_bakim_km !== '' && onerilen_bakim_km !== null
      ? Number(onerilen_bakim_km)
      : varyantRow?.onerilen_bakim_km ?? null;

  const cozulmusCalismaSaatiBakim =
    calisma_saati_bakim !== undefined && calisma_saati_bakim !== '' && calisma_saati_bakim !== null
      ? Number(calisma_saati_bakim)
      : varyantRow?.calisma_saati_bakim ?? null;

  return {
    varyantId: varyantRow ? varyantRow.varyant_id : varyant_id ? Number(varyant_id) : null,
    yakitTipi: varyantRow?.yakit_tipi || null,
    onerilenBakimKm: cozulmusBakimKm && Number(cozulmusBakimKm) > 0 ? Number(cozulmusBakimKm) : null,
    trigerDegisimKmRaw: varyantRow ? varyantRow.triger_degisim_km : undefined,
    calismaSaatiBakim: cozulmusCalismaSaatiBakim && Number(cozulmusCalismaSaatiBakim) > 0 ? Number(cozulmusCalismaSaatiBakim) : null,
  };
};

const dogrulaKategoriId = async (client, kategoriId) => {
  if (!kategoriId) return;
  const katRes = await client.query(
    'SELECT kategori_id FROM ref_kategoriler WHERE kategori_id = $1 LIMIT 1',
    [Number(kategoriId)]
  );
  if (katRes.rowCount === 0) {
    const err = new Error('Geçersiz kategori kimliği.');
    err.status = 400;
    err.code = 'INVALID_KATEGORI_ID';
    throw err;
  }
};

const isUntouchedTemplatePartsOnlyTx = async (client, mevcut) => {
  const pRes = await client.query(
    'SELECT parca_id, parca_adi, son_degisim_km, degisim_araligi_km, maliyet, notlar FROM parca_takip WHERE arac_id = $1 ORDER BY parca_id ASC FOR UPDATE',
    [mevcut.arac_id]
  );
  if (pRes.rowCount === 0) return true;

  let yakitTipi = null;
  let trigerRaw;
  if (mevcut.varyant_id) {
    const vRes = await client.query('SELECT yakit_tipi, triger_degisim_km FROM ref_arac_varyantlari WHERE varyant_id = $1 LIMIT 1', [mevcut.varyant_id]);
    if (vRes.rowCount > 0) {
      yakitTipi = vRes.rows[0].yakit_tipi || null;
      trigerRaw = vRes.rows[0].triger_degisim_km;
    }
  }
  const sayacTipi = mevcut.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
  const expectedScalar = Number(sayacTipi === 'SMH' ? mevcut.guncel_calisma_saati || 0 : mevcut.guncel_km || 0);
  const tpl = olusturDinamikParcaSablonu({
    yakitTipi,
    kategoriAdi: mevcut.kategori || 'Otomobil',
    sayacTipi,
    onerilenBakimKm: mevcut.onerilen_bakim_km,
    trigerDegisimKm: trigerRaw,
    calismaSaatiBakim: mevcut.calisma_saati_bakim,
  });
  const tplMap = new Map(tpl.map((t) => [t.parca_adi, t.degisim_araligi_km == null ? null : Number(t.degisim_araligi_km)]));
  if (pRes.rowCount > tplMap.size) return false;
  const openingScalar = Number(pRes.rows[0].son_degisim_km ?? 0);
  if (openingScalar < 0 || openingScalar > expectedScalar + 1e-6) return false;

  for (const row of pRes.rows) {
    if (!tplMap.has(row.parca_adi)) return false;
    if (Number(row.maliyet || 0) !== 0) return false;
    if (row.notlar !== null && String(row.notlar).trim() !== '') return false;
    if (Math.abs(Number(row.son_degisim_km ?? 0) - openingScalar) > 1e-6) return false;
    const expInterval = tplMap.get(row.parca_adi);
    const curInterval = row.degisim_araligi_km == null ? null : Number(row.degisim_araligi_km);
    if (expInterval !== curInterval) return false;
  }

  const parcaIds = pRes.rows.map((r) => Number(r.parca_id));
  const audRes = await client.query(
    "SELECT 1 FROM denetim_kayitlari WHERE varlik_tipi = 'parca' AND varlik_id = ANY($1::int[]) LIMIT 1",
    [parcaIds]
  );
  return audRes.rowCount === 0;
};

module.exports = {
  normalizePlakaTR,
  normalizeMulkiyetTipi,
  olusturDinamikParcaSablonu,
  seedVehicleDefaultPartsTx,
  aracSchema,
  cozumleVaryantBilgileri,
  dogrulaKategoriId,
  isUntouchedTemplatePartsOnlyTx,
};
