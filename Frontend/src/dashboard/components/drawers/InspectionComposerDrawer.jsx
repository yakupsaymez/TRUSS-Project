import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Tag } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import { nf, todayIso } from '../../data/format.js';
import InspectBlueprintSvg from '../dossier/InspectBlueprintSvg.jsx';
import {
  INSPECTION_ITEMS, INSPECTION_TYPES, ITEM_STATES,
  createDefaultInspectionItems, saveInspectionWithPhotosLive,
} from '../dossier/inspectionClient.js';

export default function InspectionComposerDrawer({ open, asset, activeAssignment, onClose, onSaved }) {
  const { role, toast } = useDash();
  const isMachine = asset?.sayac_turu === 'SMH' || asset?.tip !== 'ARAC';
  const sayacTipi = asset?.sayac_turu === 'SMH' ? 'SMH' : 'KM';
  const canCloseZimmet = role?.rol === 'SYSTEM_ADMIN' || (role?.rol === 'FLEET_MANAGER' && can(role, 'zimmet.devret'));
  const defaultType = activeAssignment?.hasTeslimAlma && !activeAssignment?.hasTeslimEtme ? 'TESLIM_ETME' : 'TESLIM_ALMA';

  const [muayeneTipi, setMuayeneTipi] = useState(defaultType);
  const [muayeneTarihi, setMuayeneTarihi] = useState(() => todayIso());
  const [sayacDegeri, setSayacDegeri] = useState(() => (asset?.guncel_sayac != null ? String(asset.guncel_sayac) : ''));
  const [items, setItems] = useState(() => createDefaultInspectionItems());
  const [notlar, setNotlar] = useState('');
  const [autoWo, setAutoWo] = useState(true);
  const [kapatZimmet, setKapatZimmet] = useState(true);
  const [photoFiles, setPhotoFiles] = useState([]);
  const [createdInspection, setCreatedInspection] = useState(null);
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => { if (!busyRef.current) onClose?.(); }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [open]);

  const defectCount = useMemo(
    () => INSPECTION_ITEMS.filter((it) => items[it.col] === 'KUSURLU' || items[it.col] === 'KRITIK').length,
    [items]
  );
  const partialLock = Boolean(createdInspection?.muayeneId);

  const setItemState = (col, nextVal) => {
    if (busy || partialLock) return;
    setErrBanner(null);
    setItems((prev) => ({ ...prev, [col]: nextVal }));
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current || !asset || !activeAssignment) return;
    busyRef.current = true; setBusy(true); setErrBanner(null);
    try {
      const res = await saveInspectionWithPhotosLive({
        atamaId: activeAssignment.atama_id, aracNumId: asset.arac_id, vehicleLabel: asset.kod, sayacTipi,
        form: {
          muayene_tipi: muayeneTipi, muayene_tarihi: muayeneTarihi, sayac_degeri: sayacDegeri,
          items, notlar, otomatik_is_emri: defectCount > 0 ? autoWo : false,
          kapat_zimmet: muayeneTipi === 'TESLIM_ETME' && canCloseZimmet ? Boolean(kapatZimmet) : false,
        },
        photoFiles, createdInspection, onInspectionCreated: setCreatedInspection,
      });
      toast(res);
      if (!res.ok) { setErrBanner(res); return; }
      if (!res.queuedOffline) onSaved?.(res.muayeneId);
      onClose?.();
    } finally { busyRef.current = false; setBusy(false); }
  };

  if (!open || typeof document === 'undefined' || !asset) return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 59 }} data-testid="drawer-inspection-composer">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={`Zimmet muayene tutanağı ${asset.kod}`} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">SAHA ZİMMET MUAYENE · POST /api/zimmetler/{activeAssignment?.atama_id}/muayeneler</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Muayene çekmecesini kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{asset.kod} · MUAYENE</h2>
            <Tag tone="ok">{sayacTipi} · {isMachine ? 'MACH' : 'CAR'}</Tag>
            {defectCount > 0 && <Tag tone="sig">{defectCount} KUSUR İŞARETLİ</Tag>}
          </div>
          <p className="dx-dos__sub">Sürücü: {activeAssignment?.sofor_ad_soyad || asset.zimmetli_surucu?.ad} · 8 kontrol kalemi · sayaç zırhı (422) · atomik iş emri & kasa</p>
        </header>

        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="inspection-form-error">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}</p></div>
            </div>
          )}

          <div className="dx-grid2">
            <Field label="Muayene türü (şema CHECK)">
              <select value={muayeneTipi} disabled={busy || partialLock} onChange={(e) => { setErrBanner(null); setMuayeneTipi(e.target.value); }} data-testid="select-inspect-type">
                {INSPECTION_TYPES.map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
              </select>
            </Field>
            <Field label="Muayene tarihi (UTC+3)">
              <input type="date" value={muayeneTarihi} max={todayIso()} disabled={busy || partialLock} onChange={(e) => { setErrBanner(null); setMuayeneTarihi(e.target.value); }} data-testid="input-inspect-date" />
            </Field>
            <Field label={sayacTipi === 'SMH' ? 'Güncel çalışma saati (SMH · ondalık)' : 'Güncel kilometre (KM · tam sayı)'}>
              <input inputMode="decimal" value={sayacDegeri} disabled={busy || partialLock} placeholder={`>= ${nf(asset.guncel_sayac, sayacTipi === 'SMH' ? 1 : 0)} ${sayacTipi}`} onChange={(e) => { setErrBanner(null); setSayacDegeri(e.target.value); }} data-testid="input-inspect-meter" />
            </Field>
            <Field label="Kusur için otomatik iş emri">
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, fontFamily: 'var(--f-mono)', fontSize: 11 }}>
                <input type="checkbox" checked={defectCount > 0 ? autoWo : false} disabled={defectCount === 0 || busy || partialLock} onChange={(e) => setAutoWo(e.target.checked)} style={{ width: 16, height: 16, minHeight: 16 }} data-testid="chk-inspect-auto-wo" />
                <span>{defectCount > 0 ? 'Kusurlar İçin Otomatik İş Emri Aç' : 'Kusur seçildiğinde aktifleşir'}</span>
              </label>
            </Field>
            {muayeneTipi === 'TESLIM_ETME' && canCloseZimmet && (
              <Field label="Zimmet kapanış kararı" className="is-span">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, fontFamily: 'var(--f-mono)', fontSize: 11 }}>
                  <input type="checkbox" checked={kapatZimmet} disabled={busy || partialLock} onChange={(e) => setKapatZimmet(e.target.checked)} style={{ width: 16, height: 16, minHeight: 16 }} data-testid="chk-inspect-close-zimmet" />
                  <span>İade muayenesiyle birlikte aktif zimmeti sonlandır</span>
                </label>
              </Field>
            )}
          </div>

          <div className="dx-insp">
            <InspectBlueprintSvg isMachine={isMachine} values={items} interactive={!busy && !partialLock} onToggleZone={setItemState} />
            <div className="dx-insp__r">
              {INSPECTION_ITEMS.map((item) => {
                const cur = items[item.col] || 'OK';
                const label = isMachine ? item.machLabel : item.carLabel;
                return (
                  <div key={item.col} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, paddingBottom: 6, borderBottom: '1px solid var(--rule)' }}>
                    <span style={{ fontSize: 12 }}><b className="mono-s">{item.no}.</b> {label}</span>
                    <div className="dx-seg" role="group" aria-label={label} data-testid={`chk-inspect-item-${item.col}`}>
                      {ITEM_STATES.map(([st, txt]) => (
                        <button key={st} type="button" className={cur === st ? 'is-on' : ''} disabled={busy || partialLock} data-state-val={st} onClick={() => setItemState(item.col, st)}>{txt}</button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <Field label="Saha tespit & kusur açıklaması">
            <textarea rows={2} value={notlar} disabled={busy || partialLock} maxLength={2000} placeholder="Varsa hasar bölgesi, sızıntı veya teslimat notu…" onChange={(e) => setNotlar(e.target.value)} data-testid="input-inspect-notes" />
          </Field>

          <Field label={photoFiles.length ? `Seçili görseller (${photoFiles.length}/4): ${photoFiles.map((f) => f.name).join(', ')}` : 'Saha fotoğrafı ekle (JPG / PNG / WEBP · en fazla 4 görsel)'}>
            <input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => { setErrBanner(null); setPhotoFiles(Array.from(e.currentTarget.files || [])); }} data-testid="input-inspect-photo" />
          </Field>

          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-inspection">
              {busy ? 'KAYDEDİLİYOR…' : partialLock ? 'FOTOĞRAF YÜKLEMESİNİ TAMAMLA ↵' : 'MUAYENE TUTANAĞINI KAYDET ↵'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>VAZGEÇ (ESC)</button>
          </div>
        </form>
      </aside>
    </div>,
    host
  );
}
