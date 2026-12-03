import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { Field, Locked, Seg, Tag } from '../../shell/ui.jsx';
import { CAT_LABEL, COST_LABEL, resolveWoUiCat } from '../../data/derive.js';
import { updateWorkOrderDetailedLive } from '../../data/workOrderMutations.js';

const buildWoForm = (wo) => ({
  baslik: wo?.baslik || '',
  kategori: resolveWoUiCat(wo),
  oncelik: wo?.oncelik || 'NORMAL',
  durum: wo?.raw_durum === 'serviste' ? 'serviste' : 'acik',
  servis_adi: wo?.servis_adi || '',
  termin: wo?.termin || '',
  aciklama: wo?.aciklama || '',
  kalemler: (wo?.kalemler || []).map((k) => ({
    kalem_id: k.kalem_id || k.id,
    ad: k.ad || k.aciklama || '',
    tur: k.tur || 'PARCA',
    miktar: String(k.miktar ?? 1),
    birim_fiyat: k.birim_fiyat != null ? String(k.birim_fiyat) : '',
  })),
});

export default function WoEditDrawer({ open, wo, asset, onClose }) {
  const { role, finance, toast } = useDash();
  const [form, setForm] = useState(() => buildWoForm(wo));
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const woIdRef = useRef(wo?.id);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => { if (!busyRef.current) onClose?.(); }, [onClose]);
  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) { dirtyRef.current = false; return undefined; }
    if (woIdRef.current !== wo?.id) {
      woIdRef.current = wo?.id;
      dirtyRef.current = false;
    }
    if (!dirtyRef.current && wo) setForm(buildWoForm(wo));
    const t = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(t);
  }, [open, wo]);

  const onPatch = (patch) => { dirtyRef.current = true; setErrBanner(null); setForm((f) => ({ ...f, ...patch })); };
  const updateItem = (idx, patch) => {
    dirtyRef.current = true;
    setErrBanner(null);
    setForm((f) => ({
      ...f,
      kalemler: f.kalemler.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
    }));
  };
  const addItemRow = () => {
    dirtyRef.current = true;
    setForm((f) => ({
      ...f,
      kalemler: [...f.kalemler, { kalem_id: `KLM-${Date.now().toString(36).toUpperCase()}-${f.kalemler.length + 1}`, ad: '', tur: 'PARCA', miktar: '1', birim_fiyat: '' }],
    }));
  };
  const removeItemRow = (idx) => {
    dirtyRef.current = true;
    setForm((f) => ({ ...f, kalemler: f.kalemler.filter((_, i) => i !== idx) }));
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setErrBanner(null);
    try {
      const r = await updateWorkOrderDetailedLive(role, wo, form);
      toast(r);
      if (!r.ok) { setErrBanner(r); return; }
      dirtyRef.current = false;
      onClose?.();
    } finally { busyRef.current = false; setBusy(false); }
  };

  if (!open || !wo || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 58 }} data-testid="drawer-wo-edit">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={`İş emri düzenle ${wo.id}`} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">PATCH /api/is-emirleri/{wo.is_emri_id} · KALEMLER JSONB</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">×</button>
          </div>
          <div className="dx-dos__title">
            <h2>{wo.id} · İŞ EMRİ DÜZENLE</h2>
            {asset && <Tag tone="ok">{asset.kod}</Tag>}
          </div>
          <p className="dx-dos__sub">Açık / servisteki emrin servis, termin, öncelik ve maliyet kalemlerini günceller</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="wo-edit-error">
              <div className="dx-pb"><p className="dx-verdict is-err"><b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}</p></div>
            </div>
          )}
          <Field label="Başlık">
            <input value={form.baslik} disabled={busy} onChange={(e) => onPatch({ baslik: e.target.value })} data-testid="input-wo-edit-title" />
          </Field>
          <div className="dx-grid2">
            <div className="dx-field">
              <span className="dx-field__l">Öncelik</span>
              <Seg label="Öncelik" value={form.oncelik} onChange={(v) => onPatch({ oncelik: v })} options={[['KRITIK', 'KRİTİK'], ['YUKSEK', 'YÜKSEK'], ['NORMAL', 'NORMAL'], ['DUSUK', 'DÜŞÜK']]} />
            </div>
            <Field label="Kategori">
              <select value={form.kategori} disabled={busy} onChange={(e) => onPatch({ kategori: e.target.value })} data-testid="select-wo-edit-category">
                {Object.entries(CAT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
            <Field label="Ara durum">
              <select value={form.durum} disabled={busy} onChange={(e) => onPatch({ durum: e.target.value })} data-testid="select-wo-edit-status">
                <option value="acik">Açık</option>
                <option value="serviste">Serviste (Devam ediyor)</option>
              </select>
            </Field>
            <Field label="Servis / Atanan atölye">
              <input value={form.servis_adi} disabled={busy} placeholder="Yetkili servis veya iç atölye adı…" onChange={(e) => onPatch({ servis_adi: e.target.value })} data-testid="input-wo-edit-service" />
            </Field>
            <Field label="Planlanan termin (UTC+3)">
              <input type="date" value={form.termin} disabled={busy} onChange={(e) => onPatch({ termin: e.target.value })} data-testid="input-wo-edit-termin" />
            </Field>
          </div>
          <Field label="Açıklama">
            <textarea rows={2} value={form.aciklama} disabled={busy} onChange={(e) => onPatch({ aciklama: e.target.value })} data-testid="input-wo-edit-desc" />
          </Field>
          <section className="dx-sub" data-testid="wo-edit-items">
            <div className="dx-dos__top">
              <h3 className="dx-h3"><span>KALEMLER</span> ({form.kalemler.length})</h3>
              <button type="button" className="dx-btn dx-btn--xs dx-btn--line" disabled={busy} onClick={addItemRow} data-testid="btn-wo-edit-add-item">
                + SATIR EKLE
              </button>
            </div>
            {form.kalemler.map((it, idx) => (
              <div key={it.kalem_id || idx} className="dx-mform dx-mform--4" style={{ marginBottom: '6px' }}>
                <Field label="Kalem adı">
                  <input value={it.ad} disabled={busy} placeholder="Parça / işçilik" onChange={(e) => updateItem(idx, { ad: e.target.value })} data-testid="input-wo-edit-item-name" />
                </Field>
                <Field label="Tür">
                  <select value={it.tur} disabled={busy} onChange={(e) => updateItem(idx, { tur: e.target.value })} data-testid="select-wo-edit-item-tur">
                    {Object.entries(COST_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <Field label="Miktar">
                  <input inputMode="decimal" value={it.miktar} disabled={busy} onChange={(e) => updateItem(idx, { miktar: e.target.value })} data-testid="input-wo-edit-item-qty" />
                </Field>
                {finance ? (
                  <Field label="Birim fiyat (₺)">
                    <input inputMode="decimal" value={it.birim_fiyat} disabled={busy} placeholder="0" onChange={(e) => updateItem(idx, { birim_fiyat: e.target.value })} data-testid="input-wo-edit-item-price" />
                  </Field>
                ) : (
                  <div className="dx-field">
                    <span className="dx-field__l">Birim fiyat</span>
                    <Locked>FİYAT KORUMALI</Locked>
                  </div>
                )}
                <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" disabled={busy} onClick={() => removeItemRow(idx)} data-testid="btn-wo-edit-remove-item" aria-label="Kalem sil">×</button>
              </div>
            ))}
          </section>
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-wo-edit">
              {busy ? 'KAYDEDİLİYOR…' : 'İŞ EMRİNİ GÜNCELLE ↵'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>VAZGEÇ (ESC)</button>
          </div>
        </form>
      </aside>
    </div>,
    host
  );
}
