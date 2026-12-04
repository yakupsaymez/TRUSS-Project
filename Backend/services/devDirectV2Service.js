const crypto = require('node:crypto');
const AppError = require('../utils/AppError');
const {
  APP_KATEGORILER, VALID_DURUMLAR, DEV_DIRECT_ROLE, DEV_DIRECT_PREFIX,
  MAX_MESSAGES_PER_THREAD, sanitizeText, assertActor, requireTextRange, formatRefCode,
} = require('./geriBildirimHelpers');
const { getFounderInboxItem } = require('./founderInboxService');

const VALID_ACILIYET = new Set(['SAHA_DURUSU', 'NORMAL_HATA', 'URUN_ONERISI']);
const MAX_SCREENSHOT_DATA_URL_LEN = 280_000;
const SCREENSHOT_DATA_URL_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const FOUNDER_ROW_LOCK_SQL = "(org_id IS NULL OR rol = 'DEV_DIRECT' OR baslik LIKE '[DEV_DIRECT]%')";

function validateScreenshotDataUrl(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || trimmed.length > MAX_SCREENSHOT_DATA_URL_LEN || !SCREENSHOT_DATA_URL_RE.test(trimmed)) {
    throw new AppError(422, 'INVALID_SCREENSHOT_PAYLOAD', 'Ekran görüntüsü yalnızca JPEG/PNG/WebP biçiminde ve en fazla 200 KB olabilir.');
  }
  return trimmed;
}

function resolveAciliyet(rawAciliyet, kategori) {
  if (rawAciliyet === undefined || rawAciliyet === null || String(rawAciliyet).trim() === '') {
    return kategori === 'HATA' ? 'NORMAL_HATA' : 'URUN_ONERISI';
  }
  const clean = sanitizeText(String(rawAciliyet)).toUpperCase();
  if (!VALID_ACILIYET.has(clean)) throw new AppError(422, 'INVALID_URGENCY', 'Aciliyet SAHA_DURUSU, NORMAL_HATA veya URUN_ONERISI olmalıdır.');
  return clean;
}

function sanitizeDiagEnvelope(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const str120 = (v) => { const c = sanitizeText(typeof v === 'string' ? v : ''); return c ? c.slice(0, 120) : null; };
  const rawCnt = src.kuyruk_adedi ?? src.outboxCount;
  const cnt = rawCnt !== undefined && rawCnt !== null && rawCnt !== '' && typeof rawCnt !== 'boolean' ? Number(rawCnt) : NaN;
  const rawOn = src.cevrimici_mi ?? src.online;
  return {
    sayfa_yolu: str120(src.sayfa_yolu ?? src.pagePath),
    son_istek_id: str120(src.son_istek_id ?? src.lastRequestId),
    uygulama_surumu: str120(src.uygulama_surumu ?? src.appVersion),
    kuyruk_adedi: Number.isFinite(cnt) ? Math.max(0, Math.trunc(cnt)) : 0,
    gorunum_boyutu: str120(src.gorunum_boyutu ?? src.viewport),
    cevrimici_mi: typeof rawOn === 'boolean' ? rawOn : true,
  };
}

function extractThreadMeta(mesajlar, fallbackKategori) {
  const list = Array.isArray(mesajlar) ? mesajlar : [];
  const meta = list.find((m) => m && m.tur === 'DEV_META') || null;
  const hasImg = list.some((m) => Boolean(m && (m.ekran_goruntusu_data_url || m.ek_gorsel_var)));
  const aciliyet = meta?.aciliyet && VALID_ACILIYET.has(meta.aciliyet) ? meta.aciliyet : (fallbackKategori === 'HATA' ? 'NORMAL_HATA' : 'URUN_ONERISI');
  return { meta, hasImg, aciliyet, taniPaketi: meta?.tani_paketi ? sanitizeDiagEnvelope(meta.tani_paketi) : null };
}

function stripScreenshotsFromMessages(mesajlar) {
  return (Array.isArray(mesajlar) ? mesajlar : []).map((m) => {
    if (!m || typeof m !== 'object' || !m.ekran_goruntusu_data_url) return m;
    const { ekran_goruntusu_data_url: _omit, ...rest } = m;
    return { ...rest, ek_gorsel_var: true };
  });
}

function stripItemScreenshots(item) {
  if (!item) return item;
  const { hasImg, aciliyet, taniPaketi } = extractThreadMeta(item.mesajlar, item.kategori);
  return { ...item, aciliyet: item.channel === 'VITRIN' ? null : aciliyet, tani_paketi: taniPaketi, ek_gorsel_var: hasImg, mesajlar: stripScreenshotsFromMessages(item.mesajlar) };
}

function enrichItemDetail(item) {
  if (!item) return item;
  const { meta, hasImg, aciliyet, taniPaketi } = extractThreadMeta(item.mesajlar, item.kategori);
  const validShot = meta?.ekran_goruntusu_data_url && SCREENSHOT_DATA_URL_RE.test(meta.ekran_goruntusu_data_url) ? meta.ekran_goruntusu_data_url : null;
  return { ...item, aciliyet: item.channel === 'VITRIN' ? null : aciliyet, tani_paketi: taniPaketi, ek_gorsel_var: hasImg, ekran_goruntusu_data_url: validShot };
}

