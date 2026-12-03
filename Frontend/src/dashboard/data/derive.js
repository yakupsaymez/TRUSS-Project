import { dayDiff, addDays } from './format.js';
import { compareTr } from '../lib/parseMeter.js';

export const BUCKETS = [
  { id: 'GECIKMIS', ad: 'Gecikmiş', aralik: '< 0 g', tone: 'sig' },
  { id: 'KRITIK', ad: 'Kritik', aralik: '0–15 g', tone: 'amb' },
  { id: 'YAKLASAN', ad: 'Yaklaşan', aralik: '16–30 g', tone: 'amb2' },
  { id: 'GUVENLI', ad: 'Güvenli', aralik: '> 30 g', tone: 'mute' },
];
export const bucketOf = (days) => (days < 0 ? 'GECIKMIS' : days <= 15 ? 'KRITIK' : days <= 30 ? 'YAKLASAN' : 'GUVENLI');

export const DOC_LABEL = { MUAYENE: 'Muayene', TRAFIK_SIGORTASI: 'Trafik Sigortası', KASKO: 'Kasko', SURUCU_BELGESI: 'Sürücü Belgesi' };
export const DOC_LANES = ['MUAYENE', 'TRAFIK_SIGORTASI', 'KASKO'];

export const STATUS_LABEL = { AKTIF: 'AKTİF', BOSTA: 'BOŞTA', BAKIMDA: 'BAKIMDA', ARSIV: 'ARŞİV' };
export const WO_LABEL = { ACIK: 'Açık', DEVAM_EDIYOR: 'Devam ediyor', TAMAMLANDI: 'Tamamlandı', IPTAL: 'İptal' };
export const WO_FLOW = ['ACIK', 'DEVAM_EDIYOR', 'TAMAMLANDI'];
export const WO_TONE = { ACIK: 'amb', DEVAM_EDIYOR: 'ok', TAMAMLANDI: 'mute', IPTAL: 'line' };
export const WO_LIVE = (w) => w.durum === 'ACIK' || w.durum === 'DEVAM_EDIYOR';
export const woTotal = (w) => {
  const items = Array.isArray(w?.kalemler) ? w.kalemler : [];
  const priced = items.filter((k) => k?.tutar != null || k?.birim_fiyat != null);
  if (priced.length > 0) {
    return Math.round(priced.reduce((s, k) => s + (k.tutar != null ? Number(k.tutar) : Number(k.miktar || 0) * Number(k.birim_fiyat || 0)), 0) * 100) / 100;
  }
  const scalar = w?.gerceklesen_maliyet ?? w?.tahmini_maliyet;
  return scalar != null && Number.isFinite(Number(scalar)) ? Number(scalar) : 0;
};
export const PRIO_LABEL = { KRITIK: 'KRİTİK', YUKSEK: 'YÜKSEK', NORMAL: 'NORMAL', DUSUK: 'DÜŞÜK' };
export const CAT_LABEL = { ARIZA: 'Arıza', BAKIM: 'Bakım', LASTIK: 'Lastik / Palet', BELGE: 'Belge', MUAYENE_KUSURU: 'Muayene kusuru' };
export const resolveWoUiCat = (w) => (w?.raw_kategori === 'lastik' ? 'LASTIK' : (w?.kategori || 'ARIZA'));
export const COST_LABEL = { PARCA: 'Parça', ISCILIK: 'İşçilik', HARICI: 'Harici servis' };

export const meterUnit = (a) => a.sayac_turu;
export const consUnit = (a) => (a.sayac_turu === 'KM' ? 'L/100km' : 'L/SMH');
export const assetLabel = (a) => (a.plaka && a.plaka !== a.kod ? a.plaka : a.seri_no || a.alt_etiket || a.plaka || a.kod);

/**
 * BUG-18: Aylık filo toplamı. KM ve SMH havuzları birim maliyet hesabında kesin ayrılır;
 * karışık havuzda toplam_tutar / (toplam_km + toplam_smh) BÖLMESİ KESİNLİKLE YASAKTIR.
 */
