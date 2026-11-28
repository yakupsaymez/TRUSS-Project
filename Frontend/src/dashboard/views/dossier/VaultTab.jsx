import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DATA_SCOPES, subscribeDataChanged } from '@/utils/dataEvents';
import { useDash } from '../../shell/context.js';
import { Tag, Field } from '../../shell/ui.jsx';
import { DOC_LABEL, bucketOf, WO_LIVE } from '../../data/derive.js';
import { dayDiff, fmtDate, fmtStamp, isoDateTR, nf } from '../../data/format.js';
import {
  VAULT_ENTITY_LABELS,
  fetchVehicleVaultDocs,
  getVaultSignedAccess,
  uploadAndBindVaultDocument,
  deleteVaultDocument,
} from '../../data/vaultClient.js';

/** S3 SigV4 / HMAC belge kasası (`belge_kasasi`): listeleme, imzalı yükleme/bağlama, imzalı erişim ve silme. */
export default function VaultTab({ a, S }) {
  const { toast, finance, role } = useDash();
  const [vaultDocs, setVaultDocs] = useState([]);
  const [signed, setSigned] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [varlikTipi, setVarlikTipi] = useState('is_emri');
  const [varlikId, setVarlikId] = useState('');
  const [busy, setBusy] = useState(false);

  const complianceDocs = useMemo(
    () => S.belgeler.filter((b) => b.arac_id === a.id).map((b) => {
      const bitis = isoDateTR(b.bitis_tarihi);
      return { ...b, bitis_tarihi: bitis, days: dayDiff(S.today, bitis) };
    }),
    [S.belgeler, S.today, a.id]
  );

  const entityOptions = useMemo(() => {
    if (varlikTipi === 'is_emri') {
      return S.is_emirleri.filter((w) => w.arac_id === a.id && WO_LIVE(w)).map((w) => [String(w.is_emri_id), `${w.id} · ${w.baslik}`]);
    }
    if (varlikTipi === 'zimmet') {
      return (a.zimmet_muayeneleri || []).map((m) => [String(m.muayene_id), `${m.id} · ${m.tur} (${fmtDate(m.tarih)})`]);
    }
    if (varlikTipi === 'bakim') {
      return (a.bakim_gecmisi || []).slice().reverse().map((b) => [String(b.bakim_id), `${b.fatura_no} · ${b.bakim_tipi}`]);
    }
    if (varlikTipi === 'yakit') {
      return (a.dolumlar || []).slice().reverse().map((y) => [String(y.yakit_id), `${y.id} · ${fmtDate(y.tarih)} (${nf(y.litre, 1)} L)`]);
    }
    return [];
  }, [varlikTipi, S.is_emirleri, a]);

  const effectiveVarlikId = entityOptions.some(([id]) => id === varlikId) ? varlikId : (entityOptions[0]?.[0] || '');
  const reqSeqRef = useRef(0);

  const loadVault = useCallback(
    async (signal) => {
      const seq = ++reqSeqRef.current;
      const list = await fetchVehicleVaultDocs(a.arac_id, { fin: finance, signal });
      if (!signal?.aborted && seq === reqSeqRef.current) {
        setVaultDocs(list);
      }
    },
    [a.arac_id, finance]
  );

  useEffect(() => {
    let ctrl = new AbortController();
    loadVault(ctrl.signal);
    const unsub = subscribeDataChanged([DATA_SCOPES.DOCUMENT, DATA_SCOPES.VEHICLE], () => {
      ctrl.abort();
      ctrl = new AbortController();
      loadVault(ctrl.signal);
    });
    return () => {
      ctrl.abort();
      unsub();
    };
  }, [loadVault]);

  useEffect(() => {
    if (!signed) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [signed]);

  const signAccess = async (doc, indir = false) => {
    if (busy) return;
    setBusy(true);
    const r = await getVaultSignedAccess(doc.belge_id, { indir });
    setBusy(false);
    toast(r);
    if (r.ok && r.data) {
      setSigned({ doc, data: r.data, at: Date.now(), ttl: Number(r.data.expires_in || 300) });
    }
  };

  const onUploadFile = async (e) => {
    const inputEl = e.currentTarget;
    const file = inputEl.files?.[0];
    if (!file || busy) return;
    setBusy(true);
    try {
      const r = await uploadAndBindVaultDocument({
        aracNumId: a.arac_id,
        varlikTipi,
        varlikId: effectiveVarlikId,
        file,
      });
      toast(r);
      if (r.ok) await loadVault();
    } finally {
      inputEl.value = '';
      setBusy(false);
    }
  };

  const onDelete = async (doc) => {
    if (busy) return;
    setBusy(true);
    const r = await deleteVaultDocument(doc.belge_id);
    setBusy(false);
    toast(r);
    if (r.ok) {
      if (signed?.doc?.belge_id === doc.belge_id) setSigned(null);
      await loadVault();
    }
  };

  const left = signed ? Math.max(0, signed.ttl - Math.round((now - signed.at) / 1000)) : 0;
  const allowedTypes = finance
    ? [['is_emri', 'İş Emri'], ['bakim', 'Bakım'], ['yakit', 'Yakıt'], ['zimmet', 'Zimmet (Görsel)']]
    : [['is_emri', 'İş Emri'], ['zimmet', 'Zimmet (Görsel)']];

  return (
    <div className="dx-stack">
      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>YÜKLE</span> S3 SigV4 / HMAC belge kasası · POST /api/belgeler/yukleme-url
        </h3>
        <div className="dx-mform">
          <Field label="varlik_tipi">
            <select value={varlikTipi} onChange={(e) => setVarlikTipi(e.target.value)} aria-label="Belge varlık tipi">
              {allowedTypes.map(([k, l]) => (
                <option key={k} value={k}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="hedef_kayit">
            <select value={effectiveVarlikId} onChange={(e) => setVarlikId(e.target.value)} aria-label="Belge hedef kaydı">
              {entityOptions.length ? (
                entityOptions.map(([id, label]) => (
                  <option key={id} value={id}>{label}</option>
                ))
              ) : (
                <option value="">Uygun hedef kayıt yok</option>
              )}
            </select>
          </Field>
          <label className={`dx-btn dx-btn--solid dx-file ${busy || !effectiveVarlikId ? 'is-dis' : ''}`}>
            {busy ? 'YÜKLENİYOR…' : 'BELGE YÜKLE ↑'}
            <input
              type="file"
              accept={varlikTipi === 'zimmet' ? 'image/jpeg,image/png,image/webp' : 'application/pdf,image/jpeg,image/png,image/webp'}
              disabled={busy || !effectiveVarlikId}
              onChange={onUploadFile}
              data-testid="vault-file-input"
            />
          </label>
        </div>
      </section>

      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>BELGE KASASI</span> GET /api/belgeler?arac_id={a.arac_id} · {vaultDocs.length} aktif nesne
        </h3>
        <ul className="dx-vault" data-testid="vault-doc-list">
          {vaultDocs.map((d) => (
            <li key={d.belge_id} className={signed?.doc?.belge_id === d.belge_id ? 'is-on' : ''}>
              <span className="dx-vault__t">
                <b>
                  {d.orijinal_ad} <Tag tone="ok">{VAULT_ENTITY_LABELS[d.varlik_tipi] || d.varlik_tipi}</Tag>
                </b>
                <small>
                  {d.nesne_anahtari} · {nf(Math.max(1, d.boyut_bayt / 1024), 1)} KB · {fmtStamp(d.olusturma_tarihi)} · TRT
                </small>
              </span>
              <span className="dx-vault__d">
                <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={busy} onClick={() => signAccess(d, false)}>
                  İMZALI BAĞLANTI
                </button>
                {role.rol !== 'DRIVER' && (
                  <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={() => onDelete(d)}>
                    SİL
                  </button>
                )}
              </span>
            </li>
          ))}
          {!vaultDocs.length && <li className="dx-empty">Bu varlık için belge kasasında kayıtlı dosya yok.</li>}
        </ul>
      </section>

      {signed && (
        <section className="dx-sig" data-testid="vault-signed-panel">
          <header>
            <span>İMZALI ERİŞİM · #{signed.doc.belge_id} · {signed.doc.mime_tipi}</span>
            <b className={left < 60 ? 'is-amb' : ''}>
              {String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}
            </b>
          </header>
          <p className="dx-sig__url">{signed.data.erisim_url}</p>
          <dl>
            <div>
              <dt>nesne_anahtari</dt>
              <dd>{signed.data.nesne_anahtari}</dd>
            </div>
            <div>
              <dt>orijinal_ad</dt>
              <dd>{signed.data.orijinal_ad}</dd>
            </div>
          </dl>
          <div className="dx-sig__a">
            <a href={signed.data.erisim_url} target="_blank" rel="noreferrer" className="dx-btn dx-btn--xs dx-btn--line">
              BELGEYİ AÇ / İNDİR ↗
            </a>
            <span>Cache-Control: no-store · nosniff</span>
          </div>
        </section>
      )}

      <section className="dx-sub">
        <h3 className="dx-h3">
          <span>YASAL VADE</span> Muayene · Sigorta · Kasko (UTC+3)
        </h3>
        <ul className="dx-vault">
          {complianceDocs.map((d) => {
            const b = bucketOf(d.days);
            return (
              <li key={d.id}>
                <span className="dx-vault__t">
                  <b>{DOC_LABEL[d.belge_turu]}</b>
                  <small>{d.belge_no} · {a.kod}</small>
                </span>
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
