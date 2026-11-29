import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { normalizeApiError } from '../../data/useCommandMutations.js';

export const TEAM_PERM_ITEMS = Object.freeze([
  { key: 'yakit', short: 'YKT', label: 'Yakıt Yönetimi', desc: 'Yakıt fişi ekleme, düzenleme, silme ve CSV aktarımı' },
  { key: 'bakim', short: 'BKM', label: 'Bakım & İş Emri', desc: 'Bakım kaydı, parça ömrü ve iş emri durum yönetimi' },
  { key: 'finans', short: 'FİN', label: 'Finans Erişimi (₺)', desc: 'hasFinanceAccess · TCO, bütçe, maliyet ve anomali verileri' },
  { key: 'zimmet', short: 'ZİM', label: 'Zimmet Devri', desc: 'Sürücü zimmet atama, kaldırma ve devir muayene yönetimi' },
  { key: 'envanter', short: 'ENV', label: 'Envanter & Sicil', desc: 'Varlık oluşturma, sicil düzenleme, silme ve arşivleme' },
  { key: 'ekip', short: 'EKP', label: 'Ekip Yönetimi', desc: 'Sürücü/kullanıcı ekleme, parola sıfırlama ve durum yönetimi' },
]);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeManagerPerms(yetkiler) {
  const y = yetkiler && typeof yetkiler === 'object' && !Array.isArray(yetkiler) ? yetkiler : {};
  return {
    yakit: y.yakit !== false,
    bakim: y.bakim !== false,
    finans: Boolean(y.finans),
    zimmet: y.zimmet !== false,
    envanter: y.envanter !== false,
    ekip: y.ekip !== false,
  };
}

export function actorAllowsPermKey(role, key) {
  if (!role?.rol) return false;
  if (role.rol === 'SYSTEM_ADMIN') return true;
  if (role.rol === 'FLEET_MANAGER') {
    const y = role.yetkiler && typeof role.yetkiler === 'object' ? role.yetkiler : {};
    return key === 'finans' ? Boolean(role.finans || role.hasFinanceAccess || y.finans) : y[key] !== false;
  }
  return false;
}

export function normalizeEmailPreview(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

export function validateStrongPasswordClient(raw) {
  const s = String(raw ?? '');
  if (s.length < 8 || s.length > 128 || !/[a-z]/.test(s) || !/[A-Z]/.test(s) || !/\d/.test(s)) {
    return {
      ok: false,
      status: 422,
      code: 'WEAK_PASSWORD',
      message: 'Parola 8-128 karakter olmalı; en az bir büyük harf, bir küçük harf ve bir rakam içermelidir.',
    };
  }
  return { ok: true };
}

export async function createTeamUserLive(form = {}) {
  const ad_soyad = String(form.ad_soyad ?? '').trim();
  if (ad_soyad.length < 3 || ad_soyad.length > 150) {
    return { ok: false, status: 422, code: 'INVALID_NAME', message: 'Ad soyad 3 ile 150 karakter arasında olmalıdır.' };
  }
  const email = normalizeEmailPreview(form.email);
  if (!email || email.length > 255 || !EMAIL_RE.test(email) || email.endsWith('@anon.truss.local')) {
    return { ok: false, status: 422, code: 'INVALID_EMAIL', message: 'Geçerli bir kurumsal e-posta adresi girilmelidir.' };
  }
  const pwCheck = validateStrongPasswordClient(form.sifre);
  if (!pwCheck.ok) return pwCheck;
  const telefon = String(form.telefon ?? '').trim();
  if (telefon.length > 20) {
    return { ok: false, status: 422, code: 'INVALID_PHONE', message: 'Telefon numarası en fazla 20 karakter olabilir.' };
  }
  const role = form.role || 'DRIVER';
  const payload = {
    ad_soyad,
    email,
    sifre: String(form.sifre),
    telefon: telefon || null,
    role,
    ...(role === 'FLEET_MANAGER' && form.yetkiler ? { yetkiler: form.yetkiler } : {}),
  };

  try {
    const { data } = await api.post('/admin/users', payload, { silent403: true });
    emitDataChanged(DATA_SCOPES.TEAM);
    return {
      ok: true,
      status: 201,
      code: 'KULLANICI_EKLENDI',
      message: `${data?.user?.ad_soyad || ad_soyad} (${role}) organizasyona eklendi.`,
      user: data?.user || null,
    };
  } catch (err) {
    return normalizeApiError(err, 'USER_CREATE_FAILED');
  }
}

export async function resetTeamUserPasswordLive(targetUserId, { yeni_sifre, yeni_sifre_tekrar } = {}) {
  const id = Number(targetUserId);
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, status: 400, code: 'INVALID_USER_ID', message: 'Geçersiz kullanıcı kimliği.' };
  }
  const pwCheck = validateStrongPasswordClient(yeni_sifre);
  if (!pwCheck.ok) return pwCheck;
  if (String(yeni_sifre) !== String(yeni_sifre_tekrar ?? '')) {
    return { ok: false, status: 422, code: 'PASSWORD_MISMATCH', message: 'Yeni parola ile parola tekrarı eşleşmiyor.' };
  }
  try {
    const { data } = await api.put(`/admin/users/${id}/password`, { yeni_sifre: String(yeni_sifre) }, { silent403: true });
    emitDataChanged(DATA_SCOPES.TEAM);
    return {
      ok: true,
      status: 200,
      code: 'SIFRE_SIFIRLANDI',
      message: `${data?.user?.email || `#${id}`} parolası sıfırlandı · token_v=${data?.user?.token_version ?? '++'} (açık oturumlar düşürüldü).`,
      user: data?.user || null,
    };
  } catch (err) {
    return normalizeApiError(err, 'PASSWORD_RESET_FAILED');
  }
}

export async function saveTeamUserPermissionsLive(targetUserId, yetkiler) {
  const id = Number(targetUserId);
  if (!Number.isInteger(id) || id <= 0) {
    return { ok: false, status: 400, code: 'INVALID_USER_ID', message: 'Geçersiz kullanıcı kimliği.' };
  }
  try {
    const { data } = await api.put(`/admin/users/${id}/permissions`, { yetkiler }, { silent403: true });
    emitDataChanged(DATA_SCOPES.TEAM);
    return {
      ok: true,
      status: 200,
      code: 'YETKILER_GUNCELLENDI',
      message: `${data?.user?.ad_soyad || `#${id}`} · 6'lı yetki matrisi güncellendi.`,
      user: data?.user || null,
    };
  } catch (err) {
    return normalizeApiError(err, 'PERMISSIONS_UPDATE_FAILED');
  }
}
