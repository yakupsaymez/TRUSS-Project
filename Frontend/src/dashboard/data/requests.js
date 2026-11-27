import { useSyncExternalStore } from 'react';
import { readLedger, writeLedger, allocRef, LEAD_EVENT, LEAD_STORE_KEY } from '../../lib/submitLead.js';
import { getState } from './store.js';
import { can } from './rbac.js';

/**
 * ADR-43 Talepler konsolu kaynağı.
 *  - Önizleme kayıtları (TRS-00001…) → depo `talepler`
 *  - Vitrin ⌘K terminali + uygulama içi talepler + durum/yazışma yamaları → localStorage ADR-43 defteri
 * Canlıda: GET /api/geri-bildirim · PATCH /api/geri-bildirim/:ref (mesajlar JSONB).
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

const res = (status, code, message, data) => ({ ok: status < 300, status, code, message, data });
const byTime = (a, b) => (a.olusturma < b.olusturma ? 1 : a.olusturma > b.olusturma ? -1 : 0);

function build(seed) {
  const L = readLedger();
  const seen = new Set();
  return [...L.kayitlar, ...seed]
    .filter((t) => (seen.has(t.ref) ? false : (seen.add(t.ref), true)))
    .map((t) => ({ ...t, ...(L.meta[t.ref] || {}) }))
    .sort(byTime);
}

let cache = { raw: undefined, seed: null, list: [] };
function snapshot() {
  let raw = null;
  try {
    raw = localStorage.getItem(LEAD_STORE_KEY);
  } catch {
    raw = null;
  }
  const seed = getState().talepler;
  if (raw !== cache.raw || seed !== cache.seed) cache = { raw, seed, list: build(seed) };
  return cache.list;
}
function subscribe(f) {
  window.addEventListener(LEAD_EVENT, f);
  window.addEventListener('storage', f);
  return () => {
    window.removeEventListener(LEAD_EVENT, f);
    window.removeEventListener('storage', f);
  };
}

/** Vitrin sekmesi/oturumu deftere yazdığı an konsol yeniden okunur (LEAD_EVENT + storage). */
export const useTickets = () => useSyncExternalStore(subscribe, snapshot);

export const scopeTickets = (role, list) => (role.rol === 'DRIVER' ? list.filter((t) => t.surucu_id === role.surucu_id) : list);
export const acikSayisi = (list) => list.filter((t) => t.durum !== 'COZULDU').length;

function patch(ref, fn) {
  const L = readLedger();
  L.meta[ref] = { ...(L.meta[ref] || {}), ...fn(L.meta[ref] || {}) };
  writeLedger(L);
}

export function setTicketState(role, t, durum) {
  if (!can(role, 'talep.yonet')) return res(403, 'YETKI_YOK', 'talep.yonet yetkisi yok · durum yalnız yönetici tarafından değişir');
  if (t.durum === durum) return res(200, 'DEGISIKLIK_YOK', `${t.ref} zaten ${STATE_LABEL[durum]}`);
  patch(t.ref, () => ({ durum }));
  return res(200, 'DURUM_GUNCELLENDI', `${t.ref} · ${STATE_LABEL[t.durum]} → ${STATE_LABEL[durum]}`);
}

export function replyTicket(role, user, t, metin) {
  if (!can(role, 'talep.ac')) return res(403, 'YETKI_YOK', 'talep.ac yetkisi yok');
  if (role.rol === 'DRIVER' && t.surucu_id !== role.surucu_id) return res(403, 'KAPSAM_DISI', 'Yalnız kendi talebinize yanıt yazabilirsiniz');
  const m = metin.trim();
  if (m.length < 2) return res(422, 'DOGRULAMA', 'Yanıt boş olamaz');
  const msg = { yazar: user?.ad || role.etiket, rol: role.rol === 'DRIVER' ? 'kullanici' : 'destek', metin: m, zaman: new Date().toISOString() };
  patch(t.ref, (cur) => ({ mesajlar: [...(cur.mesajlar || t.mesajlar || []), msg] }));
  return res(201, 'YANIT_EKLENDI', `${t.ref} · mesajlar[${(t.mesajlar || []).length}]`);
}

export function createTicket(role, user, { tur, mesaj }) {
  if (!can(role, 'talep.ac')) return res(403, 'YETKI_YOK', 'talep.ac yetkisi yok');
  if (!APP_TYPES.includes(tur)) return res(422, 'DOGRULAMA', 'Uygulama içi tür: HATA | ONERI | DESTEK');
  const m = (mesaj || '').trim();
  if (m.length < 10) return res(422, 'DOGRULAMA', 'Mesaj en az 10 karakter olmalı');
  const L = readLedger();
  const ref = allocRef(L);
  const zaman = new Date().toISOString();
  const org = getState().org;
  const who = user?.ad || role.etiket;
  L.kayitlar.push({ ref, tur, durum: 'ACIK', kaynak: 'uygulama', ziyaretci_ad: who, ziyaretci_firma: `${org.kod} · ${role.etiket}`, ziyaretci_iletisim: user?.eposta || '—', iletisim_turu: 'eposta', kullanici_id: user?.id || null, surucu_id: role.surucu_id || null, mesaj: m, olusturma: zaman, elapsed_ms: null, mesajlar: [{ yazar: who, rol: 'kullanici', metin: m, zaman }] });
  writeLedger(L);
  return res(201, 'TALEP_OLUSTURULDU', `${ref} · ${TYPE_LABEL[tur]}`, { ref });
}
