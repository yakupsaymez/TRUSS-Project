import { getState, setState } from './store.js';
import { can, ROLES } from './rbac.js';
import { todayISO, dayDiff, parseNum, addDays } from './format.js';
import { WO_FLOW, WO_LABEL, WO_LIVE } from './derive.js';

/**
 * Backend sözleşmesi. Her fonksiyon gerçek API'nin yanıt şeklini döndürür:
 *   { ok, status, code, message, data }
 * Canlıya geçişte gövde `fetch(ENDPOINTS.x)` çağrısıyla değiştirilir; çağıran enstrümanlar değişmez.
 */
export const ENDPOINTS = {
  araclar: 'GET /api/araclar',
  arac: 'GET /api/araclar/:id',
  sayacOkuma: 'POST /api/araclar/:id/sayac-okumalari',
  aracArsiv: 'PATCH /api/araclar/:id/arsiv',
  analitikTco: 'GET /api/analitik/tco?donem=12a',
  yakitSapma: 'GET /api/analitik/yakit-sapma?gun=90',
  uyumluluk: 'GET /api/belgeler/uyumluluk-ufku',
  parcaTakip: 'GET /api/parca-takip?siralama=kalan',
  belgeImza: 'POST /api/belgeler/:id/imzali-baglanti',
  isEmirleri: 'GET /api/is-emirleri',
  isEmriAc: 'POST /api/is-emirleri',
  isEmriDurum: 'PATCH /api/is-emirleri/:id/durum',
  hareketler: 'GET /api/hareketler',
  hareketIceAktar: 'POST /api/hareketler/ice-aktar',
  talepler: 'GET /api/geri-bildirim',
  talepDurum: 'PATCH /api/geri-bildirim/:ref',
  zimmet: 'PUT /api/araclar/:id/zimmet',
  isEmriKalem: 'POST /api/is-emirleri/:id/kalemler',
  kullanici: 'PATCH /api/kullanicilar/:id',
  organizasyon: 'PATCH /api/organizasyon',
};

const res = (status, code, message, data) => ({ ok: status < 300, status, code, message, data });
export const METER_LIMIT = { KM: 1500, SMH: 24 };

const findAsset = (id) => getState().assets.find((a) => a.id === id);

/** Saf doğrulama (önizleme için de kullanılır): kronoloji kilidi + fiziksel artış sınırı. */
export function validateMeter(a, { tarih, deger }) {
  if (a.durum === 'ARSIV') return res(409, 'VEHICLE_ARCHIVED', `${a.kod} arşivde · sayaç yazma kilitli`);
  const v = parseNum(deger);
  if (!tarih || !/^\d{4}-\d{2}-\d{2}$/.test(tarih)) return res(422, 'TARIH_GECERSIZ', 'Tarih YYYY-AA-GG olmalı');
  if (!Number.isFinite(v)) return res(422, 'DEGER_GECERSIZ', 'Sayaç değeri sayısal olmalı');
  const today = todayISO();
  if (tarih > today) return res(422, 'GELECEK_TARIH', `${tarih} > bugün (${today}, UTC+3)`);
  const last = a.okumalar[a.okumalar.length - 1];
  if (tarih < last.tarih) return res(422, 'GECMIS_TARIHLI', `Son doğrulanmış okuma ${last.tarih}; geriye tarihli kayıt reddedildi`);
  if (v < last.deger) return res(422, 'SAYAC_GERILEME', `${v.toLocaleString('tr-TR')} < ${last.deger.toLocaleString('tr-TR')} · sayaç geri akmaz`);
  const days = Math.max(1, dayDiff(last.tarih, tarih));
  const rate = (v - last.deger) / days;
  const lim = METER_LIMIT[a.sayac_turu];
  if (rate > lim) return res(422, 'FIZIKSEL_SINIR', `${Math.round(rate).toLocaleString('tr-TR')} ${a.sayac_turu}/gün > sınır ${lim} ${a.sayac_turu}/gün`);
  return res(201, 'DOGRULANDI', `+${(v - last.deger).toLocaleString('tr-TR')} ${a.sayac_turu} / ${days} g · ${Math.round(rate)} ${a.sayac_turu}/gün`, { v, rate, days });
}

