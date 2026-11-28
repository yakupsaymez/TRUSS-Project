import api from '@/services/api';
import { DATA_SCOPES, emitDataChanged } from '@/utils/dataEvents';
import { adaptVaultDocuments } from './liveOpsAdapter.js';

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

export async function fetchVehicleVaultDocs(aracNumId, { fin = false, signal } = {}) {
  if (!aracNumId) return [];
  try {
    const { data } = await api.get(`/belgeler?arac_id=${Number(aracNumId)}`, { signal, silent403: true });
    return adaptVaultDocuments(data?.belgeler || [], { fin });
  } catch {
    return [];
  }
}

export async function getVaultSignedAccess(belgeId, { indir = false } = {}) {
  try {
    const { data, status } = await api.get(`/belgeler/${Number(belgeId)}/erisim?indir=${indir ? '1' : '0'}`, { silent403: true });
    const normalized = { ...data, erisim_url: toSameOriginLocalUrl(data?.erisim_url) };
    return okRes(status || 200, 'IMZALI_BAGLANTI', `${data.orijinal_ad} · ${data.expires_in || 300} sn geçerli imzalı bağlantı üretildi`, normalized);
  } catch (err) {
    return errRes(err, 'VAULT_ACCESS_DENIED');
  }
}

export async function uploadAndBindVaultDocument({ aracNumId, varlikTipi, varlikId, file }) {
  if (!file) return { ok: false, status: 400, code: 'FILE_REQUIRED', message: 'Yüklenecek belge dosyası seçilmelidir.' };
  if (!varlikId) return { ok: false, status: 422, code: 'ENTITY_REQUIRED', message: 'Belgenin bağlanacağı hedef kayıt seçilmelidir.' };
  const mime = String(file.type || 'application/pdf').toLowerCase();
  try {
    const rawBytes = await file.arrayBuffer();
    const pre = await api.post(
      '/belgeler/yukleme-url',
      {
        arac_id: Number(aracNumId),
        varlik_tipi: varlikTipi,
        varlik_id: Number(varlikId),
        orijinal_ad: file.name || 'belge.pdf',
        mime_tipi: mime,
        boyut_bayt: rawBytes.byteLength,
      },
      { silent403: true }
    );
    const { belge_id, nesne_anahtari, surucu, yukleme } = pre.data;
    const putResp = await fetch(toSameOriginLocalUrl(yukleme.url), {
      method: yukleme.method || 'PUT',
      headers: yukleme.headers || { 'Content-Type': mime },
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
      return { ok: false, status: putResp.status, code: bodyCode, message: bodyMsg };
    }
    const bound = await api.post(
      `/belgeler/${belge_id}/bagla`,
      { varlik_tipi: varlikTipi, varlik_id: Number(varlikId) },
      { silent403: true }
    );
    emitDataChanged(DATA_SCOPES.DOCUMENT);
    return okRes(201, 'BELGE_YUKLENDI', `${file.name} (${surucu.toUpperCase()}) yüklendi ve bağlandı`, {
      belge: bound.data?.belge,
      belge_id,
      nesne_anahtari,
      surucu,
    });
  } catch (err) {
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
