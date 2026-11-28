import api from '@/services/api';
import useAuthStore from '@/store/useAuthStore';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { getState } from './store.js';
import { can } from './rbac.js';
import { todayISO, parseNum } from './format.js';
import { woTotal, WO_LABEL } from './derive.js';
import {
  parseNumericId,
  toBackendWoCategory,
  toBackendWoPriority,
  toBackendWoState,
} from './liveOpsAdapter.js';

const res = (status, code, message, data = null) => ({ ok: status < 300, status, code, message, data });

export function normalizeApiError(err, fallbackCode = 'API_ERROR') {
  const status = err?.response?.status || 500;
  const data = err?.response?.data || {};
  const code =
    data.code ||
    (status === 409 ? 'CONFLICT' : status === 403 ? 'FORBIDDEN_ROLE' : status === 422 ? 'VALIDATION_ERROR' : status === 400 ? 'BAD_REQUEST' : fallbackCode);
  return res(status, code, data.message || err?.message || 'İşlem tamamlanamadı.', data);
}

const findAsset = (id) => getState().assets.find((a) => a.id === id || a.arac_id === Number(id));
const findWo = (id) => getState().is_emirleri.find((w) => w.id === id || w.is_emri_id === Number(id));

export async function createWorkOrderLive(role, p = {}) {
  if (!can(role, 'is_emri.ac')) return res(403, 'YETKI_YOK', 'is_emri.ac yetkisi yok');
  const errs = {};
  const baslik = String(p.baslik || '').trim();
  if (baslik.length < 3) errs.baslik = 'Başlık en az 3 karakter olmalı';
  const aracNumId = parseNumericId(p.arac_id);
  if (!aracNumId) errs.arac_id = 'Varlık seçilmeli';
  if (p.termin && !/^\d{4}-\d{2}-\d{2}$/.test(p.termin)) errs.termin = 'Termin tarihi YYYY-AA-GG olmalı';
  if (Object.keys(errs).length) return res(422, 'DOGRULAMA', Object.values(errs)[0], { errs });

  const a = findAsset(p.arac_id);
  const isDriver = role.rol === 'DRIVER';
  const body = {
    arac_id: aracNumId,
    baslik,
    kategori: toBackendWoCategory(p.kategori),
    oncelik: toBackendWoPriority(p.oncelik),
    aciklama: String(p.aciklama || '').trim() || undefined,
    bildirilen_sayac: a?.guncel_sayac ?? undefined,
    ...(isDriver ? {} : { servis_adi: p.atanan || undefined, planlanan_tarih: p.termin || undefined }),
  };

  try {
    const { data } = await api.post('/is-emirleri', body, { silent403: true });
    const row = data?.is_emri;
    emitDataChanged(DATA_SCOPES.WORK_ORDER);
    const uiId = row?.is_emri_id ? `İE-${row.is_emri_id}` : 'İE';
    return res(201, 'OLUSTURULDU', `${uiId} açıldı`, { ...row, id: uiId });
  } catch (err) {
    return normalizeApiError(err, 'WORKORDER_CREATE_FAILED');
  }
}

export async function transitionWorkOrderLive(role, idOrWo, nextUiState, opts = {}) {
  const wo = typeof idOrWo === 'object' ? idOrWo : findWo(idOrWo);
  if (!wo) return res(404, 'WORKORDER_NOT_FOUND', 'İş emri bulunamadı');
  const targetBe = toBackendWoState(nextUiState);
  if (targetBe !== 'iptal' && !can(role, 'is_emri.yonet')) {
    return res(403, 'YETKI_YOK', 'is_emri.yonet yetkisi yok · DRIVER durum değiştiremez');
  }
  const woNumId = wo.is_emri_id || parseNumericId(wo.id);
  const asset = wo.arac_id ? findAsset(wo.arac_id) : null;

  try {
    if (targetBe === 'serviste') {
      await api.patch(`/is-emirleri/${woNumId}`, { durum: 'serviste' }, { silent403: true });
      emitDataChanged(DATA_SCOPES.WORK_ORDER);
      return res(200, 'DURUM_GUNCELLENDI', `${wo.id} → ${WO_LABEL.DEVAM_EDIYOR}`);
    }
    if (targetBe === 'tamamlandi') {
      const sayac = opts.sayac_degeri != null ? Number(opts.sayac_degeri) : Math.max(Number(asset?.guncel_sayac || 0), Number(wo.bildirilen_sayac || 0));
      const tutarPayload = role.finans
        ? { tutar: opts.tutar != null ? Number(opts.tutar) : (woTotal(wo) || Number(wo.tahmini_maliyet || 0)) }
        : {};
      const { data } = await api.post(
        `/is-emirleri/${woNumId}/tamamla`,
        {
          tarih: opts.tarih || todayISO(),
          sayac_degeri: sayac,
          ...tutarPayload,
          islem_tipi: wo.baslik,
          servis_adi: wo.atanan || undefined,
          notlar: opts.notlar ?? (wo.aciklama || undefined),
        },
        { silent403: true }
      );
      emitDataChanged(DATA_SCOPES.WORK_ORDER);
      return res(200, 'TAMAMLANDI', `${wo.id} tamamlandı · Bakım #${data?.bakim?.bakim_id || '—'} üretildi`, data);
    }
    if (targetBe === 'iptal') {
      await api.post(`/is-emirleri/${woNumId}/iptal`, { red_iptal_nedeni: opts.red_iptal_nedeni || 'Komuta panelinden iptal edildi' }, { silent403: true });
      emitDataChanged(DATA_SCOPES.WORK_ORDER);
      return res(200, 'IPTAL_EDILDI', `${wo.id} → ${WO_LABEL.IPTAL}`);
    }
    return res(400, 'INVALID_TRANSITION', 'Geçersiz durum geçişi');
  } catch (err) {
    return normalizeApiError(err, 'WORKORDER_TRANSITION_FAILED');
  }
}

