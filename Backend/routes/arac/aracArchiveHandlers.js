const Joi = require('joi');
const pool = require('../../db');
const { formatJoiError } = require('../../utils/joiTrFormatter');
const { buildVehicleAccessFilter } = require('../../middlewares/rbacMiddleware.js');
const { logAuditEvent } = require('../../services/auditService');
const { mapPgErrorToAppError } = require('../../middlewares/errorHandler');
const { resolveDocVaultConfig } = require('../../utils/validateEnv');
const { deleteLocalObjectIfExists } = require('../../utils/localVaultDriver');
const { isUntouchedTemplatePartsOnlyTx } = require('./aracHelpers');

const archiveBodySchema = Joi.object({
  arsiv_nedeni: Joi.string().trim().max(240).allow('', null).optional(),
});

const parseAracId = (req, res) => {
  const aracId = Number(req.params?.arac_id);
  if (!Number.isInteger(aracId) || aracId <= 0) {
    res.status(400).json({ message: 'Geçersiz araç kimliği.' });
    return null;
  }
  return aracId;
};

const lockVehicle = async (client, res, user, aracId) => {
  const { clause, params } = buildVehicleAccessFilter(user, 2);
  const resLock = await client.query(
    `SELECT a.* FROM araclar a WHERE a.arac_id = $1 AND (${clause}) FOR UPDATE OF a`,
    [aracId, ...params]
  );
  if (resLock.rowCount === 0) {
    await client.query('ROLLBACK');
    res.status(404).json({ message: 'Araç bulunamadı' });
    return null;
  }
  return resLock.rows[0];
};

const closeActiveAssignments = async (client, aracId) => {
  const r = await client.query(
    'UPDATE arac_sofor_atamalari SET aktif = FALSE, teslim_tarihi = GREATEST(atanma_tarihi, clock_timestamp()) WHERE arac_id = $1 AND aktif = TRUE',
    [aracId]
  );
  return r.rowCount || 0;
};

const closeOpenWorkOrders = async (client, aracId, user) => {
  const entry = JSON.stringify({
    durum: 'iptal',
    tarih: new Date().toISOString(),
    user_id: user?.user_id ? Number(user.user_id) : null,
    ad_soyad: user?.ad_soyad || user?.email || null,
    aciklama: 'Araç arşivlendi',
  });
  const r = await client.query(
    `UPDATE is_emirleri
     SET durum = 'iptal', red_iptal_nedeni = 'Araç arşivlendi',
         durum_gecmisi = COALESCE(durum_gecmisi, '[]'::jsonb) || jsonb_build_array($2::jsonb),
         kapanis_tarihi = NOW(), guncelleme_tarihi = NOW()
     WHERE arac_id = $1 AND durum IN ('acik', 'serviste')`,
    [aracId, entry]
  );
  return r.rowCount || 0;
};

const withTx = async (req, res, label, handler) => {
  const aracId = parseAracId(req, res);
  if (!aracId) return;
  let client = null;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const mevcut = await lockVehicle(client, res, req.user, aracId);
    if (!mevcut) return;
    await handler(client, aracId, mevcut);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => null);
    const pgMapped = mapPgErrorToAppError(err);
    if (pgMapped) return res.status(pgMapped.statusCode).json(pgMapped.toBody());
    console.error(`${label}:`, err);
    return res.status(500).json({ message: 'Sunucu hatası' });
  } finally {
    if (client) client.release();
  }
};

// DELETE /api/araclar/:arac_id — Operasyonel geçmişi yoksa (yalnız açılış parça şablonu dahil) atomik siler; varsa 409 VEHICLE_HAS_HISTORY döner
const deleteArac = (req, res) =>
  withTx(req, res, 'Araç Silme Hatası', async (client, aracId, mevcut) => {
    const histRes = await client.query(
      `SELECT (
         EXISTS (SELECT 1 FROM yakitlar WHERE arac_id = $1) OR
         EXISTS (SELECT 1 FROM bakimlar WHERE arac_id = $1) OR
         EXISTS (SELECT 1 FROM is_emirleri WHERE arac_id = $1) OR
         EXISTS (SELECT 1 FROM arac_sofor_atamalari WHERE arac_id = $1) OR
         EXISTS (SELECT 1 FROM belge_kasasi WHERE arac_id = $1 AND durum <> 'silindi') OR
         EXISTS (SELECT 1 FROM sayac_okumalari WHERE arac_id = $1) OR
         EXISTS (SELECT 1 FROM zimmet_muayeneleri zm WHERE zm.arac_id = $1 OR EXISTS (
           SELECT 1 FROM arac_sofor_atamalari asa WHERE asa.atama_id = zm.atama_id AND asa.arac_id = $1
         )) OR
         EXISTS (SELECT 1 FROM yakit_anomalileri WHERE arac_id = $1)
       ) AS has_history`,
      [aracId]
    );
    const sendHasHistory = async () => {
      await client.query('ROLLBACK');
      return res.status(409).json({
        code: 'VEHICLE_HAS_HISTORY',
        message: 'Geçmiş operasyonel, finansal veya zimmet kaydı bulunan araç fiziksel olarak silinemez. Lütfen aracı arşive alınız.',
      });
    };
    if (histRes.rows[0]?.has_history) return sendHasHistory();

    const templateOnly = await isUntouchedTemplatePartsOnlyTx(client, mevcut);
    if (!templateOnly) return sendHasHistory();

    const softDocs = await client.query(
      "SELECT belge_id, nesne_anahtari FROM belge_kasasi WHERE arac_id = $1 AND durum = 'silindi' ORDER BY belge_id ASC FOR UPDATE",
      [aracId]
    );
    if (softDocs.rowCount > 0) {
      await client.query("DELETE FROM belge_kasasi WHERE arac_id = $1 AND durum = 'silindi'", [aracId]);
    }
    await client.query('DELETE FROM parca_takip WHERE arac_id = $1', [aracId]);
    await client.query('DELETE FROM araclar WHERE arac_id = $1', [aracId]);
    await client.query('COMMIT');
    if (softDocs.rowCount > 0 && resolveDocVaultConfig(process.env).driver === 'local') {
      for (const d of softDocs.rows) await deleteLocalObjectIfExists(d.nesne_anahtari).catch(() => null);
    }
    await logAuditEvent(req, {
      eylem: 'ARAC_SILINDI', varlik_tipi: 'arac', varlik_id: aracId, org_id: mevcut.org_id,
      ozet: `${mevcut.plaka} plakalı araç silindi.`,
      detay: { plaka: mevcut.plaka, marka: mevcut.marka, model: mevcut.model },
    });
    return res.status(200).json({ message: 'Araç başarıyla silindi', islem: 'silindi' });
  });

