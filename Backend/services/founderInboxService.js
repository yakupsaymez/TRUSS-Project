const AppError = require('../utils/AppError');
const { VALID_KATEGORILER, VALID_DURUMLAR, sanitizeText, formatRefCode } = require('./geriBildirimHelpers');
const { extractReplyToEmail } = require('./founderInboxNotifyService');

const FOUNDER_BOUNDARY_SQL = "(gb.org_id IS NULL OR gb.rol = 'DEV_DIRECT' OR gb.baslik LIKE '[DEV_DIRECT]%')";
const FOUNDER_UPDATE_BOUNDARY_SQL = "(org_id IS NULL OR rol = 'DEV_DIRECT' OR baslik LIKE '[DEV_DIRECT]%')";
const VALID_CHANNELS = Object.freeze(['ALL', 'VITRIN', 'DEV_DIRECT']);

function mapFounderItem(row) {
  if (!row) return null;
  const isVitrin = row.org_id === null || row.org_id === undefined;
  const channel = isVitrin ? 'VITRIN' : 'DEV_DIRECT';
  const senderName = isVitrin ? (row.ziyaretci_ad || 'Ziyaretçi') : (row.user_ad_soyad || 'Kullanıcı');
  const senderOrg = isVitrin ? (row.ziyaretci_firma || 'Vitrin Ziyaretçisi') : (row.org_unvan || `Org #${row.org_id}`);
  const senderContact = isVitrin ? (row.ziyaretci_iletisim || '') : (row.user_email || row.user_telefon || '');
  const replyEmail = extractReplyToEmail(senderContact) || null;

  return {
    id: row.id,
    ref: formatRefCode(row.id),
    channel,
    kategori: row.kategori,
    durum: row.durum,
    baslik: row.baslik,
    mesaj: row.mesaj,
    sayfa_yolu: row.sayfa_yolu || '/',
    son_istek_id: row.son_istek_id || null,
    yonetici_notu: row.yonetici_notu || null,
    olusturulma_tarihi: row.olusturulma_tarihi,
    guncellenme_tarihi: row.guncellenme_tarihi,
    org_id: row.org_id ?? null,
    org_unvan: row.org_unvan || null,
    user_id: row.user_id ?? null,
    user_ad_soyad: row.user_ad_soyad || null,
    user_email: row.user_email || null,
    user_telefon: row.user_telefon || null,
    rol: row.rol,
    ziyaretci_ad: row.ziyaretci_ad || null,
    ziyaretci_firma: row.ziyaretci_firma || null,
    ziyaretci_iletisim: row.ziyaretci_iletisim || null,
    sender_name: senderName,
    sender_org: senderOrg,
    sender_contact: senderContact || null,
    reply_email: replyEmail,
    mesajlar: Array.isArray(row.mesajlar) ? row.mesajlar : [],
  };
}

async function getFounderInboxSummary(client) {
  const out = await client.query(
    `SELECT
       COUNT(*)::int AS toplam,
       COUNT(*) FILTER (WHERE gb.durum <> 'COZULDU')::int AS acik_toplam,
       COUNT(*) FILTER (WHERE gb.durum = 'ACIK')::int AS acik,
       COUNT(*) FILTER (WHERE gb.durum = 'INCELENIYOR')::int AS inceleniyor,
       COUNT(*) FILTER (WHERE gb.durum = 'COZULDU')::int AS cozuldu,
       COUNT(*) FILTER (WHERE gb.org_id IS NULL)::int AS vitrin_lead,
       COUNT(*) FILTER (WHERE gb.org_id IS NULL AND gb.durum <> 'COZULDU')::int AS vitrin_acik,
       COUNT(*) FILTER (WHERE gb.org_id IS NOT NULL)::int AS dev_direct,
       COUNT(*) FILTER (WHERE gb.org_id IS NOT NULL AND gb.durum <> 'COZULDU')::int AS dev_direct_acik
     FROM geri_bildirimler gb
     WHERE ${FOUNDER_BOUNDARY_SQL}`
  );
  return out.rows[0] || {
    toplam: 0, acik_toplam: 0, acik: 0, inceleniyor: 0, cozuldu: 0,
    vitrin_lead: 0, vitrin_acik: 0, dev_direct: 0, dev_direct_acik: 0,
  };
}

