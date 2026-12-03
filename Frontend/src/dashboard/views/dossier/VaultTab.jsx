import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DATA_SCOPES, subscribeDataChanged } from '@/utils/dataEvents';
import { useDash } from '../../shell/context.js';
import { Tag, Field } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import { DOC_LABEL, bucketOf } from '../../data/derive.js';
import { dayDiff, fmtDate, fmtStamp, isoDateTR, nf } from '../../data/format.js';
import {
  VAULT_ENTITY_LABELS,
  getVaultUploadTypes,
  buildVaultEntityOptions,
  canDeleteVaultDoc,
  fetchVehicleVaultDocs,
  getVaultSignedAccess,
  uploadAndBindVaultDocument,
  deleteVaultDocument,
} from '../../data/vaultClient.js';

const LazyVaultAssetUploader = lazy(() => import('../../components/dossier/VaultAssetUploader.jsx'));
const DOC_PAGE = 40;

/** S3 SigV4 / HMAC belge kasası (`belge_kasasi`): listeleme, imzalı yükleme/bağlama, imzalı erişim ve silme. */
export default function VaultTab({ a, S, externalDocs = null, onVaultChanged }) {
  const { toast, finance, role, user } = useDash();
  const [docState, setDocState] = useState(null);
  const localDocs = docState?.aracId === a.arac_id ? docState.list : null;
  const vaultDocs = localDocs ?? externalDocs ?? [];
  const [visibleCount, setVisibleCount] = useState(DOC_PAGE);
  const [signed, setSigned] = useState(null);
  const activeSigned = signed?.doc?.arac_id === a.arac_id ? signed : null;
  const [now, setNow] = useState(() => Date.now());
  const [varlikTipi, setVarlikTipi] = useState('is_emri');
  const [varlikId, setVarlikId] = useState('');
  const [busy, setBusy] = useState(false);

  const isArchived = a.durum === 'ARSIV';
  const allowedTypes = useMemo(() => getVaultUploadTypes(role, finance), [role, finance]);
  const effectiveType = allowedTypes.some(([k]) => k === varlikTipi) ? varlikTipi : (allowedTypes[0]?.[0] || '');

  const complianceDocs = useMemo(
    () => S.belgeler.filter((b) => b.arac_id === a.id).map((b) => {
      const bitis = isoDateTR(b.bitis_tarihi);
      return { ...b, bitis_tarihi: bitis, days: dayDiff(S.today, bitis) };
    }),
    [S.belgeler, S.today, a.id]
  );

  const entityOptions = useMemo(() => buildVaultEntityOptions(effectiveType, a, S.is_emirleri), [effectiveType, S.is_emirleri, a]);
  const effectiveVarlikId = entityOptions.some(([id]) => id === varlikId) ? varlikId : (entityOptions[0]?.[0] || '');
  const reqSeqRef = useRef(0);

  const loadVault = useCallback(async (signal) => {
    const seq = ++reqSeqRef.current;
    const targetId = a.arac_id;
    const list = await fetchVehicleVaultDocs(targetId, { fin: finance, signal });
    if (!signal?.aborted && seq === reqSeqRef.current) setDocState({ aracId: targetId, list });
  }, [a.arac_id, finance]);

  useEffect(() => {
    let ctrl = null;
    if (externalDocs === null) { ctrl = new AbortController(); loadVault(ctrl.signal); }
    else setDocState(null);
    const unsub = subscribeDataChanged([DATA_SCOPES.ALL, DATA_SCOPES.DOCUMENT, DATA_SCOPES.VEHICLE], () => {
      if (ctrl) ctrl.abort();
      ctrl = new AbortController();
      loadVault(ctrl.signal);
    });
    return () => { if (ctrl) ctrl.abort(); unsub(); };
  }, [loadVault, externalDocs]);

  useEffect(() => {
    if (!activeSigned) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [activeSigned]);

  const signAccess = async (doc, indir = false) => {
    if (busy) return;
    setBusy(true);
    const r = await getVaultSignedAccess(doc.belge_id, { indir });
    setBusy(false);
    toast(r);
    if (r.ok && r.data) setSigned({ doc, data: r.data, at: Date.now(), ttl: Number(r.data.expires_in || 300) });
  };

  const onUploadFile = async (e) => {
    const inputEl = e.currentTarget;
    const file = inputEl.files?.[0];
    if (!file || busy || isArchived || !effectiveType) return;
    setBusy(true);
    try {
      const { compressFieldImage } = await import('../../../utils/compressFieldImage.js');
      const readyFile = await compressFieldImage(file);
      const r = await uploadAndBindVaultDocument({ aracNumId: a.arac_id, varlikTipi: effectiveType, varlikId: effectiveVarlikId, file: readyFile });
      toast(r);
      if (r.ok) { await loadVault(); onVaultChanged?.(); }
    } finally { inputEl.value = ''; setBusy(false); }
  };

  const onDelete = async (doc) => {
    if (busy) return;
    setBusy(true);
    const r = await deleteVaultDocument(doc.belge_id);
    setBusy(false);
    toast(r);
    if (r.ok) {
      if (activeSigned?.doc?.belge_id === doc.belge_id) setSigned(null);
      await loadVault();
      onVaultChanged?.();
    }
  };

  const left = activeSigned ? Math.max(0, activeSigned.ttl - Math.round((now - activeSigned.at) / 1000)) : 0;
  const canManageVehicleDoc = can(role, 'arac.yaz') && !isArchived;
  const shownDocs = vaultDocs.slice(0, visibleCount);
  const totalDocs = Math.max(vaultDocs.length, finance ? Number(a._totals?.docs ?? vaultDocs.length) : vaultDocs.length);
  const hasMoreDocs = vaultDocs.length > shownDocs.length || totalDocs > vaultDocs.length;

  return (
    <div className="dx-stack">
      {canManageVehicleDoc && (
        <Suspense fallback={null}>
          <LazyVaultAssetUploader aracNumId={a.arac_id} plaka={a.kod} onUploaded={async () => { await loadVault(); onVaultChanged?.(); }} />
        </Suspense>
      )}
      <section className="dx-sub">
        <h3 className="dx-h3"><span>YÜKLE</span> İmzalı kurumsal belge kasası</h3>
        {isArchived ? (
          <p className="dx-lockline" data-testid="vault-archived-readonly">409 VEHICLE_ARCHIVED · Arşivli varlıkta belge yükleme kapalıdır (salt-okunur).</p>
        ) : !allowedTypes.length ? (
          <p className="dx-lockline">Belge yüklemek için gerekli alt modül yetkisi kapalı (salt-okunur).</p>
        ) : (
          <div className="dx-mform">
            <Field label="Belge Kategorisi">
              <select value={effectiveType} onChange={(e) => setVarlikTipi(e.target.value)} aria-label="Belge varlık tipi">
                {allowedTypes.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
            <Field label="İlişkili Kayıt">
              <select value={effectiveVarlikId} onChange={(e) => setVarlikId(e.target.value)} aria-label="Belge hedef kaydı">
                {entityOptions.length ? entityOptions.map(([id, label]) => (
                  <option key={id} value={id}>
                    {String(label || '').replace(/\bTESLIM_ALMA\b|\bTESLIM\b/g, 'Teslim Alma').replace(/\bTESLIM_ETME\b|\bIADE\b/g, 'Teslim Etme')}
                  </option>
                )) : <option value="">Uygun hedef kayıt yok</option>}
              </select>
            </Field>
            <label className={`dx-btn dx-btn--solid dx-file ${busy || !effectiveVarlikId ? 'is-dis' : ''}`}>
              {busy ? 'YÜKLENİYOR…' : 'BELGE YÜKLE ↑'}
              <input type="file" accept={effectiveType === 'zimmet' ? 'image/jpeg,image/png,image/webp' : 'application/pdf,image/jpeg,image/png,image/webp'} disabled={busy || !effectiveVarlikId} onChange={onUploadFile} data-testid="vault-file-input" />
            </label>
          </div>
        )}
      </section>

      <section className="dx-sub">
        <h3 className="dx-h3"><span>BELGE KASASI</span> Kayıtlı Belgeler · Gösterilen {shownDocs.length} / Toplam {totalDocs}</h3>
        <ul className="dx-vault" data-testid="vault-doc-list">
          {shownDocs.map((d) => {
            const catLabel = VAULT_ENTITY_LABELS[d.varlik_tipi] || { TESLIM_ALMA: 'Teslim Alma', TESLIM_ETME: 'Teslim Etme', MUAYENE: 'Araç Muayenesi', SIGORTA: 'Trafik Sigortası', KASKO: 'Kasko Poliçesi', RUHSAT: 'Araç Ruhsatı' }[d.varlik_tipi] || d.varlik_tipi;
            const titleText = String(d.orijinal_ad || '').replace(/\bTESLIM_ALMA\b/g, 'Teslim Alma').replace(/\bTESLIM_ETME\b/g, 'Teslim Etme');
            return (
              <li key={d.belge_id} className={activeSigned?.doc?.belge_id === d.belge_id ? 'is-on' : ''}>
                <span className="dx-vault__t">
                  <b>{titleText} <Tag tone="ok">{catLabel}</Tag></b>
                  <small>Belge #{d.belge_id} · {nf(Math.max(1, d.boyut_bayt / 1024), 1)} KB · {fmtStamp(d.olusturma_tarihi)} · TRT</small>
                </span>
                <span className="dx-vault__d">
                  <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={busy} onClick={() => signAccess(d, false)} data-testid={`btn-vault-sign-${d.belge_id}`}>İMZALI BAĞLANTI</button>
                  {canDeleteVaultDoc(d, { role, user, asset: a, isEmirleri: S.is_emirleri }) && (
                    <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={() => onDelete(d)} data-testid={`btn-vault-delete-${d.belge_id}`}>SİL</button>
                  )}
                </span>
              </li>
            );
          })}
          {!shownDocs.length && <li className="dx-empty">Bu varlık için belge kasasında kayıtlı dosya yok.</li>}
        </ul>
        {hasMoreDocs && (
          <div className="dx-more">
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => { setVisibleCount((n) => n + DOC_PAGE); if (totalDocs > vaultDocs.length) a._loadMore?.('docs'); }} data-testid="btn-vault-load-more">
              DAHA FAZLA YÜKLE ({shownDocs.length} / {totalDocs})
            </button>
          </div>
        )}
      </section>

      {activeSigned && (
        <section className="dx-sig" data-testid="vault-signed-panel">
          <header>
            <span>İMZALI ERİŞİM · #{activeSigned.doc.belge_id} · {activeSigned.doc.mime_tipi}</span>
            <b className={left < 60 ? 'is-amb' : ''}>{String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}</b>
          </header>
          <p className="dx-sig__url">{activeSigned.data.erisim_url}</p>
          <dl>
            <div><dt>Depolama Anahtarı</dt><dd>{activeSigned.data.nesne_anahtari}</dd></div>
            <div><dt>Dosya Adı</dt><dd>{activeSigned.data.orijinal_ad}</dd></div>
          </dl>
          <div className="dx-sig__a">
            <a href={activeSigned.data.erisim_url} target="_blank" rel="noreferrer" className="dx-btn dx-btn--xs dx-btn--line">BELGEYİ AÇ / İNDİR ↗</a>
            <span>Önbelleksiz güvenli bağlantı</span>
          </div>
        </section>
      )}

      <section className="dx-sub">
        <h3 className="dx-h3"><span>YASAL VADE</span> Muayene · Sigorta · Kasko (UTC+3)</h3>
        <ul className="dx-vault">
          {complianceDocs.map((d) => {
            const b = bucketOf(d.days);
            return (
              <li key={d.id}>
                <span className="dx-vault__t"><b>{DOC_LABEL[d.belge_turu] || { MUAYENE: 'Araç Muayenesi', SIGORTA: 'Trafik Sigortası', KASKO: 'Kasko Poliçesi', RUHSAT: 'Araç Ruhsatı' }[d.belge_turu] || d.belge_turu}</b><small>{d.belge_no} · {a.kod}</small></span>
                <span className="dx-vault__d">
                  {fmtDate(d.bitis_tarihi)}
                  <Tag tone={b === 'GECIKMIS' ? 'sig' : b === 'KRITIK' ? 'amb' : b === 'YAKLASAN' ? 'amb2' : 'mute'}>{d.days}g</Tag>
                </span>
              </li>
            );
          })}
          {!complianceDocs.length && <li className="dx-empty">Yasal vade kaydı yok (arşivli varlık).</li>}
        </ul>
      </section>
    </div>
  );
}
