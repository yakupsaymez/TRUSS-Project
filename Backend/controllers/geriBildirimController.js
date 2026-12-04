const pool = require('../db');
const {
  createVisitorLead,
  createFeedback,
  appendFeedbackMessage,
  listFeedbacks,
  updateFeedbackStatus,
  sanitizeText,
} = require('../services/geriBildirimService');
const { createDeveloperDirectV2, listMyDeveloperFeedbacks } = require('../services/devDirectV2Service');
const { buildVisitorTitle } = require('../services/geriBildirimHelpers');
const { dispatchFounderAlert, fireFounderAlertAsync } = require('../services/founderInboxNotifyService');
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
    const ad = sanitizeText(req.body?.ziyaretci_ad);
    const firma = sanitizeText(req.body?.ziyaretci_firma) || null;
    fireFounderAlertAsync({
      channel: 'VITRIN',
      id: kayit.id,
      ref: kayit.referans_kodu,
      kategori: kayit.kategori,
      baslik: buildVisitorTitle(kayit.kategori, firma, ad),
      mesaj: sanitizeText(req.body?.mesaj),
      senderName: ad,
      senderCompany: firma,
      contact: sanitizeText(req.body?.ziyaretci_iletisim),
      senderRole: 'VISITOR',
      pagePath: '/',
      createdAt: kayit.olusturulma_tarihi,
    });
    return res.status(201).json({ message: 'Talebiniz alındı.', talep: kayit });
  } catch (err) {
    return next(err);
  }
};

const createDeveloperDirect = async (req, res, next) => {
  try {
    const kayit = await createDeveloperDirectV2(pool, req.user, {
      kategori: req.body?.kategori,
      baslik: req.body?.baslik,
      mesaj: req.body?.mesaj,
      sayfa_yolu: req.body?.sayfa_yolu,
      son_istek_id: req.body?.son_istek_id || req.requestId || null,
      aciliyet: req.body?.aciliyet,
      tani_paketi: req.body?.tani_paketi,
      ekran_goruntusu_data_url: req.body?.ekran_goruntusu_data_url,
    });
    const actorSnap = {
      userId: req.user?.user_id,
      orgId: req.user?.org_id,
      email: req.user?.email || '',
      role: req.user?.role || 'DRIVER',
      adSoyad: req.user?.ad_soyad || '',
    };
    setImmediate(async () => {
      const meta = await pool.query(
        'SELECT u.ad_soyad, o.unvan FROM users u LEFT JOIN organizations o ON o.org_id = u.org_id WHERE u.user_id = $1 LIMIT 1',
        [actorSnap.userId]
      ).catch(() => ({ rows: [] }));
      const row = meta.rows[0] || {};
      fireFounderAlertAsync({
        channel: 'DEV_DIRECT',
        id: kayit.id,
        ref: kayit.referans_kodu,
        kategori: kayit.kategori,
        baslik: kayit.baslik,
        mesaj: kayit.mesaj,
        aciliyet: kayit.aciliyet,
        son_istek_id: kayit.son_istek_id,
        hasScreenshot: kayit.ek_gorsel_var,
        senderName: row.ad_soyad || actorSnap.adSoyad || actorSnap.email,
        orgName: row.unvan || null,
        orgId: kayit.org_id,
        userId: kayit.user_id,
        contact: actorSnap.email,
        senderRole: actorSnap.role,
        pagePath: kayit.sayfa_yolu || '/app',
        createdAt: kayit.olusturulma_tarihi,
      });
    });
    return res.status(201).json({
      message: 'Bildiriminiz doğrudan TRUSS geliştirici ekibine iletildi.',
      bildirim: kayit,
    });
  } catch (err) {
    return next(err);
  }
};

const listMyDeveloperDirect = async (req, res, next) => {
  try {
    const kayitlar = await listMyDeveloperFeedbacks(pool, req.user, { limit: req.query?.limit });
    return res.status(200).json({ kayitlar });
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
    const { geri_bildirimler, acik_sayisi, toplam, limit, offset } = await listFeedbacks(pool, req.user, req.query);
    res.setHeader('X-Total-Count', String(toplam));
    return res.status(200).json({
      message: 'Geri bildirimler listelendi.',
      geri_bildirimler,
      acik_sayisi,
      toplam,
      limit,
      offset,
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

module.exports = { createVisitor, createDeveloperDirect, listMyDeveloperDirect, create, addMessage, list, updateStatus };