async function listFounderInboxItems(client, filters = {}) {
  const conditions = [FOUNDER_BOUNDARY_SQL];
  const params = [];

  const channel = sanitizeText(filters.channel || 'ALL').toUpperCase();
  if (!VALID_CHANNELS.includes(channel)) {
    throw new AppError(400, 'INVALID_CHANNEL', 'Kanal ALL, VITRIN veya DEV_DIRECT olmalıdır.');
  }
  if (channel === 'VITRIN') conditions.push('gb.org_id IS NULL');
  else if (channel === 'DEV_DIRECT') conditions.push('gb.org_id IS NOT NULL');

  const status = sanitizeText(filters.status || 'ALL').toUpperCase();
  if (status && status !== 'ALL') {
    if (status === 'OPEN') {
      conditions.push("gb.durum <> 'COZULDU'");
    } else if (VALID_DURUMLAR.includes(status)) {
      params.push(status);
      conditions.push(`gb.durum = $${params.length}`);
    } else {
      throw new AppError(400, 'INVALID_STATUS', 'Geçersiz durum filtresi.');
    }
  }

  const kategori = sanitizeText(filters.kategori || 'ALL').toUpperCase();
  if (kategori && kategori !== 'ALL') {
    if (!VALID_KATEGORILER.includes(kategori)) {
      throw new AppError(400, 'INVALID_CATEGORY', 'Geçersiz kategori filtresi.');
    }
    params.push(kategori);
    conditions.push(`gb.kategori = $${params.length}`);
  }

  const rawLimit = filters.limit === undefined ? 50 : Number(filters.limit);
  const limit = Number.isInteger(rawLimit) ? Math.min(200, Math.max(1, rawLimit)) : 50;
  const rawOffset = filters.offset === undefined ? 0 : Number(filters.offset);
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

  const whereSql = `WHERE ${conditions.join(' AND ')}`;
  const countParams = [...params];
  params.push(limit, offset);

  const [listOut, countOut] = await Promise.all([
    client.query(
      `SELECT gb.*, o.unvan AS org_unvan, u.ad_soyad AS user_ad_soyad, u.email AS user_email, u.telefon AS user_telefon
       FROM geri_bildirimler gb
       LEFT JOIN organizations o ON o.org_id = gb.org_id
       LEFT JOIN users u ON u.user_id = gb.user_id
       ${whereSql}
       ORDER BY CASE WHEN gb.durum = 'ACIK' THEN 0 WHEN gb.durum = 'INCELENIYOR' THEN 1 ELSE 2 END,
                gb.olusturulma_tarihi DESC, gb.id DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    ),
    client.query(`SELECT COUNT(*)::int AS total FROM geri_bildirimler gb ${whereSql}`, countParams),
  ]);

  return {
    items: listOut.rows.map(mapFounderItem),
    total: countOut.rows[0]?.total ?? 0,
    limit,
    offset,
  };
}

async function getFounderInboxItem(client, id) {
  const parsedId = Number(id);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    throw new AppError(400, 'INVALID_FEEDBACK_ID', 'Geçersiz kayıt kimliği.');
  }
  const out = await client.query(
    `SELECT gb.*, o.unvan AS org_unvan, u.ad_soyad AS user_ad_soyad, u.email AS user_email, u.telefon AS user_telefon
     FROM geri_bildirimler gb
     LEFT JOIN organizations o ON o.org_id = gb.org_id
     LEFT JOIN users u ON u.user_id = gb.user_id
     WHERE gb.id = $1 AND ${FOUNDER_BOUNDARY_SQL}
     LIMIT 1`,
    [parsedId]
  );
  if (out.rowCount === 0) {
    throw new AppError(404, 'FOUNDER_ITEM_NOT_FOUND', 'Geliştirici gelen kutusu kaydı bulunamadı.');
  }
  return mapFounderItem(out.rows[0]);
}

async function updateFounderInboxItem(client, id, input = {}) {
  const parsedId = Number(id);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    throw new AppError(400, 'INVALID_FEEDBACK_ID', 'Geçersiz kayıt kimliği.');
  }
  const durum = sanitizeText(input.durum).toUpperCase();
  if (!VALID_DURUMLAR.includes(durum)) {
    throw new AppError(400, 'INVALID_STATUS', 'Durum ACIK, INCELENIYOR veya COZULDU olmalıdır.');
  }
  const hasNote = input.yonetici_notu !== undefined;
  let noteVal = null;
  if (hasNote && input.yonetici_notu !== null) {
    noteVal = sanitizeText(String(input.yonetici_notu));
    if (noteVal.length > 500) {
      throw new AppError(422, 'INVALID_NOTE', 'Geliştirici notu en fazla 500 karakter olabilir.');
    }
    if (noteVal.length === 0) noteVal = null;
  }

  const updOut = await client.query(
    `UPDATE geri_bildirimler
     SET durum = $2,
         yonetici_notu = CASE WHEN $4::boolean THEN $3 ELSE yonetici_notu END,
         guncellenme_tarihi = NOW()
     WHERE id = $1 AND ${FOUNDER_UPDATE_BOUNDARY_SQL}
     RETURNING id`,
    [parsedId, durum, noteVal, hasNote]
  );
  if (updOut.rowCount === 0) {
    throw new AppError(404, 'FOUNDER_ITEM_NOT_FOUND', 'Geliştirici gelen kutusu kaydı bulunamadı.');
  }
  return getFounderInboxItem(client, parsedId);
}

module.exports = {
  FOUNDER_BOUNDARY_SQL,
  getFounderInboxSummary,
  listFounderInboxItems,
  getFounderInboxItem,
  updateFounderInboxItem,
};
