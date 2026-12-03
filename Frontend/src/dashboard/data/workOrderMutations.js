import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { getState } from './store.js';
import { can } from './rbac.js';
import { todayISO, parseNum } from './format.js';
import { woTotal, WO_LABEL } from './derive.js';
import { parseMeterValue, parseTrDecimal } from '../lib/parseMeter.js';
import { validateVaultFileBeforeRead, uploadAndBindVaultDocument } from './vaultClient.js';
import {
  parseNumericId,
  toBackendWoCategory,
  toBackendWoPriority,
  toBackendWoState,
} from './liveOpsAdapter.js';

const res = (status, code, message, data = null) => ({ ok: status < 300, status, code, message, data });

const TR_ERR_WORDS = {
  Arac: 'Araç', arac: 'araç', Araci: 'Aracı', araci: 'aracı', Bakim: 'Bakım', bakim: 'bakım', Parca: 'Parça', parca: 'parça',
  Yakit: 'Yakıt', yakit: 'yakıt', kaydi: 'kaydı', Kaydi: 'Kaydı', kayit: 'kayıt', Kayit: 'Kayıt',
  bulunamadi: 'bulunamadı', Bulunamadi: 'Bulunamadı', Gecersiz: 'Geçersiz', gecersiz: 'geçersiz',
  guncellendi: 'güncellendi', olusturuldu: 'oluşturuldu', duzenlemek: 'düzenlemek', icin: 'için',
  hatasi: 'hatası', Hatasi: 'Hatası', sayac: 'sayaç', Sayac: 'Sayaç', bagli: 'bağlı',
};
const TR_ERR_RE = new RegExp(`(?<![\\p{L}\\p{N}_])(${Object.keys(TR_ERR_WORDS).join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
export const localizeApiMessage = (msg) => String(msg || '').replace(TR_ERR_RE, (m) => TR_ERR_WORDS[m] || m);

export function normalizeApiError(err, fallbackCode = 'API_ERROR') {
  const status = err?.response?.status || 500;
  const data = err?.response?.data || {};
  const code =
    data.code ||
    (status === 409 ? 'CONFLICT' : status === 403 ? 'FORBIDDEN_ROLE' : status === 422 ? 'VALIDATION_ERROR' : status === 400 ? 'BAD_REQUEST' : fallbackCode);
  return res(status, code, localizeApiMessage(data.message || err?.message || 'İşlem tamamlanamadı.'), data);
}

const findAsset = (id) => getState().assets.find((a) => a.id === id || a.arac_id === Number(id));
const findWo = (id) => getState().is_emirleri.find((w) => w.id === id || w.is_emri_id === Number(id));

export async function createWorkOrderLive(role, p = {}) {
  if (!can(role, 'is_emri.ac')) return res(403, 'YETKI_YOK', 'İş emri açma yetkiniz bulunmuyor.');
  const errs = {};
  const baslik = String(p.baslik || '').trim();
  if (baslik.length < 3) errs.baslik = 'Başlık en az 3 karakter olmalı';
  const aracNumId = parseNumericId(p.arac_id);
  if (!aracNumId) errs.arac_id = 'Varlık seçilmeli';
  const isDriver = role.rol === 'DRIVER';
  if (!isDriver && p.termin && !/^\d{4}-\d{2}-\d{2}$/.test(p.termin)) errs.termin = 'Termin tarihi YYYY-AA-GG olmalı';
  if (Object.keys(errs).length) return res(422, 'DOGRULAMA', Object.values(errs)[0], { errs });

  const a = findAsset(p.arac_id);
  const parcaNumId = parseNumericId(p.parca_id);
  const docKey = String(p.kaynak_belge_anahtari || p.belge_id || '').trim() || undefined;
  const body = {
    arac_id: aracNumId,
    baslik,
    kategori: toBackendWoCategory(p.kategori),
    oncelik: toBackendWoPriority(p.oncelik),
    aciklama: String(p.aciklama || '').trim() || undefined,
    bildirilen_sayac: a?.guncel_sayac ?? undefined,
    ...(parcaNumId ? { parca_id: parcaNumId } : {}),
    ...(docKey ? { kaynak_belge_anahtari: docKey } : {}),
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
    return res(403, 'YETKI_YOK', 'İş emri durumunu güncelleme yetkiniz bulunmuyor.');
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
      const tutarPayload = role.finans ? { tutar: opts.tutar != null ? Number(opts.tutar) : (woTotal(wo) || Number(wo.tahmini_maliyet || 0)) } : {};
      const servisPayload = wo.servis_adi ? { servis_adi: wo.servis_adi } : {};
      const { data } = await api.post(
        `/is-emirleri/${woNumId}/tamamla`,
        { tarih: opts.tarih || todayISO(), sayac_degeri: sayac, ...tutarPayload, islem_tipi: wo.baslik, ...servisPayload, notlar: opts.notlar ?? (wo.aciklama || undefined) },
        { silent403: true }
      );
      emitDataChanged(DATA_SCOPES.WORK_ORDER);
      return res(200, 'TAMAMLANDI', `${wo.id} tamamlandı · Bakım #${data?.bakim?.bakim_id || '—'} üretildi`, data);
    }
    if (targetBe === 'iptal') {
      const neden = String(opts.red_iptal_nedeni || '').trim();
      if (neden.length < 3) return res(422, 'IPTAL_NEDENI_ZORUNLU', 'İş emri iptali için en az 3 karakterlik iptal nedeni girilmelidir.');
      await api.post(`/is-emirleri/${woNumId}/iptal`, { red_iptal_nedeni: neden }, { silent403: true });
      emitDataChanged(DATA_SCOPES.WORK_ORDER);
      return res(200, 'IPTAL_EDILDI', `${wo.id} → ${WO_LABEL.IPTAL}`);
    }
    return res(400, 'INVALID_TRANSITION', 'Geçersiz durum geçişi');
  } catch (err) {
    return normalizeApiError(err, 'WORKORDER_TRANSITION_FAILED');
  }
}