async function createDeveloperDirectV2(db, actor, input = {}) {
  assertActor(actor);
  const orgId = Number(actor?.org_id ?? actor?.orgId);
  const userId = Number(actor?.user_id ?? actor?.userId ?? actor?.id);
  if (!Number.isInteger(orgId) || orgId <= 0) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  const kategori = sanitizeText(input.kategori).toUpperCase();
  if (!APP_KATEGORILER.includes(kategori)) throw new AppError(400, 'INVALID_CATEGORY', 'Talep kategorisi Hata Bildirimi, Öneri veya Destek olmalıdır.');
  const rawTitle = sanitizeText(input.baslik).replace(/^\[DEV_DIRECT\]\s*/i, '').trim();
  const cleanBaslik = requireTextRange(rawTitle, 3, 120, 'INVALID_TITLE', 'Başlık 3 ile 120 karakter arasında olmalıdır.');
  const baslik = `${DEV_DIRECT_PREFIX}${cleanBaslik}`.slice(0, 140);
  const cleanMesaj = requireTextRange(input.mesaj, 10, 2000, 'INVALID_MESSAGE', 'Mesaj 10 ile 2000 karakter arasında olmalıdır.');
  const sayfaYolu = sanitizeText(input.sayfa_yolu).slice(0, 160) || null;
  const sonIstekId = sanitizeText(input.son_istek_id).slice(0, 64) || null;
  const aciliyet = resolveAciliyet(input.aciliyet, kategori);
  const cleanScreenshot = validateScreenshotDataUrl(input.ekran_goruntusu_data_url);
  const rawDiag = input.tani_paketi && typeof input.tani_paketi === 'object' ? input.tani_paketi : {};
  const taniPaketi = sanitizeDiagEnvelope({ ...rawDiag, sayfa_yolu: rawDiag.sayfa_yolu ?? sayfaYolu, son_istek_id: rawDiag.son_istek_id ?? sonIstekId });
  const actorName = sanitizeText(actor.ad_soyad || actor.email || 'Kullanıcı').slice(0, 100) || 'Kullanıcı';
  const initialMeta = {
    id: 'meta-1', tur: 'DEV_META', gonderen_tip: 'KULLANICI', gonderen_ad: actorName,
    metin: cleanMesaj, aciliyet, tani_paketi: taniPaketi,
    ...(cleanScreenshot ? { ekran_goruntusu_data_url: cleanScreenshot } : {}),
    tarih: new Date().toISOString(),
  };

  const insertOut = await db.query(
    `INSERT INTO geri_bildirimler (org_id, user_id, rol, kategori, baslik, mesaj, sayfa_yolu, son_istek_id, ziyaretci_ad, ziyaretci_firma, ziyaretci_iletisim, mesajlar)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, NULL, NULL, $9::jsonb)
     RETURNING id, org_id, user_id, rol, kategori, baslik, mesaj, sayfa_yolu, son_istek_id, durum, olusturulma_tarihi`,
    [orgId, userId, DEV_DIRECT_ROLE, kategori, baslik, cleanMesaj, sayfaYolu, sonIstekId, JSON.stringify([initialMeta])]
  );
  const row = insertOut.rows[0];
  return { ...row, referans_kodu: formatRefCode(row.id), aciliyet, tani_paketi: taniPaketi, ek_gorsel_var: Boolean(cleanScreenshot) };
}

async function listMyDeveloperFeedbacks(db, actor, { limit = 20 } = {}) {
  assertActor(actor);
  const orgId = Number(actor?.org_id ?? actor?.orgId);
  const userId = Number(actor?.user_id ?? actor?.userId ?? actor?.id);
  if (!Number.isInteger(orgId) || orgId <= 0) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  const parsedLim = Number(limit);
  const safeLimit = Number.isInteger(parsedLim) ? Math.min(50, Math.max(1, parsedLim)) : 20;
  const listOut = await db.query(
    `SELECT gb.id, gb.org_id, gb.user_id, gb.rol, gb.kategori, gb.baslik, gb.mesaj,
            gb.sayfa_yolu, gb.son_istek_id, gb.durum, gb.yonetici_notu, gb.mesajlar,
            gb.olusturulma_tarihi, gb.guncellenme_tarihi
     FROM geri_bildirimler gb
     WHERE gb.org_id = $1 AND gb.user_id = $2 AND (gb.rol = 'DEV_DIRECT' OR gb.baslik LIKE '[DEV_DIRECT]%')
     ORDER BY gb.olusturulma_tarihi DESC, gb.id DESC LIMIT $3`,
    [orgId, userId, safeLimit]
  );
  return listOut.rows.map((row) => {
    const { hasImg, aciliyet, taniPaketi } = extractThreadMeta(row.mesajlar, row.kategori);
    return {
      id: row.id, referans_kodu: formatRefCode(row.id), kategori: row.kategori, baslik: row.baslik, mesaj: row.mesaj,
      sayfa_yolu: row.sayfa_yolu, son_istek_id: row.son_istek_id, durum: row.durum, yonetici_notu: row.yonetici_notu || null,
      aciliyet, tani_paketi: taniPaketi, ek_gorsel_var: hasImg, mesajlar: stripScreenshotsFromMessages(row.mesajlar),
      olusturulma_tarihi: row.olusturulma_tarihi, guncellenme_tarihi: row.guncellenme_tarihi,
    };
  });
}

