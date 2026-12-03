const AppError = require('../utils/AppError');
const {
  APP_KATEGORILER, VISITOR_KATEGORILER, VALID_KATEGORILER, VALID_DURUMLAR, VALID_KAYNAKLAR,
  DEV_DIRECT_ROLE, DEV_DIRECT_PREFIX, MAX_MESSAGES_PER_THREAD, sanitizeText, assertActor, requireTextRange,
  buildVisitorTitle, buildChatMessage, formatRefCode, buildListRbac,
} = require('./geriBildirimHelpers');

async function createVisitorLead(db, input = {}) {
  if (sanitizeText(input.website).length > 0) {
    throw new AppError(422, 'SPAM_REJECTED', 'İstek güvenlik doğrulamasından geçemedi.');
  }
  const elapsedMs = Number(input.elapsed_ms);
  if (!Number.isFinite(elapsedMs) || elapsedMs < 2500) {
    throw new AppError(422, 'FORM_TOO_FAST', 'Form çok hızlı gönderildi. Lütfen bilgilerinizi kontrol edip tekrar deneyin.');
  }
  const kategori = sanitizeText(input.kategori || 'DEMO').toUpperCase();
  if (!VISITOR_KATEGORILER.includes(kategori)) {
    throw new AppError(400, 'INVALID_CATEGORY', 'Talep kategorisi Demo, İletişim, Destek, Hata Bildirimi veya Öneri olmalıdır.');
  }
  const ziyaretciAd = requireTextRange(input.ziyaretci_ad, 2, 100, 'INVALID_VISITOR_NAME', 'Ad soyad 2 ile 100 karakter arasında olmalıdır.');
  const ziyaretciFirma = sanitizeText(input.ziyaretci_firma).slice(0, 120) || null;
  const ziyaretciIletisim = requireTextRange(input.ziyaretci_iletisim, 3, 140, 'INVALID_VISITOR_CONTACT', 'İletişim bilgisi 3 ile 140 karakter arasında olmalıdır.');
  const mesaj = requireTextRange(input.mesaj, 10, 2000, 'INVALID_MESSAGE', 'Mesaj 10 ile 2000 karakter arasında olmalıdır.');

  const baslik = buildVisitorTitle(kategori, ziyaretciFirma, ziyaretciAd);
  const initialMsg = buildChatMessage({ gonderen_tip: 'USER', gonderen_ad: ziyaretciAd, metin: mesaj });
  const res = await db.query(
    `INSERT INTO geri_bildirimler (
       org_id, user_id, rol, kategori, baslik, mesaj, sayfa_yolu,
       ziyaretci_ad, ziyaretci_firma, ziyaretci_iletisim, mesajlar
     ) VALUES (NULL, NULL, 'VISITOR', $1, $2, $3, '/', $4, $5, $6, $7::jsonb)
     RETURNING id, kategori, durum, olusturulma_tarihi`,
    [kategori, baslik, mesaj, ziyaretciAd, ziyaretciFirma, ziyaretciIletisim, JSON.stringify([initialMsg])]
  );
  const row = res.rows[0];
  return { ...row, referans_kodu: formatRefCode(row.id) };
}

