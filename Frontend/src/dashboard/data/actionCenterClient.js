import api from '@/services/api';
import {
  markNotificationReadLive,
  markAllNotificationsReadLive,
  normalizeApiError,
} from './useCommandMutations.js';

export function isActionCenterAbort(err) {
  return Boolean(err && (err.name === 'CanceledError' || err.name === 'AbortError' || err.code === 'ERR_CANCELED'));
}

export async function fetchActionCenterSummary(signal) {
  const { data } = await api.get('/bildirimler/aksiyon-merkezi', { signal, silent403: true });
  return data || null;
}

export async function fetchNotificationStream({ limit = 40, offset = 0, sadece_okunmamis = false } = {}, signal) {
  const params = { limit, offset };
  if (sadece_okunmamis) params.sadece_okunmamis = '1';
  const { data } = await api.get('/bildirimler', { params, signal, silent403: true });
  return {
    bildirimler: Array.isArray(data?.bildirimler) ? data.bildirimler : [],
    okunmamis_sayisi: Number(data?.okunmamis_sayisi || 0),
    toplam: Number(data?.toplam || 0),
  };
}

export async function markNotificationRead(bildirimId) {
  try {
    return await markNotificationReadLive(bildirimId);
  } catch (err) {
    return normalizeApiError(err, 'NOTIFICATION_UPDATE_FAILED');
  }
}

export async function markAllNotificationsRead() {
  try {
    return await markAllNotificationsReadLive();
  } catch (err) {
    return normalizeApiError(err, 'NOTIFICATION_UPDATE_FAILED');
  }
}
