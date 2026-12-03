import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Locked, Tag } from '../../shell/ui.jsx';
import { woTotal } from '../../data/derive.js';
import { nf, todayIso } from '../../data/format.js';
import { completeWorkOrderDetailedLive } from '../../data/workOrderMutations.js';
import { fetchVehiclePartsRawLive } from './maintPartsClient.js';

export default function WoCompleteDrawer({ open, wo, asset, onClose }) {
  const { role, finance, toast } = useDash();
  const sayacTipi = asset?.sayac_turu === 'SMH' ? 'SMH' : 'KM';
  const defaultSayac = Math.max(Number(asset?.guncel_sayac || 0), Number(wo?.bildirilen_sayac || 0));
  const defaultTutar = woTotal(wo) || Number(wo?.tahmini_maliyet || 0);

  const [form, setForm] = useState(() => ({
    tarih: todayIso(),
    sayac_degeri: defaultSayac > 0 ? String(defaultSayac) : '',
    servis_adi: wo?.servis_adi || '',
    tutar: finance ? String(defaultTutar) : '',
    fatura_no: '',
    notlar: wo?.aciklama || '',
  }));
  const [vehicleParts, setVehicleParts] = useState([]);
  const [resetPartIds, setResetPartIds] = useState(() => (wo?.parca_num_id ? [Number(wo.parca_num_id)] : []));
  const [invoiceFile, setInvoiceFile] = useState(null);
  const [completedBakimId, setCompletedBakimId] = useState(null);
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const panelRef = useRef(null);

  const partialLock = Boolean(completedBakimId);
  const safeClose = useCallback(() => { if (!busyRef.current) onClose?.(); }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open || !asset?.arac_id) return undefined;
    const ctrl = new AbortController();
    fetchVehiclePartsRawLive(asset.arac_id, ctrl.signal).then((rows) => {
      if (!ctrl.signal.aborted) setVehicleParts(rows);
    });
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [open, asset?.arac_id]);

  const onPatch = (patch) => { setErrBanner(null); setForm((f) => ({ ...f, ...patch })); };
  const togglePart = (id) => setResetPartIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setErrBanner(null);
    try {
      const r = await completeWorkOrderDetailedLive(role, wo, asset, {
        form, resetPartIds, invoiceFile, completedBakimId, onCompleted: setCompletedBakimId,
      });
      toast(r);
      if (!r.ok) { setErrBanner(r); return; }
      onClose?.();
    } finally { busyRef.current = false; setBusy(false); }
  };

  if (!open || !wo || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 58 }} data-testid="drawer-wo-complete">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={`İş emri tamamla ${wo.id}`} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">POST /api/is-emirleri/{wo.is_emri_id}/tamamla · ATOMİK BAKIM &amp; PARÇA</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{wo.id} · İŞ EMRİ KAPANIŞ FORMU</h2>
            {asset && <Tag tone="ok">{asset.kod} · {sayacTipi}</Tag>}
          </div>
          <p className="dx-dos__sub">{wo.baslik} · bakım kaydı ve seçili parça sıfırlaması tek transaction içinde yazılır</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="wo-complete-error">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}</p></div>
            </div>
          )}
          <div className="dx-grid2">
            <Field label="Kapanış tarihi (UTC+3)">
              <input type="date" value={form.tarih} max={todayIso()} disabled={busy || partialLock} onChange={(e) => onPatch({ tarih: e.target.value })} data-testid="input-wo-complete-date" />
            </Field>
            <Field label={`Kapanış sayacı (${sayacTipi})`}>
              <input inputMode="decimal" value={form.sayac_degeri} disabled={busy || partialLock} placeholder={`>= ${nf(asset?.guncel_sayac || 0, sayacTipi === 'SMH' ? 1 : 0)} ${sayacTipi}`} onChange={(e) => onPatch({ sayac_degeri: e.target.value })} data-testid="input-wo-complete-meter" />
            </Field>
            <Field label="Servis / Atölye adı">
              <input value={form.servis_adi} disabled={busy || partialLock} placeholder="Yetkili servis veya iç atölye adı…" onChange={(e) => onPatch({ servis_adi: e.target.value })} data-testid="input-wo-complete-service" />
            </Field>
            <Field label="Gerçekleşen toplam tutar (₺)">
              {!finance ? <div className="dx-lockline" data-testid="wo-complete-amount-locked"><Locked /> · mevcut maliyet korunur</div> : <input inputMode="decimal" value={form.tutar} disabled={busy || partialLock} onChange={(e) => onPatch({ tutar: e.target.value })} data-testid="input-wo-complete-amount" />}
            </Field>
            <Field label="Fatura No">
              {!finance ? <div className="dx-lockline"><Locked /> · fatura no korunur</div> : <input value={form.fatura_no} disabled={busy || partialLock} placeholder="Seri / sıra veya e-fatura no…" onChange={(e) => onPatch({ fatura_no: e.target.value })} data-testid="input-wo-complete-invoice" />}
            </Field>
            <Field label="Kapanış notu">
              <input value={form.notlar} disabled={busy || partialLock} placeholder="Teslim / test özeti…" onChange={(e) => onPatch({ notlar: e.target.value })} data-testid="input-wo-complete-notes" />
            </Field>
          </div>
          {vehicleParts.length > 0 && (
            <section className="dx-sub">
              <h3 className="dx-h3"><span>SIFIRLA_PARCALAR</span> Kapanışta sıfırlanacak parçalar ({resetPartIds.length} seçili)</h3>
              <ul className="dx-vault" data-testid="wo-complete-parts-list">
                {vehicleParts.map((p) => {
                  const pid = Number(p.parca_id);
                  const checked = resetPartIds.includes(pid);
                  return (
                    <li key={pid}>
                      <label className="dx-vault__t" style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <input type="checkbox" checked={checked} disabled={busy || partialLock} onChange={() => togglePart(pid)} data-testid="chk-wo-reset-part" data-part-id={pid} data-part-name={p.parca_adi} />
                        <span><b>{p.parca_adi}</b>{wo.parca_num_id === pid ? ' (Bağlı Parça)' : ''}<small> · son: {nf(p.son_degisim_km || 0)} {sayacTipi}</small></span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {finance && (
            <section className="dx-sub">
              <h3 className="dx-h3"><span>KAPANIŞ FATURASI</span> varlik_tipi = bakim belge kasası bağlantısı</h3>
              <Field label={invoiceFile ? `Seçili dosya: ${invoiceFile.name}` : 'Kapanış faturası PDF / görsel seç'}>
                <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => setInvoiceFile(e.currentTarget.files?.[0] || null)} data-testid="input-wo-complete-file" />
              </Field>
            </section>
          )}
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-wo-complete">
              {busy ? 'TAMAMLANIYOR…' : partialLock ? 'FATURA BAĞLAMAYI TAMAMLA ↵' : 'İŞ EMRİNİ TAMAMLA & BAKIM OLUŞTUR ↵'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>VAZGEÇ (ESC)</button>
          </div>
        </form>
      </aside>
    </div>,
    host
  );
}