async function createDeveloperDirectFeedback(client, actor, input = {}) {
  assertActor(actor);
  const orgId = Number(actor?.org_id ?? actor?.orgId);
  const userId = Number(actor?.user_id ?? actor?.userId ?? actor?.id);
  if (!Number.isInteger(orgId) || orgId <= 0) {
    throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  }
  const kategori = sanitizeText(input.kategori).toUpperCase();
  if (!APP_KATEGORILER.includes(kategori)) {
    throw new AppError(400, 'INVALID_CATEGORY', 'Talep kategorisi Hata Bildirimi, Öneri veya Destek olmalıdır.');
  }
  const rawTitle = sanitizeText(input.baslik).replace(/^\[DEV_DIRECT\]\s*/i, '').trim();
  const cleanBaslik = requireTextRange(rawTitle, 3, 125, 'INVALID_TITLE', 'Başlık 3 ile 125 karakter arasında olmalıdır.');
  const baslik = `${DEV_DIRECT_PREFIX}${cleanBaslik}`.slice(0, 140);
  const mesaj = requireTextRange(input.mesaj, 10, 2000, 'INVALID_MESSAGE', 'Mesaj 10 ile 2000 karakter arasında olmalıdır.');
  const sayfaYolu = sanitizeText(input.sayfa_yolu).slice(0, 160) || null;
  const sonIstekId = sanitizeText(input.son_istek_id).slice(0, 64) || null;
  const initialMsg = buildChatMessage({ gonderen_tip: 'USER', gonderen_ad: actor.ad_soyad || actor.email || 'Kullanıcı', metin: mesaj });

  const res = await client.query(
    `INSERT INTO geri_bildirimler (
       org_id, user_id, rol, kategori, baslik, mesaj, sayfa_yolu, son_istek_id,
       ziyaretci_ad, ziyaretci_firma, ziyaretci_iletisim, mesajlar
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, NULL, NULL, $9::jsonb)
     RETURNING id, org_id, user_id, rol, kategori, baslik, mesaj, sayfa_yolu, son_istek_id, durum, olusturulma_tarihi`,
    [orgId, userId, DEV_DIRECT_ROLE, kategori, baslik, mesaj, sayfaYolu, sonIstekId, JSON.stringify([initialMsg])]
  );
  const row = res.rows[0];
  return { ...row, referans_kodu: formatRefCode(row.id) };
}

async function createFeedback(db, actor, input = {}) {
  assertActor(actor);
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  const kategori = sanitizeText(input.kategori).toUpperCase();
  if (!APP_KATEGORILER.includes(kategori)) {
    throw new AppError(400, 'INVALID_CATEGORY', 'Talep kategorisi Hata Bildirimi, Öneri veya Destek olmalıdır.');
  }
  const baslik = requireTextRange(input.baslik, 3, 140, 'INVALID_TITLE', 'Başlık 3 ile 140 karakter arasında olmalıdır.');
  const mesaj = requireTextRange(input.mesaj, 10, 2000, 'INVALID_MESSAGE', 'Mesaj 10 ile 2000 karakter arasında olmalıdır.');
  const sayfaYolu = sanitizeText(input.sayfa_yolu).slice(0, 160) || null;
  const sonIstekId = sanitizeText(input.son_istek_id).slice(0, 64) || null;
  const initialMsg = buildChatMessage({ gonderen_tip: 'USER', gonderen_ad: actor.ad_soyad || actor.email || 'Kullanıcı', metin: mesaj });

  const res = await db.query(
    `INSERT INTO geri_bildirimler (org_id, user_id, rol, kategori, baslik, mesaj, sayfa_yolu, son_istek_id, mesajlar)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING *`,
    [actor.org_id, actor.user_id, String(actor.role).slice(0, 32), kategori, baslik, mesaj, sayfaYolu, sonIstekId, JSON.stringify([initialMsg])]
  );
  return res.rows[0];
}