export async function addCostItemLive(role, idOrWo, item = {}) {
  if (!can(role, 'is_emri.yonet')) return res(403, 'YETKI_YOK', 'is_emri.yonet yetkisi yok');
  if (!role.finans) return res(403, 'FINANS_YETKISI_YOK', 'hasFinanceAccess = false · maliyet kalemi yazılamaz');
  const wo = typeof idOrWo === 'object' ? idOrWo : findWo(idOrWo);
  if (!wo) return res(404, 'WORKORDER_NOT_FOUND', 'İş emri bulunamadı');
  const miktar = parseNum(item.miktar);
  const birim_fiyat = parseNum(item.birim_fiyat);
  const ad = String(item.ad || '').trim();
  if (ad.length < 3) return res(422, 'DOGRULAMA', 'Kalem adı en az 3 karakter');
  if (!(miktar > 0) || !(birim_fiyat >= 0)) return res(422, 'DOGRULAMA', 'Miktar > 0 ve birim fiyat ≥ 0 olmalı');
  const nextTotal = +(woTotal(wo) + miktar * birim_fiyat).toFixed(2);
  const woNumId = wo.is_emri_id || parseNumericId(wo.id);
  try {
    await api.patch(`/is-emirleri/${woNumId}`, { tahmini_maliyet: nextTotal, servis_adi: ad.slice(0, 120) }, { silent403: true });
    emitDataChanged(DATA_SCOPES.WORK_ORDER);
    return res(200, 'KALEM_EKLENDI', `${wo.id} · ${ad} güncellendi`);
  } catch (err) {
    return normalizeApiError(err, 'WORKORDER_COST_FAILED');
  }
}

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
  if (unvan.length < 2) return res(422, 'DOGRULAMA', 'Ünvan en az 2 karakter olmalı');
  if (vergiNo && !/^\d{10,11}$/.test(vergiNo)) return res(422, 'DOGRULAMA', 'Vergi numarası 10 veya 11 haneli rakamlardan oluşmalıdır');
  try {
    const { data } = await api.put('/admin/organization', { unvan, vergi_no: vergiNo || null }, { silent403: true });
    if (data?.organization) {
      useAuthStore.getState().patchUser({ org_unvan: data.organization.unvan, org_vergi_no: data.organization.vergi_no });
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

export async function markNotificationReadLive(bildirimId) {
  try {
    await api.patch(`/bildirimler/${Number(bildirimId)}/okundu`, {}, { silent403: true });
    emitDataChanged(DATA_SCOPES.NOTIFICATION);
    return res(200, 'BILDIRIM_OKUNDU', 'Bildirim okundu olarak işaretlendi.');
  } catch (err) {
    return normalizeApiError(err, 'NOTIFICATION_UPDATE_FAILED');
  }
}

export async function markAllNotificationsReadLive() {
  try {
    const { data } = await api.patch('/bildirimler/tumunu-oku', {}, { silent403: true });
    emitDataChanged(DATA_SCOPES.NOTIFICATION);
    return res(200, 'BILDIRIMLER_OKUNDU', data?.message || 'Tüm bildirimler okundu.');
  } catch (err) {
    return normalizeApiError(err, 'NOTIFICATION_UPDATE_FAILED');
  }
}
