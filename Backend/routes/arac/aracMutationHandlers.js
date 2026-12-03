const pool = require('../../db');
const { buildVehicleAccessFilter } = require('../../middlewares/rbacMiddleware.js');
const { tarihStr } = require('../../utils/dateUtils');
const AppError = require('../../utils/AppError');
const { formatJoiError } = require('../../utils/joiTrFormatter');
const { arsivliAracEngelle } = require('../../utils/odometerGuard');
const { assertVehicleScalarNotRolledBackTx } = require('../../services/meterSyncService');
const { logAuditEvent } = require('../../services/auditService');
const { normalizePlakaTR, normalizeMulkiyetTipi, aracSchema, cozumleVaryantBilgileri, dogrulaKategoriId } = require('./aracHelpers');

// PUT /api/araclar/:arac_id — ARAÇ GÜNCELLE (Sadece SYSTEM_ADMIN ve FLEET_MANAGER)
const updateArac = async (req, res) => {
  const { arac_id } = req.params;
  const aracId = Number(arac_id);
  if (!Number.isInteger(aracId) || aracId <= 0) {
    return res.status(400).json({ message: 'Geçersiz araç kimliği.' });
  }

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
  const effMuayene = muayene_tarihi !== undefined ? muayene_tarihi : muayene;
  const effKasko = kasko_tarihi !== undefined ? kasko_tarihi : kasko;
  const effSigorta = sigorta_tarihi !== undefined ? sigorta_tarihi : sigorta;

  let client = null;
  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const { clause, params } = buildVehicleAccessFilter(req.user, 2);
    const mevcutRes = await client.query(
      `SELECT a.* FROM araclar a WHERE a.arac_id = $1 AND (${clause}) FOR UPDATE OF a`,
      [aracId, ...params]
    );
    if (mevcutRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Araç bulunamadı' });
    }
    const mevcut = mevcutRes.rows[0];
    if (await arsivliAracEngelle(client, res, mevcut, 'araç bilgisi', 'güncellenemez')) return;

    const nextKategoriId =
      kategori_id !== undefined ? (kategori_id ? Number(kategori_id) : null) : mevcut.kategori_id;
    if (kategori_id !== undefined && nextKategoriId) {
      await dogrulaKategoriId(client, nextKategoriId);
    }

    const nextVaryantId =
      varyant_id !== undefined ? (varyant_id ? Number(varyant_id) : null) : mevcut.varyant_id;
    const varyantDegisti = nextVaryantId !== mevcut.varyant_id;

    const varyantBilgi = await cozumleVaryantBilgileri(client, {
      varyant_id: nextVaryantId,
      onerilen_bakim_km:
        onerilen_bakim_km !== undefined
          ? onerilen_bakim_km
          : varyantDegisti
            ? undefined
            : mevcut.onerilen_bakim_km,
      calisma_saati_bakim:
        calisma_saati_bakim !== undefined
          ? calisma_saati_bakim
          : varyantDegisti
            ? undefined
            : mevcut.calisma_saati_bakim,
    });

    const sayacTipi =
      sayac_tipi === 'KM' || sayac_tipi === 'SMH'
        ? sayac_tipi
        : calisma_saati_bakim !== undefined && calisma_saati_bakim !== '' && calisma_saati_bakim !== null
          ? 'SMH'
          : mevcut.sayac_tipi === 'KM' || mevcut.sayac_tipi === 'SMH'
            ? mevcut.sayac_tipi
            : varyantBilgi.calismaSaatiBakim
              ? 'SMH'
              : 'KM';

    const mevcutSayacTipi = mevcut.sayac_tipi === 'SMH' ? 'SMH' : 'KM';
    if (sayacTipi !== mevcutSayacTipi) {
      const hasRecordsRes = await client.query(
        `SELECT (
           EXISTS (SELECT 1 FROM yakitlar WHERE arac_id = $1) OR
           EXISTS (SELECT 1 FROM bakimlar WHERE arac_id = $1) OR
           EXISTS (SELECT 1 FROM parca_takip WHERE arac_id = $1)
         ) AS has_records`,
        [aracId]
      );
      if (hasRecordsRes.rows[0]?.has_records) {
        await client.query('ROLLBACK');
        return res.status(422).json({
          code: 'SAYAC_TIPI_DEGISTIRILEMEZ',
          message: 'Yakıt, bakım veya parça takip kaydı bulunan araçta sayaç tipi (KM/SMH) değiştirilemez.',
        });
      }
    }

    if (sayacTipi === 'KM') {
      varyantBilgi.calismaSaatiBakim = null;
    } else {
      varyantBilgi.onerilenBakimKm = null;
    }

    const rawKmVal = rawBody.guncel_km !== undefined ? rawBody.guncel_km : guncel_km;
    const rawSaatVal = rawBody.guncel_calisma_saati !== undefined ? rawBody.guncel_calisma_saati : guncel_calisma_saati;
    const hamKm =
      rawKmVal !== undefined && rawKmVal !== '' && rawKmVal !== null
        ? rawKmVal
        : Number(mevcut.guncel_km || 0);
    const hamSaat =
      rawSaatVal !== undefined && rawSaatVal !== '' && rawSaatVal !== null
        ? rawSaatVal
        : Number(mevcut.guncel_calisma_saati || 0);

    // PG-BUG-10: Aktif sayacı 4 tarihçe tablosu + mevcut araç skalerine karşı doğrula; karşı sayacı asla 0 ile ezme
    const dogrulanmisAktifSayac = await assertVehicleScalarNotRolledBackTx(
      client,
      mevcut,
      sayacTipi === 'SMH' ? hamSaat : hamKm,
      sayacTipi
    );
    const yeniGuncelKm = sayacTipi === 'KM' ? dogrulanmisAktifSayac : Number(mevcut.guncel_km || 0);
    const yeniGuncelSaat = sayacTipi === 'SMH' ? dogrulanmisAktifSayac : Number(mevcut.guncel_calisma_saati || 0);

    const resolvePatchDate = (eff, prev, label) => {
      if (eff === undefined) return prev ? tarihStr(prev) : null;
      if (eff === null || eff === '') return null;
      const d = tarihStr(eff);
      if (!d) throw new AppError(400, 'INVALID_DATE', `Geçersiz ${label} tarihi.`);
      return d;
    };
    const nextMuayene = resolvePatchDate(effMuayene, mevcut.muayene_tarihi, 'muayene');
    const nextKasko = resolvePatchDate(effKasko, mevcut.kasko_tarihi, 'kasko');
    const nextSigorta = resolvePatchDate(effSigorta, mevcut.sigorta_tarihi, 'sigorta');
    const nextKonumAdi = son_konum_adi !== undefined ? (son_konum_adi ? String(son_konum_adi).trim() || null : null) : mevcut.son_konum_adi;

    const nextDepoKapasitesi =
      depo_kapasitesi_l !== undefined
        ? depo_kapasitesi_l !== '' && depo_kapasitesi_l !== null
          ? Number(depo_kapasitesi_l)
          : null
        : mevcut.depo_kapasitesi_l;
    const nextHedefTuketim =
      hedef_tuketim !== undefined
        ? hedef_tuketim !== '' && hedef_tuketim !== null
          ? Number(hedef_tuketim)
          : null
        : mevcut.hedef_tuketim;

    const updateQuery = `
      UPDATE araclar
      SET plaka = $1, kategori_id = $2, kategori = $3, marka = $4, model = $5, yil = $6,
          guncel_km = $7, guncel_calisma_saati = $8, sayac_tipi = $9, varyant_id = $10,
          onerilen_bakim_km = $11, calisma_saati_bakim = $12,
          muayene_tarihi = $13, kasko_tarihi = $14, sigorta_tarihi = $15,
          depo_kapasitesi_l = $16, hedef_tuketim = $17, son_konum_adi = $18
      WHERE arac_id = $19
      RETURNING *
    `;

    const result = await client.query(updateQuery, [
      normalizePlakaTR(plaka), nextKategoriId, kategori || mevcut.kategori || 'Otomobil',
      marka.trim(), model.trim(), yil, yeniGuncelKm, yeniGuncelSaat, sayacTipi,
      varyantBilgi.varyantId, varyantBilgi.onerilenBakimKm, varyantBilgi.calismaSaatiBakim,
      nextMuayene, nextKasko, nextSigorta, nextDepoKapasitesi, nextHedefTuketim, nextKonumAdi, aracId,
    ]);

    const prevMetaRes = await client.query(
      `SELECT detay_json FROM denetim_kayitlari
       WHERE varlik_tipi = 'arac' AND varlik_id = $1 AND org_id = $2
         AND eylem IN ('ARAC_EKLENDI', 'ARAC_GUNCELLENDI') AND detay_json IS NOT NULL
         AND (detay_json ? 'mulkiyet_tipi' OR detay_json ? 'notlar')
       ORDER BY olusturma_tarihi DESC, denetim_id DESC LIMIT 1`,
      [aracId, mevcut.org_id]
    );
    const prevMeta = prevMetaRes.rows[0]?.detay_json || {};
    const prevMulkiyet = normalizeMulkiyetTipi(prevMeta.mulkiyet_tipi, 'OZMAL');
    const hasMulkiyetProp = Object.prototype.hasOwnProperty.call(rawBody, 'mulkiyet_tipi');
    const hasNotlarProp = Object.prototype.hasOwnProperty.call(rawBody, 'notlar') || Object.prototype.hasOwnProperty.call(rawBody, 'aciklama');
    const resolvedMulkiyet = hasMulkiyetProp ? normalizeMulkiyetTipi(mulkiyet_tipi, prevMulkiyet) : prevMulkiyet;
    const rawNot = Object.prototype.hasOwnProperty.call(rawBody, 'notlar') ? notlar : aciklama;
    const resolvedNotlar = hasNotlarProp ? (rawNot ? String(rawNot).trim() : null) : (prevMeta.notlar ?? null);

    await client.query('COMMIT');
    const updated = result.rows[0];
    await logAuditEvent(req, {
      eylem: 'ARAC_GUNCELLENDI',
      varlik_tipi: 'arac',
      varlik_id: aracId,
      org_id: updated.org_id ?? mevcut.org_id,
      ozet: `${updated.plaka} plakalı araç bilgileri güncellendi.`,
      detay: {
        eski_plaka: mevcut.plaka, yeni_plaka: updated.plaka, sayac_tipi: sayacTipi,
        guncel_km: yeniGuncelKm, guncel_calisma_saati: yeniGuncelSaat,
        muayene_tarihi: nextMuayene, sigorta_tarihi: nextSigorta, kasko_tarihi: nextKasko,
        mulkiyet_tipi: resolvedMulkiyet, notlar: resolvedNotlar, ...(sasi_no ? { sasi_no } : {}),
      },
    });
    res.status(200).json({
      message: 'Araç güncellendi',
      arac: { ...updated, mulkiyet_tipi: resolvedMulkiyet, notlar: resolvedNotlar },
    });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => null);
    if (err instanceof AppError) return res.status(err.statusCode).json(err.toBody());
    if (err.status === 400) return res.status(400).json({ code: err.code, message: err.message });
    if (err.code === '23503') return res.status(400).json({ message: 'Geçersiz kategori veya varyant kimliği.' });
    if (err.code === '23505') return res.status(409).json({ code: 'PLATE_ALREADY_EXISTS', message: 'Bu plaka zaten kayıtlı.' });
    console.error('Araç Güncelleme Hatası:', err);
    res.status(500).json({ message: 'Sunucu hatası' });
  } finally {
    if (client) client.release();
  }
};

module.exports = {
  updateArac,
};
