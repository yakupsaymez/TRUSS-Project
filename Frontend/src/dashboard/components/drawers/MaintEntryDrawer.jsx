import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Locked, Tag } from '../../shell/ui.jsx';
import { nf, todayIso } from '../../data/format.js';
import { deleteVaultDocument, getVaultSignedAccess } from '../../data/vaultClient.js';
import { splitMaintNotes, fetchMaintInvoicesLive, fetchVehiclePartsRawLive, saveMaintEntryLive } from './maintPartsClient.js';

const MAINT_TYPES = ['Periyodik Bakım', 'Yağ & Filtre Bakımı', 'Fren Sistemi Bakımı', 'Hidrolik & Şanzıman Bakımı', 'Lastik / Yürüyüş Takımı', 'Genel Arıza Onarımı'];

const initForm = (mode, entry, asset) => {
  if (mode === 'edit' && entry) {
    const parsed = splitMaintNotes(entry.notlar);
    return {
      arac_id: String(asset?.arac_id || entry.arac_num_id || ''),
      tarih: entry.tarih || todayIso(),
      sayac: entry.km_raw != null ? String(entry.km_raw) : (entry.sayac != null ? String(entry.sayac) : ''),
      bakim_tipi: entry.bakim_tipi || 'Periyodik Bakım',
      servis_adi: parsed.servis_adi,
      tutar: entry.tutar != null ? String(entry.tutar) : '',
      fatura_no: entry.fatura_no_raw !== undefined ? entry.fatura_no_raw : (entry.fatura_no || ''),
      aciklama: parsed.aciklama,
    };
  }
  return {
    arac_id: asset?.arac_id ? String(asset.arac_id) : '',
    tarih: todayIso(),
    sayac: asset?.guncel_sayac != null ? String(asset.guncel_sayac) : '',
    bakim_tipi: 'Periyodik Bakım', servis_adi: '', tutar: '', fatura_no: '', aciklama: '',
  };
};

