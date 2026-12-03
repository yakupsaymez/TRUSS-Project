import api from '@/services/api';
import { normalizeApiError } from '../../data/workOrderMutations.js';

const res = (status, code, message, data = null) => ({ ok: status < 300, status, code, message, data });

export async function previewFleetImportCsv(csvText) {
  const trimmed = String(csvText ?? '').trim();
  if (!trimmed) {
    return res(400, 'CSV_EMPTY', 'CSV içeriği boş olamaz.');
  }
  try {
    const { data } = await api.post('/araclar/toplu-onizleme', { csv_metni: csvText }, { silent403: true });
    const s = data?.summary || {};
    return res(
      200,
      'ONIZLEME_HAZIR',
      `${s.validCount ?? 0} aktarıma hazır · ${s.duplicateCount ?? 0} mükerrer · ${s.errorCount ?? 0} hatalı satır doğrulandı.`,
      data
    );
  } catch (err) {
    return normalizeApiError(err, 'CSV_PREVIEW_FAILED');
  }
}

export async function commitFleetImportCsv(csvText) {
  const trimmed = String(csvText ?? '').trim();
  if (!trimmed) {
    return res(400, 'CSV_EMPTY', 'CSV içeriği boş olamaz.');
  }
  try {
    const resp = await api.post('/araclar/toplu', { csv_metni: csvText }, { silent403: true });
    const data = resp.data;
    const s = data?.summary || {};
    return res(
      resp.status || 201,
      'ICE_AKTARILDI',
      `${s.createdCount ?? 0} araç filo envanterine aktarıldı (${s.duplicateCount ?? 0} mükerrer atlandı, ${s.errorCount ?? 0} hatalı).`,
      data
    );
  } catch (err) {
    return normalizeApiError(err, 'CSV_IMPORT_FAILED');
  }
}
