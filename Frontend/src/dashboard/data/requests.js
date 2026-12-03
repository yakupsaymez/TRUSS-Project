import api from '@/services/api';
import { getLastRequestId } from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { useStore } from './store.js';
import { can } from './rbac.js';
import { normalizeApiError } from './useCommandMutations.js';

/**
 * ADR-43 / ADR-48 Canlı Kurumsal Talepler Konsolu kaynağı.
 * Yalnız canlı sunucu uçlarından beslenir (`0` statik/localStorage mock).
 */
export const TICKET_TYPES = [
  ['HATA', 'HATA'],
  ['ONERI', 'ÖNERİ'],
  ['DESTEK', 'DESTEK'],
  ['DEMO', 'DEMO'],
  ['ILETISIM', 'İLETİŞİM'],
];
export const TYPE_LABEL = Object.fromEntries(TICKET_TYPES);
export const APP_TYPES = ['HATA', 'ONERI', 'DESTEK'];
export const TICKET_STATES = [
  ['ACIK', 'AÇIK'],
  ['INCELENIYOR', 'İNCELENİYOR'],
  ['COZULDU', 'ÇÖZÜLDÜ'],
];
export const STATE_LABEL = Object.fromEntries(TICKET_STATES);
export const MIN_ELAPSED_MS = 2500;

const res = (status, code, message, data) => ({ ok: status < 300, status, code, message, data });

export const useTickets = () => useStore((s) => s.talepler);

export const scopeTickets = (role, list = []) => {
  if (!Array.isArray(list)) return [];
  if (role.rol === 'DRIVER') return list.filter((t) => t.surucu_id === role.surucu_id);
  if (role.rol === 'FLEET_MANAGER') return list.filter((t) => t.kaynak !== 'vitrin');
  return list;
};

export const acikSayisi = (list = []) => list.filter((t) => t.durum !== 'COZULDU').length;

export async function setTicketState(role, t, durum, yonetici_notu) {
  if (role.rol !== 'SYSTEM_ADMIN') {
    return res(403, 'FORBIDDEN_ROLE', 'Durum ve yönetici notu güncelleme yetkisi yalnız Sistem Yöneticisi rolüne aittir.');
  }
  const hasNote = yonetici_notu !== undefined;
  const normalizedNote = hasNote ? (String(yonetici_notu || '').trim() || null) : undefined;
  if (hasNote && normalizedNote && normalizedNote.length > 500) {
    return res(422, 'INVALID_NOTE', 'Yönetici notu en fazla 500 karakter olabilir.');
  }
  if (t.durum === durum && !hasNote) {
    return res(200, 'DEGISIKLIK_YOK', `${t.ref} zaten ${STATE_LABEL[durum]}`);
  }
  try {
    const body = hasNote ? { durum, yonetici_notu: normalizedNote } : { durum };
    const { data } = await api.patch(`/geri-bildirim/${t.id}/durum`, body, { silent403: true });
    emitDataChanged(DATA_SCOPES.SUPPORT);
    const label = t.durum === durum ? STATE_LABEL[durum] : `${STATE_LABEL[t.durum]} → ${STATE_LABEL[durum]}`;
    return res(200, 'DURUM_GUNCELLENDI', `${t.ref} · ${label}${hasNote ? ' · yönetici notu kaydedildi' : ''}`, data?.geri_bildirim);
  } catch (err) {
    return normalizeApiError(err, 'FEEDBACK_STATUS_FAILED');
  }
}

export async function replyTicket(role, _user, t, metin) {
  if (!can(role, 'talep.ac')) return res(403, 'YETKI_YOK', 'Talep yanıtlama yetkiniz bulunmuyor.');
  const m = String(metin || '').trim();
  if (m.length < 1 || m.length > 2000) return res(422, 'INVALID_MESSAGE', 'Mesaj 1 ile 2000 karakter arasında olmalıdır.');
  try {
    const { data } = await api.post(`/geri-bildirim/${t.id}/mesaj`, { metin: m }, { silent403: true });
    emitDataChanged(DATA_SCOPES.SUPPORT);
    const count = data?.geri_bildirim?.mesajlar?.length ?? (t.mesajlar?.length || 0) + 1;
    return res(201, 'YANIT_EKLENDI', `${t.ref} · yanıt iletildi (${count}/30)`, data?.geri_bildirim);
  } catch (err) {
    return normalizeApiError(err, 'FEEDBACK_REPLY_FAILED');
  }
}

export async function createTicket(role, _user, { tur, baslik, mesaj, sayfa_yolu }) {
  if (!can(role, 'talep.ac')) return res(403, 'YETKI_YOK', 'Talep oluşturma yetkiniz bulunmuyor.');
  if (!APP_TYPES.includes(tur)) return res(422, 'INVALID_CATEGORY', 'Geçersiz talep türü seçildi (Hata, Öneri veya Destek olmalıdır).');
  const m = String(mesaj || '').trim();
  if (m.length < 10 || m.length > 2000) return res(422, 'INVALID_MESSAGE', 'Mesaj 10 ile 2000 karakter arasında olmalıdır.');
  const autoTitle = String(baslik || '').trim() || `[${TYPE_LABEL[tur] || tur}] ${m.slice(0, 72)}`;
  try {
    const { data } = await api.post(
      '/geri-bildirim',
      {
        kategori: tur,
        baslik: autoTitle.slice(0, 140),
        mesaj: m,
        sayfa_yolu: sayfa_yolu || (typeof window !== 'undefined' ? window.location.pathname : '/app/talepler'),
        son_istek_id: getLastRequestId() || undefined,
      },
      { silent403: true }
    );
    const row = data?.geri_bildirim;
    const ref = row?.id ? `TRS-${String(row.id).padStart(5, '0')}` : 'TRS-00000';
    emitDataChanged(DATA_SCOPES.SUPPORT);
    return res(201, 'TALEP_OLUSTURULDU', `${ref} · ${TYPE_LABEL[tur]}`, { id: row?.id, ref });
  } catch (err) {
    return normalizeApiError(err, 'FEEDBACK_CREATE_FAILED');
  }
}