export function postMeterReading(role, aracId, input) {
  if (!can(role, 'sayac.yaz')) return res(403, 'YETKI_YOK', 'sayac.yaz yetkisi yok');
  const a = findAsset(aracId);
  if (!a) return res(404, 'ARAC_YOK', 'Araç bulunamadı');
  if (role.rol === 'DRIVER' && a.zimmetli_surucu?.id !== role.surucu_id) return res(403, 'ZIMMET_DISI', 'Bu varlık size zimmetli değil');
  const r = validateMeter(a, input);
  setState((S) => ({
    assets: S.assets.map((x) => {
      if (x.id !== aracId) return x;
      if (!r.ok) return r.status === 422 ? { ...x, reddedilen: [...x.reddedilen, { tarih: input.tarih, deger: parseNum(input.deger), kod: r.code, status: 422 }] } : x;
      const v = r.data.v;
      return {
        ...x,
        guncel_sayac: v,
        okumalar: [...x.okumalar, { tarih: input.tarih, deger: v, kaynak: `Manuel · ${role.etiket}` }],
        parca_takip: x.parca_takip.map((p) => ({ ...p, kalan: p.takilma_sayac + p.omur - v })),
      };
    }),
  }));
  return r;
}

export function assertWritable(role, aracId) {
  const a = findAsset(aracId);
  if (!can(role, 'arac.yaz') && role.rol !== 'DRIVER') return res(403, 'YETKI_YOK', 'arac.yaz yetkisi yok');
  if (a?.durum === 'ARSIV') return res(409, 'VEHICLE_ARCHIVED', `${a.kod} arşivde · kayıt salt-okunur`);
  return res(200, 'YAZILABILIR', 'ok');
}

export function toggleArchive(role, aracId) {
  if (role.rol !== 'SYSTEM_ADMIN') return res(403, 'YETKI_YOK', 'Arşiv kilidi yalnız SYSTEM_ADMIN tarafından değiştirilir');
  const a = findAsset(aracId);
  const next = a.durum === 'ARSIV' ? 'BOSTA' : 'ARSIV';
  setState((S) => ({ assets: S.assets.map((x) => (x.id === aracId ? { ...x, durum: next } : x)) }));
  return res(200, next === 'ARSIV' ? 'ARSIVLENDI' : 'ARSIVDEN_CIKARILDI', `${a.kod} → ${next === 'ARSIV' ? 'ARŞİV (salt-okunur)' : 'BOŞTA (yazılabilir)'}`);
}

export function createWorkOrder(role, p) {
  if (!can(role, 'is_emri.ac')) return res(403, 'YETKI_YOK', 'is_emri.ac yetkisi yok');
  const S = getState();
  const errs = {};
  if (!p.baslik || p.baslik.trim().length < 5) errs.baslik = 'Başlık en az 5 karakter';
  if (!p.arac_id && !p.surucu_id) errs.arac_id = 'Varlık seçilmeli';
  if (!['YUKSEK', 'NORMAL', 'DUSUK'].includes(p.oncelik)) errs.oncelik = 'Geçersiz öncelik';
  if (!p.termin || !/^\d{4}-\d{2}-\d{2}$/.test(p.termin)) errs.termin = 'Termin tarihi gerekli';
  else if (p.termin < S.today) errs.termin = 'Termin bugünden önce olamaz';
  if (Object.keys(errs).length) return res(422, 'DOGRULAMA', Object.values(errs)[0], { errs });
  const a = p.arac_id ? S.assets.find((x) => x.id === p.arac_id) : null;
  if (a?.durum === 'ARSIV') return res(409, 'VEHICLE_ARCHIVED', `${a.kod} arşivde · iş emri açılamaz`);
  if (role.rol === 'DRIVER' && a && a.zimmetli_surucu?.id !== role.surucu_id) return res(403, 'ZIMMET_DISI', 'Yalnız zimmetli varlığa arıza bildirilebilir');
  const seq = S.woSeq + 1;
  const wo = {
    id: `İE-${S.today.slice(0, 4)}-${String(seq).padStart(4, '0')}`,
    arac_id: p.arac_id || null,
    surucu_id: p.surucu_id || null,
    belge_id: p.belge_id || null,
    baslik: p.baslik.trim(),
    kategori: p.kategori || 'ARIZA',
    durum: 'ACIK',
    oncelik: p.oncelik,
    olusturma: S.today,
    termin: p.termin,
    parca_id: p.parca_id || null,
    kaynak: p.kaynak || `Manuel · ${role.etiket}`,
    atanan: p.atanan || 'Atanmadı',
    aciklama: (p.aciklama || '').trim(),
    kalemler: [],
    gecmis: [{ durum: 'ACIK', zaman: new Date().toISOString() }],
  };
  setState((s) => ({ is_emirleri: [wo, ...s.is_emirleri], woSeq: seq }));
  return res(201, 'OLUSTURULDU', `${wo.id} açıldı`, wo);
}

