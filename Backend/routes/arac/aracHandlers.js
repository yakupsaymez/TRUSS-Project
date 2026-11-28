const pool = require('../../db');
const { buildVehicleAccessFilter } = require('../../middlewares/rbacMiddleware.js');
const { tarihStr, bugunTR } = require('../../utils/dateUtils');
const AppError = require('../../utils/AppError');
const { normalizeMeterValue } = require('../../services/meterSyncService');
const Joi = require('joi');
const {
  normalizePlakaTR,
  seedVehicleDefaultPartsTx,
  aracSchema,
  cozumleVaryantBilgileri,
  dogrulaKategoriId,
} = require('./aracHelpers');
const { ensureManagerOrgId } = require('../../controllers/admin/adminHelpers');
const { logAuditEvent } = require('../../services/auditService');
const { updateArac } = require('./aracMutationHandlers');
const { listAraclar } = require('./aracListQuery');

const resolveOptDate = (primary, alias, label) => {
  const raw = primary !== undefined ? primary : alias;
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = tarihStr(raw);
  if (!parsed) throw new AppError(400, 'INVALID_DATE', `Geçersiz ${label} tarihi.`);
  return parsed;
};

// POST /api/araclar/ekle — ARAÇ EKLE (Sadece SYSTEM_ADMIN ve envanter yetkili FLEET_MANAGER)
const createArac = async (req, res) => {
  const { error, value } = aracSchema.validate(req.body || {}, { convert: false });
  const validated = error ? aracSchema.validate(req.body || {}, { convert: true }) : { error: null, value };
  if (validated.error) return res.status(400).json({ message: validated.error.details[0].message });
  const rawBody = req.body || {};

  const {
    plaka, kategori_id, kategori, marka, model, yil,
    guncel_km, guncel_calisma_saati, sayac_tipi, varyant_id,
    onerilen_bakim_km, triger_degisim_km, calisma_saati_bakim,
    muayene_tarihi, kasko_tarihi, sigorta_tarihi, muayene, kasko, sigorta,
    depo_kapasitesi_l, hedef_tuketim, son_konum_adi, mulkiyet_tipi, sasi_no, notlar, aciklama,
  } = validated.value;
  const normalizedPlaka = normalizePlakaTR(plaka);
  if (!normalizedPlaka) {
    return res.status(400).json({ message: 'Geçerli bir araç plakası girin.' });
  }
  const kullanici_id = req.user?.user_id;

  let orgId = req.user?.org_id || null;
  if (!orgId && kullanici_id) {
    orgId = await ensureManagerOrgId(kullanici_id);
  }
  if (!orgId) {
    return res.status(403).json({ code: 'FORBIDDEN_ORG_REQUIRED', message: 'Organizasyon bilgisi bulunamadı.' });
  }

  let client = null;
  try {
    const muayeneSql = resolveOptDate(muayene_tarihi, muayene, 'muayene');
    const kaskoSql = resolveOptDate(kasko_tarihi, kasko, 'kasko');
    const sigortaSql = resolveOptDate(sigorta_tarihi, sigorta, 'sigorta');

    client = await pool.connect();
    await client.query('BEGIN');

    if (kategori_id) {
      await dogrulaKategoriId(client, Number(kategori_id));
    }

    const varyantBilgi = await cozumleVaryantBilgileri(client, {
      varyant_id, onerilen_bakim_km, triger_degisim_km, calisma_saati_bakim,
    });

    const normalizedKat = String(kategori || '').toLocaleLowerCase('tr-TR');
    const isKategoriIsMakinesi = normalizedKat.includes('iş makine') || normalizedKat.includes('is makine');

    const sayacTipi =
      sayac_tipi === 'KM' || sayac_tipi === 'SMH'
        ? sayac_tipi
        : varyantBilgi.calismaSaatiBakim || isKategoriIsMakinesi
          ? 'SMH'
          : 'KM';

    if (sayacTipi === 'KM') {
      varyantBilgi.calismaSaatiBakim = null;
    } else {
      varyantBilgi.onerilenBakimKm = null;
      varyantBilgi.trigerDegisimKm = null;
      varyantBilgi.trigerDegisimKmRaw = null;
    }

    const rawKmIn = rawBody.guncel_km !== undefined && rawBody.guncel_km !== '' && rawBody.guncel_km !== null ? rawBody.guncel_km : guncel_km;
    const rawSaatIn = rawBody.guncel_calisma_saati !== undefined && rawBody.guncel_calisma_saati !== '' && rawBody.guncel_calisma_saati !== null ? rawBody.guncel_calisma_saati : guncel_calisma_saati;

    const baslangicKm = rawKmIn !== undefined && rawKmIn !== '' && rawKmIn !== null
      ? normalizeMeterValue(rawKmIn, sayacTipi === 'SMH' && (rawSaatIn === undefined || rawSaatIn === '' || rawSaatIn === null) ? 'SMH' : 'KM')
      : 0;
    const baslangicSaat =
      rawSaatIn !== undefined && rawSaatIn !== '' && rawSaatIn !== null
        ? normalizeMeterValue(rawSaatIn, 'SMH')
        : sayacTipi === 'SMH' ? baslangicKm : 0;
    const safeKm = sayacTipi === 'SMH' && (rawSaatIn === undefined || rawSaatIn === '' || rawSaatIn === null) ? 0 : baslangicKm;

    const parcaBaslangicSayaci = sayacTipi === 'SMH' ? baslangicSaat : safeKm;
    const depoKapasitesi = depo_kapasitesi_l !== undefined && depo_kapasitesi_l !== '' && depo_kapasitesi_l !== null ? Number(depo_kapasitesi_l) : null;
    const hedefTuketim = hedef_tuketim !== undefined && hedef_tuketim !== '' && hedef_tuketim !== null ? Number(hedef_tuketim) : null;
    const konumAdi = son_konum_adi ? String(son_konum_adi).trim() || null : null;

    const result = await client.query(
      `INSERT INTO araclar (
         plaka, kategori_id, kategori, marka, model, yil, kullanici_id, org_id,
         guncel_km, guncel_calisma_saati, sayac_tipi, varyant_id,
         onerilen_bakim_km, triger_degisim_km, calisma_saati_bakim,
         muayene_tarihi, kasko_tarihi, sigorta_tarihi, depo_kapasitesi_l, hedef_tuketim, son_konum_adi
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       RETURNING *`,
      [
        normalizedPlaka, kategori_id ? Number(kategori_id) : null, kategori || 'Otomobil',
        marka.trim(), model.trim(), yil, kullanici_id, orgId, safeKm, baslangicSaat, sayacTipi,
        varyantBilgi.varyantId, varyantBilgi.onerilenBakimKm, varyantBilgi.trigerDegisimKm, varyantBilgi.calismaSaatiBakim,
        muayeneSql, kaskoSql, sigortaSql, depoKapasitesi, hedefTuketim, konumAdi,
      ]
    );

    const created = result.rows[0];
    await seedVehicleDefaultPartsTx(client, {
      aracId: created.arac_id, sayacTipi, baslangicSayaci: parcaBaslangicSayaci,
      yakitTipi: varyantBilgi.yakitTipi, kategoriAdi: kategori || 'Otomobil',
      onerilenBakimKm: varyantBilgi.onerilenBakimKm, trigerDegisimKm: varyantBilgi.trigerDegisimKmRaw,
      calismaSaatiBakim: varyantBilgi.calismaSaatiBakim, bugun: bugunTR(),
    });

    await client.query('COMMIT');
    const ekNot = notlar || aciklama || undefined;
    await logAuditEvent(req, {
      eylem: 'ARAC_EKLENDI',
      varlik_tipi: 'arac',
      varlik_id: created.arac_id,
      org_id: orgId,
      ozet: `${created.plaka} plakalı araç (${created.marka} ${created.model}) filoya eklendi.`,
      detay: {
        plaka: created.plaka, marka: created.marka, model: created.model, yil: created.yil, sayac_tipi: sayacTipi,
        ...(mulkiyet_tipi ? { mulkiyet_tipi } : {}), ...(sasi_no ? { sasi_no } : {}), ...(ekNot ? { notlar: ekNot } : {}),
      },
    });
    return res.status(201).json({ message: 'Araç eklendi', arac: created });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => null);
    if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
    if (err.status === 400) return res.status(400).json({ code: err.code, message: err.message });
    if (err.code === '23503') return res.status(400).json({ message: 'Geçersiz kategori veya varyant kimliği.' });
    if (err.code === '23505') return res.status(409).json({ code: 'PLATE_ALREADY_EXISTS', message: 'Bu plaka zaten kayıtlı.' });
    console.error('Araç Ekleme Hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası' });
  } finally {
    if (client) client.release();
  }
};

