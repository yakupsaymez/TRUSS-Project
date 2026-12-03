const pool = require('../db');
const crypto = require('node:crypto');
const AppError = require('../utils/AppError');
const { dispatchNotificationToUser } = require('./notificationService');

const WORKORDER_COLS = `is_emri_id, org_id, arac_id, acan_user_id, onaylayan_user_id, olusulan_bakim_id,
  baslik, aciklama, kategori, oncelik, durum, bildirilen_sayac, servis_adi, tahmini_maliyet,
  gerceklesen_maliyet, planlanan_tarih::text AS planlanan_tarih, red_iptal_nedeni,
  kapanis_tarihi, olusturma_tarihi, guncelleme_tarihi,
  kalemler, durum_gecmisi, parca_id, kaynak_belge_anahtari`;

const VALID_ITEM_TUR = new Set(['PARCA', 'ISCILIK', 'HARICI']);
const DOC_PREFIX_MAP = Object.freeze({
  MUAYENE: 'MUAYENE',
  MUA: 'MUAYENE',
  SIGORTA: 'SIGORTA',
  TRAFIK_SIGORTASI: 'SIGORTA',
  TRF: 'SIGORTA',
  KASKO: 'KASKO',
  KSK: 'KASKO',
});

const roundMoney = (val) => Math.round(Number(val) * 100) / 100;
const roundQty = (val) => Math.round(Number(val) * 1000) / 1000;

const normalizeItemId = (raw, idx) => {
  const s = String(raw ?? '').trim().slice(0, 64);
  return s || `KLM-${idx + 1}-${crypto.randomUUID().slice(0, 8)}`;
};

const normalizeWorkOrderItems = (rawItems, existingItems = [], canFinance = false) => {
  if (!Array.isArray(rawItems)) {
    throw new AppError(400, 'INVALID_ITEMS', 'İş emri kalemleri dizi formatında olmalıdır.');
  }
  if (rawItems.length > 100) {
    throw new AppError(400, 'TOO_MANY_ITEMS', 'Bir iş emrine en fazla 100 kalem eklenebilir.');
  }

  const prevById = new Map();
  for (const prev of Array.isArray(existingItems) ? existingItems : []) {
    const key = String(prev?.kalem_id || prev?.id || '').trim();
    if (key) prevById.set(key, prev);
  }

  return rawItems.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new AppError(400, 'INVALID_ITEM', `Kalem #${idx + 1} geçersiz nesne yapısında.`);
    }
    const kalemId = normalizeItemId(item.kalem_id ?? item.id, idx);
    const label = String(item.aciklama ?? item.ad ?? '').trim().slice(0, 160);
    if (label.length < 2) {
      throw new AppError(422, 'INVALID_ITEM_LABEL', `Kalem #${idx + 1} açıklaması en az 2 karakter olmalıdır.`);
    }
    const rawQty = Number(item.miktar ?? item.adet);
    if (!Number.isFinite(rawQty) || rawQty <= 0 || rawQty > 1000000) {
      throw new AppError(422, 'INVALID_ITEM_QTY', `Kalem #${idx + 1} miktarı 0'dan büyük olmalıdır.`);
    }
    const miktar = roundQty(rawQty);
    const rawTur = String(item.tur || 'PARCA').trim().toUpperCase();
    const tur = VALID_ITEM_TUR.has(rawTur) ? rawTur : 'PARCA';

    let birimFiyat = 0;
    if (canFinance) {
      const rawPrice = item.birim_fiyat === undefined || item.birim_fiyat === null || item.birim_fiyat === ''
        ? 0
        : Number(item.birim_fiyat);
      if (!Number.isFinite(rawPrice) || rawPrice < 0 || rawPrice > 999999999.99) {
        throw new AppError(422, 'INVALID_ITEM_PRICE', `Kalem #${idx + 1} birim fiyatı geçersiz.`);
      }
      birimFiyat = roundMoney(rawPrice);
    } else {
      const prev = prevById.get(kalemId);
      const prevPrice = Number(prev?.birim_fiyat);
      birimFiyat = Number.isFinite(prevPrice) && prevPrice >= 0 ? roundMoney(prevPrice) : 0;
    }

    const tutar = roundMoney(miktar * birimFiyat);
    return {
      kalem_id: kalemId,
      ad: label,
      aciklama: label,
      tur,
      miktar,
      birim_fiyat: birimFiyat,
      tutar,
    };
  });
};

