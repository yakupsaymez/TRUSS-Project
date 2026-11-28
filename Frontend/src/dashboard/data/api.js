import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { getState, setState } from './store.js';
import { can } from './rbac.js';
import { todayISO, dayDiff, addDays } from './format.js';
import { parseMeterValue } from '../lib/parseMeter.js';
import {
  normalizeApiError,
  createWorkOrderLive,
  transitionWorkOrderLive,
  addCostItemLive,
  assignDriverLive,
  toggleArchiveLive,
  updateUserLive,
  updateOrgLive,
} from './useCommandMutations.js';

export const ENDPOINTS = {
  araclar: 'GET /api/araclar',
  aracSayac: 'POST /api/araclar/:id/sayac',
  aracSayacGecmisi: 'GET /api/araclar/:id/sayac-gecmisi',
  aracArsiv: 'PATCH /api/araclar/:id/arsiv',
  belgeler: 'GET /api/belgeler',
  belgeYukleme: 'POST /api/belgeler/yukleme-url',
  belgeErisim: 'GET /api/belgeler/:id/erisim',
  isEmirleri: 'GET /api/is-emirleri',
  isEmriAc: 'POST /api/is-emirleri',
  isEmriTamamla: 'POST /api/is-emirleri/:id/tamamla',
  talepler: 'GET /api/geri-bildirim',
  zimmet: 'POST /api/admin/assign',
  kullaniciRol: 'PUT /api/admin/users/:id/role',
  kullaniciDurum: 'PATCH /api/admin/users/:id/status',
  profil: 'PATCH /api/users/me',
  organizasyon: 'PUT /api/admin/organization',
};

const res = (status, code, message, data) => ({ ok: status < 300, status, code, message, data });
export const METER_LIMIT = { KM: 1500, SMH: 24 };
const findAsset = (id) => getState().assets.find((a) => a.id === id || a.arac_id === Number(id));

export function validateMeter(a, { tarih, deger }, readings = null) {
  if (a.durum === 'ARSIV') return res(409, 'VEHICLE_ARCHIVED', `${a.kod} arşivde · sayaç yazma kilitli`);
  if (!tarih || !/^\d{4}-\d{2}-\d{2}$/.test(tarih)) return res(422, 'TARIH_GECERSIZ', 'Tarih YYYY-AA-GG olmalı');
  const v = parseMeterValue(deger, a.sayac_turu);
  if (v === null) {
    const hint = a.sayac_turu === 'SMH' ? 'en fazla 1 ondalıklı sayı (ör. 6420,4)' : 'tam sayı KM (ör. 184250)';
    return res(422, 'DEGER_GECERSIZ', `Geçersiz sayaç değeri · ${hint} girin`);
  }
  const today = todayISO();
  if (tarih > today) return res(422, 'FUTURE_DATE', `${tarih} > bugün (${today}, UTC+3)`);

  const pts = (Array.isArray(readings) ? readings : a.okumalar || [])
    .filter((p) => p && p.tarih && Number.isFinite(Number(p.deger)))
    .sort((x, y) => x.tarih.localeCompare(y.tarih) || Number(x.deger) - Number(y.deger));

  let alt = 0;
  let ust = null;
  for (const p of pts) {
    if (p.tarih <= tarih && Number(p.deger) > alt) alt = Number(p.deger);
    if (p.tarih > tarih && (ust === null || Number(p.deger) < ust)) ust = Number(p.deger);
  }
  if (ust === null && tarih >= today) {
    alt = Math.max(alt, Number(a.guncel_sayac || 0));
  }
  if (v < alt || (ust !== null && v > ust)) {
    const aralik = ust === null ? `en az ${alt.toLocaleString('tr-TR')}` : `${alt.toLocaleString('tr-TR')} – ${ust.toLocaleString('tr-TR')}`;
    return res(422, 'SAYAC_KRONOLOJI_IHLALI', `${v.toLocaleString('tr-TR')} ${a.sayac_turu} izinli aralığın dışında (${aralik})`);
  }

  const prevPt = [...pts].reverse().find((p) => p.tarih <= tarih) || null;
  const days = Math.max(1, prevPt ? dayDiff(prevPt.tarih, tarih) : 1);
  const delta = Math.max(0, v - Number(prevPt?.deger ?? a.guncel_sayac ?? 0));
  const rate = delta / days;
  return res(201, 'DOGRULANDI', `${v.toLocaleString('tr-TR')} ${a.sayac_turu} (${tarih}) kronolojiye uygun`, { v, rate, days });
}

