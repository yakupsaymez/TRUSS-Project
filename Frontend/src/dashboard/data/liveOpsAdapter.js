import { todayISO } from './format.js';

export const WO_TO_UI_STATE = Object.freeze({ acik: 'ACIK', serviste: 'DEVAM_EDIYOR', tamamlandi: 'TAMAMLANDI', iptal: 'IPTAL' });
export const UI_TO_WO_STATE = Object.freeze({ ACIK: 'acik', DEVAM_EDIYOR: 'serviste', TAMAMLANDI: 'tamamlandi', IPTAL: 'iptal' });
export const WO_TO_UI_PRIO = Object.freeze({ kritik: 'KRITIK', yuksek: 'YUKSEK', normal: 'NORMAL', dusuk: 'DUSUK' });
export const UI_TO_WO_PRIO = Object.freeze({ KRITIK: 'kritik', ACIL: 'kritik', YUKSEK: 'yuksek', NORMAL: 'normal', DUSUK: 'dusuk' });
export const WO_TO_UI_CAT = Object.freeze({ ariza: 'ARIZA', periyodik_bakim: 'BAKIM', lastik: 'BAKIM', hasar: 'MUAYENE_KUSURU', diger: 'BELGE' });
export const UI_TO_WO_CAT = Object.freeze({ ARIZA: 'ariza', BAKIM: 'periyodik_bakim', MUAYENE_KUSURU: 'hasar', BELGE: 'diger' });

export const VALID_BE_WO_CAT = new Set(['ariza', 'periyodik_bakim', 'lastik', 'hasar', 'diger']);
export const VALID_BE_WO_PRIO = new Set(['dusuk', 'normal', 'yuksek', 'kritik']);
export const VALID_BE_WO_STATE = new Set(['acik', 'serviste', 'tamamlandi', 'iptal']);
export const MAX_TICKET_MESSAGES = 30;

const TR_ASCII = { ı: 'i', ç: 'c', ğ: 'g', ö: 'o', ş: 's', ü: 'u' };
function foldAscii(raw) {
  return String(raw ?? '')
    .normalize('NFC')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\u0307/g, '')
    .replace(/[ıçğöşü]/g, (c) => TR_ASCII[c] || c);
}

export function toBackendWoCategory(raw) {
  const low = foldAscii(raw);
  if (VALID_BE_WO_CAT.has(low)) return low;
  return UI_TO_WO_CAT[low.toUpperCase()] || 'ariza';
}

export function toBackendWoPriority(raw) {
  const low = foldAscii(raw);
  if (low === 'acil') return 'kritik';
  if (VALID_BE_WO_PRIO.has(low)) return low;
  return UI_TO_WO_PRIO[low.toUpperCase()] || 'normal';
}

export function toBackendWoState(raw) {
  const low = foldAscii(raw);
  if (VALID_BE_WO_STATE.has(low)) return low;
  return UI_TO_WO_STATE[low.toUpperCase()] || 'acik';
}

export function parseNumericId(raw) {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
  const m = String(raw || '').match(/(\d+)$/);
  return m ? Number(m[1]) : null;
}

export function adaptOrganization(orgRow = null, user = null) {
  const orgId = orgRow?.org_id ?? user?.org_id ?? null;
  const unvan = orgRow?.unvan || user?.org_unvan || 'TRUSS Komuta Organizasyonu';
  const vergiNo = orgRow?.vergi_no ?? user?.org_vergi_no ?? '';
  return {
    org_id: orgId,
    kod: orgId ? `ORG-${orgId}` : 'TRUSS',
    unvan,
    vergi_dairesi: 'Kurumsal Mükellef',
    vergi_no: vergiNo || '',
    mersis: vergiNo ? `0${String(vergiNo).padEnd(10, '0')}00015` : '—',
    adres: 'Türkiye Operasyon Sahaları · Merkez Komuta',
    telefon: user?.telefon || '+90 212 000 00 00',
    eposta: user?.email || 'destek@truss.com.tr',
    plan_tipi: orgRow?.plan_tipi || 'ENTERPRISE',
    uye_sayisi: Number(orgRow?.uye_sayisi ?? 0),
    arac_sayisi: Number(orgRow?.arac_sayisi ?? 0),
    saat_dilimi: 'Europe/Istanbul · UTC+3 (sabit)',
    para_birimi: `${user?.para_birimi || 'TRY'} · ₺`,
    kvkk: {
      veri_sorumlusu: unvan,
      irtibat: 'kvkk@truss.com.tr',
      kep: 'truss@hs01.kep.tr',
      metin_surumu: 'AYD-2026.3',
      saklama: 'Konum 2 yıl · sayaç/yakıt 10 yıl (VUK) · muayene fotoğrafı 5 yıl',
    },
  };
}