const computeItemsTotal = (items) => {
  if (!Array.isArray(items) || items.length === 0) return 0;
  return roundMoney(
    items.reduce((sum, k) => {
      const line = k?.tutar !== undefined && k?.tutar !== null
        ? Number(k.tutar)
        : Number(k?.miktar || 0) * Number(k?.birim_fiyat || 0);
      return sum + (Number.isFinite(line) ? line : 0);
    }, 0)
  );
};

const maskWorkOrderRow = (row, canFinance) => {
  if (!row) return row;
  const rawKalemler = Array.isArray(row.kalemler) ? row.kalemler : [];
  const kalemler = rawKalemler.map((k) => {
    const qty = Number(k?.miktar ?? k?.adet ?? 1);
    const price = k?.birim_fiyat != null && Number.isFinite(Number(k.birim_fiyat)) ? roundMoney(k.birim_fiyat) : 0;
    const total = k?.tutar != null && Number.isFinite(Number(k.tutar)) ? roundMoney(k.tutar) : roundMoney(qty * price);
    const label = String(k?.aciklama ?? k?.ad ?? '').trim();
    return {
      kalem_id: k?.kalem_id || k?.id || null,
      ad: k?.ad || label,
      aciklama: label || k?.ad || '',
      tur: k?.tur || 'PARCA',
      miktar: Number.isFinite(qty) ? qty : 1,
      birim_fiyat: canFinance ? price : null,
      tutar: canFinance ? total : null,
    };
  });
  return {
    ...row,
    parca_id: row.parca_id != null ? Number(row.parca_id) : null,
    kaynak_belge_anahtari: row.kaynak_belge_anahtari || null,
    tahmini_maliyet: canFinance && row.tahmini_maliyet != null ? Number(row.tahmini_maliyet) : null,
    gerceklesen_maliyet: canFinance && row.gerceklesen_maliyet != null ? Number(row.gerceklesen_maliyet) : null,
    kalemler,
    durum_gecmisi: Array.isArray(row.durum_gecmisi) ? row.durum_gecmisi : [],
  };
};

const resolveActorNameTx = async (client, actor) => {
  if (actor?.ad_soyad && String(actor.ad_soyad).trim()) return String(actor.ad_soyad).trim();
  const uid = Number(actor?.user_id ?? actor?.userId);
  if (Number.isInteger(uid) && uid > 0) {
    const res = await client.query('SELECT ad_soyad FROM users WHERE user_id = $1 LIMIT 1', [uid]);
    if (res.rows[0]?.ad_soyad) return String(res.rows[0].ad_soyad).trim();
  }
  return actor?.email || 'Sistem';
};

const buildHistoryEntry = ({ durum, tarih = new Date().toISOString(), userId = null, adSoyad = null, aciklama = null }) => ({
  durum,
  tarih,
  user_id: userId != null ? Number(userId) : null,
  ad_soyad: adSoyad || null,
  aciklama: aciklama ? String(aciklama).trim().slice(0, 240) : null,
});

const normalizeBelgeAnahtari = (raw, expectedAracId) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const s = String(raw).trim().toUpperCase();
  const colonMatch = s.match(/^([A-Z_]+):(\d+)$/);
  const blgMatch = !colonMatch ? s.match(/^BLG-([A-Z_]+)-(\d+)$/) : null;
  const rawType = colonMatch ? colonMatch[1] : blgMatch ? blgMatch[1] : null;
  const rawId = colonMatch ? Number(colonMatch[2]) : blgMatch ? Number(blgMatch[2]) : null;
  const canonType = rawType ? DOC_PREFIX_MAP[rawType] : null;
  if (!canonType || !Number.isInteger(rawId) || rawId <= 0) {
    throw new AppError(400, 'INVALID_DOCUMENT_KEY', 'Geçersiz yasal vade referansı gönderildi (Muayene, Trafik Sigortası veya Kasko beklenir).');
  }
  if (Number(expectedAracId) !== rawId) {
    throw new AppError(422, 'DOCUMENT_VEHICLE_MISMATCH', 'Kaynak belge anahtarı seçilen araç ile eşleşmiyor.');
  }
  return `${canonType}:${rawId}`;
};

