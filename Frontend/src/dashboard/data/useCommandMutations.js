import api from '@/services/api';
import useAuthStore from '@/store/useAuthStore';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { getState } from './store.js';
import { can } from './rbac.js';
import { parseNumericId } from './liveOpsAdapter.js';
import {
  normalizeApiError,
  createWorkOrderLive,
  transitionWorkOrderLive,
  addCostItemLive,
  removeCostItemLive,
} from './workOrderMutations.js';

export {
  normalizeApiError,
  createWorkOrderLive,
  transitionWorkOrderLive,
  addCostItemLive,
  removeCostItemLive,
};

const res = (status, code, message, data = null) => ({ ok: status < 300, status, code, message, data });
const findAsset = (id) => getState().assets.find((a) => a.id === id || a.arac_id === Number(id));

export async function assignDriverLive(role, aracId, surucuId) {
  if (!can(role, 'zimmet.devret')) return res(403, 'YETKI_YOK', 'zimmet.devret yetkisi yok');
  const aracNumId = parseNumericId(aracId);
  const a = findAsset(aracId);
  if (!aracNumId) return res(404, 'VEHICLE_NOT_FOUND', 'Araç bulunamadı');
  try {
    if (surucuId === '__UNASSIGN__') {
      await api.delete(`/admin/assign/${aracNumId}`, { silent403: true });
      emitDataChanged(DATA_SCOPES.HANDOVER);
      return res(200, 'ZIMMET_KALDIRILDI', `${a?.kod || aracId} aktif zimmeti kapatıldı`);
    }
    const soforUserId = parseNumericId(surucuId);
    if (!soforUserId) return res(404, 'DRIVER_NOT_FOUND', 'Sürücü bulunamadı');
    const dr = getState().drivers.find((d) => d.user_id === soforUserId || d.id === surucuId);
    await api.post('/admin/assign', { arac_id: aracNumId, sofor_user_id: soforUserId }, { silent403: true });
    emitDataChanged(DATA_SCOPES.HANDOVER);
    return res(201, 'ZIMMET_DEVREDILDI', `${a?.kod || aracId} → ${dr?.ad || `DRV-${soforUserId}`}`);
  } catch (err) {
    return normalizeApiError(err, 'ASSIGN_FAILED');
  }
}

export async function toggleArchiveLive(role, aracId) {
  if (!can(role, 'arac.arsiv')) return res(403, 'YETKI_YOK', 'arac.arsiv yetkisi bulunmuyor');
  const a = findAsset(aracId);
  const aracNumId = a?.arac_id || parseNumericId(aracId);
  if (!aracNumId) return res(404, 'VEHICLE_NOT_FOUND', 'Araç bulunamadı');
  const isArchived = a?.durum === 'ARSIV';
  try {
    if (isArchived) {
      await api.patch(`/araclar/${aracNumId}/geri-yukle`, {}, { silent403: true });
      emitDataChanged(DATA_SCOPES.VEHICLE);
      return res(200, 'ARSIVDEN_CIKARILDI', `${a?.kod || aracId} → AKTİF / BOŞTA`);
    }
    await api.patch(`/araclar/${aracNumId}/arsiv`, { arsiv_nedeni: 'Komuta panelinden arşivlendi' }, { silent403: true });
    emitDataChanged(DATA_SCOPES.VEHICLE);
    return res(200, 'ARSIVLENDI', `${a?.kod || aracId} → ARŞİV (409 salt-okunur)`);
  } catch (err) {
    return normalizeApiError(err, 'ARCHIVE_FAILED');
  }
}

export async function updateUserLive(role, userIdOrObj, patch = {}) {
  if (!can(role, 'ekip.yonet')) return res(403, 'YETKI_YOK', 'ekip.yonet yetkisi bulunmuyor');
  const u = typeof userIdOrObj === 'object' ? userIdOrObj : getState().ekip.find((x) => x.id === userIdOrObj || x.user_id === Number(userIdOrObj));
  const targetId = u?.user_id || parseNumericId(userIdOrObj);
  if (!targetId) return res(404, 'USER_NOT_FOUND', 'Kullanıcı bulunamadı');
  try {
    if (patch.rol !== undefined) {
      const { data } = await api.put(`/admin/users/${targetId}/role`, { role: patch.rol }, { silent403: true });
      emitDataChanged(DATA_SCOPES.TEAM);
      return res(200, 'ROL_GUNCELLENDI', `${u?.ad || targetId} · rol → ${data?.user?.role || patch.rol}`);
    }
    if (patch.finans !== undefined) {
      await api.put(`/admin/users/${targetId}/permissions`, { yetkiler: { finans: Boolean(patch.finans) } }, { silent403: true });
      emitDataChanged(DATA_SCOPES.TEAM);
      return res(200, 'FINANS_YETKISI_GUNCELLENDI', `${u?.ad || targetId} · hasFinanceAccess = ${Boolean(patch.finans)}`);
    }
    if (patch.aktif_mi !== undefined) {
      const nextAktif = Boolean(patch.aktif_mi);
      const { data } = await api.patch(`/admin/users/${targetId}/status`, { aktif_mi: nextAktif }, { silent403: true });
      emitDataChanged(DATA_SCOPES.TEAM);
      const code = nextAktif ? 'HESAP_ACILDI' : 'HESAP_DONDURULDU';
      const tail = nextAktif ? '' : ' · sonraki istek 403 ACCOUNT_DISABLED';
      return res(200, code, `${u?.ad || targetId} · aktif_mi = ${nextAktif} · token_v ${data?.user?.token_version ?? '++'}${tail}`);
    }
    return res(400, 'EMPTY_PATCH', 'Güncellenecek alan belirtilmedi');
  } catch (err) {
    return normalizeApiError(err, 'USER_UPDATE_FAILED');
  }
}