export function adaptWorkOrders(woRows = [], { fin = false, today = todayISO() } = {}) {
  if (!Array.isArray(woRows)) return [];
  return woRows.map((w) => {
    const rawDurum = VALID_BE_WO_STATE.has(String(w.durum || '').toLowerCase()) ? String(w.durum).toLowerCase() : 'acik';
    const rawKat = VALID_BE_WO_CAT.has(String(w.kategori || '').toLowerCase()) ? String(w.kategori).toLowerCase() : 'ariza';
    const rawOnc = VALID_BE_WO_PRIO.has(String(w.oncelik || '').toLowerCase()) ? String(w.oncelik).toLowerCase() : 'normal';
    const uiDurum = WO_TO_UI_STATE[rawDurum] || 'ACIK';
    const kalemler = (Array.isArray(w.kalemler) ? w.kalemler : []).map((k, idx) => {
      const miktar = Number(k?.miktar ?? k?.adet ?? 1);
      const bf = fin && k?.birim_fiyat != null && Number.isFinite(Number(k.birim_fiyat)) ? Number(k.birim_fiyat) : null;
      const tutar = fin && k?.tutar != null && Number.isFinite(Number(k.tutar)) ? Number(k.tutar) : (bf != null ? Math.round(miktar * bf * 100) / 100 : null);
      const label = k?.ad || k?.aciklama || 'Kalem';
      const id = k?.kalem_id || k?.id || `K-${w.is_emri_id}-${idx + 1}`;
      return { id, kalem_id: id, ad: label, aciklama: k?.aciklama || label, tur: k?.tur || 'PARCA', miktar: Number.isFinite(miktar) ? miktar : 1, birim_fiyat: bf, tutar };
    });
    const gecmis = (Array.isArray(w.durum_gecmisi) ? w.durum_gecmisi : []).map((g) => {
      const st = String(g?.durum || 'acik').toLowerCase();
      return {
        durum: WO_TO_UI_STATE[st] || 'ACIK',
        raw_durum: st,
        zaman: g?.tarih || g?.zaman || null,
        user_id: g?.user_id != null ? Number(g.user_id) : null,
        ad_soyad: g?.ad_soyad || null,
        aciklama: g?.aciklama || null,
      };
    });
    const docKey = w.kaynak_belge_anahtari ? String(w.kaynak_belge_anahtari).trim() : null;
    const parcaNumId = w.parca_id != null && Number.isInteger(Number(w.parca_id)) && Number(w.parca_id) > 0 ? Number(w.parca_id) : null;
    return {
      id: `İE-${w.is_emri_id}`,
      is_emri_id: Number(w.is_emri_id),
      arac_num_id: w.arac_id ? Number(w.arac_id) : null,
      arac_id: w.arac_id ? `ARAC-${w.arac_id}` : null,
      surucu_id: null,
      belge_id: docKey,
      kaynak_belge_anahtari: docKey,
      parca_num_id: parcaNumId,
      parca_id: parcaNumId ? `PRC-${parcaNumId}` : null,
      baslik: w.baslik || 'İş emri',
      raw_kategori: rawKat,
      raw_oncelik: rawOnc,
      raw_durum: rawDurum,
      kategori: WO_TO_UI_CAT[rawKat] || 'ARIZA',
      durum: uiDurum,
      oncelik: WO_TO_UI_PRIO[rawOnc] || 'NORMAL',
      olusturma: String(w.olusturma_tarihi || today).slice(0, 10),
      termin: w.planlanan_tarih ? String(w.planlanan_tarih).slice(0, 10) : null,
      acan_user_id: w.acan_user_id != null ? Number(w.acan_user_id) : null,
      kaynak: w.acan_ad_soyad || 'Saha kaydı',
      servis_adi: w.servis_adi || null,
      atanan: w.servis_adi || 'Atanmadı',
      aciklama: w.aciklama || '',
      bildirilen_sayac: w.bildirilen_sayac != null ? Number(w.bildirilen_sayac) : null,
      olusulan_bakim_id: w.olusulan_bakim_id ? Number(w.olusulan_bakim_id) : null,
      red_iptal_nedeni: w.red_iptal_nedeni || null,
      tahmini_maliyet: fin && w.tahmini_maliyet != null ? Number(w.tahmini_maliyet) : null,
      gerceklesen_maliyet: fin && w.gerceklesen_maliyet != null ? Number(w.gerceklesen_maliyet) : null,
      belgeler: Array.isArray(w.belgeler) ? w.belgeler : [],
      kalemler,
      gecmis,
    };
  });
}

