import { DOC_LABEL } from './derive.js';
import { fmtDate, nf } from './format.js';
import { defaultTermin } from './api.js';

/**
 * Ön-dolgu sözleşmesi: Uyumluluk ufku, Takvim ve Parça ekranlarından iş emri formuna giden `prefill` gövdeleri.
 * Çıktı doğrudan POST /api/is-emirleri gövdesidir; form yalnız bunu düzenler.
 */
const dlabel = (d) => (d < 0 ? `${Math.abs(d)} g gecikti` : d === 0 ? 'bugün' : `${d} g kaldı`);

export function prefillFromDoc(d) {
  const tur = d.alt_tur ? `${DOC_LABEL[d.belge_turu]} · ${d.alt_tur}` : DOC_LABEL[d.belge_turu];
  const docKey = d.kaynak_belge_anahtari || d.id;
  return {
    arac_id: d.arac_id,
    surucu_id: d.surucu_id,
    belge_id: docKey,
    kaynak_belge_anahtari: docKey,
    baslik: `${tur} yenileme — ${d.asset ? d.asset.plaka || d.asset.kod : d.driver?.ad}`,
    kategori: 'BELGE',
    oncelik: d.days <= 15 ? 'YUKSEK' : 'NORMAL',
    termin: d.days < 3 ? defaultTermin(3) : d.bitis_tarihi,
    kaynak: `Uyumluluk ufku · ${docKey}`,
    aciklama: `${tur} ${fmtDate(d.bitis_tarihi)} tarihinde ${d.days < 0 ? 'süresi doldu' : 'doluyor'} (${dlabel(d.days)}, UTC+3 takvim günü). Belge no ${d.belge_no}.`,
  };
}

export function prefillFromPart(p) {
  const a = p.asset;
  const u = a.sayac_turu;
  const over = p.kalan <= 0;
  const eta = Math.round(p.kalan / Math.max(1, a.gunluk_ort));
  return {
    arac_id: a.id,
    parca_id: p.id,
    baslik: `${p.parca_adi} değişimi — ${a.kod}`,
    kategori: 'BAKIM',
    oncelik: over || p.ratio < 0.05 ? 'YUKSEK' : 'NORMAL',
    termin: defaultTermin(over ? 2 : Math.max(3, Math.min(30, eta))),
    kaynak: `Parça ömrü takibi · ${p.id}`,
    aciklama: `${p.parca_adi}: takılma ${nf(p.takilma_sayac)} ${u}, ömür ${nf(p.omur)} ${u}, kalan ${nf(p.kalan)} ${u} (%${nf(p.ratio * 100)}). Günlük ort. ${nf(a.gunluk_ort)} ${u}.`,
  };
}

/** Takvim olayı → ilgili ön-dolgu (iş emri olayı zaten bir emirdir; ön-dolgu üretmez). */
export function prefillFromEvent(ev) {
  if (ev.kind === 'BELGE') return prefillFromDoc(ev.doc);
  if (ev.kind === 'BAKIM') return prefillFromPart(ev.part);
  return null;
}