export function transitionWorkOrder(role, id, next) {
  if (!can(role, 'is_emri.yonet')) return res(403, 'YETKI_YOK', 'is_emri.yonet yetkisi yok · DRIVER durum değiştiremez');
  const S = getState();
  const wo = S.is_emirleri.find((w) => w.id === id);
  const a = wo.arac_id ? S.assets.find((x) => x.id === wo.arac_id) : null;
  if (a?.durum === 'ARSIV') return res(409, 'VEHICLE_ARCHIVED', `${a.kod} arşivde · ${wo.id} kilitli`);
  if (!WO_LIVE(wo)) return res(409, 'IS_EMRI_KAPALI', `${wo.id} ${WO_LABEL[wo.durum]} · kapalı emir yeniden açılamaz`);
  const ok = next === 'IPTAL' || WO_FLOW.indexOf(next) === WO_FLOW.indexOf(wo.durum) + 1;
  if (!ok) return res(409, 'GECERSIZ_DURUM_GECISI', `${WO_LABEL[wo.durum]} → ${WO_LABEL[next]} izinli değil`);
  setState((s) => ({ is_emirleri: s.is_emirleri.map((w) => (w.id === id ? { ...w, durum: next, gecmis: [...w.gecmis, { durum: next, zaman: new Date().toISOString() }] } : w)) }));
  return res(200, 'DURUM_GUNCELLENDI', `${wo.id} → ${WO_LABEL[next]}`);
}

export function addCostItem(role, id, item) {
  if (!can(role, 'is_emri.yonet')) return res(403, 'YETKI_YOK', 'is_emri.yonet yetkisi yok');
  if (!role.finans) return res(403, 'FINANS_YETKISI_YOK', 'hasFinanceAccess = false · maliyet kalemi yazılamaz');
  const S = getState();
  const wo = S.is_emirleri.find((w) => w.id === id);
  const a = wo.arac_id ? S.assets.find((x) => x.id === wo.arac_id) : null;
  if (a?.durum === 'ARSIV') return res(409, 'VEHICLE_ARCHIVED', `${a.kod} arşivde · ${wo.id} salt-okunur`);
  if (!WO_LIVE(wo)) return res(409, 'IS_EMRI_KAPALI', `${wo.id} ${WO_LABEL[wo.durum]} · kalem eklenemez`);
  const miktar = parseNum(item.miktar);
  const birim_fiyat = parseNum(item.birim_fiyat);
  if (!item.ad || item.ad.trim().length < 3) return res(422, 'DOGRULAMA', 'Kalem adı en az 3 karakter');
  if (!(miktar > 0) || !(birim_fiyat >= 0)) return res(422, 'DOGRULAMA', 'Miktar > 0 ve birim fiyat ≥ 0 olmalı');
  const k = { id: `K-${Date.now().toString(36).toUpperCase()}`, ad: item.ad.trim(), tur: item.tur, miktar, birim_fiyat };
  setState((s) => ({ is_emirleri: s.is_emirleri.map((w) => (w.id === id ? { ...w, kalemler: [...w.kalemler, k] } : w)) }));
  return res(201, 'KALEM_EKLENDI', `${wo.id} · ${k.ad}`);
}

/** Zimmet devri: arşivli araç → 409 VEHICLE_ARCHIVED · sürücü başka aktif varlıkta → 409 DRIVER_ALREADY_ASSIGNED. */
export function assignDriver(role, aracId, surucuId) {
  if (!can(role, 'zimmet.devret')) return res(403, 'YETKI_YOK', 'zimmet.devret yetkisi yok');
  const S = getState();
  const a = findAsset(aracId);
  const dr = S.drivers.find((d) => d.id === surucuId);
  if (!a || !dr) return res(404, 'KAYIT_YOK', 'Araç veya sürücü bulunamadı');
  if (a.durum === 'ARSIV') return res(409, 'VEHICLE_ARCHIVED', `${a.kod} arşivde · zimmet devredilemez`);
  if (a.zimmetli_surucu?.id === surucuId) return res(200, 'DEGISIKLIK_YOK', `${dr.ad} zaten ${a.kod} zimmetinde`);
  const other = S.assets.find((x) => x.id !== aracId && x.durum !== 'ARSIV' && x.zimmetli_surucu?.id === surucuId);
  if (other) return res(409, 'DRIVER_ALREADY_ASSIGNED', `${dr.ad} şu an ${other.kod} zimmetinde · önce iade muayenesi gerekir`);
  const rec = { id: `ZD-${Date.now().toString(36).toUpperCase()}`, tarih: S.today, arac_id: a.id, kod: a.kod, onceki: a.zimmetli_surucu?.ad || '—', yeni: dr.ad, kaynak: role.etiket };
  setState((s) => ({ assets: s.assets.map((x) => (x.id === aracId ? { ...x, zimmetli_surucu: dr } : x)), zimmet_devirleri: [rec, ...s.zimmet_devirleri] }));
  return res(200, 'ZIMMET_DEVREDILDI', `${a.kod} · ${rec.onceki} → ${dr.ad}`);
}