// PUT /api/araclar/:id/konum — ARAÇ CANLI KONUM / SÜRÜCÜ CHECK-IN GÜNCELLE
const updateAracKonum = async (req, res) => {
  const paramCheck = Joi.object({ id: Joi.number().integer().positive().required() }).validate(req.params);
  if (paramCheck.error) return res.status(400).json({ message: paramCheck.error.details[0].message });

  const schema = Joi.object({
    enlem: Joi.number().min(-90).max(90).required(),
    boylam: Joi.number().min(-180).max(180).required(),
    konum_adi: Joi.string().trim().max(160).allow('', null).optional(),
  });
  const { error, value } = schema.validate(req.body);
  if (error) return res.status(400).json({ message: error.details[0].message });

  if (value.enlem === 0 && value.boylam === 0) {
    return res.status(422).json({ code: 'INVALID_COORDINATES', message: '(0, 0) Null-Island koordinatı geçersizdir.' });
  }
  const aracId = paramCheck.value.id;

  try {
    const { clause, params } = buildVehicleAccessFilter(req.user, 2);
    const accessCheck = await pool.query(
      `SELECT arac_id, plaka, arsivlendi_mi FROM araclar a WHERE a.arac_id = $1 AND (${clause})`,
      [aracId, ...params]
    );
    if (accessCheck.rowCount === 0) return res.status(404).json({ code: 'VEHICLE_NOT_FOUND', message: 'Araç bulunamadı.' });
    if (accessCheck.rows[0].arsivlendi_mi) {
      return res.status(409).json({ code: 'VEHICLE_ARCHIVED', message: 'Arşivlenmiş aracın konumu güncellenemez.' });
    }

    const konumAdi = value.konum_adi ? value.konum_adi.trim() : null;
    const result = await pool.query(
      `UPDATE araclar
       SET son_enlem = $1, son_boylam = $2, son_konum_adi = $3, son_konum_zamani = NOW()
       WHERE arac_id = $4 AND arsivlendi_mi = FALSE
       RETURNING arac_id, plaka, son_enlem, son_boylam, son_konum_adi, son_konum_zamani`,
      [value.enlem, value.boylam, konumAdi, aracId]
    );
    if (result.rowCount === 0) {
      return res.status(409).json({ code: 'VEHICLE_ARCHIVED', message: 'Arşivlenmiş aracın konumu güncellenemez.' });
    }
    return res.status(200).json({ message: 'Araç konumu güncellendi.', arac: result.rows[0] });
  } catch (err) {
    console.error('Araç Konum Güncelleme Hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası' });
  }
};

module.exports = { createArac, listAraclar, updateAracKonum, updateArac };
