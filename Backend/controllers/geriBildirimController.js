const pool = require('../db');
const {
  createVisitorLead,
  createFeedback,
  appendFeedbackMessage,
  listFeedbacks,
  updateFeedbackStatus,
} = require('../services/geriBildirimService');
const { logAuditEvent } = require('../services/auditService');

const createVisitor = async (req, res, next) => {
  try {
    const kayit = await createVisitorLead(pool, {
      kategori: req.body?.kategori,
      ziyaretci_ad: req.body?.ziyaretci_ad,
      ziyaretci_firma: req.body?.ziyaretci_firma,
      ziyaretci_iletisim: req.body?.ziyaretci_iletisim,
      mesaj: req.body?.mesaj,
      website: req.body?.website,
      elapsed_ms: req.body?.elapsed_ms,
    });
    return res.status(201).json({ message: 'Talebiniz alındı.', talep: kayit });
  } catch (err) {
    return next(err);
  }
};

const create = async (req, res, next) => {
  try {
    const kayit = await createFeedback(pool, req.user, {
      kategori: req.body?.kategori,
      baslik: req.body?.baslik,
      mesaj: req.body?.mesaj,
      sayfa_yolu: req.body?.sayfa_yolu,
      son_istek_id: req.body?.son_istek_id || req.requestId || null,
    });
    return res.status(201).json({ message: 'Geri bildiriminiz alındı.', geri_bildirim: kayit });
  } catch (err) {
    return next(err);
  }
};

const addMessage = async (req, res, next) => {
  try {
    const kayit = await appendFeedbackMessage(pool, req.user, req.params?.id, {
      metin: req.body?.metin ?? req.body?.mesaj,
    });
    return res.status(201).json({ message: 'Mesajınız eklendi.', geri_bildirim: kayit });
  } catch (err) {
    return next(err);
  }
};

const list = async (req, res, next) => {
  try {
    const { geri_bildirimler, acik_sayisi } = await listFeedbacks(pool, req.user, req.query);
    return res.status(200).json({
      message: 'Geri bildirimler listelendi.',
      geri_bildirimler,
      acik_sayisi,
    });
  } catch (err) {
    return next(err);
  }
};

const updateStatus = async (req, res, next) => {
  try {
    const kayit = await updateFeedbackStatus(pool, req.user, req.params?.id, {
      durum: req.body?.durum,
      yonetici_notu: req.body?.yonetici_notu,
    });
    const auditOrgId = kayit?.org_id ?? req.user?.org_id ?? null;
    if (auditOrgId) {
      await logAuditEvent(req, {
        eylem: 'GERI_BILDIRIM_DURUM_GUNCELLENDI',
        varlik_tipi: 'geri_bildirim',
        varlik_id: kayit?.id ?? null,
        org_id: auditOrgId,
        ozet: `${kayit?.referans_kodu || kayit?.id} destek talebi durumu "${kayit?.durum}" olarak güncellendi.`,
        detay: { referans_kodu: kayit?.referans_kodu, durum: kayit?.durum, yonetici_notu: kayit?.yonetici_notu ?? null },
      });
    }
    return res.status(200).json({ message: 'Geri bildirim durumu güncellendi.', geri_bildirim: kayit });
  } catch (err) {
    return next(err);
  }
};

module.exports = { createVisitor, create, addMessage, list, updateStatus };
