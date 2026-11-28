const Joi = require('joi');
const {
  normalizePlakaTR,
  olusturDinamikParcaSablonu,
  seedVehicleDefaultPartsTx,
} = require('../../services/parcaSablonService');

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
  triger_degisim_km: Joi.number().integer().min(0).optional().allow(null, ''),
  calisma_saati_bakim: Joi.number().precision(1).positive().max(99999999999.9).optional().allow(null, ''),
  muayene_tarihi: Joi.date().iso().raw().optional().allow(null, ''),
  kasko_tarihi: Joi.date().iso().raw().optional().allow(null, ''),
  sigorta_tarihi: Joi.date().iso().raw().optional().allow(null, ''),
  depo_kapasitesi_l: Joi.number().min(0.1).max(99999.9).optional().allow(null, ''),
  hedef_tuketim: Joi.number().min(0.01).max(9999.99).optional().allow(null, ''),
});

const cozumleVaryantBilgileri = async (client, {
  varyant_id,
  onerilen_bakim_km,
  triger_degisim_km,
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

  const cozulmusTrigerKm =
    triger_degisim_km !== undefined && triger_degisim_km !== '' && triger_degisim_km !== null
      ? Number(triger_degisim_km)
      : varyantRow
        ? varyantRow.triger_degisim_km
        : undefined;

  const cozulmusCalismaSaatiBakim =
    calisma_saati_bakim !== undefined && calisma_saati_bakim !== '' && calisma_saati_bakim !== null
      ? Number(calisma_saati_bakim)
      : varyantRow?.calisma_saati_bakim ?? null;

  return {
    varyantId: varyantRow ? varyantRow.varyant_id : varyant_id ? Number(varyant_id) : null,
    yakitTipi: varyantRow?.yakit_tipi || null,
    onerilenBakimKm: cozulmusBakimKm && Number(cozulmusBakimKm) > 0 ? Number(cozulmusBakimKm) : null,
    trigerDegisimKm: cozulmusTrigerKm === undefined ? null : cozulmusTrigerKm,
    trigerDegisimKmRaw: cozulmusTrigerKm,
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

module.exports = {
  normalizePlakaTR,
  olusturDinamikParcaSablonu,
  seedVehicleDefaultPartsTx,
  aracSchema,
  cozumleVaryantBilgileri,
  dogrulaKategoriId,
};
