import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Locked, Tag } from '../../shell/ui.jsx';
import { nf, todayIso } from '../../data/format.js';
import { deleteVaultDocument, getVaultSignedAccess } from '../../data/vaultClient.js';
import { fetchFuelReceiptsLive, saveFuelEntryLive } from './fuelClient.js';

const FUEL_TYPES = [
  'Motorin (EuroDiesel)',
  'Benzin (Kurşunsuz 95)',
  'LPG / Otogaz',
  'Elektrik (kWh)',
  'AdBlue',
];

const initForm = (mode, entry, asset) => (mode === 'edit' && entry
  ? {
      arac_id: String(asset?.arac_id || entry.arac_num_id || ''),
      tarih: entry.tarih || todayIso(),
      sayac: entry.km_raw != null ? String(entry.km_raw) : (entry.sayac != null ? String(entry.sayac) : ''),
      litre: String(entry.litre ?? entry.miktar ?? ''),
      tutar: entry.tutar != null ? String(entry.tutar) : '',
      istasyon: entry.istasyon || '',
      fatura_no: entry.fatura_no || '',
      yakit_tipi: entry.yakit_tipi || 'Motorin (EuroDiesel)',
    }
  : { arac_id: asset?.arac_id ? String(asset.arac_id) : '', tarih: todayIso(), sayac: '', litre: '', tutar: '', istasyon: '', fatura_no: '', yakit_tipi: 'Motorin (EuroDiesel)' });

