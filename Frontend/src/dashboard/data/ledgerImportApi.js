import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { can } from './rbac.js';
import { normalizeApiError } from './workOrderMutations.js';

const res = (status, code, message, data = null) => ({ ok: status < 300, status, code, message, data });

function checkModePerm(role, mode) {
  if (!can(role, 'hareket.ice_aktar')) {
    return res(403, 'YETKI_YOK', 'hareket.ice_aktar yetkisi bulunmuyor.');
  }
  if (mode === 'YAKIT' && role?.yetkiler?.yakit === false && role?.rol !== 'SYSTEM_ADMIN') {
    return res(403, 'FORBIDDEN_PERMISSION', 'Yakıt içe aktarma yetkiniz bulunmuyor.');
  }
  if (mode === 'BAKIM' && role?.yetkiler?.bakim === false && role?.rol !== 'SYSTEM_ADMIN') {
    return res(403, 'FORBIDDEN_PERMISSION', 'Bakım içe aktarma yetkiniz bulunmuyor.');
  }
  return null;
}

export async function previewLedgerImport(role, mode, csvText) {
  const permErr = checkModePerm(role, mode);
  if (permErr) return permErr;
  const trimmed = String(csvText ?? '').trim();
  if (!trimmed) return res(400, 'CSV_EMPTY', 'CSV içeriği boş olamaz.');
  const url = mode === 'BAKIM' ? '/bakimlar/toplu-onizleme' : '/yakitlar/toplu-onizleme';
  try {
    const { data } = await api.post(url, { csv_text: csvText }, { silent403: true });
    const ozet = data?.ozet || {};
    return res(
      200,
      'ONIZLEME_HAZIR',
      `${ozet.gecerli ?? 0} geçerli · ${ozet.mukerrer ?? 0} mükerrer · ${ozet.hatali ?? 0} hatalı satır doğrulandı.`,
      data
    );
  } catch (err) {
    return normalizeApiError(err, 'CSV_PREVIEW_FAILED');
  }
}

export async function commitLedgerImport(role, mode, csvText) {
  const permErr = checkModePerm(role, mode);
  if (permErr) return permErr;
  const trimmed = String(csvText ?? '').trim();
  if (!trimmed) return res(400, 'CSV_EMPTY', 'CSV içeriği boş olamaz.');
  const url = mode === 'BAKIM' ? '/bakimlar/toplu' : '/yakitlar/toplu';
  const label = mode === 'BAKIM' ? 'bakım' : 'yakıt';
  try {
    const { data } = await api.post(url, { csv_text: csvText }, { silent403: true });
    emitDataChanged(DATA_SCOPES.MOVEMENT);
    const eklenen = data?.ozet?.eklenen ?? 0;
    const mukerrer = data?.ozet?.mukerrer ?? 0;
    const hatali = data?.ozet?.hatali ?? 0;
    return res(
      201,
      'ICE_AKTARILDI',
      `${eklenen} ${label} satırı PostgreSQL defterine yazıldı (${mukerrer} mükerrer, ${hatali} hatalı).`,
      data
    );
  } catch (err) {
    return normalizeApiError(err, 'CSV_IMPORT_FAILED');
  }
}