const closeOpenAnomaliesAndAlerts = async (client, aracId, user) => {
  const reviewerId = user?.user_id ? Number(user.user_id) : null;
  const anomRes = await client.query(
    `UPDATE yakit_anomalileri
     SET durum = 'yoksayildi',
         inceleyen_user_id = COALESCE($2, inceleyen_user_id),
         inceleme_notu = COALESCE(inceleme_notu, 'Araç arşivlendi'),
         inceleme_tarihi = COALESCE(inceleme_tarihi, NOW())
     WHERE arac_id = $1 AND durum = 'acik'`,
    [aracId, reviewerId]
  );
  const notifRes = await client.query(
    `UPDATE bildirim_olaylari
     SET okundu_mu = TRUE,
         okunma_tarihi = COALESCE(okunma_tarihi, NOW())
     WHERE arac_id = $1 AND okundu_mu = FALSE`,
    [aracId]
  );
  return {
    kapatilanAnomali: anomRes.rowCount || 0,
    okunanBildirim: notifRes.rowCount || 0,
  };
};

// PATCH /api/araclar/:arac_id/arsiv — Aracı manuel arşivle ve aktif zimmetleri kapat
const archiveArac = (req, res) => {
  const { error, value } = archiveBodySchema.validate(req.body || {}, { convert: true, stripUnknown: true });
  if (error) return res.status(400).json({ message: formatJoiError(error) });
  return withTx(req, res, 'Araç Arşivleme Hatası', async (client, aracId, mevcut) => {
    const kapatilan = await closeActiveAssignments(client, aracId);
    const kapatilanIsEmri = await closeOpenWorkOrders(client, aracId, req.user);
    const { kapatilanAnomali, okunanBildirim } = await closeOpenAnomaliesAndAlerts(client, aracId, req.user);
    const updRes = await client.query(
      `UPDATE araclar
       SET arsivlendi_mi = TRUE, arsiv_tarihi = COALESCE(arsiv_tarihi, NOW()), arsiv_nedeni = COALESCE($2, arsiv_nedeni)
       WHERE arac_id = $1 RETURNING *`,
      [aracId, value.arsiv_nedeni || null]
    );
    const arac = updRes.rows[0];
    await client.query('COMMIT');
    if (!mevcut.arsivlendi_mi) {
      await logAuditEvent(req, {
        eylem: 'ARAC_ARSIVLENDI', varlik_tipi: 'arac', varlik_id: aracId, org_id: arac.org_id,
        ozet: `${arac.plaka} plakalı araç arşivlendi.`,
        detay: {
          plaka: arac.plaka,
          arsiv_nedeni: arac.arsiv_nedeni,
          kapatilan_zimmet_sayisi: kapatilan,
          kapatilan_is_emri_sayisi: kapatilanIsEmri,
          kapatilan_anomali_sayisi: kapatilanAnomali,
          okunan_bildirim_sayisi: okunanBildirim,
        },
      });
    }
    return res.status(200).json({
      message: 'Araç arşivlendi',
      arac,
      kapatilan_zimmet_sayisi: kapatilan,
      kapatilan_is_emri_sayisi: kapatilanIsEmri,
      kapatilan_anomali_sayisi: kapatilanAnomali,
      okunan_bildirim_sayisi: okunanBildirim,
    });
  });
};

// PATCH /api/araclar/:arac_id/geri-yukle — Arşivlenmiş aracı geri yükle
const restoreArac = (req, res) =>
  withTx(req, res, 'Araç Geri Yükleme Hatası', async (client, aracId, mevcut) => {
    const updRes = await client.query(
      'UPDATE araclar SET arsivlendi_mi = FALSE, arsiv_tarihi = NULL, arsiv_nedeni = NULL WHERE arac_id = $1 RETURNING *',
      [aracId]
    );
    const arac = updRes.rows[0];
    await client.query('COMMIT');
    if (mevcut.arsivlendi_mi) {
      await logAuditEvent(req, {
        eylem: 'ARAC_GERI_YUKLENDI', varlik_tipi: 'arac', varlik_id: aracId, org_id: arac.org_id,
        ozet: `${arac.plaka} plakalı araç arşivden geri yüklendi.`, detay: { plaka: arac.plaka },
      });
    }
    return res.status(200).json({ message: 'Araç arşivden geri yüklendi', arac });
  });

module.exports = { deleteArac, archiveArac, restoreArac };