export default function FuelEntryDrawer({ open, mode = 'create', assets = [], lockedAsset = null, entry = null, onClose, onSaved }) {
  const { finance, toast } = useDash();
  const writable = useMemo(() => assets.filter((a) => a.durum !== 'ARSIV'), [assets]);
  const defAsset = lockedAsset || writable.find((a) => a.arac_id === Number(entry?.arac_num_id)) || writable[0] || null;
  const [form, setForm] = useState(() => initForm(mode, entry, defAsset));
  const [receiptFile, setReceiptFile] = useState(null);
  const [existingDocs, setExistingDocs] = useState([]);
  const [signedUrl, setSignedUrl] = useState(null);
  const [createdFuelId, setCreatedFuelId] = useState(null);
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
  const lockCost = mode === 'edit' && !finance;
  const partialLock = Boolean(createdFuelId);

  const safeClose = useCallback(() => { if (!busyRef.current) onClose?.(); }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  const reloadReceipts = useCallback((signal) => {
    if (mode !== 'edit' || !finance || !selectedAsset?.arac_id || !entry?.yakit_id) return;
    fetchFuelReceiptsLive(selectedAsset.arac_id, entry.yakit_id, signal).then((d) => { if (!signal?.aborted) setExistingDocs(d); });
  }, [mode, finance, selectedAsset?.arac_id, entry?.yakit_id]);

  useEffect(() => {
    if (!open) { dirtyRef.current = false; return undefined; }
    const ctrl = new AbortController();
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    reloadReceipts(ctrl.signal);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [open, reloadReceipts]);

  const onPatch = (patch) => { dirtyRef.current = true; setErrBanner(null); setForm((f) => ({ ...f, ...patch })); };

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
      const r = await saveFuelEntryLive({
        mode, yakitId: entry?.yakit_id, createdFuelId, onFuelCreated: setCreatedFuelId,
        form, asset: selectedAsset, hasFinanceAccess: finance, receiptFile,
      });
      toast(r);
      if (!r.ok) { setErrBanner(r); return; }
      if (!r.queuedOffline) onSaved?.(r.yakitId);
      onClose?.();
    } finally { busyRef.current = false; setBusy(false); }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 58 }} data-testid="drawer-fuel-entry">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={mode === 'edit' ? 'Yakıt fişi düzenle' : 'Yakıt fişi oluştur'} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">{mode === 'edit' ? `YAKIT KAYDI DÜZENLEME · #${entry?.yakit_id}` : 'YENİ YAKIT KAYDI · BELGE KASASI'}</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{mode === 'edit' ? 'YAKIT FİŞİ DÜZENLE' : 'YENİ YAKIT FİŞİ'}</h2>
            {selectedAsset && <Tag tone="ok">{selectedAsset.kod} · {sayacTipi}</Tag>}
          </div>
          <p className="dx-dos__sub">Kronolojik sayaç doğrulaması · Ondalık miktar hassasiyeti · Belge kasası fiş bağlantısı</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="fuel-entry-error">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}</p></div>
            </div>
          )}
          {!lockedAsset && mode === 'create' && (
            <Field label="Hedef varlık (Plaka · Sayaç birimi)">
              <select value={selectedAsset?.arac_id ? String(selectedAsset.arac_id) : ''} disabled={busy || partialLock} onChange={(e) => onPatch({ arac_id: e.target.value })} data-testid="select-fuel-vehicle">
                {selectOptions.map((a) => <option key={a.arac_id} value={String(a.arac_id)}>{a.kod} · {a.marka_model} ({a.sayac_turu}: {nf(a.guncel_sayac)})</option>)}
              </select>
            </Field>
          )}
          <div className="dx-grid2">
            <Field label="Yakıt tarihi (UTC+3)">
              <input type="date" value={form.tarih} max={todayIso()} disabled={busy || partialLock} onChange={(e) => onPatch({ tarih: e.target.value })} data-testid="input-fuel-date" />
            </Field>
            <Field label={sayacTipi === 'SMH' ? 'Sayaç (SMH · ondalık saat)' : 'Sayaç (KM · tam sayı)'}>
              <input inputMode="decimal" value={form.sayac} disabled={busy || partialLock} placeholder={selectedAsset ? `>= ${nf(selectedAsset.guncel_sayac, sayacTipi === 'SMH' ? 1 : 0)} ${sayacTipi}` : sayacTipi} onChange={(e) => onPatch({ sayac: e.target.value })} data-testid="input-fuel-meter" />
            </Field>
            <Field label="Yakıt tipi">
              <select value={form.yakit_tipi} disabled={busy || partialLock} onChange={(e) => onPatch({ yakit_tipi: e.target.value })} data-testid="select-fuel-type">
                {[form.yakit_tipi, ...FUEL_TYPES].filter((v, i, arr) => v && arr.indexOf(v) === i).map((ft) => (
                  <option key={ft} value={ft}>{ft}</option>
                ))}
              </select>
            </Field>
            <Field label="Miktar (Litre / kWh)">
              <input inputMode="decimal" value={form.litre} disabled={busy || partialLock} placeholder="0,0" onChange={(e) => onPatch({ litre: e.target.value })} data-testid="input-fuel-liters" />
            </Field>
            <Field label="Toplam tutar (₺)">
              {lockCost ? <div className="dx-lockline" data-testid="fuel-amount-locked"><Locked /> · mevcut tutar korunur</div> : <input inputMode="decimal" value={form.tutar} disabled={busy || partialLock} placeholder="0,00" onChange={(e) => onPatch({ tutar: e.target.value })} data-testid="input-fuel-amount" />}
            </Field>
            <Field label="İstasyon / Saha açıklaması">
              <input value={form.istasyon} disabled={busy || partialLock} placeholder="İstasyon veya saha ikmal noktası…" onChange={(e) => onPatch({ istasyon: e.target.value })} data-testid="input-fuel-station" />
            </Field>
            <Field label="Fatura / Fiş No" className="is-span">
              {lockCost ? <div className="dx-lockline"><Locked /> · fatura no korunur</div> : <input value={form.fatura_no} disabled={busy || partialLock} placeholder="Seri / sıra veya UTTS fiş no…" onChange={(e) => onPatch({ fatura_no: e.target.value })} data-testid="input-fuel-invoice" />}
            </Field>
          </div>
          {(mode === 'create' || finance) && (
            <section className="dx-sub">
              <h3 className="dx-h3"><span>FİŞ KASASI</span> İsteğe bağlı PDF / JPG / PNG / WEBP yakıt fişi</h3>
              <Field label={receiptFile ? `Seçili dosya: ${receiptFile.name}` : 'Yakıt fişi dosyası seç'}>
                <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => setReceiptFile(e.currentTarget.files?.[0] || null)} data-testid="input-fuel-receipt-file" />
              </Field>
              {mode === 'edit' && existingDocs.length > 0 && (
                <ul className="dx-vault" data-testid="fuel-drawer-receipts">
                  {existingDocs.map((d) => (
                    <li key={d.belge_id}>
                      <span className="dx-vault__t"><b>{d.orijinal_ad}</b><small>{d.nesne_anahtari}</small></span>
                      <span className="dx-vault__d">
                        <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={busy} onClick={() => onVaultAction(() => getVaultSignedAccess(d.belge_id), (r) => setSignedUrl(r.data?.erisim_url || null))} data-testid="btn-fuel-receipt-access">İMZALI ERİŞİM</button>
                        <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={() => onVaultAction(() => deleteVaultDocument(d.belge_id), () => { setSignedUrl(null); reloadReceipts(); onSaved?.(); })} data-testid="btn-fuel-receipt-delete">KALDIR</button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {signedUrl && <p className="dx-verdict is-ok" data-testid="fuel-receipt-signed-url"><b>200 · ERİŞİM</b> {signedUrl}</p>}
            </section>
          )}
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-fuel-entry">
              {busy ? 'KAYDEDİLİYOR…' : partialLock ? 'FİŞ YÜKLEMESİNİ TAMAMLA ↵' : mode === 'edit' ? 'DEĞİŞİKLİKLERİ KAYDET ↵' : 'YAKIT FİŞİNİ KAYDET ↵'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>VAZGEÇ (ESC)</button>
          </div>
        </form>
      </aside>
    </div>,
    host
  );
}