export function adaptTeamAndDrivers({ ekipRows = [], aracRows = [], zimmetRows = [], user = null, fin = false, resolveHasFinanceAccess }) {
  const activeZimmetByUser = new Map();
  for (const a of aracRows) {
    if (a.zimmetli_sofor_id && !a.arsivlendi_mi) {
      activeZimmetByUser.set(Number(a.zimmetli_sofor_id), { arac_id: Number(a.arac_id), plaka: a.plaka });
    }
  }
  for (const z of zimmetRows) {
    if (z.aktif && z.sofor_user_id && !activeZimmetByUser.has(Number(z.sofor_user_id))) {
      activeZimmetByUser.set(Number(z.sofor_user_id), { arac_id: Number(z.arac_id), plaka: z.plaka });
    }
  }

  const drvMap = new Map();
  for (const u of ekipRows) {
    if (u.role === 'DRIVER' && u.aktif_mi !== false) {
      const uid = Number(u.user_id);
      const zm = activeZimmetByUser.get(uid) || (Array.isArray(u.zimmetli_araclar) && u.zimmetli_araclar[0]) || null;
      drvMap.set(uid, { id: `DRV-${uid}`, user_id: uid, ad: u.ad_soyad, zimmet_plaka: zm?.plaka || null, zimmet_arac_id: zm?.arac_id || null });
    }
  }
  for (const a of aracRows) {
    if (a.zimmetli_sofor_id) {
      const uid = Number(a.zimmetli_sofor_id);
      if (!drvMap.has(uid)) drvMap.set(uid, { id: `DRV-${uid}`, user_id: uid, ad: a.zimmetli_sofor_ad || 'Sürücü', zimmet_plaka: a.plaka, zimmet_arac_id: Number(a.arac_id) });
    }
  }
  for (const z of zimmetRows) {
    if (z.sofor_user_id && z.aktif) {
      const uid = Number(z.sofor_user_id);
      if (!drvMap.has(uid)) drvMap.set(uid, { id: `DRV-${uid}`, user_id: uid, ad: z.sofor_ad_soyad || 'Sürücü', zimmet_plaka: z.plaka || null, zimmet_arac_id: Number(z.arac_id) });
    }
  }

  const ekip = ekipRows.length
    ? ekipRows.map((u) => {
        const uid = Number(u.user_id);
        const zList = Array.isArray(u.zimmetli_araclar) ? u.zimmetli_araclar : [];
        const zm = activeZimmetByUser.get(uid) || zList[0] || null;
        return {
          id: `USR-${String(uid).padStart(2, '0')}`,
          user_id: uid,
          ad: u.ad_soyad,
          eposta: u.email,
          telefon: u.telefon || null,
          rol: u.role,
          finans: resolveHasFinanceAccess(u),
          yetkiler: u.yetkiler || {},
          aktif_mi: u.aktif_mi !== false,
          surucu_id: u.role === 'DRIVER' ? `DRV-${uid}` : null,
          zimmet_plaka: zm?.plaka || null,
          zimmetli_araclar: zList,
          kayit_tarihi: u.kayit_tarihi ? String(u.kayit_tarihi).slice(0, 10) : null,
          token_version: Number(u.token_version ?? 0),
        };
      })
    : user
      ? [{
          id: `USR-${String(user.user_id).padStart(2, '0')}`,
          user_id: Number(user.user_id),
          ad: user.ad_soyad,
          eposta: user.email,
          telefon: user.telefon || null,
          rol: user.role,
          finans: fin,
          yetkiler: user.yetkiler || {},
          aktif_mi: user.aktif_mi !== false,
          surucu_id: user.role === 'DRIVER' ? `DRV-${user.user_id}` : null,
          zimmet_plaka: activeZimmetByUser.get(Number(user.user_id))?.plaka || null,
          zimmetli_araclar: [],
          kayit_tarihi: user.kayit_tarihi ? String(user.kayit_tarihi).slice(0, 10) : null,
          token_version: Number(user.token_version ?? 0),
        }]
      : [];

  return { drivers: [...drvMap.values()], ekip };
}