async function appendFeedbackMessage(db, actor, feedbackId, input = {}) {
  assertActor(actor);
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  const id = Number(feedbackId);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, 'INVALID_FEEDBACK_ID', 'Geçersiz geri bildirim kimliği.');
  const metin = requireTextRange(input.metin ?? input.mesaj, 1, 2000, 'INVALID_MESSAGE', 'Mesaj 1 ile 2000 karakter arasında olmalıdır.');

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const lockRes = await client.query(
      `SELECT id, org_id, user_id, mesajlar FROM geri_bildirimler
       WHERE id = $1 AND org_id = $2 AND rol <> 'DEV_DIRECT' AND baslik NOT LIKE '[DEV_DIRECT]%' FOR UPDATE`,
      [id, actor.org_id]
    );
    if (lockRes.rowCount === 0) throw new AppError(404, 'FEEDBACK_NOT_FOUND', 'Geri bildirim kaydı bulunamadı.');
    const row = lockRes.rows[0];
    const isAdmin = actor.role === 'SYSTEM_ADMIN';
    if (!isAdmin && Number(row.user_id) !== Number(actor.user_id)) {
      throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu talebe mesaj ekleme yetkiniz yok.');
    }
    const current = Array.isArray(row.mesajlar) ? row.mesajlar : [];
    if (current.length >= MAX_MESSAGES_PER_THREAD) {
      throw new AppError(422, 'MESSAGE_LIMIT_REACHED', `Bir talepte en fazla ${MAX_MESSAGES_PER_THREAD} mesaj bulunabilir.`);
    }
    const nextMsg = buildChatMessage({
      gonderen_tip: isAdmin ? 'ADMIN' : 'USER',
      gonderen_ad: isAdmin ? (actor.ad_soyad || 'TRUSS Destek') : (actor.ad_soyad || actor.email || 'Kullanıcı'),
      metin,
    });
    const updRes = await client.query(
      `UPDATE geri_bildirimler SET mesajlar = $3::jsonb, guncellenme_tarihi = NOW()
       WHERE id = $1 AND org_id = $2 AND rol <> 'DEV_DIRECT' AND baslik NOT LIKE '[DEV_DIRECT]%'
       RETURNING id, mesaj, mesajlar, guncellenme_tarihi`,
      [id, actor.org_id, JSON.stringify([...current, nextMsg])]
    );
    await client.query('COMMIT');
    return updRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null);
    throw err;
  } finally {
    client.release();
  }
}

