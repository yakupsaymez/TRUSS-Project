import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { parseTrDecimal } from '../../lib/parseMeter.js';
import { resolveVehicleSite } from '../../lib/tenantSites.js';
import { buildTenantSites, resolveTenantMapBounds } from '../../data/liveProjectionHelpers.js';
import { setState } from '../../data/store.js';
import { normalizeApiError } from '../../data/useCommandMutations.js';

export function parseCoordInput(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim().replace(/\s+/g, '');
  if (!s || !/^-?\d+(?:[.,]\d+)?$/.test(s)) return null;
  const commaNormalized = s.replace('.', ',');
  return parseTrDecimal(commaNormalized);
}

export function validateLocationForm({ enlemRaw, boylamRaw, konumAdi = '' }) {
  const lat = parseCoordInput(enlemRaw);
  const lng = parseCoordInput(boylamRaw);
  if (lat === null || lng === null) {
    return { ok: false, status: 422, code: 'INVALID_COORDINATES', message: 'Enlem ve boylam alanlarına geçerli sayısal koordinat girin (ör. 40,8028 / 29,4307).' };
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { ok: false, status: 422, code: 'INVALID_COORDINATES', message: 'Koordinatlar geçerli coğrafi aralık [-90..90, -180..180] dışında.' };
  }
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) {
    return { ok: false, status: 422, code: 'NULL_ISLAND_FORBIDDEN', message: '(0, 0) Null-Island koordinatı geçersizdir; gerçek saha konumu girin.' };
  }
  const cleanLabel = String(konumAdi ?? '').trim();
  if (cleanLabel.length > 160) {
    return { ok: false, status: 422, code: 'LOCATION_LABEL_TOO_LONG', message: 'Konum etiketi en fazla 160 karakter olabilir.' };
  }
  return {
    ok: true,
    enlem: Math.round(lat * 1e6) / 1e6,
    boylam: Math.round(lng * 1e6) / 1e6,
    konum_adi: cleanLabel || null,
  };
}

function patchStoreVehicleLocation(aracNumId, row) {
  const enlem = row?.son_enlem != null ? Number(row.son_enlem) : null;
  const boylam = row?.son_boylam != null ? Number(row.son_boylam) : null;
  const son_konum_adi = row?.son_konum_adi || null;
  const konum_zamani = row?.son_konum_zamani ? Date.parse(row.son_konum_zamani) : null;

  setState((S) => {
    const nextAssets = (S.assets || []).map((a) => {
      if (Number(a.arac_id) !== Number(aracNumId)) return a;
      const saha = resolveVehicleSite({ son_konum_adi }, enlem, boylam);
      return { ...a, enlem, boylam, son_konum_adi, konum_zamani, saha };
    });
    const sites = buildTenantSites(nextAssets);
    const mapBounds = resolveTenantMapBounds(nextAssets);
    return { assets: nextAssets, sites, mapBounds };
  });
}

export async function updateVehicleLocationLive(aracNumId, payload) {
  try {
    const { data } = await api.put(`/araclar/${Number(aracNumId)}/konum`, payload, { silent403: true });
    if (data?.arac) patchStoreVehicleLocation(aracNumId, data.arac);
    emitDataChanged(DATA_SCOPES.VEHICLE);
    return {
      ok: true,
      status: 200,
      code: payload?.temizle ? 'KONUM_TEMIZLENDI' : 'KONUM_GUNCELLENDI',
      message: data?.message || 'Araç konumu güncellendi.',
      data,
    };
  } catch (err) {
    return normalizeApiError(err, 'KONUM_GUNCELLEME_HATASI');
  }
}