export function adaptFeedbackTickets(gbRows = [], { defaultOrgName = 'TRUSS' } = {}) {
  if (!Array.isArray(gbRows)) return [];
  return gbRows.map((g) => {
    const isApp = g.user_id != null;
    const senderName = g.ad_soyad || g.kullanici_ad || g.ziyaretci_ad || 'Kullanıcı';
    const contact = g.email || g.kullanici_eposta || g.ziyaretci_iletisim || '—';
    const rawMsgs = Array.isArray(g.mesajlar) ? g.mesajlar.slice(0, MAX_TICKET_MESSAGES) : [];
    const mesajlar = rawMsgs.length
      ? rawMsgs.map((m) => ({
          id: m.id || null,
          yazar: m.gonderen_ad || senderName,
          rol: m.gonderen_tip === 'ADMIN' ? 'destek' : isApp ? 'kullanici' : 'ziyaretci',
          metin: m.metin || '',
          zaman: m.tarih || g.olusturulma_tarihi || new Date().toISOString(),
        }))
      : [{ yazar: senderName, rol: isApp ? 'kullanici' : 'ziyaretci', metin: g.mesaj || '', zaman: g.olusturulma_tarihi || new Date().toISOString() }];
    return {
      id: Number(g.id),
      ref: g.referans_kodu || g.ref_kod || `TRS-${String(g.id).padStart(5, '0')}`,
      tur: String(g.kategori || 'DESTEK').toUpperCase(),
      durum: String(g.durum || 'ACIK').toUpperCase(),
      kaynak: isApp ? 'uygulama' : 'vitrin',
      baslik: g.baslik || '',
      ziyaretci_ad: senderName,
      ziyaretci_firma: g.org_ad || g.ziyaretci_firma || (isApp ? defaultOrgName : 'Vitrin Ziyaretçisi'),
      ziyaretci_iletisim: contact,
      iletisim_turu: contact.includes('@') ? 'eposta' : 'telefon',
      kullanici_id: isApp ? `USR-${String(g.user_id).padStart(2, '0')}` : null,
      user_id: isApp ? Number(g.user_id) : null,
      surucu_id: g.rol === 'DRIVER' && isApp ? `DRV-${g.user_id}` : null,
      mesaj: g.mesaj || '',
      yonetici_notu: g.yonetici_notu || null,
      olusturma: g.olusturulma_tarihi || new Date().toISOString(),
      elapsed_ms: isApp ? null : 3200,
      mesajlar,
    };
  });
}

export function adaptNotifications(bildirimRows = [], { fin = false } = {}) {
  if (!Array.isArray(bildirimRows)) return [];
  return bildirimRows
    .filter((b) => fin || b.kategori !== 'maliyet_ozeti')
    .map((b) => ({
      bildirim_id: Number(b.bildirim_id),
      kategori: b.kategori || 'sistem',
      seviye: b.seviye || 'bilgi',
      baslik: b.baslik || 'Bildirim',
      mesaj: b.mesaj || '',
      okundu_mu: Boolean(b.okundu_mu),
      link_url: b.link_url || '/app',
      arac_id: b.arac_id ? `ARAC-${b.arac_id}` : null,
      plaka: b.plaka || null,
      olusturma_tarihi: b.olusturma_tarihi || new Date().toISOString(),
    }));
}

export function adaptVaultDocuments(docRows = [], { fin = false } = {}) {
  if (!Array.isArray(docRows)) return [];
  return docRows
    .filter((d) => fin || (d.varlik_tipi !== 'yakit' && d.varlik_tipi !== 'bakim'))
    .map((d) => ({
      belge_id: Number(d.belge_id),
      arac_id: Number(d.arac_id),
      varlik_tipi: d.varlik_tipi,
      varlik_id: d.varlik_id ? Number(d.varlik_id) : null,
      nesne_anahtari: d.nesne_anahtari,
      orijinal_ad: d.orijinal_ad,
      mime_tipi: d.mime_tipi,
      boyut_bayt: Number(d.boyut_bayt || 0),
      durum: d.durum,
      yukleyen_ad: d.yukleyen_ad || 'Sistem',
      olusturma_tarihi: d.olusturma_tarihi || new Date().toISOString(),
    }));
}
