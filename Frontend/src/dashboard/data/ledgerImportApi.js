import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { can } from './rbac.js';
import { normalizeApiError } from './workOrderMutations.js';

const res = (status, code, message, data = null) => ({ ok: status < 300, status, code, message, data });

function checkModePerm(role, mode) {
  if (!can(role, 'hareket.ice_aktar')) {
    return res(403, 'YETKI_YOK', 'Toplu hareket içe aktarma yetkiniz bulunmuyor.');
  }
  if (mode === 'YAKIT' && role?.yetkiler?.yakit === false && role?.rol !== 'SYSTEM_ADMIN') {
    return res(403, 'FORBIDDEN_PERMISSION', 'Yakıt içe aktarma yetkiniz bulunmuyor.');
  }
  if (mode === 'BAKIM' && role?.yetkiler?.bakim === false && role?.rol !== 'SYSTEM_ADMIN') {
    return res(403, 'FORBIDDEN_PERMISSION', 'Bakım içe aktarma yetkiniz bulunmuyor.');
  }
  return null;
}

const buildFuelPayload = (mode, csvText, options = {}) => (
  mode === 'BAKIM'
    ? { csv_text: csvText }
    : {
        csv_text: csvText,
        ...(options?.sourceProfile ? { sourceProfile: options.sourceProfile } : {}),
        ...(options?.dedupeMode ? { dedupeMode: options.dedupeMode } : {}),
      }
);

export async function previewLedgerImport(role, mode, csvText, options = {}) {
  const permErr = checkModePerm(role, mode);
  if (permErr) return permErr;
  const trimmed = String(csvText ?? '').trim();
  if (!trimmed) return res(400, 'CSV_EMPTY', 'CSV içeriği boş olamaz.');
  const url = mode === 'BAKIM' ? '/bakimlar/toplu-onizleme' : '/yakitlar/toplu-onizleme';
  try {
    const { data } = await api.post(url, buildFuelPayload(mode, csvText, options), { silent403: true });
    const ozet = data?.ozet || {};
    const skipped = data?.skippedDuplicates ?? ozet.mukerrer ?? 0;
    return res(
      200,
      'ONIZLEME_HAZIR',
      `${ozet.gecerli ?? 0} geçerli · ${skipped} mükerrer · ${ozet.hatali ?? 0} hatalı satır doğrulandı.`,
      data
    );
  } catch (err) {
    return normalizeApiError(err, 'CSV_PREVIEW_FAILED');
  }
}

export async function commitLedgerImport(role, mode, csvText, options = {}) {
  const permErr = checkModePerm(role, mode);
  if (permErr) return permErr;
  const trimmed = String(csvText ?? '').trim();
  if (!trimmed) return res(400, 'CSV_EMPTY', 'CSV içeriği boş olamaz.');
  const url = mode === 'BAKIM' ? '/bakimlar/toplu' : '/yakitlar/toplu';
  const label = mode === 'BAKIM' ? 'bakım' : 'yakıt';
  try {
    const resp = await api.post(url, buildFuelPayload(mode, csvText, options), { silent403: true });
    const data = resp.data;
    emitDataChanged(DATA_SCOPES.MOVEMENT);
    const eklenen = data?.insertedCount ?? data?.ozet?.eklenen ?? 0;
    const mukerrer = data?.skippedDuplicates ?? data?.ozet?.mukerrer ?? 0;
    const hatali = data?.ozet?.hatali ?? 0;
    return res(
      resp.status || 201,
      'ICE_AKTARILDI',
      `${eklenen} ${label} kaydı hareket defterine işlendi (${mukerrer} mükerrer, ${hatali} hatalı).`,
      data
    );
  } catch (err) {
    return normalizeApiError(err, 'CSV_IMPORT_FAILED');
  }
}