async function listFeedbacks(db, actor, query = {}) {
  assertActor(actor);
  const rbac = buildListRbac(actor);
  const conditions = [...rbac.conditions];
  const params = [...rbac.params];

  const durum = sanitizeText(query.durum).toUpperCase();
  if (durum) {
    if (!VALID_DURUMLAR.includes(durum)) throw new AppError(400, 'INVALID_STATUS', 'Geçersiz durum filtresi.');
    params.push(durum);
    conditions.push(`gb.durum = $${params.length}`);
  }
  const kategori = sanitizeText(query.kategori).toUpperCase();
  if (kategori) {
    if (!VALID_KATEGORILER.includes(kategori)) throw new AppError(400, 'INVALID_CATEGORY', 'Geçersiz kategori filtresi.');
    params.push(kategori);
    conditions.push(`gb.kategori = $${params.length}`);
  }
  const kaynak = sanitizeText(query.kaynak).toUpperCase();
  if (kaynak) {
    if (!VALID_KAYNAKLAR.includes(kaynak)) throw new AppError(400, 'INVALID_SOURCE', 'Geçersiz kaynak filtresi.');
    conditions.push(kaynak === 'VITRIN' ? 'gb.user_id IS NULL' : 'gb.user_id IS NOT NULL');
  }
  const arama = sanitizeText(query.arama);
  if (arama) {
    params.push(`%${arama.slice(0, 100)}%`);
    const p = `$${params.length}`;
    conditions.push(`(gb.baslik ILIKE ${p} OR gb.mesaj ILIKE ${p} OR COALESCE(gb.ziyaretci_ad,'') ILIKE ${p} OR COALESCE(gb.ziyaretci_firma,'') ILIKE ${p} OR COALESCE(u.ad_soyad,'') ILIKE ${p} OR COALESCE(o.unvan,'') ILIKE ${p})`);
  }

  let limit = 100;
  if (query.limit !== undefined && query.limit !== null && query.limit !== '') {
    const parsedLimit = Number(query.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 200) {
      throw new AppError(400, 'INVALID_PAGINATION', 'Sayfa sınırı 1 ile 200 arasında tam sayı olmalıdır.');
    }
    limit = parsedLimit;
  }
  let offset = 0;
  if (query.offset !== undefined && query.offset !== null && query.offset !== '') {
    const parsedOffset = Number(query.offset);
    if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
      throw new AppError(400, 'INVALID_PAGINATION', 'Başlangıç kaydı 0 veya pozitif tam sayı olmalıdır.');
    }
    offset = parsedOffset;
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const openWhere = rbac.conditions.length > 0 ? `WHERE ${rbac.conditions.join(' AND ')} AND gb.durum = 'ACIK'` : `WHERE gb.durum = 'ACIK'`;

  const [listRes, totalRes, countRes] = await Promise.all([
    db.query(
      `SELECT gb.*, u.ad_soyad, u.email, o.unvan AS org_ad
       FROM geri_bildirimler gb
       LEFT JOIN users u ON u.user_id = gb.user_id
       LEFT JOIN organizations o ON o.org_id = gb.org_id
       ${whereClause} ORDER BY gb.guncellenme_tarihi DESC, gb.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    ),
    db.query(
      `SELECT COUNT(*)::int AS toplam
       FROM geri_bildirimler gb
       LEFT JOIN users u ON u.user_id = gb.user_id
       LEFT JOIN organizations o ON o.org_id = gb.org_id
       ${whereClause}`,
      params
    ),
    db.query(`SELECT COUNT(*)::int AS acik_sayisi FROM geri_bildirimler gb ${openWhere}`, rbac.params),
  ]);

  return {
    geri_bildirimler: listRes.rows,
    acik_sayisi: countRes.rows[0]?.acik_sayisi ?? 0,
    toplam: totalRes.rows[0]?.toplam ?? listRes.rows.length,
    limit,
    offset,
  };
}

async function updateFeedbackStatus(db, actor, feedbackId, input = {}) {
  assertActor(actor);
  if (actor.role !== 'SYSTEM_ADMIN') throw new AppError(403, 'FORBIDDEN_ROLE', 'Bu işlem yalnızca Sistem Yöneticisi tarafından yapılabilir.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');
  const id = Number(feedbackId);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, 'INVALID_FEEDBACK_ID', 'Geçersiz geri bildirim kimliği.');
  const durum = sanitizeText(input.durum).toUpperCase();
  if (!VALID_DURUMLAR.includes(durum)) throw new AppError(400, 'INVALID_STATUS', 'Talep durumu Açık, İnceleniyor veya Çözüldü olmalıdır.');

  const hasNote = input.yonetici_notu !== undefined;
  let yoneticiNotu = null;
  if (hasNote && input.yonetici_notu !== null) {
    yoneticiNotu = sanitizeText(String(input.yonetici_notu));
    if (yoneticiNotu.length > 500) throw new AppError(422, 'INVALID_NOTE', 'Yönetici notu en fazla 500 karakter olabilir.');
    if (yoneticiNotu.length === 0) yoneticiNotu = null;
  }

  const res = await db.query(
    `UPDATE geri_bildirimler SET durum = $2, yonetici_notu = CASE WHEN $4::boolean THEN $3 ELSE yonetici_notu END, guncellenme_tarihi = NOW()
     WHERE id = $1 AND org_id = $5 AND user_id IS NOT NULL AND rol <> 'DEV_DIRECT' AND baslik NOT LIKE '[DEV_DIRECT]%' RETURNING *`,
    [id, durum, yoneticiNotu, hasNote, actor.org_id]
  );
  if (res.rowCount === 0) throw new AppError(404, 'FEEDBACK_NOT_FOUND', 'Geri bildirim kaydı bulunamadı.');
  return res.rows[0];
}

module.exports = {
  VALID_KATEGORILER, VALID_DURUMLAR, sanitizeText,
  createVisitorLead, createDeveloperDirectFeedback, createFeedback, appendFeedbackMessage, listFeedbacks, updateFeedbackStatus,
};
