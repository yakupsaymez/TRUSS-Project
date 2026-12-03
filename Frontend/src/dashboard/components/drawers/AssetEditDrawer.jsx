import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../../shell/context.js';
import AssetFormFields from './AssetFormFields.jsx';
import {
  fetchAssetExtraMeta,
  fetchKategoriler,
  fetchMarkalar,
  fetchModeller,
  fetchVaryantlar,
  inferSayacTipi,
  updateAssetLive,
} from './assetCatalogClient.js';

const buildEditInitForm = (a) => ({
  plaka: a.plaka || a.kod || '',
  kategori_id: a.kategori_id ? String(a.kategori_id) : '',
  kategori: a.kategori_adi || a.sinif?.ad || 'Otomobil',
  marka_id: '',
  marka: a.marka || '',
  model_id: '',
  model: a.model || '',
  varyant_id: a.varyant_id ? String(a.varyant_id) : '',
  yil: String(a.model_yili || 2024),
  sayac_tipi: a.sayac_turu === 'SMH' ? 'SMH' : 'KM',
  sayac: String(a.guncel_sayac ?? 0),
  mulkiyet_tipi: 'OZMAL',
  son_konum_adi: a.son_konum_adi || '',
  depo_kapasitesi_l: a.depo_kapasitesi_l != null ? String(a.depo_kapasitesi_l) : '',
  hedef_tuketim: a.hedef_tuketim != null ? String(a.hedef_tuketim) : '',
  muayene_tarihi: a.muayene_tarihi || '',
  sigorta_tarihi: a.sigorta_tarihi || '',
  kasko_tarihi: a.kasko_tarihi || '',
  notlar: '',
});

