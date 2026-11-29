const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const AppError = require('../utils/AppError');
const withTransaction = require('../utils/withTransaction');

const CONFIRM_PHRASE = 'HESABIMI SIL';

function validateClosureInput(input) {
  if (input === undefined) return { requireCredentials: false };
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError(422, 'INVALID_ACCOUNT_CLOSURE', 'Hesap kapatma doğrulama verisi geçersiz.');
  }
  const phrase = typeof input.onay_metni === 'string' ? input.onay_metni.trim() : '';
  if (phrase !== CONFIRM_PHRASE) {
    throw new AppError(422, 'INVALID_CONFIRMATION_PHRASE', 'Hesap kapatma onayı için birebir "HESABIMI SIL" yazılmalıdır.');
  }
  const pwd = typeof input.mevcut_sifre === 'string' ? input.mevcut_sifre : '';
  if (!pwd) {
    throw new AppError(422, 'PASSWORD_REQUIRED', 'Mevcut parolanızı girmelisiniz.');
  }
  return { requireCredentials: true, mevcut_sifre: pwd, onay_metni: phrase };
}

async function deleteAccountTx(client, actor, input = undefined) {
  if (!actor?.user_id) throw new AppError(401, 'TOKEN_MISSING', 'Oturum bulunamadı.');
  if (!actor.org_id) throw new AppError(403, 'FORBIDDEN_ORG_REQUIRED', 'Organizasyon bilgisi bulunamadı.');

  const parsed = validateClosureInput(input);

  // 1. Kiracı kilidi (DİKİŞ-4 ilk satır): eşzamanlı SYSTEM_ADMIN hesap silme yarışını serileştirir
  const orgLock = await client.query('SELECT org_id FROM organizations WHERE org_id = $1 FOR UPDATE', [actor.org_id]);
  if (orgLock.rowCount === 0) throw new AppError(404, 'ORG_NOT_FOUND', 'Organizasyon bulunamadı.');

  // 2. Kullanıcı kilidi, parola doğrulaması ve LAST_SYSTEM_ADMIN kontrolü
  const userLock = await client.query(
    'SELECT user_id, org_id, role, aktif_mi, email, ad_soyad, sifre FROM users WHERE user_id = $1 AND org_id = $2 FOR UPDATE',
    [actor.user_id, actor.org_id]
  );
  if (userLock.rowCount === 0) throw new AppError(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı.');
  const curUser = userLock.rows[0];

  if (parsed.requireCredentials) {
    const pwdMatch = await bcrypt.compare(parsed.mevcut_sifre, curUser.sifre);
    if (!pwdMatch) {
      throw new AppError(401, 'CURRENT_PASSWORD_INVALID', 'Mevcut şifreniz hatalı.');
    }
  }

  if (curUser.role === 'SYSTEM_ADMIN') {
    const peerAdmins = await client.query(
      `SELECT COUNT(*)::int AS cnt FROM users
       WHERE org_id = $1 AND role = 'SYSTEM_ADMIN' AND aktif_mi = TRUE AND user_id <> $2`,
      [actor.org_id, curUser.user_id]
    );
    if ((peerAdmins.rows[0]?.cnt || 0) === 0) {
      throw new AppError(409, 'LAST_SYSTEM_ADMIN', 'Organizasyondaki son aktif SYSTEM_ADMIN hesabı kapatılamaz.');
    }
  }

  const adayRes = await client.query(
    `SELECT user_id FROM users
     WHERE org_id = $1 AND user_id <> $2 AND aktif_mi = TRUE AND role IN ('SYSTEM_ADMIN', 'FLEET_MANAGER')
     ORDER BY CASE WHEN role = 'SYSTEM_ADMIN' THEN 0 ELSE 1 END, user_id ASC LIMIT 1`,
    [actor.org_id, curUser.user_id]
  );
  await client.query('UPDATE araclar SET kullanici_id = $1 WHERE kullanici_id = $2', [adayRes.rows[0]?.user_id || null, curUser.user_id]);
  await client.query(
    'UPDATE arac_sofor_atamalari SET aktif = FALSE, teslim_tarihi = GREATEST(atanma_tarihi, clock_timestamp()) WHERE sofor_user_id = $1 AND aktif = TRUE',
    [curUser.user_id]
  );

  // 3. 9+1 ilişkili tabloda geçmiş kontrolü -> varsa KVKK PII Anonimleştirme, yoksa fiziksel DELETE
  const histRes = await client.query(
    `SELECT (
       EXISTS (SELECT 1 FROM arac_sofor_atamalari WHERE sofor_user_id = $1) OR
       EXISTS (SELECT 1 FROM zimmet_muayeneleri WHERE sofor_user_id = $1 OR yapan_user_id = $1) OR
       EXISTS (SELECT 1 FROM yakitlar WHERE olusturan_user_id = $1) OR
       EXISTS (SELECT 1 FROM bakimlar WHERE olusturan_user_id = $1) OR
       EXISTS (SELECT 1 FROM is_emirleri WHERE acan_user_id = $1 OR onaylayan_user_id = $1) OR
       EXISTS (SELECT 1 FROM belge_kasasi WHERE yukleyen_user_id = $1) OR
       EXISTS (SELECT 1 FROM sayac_okumalari WHERE okuyan_user_id = $1) OR
       EXISTS (SELECT 1 FROM geri_bildirimler WHERE user_id = $1) OR
       EXISTS (SELECT 1 FROM denetim_kayitlari WHERE user_id = $1) OR
       EXISTS (SELECT 1 FROM yakit_anomalileri WHERE inceleyen_user_id = $1)
     ) AS has_history`,
    [curUser.user_id]
  );

  if (histRes.rows[0]?.has_history) {
    const randomHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
    const anonRes = await client.query(
      `UPDATE users SET ad_soyad = 'Anonim Kullanıcı #' || user_id, email = 'deleted.' || user_id || '@anon.truss.local',
           telefon = NULL, sifre = $2, aktif_mi = FALSE, email_bildirim_aktif = FALSE, sms_bildirim_aktif = FALSE,
           yetkiler = '{}'::jsonb, token_version = token_version + 1
       WHERE user_id = $1 RETURNING user_id, email, ad_soyad, aktif_mi, token_version`,
      [curUser.user_id, randomHash]
    );
    const auditCtx = {
      eylem: 'HESAP_KAPATILDI',
      varlik_tipi: 'user',
      varlik_id: curUser.user_id,
      org_id: actor.org_id,
      silindi: false,
      ozet: `${curUser.email} hesabı KVKK kapsamında anonimleştirilerek kapatıldı.`,
      detay: { islem: 'anonimlestirildi', eski_user_id: curUser.user_id },
    };
    return {
      message: 'Hesabınız KVKK kapsamında anonimleştirilerek kapatıldı.',
      islem: 'anonimlestirildi',
      user: anonRes.rows[0],
      auditCtx,
    };
  }

  await client.query('DELETE FROM bildirim_olaylari WHERE user_id = $1', [curUser.user_id]);
  await client.query('DELETE FROM users WHERE user_id = $1', [curUser.user_id]);
  const auditCtx = {
    eylem: 'HESAP_KAPATILDI',
    varlik_tipi: 'user',
    varlik_id: curUser.user_id,
    org_id: actor.org_id,
    silindi: true,
    actor_email: curUser.email,
    actor_role: curUser.role,
    ozet: `${curUser.email} hesabı kalıcı olarak silindi.`,
    detay: { islem: 'silindi', eski_user_id: curUser.user_id },
  };
  return { message: 'Hesabınız silindi.', islem: 'silindi', auditCtx };
}

async function deleteAccount(actor, input = undefined) {
  return withTransaction((client) => deleteAccountTx(client, actor, input));
}

module.exports = { CONFIRM_PHRASE, validateClosureInput, deleteAccountTx, deleteAccount };
