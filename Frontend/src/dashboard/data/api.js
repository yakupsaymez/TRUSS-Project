import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { getState, setState } from './store.js';
import { can } from './rbac.js';
import { todayISO, dayDiff, parseNum, addDays } from './format.js';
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

export function validateMeter(a, { tarih, deger }) {
  if (a.durum === 'ARSIV') return res(409, 'VEHICLE_ARCHIVED', `${a.kod} arşivde · sayaç yazma kilitli`);
  const v = parseNum(deger);
  if (!tarih || !/^\d{4}-\d{2}-\d{2}$/.test(tarih)) return res(422, 'TARIH_GECERSIZ', 'Tarih YYYY-AA-GG olmalı');
  if (!Number.isFinite(v)) return res(422, 'DEGER_GECERSIZ', 'Sayaç değeri sayısal olmalı');
  const today = todayISO();
  if (tarih > today) return res(422, 'GELECEK_TARIH', `${tarih} > bugün (${today}, UTC+3)`);
  const last = a.okumalar[a.okumalar.length - 1];
  if (last && tarih < last.tarih) return res(422, 'GECMIS_TARIHLI', `Son doğrulanmış okuma ${last.tarih}; geriye tarihli kayıt reddedildi`);
  if (last && v < last.deger) return res(422, 'SAYAC_KRONOLOJI_IHLALI', `${v.toLocaleString('tr-TR')} < ${last.deger.toLocaleString('tr-TR')} · sayaç geri akmaz`);
  const days = Math.max(1, last ? dayDiff(last.tarih, tarih) : 1);
  const rate = (v - (last?.deger || 0)) / days;
  const lim = METER_LIMIT[a.sayac_turu];
  if (last && rate > lim) return res(422, 'FIZIKSEL_SINIR', `${Math.round(rate).toLocaleString('tr-TR')} ${a.sayac_turu}/gün > sınır ${lim} ${a.sayac_turu}/gün`);
  return res(201, 'DOGRULANDI', `+${(v - (last?.deger || 0)).toLocaleString('tr-TR')} ${a.sayac_turu} / ${days} g · ${Math.round(rate)} ${a.sayac_turu}/gün`, { v, rate, days });
}

export async function postMeterReading(role, aracId, input) {
  if (!can(role, 'sayac.yaz')) return res(403, 'YETKI_YOK', 'sayac.yaz yetkisi yok');
  const a = findAsset(aracId);
  if (!a) return res(404, 'ARAC_YOK', 'Araç bulunamadı');
  if (role.rol === 'DRIVER' && a.zimmetli_surucu?.id !== role.surucu_id) return res(403, 'ZIMMET_DISI', 'Bu varlık size zimmetli değil');
  const r = validateMeter(a, input);
  if (!r.ok) {
    if (r.status === 422) {
      setState((S) => ({
        assets: S.assets.map((x) => (x.id === a.id ? { ...x, reddedilen: [...x.reddedilen, { tarih: input.tarih, deger: parseNum(input.deger), kod: r.code, status: 422 }] } : x)),
      }));
    }
    return r;
  }
  const v = Math.round(r.data.v);
  if (role.rol === 'SYSTEM_ADMIN' || role.rol === 'FLEET_MANAGER') {
    try {
      await api.put(
        `/araclar/${a.arac_id}`,
        {
          plaka: a.plaka || a.kod,
          marka: a.marka || a.marka_model.split(' ')[0] || 'TRUSS',
          model: a.model || a.marka_model.split(' ').slice(1).join(' ') || 'Saha',
          yil: a.model_yili || 2024,
          kategori: a.kategori_adi || a.sinif.ad,
          sayac_tipi: a.sayac_turu,
          guncel_km: a.sayac_turu === 'KM' ? v : 0,
          guncel_calisma_saati: a.sayac_turu === 'SMH' ? v : 0,
        },
        { silent403: true }
      );
    emitDataChanged(DATA_SCOPES.MOVEMENT);
      return r;
    } catch (err) {
      return normalizeApiError(err, 'SAYAC_GUNCELLEME_HATASI');
    }
  }
  setState((S) => ({
    assets: S.assets.map((x) =>
      x.id === a.id
        ? {
            ...x,
            guncel_sayac: v,
            okumalar: [...x.okumalar, { tarih: input.tarih, deger: v, kaynak: `Saha okuması · ${role.etiket}` }],
            parca_takip: x.parca_takip.map((p) => ({ ...p, kalan: p.takilma_sayac + p.omur - v })),
          }
        : x
    ),
  }));
  return r;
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
  if (fuelRows.length > 0) {
    const csvLines = ['plaka;tarih;litre;tutar;km', ...fuelRows.map((r) => `${r.kod};${r.tarih};${r.miktar};${r.tutar ?? 0};${r.sayac ?? 0}`)];
    try {
      const { data } = await api.post('/yakitlar/toplu-aktar', { csv_text: csvLines.join('\n') }, { silent403: true });
    emitDataChanged(DATA_SCOPES.MOVEMENT);
      return res(201, 'ICE_AKTARILDI', `${data?.ozet?.eklenen ?? fuelRows.length} yakıt satırı PostgreSQL defterine yazıldı`);
    } catch (err) {
      return normalizeApiError(err, 'CSV_IMPORT_FAILED');
    }
  }
  setState((s) => ({ hareketler: [...rows, ...s.hareketler].sort((x, y) => (x.tarih < y.tarih ? 1 : x.tarih > y.tarih ? -1 : 0)) }));
  return res(201, 'ICE_AKTARILDI', `${rows.length} satır deftere işlendi`);
}

export const defaultTermin = (days) => addDays(todayISO(), days);