export async function completeWorkOrderDetailedLive(role, wo, asset, { form, resetPartIds = [], invoiceFile = null, completedBakimId = null, onCompleted }) {
  if (!can(role, 'bakim')) return res(403, 'YETKI_YOK', 'Bakım işlemleri yetkiniz bulunmuyor.');
  if (invoiceFile) {
    const precheck = validateVaultFileBeforeRead(invoiceFile, 'bakim');
    if (!precheck.ok) return precheck;
  }
  const woNumId = wo.is_emri_id || parseNumericId(wo.id);
  const aracNumId = Number(asset?.arac_id || wo.arac_num_id);
  let targetBakimId = completedBakimId ? Number(completedBakimId) : null;

  if (!targetBakimId) {
    const sayacTipi = asset?.sayac_turu === 'SMH' ? 'SMH' : 'KM';
    const sayacVal = parseMeterValue(form.sayac_degeri, sayacTipi);
    if (sayacVal === null) {
      return res(400, 'INVALID_ODOMETER', sayacTipi === 'SMH' ? 'SMH çalışma saati en fazla 1 ondalık içerebilir.' : 'KM sayaçlı araçlarda sayaç tam sayı olmalıdır.');
    }
    const tarih = String(form.tarih || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tarih)) return res(400, 'INVALID_DATE', 'Geçerli bir kapanış tarihi seçilmelidir.');
    let tutarPayload = {};
    if (role.finans) {
      const rawTutar = String(form.tutar ?? '').trim();
      const tutarVal = rawTutar === '' ? 0 : parseTrDecimal(rawTutar);
      if (tutarVal === null || tutarVal < 0) return res(400, 'INVALID_AMOUNT', 'Geçerli bir kapanış tutarı (₺ >= 0) girilmelidir.');
      tutarPayload = { tutar: tutarVal, fatura_no: String(form.fatura_no || '').trim() || null };
    }
    const cleanResetIds = Array.isArray(resetPartIds) ? [...new Set(resetPartIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
    try {
      const { data } = await api.post(
        `/is-emirleri/${woNumId}/tamamla`,
        {
          tarih,
          sayac_degeri: sayacVal,
          servis_adi: String(form.servis_adi || '').trim() || undefined,
          notlar: String(form.notlar || '').trim() || undefined,
          sifirla_parcalar: cleanResetIds,
          ...tutarPayload,
        },
        { silent403: true }
      );
      targetBakimId = Number(data?.bakim_id || data?.bakim?.bakim_id || data?.is_emri?.olusulan_bakim_id);
      if (targetBakimId > 0) onCompleted?.(targetBakimId);
    } catch (err) {
      return normalizeApiError(err, 'WORKORDER_COMPLETE_FAILED');
    }
  }

  if (invoiceFile && role.finans && targetBakimId > 0 && aracNumId > 0) {
    const upRes = await uploadAndBindVaultDocument({ aracNumId, varlikTipi: 'bakim', varlikId: targetBakimId, file: invoiceFile });
    if (!upRes.ok) {
      emitDataChanged(DATA_SCOPES.WORK_ORDER);
      return { ok: false, partialBakimId: targetBakimId, status: upRes.status, code: upRes.code, message: `İş emri tamamlandı (Bakım #${targetBakimId}) ancak fatura yüklenemedi: ${upRes.message}` };
    }
  }

  emitDataChanged(DATA_SCOPES.WORK_ORDER);
  return res(200, 'TAMAMLANDI', `${wo.id} tamamlandı · Bakım #${targetBakimId || '—'} üretildi`, { bakim_id: targetBakimId });
}

export async function updateWorkOrderDetailedLive(role, wo, draft) {
  if (!can(role, 'bakim')) return res(403, 'YETKI_YOK', 'Bakım işlemleri yetkiniz bulunmuyor.');
  const woNumId = wo.is_emri_id || parseNumericId(wo.id);
  const baslik = String(draft.baslik || '').trim();
  if (baslik.length < 2) return res(422, 'DOGRULAMA', 'Başlık en az 2 karakter olmalıdır.');

  const kalemler = [];
  for (let i = 0; i < (draft.kalemler || []).length; i += 1) {
    const k = draft.kalemler[i];
    const ad = String(k.ad || '').trim();
    if (ad.length < 2) return res(422, 'INVALID_ITEM_LABEL', `Kalem #${i + 1} açıklaması en az 2 karakter olmalıdır.`);
    const miktar = parseTrDecimal(k.miktar);
    if (miktar === null || miktar <= 0) return res(422, 'INVALID_ITEM_QTY', `Kalem #${i + 1} miktarı 0'dan büyük olmalıdır.`);
    let priceField = {};
    if (role.finans) {
      const bf = String(k.birim_fiyat ?? '').trim() === '' ? 0 : parseTrDecimal(k.birim_fiyat);
      if (bf === null || bf < 0) return res(422, 'INVALID_ITEM_PRICE', `Kalem #${i + 1} birim fiyatı geçersiz.`);
      priceField = { birim_fiyat: bf };
    }
    kalemler.push({ kalem_id: k.kalem_id || k.id, ad, aciklama: ad, tur: k.tur || 'PARCA', miktar, ...priceField });
  }

  try {
    const { data } = await api.patch(
      `/is-emirleri/${woNumId}`,
      {
        baslik,
        kategori: toBackendWoCategory(draft.kategori || wo.raw_kategori || wo.kategori),
        aciklama: String(draft.aciklama || '').trim() || null,
        oncelik: toBackendWoPriority(draft.oncelik),
        durum: draft.durum === 'serviste' || draft.durum === 'acik' ? draft.durum : undefined,
        servis_adi: String(draft.servis_adi || '').trim() || null,
        planlanan_tarih: String(draft.termin || '').trim() || null,
        kalemler,
      },
      { silent403: true }
    );
    emitDataChanged(DATA_SCOPES.WORK_ORDER);
    return res(200, 'IS_EMRI_GUNCELLENDI', `${wo.id} güncellendi`, data?.is_emri);
  } catch (err) {
    return normalizeApiError(err, 'WORKORDER_UPDATE_FAILED');
  }
}

const serializeExistingItems = (wo, canFinance) =>
  (Array.isArray(wo.kalemler) ? wo.kalemler : []).map((x) => ({
    kalem_id: x.kalem_id || x.id, ad: x.ad || x.aciklama, aciklama: x.aciklama || x.ad,
    tur: x.tur || 'PARCA', miktar: Number(x.miktar || 1),
    ...(canFinance && x.birim_fiyat != null ? { birim_fiyat: Number(x.birim_fiyat) } : {}),
  }));

export async function addCostItemLive(role, idOrWo, item = {}) {
  if (!can(role, 'is_emri.yonet')) return res(403, 'YETKI_YOK', 'İş emri maliyet kalemi yönetme yetkiniz bulunmuyor.');
  const wo = typeof idOrWo === 'object' ? idOrWo : findWo(idOrWo);
  if (!wo) return res(404, 'WORKORDER_NOT_FOUND', 'İş emri bulunamadı');
  const miktar = parseNum(item.miktar);
  const ad = String(item.ad ?? item.aciklama ?? '').trim();
  if (ad.length < 2) return res(422, 'DOGRULAMA', 'Kalem açıklaması en az 2 karakter olmalı');
  if (!(miktar > 0)) return res(422, 'DOGRULAMA', 'Miktar > 0 olmalı');

  let priceField = {};
  if (role.finans) {
    const birim_fiyat = item.birim_fiyat === '' || item.birim_fiyat == null ? 0 : parseNum(item.birim_fiyat);
    if (!(birim_fiyat >= 0)) return res(422, 'DOGRULAMA', 'Birim fiyat ≥ 0 olmalı');
    priceField = { birim_fiyat };
  }

  const woNumId = wo.is_emri_id || parseNumericId(wo.id);
  const nextKalemler = [
    ...serializeExistingItems(wo, role.finans),
    { kalem_id: `KLM-${Date.now().toString(36).toUpperCase()}`, ad, aciklama: ad, tur: item.tur || 'PARCA', miktar, ...priceField },
  ];
  try {
    await api.patch(`/is-emirleri/${woNumId}`, { kalemler: nextKalemler }, { silent403: true });
    emitDataChanged(DATA_SCOPES.WORK_ORDER);
    return res(200, 'KALEM_EKLENDI', `${wo.id} · ${ad} eklendi`);
  } catch (err) {
    return normalizeApiError(err, 'WORKORDER_COST_FAILED');
  }
}

export async function removeCostItemLive(role, idOrWo, kalemId) {
  if (!can(role, 'is_emri.yonet')) return res(403, 'YETKI_YOK', 'İş emri maliyet kalemi yönetme yetkiniz bulunmuyor.');
  const wo = typeof idOrWo === 'object' ? idOrWo : findWo(idOrWo);
  if (!wo) return res(404, 'WORKORDER_NOT_FOUND', 'İş emri bulunamadı');
  const woNumId = wo.is_emri_id || parseNumericId(wo.id);
  const nextKalemler = serializeExistingItems(wo, role.finans).filter((x) => x.kalem_id !== kalemId);
  try {
    await api.patch(`/is-emirleri/${woNumId}`, { kalemler: nextKalemler }, { silent403: true });
    emitDataChanged(DATA_SCOPES.WORK_ORDER);
    return res(200, 'KALEM_SILINDI', `${wo.id} · kalem kaldırıldı`);
  } catch (err) {
    return normalizeApiError(err, 'WORKORDER_COST_FAILED');
  }
}