export default function MaintEntryDrawer({ open, mode = 'create', assets = [], lockedAsset = null, entry = null, onClose, onSaved }) {
  const { finance, toast } = useDash();
  const writable = useMemo(() => assets.filter((a) => a.durum !== 'ARSIV'), [assets]);
  const defAsset = lockedAsset || writable.find((a) => a.arac_id === Number(entry?.arac_num_id)) || writable[0] || null;
  const [form, setForm] = useState(() => initForm(mode, entry, defAsset));
  const [vehicleParts, setVehicleParts] = useState([]);
  const [resetPartIds, setResetPartIds] = useState([]);
  const [invoiceFile, setInvoiceFile] = useState(null);
  const [existingDocs, setExistingDocs] = useState([]);
  const [signedUrl, setSignedUrl] = useState(null);
  const [createdMaintId, setCreatedMaintId] = useState(null);
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const panelRef = useRef(null);

  const selectedAsset = useMemo(
    () => lockedAsset || assets.find((a) => String(a.arac_id) === String(form.arac_id)) || defAsset,
    [lockedAsset, assets, form.arac_id, defAsset]
  );
  const selectOptions = useMemo(
    () => (selectedAsset && !writable.some((a) => a.arac_id === selectedAsset.arac_id) ? [selectedAsset, ...writable] : writable),
    [selectedAsset, writable]
  );
  const sayacTipi = selectedAsset?.sayac_turu === 'SMH' ? 'SMH' : 'KM';
  const lockCost = !finance;
  const partialLock = Boolean(createdMaintId);

  const safeClose = useCallback(() => { if (!busyRef.current) onClose?.(); }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  const reloadInvoices = useCallback((signal) => {
    if (mode !== 'edit' || !finance || !selectedAsset?.arac_id || !entry?.bakim_id) return;
    fetchMaintInvoicesLive(selectedAsset.arac_id, entry.bakim_id, signal).then((d) => { if (!signal?.aborted) setExistingDocs(d); });
  }, [mode, finance, selectedAsset?.arac_id, entry?.bakim_id]);

  useEffect(() => {
    if (!open || !selectedAsset?.arac_id) return undefined;
    const ctrl = new AbortController();
    fetchVehiclePartsRawLive(selectedAsset.arac_id, ctrl.signal).then((rows) => { if (!ctrl.signal.aborted) setVehicleParts(rows); });
    return () => ctrl.abort();
  }, [open, selectedAsset?.arac_id]);

  useEffect(() => {
    if (!open) { dirtyRef.current = false; return undefined; }
    const ctrl = new AbortController();
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    reloadInvoices(ctrl.signal);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [open, reloadInvoices]);

  const onPatch = (patch) => { dirtyRef.current = true; setErrBanner(null); setForm((f) => ({ ...f, ...patch })); };
  const onSelectVehicle = (nextId) => {
    const nextA = writable.find((a) => String(a.arac_id) === String(nextId));
    setResetPartIds([]);
    onPatch({ arac_id: nextId, sayac: nextA?.guncel_sayac != null ? String(nextA.guncel_sayac) : '' });
  };
  const togglePart = (id) => setResetPartIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const onVaultAction = async (fn, afterOk) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { const r = await fn(); toast(r); if (r.ok) afterOk(r); }
    finally { busyRef.current = false; setBusy(false); }
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setErrBanner(null);
    try {
      const r = await saveMaintEntryLive({
        mode, bakimId: entry?.bakim_id, createdMaintId, onMaintCreated: setCreatedMaintId,
        form, asset: selectedAsset, hasFinanceAccess: finance, resetPartIds, invoiceFile,
      });
      toast(r);
      if (!r.ok) { setErrBanner(r); return; }
      onSaved?.(r.bakimId);
      onClose?.();
    } finally { busyRef.current = false; setBusy(false); }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 58 }} data-testid="drawer-maint-entry">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={mode === 'edit' ? 'Bakım kaydı düzenle' : 'Bakım kaydı oluştur'} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">{mode === 'edit' ? `BAKIM KAYDI DÜZENLEME · #${entry?.bakim_id}` : 'YENİ BAKIM KAYDI · PARÇA YENİLEME & BELGE KASASI'}</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{mode === 'edit' ? 'BAKIM KAYDI DÜZENLE' : 'YENİ BAKIM KAYDI'}</h2>
            {selectedAsset && <Tag tone="ok">{selectedAsset.kod} · {sayacTipi}</Tag>}
          </div>
          <p className="dx-dos__sub">Kronolojik sayaç doğrulaması · Seçili parça ömrü sıfırlama · Servis faturası belge kasası kaydı</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="maint-entry-error">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}</p></div>
            </div>
          )}
          {!lockedAsset && mode === 'create' && (
            <Field label="Hedef varlık (Plaka · Sayaç birimi)">
              <select value={selectedAsset?.arac_id ? String(selectedAsset.arac_id) : ''} disabled={busy || partialLock} onChange={(e) => onSelectVehicle(e.target.value)} data-testid="select-maint-vehicle">
                {selectOptions.map((a) => <option key={a.arac_id} value={String(a.arac_id)}>{a.kod} · {a.marka_model} ({a.sayac_turu}: {nf(a.guncel_sayac)})</option>)}
              </select>
            </Field>
          )}
          <div className="dx-grid2">
            <Field label="Bakım tarihi (UTC+3)"><input type="date" value={form.tarih} max={todayIso()} disabled={busy || partialLock} onChange={(e) => onPatch({ tarih: e.target.value })} data-testid="input-maint-date" /></Field>
            <Field label={sayacTipi === 'SMH' ? 'Sayaç (SMH · ondalık saat)' : 'Sayaç (KM · tam sayı)'}>
              <input inputMode="decimal" value={form.sayac} disabled={busy || partialLock} placeholder={selectedAsset ? `>= ${nf(selectedAsset.guncel_sayac, sayacTipi === 'SMH' ? 1 : 0)} ${sayacTipi}` : sayacTipi} onChange={(e) => onPatch({ sayac: e.target.value })} data-testid="input-maint-meter" />
            </Field>
            <Field label="Bakım türü">
              <input list="maint-type-presets" value={form.bakim_tipi} disabled={busy || partialLock} placeholder="Bakım veya onarım sınıfı seçin…" onChange={(e) => onPatch({ bakim_tipi: e.target.value })} data-testid="input-maint-type" />
              <datalist id="maint-type-presets">{MAINT_TYPES.map((t) => <option key={t} value={t} />)}</datalist>
            </Field>
            <Field label="Servis / Atölye adı"><input value={form.servis_adi} disabled={busy || partialLock} placeholder="Yetkili servis veya iç atölye adı…" onChange={(e) => onPatch({ servis_adi: e.target.value })} data-testid="input-maint-service" /></Field>
            <Field label="Toplam maliyet (₺)">
              {lockCost ? <div className="dx-lockline" data-testid="maint-amount-locked"><Locked /> · maliyet korunur</div> : <input inputMode="decimal" value={form.tutar} disabled={busy || partialLock} placeholder="0,00" onChange={(e) => onPatch({ tutar: e.target.value })} data-testid="input-maint-amount" />}
            </Field>
            <Field label="Fatura No">
              {lockCost ? <div className="dx-lockline"><Locked /> · fatura no korunur</div> : <input value={form.fatura_no} disabled={busy || partialLock} placeholder="Seri / sıra veya e-fatura no…" onChange={(e) => onPatch({ fatura_no: e.target.value })} data-testid="input-maint-invoice" />}
            </Field>
          </div>
          <Field label="Açıklama / Yapılan işlemler"><textarea rows={2} value={form.aciklama} disabled={busy || partialLock} placeholder="Değişen parçalar, servis bulguları…" onChange={(e) => onPatch({ aciklama: e.target.value })} data-testid="input-maint-notes" /></Field>
          {vehicleParts.length > 0 && (
            <section className="dx-sub">
              <h3 className="dx-h3"><span>PARÇA ÖMRÜ YENİLEME</span> Bakımla birlikte ömrü sıfırlanacak parçalar ({resetPartIds.length} seçili)</h3>
              <ul className="dx-vault" data-testid="maint-reset-parts-list">
                {vehicleParts.map((p) => {
                  const pid = Number(p.parca_id);
                  return (
                    <li key={pid}>
                      <label className="dx-vault__t" style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <input type="checkbox" checked={resetPartIds.includes(pid)} disabled={busy || partialLock} onChange={() => togglePart(pid)} data-testid="chk-maint-reset-part" data-part-id={pid} data-part-name={p.parca_adi} />
                        <span><b>{p.parca_adi}</b><small> · son: {nf(p.son_degisim_km || 0)} {sayacTipi}{p.degisim_araligi_km ? ` · ömür: ${nf(p.degisim_araligi_km)} ${sayacTipi}` : ''}</small></span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {finance && (
            <section className="dx-sub">
              <h3 className="dx-h3"><span>FATURA KASASI</span> İsteğe bağlı PDF / JPG / PNG / WEBP servis faturası</h3>
              <Field label={invoiceFile ? `Seçili dosya: ${invoiceFile.name}` : 'Servis faturası dosyası seç'}>
                <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => setInvoiceFile(e.currentTarget.files?.[0] || null)} data-testid="input-maint-invoice-file" />
              </Field>
              {mode === 'edit' && existingDocs.length > 0 && (
                <ul className="dx-vault" data-testid="maint-drawer-invoices">
                  {existingDocs.map((d) => (
                    <li key={d.belge_id}>
                      <span className="dx-vault__t"><b>{d.orijinal_ad}</b><small>{d.nesne_anahtari}</small></span>
                      <span className="dx-vault__d">
                        <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={busy} onClick={() => onVaultAction(() => getVaultSignedAccess(d.belge_id), (r) => setSignedUrl(r.data?.erisim_url || null))} data-testid="btn-maint-invoice-access">İMZALI ERİŞİM</button>
                        <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={() => onVaultAction(() => deleteVaultDocument(d.belge_id), () => { setSignedUrl(null); reloadInvoices(); onSaved?.(); })} data-testid="btn-maint-invoice-delete">KALDIR</button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {signedUrl && <p className="dx-verdict is-ok" data-testid="maint-invoice-signed-url"><b>200 · ERİŞİM</b> {signedUrl}</p>}
            </section>
          )}
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-maint-entry">
              {busy ? 'KAYDEDİLİYOR…' : partialLock ? 'FATURA YÜKLEMESİNİ TAMAMLA ↵' : mode === 'edit' ? 'DEĞİŞİKLİKLERİ KAYDET ↵' : 'BAKIM KAYDINI KAYDET ↵'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>VAZGEÇ (ESC)</button>
          </div>
        </form>
      </aside>
    </div>,
    host
  );
}