export function aggregateMonthly(assets, months) {
  let hasKm = false;
  let hasSmh = false;
  for (const a of assets) {
    if (a.sayac_turu === 'SMH') hasSmh = true;
    else hasKm = true;
  }
  const mixedPool = hasKm && hasSmh;

  return months.map((ym, k) => {
    let yakit = 0, bakim = 0, litre = 0, n = 0;
    let kmYakit = 0, kmBakim = 0, kmKullanim = 0;
    let smhYakit = 0, smhBakim = 0, smhKullanim = 0;
    for (const a of assets) {
      const m = a.tco[k];
      yakit += m.yakit;
      bakim += m.bakim;
      litre += m.litre;
      if (m.kullanim > 0) n += 1;
      if (a.sayac_turu === 'SMH') {
        smhYakit += m.yakit;
        smhBakim += m.bakim;
        smhKullanim += m.kullanim;
      } else {
        kmYakit += m.yakit;
        kmBakim += m.bakim;
        kmKullanim += m.kullanim;
      }
    }
    const toplam = yakit + bakim;
    const kmToplam = kmYakit + kmBakim;
    const smhToplam = smhYakit + smhBakim;
    const kmBirim = kmKullanim > 0 ? kmToplam / kmKullanim : 0;
    const smhBirim = smhKullanim > 0 ? smhToplam / smhKullanim : 0;
    const kullanim = mixedPool ? 0 : (hasSmh ? smhKullanim : kmKullanim);
    const birim = mixedPool ? null : (kullanim > 0 ? toplam / kullanim : 0);
    return {
      ym, yakit, bakim, litre, n, toplam, kullanim, birim,
      kmToplam, kmKullanim, kmBirim, smhToplam, smhKullanim, smhBirim,
    };
  });
}

/** Sunucu NUMERIC aylik-trend (12 ay) toplamlarını KM ve SMH paydalarını karıştırmadan birleştirir. */
export function mergeServerTrend(clientSeries, aylikTrend, meter = 'ALL') {
  if (!Array.isArray(aylikTrend) || !aylikTrend.length) return clientSeries;
  const byAy = new Map(aylikTrend.map((r) => [String(r.ay), r]));
  return clientSeries.map((m) => {
    const srv = byAy.get(m.ym);
    if (!srv) return m;
    const srvKmYakit = Number(srv.km_yakit ?? srv.toplam_yakit) || 0;
    const srvKmBakim = Number(srv.km_bakim ?? srv.toplam_bakim) || 0;
    const srvSmhYakit = Number(srv.smh_yakit ?? 0) || 0;
    const srvSmhBakim = Number(srv.smh_bakim ?? 0) || 0;
    const kmToplam = srvKmYakit + srvKmBakim;
    const smhToplam = srvSmhYakit + srvSmhBakim;
    const kmKullanim = srv.km_kullanim != null ? Number(srv.km_kullanim) || 0 : m.kmKullanim;
    const smhKullanim = srv.smh_kullanim != null ? Number(srv.smh_kullanim) || 0 : m.smhKullanim;
    const kmBirim = kmKullanim > 0 ? kmToplam / kmKullanim : 0;
    const smhBirim = smhKullanim > 0 ? smhToplam / smhKullanim : 0;

    if (meter === 'KM') {
      const litre = Number(srv.km_litre ?? srv.toplam_litre) || 0;
      return { ...m, yakit: srvKmYakit, bakim: srvKmBakim, litre, toplam: kmToplam, kullanim: kmKullanim, birim: kmBirim, kmToplam, kmKullanim, kmBirim };
    }
    if (meter === 'SMH') {
      const litre = Number(srv.smh_litre ?? 0) || 0;
      return { ...m, yakit: srvSmhYakit, bakim: srvSmhBakim, litre, toplam: smhToplam, kullanim: smhKullanim, birim: smhBirim, smhToplam, smhKullanim, smhBirim };
    }
    const yakit = Number(srv.toplam_yakit) || 0;
    const bakim = Number(srv.toplam_bakim) || 0;
    const litre = Number(srv.toplam_litre) || 0;
    return {
      ...m, yakit, bakim, litre, toplam: yakit + bakim,
      kullanim: 0, birim: null,
      kmToplam, kmKullanim, kmBirim, smhToplam, smhKullanim, smhBirim,
    };
  });
}

export function assetMonthly(a) {
  return a.tco.map((m) => {
    const toplam = m.yakit + m.bakim;
    const birim = m.kullanim ? toplam / m.kullanim : 0;
    return {
      ...m, n: 1, toplam, birim,
      kmToplam: a.sayac_turu === 'KM' ? toplam : 0,
      kmKullanim: a.sayac_turu === 'KM' ? m.kullanim : 0,
      kmBirim: a.sayac_turu === 'KM' ? birim : 0,
      smhToplam: a.sayac_turu === 'SMH' ? toplam : 0,
      smhKullanim: a.sayac_turu === 'SMH' ? m.kullanim : 0,
      smhBirim: a.sayac_turu === 'SMH' ? birim : 0,
    };
  });
}