const assertOpenWorkOrderLocksTx = async (client, { orgId, aracId, parcaId, kaynakBelgeAnahtari }) => {
  if (parcaId != null) {
    const partRes = await client.query(
      `SELECT pt.parca_id FROM parca_takip pt
       INNER JOIN araclar a ON a.arac_id = pt.arac_id
       WHERE pt.parca_id = $1 AND pt.arac_id = $2 AND a.org_id = $3 LIMIT 1`,
      [parcaId, aracId, orgId]
    );
    if (partRes.rowCount === 0) {
      throw new AppError(404, 'PART_NOT_FOUND', 'Belirtilen parça bu araca veya organizasyona ait değil.');
    }
    const dupPart = await client.query(
      `SELECT is_emri_id, durum FROM is_emirleri
       WHERE org_id = $1 AND arac_id = $2 AND parca_id = $3 AND durum NOT IN ('tamamlandi', 'iptal')
       LIMIT 1`,
      [orgId, aracId, parcaId]
    );
    if (dupPart.rowCount > 0) {
      throw new AppError(409, 'OPEN_WORK_ORDER_EXISTS', 'Bu parça için zaten açık bir iş emri mevcut.', {
        existing_is_emri_id: dupPart.rows[0].is_emri_id,
        parca_id: parcaId,
      });
    }
  }

  if (kaynakBelgeAnahtari) {
    const dupDoc = await client.query(
      `SELECT is_emri_id, durum FROM is_emirleri
       WHERE org_id = $1 AND arac_id = $2 AND kaynak_belge_anahtari = $3 AND durum NOT IN ('tamamlandi', 'iptal')
       LIMIT 1`,
      [orgId, aracId, kaynakBelgeAnahtari]
    );
    if (dupDoc.rowCount > 0) {
      throw new AppError(409, 'OPEN_WORK_ORDER_EXISTS', 'Bu yasal belge vadesi için zaten açık bir iş emri mevcut.', {
        existing_is_emri_id: dupDoc.rows[0].is_emri_id,
        kaynak_belge_anahtari: kaynakBelgeAnahtari,
      });
    }
  }
};

const buildNotifyCtx = (wo, row, actor, plaka) => {
  if (!wo.acan_user_id || Number(wo.acan_user_id) === Number(actor.user_id)) return null;
  const ok = row.durum === 'tamamlandi';
  return {
    recipientUserId: wo.acan_user_id, org_id: row.org_id, arac_id: row.arac_id, is_emri_id: row.is_emri_id,
    durum: row.durum, seviye: ok ? 'bilgi' : 'uyari',
    baslik: `${plaka || `#${row.arac_id}`} iş emri ${ok ? 'tamamlandı' : 'iptal edildi'}`,
    mesaj: ok
      ? `"${row.baslik}" talebiniz bakım kaydına dönüştürülerek kapatıldı.`
      : `"${row.baslik}" talebiniz iptal edildi.${row.red_iptal_nedeni ? ` Neden: ${row.red_iptal_nedeni}` : ''}`,
  };
};

const notifyWorkOrderRequester = async (notifyCtx) => {
  if (!notifyCtx?.recipientUserId) return null;
  try {
    const res = await pool.query(
      `SELECT user_id, ad_soyad, email, telefon, role, yetkiler, org_id, email_bildirim_aktif, sms_bildirim_aktif, bildirim_tercihleri
       FROM users WHERE user_id = $1 AND aktif_mi = TRUE LIMIT 1`,
      [notifyCtx.recipientUserId]
    );
    if (res.rowCount === 0) return null;
    const recipient = res.rows[0];
    if (recipient.org_id && notifyCtx.org_id && Number(recipient.org_id) !== Number(notifyCtx.org_id)) return null;
    return await dispatchNotificationToUser(recipient, {
      org_id: notifyCtx.org_id, arac_id: notifyCtx.arac_id, kategori: 'sistem', seviye: notifyCtx.seviye,
      referans_anahtar: `is_emri:${notifyCtx.is_emri_id}:${notifyCtx.durum}`,
      baslik: notifyCtx.baslik, mesaj: notifyCtx.mesaj, link_url: '/app/is-emirleri',
    }, { skipEmail: true });
  } catch (err) {
    console.error('İş emri bildirimi hatası:', err);
    return null;
  }
};

module.exports = {
  WORKORDER_COLS,
  roundMoney,
  normalizeWorkOrderItems,
  computeItemsTotal,
  maskWorkOrderRow,
  resolveActorNameTx,
  buildHistoryEntry,
  normalizeBelgeAnahtari,
  assertOpenWorkOrderLocksTx,
  buildNotifyCtx,
  notifyWorkOrderRequester,
};
