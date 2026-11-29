import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import { todayISO } from '../../data/format.js';
import AssetFormFields from './AssetFormFields.jsx';
import {
  createAssetLive,
  fetchKategoriler,
  fetchMarkalar,
  fetchModeller,
  fetchVaryantlar,
  inferSayacTipi,
} from './assetCatalogClient.js';

const createInitialForm = () => ({
  plaka: '',
  kategori_id: '',
  kategori: 'Otomobil',
  marka_id: '',
  marka: '',
  model_id: '',
  model: '',
  varyant_id: '',
  yil: String(Number(todayISO().slice(0, 4)) || 2026),
  sayac_tipi: 'KM',
  sayac: '0',
  mulkiyet_tipi: 'OZMAL',
  son_konum_adi: '',
  depo_kapasitesi_l: '',
  hedef_tuketim: '',
  muayene_tarihi: '',
  sigorta_tarihi: '',
  kasko_tarihi: '',
  notlar: '',
});

export default function AssetCreateDrawer({ open, onClose, onCreated }) {
  const { toast } = useDash();
  const [form, setForm] = useState(createInitialForm);
  const [catalog, setCatalog] = useState({ kategoriler: [], markalar: [], modeller: [], varyantlar: [] });
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) { dirtyRef.current = false; return undefined; }
    const ctrl = new AbortController();
    const focusTimer = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    fetchKategoriler(ctrl.signal)
      .then((kategoriler) => {
        if (ctrl.signal.aborted) return;
        setCatalog((c) => ({ ...c, kategoriler }));
        if (kategoriler[0] && !dirtyRef.current) {
          const first = kategoriler[0];
          const nextTip = inferSayacTipi({ kategoriAd: first.ad, kategoriSlug: first.slug });
          setForm((f) => (dirtyRef.current || f.kategori_id ? f : { ...f, kategori_id: String(first.kategori_id), kategori: first.ad, sayac_tipi: nextTip }));
          fetchMarkalar(first.kategori_id, ctrl.signal)
            .then((markalar) => { if (!ctrl.signal.aborted && !dirtyRef.current) setCatalog((c) => ({ ...c, markalar })); })
            .catch(() => null);
        }
      })
      .catch(() => null);
    return () => {
      clearTimeout(focusTimer);
      ctrl.abort();
    };
  }, [open]);

  const onPatch = (patch) => {
    dirtyRef.current = true;
    setErrBanner(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  const onSelectKategori = async (katId) => {
    const kat = catalog.kategoriler.find((x) => String(x.kategori_id) === String(katId));
    const sayac_tipi = kat ? inferSayacTipi({ kategoriAd: kat.ad, kategoriSlug: kat.slug, fallback: form.sayac_tipi }) : form.sayac_tipi;
    onPatch({ kategori_id: katId, kategori: kat?.ad || '', marka_id: '', marka: '', model_id: '', model: '', varyant_id: '', sayac_tipi });
    setCatalog((c) => ({ ...c, markalar: [], modeller: [], varyantlar: [] }));
    if (katId) {
      const markalar = await fetchMarkalar(katId).catch(() => []);
      setCatalog((c) => ({ ...c, markalar }));
    }
  };

  const onSelectMarka = async (markaId) => {
    const mk = catalog.markalar.find((x) => String(x.marka_id) === String(markaId));
    onPatch({ marka_id: markaId, marka: mk?.ad || '', model_id: '', model: '', varyant_id: '' });
    setCatalog((c) => ({ ...c, modeller: [], varyantlar: [] }));
    if (markaId) {
      const modeller = await fetchModeller(markaId, form.kategori_id).catch(() => []);
      setCatalog((c) => ({ ...c, modeller }));
    }
  };

  const onSelectModel = async (modelId) => {
    const md = catalog.modeller.find((x) => String(x.model_id) === String(modelId));
    onPatch({ model_id: modelId, model: md?.ad || '', varyant_id: '' });
    setCatalog((c) => ({ ...c, varyantlar: [] }));
    if (modelId) {
      const varyantlar = await fetchVaryantlar(modelId).catch(() => []);
      setCatalog((c) => ({ ...c, varyantlar }));
    }
  };

  const onSelectVaryant = (varyantId) => {
    const vr = catalog.varyantlar.find((x) => String(x.varyant_id) === String(varyantId));
    const sayac_tipi = vr ? inferSayacTipi({ kategoriAd: form.kategori, varyant: vr, fallback: form.sayac_tipi }) : form.sayac_tipi;
    onPatch({ varyant_id: varyantId, sayac_tipi });
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErrBanner(null);
    try {
      const r = await createAssetLive(form);
      if (!r.ok) {
        setErrBanner(r);
        toast(r);
        return;
      }
      toast(r);
      onCreated?.(r.arac);
      onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 55 }} data-testid="drawer-asset-create">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label="Yeni varlık oluştur" tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">YENİ VARLIK KAYDI · POST /api/araclar/ekle</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Çekmeceyi kapat">
              ×
            </button>
          </div>
          <div className="dx-dos__title">
            <h2>YENİ VARLIK</h2>
          </div>
          <p className="dx-dos__sub">4 kademeli katalog · otomatik parça şablonu · 3 yasal vade (UTC+3)</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="asset-create-error">
              <div className="dx-pb">
                <p className="dx-verdict is-err">
                  <b>{errBanner.status} · {errBanner.code}</b> {errBanner.message}
                </p>
              </div>
            </div>
          )}
          <AssetFormFields
            form={form}
            onPatch={onPatch}
            catalog={catalog}
            onSelectKategori={onSelectKategori}
            onSelectMarka={onSelectMarka}
            onSelectModel={onSelectModel}
            onSelectVaryant={onSelectVaryant}
            disabled={busy}
          />
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-asset-create">
              {busy ? 'KAYDEDİLİYOR…' : 'VARLIĞI KAYDET ↵'}
            </button>
            <button type="button" className="dx-btn dx-btn--ghost" disabled={busy} onClick={safeClose}>
              VAZGEÇ (ESC)
            </button>
          </div>
        </form>
      </aside>
    </div>,
    host
  );
}