export function complianceDocs(belgeler, assets, drivers, today) {
  const ids = new Set(assets.map((a) => a.id));
  const byId = new Map(assets.map((a) => [a.id, a]));
  const drvIds = new Set(assets.map((a) => a.zimmetli_surucu?.id));
  const drvById = new Map(drivers.map((d) => [d.id, d]));
  return belgeler
    .filter((b) => (b.arac_id ? ids.has(b.arac_id) : drvIds.has(b.surucu_id)))
    .map((b) => {
      const days = dayDiff(today, b.bitis_tarihi);
      const asset = b.arac_id ? byId.get(b.arac_id) : null;
      const driver = b.surucu_id ? drvById.get(b.surucu_id) : null;
      return { ...b, days, bucket: bucketOf(days), asset, driver, hedef: asset ? `${asset.kod} · ${assetLabel(asset)}` : driver?.ad ?? '—' };
    })
    .sort((x, y) => x.days - y.days);
}

export function partsFlat(assets) {
  const out = [];
  for (const a of assets) for (const p of a.parca_takip) if (p.omur > 0) out.push({ ...p, asset: a, ratio: p.kalan / p.omur });
  return out.sort((x, y) => x.ratio - y.ratio);
}

export function fillsFlat(assets) {
  const out = [];
  for (const a of assets) for (const f of a.dolumlar) out.push({ ...f, asset: a });
  return out;
}

export const sapmaLabel = (pct) => {
  if (pct == null || !Number.isFinite(Number(pct))) return 'Eşik yok';
  const n = Number(pct);
  return `${n >= 0 ? '+' : '−'}%${Math.abs(n).toFixed(1).replace('.', ',')}`;
};
export const zLabel = sapmaLabel;

/** BUG-19: Satır uyarı özeti — yakıt alarmı yalnız durum === 'acik' (aktif_anomali === true) olduğunda tetiklenir. */
export function assetAlerts(a, docs) {
  const mine = docs.filter((d) => d.arac_id === a.id);
  const worstDoc = mine.length ? mine.reduce((m, d) => (d.days < m.days ? d : m)) : null;
  const openAnoms = a.dolumlar.filter((f) => f.aktif_anomali === true);
  const hasFuelAlarm = openAnoms.length > 0;
  const maxSapma = hasFuelAlarm
    ? openAnoms.reduce((m, f) => Math.max(m, Number.isFinite(Number(f.sapma_yuzdesi)) ? Number(f.sapma_yuzdesi) : 0), 0)
    : null;
  const minPart = a.parca_takip.length ? a.parca_takip.reduce((m, p) => (p.kalan / p.omur < m.kalan / m.omur ? p : m)) : null;
  const level = (worstDoc && worstDoc.days < 0) || hasFuelAlarm || (minPart && minPart.kalan <= 0)
    ? 'sig'
    : (worstDoc && worstDoc.days <= 15) || (minPart && minPart.kalan / minPart.omur < 0.1)
      ? 'amb'
      : null;
  return { worstDoc, hasFuelAlarm, maxSapma, minPart, level };
}

export function calendarEvents(docs, parts, wos, byId, today) {
  const ev = [];
  for (const d of docs) ev.push({ id: d.id, tarih: d.bitis_tarihi, kind: 'BELGE', title: `${DOC_LABEL[d.belge_turu]}${d.alt_tur ? ` · ${d.alt_tur}` : ''}`, hedef: d.hedef, days: d.days, doc: d });
  for (const p of parts) {
    if (p.ratio > 0.35) continue;
    const g = Math.round(p.kalan / Math.max(1, p.asset.gunluk_ort));
    ev.push({ id: p.id, tarih: addDays(today, g), kind: 'BAKIM', title: p.parca_adi, hedef: `${p.asset.kod} · ${assetLabel(p.asset)}`, days: g, part: p });
  }
  for (const w of wos) {
    if (!WO_LIVE(w) || !w.termin) continue;
    const a = byId.get(w.arac_id);
    ev.push({ id: w.id, tarih: w.termin, kind: 'IS_EMRI', title: w.baslik, hedef: a ? `${a.kod} · ${w.id}` : w.id, days: dayDiff(today, w.termin), wo: w });
  }
  return ev.sort((x, y) => compareTr(x.tarih, y.tarih) || compareTr(x.title, y.title));
}
