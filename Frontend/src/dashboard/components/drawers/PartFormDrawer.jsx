import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Locked, Tag } from '../../shell/ui.jsx';
import { nf, todayIso } from '../../data/format.js';
import { savePartLive } from './maintPartsClient.js';

const initPartForm = (mode, part, asset) => (mode === 'edit' && part
  ? {
      arac_id: String(asset?.arac_id || ''),
      parca_adi: part.parca_adi || '',
      degisim_araligi_km: part.omur != null ? String(part.omur) : '',
      son_degisim_km: part.takilma_sayac != null ? String(part.takilma_sayac) : '',
      son_degisim_tarihi: part.son_degisim_tarihi || todayIso(),
      maliyet: part.maliyet != null ? String(part.maliyet) : '',
      notlar: part.notlar || '',
    }
  : {
      arac_id: asset?.arac_id ? String(asset.arac_id) : '',
      parca_adi: '',
      degisim_araligi_km: asset?.sayac_turu === 'SMH' ? '250' : '15000',
      son_degisim_km: asset?.guncel_sayac != null ? String(asset.guncel_sayac) : '0',
      son_degisim_tarihi: todayIso(),
      maliyet: '',
      notlar: '',
    });

export default function PartFormDrawer({ open, mode = 'create', assets = [], lockedAsset = null, part = null, onClose, onSaved }) {
  const { finance, toast } = useDash();
  const writable = useMemo(() => assets.filter((a) => a.durum !== 'ARSIV'), [assets]);
  const defAsset = lockedAsset || part?.asset || writable[0] || null;
  const [form, setForm] = useState(() => initPartForm(mode, part, defAsset));
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const panelRef = useRef(null);

  const selectedAsset = useMemo(
    () => lockedAsset || assets.find((a) => String(a.arac_id) === String(form.arac_id)) || part?.asset || defAsset,
    [lockedAsset, assets, part?.asset, form.arac_id, defAsset]
  );
  const selectOptions = useMemo(
    () => (selectedAsset && !writable.some((a) => a.arac_id === selectedAsset.arac_id) ? [selectedAsset, ...writable] : writable),
    [selectedAsset, writable]
  );
  const sayacTipi = selectedAsset?.sayac_turu === 'SMH' ? 'SMH' : 'KM';

  const safeClose = useCallback(() => { if (!busyRef.current) onClose?.(); }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) { dirtyRef.current = false; return undefined; }
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [open]);

  const onPatch = (patch) => { dirtyRef.current = true; setErrBanner(null); setForm((f) => ({ ...f, ...patch })); };
  const onSelectVehicle = (nextId) => {
    const nextA = writable.find((a) => String(a.arac_id) === String(nextId));
    onPatch({
      arac_id: nextId,
      son_degisim_km: nextA?.guncel_sayac != null ? String(nextA.guncel_sayac) : '0',
      degisim_araligi_km: nextA?.sayac_turu === 'SMH' ? '250' : '15000',
    });
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setErrBanner(null);
    try {
      const r = await savePartLive({ mode, parcaId: part?.parca_id, form, asset: selectedAsset, hasFinanceAccess: finance });
      toast(r);
      if (!r.ok) { setErrBanner(r); return; }
      onSaved?.(r.parca);
      onClose?.();
    } finally { busyRef.current = false; setBusy(false); }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 58 }} data-testid="drawer-part-form">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={mode === 'edit' ? 'Parça düzenle' : 'Parça tanımla'} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">{mode === 'edit' ? `PUT /api/parcalar/${part?.parca_id}` : 'POST /api/parcalar · ÖMÜR MİKROMETRESİ'}</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{mode === 'edit' ? 'PARÇA TAKİBİ DÜZENLE' : 'YENİ PARÇA TANIMLA'}</h2>
            {selectedAsset && <Tag tone="ok">{selectedAsset.kod} · {sayacTipi}</Tag>}
          </div>
          <p className="dx-dos__sub">Birim-duyarlı değişim periyodu ({sayacTipi} &gt; 0) · güncel sayaç üst sınırı (422)</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="part-form-error">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}</p></div>
            </div>
          )}
          {!lockedAsset && mode === 'create' && (
            <Field label="Hedef varlık">
              <select value={selectedAsset?.arac_id ? String(selectedAsset.arac_id) : ''} disabled={busy} onChange={(e) => onSelectVehicle(e.target.value)} data-testid="select-part-vehicle">
                {selectOptions.map((a) => <option key={a.arac_id} value={String(a.arac_id)}>{a.kod} · {a.marka_model} ({a.sayac_turu}: {nf(a.guncel_sayac)})</option>)}
              </select>
            </Field>
          )}
          <div className="dx-grid2">
            <Field label="Parça adı">
              <input value={form.parca_adi} disabled={busy} placeholder="Örn. Turbo Basınç Hortumu" onChange={(e) => onPatch({ parca_adi: e.target.value })} data-testid="input-part-name" />
            </Field>
            <Field label={`Değişim periyodu (${sayacTipi})`}>
              <input inputMode="decimal" value={form.degisim_araligi_km} disabled={busy} placeholder={sayacTipi === 'SMH' ? 'Örn. 500' : 'Örn. 20000'} onChange={(e) => onPatch({ degisim_araligi_km: e.target.value })} data-testid="input-part-interval" />
            </Field>
            <Field label={`Son değişim sayacı (≤ ${nf(selectedAsset?.guncel_sayac || 0)} ${sayacTipi})`}>
              <input inputMode="decimal" value={form.son_degisim_km} disabled={busy} onChange={(e) => onPatch({ son_degisim_km: e.target.value })} data-testid="input-part-meter" />
            </Field>
            <Field label="Son değişim tarihi (UTC+3)">
              <input type="date" value={form.son_degisim_tarihi} max={todayIso()} disabled={busy} onChange={(e) => onPatch({ son_degisim_tarihi: e.target.value })} data-testid="input-part-date" />
            </Field>
            <Field label="Birim / parça maliyeti (₺)">
              {!finance ? <div className="dx-lockline"><Locked /> · maliyet korunur</div> : <input inputMode="decimal" value={form.maliyet} disabled={busy} placeholder="Örn. 6400" onChange={(e) => onPatch({ maliyet: e.target.value })} data-testid="input-part-cost" />}
            </Field>
            <Field label="Notlar">
              <input value={form.notlar} disabled={busy} placeholder="Parça kodu / tedarikçi…" onChange={(e) => onPatch({ notlar: e.target.value })} data-testid="input-part-notes" />
            </Field>
          </div>
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-part-form">
              {busy ? 'KAYDEDİLİYOR…' : mode === 'edit' ? 'DEĞİŞİKLİKLERİ KAYDET ↵' : 'PARÇAYI TAKİBE AL ↵'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>VAZGEÇ (ESC)</button>
          </div>
        </form>
      </aside>
    </div>,
    host
  );
}