async function replyToFounderInboxItem(db, id, { metin, durum, yonetici_notu } = {}) {
  const parsedId = Number(id);
  if (!Number.isInteger(parsedId) || parsedId <= 0) throw new AppError(400, 'INVALID_FEEDBACK_ID', 'Geçersiz kayıt kimliği.');
  const cleanMetin = requireTextRange(metin, 2, 1500, 'INVALID_REPLY_MESSAGE', 'Yanıt metni 2 ile 1500 karakter arasında olmalıdır.');
  const nextDurum = durum !== undefined && durum !== null && String(durum).trim() !== '' ? sanitizeText(String(durum)).toUpperCase() : 'INCELENIYOR';
  if (!VALID_DURUMLAR.includes(nextDurum)) throw new AppError(400, 'INVALID_STATUS', 'Durum ACIK, INCELENIYOR veya COZULDU olmalıdır.');
  const hasNote = yonetici_notu !== undefined;
  let noteVal = hasNote && yonetici_notu !== null ? sanitizeText(String(yonetici_notu)) : null;
  if (noteVal && noteVal.length > 500) throw new AppError(422, 'INVALID_NOTE', 'Geliştirici notu en fazla 500 karakter olabilir.');
  if (!noteVal) noteVal = null;

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const lockOut = await client.query(`SELECT id, org_id, user_id, mesajlar FROM geri_bildirimler WHERE id = $1 AND ${FOUNDER_ROW_LOCK_SQL} FOR UPDATE`, [parsedId]);
    if (lockOut.rowCount === 0) throw new AppError(404, 'FOUNDER_ITEM_NOT_FOUND', 'Geliştirici gelen kutusu kaydı bulunamadı.');
    const row = lockOut.rows[0];
    const current = Array.isArray(row.mesajlar) ? row.mesajlar : [];
    if (current.length >= MAX_MESSAGES_PER_THREAD) throw new AppError(422, 'MESSAGE_LIMIT_REACHED', 'Mesaj sınırı (30) aşıldı.');
    const replyId = `fnd_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const replyEntry = { id: replyId, tur: 'FOUNDER_REPLY', gonderen_tip: 'FOUNDER', gonderen_ad: 'TRUSS Ürün ve Mühendislik Ekibi', metin: cleanMetin, tarih: new Date().toISOString() };
    await client.query(
      `UPDATE geri_bildirimler SET mesajlar = $2::jsonb, durum = $3, yonetici_notu = CASE WHEN $5::boolean THEN $4 ELSE yonetici_notu END, guncellenme_tarihi = NOW() WHERE id = $1 AND ${FOUNDER_ROW_LOCK_SQL}`,
      [parsedId, JSON.stringify([...current, replyEntry]), nextDurum, noteVal, hasNote]
    );
    let notifiedUser = false;
    if (row.user_id) {
      const usr = (await client.query('SELECT user_id, org_id, email, aktif_mi FROM users WHERE user_id = $1 LIMIT 1', [row.user_id])).rows[0];
      if (usr && usr.aktif_mi === true && !String(usr.email || '').toLowerCase().endsWith('@anon.truss.local')) {
        const bellOut = await client.query(
          `INSERT INTO bildirim_olaylari (org_id, user_id, arac_id, kategori, seviye, referans_anahtar, baslik, mesaj, link_url, meta_json)
           VALUES ($1, $2, NULL, 'sistem', 'bilgi', $3, 'Geliştirici Ekibi Bildiriminizi Yanıtladı', $4, '/app', $5::jsonb)
           ON CONFLICT (user_id, kategori, referans_anahtar) DO NOTHING`,
          [row.org_id ?? usr.org_id ?? null, usr.user_id, `dev_reply:${row.id}:${replyId}`.slice(0, 120), cleanMetin.slice(0, 240), JSON.stringify({ geri_bildirim_id: row.id, referans_kodu: formatRefCode(row.id) })]
        );
        notifiedUser = bellOut.rowCount > 0;
      }
    }
    const updatedItem = enrichItemDetail(await getFounderInboxItem(client, parsedId));
    await client.query('COMMIT');
    return { ...updatedItem, notified_user: notifiedUser, son_yanit: replyEntry };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  VALID_ACILIYET, MAX_SCREENSHOT_DATA_URL_LEN, SCREENSHOT_DATA_URL_RE, sanitizeDiagEnvelope, validateScreenshotDataUrl,
  stripItemScreenshots, enrichItemDetail, createDeveloperDirectV2, listMyDeveloperFeedbacks, replyToFounderInboxItem,
};