export async function updateOrgLive(role, patch = {}) {
  if (!can(role, 'org.yonet')) return res(403, 'YETKI_YOK', 'org.yonet yetkisi bulunmuyor');
  const unvan = String(patch.unvan || '').trim();
  const vergiNo = String(patch.vergi_no || '').trim();
  const faturaEposta = patch.fatura_eposta !== undefined ? String(patch.fatura_eposta || '').trim().toLowerCase() : undefined;
  const adres = patch.adres !== undefined ? String(patch.adres || '').trim() : undefined;
  if (unvan.length < 2) return res(422, 'DOGRULAMA', 'Ünvan en az 2 karakter olmalı');
  if (vergiNo && !/^\d{10,11}$/.test(vergiNo)) return res(422, 'DOGRULAMA', 'Vergi numarası 10 veya 11 haneli rakamlardan oluşmalıdır');
  if (faturaEposta && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(faturaEposta)) {
    return res(422, 'DOGRULAMA', 'Fatura e-posta adresi geçerli bir formatta olmalıdır');
  }
  try {
    const body = { unvan, vergi_no: vergiNo || null };
    if (faturaEposta !== undefined) body.fatura_eposta = faturaEposta || null;
    if (adres !== undefined) body.adres = adres || null;
    const { data } = await api.put('/admin/organization', body, { silent403: true });
    if (data?.organization) {
      useAuthStore.getState().patchUser({
        org_unvan: data.organization.unvan,
        org_vergi_no: data.organization.vergi_no,
        org_fatura_eposta: data.organization.fatura_eposta ?? null,
        org_adres: data.organization.adres ?? null,
      });
    }
    emitDataChanged(DATA_SCOPES.ORG);
    return res(200, 'ORGANIZASYON_GUNCELLENDI', data?.message || `${unvan} kaydedildi`, data?.organization);
  } catch (err) {
    return normalizeApiError(err, 'ORG_UPDATE_FAILED');
  }
}

export async function updateMyProfileLive(patch = {}) {
  try {
    const { data } = await api.patch('/users/me', patch, { silent403: true });
    if (data?.user) {
      useAuthStore.getState().patchUser(data.user);
    }
    emitDataChanged(DATA_SCOPES.PROFILE);
    return res(200, 'PROFIL_GUNCELLENDI', data?.message || 'Profil bilgileri güncellendi.', data?.user);
  } catch (err) {
    return normalizeApiError(err, 'PROFILE_UPDATE_FAILED');
  }
}

export async function changeMyPasswordLive({ mevcut_sifre, yeni_sifre }) {
  if (!mevcut_sifre || !yeni_sifre || String(yeni_sifre).length < 6) {
    return res(422, 'DOGRULAMA', 'Yeni parola en az 6 karakter olmalıdır.');
  }
  try {
    const { data } = await api.put('/users/settings/password', { mevcut_sifre, yeni_sifre }, { silent403: true });
    if (data?.token) {
      const curUser = useAuthStore.getState().user;
      useAuthStore.getState().setSession(data.token, curUser ? { ...curUser, token_version: data.token_version ?? curUser.token_version } : null);
    }
    emitDataChanged(DATA_SCOPES.PROFILE);
    return res(200, 'SIFRE_GUNCELLENDI', data?.message || 'Şifreniz güncellendi.');
  } catch (err) {
    return normalizeApiError(err, 'PASSWORD_UPDATE_FAILED');
  }
}

const inFlightNotifications = new Set();
let markAllInFlight = false;

export async function markNotificationReadLive(bildirimId) {
  const numId = Number(bildirimId);
  if (!Number.isInteger(numId) || numId <= 0) return res(400, 'INVALID_ID', 'Geçersiz bildirim kimliği.');
  if (inFlightNotifications.has(numId)) return res(200, 'ISLENIYOR', 'Bildirim işlemi devam ediyor.');
  inFlightNotifications.add(numId);
  try {
    await api.patch(`/bildirimler/${numId}/okundu`, {}, { silent403: true });
    emitDataChanged(DATA_SCOPES.NOTIFICATION);
    return res(200, 'BILDIRIM_OKUNDU', 'Bildirim okundu olarak işaretlendi.');
  } catch (err) {
    return normalizeApiError(err, 'NOTIFICATION_UPDATE_FAILED');
  } finally {
    inFlightNotifications.delete(numId);
  }
}

export async function markAllNotificationsReadLive() {
  if (markAllInFlight) return res(200, 'ISLENIYOR', 'Toplu bildirim işlemi devam ediyor.');
  markAllInFlight = true;
  try {
    const { data } = await api.patch('/bildirimler/tumunu-oku', {}, { silent403: true });
    emitDataChanged(DATA_SCOPES.NOTIFICATION);
    return res(200, 'BILDIRIMLER_OKUNDU', data?.message || 'Tüm bildirimler okundu.');
  } catch (err) {
    return normalizeApiError(err, 'NOTIFICATION_UPDATE_FAILED');
  } finally {
    markAllInFlight = false;
  }
}
