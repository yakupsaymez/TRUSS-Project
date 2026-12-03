import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { useStore } from '../../data/store.js';
import { canClearVehicleLocation, canUpdateVehicleLocation, scopeAssets } from '../../data/rbac.js';
import { coordStatus } from '../../data/geo.js';
import { TR_REFERENCE_HUBS, buildTenantSiteModel, sanitizeSiteLabel } from '../../lib/tenantSites.js';
import { updateVehicleLocationLive, validateLocationForm } from './locationClient.js';

export default function LocationUpdateDrawer({
  open, lockedAsset = null, initialAssetId = '', pickedCoord = null, onRequestMapPick = null, onSaved = null, onClose,
}) {
  const { role, toast } = useDash();
  const S = useStore((s) => s);
  const editableAssets = useMemo(
    () => (lockedAsset ? [lockedAsset] : scopeAssets(role, S.assets).filter((a) => canUpdateVehicleLocation(role, a))),
    [lockedAsset, role, S.assets]
  );
  const tenantSites = useMemo(() => buildTenantSiteModel(S.assets).sites, [S.assets]);
  const [selectedId, setSelectedId] = useState(() => lockedAsset?.id || initialAssetId || editableAssets[0]?.id || '');
  const target = useMemo(
    () => lockedAsset || S.assets.find((a) => a.id === selectedId || String(a.arac_id) === String(selectedId)) || editableAssets[0] || null,
    [lockedAsset, S.assets, editableAssets, selectedId]
  );
  const selectOptions = useMemo(
    () => (target && !editableAssets.some((a) => a.id === target.id) ? [target, ...editableAssets] : editableAssets),
    [target, editableAssets]
  );

  const [enlem, setEnlem] = useState(() => (pickedCoord?.enlem != null ? String(pickedCoord.enlem) : target?.enlem != null ? String(target.enlem) : ''));
  const [boylam, setBoylam] = useState(() => (pickedCoord?.boylam != null ? String(pickedCoord.boylam) : target?.boylam != null ? String(target.boylam) : ''));
  const [konumAdi, setKonumAdi] = useState(() => sanitizeSiteLabel(target?.son_konum_adi || target?.saha?.ad));
  const [hubCode, setHubCode] = useState('');
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => { if (!busyRef.current) onClose?.(); }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) { dirtyRef.current = false; return undefined; }
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (pickedCoord && Number.isFinite(Number(pickedCoord.enlem)) && Number.isFinite(Number(pickedCoord.boylam))) {
      dirtyRef.current = true;
      setEnlem(String(pickedCoord.enlem));
      setBoylam(String(pickedCoord.boylam));
      setErrBanner(null);
    }
  }, [pickedCoord]);

  const onChangeVehicle = (nextId) => {
    setSelectedId(nextId);
    dirtyRef.current = false;
    setErrBanner(null);
    const next = selectOptions.find((a) => a.id === nextId);
    if (next && !pickedCoord) {
      setEnlem(next.enlem != null ? String(next.enlem) : '');
      setBoylam(next.boylam != null ? String(next.boylam) : '');
      setKonumAdi(sanitizeSiteLabel(next.son_konum_adi || next.saha?.ad));
    }
  };

  const applySitePreset = (s) => {
    dirtyRef.current = true;
    setEnlem(String(s.centroidLat ?? s.enlem));
    setBoylam(String(s.centroidLng ?? s.boylam));
    setKonumAdi(s.ad || '');
    setErrBanner(null);
  };

  const onUseGeolocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrBanner({ status: 422, code: 'GEOLOCATION_UNAVAILABLE', message: 'Bu tarayıcıda cihaz konum servisi desteklenmiyor.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => { setEnlem(String(+(pos.coords.latitude.toFixed(6)))); setBoylam(String(+(pos.coords.longitude.toFixed(6)))); setErrBanner(null); },
      () => setErrBanner({ status: 422, code: 'GEOLOCATION_DENIED', message: 'Cihaz konumu alınamadı; koordinatı manuel girin veya haritadan seçin.' }),
      { enableHighAccuracy: true, timeout: 6000 }
    );
  };

  const runMutation = async (payload) => {
    if (!target || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErrBanner(null);
    try {
      const r = await updateVehicleLocationLive(target.arac_id, payload);
      if (!r.ok) { setErrBanner(r); toast(r); return; }
      toast(r);
      onSaved?.(r.data?.arac);
      onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const onSubmit = (e) => {
    e.preventDefault();
    const check = validateLocationForm({ enlemRaw: enlem, boylamRaw: boylam, konumAdi });
    if (!check.ok) { setErrBanner(check); return; }
    runMutation({ enlem: check.enlem, boylam: check.boylam, konum_adi: check.konum_adi });
  };

  if (!open || typeof document === 'undefined' || !target) return null;
  const host = document.querySelector('.dx.db-shell') || document.body;
  const hasCurrentCoord = coordStatus(target.enlem, target.boylam) === 'OK' || target.enlem != null || target.boylam != null;
  const canClear = canClearVehicleLocation(role) && hasCurrentCoord;
  const lockVehicleSelect = Boolean(lockedAsset) || role.rol === 'DRIVER';

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 56 }} data-testid="drawer-location-update">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={`Konum ata ${target.kod}`} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">SAHA KONUM ATAMA · PUT /api/araclar/{target.arac_id}/konum</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Konum çekmecesini kapat">×</button>
          </div>
          <div className="dx-dos__title"><h2>{target.kod} · KONUM</h2></div>
          <p className="dx-dos__sub">Null-Island (0,0) ve aralık dışı koordinatlar reddedilir · son_konum_zamani atomik mühürlenir</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="location-update-error">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}</p></div>
            </div>
          )}
          <label className="dx-field">
            <span className="dx-field__l">Hedef Varlık</span>
            <select value={target.id} disabled={busy || lockVehicleSelect} onChange={(e) => onChangeVehicle(e.target.value)} data-testid="select-loc-vehicle">
              {selectOptions.map((a) => (
                <option key={a.id} value={a.id}>{a.kod} · {a.marka_model} {coordStatus(a.enlem, a.boylam) !== 'OK' ? '· [KONUMSUZ]' : `· (${a.saha.ad})`}</option>
              ))}
            </select>
          </label>
          {tenantSites.length > 0 && (
            <div className="dx-field">
              <span className="dx-field__l">Aktif Kiracı Sahaları (Tek Tıkla Merkez Seç)</span>
              <div className="dx-chips">
                {tenantSites.map((s) => (
                  <button key={s.id} type="button" className="dx-chip" disabled={busy} onClick={() => applySitePreset(s)} data-testid="btn-loc-tenant-site">{s.id} · {s.ad}</button>
                ))}
              </div>
            </div>
          )}
          <div className="dx-grid2">
            <label className="dx-field">
              <span className="dx-field__l">Bölge Koordinat Şablonu (İsteğe Bağlı)</span>
              <select value={hubCode} disabled={busy} onChange={(e) => { const c = e.target.value; setHubCode(c); const h = TR_REFERENCE_HUBS.find((x) => x.id === c); if (h) applySitePreset(h); }} data-testid="select-loc-hub-template">
                <option value="">Bölge şablonu seç…</option>
                {TR_REFERENCE_HUBS.map((h) => <option key={h.id} value={h.id}>{h.ad}</option>)}
              </select>
            </label>
            <div className="dx-field">
              <span className="dx-field__l">Etkileşimli Kaynak</span>
              <div className="dx-flow__a">
                {typeof onRequestMapPick === 'function' && (
                  <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={busy} onClick={() => onRequestMapPick(target.id)} data-testid="btn-drawer-pick-from-map">HARİTADAN SEÇ</button>
                )}
                <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={busy} onClick={onUseGeolocation} data-testid="btn-loc-geolocation">CİHAZ KONUMU AL</button>
              </div>
            </div>
          </div>
          <div className="dx-grid2">
            <label className="dx-field">
              <span className="dx-field__l">Enlem (°K / -90..90)</span>
              <input value={enlem} disabled={busy} onChange={(e) => { dirtyRef.current = true; setEnlem(e.target.value); setErrBanner(null); }} placeholder="Ondalık enlem (ör. 39,9255)" data-testid="input-loc-lat" />
            </label>
            <label className="dx-field">
              <span className="dx-field__l">Boylam (°D / -180..180)</span>
              <input value={boylam} disabled={busy} onChange={(e) => { dirtyRef.current = true; setBoylam(e.target.value); setErrBanner(null); }} placeholder="Ondalık boylam (ör. 32,8662)" data-testid="input-loc-lng" />
            </label>
          </div>
          <label className="dx-field">
            <span className="dx-field__l">Saha / Konum Etiketi (İsteğe Bağlı)</span>
            <input value={konumAdi} disabled={busy} maxLength={160} onChange={(e) => { dirtyRef.current = true; setKonumAdi(e.target.value); }} placeholder="Saha, depo veya şantiye adı…" data-testid="input-loc-label" />
          </label>
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-location">{busy ? 'KAYDEDİLİYOR…' : 'KONUMU KAYDET ↵'}</button>
            {canClear && (
              <button type="button" className="dx-btn dx-btn--sig" disabled={busy} onClick={() => runMutation({ temizle: true, enlem: null, boylam: null })} data-testid="btn-clear-location">KONUMU TEMİZLE (KONUMSUZ YAP)</button>
            )}
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>VAZGEÇ (ESC)</button>
          </div>
        </form>
      </aside>
    </div>,
    host
  );
}
