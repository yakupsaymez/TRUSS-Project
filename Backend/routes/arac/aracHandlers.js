const pool = require('../../db');
const withTransaction = require('../../utils/withTransaction');
const { buildVehicleAccessFilter } = require('../../middlewares/rbacMiddleware.js');
const { tarihStr, bugunTR } = require('../../utils/dateUtils');
const AppError = require('../../utils/AppError');
const { formatJoiError } = require('../../utils/joiTrFormatter');
const { mapPgErrorToAppError } = require('../../middlewares/errorHandler');
const { normalizeMeterValue } = require('../../services/meterSyncService');
const { updateVehicleLocationTx } = require('../../services/aracLocationService');
const {
  normalizePlakaTR,
  normalizeMulkiyetTipi,
  seedVehicleDefaultPartsTx,
  aracSchema,
  cozumleVaryantBilgileri,
  dogrulaKategoriId,
} = require('./aracHelpers');
const { ensureManagerOrgId } = require('../../controllers/admin/adminHelpers');
const { extractClientIp, logAuditEvent } = require('../../services/auditService');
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
  if (validated.error) return res.status(400).json({ message: formatJoiError(validated.error) });
  const rawBody = req.body || {};

  const {
    plaka, kategori_id, kategori, marka, model, yil,
    guncel_km, guncel_calisma_saati, sayac_tipi, varyant_id,
    onerilen_bakim_km, calisma_saati_bakim,
    muayene_tarihi, kasko_tarihi, sigorta_tarihi, muayene, kasko, sigorta,
    depo_kapasitesi_l, hedef_tuketim, son_konum_adi, mulkiyet_tipi, sasi_no, notlar, aciklama,
  } = validated.value;
  const normalizedPlaka = normalizePlakaTR(plaka);
  if (!normalizedPlaka) {
    return res.status(400).json({ message: 'Geçerli bir araç plakası girin.' });
  }
  const actorUserId = req.user?.user_id;

  let orgId = req.user?.org_id || null;
  if (!orgId && actorUserId) {
    orgId = await ensureManagerOrgId(actorUserId);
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
      varyant_id, onerilen_bakim_km, calisma_saati_bakim,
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
         plaka, kategori_id, kategori, marka, model, yil, org_id,
         guncel_km, guncel_calisma_saati, sayac_tipi, varyant_id,
         onerilen_bakim_km, calisma_saati_bakim,
         muayene_tarihi, kasko_tarihi, sigorta_tarihi, depo_kapasitesi_l, hedef_tuketim, son_konum_adi
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       RETURNING *`,
      [
        normalizedPlaka, kategori_id ? Number(kategori_id) : null, kategori || 'Otomobil',
        marka.trim(), model.trim(), yil, orgId, safeKm, baslangicSaat, sayacTipi,
        varyantBilgi.varyantId, varyantBilgi.onerilenBakimKm, varyantBilgi.calismaSaatiBakim,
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
    const resolvedMulkiyet = normalizeMulkiyetTipi(mulkiyet_tipi, 'OZMAL');
    const rawNot = notlar !== undefined ? notlar : aciklama;
    const resolvedNotlar = rawNot ? String(rawNot).trim() : null;
    await logAuditEvent(req, {
      eylem: 'ARAC_EKLENDI',
      varlik_tipi: 'arac',
      varlik_id: created.arac_id,
      org_id: orgId,
      ozet: `${created.plaka} plakalı araç (${created.marka} ${created.model}) filoya eklendi.`,
      detay: {
        plaka: created.plaka, marka: created.marka, model: created.model, yil: created.yil, sayac_tipi: sayacTipi,
        mulkiyet_tipi: resolvedMulkiyet, notlar: resolvedNotlar, ...(sasi_no ? { sasi_no } : {}),
      },
    });
    return res.status(201).json({
      message: 'Araç eklendi',
      arac: { ...created, mulkiyet_tipi: resolvedMulkiyet, notlar: resolvedNotlar },
    });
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
  const rawId = req.params?.id ?? req.params?.arac_id;
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const out = await withTransaction((client) =>
      updateVehicleLocationTx(client, req.user, {
        ...body,
        arac_id: rawId,
        ipAdresi: extractClientIp(req),
      })
    );
    return res.status(200).json(out);
  } catch (err) {
    if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
    const pgMapped = mapPgErrorToAppError(err);
    if (pgMapped) return res.status(pgMapped.statusCode).json(pgMapped.toBody());
    console.error('Araç Konum Güncelleme Hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası' });
  }
};

const getAracEkBilgi = async (req, res) => {
  const aracId = Number(req.params?.id ?? req.params?.arac_id);
  if (!Number.isInteger(aracId) || aracId <= 0) {
    return res.status(400).json({ code: 'INVALID_VEHICLE_ID', message: 'Geçersiz araç kimliği.' });
  }
  try {
    const { clause, params } = buildVehicleAccessFilter(req.user, 2);
    const vehRes = await pool.query(`SELECT a.arac_id, a.org_id FROM araclar a WHERE a.arac_id = $1 AND (${clause}) LIMIT 1`, [aracId, ...params]);
    if (vehRes.rowCount === 0) return res.status(404).json({ code: 'VEHICLE_NOT_FOUND', message: 'Araç bulunamadı.' });
    const metaRes = await pool.query(
      `SELECT detay_json->>'mulkiyet_tipi' AS mulkiyet_tipi, detay_json->>'notlar' AS notlar
       FROM denetim_kayitlari
       WHERE varlik_tipi = 'arac' AND varlik_id = $1 AND org_id = $2
         AND eylem IN ('ARAC_EKLENDI', 'ARAC_GUNCELLENDI') AND detay_json IS NOT NULL
         AND (detay_json ? 'mulkiyet_tipi' OR detay_json ? 'notlar')
       ORDER BY olusturma_tarihi DESC, denetim_id DESC
       LIMIT 1`,
      [aracId, vehRes.rows[0].org_id]
    );
    const row = metaRes.rows[0] || null;
    return res.status(200).json({
      arac_id: aracId,
      mulkiyet_tipi: normalizeMulkiyetTipi(row?.mulkiyet_tipi, 'OZMAL'),
      notlar: row?.notlar ?? null,
    });
  } catch (err) {
    console.error('Araç ek bilgi okuma hatası:', err);
    return res.status(500).json({ message: 'Sunucu hatası' });
  }
};

module.exports = { createArac, listAraclar, getAracEkBilgi, updateAracKonum, updateArac };
