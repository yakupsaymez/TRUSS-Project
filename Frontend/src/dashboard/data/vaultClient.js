import api from '../../services/api.js';
import { DATA_SCOPES, emitDataChanged } from '../../utils/dataEvents.js';
import { adaptVaultDocuments } from './liveOpsAdapter.js';

export const MAX_VAULT_FILE_BYTES = 10 * 1024 * 1024;
const EXT_TO_MIME = Object.freeze({
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
});
const ALLOWED_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const HANDOVER_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const okRes = (status, code, message, data = null) => ({ ok: true, status, code, message, data });
const errRes = (err, fallbackCode = 'VAULT_ERROR') => {
  const status = err?.response?.status || err?.status || 500;
  const body = err?.response?.data || {};
  return {
    ok: false,
    status,
    code: body.code || err?.code || fallbackCode,
    message: body.message || err?.message || 'Belge kasası işlemi başarısız.',
    data: body,
  };
};

export const VAULT_ENTITY_LABELS = Object.freeze({
  arac: 'Araç Belgesi',
  is_emri: 'İş Emri',
  bakim: 'Bakım Kaydı',
  yakit: 'Yakıt Fişi',
  zimmet: 'Zimmet Muayenesi',
});

const toSameOriginLocalUrl = (rawUrl) => {
  if (typeof rawUrl !== 'string' || !rawUrl.includes('/api/belgeler/local-nesne')) return rawUrl;
  if (typeof import.meta !== 'undefined' && import.meta.env?.DEV) return rawUrl;
  try {
    const u = new URL(rawUrl, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
    return `${u.pathname}${u.search}`;
  } catch {
    return rawUrl;
  }
};

export function validateVaultFileBeforeRead(file, varlikTipi) {
  if (!file) {
    return { ok: false, status: 400, code: 'FILE_REQUIRED', message: 'Yüklenecek belge dosyası seçilmelidir.' };
  }
  const size = Number(file.size ?? 0);
  if (!Number.isInteger(size) || size < 1 || size > MAX_VAULT_FILE_BYTES) {
    return { ok: false, status: 400, code: 'INVALID_FILE_SIZE', message: 'Dosya boyutu 1 bayt ile 10 MB arasında olmalıdır.' };
  }
  const extMatch = String(file.name || '').trim().toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';
  const rawType = String(file.type || '').trim().toLowerCase();
  const mime = rawType || EXT_TO_MIME[ext] || '';
  const allowedSet = varlikTipi === 'zimmet' ? HANDOVER_MIMES : ALLOWED_MIMES;
  if (!allowedSet.has(mime) || (ext && EXT_TO_MIME[ext] && EXT_TO_MIME[ext] !== mime)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_MIME_TYPE',
      message: varlikTipi === 'zimmet'
        ? 'Zimmet muayenesi için yalnızca JPG, PNG veya WEBP görseli yüklenebilir.'
        : 'Yalnızca PDF, JPG, PNG veya WEBP dosyası yüklenebilir.',
    };
  }
  return { ok: true, mime, size };
}

export async function fetchVehicleVaultDocs(aracNumId, { fin = false, signal } = {}) {
  if (!aracNumId) return [];
  try {
    const { data } = await api.get(`/belgeler?arac_id=${Number(aracNumId)}`, { signal, silent403: true });
    return adaptVaultDocuments(data?.belgeler || [], { fin });
  } catch {
    return [];
  }
}

export async function getVaultSignedAccess(belgeId, { indir = false, signal } = {}) {
  try {
    const { data, status } = await api.get(`/belgeler/${Number(belgeId)}/erisim?indir=${indir ? '1' : '0'}`, { signal, silent403: true });
    const normalized = { ...data, erisim_url: toSameOriginLocalUrl(data?.erisim_url) };
    return okRes(status || 200, 'IMZALI_BAGLANTI', `${data.orijinal_ad} · ${data.expires_in || 300} sn geçerli imzalı bağlantı üretildi`, normalized);
  } catch (err) {
    return errRes(err, 'VAULT_ACCESS_DENIED');
  }
}

/**
 * FE-BUG-15: Dosya boyutu ve MIME/uzantı kontrolü arrayBuffer() çağrısından ÖNCE yapılır;
 * yükleme (PUT) veya bağlama (POST /bagla) adımı hata verirse sunucudaki 'yukleniyor' satırı atomik silinir.
 */
export async function uploadAndBindVaultDocument({ aracNumId, varlikTipi, varlikId, file, orijinalAd }) {
  if (!varlikId) {
    return { ok: false, status: 422, code: 'ENTITY_REQUIRED', message: 'Belgenin bağlanacağı hedef kayıt seçilmelidir.' };
  }
  const precheck = validateVaultFileBeforeRead(file, varlikTipi);
  if (!precheck.ok) return precheck;
  const docName = String(orijinalAd || file.name || 'belge.pdf').trim().slice(0, 180) || 'belge.pdf';

  let createdBelgeId = null;
  const cleanupOrphanDraft = async () => {
    if (!createdBelgeId) return;
    const idToDelete = createdBelgeId;
    createdBelgeId = null;
    await api.delete(`/belgeler/${Number(idToDelete)}`, { silent403: true }).catch(() => null);
  };

  try {
    const rawBytes = await file.arrayBuffer();
    const pre = await api.post(
      '/belgeler/yukleme-url',
      {
        arac_id: Number(aracNumId),
        varlik_tipi: varlikTipi,
        varlik_id: Number(varlikId),
        orijinal_ad: docName,
        mime_tipi: precheck.mime,
        boyut_bayt: rawBytes.byteLength,
      },
      { silent403: true }
    );
    const { belge_id, nesne_anahtari, surucu, yukleme } = pre.data;
    createdBelgeId = belge_id;

    const putResp = await fetch(toSameOriginLocalUrl(yukleme.url), {
      method: yukleme.method || 'PUT',
      headers: yukleme.headers || { 'Content-Type': precheck.mime },
      body: rawBytes,
    });
    if (!putResp.ok) {
      let bodyMsg = `Yükleme başarısız (${putResp.status})`;
      let bodyCode = 'UPLOAD_PUT_FAILED';
      try {
        const j = await putResp.json();
        if (j?.message) bodyMsg = j.message;
        if (j?.code) bodyCode = j.code;
      } catch { /* non-json */ }
      await cleanupOrphanDraft();
      return { ok: false, status: putResp.status, code: bodyCode, message: bodyMsg };
    }

    const bound = await api.post(
      `/belgeler/${belge_id}/bagla`,
      { varlik_tipi: varlikTipi, varlik_id: Number(varlikId) },
      { silent403: true }
    );
    createdBelgeId = null;
    emitDataChanged(DATA_SCOPES.DOCUMENT);
    return okRes(201, 'BELGE_YUKLENDI', `${file.name} (${surucu.toUpperCase()}) yüklendi ve bağlandı`, {
      belge: bound.data?.belge,
      belge_id,
      nesne_anahtari,
      surucu,
    });
  } catch (err) {
    await cleanupOrphanDraft();
    return errRes(err, 'VAULT_UPLOAD_FAILED');
  }
}

export async function deleteVaultDocument(belgeId) {
  try {
    const { data, status } = await api.delete(`/belgeler/${Number(belgeId)}`, { silent403: true });
    emitDataChanged(DATA_SCOPES.DOCUMENT);
    return okRes(status || 200, 'BELGE_SILINDI', data?.message || 'Belge silindi.');
  } catch (err) {
    return errRes(err, 'VAULT_DELETE_FAILED');
  }
}