export async function fetchVehicleMeterHistory(aracNumId, signal) {
  const { data } = await api.get(`/araclar/${Number(aracNumId)}/sayac-gecmisi`, { signal, silent403: true });
  const rows = Array.isArray(data?.okumalar) ? data.okumalar : [];
  const labelMap = { MANUEL: 'Saha okuması', YAKIT: 'Yakıt fişi', BAKIM: 'Bakım kaydı', MUAYENE: 'Zimmet muayenesi', IS_EMRI: 'İş emri kapanışı' };
  return rows
    .map((r) => ({
      id: r.ref_id ? `OK-${r.kaynak}-${r.ref_id}` : undefined,
      tarih: String(r.okuma_tarihi || '').slice(0, 10),
      deger: Number(r.sayac_degeri),
      kaynak: labelMap[r.kaynak] || r.kaynak || 'Okuma',
    }))
    .filter((p) => p.tarih && Number.isFinite(p.deger))
    .sort((a, b) => a.tarih.localeCompare(b.tarih) || a.deger - b.deger);
}

export async function postMeterReading(role, aracId, input, readings = null) {
  if (!can(role, 'sayac.yaz')) return res(403, 'YETKI_YOK', 'sayac.yaz yetkisi yok');
  const a = findAsset(aracId);
  if (!a) return res(404, 'ARAC_YOK', 'Araç bulunamadı');
  if (role.rol === 'DRIVER' && a.zimmetli_surucu?.id !== role.surucu_id) return res(403, 'ZIMMET_DISI', 'Bu varlık size zimmetli değil');

  const parsedCandidate = parseMeterValue(input.deger, a.sayac_turu);
  const r = validateMeter(a, input, readings);
  if (!r.ok) {
    if (r.status === 422 && parsedCandidate !== null && Number.isFinite(parsedCandidate)) {
      setState((S) => ({
        assets: S.assets.map((x) =>
          x.id === a.id ? { ...x, reddedilen: [...x.reddedilen, { tarih: input.tarih, deger: parsedCandidate, kod: r.code, status: 422 }] } : x
        ),
      }));
    }
    return r;
  }

  try {
    const { data } = await api.post(
      `/araclar/${a.arac_id}/sayac`,
      { sayac_degeri: r.data.v, okuma_tarihi: input.tarih, notlar: input.notlar || undefined },
      { silent403: true }
    );
    emitDataChanged(DATA_SCOPES.VEHICLE);
    const saved = data?.okuma?.sayac_degeri ?? r.data.v;
    return res(201, 'DOGRULANDI', `${Number(saved).toLocaleString('tr-TR')} ${a.sayac_turu} (${input.tarih}) PostgreSQL'e kaydedildi`, data);
  } catch (err) {
    const norm = normalizeApiError(err, 'SAYAC_GUNCELLEME_HATASI');
    if (norm.status === 422 && parsedCandidate !== null && Number.isFinite(parsedCandidate)) {
      setState((S) => ({
        assets: S.assets.map((x) =>
          x.id === a.id ? { ...x, reddedilen: [...x.reddedilen, { tarih: input.tarih, deger: parsedCandidate, kod: norm.code, status: 422 }] } : x
        ),
      }));
    }
    return norm;
  }
}

export function assertWritable(role, aracId) {
  const a = findAsset(aracId);
  if (!can(role, 'arac.yaz') && role.rol !== 'DRIVER') return res(403, 'YETKI_YOK', 'arac.yaz yetkisi yok');
  if (a?.durum === 'ARSIV') return res(409, 'VEHICLE_ARCHIVED', `${a.kod} arşivde · kayıt salt-okunur`);
  return res(200, 'YAZILABILIR', 'ok');
}

export const toggleArchive = toggleArchiveLive;
export const createWorkOrder = createWorkOrderLive;
export const transitionWorkOrder = transitionWorkOrderLive;
export const addCostItem = addCostItemLive;
export const assignDriver = assignDriverLive;
export const updateUser = updateUserLive;
export const updateOrg = updateOrgLive;

export async function importLedger(role, rows) {
  if (!can(role, 'hareket.ice_aktar')) return res(403, 'YETKI_YOK', 'hareket.ice_aktar yetkisi yok');
  const fuelRows = (rows || []).filter((r) => r.tur === 'YAKIT' && r.kod && r.miktar > 0);
  if (fuelRows.length === 0) {
    return res(422, 'DESTEKLENMEYEN_SATIR', 'Yalnız doğrulanmış YAKIT satırları toplu içe aktarılabilir.');
  }
  const csvLines = [
    'plaka;tarih;litre;tutar;km;istasyon;fatura_no',
    ...fuelRows.map((r) => `${r.kod};${r.tarih};${r.miktar};${r.tutar ?? 0};${r.sayac ?? ''};${(r.aciklama || '').replace(/;/g, ',')};${(r.belge_no || '').replace(/;/g, ',')}`),
  ];
  try {
    const { data } = await api.post('/yakitlar/toplu-aktar', { csv_text: csvLines.join('\n') }, { silent403: true });
    emitDataChanged(DATA_SCOPES.MOVEMENT);
    return res(201, 'ICE_AKTARILDI', `${data?.ozet?.eklenen ?? 0} yakıt satırı PostgreSQL defterine yazıldı`);
  } catch (err) {
    return normalizeApiError(err, 'CSV_IMPORT_FAILED');
  }
}

export const defaultTermin = (days) => addDays(todayISO(), days);
