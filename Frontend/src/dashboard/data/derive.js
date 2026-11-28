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
export const DOC_LANES = ['MUAYENE', 'TRAFIK_SIGORTASI', 'KASKO', 'SURUCU_BELGESI'];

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
export const CAT_LABEL = { ARIZA: 'Arıza', BAKIM: 'Bakım', BELGE: 'Belge', MUAYENE_KUSURU: 'Muayene kusuru' };
export const COST_LABEL = { PARCA: 'Parça', ISCILIK: 'İşçilik', HARICI: 'Harici servis' };

export const meterUnit = (a) => a.sayac_turu;
export const consUnit = (a) => (a.sayac_turu === 'KM' ? 'L/100km' : 'L/SMH');
export const assetLabel = (a) => (a.plaka && a.plaka !== a.kod ? a.plaka : a.seri_no || a.alt_etiket || a.plaka || a.kod);

/** Aylık filo toplamı (yakıt + bakım/onarım + kullanım) ve birim maliyet. */
export function aggregateMonthly(assets, months) {
  return months.map((ym, k) => {
    let yakit = 0;
    let bakim = 0;
    let kullanim = 0;
    let litre = 0;
    let n = 0;
    for (const a of assets) {
      const m = a.tco[k];
      yakit += m.yakit;
      bakim += m.bakim;
      kullanim += m.kullanim;
      litre += m.litre;
      if (m.kullanim > 0) n++;
    }
    const toplam = yakit + bakim;
    return { ym, yakit, bakim, kullanim, litre, n, toplam, birim: kullanim ? toplam / kullanim : 0 };
  });
}

/** Sunucu NUMERIC aylik-trend (12 ay) toplamlarını istemci 250-satır penceresinin üstüne bindirir. */
export function mergeServerTrend(clientSeries, aylikTrend, meter = 'ALL') {
  if (!Array.isArray(aylikTrend) || !aylikTrend.length) return clientSeries;
  const byAy = new Map(aylikTrend.map((r) => [String(r.ay), r]));
  return clientSeries.map((m) => {
    const srv = byAy.get(m.ym);
    if (!srv) return m;
    const yakit = Number(meter === 'KM' ? srv.km_yakit ?? srv.toplam_yakit : meter === 'SMH' ? srv.smh_yakit ?? 0 : srv.toplam_yakit) || 0;
    const bakim = Number(meter === 'KM' ? srv.km_bakim ?? srv.toplam_bakim : meter === 'SMH' ? srv.smh_bakim ?? 0 : srv.toplam_bakim) || 0;
    const litre = Number(meter === 'KM' ? srv.km_litre ?? srv.toplam_litre : meter === 'SMH' ? srv.smh_litre ?? 0 : srv.toplam_litre) || 0;
    const toplam = yakit + bakim;
    return { ...m, yakit, bakim, litre, toplam, birim: m.kullanim ? toplam / m.kullanim : 0 };
  });
}

export function assetMonthly(a) {
  return a.tco.map((m) => {
    const toplam = m.yakit + m.bakim;
    return { ...m, n: 1, toplam, birim: m.kullanim ? toplam / m.kullanim : 0 };
  });
}

/** Araç + sürücü belgelerini kalan takvim günüyle döndürür (DRIVER kapsamında yalnız kendi belgeleri). */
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

export const zLabel = (z) => `${z >= 0 ? '+' : '−'}${Math.abs(z).toFixed(1).replace('.', ',')}σ`;

/** Satır uyarı özeti (filo matrisi + harita). */
export function assetAlerts(a, docs) {
  const mine = docs.filter((d) => d.arac_id === a.id);
  const worstDoc = mine.length ? mine.reduce((m, d) => (d.days < m.days ? d : m)) : null;
  const maxZ = a.dolumlar.reduce((m, f) => (f.z > m ? f.z : m), -9);
  const minPart = a.parca_takip.length ? a.parca_takip.reduce((m, p) => (p.kalan / p.omur < m.kalan / m.omur ? p : m)) : null;
  const level = (worstDoc && worstDoc.days < 0) || maxZ > 2 || (minPart && minPart.kalan <= 0) ? 'sig' : (worstDoc && worstDoc.days <= 15) || (minPart && minPart.kalan / minPart.omur < 0.1) ? 'amb' : null;
  return { worstDoc, maxZ, minPart, level };
}

/** UTC+3 planlama takvimi: belge bitişleri + parça ömrü tahmini bakım günü + açık iş emri terminleri. */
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