export function importLedger(role, rows) {
  if (!can(role, 'hareket.ice_aktar')) return res(403, 'YETKI_YOK', 'hareket.ice_aktar yetkisi yok');
  setState((s) => ({ hareketler: [...rows, ...s.hareketler].sort((x, y) => (x.tarih < y.tarih ? 1 : x.tarih > y.tarih ? -1 : 0)) }));
  return res(201, 'ICE_AKTARILDI', `${rows.length} satır deftere yazıldı`);
}

const activeAdmins = (ekip) => ekip.filter((u) => u.rol === 'SYSTEM_ADMIN' && u.aktif_mi).length;
const USER_CODE = { aktif_mi: (v) => (v ? 'HESAP_ACILDI' : 'HESAP_DONDURULDU'), rol: () => 'ROL_GUNCELLENDI', finans: () => 'FINANS_YETKISI_GUNCELLENDI' };

/** Hesap dondurma / rol / finans: son aktif SYSTEM_ADMIN korunur (409 LAST_SYSTEM_ADMIN). Her değişim token_version++. */
export function updateUser(role, userId, patch) {
  if (!can(role, 'ekip.yonet')) return res(403, 'YETKI_YOK', 'ekip.yonet yalnız SYSTEM_ADMIN');
  const S = getState();
  const u = S.ekip.find((x) => x.id === userId);
  const losing = u.rol === 'SYSTEM_ADMIN' && u.aktif_mi && (patch.aktif_mi === false || (patch.rol && patch.rol !== 'SYSTEM_ADMIN'));
  if (losing && activeAdmins(S.ekip) <= 1) return res(409, 'LAST_SYSTEM_ADMIN', `${u.ad} son aktif SYSTEM_ADMIN · önce başka bir yönetici etkinleştirin`);
  if (patch.rol === 'DRIVER' && !u.surucu_id) return res(422, 'SURUCU_KAYDI_YOK', `${u.ad} için sürücü sicili yok · DRIVER atanamaz`);
  const tv = u.token_version + 1;
  setState((s) => ({ ekip: s.ekip.map((x) => (x.id === userId ? { ...x, ...patch, token_version: tv } : x)) }));
  const [k, v] = Object.entries(patch)[0];
  const tail = k === 'aktif_mi' && !v ? ' · sonraki istek 403 ACCOUNT_DISABLED' : '';
  return res(200, USER_CODE[k](v), `${u.ad} · ${k} = ${v} · token_version → ${tv}${tail}`);
}

/** Simülatör oturum denetimi: rolün bağlı hesabı dondurulmuşsa 403 ACCOUNT_DISABLED. */
export function sessionCheck(rol) {
  const id = ROLES.find((r) => r.rol === rol)?.kullanici;
  const u = getState().ekip.find((x) => x.id === id);
  if (u && !u.aktif_mi) return res(403, 'ACCOUNT_DISABLED', `${u.ad} (${u.id}) hesabı dondurulmuş · oturum düşürüldü`);
  return res(200, 'OTURUM_GECERLI', 'ok', u);
}

export function updateOrg(role, patch) {
  if (!can(role, 'org.yonet')) return res(403, 'YETKI_YOK', 'org.yonet yalnız SYSTEM_ADMIN');
  if (!patch.unvan || patch.unvan.trim().length < 3) return res(422, 'DOGRULAMA', 'Ünvan en az 3 karakter');
  if (!/^\d{10}$/.test(patch.vergi_no || '')) return res(422, 'DOGRULAMA', 'Vergi no 10 haneli olmalı');
  setState((s) => ({ org: { ...s.org, ...patch } }));
  return res(200, 'ORGANIZASYON_GUNCELLENDI', `${patch.unvan} kaydedildi`);
}

export function bumpTokenVersion() {
  setState((s) => ({ tokenVersion: s.tokenVersion + 1 }));
  return getState().tokenVersion;
}

export const defaultTermin = (days) => addDays(todayISO(), days);