export default function AssetEditDrawer({ asset, open, onClose }) {
  const { toast } = useDash();
  const [form, setForm] = useState(() => buildEditInitForm(asset));
  const [catalog, setCatalog] = useState({ kategoriler: [], markalar: [], modeller: [], varyantlar: [] });
  const [errBanner, setErrBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const aracIdRef = useRef(asset.arac_id);
  const panelRef = useRef(null);

  const safeClose = useCallback(() => {
    if (!busyRef.current) onClose?.();
  }, [onClose]);

  useOverlayStack(open, safeClose, { lockScroll: true });

  useEffect(() => {
    if (!open) { dirtyRef.current = false; return; }
    if (aracIdRef.current !== asset.arac_id) {
      aracIdRef.current = asset.arac_id;
      dirtyRef.current = false;
      setForm(buildEditInitForm(asset));
    } else if (!dirtyRef.current) {
      setForm((f) => ({ ...buildEditInitForm(asset), kategori_id: f.kategori_id || buildEditInitForm(asset).kategori_id, marka_id: f.marka_id, model_id: f.model_id }));
    }
  }, [open, asset]);

  useEffect(() => {
    if (!open) return undefined;
    const ctrl = new AbortController();
    const focusTimer = setTimeout(() => panelRef.current?.focus({ preventScroll: true }), 60);
    (async () => {
      const [kategoriler, extraMeta] = await Promise.all([
        fetchKategoriler(ctrl.signal).catch(() => []),
        fetchAssetExtraMeta(asset.arac_id, ctrl.signal).catch(() => null),
      ]);
      if (ctrl.signal.aborted) return;
      if (extraMeta && !dirtyRef.current) {
        setForm((f) => ({
          ...f,
          mulkiyet_tipi: extraMeta.mulkiyet_tipi || f.mulkiyet_tipi || 'OZMAL',
          notlar: extraMeta.notlar ?? f.notlar ?? '',
        }));
      }
      const matchedKat = kategoriler.find(
        (k) => (asset.kategori_id && Number(k.kategori_id) === Number(asset.kategori_id)) || k.ad === asset.kategori_adi
      );
      const katId = matchedKat ? String(matchedKat.kategori_id) : '';
      const markalar = await fetchMarkalar(katId || null, ctrl.signal).catch(() => []);
      if (ctrl.signal.aborted) return;
      const matchedMk = markalar.find((m) => m.ad.toLocaleLowerCase('tr-TR') === String(asset.marka || '').toLocaleLowerCase('tr-TR'));
      const mkId = matchedMk ? String(matchedMk.marka_id) : '';
      const modeller = mkId ? await fetchModeller(mkId, katId || null, ctrl.signal).catch(() => []) : [];
      if (ctrl.signal.aborted) return;
      const matchedMd = modeller.find((m) => m.ad.toLocaleLowerCase('tr-TR') === String(asset.model || '').toLocaleLowerCase('tr-TR'));
      const mdId = matchedMd ? String(matchedMd.model_id) : '';
      const varyantlar = mdId ? await fetchVaryantlar(mdId, ctrl.signal).catch(() => []) : [];
      if (ctrl.signal.aborted || dirtyRef.current) return;
      setCatalog({ kategoriler, markalar, modeller, varyantlar });
      setForm((f) => ({
        ...f,
        kategori_id: f.kategori_id || katId,
        marka_id: mkId,
        model_id: mdId,
      }));
    })();
    return () => {
      clearTimeout(focusTimer);
      ctrl.abort();
    };
  }, [open, asset.arac_id, asset.kategori_id, asset.kategori_adi, asset.marka, asset.model]);

  const onPatch = (patch) => {
    dirtyRef.current = true;
    setErrBanner(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  const onSelectKategori = async (katId) => {
    const kat = catalog.kategoriler.find((x) => String(x.kategori_id) === String(katId));
    onPatch({ kategori_id: katId, kategori: kat?.ad || form.kategori, marka_id: '', model_id: '', varyant_id: '' });
    const markalar = katId ? await fetchMarkalar(katId).catch(() => []) : [];
    setCatalog((c) => ({ ...c, markalar, modeller: [], varyantlar: [] }));
  };

  const onSelectMarka = async (markaId) => {
    const mk = catalog.markalar.find((x) => String(x.marka_id) === String(markaId));
    onPatch({ marka_id: markaId, marka: mk?.ad || form.marka, model_id: '', varyant_id: '' });
    const modeller = markaId ? await fetchModeller(markaId, form.kategori_id).catch(() => []) : [];
    setCatalog((c) => ({ ...c, modeller, varyantlar: [] }));
  };

  const onSelectModel = async (modelId) => {
    const md = catalog.modeller.find((x) => String(x.model_id) === String(modelId));
    onPatch({ model_id: modelId, model: md?.ad || form.model, varyant_id: '' });
    const varyantlar = modelId ? await fetchVaryantlar(modelId).catch(() => []) : [];
    setCatalog((c) => ({ ...c, varyantlar }));
  };

  const onSelectVaryant = (varyantId) => {
    const vr = catalog.varyantlar.find((x) => String(x.varyant_id) === String(varyantId));
    const sayac_tipi = vr ? inferSayacTipi({ kategoriAd: form.kategori, varyant: vr, fallback: form.sayac_tipi }) : form.sayac_tipi;
    onPatch({ varyant_id: varyantId, sayac_tipi: form.sayac_tipi || sayac_tipi });
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErrBanner(null);
    try {
      const r = await updateAssetLive(asset.arac_id, form);
      if (!r.ok) {
        setErrBanner(r);
        toast(r);
        return;
      }
      dirtyRef.current = false;
      toast(r);
      onClose?.();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!open || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return createPortal(
    <div className="dx-drawer is-open" style={{ zIndex: 55 }} data-testid="drawer-asset-edit">
      <div className="dx-drawer__scrim" onClick={safeClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={`Varlık düzenle ${asset.kod}`} tabIndex={-1} ref={panelRef}>
        <header className="dx-dos__h">
          <div className="dx-dos__top">
            <span className="dx-code">VARLIK & YASAL VADE DÜZENLE · PUT /api/araclar/{asset.arac_id}</span>
            <button type="button" className="dx-iconbtn" disabled={busy} onClick={safeClose} aria-label="Düzenleme çekmecesini kapat">
              ×
            </button>
          </div>
          <div className="dx-dos__title">
            <h2>{asset.kod}</h2>
          </div>
          <p className="dx-dos__sub">Karşı sayaç korunur · geri sarma 422 SAYAC_KRONOLOJI_IHLALI ile reddedilir</p>
        </header>
        <form className="dx-dos__body dx-stack" onSubmit={onSubmit} noValidate>
          {errBanner && (
            <div className="dx-panel fig" role="alert" data-testid="asset-edit-error">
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
            lockMeterType
            disabled={busy}
          />
          <div className="dx-flow__a">
            <button type="submit" className="dx-btn dx-btn--solid" disabled={busy} data-testid="btn-submit-asset-edit">
              {busy ? 'GÜNCELLENİYOR…' : 'DEĞİŞİKLİKLERİ KAYDET ↵'}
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
