import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '@/services/api';
import { DATA_SCOPES, subscribeDataChanged } from '@/utils/dataEvents';
import { isoDateTR } from '../../data/format.js';
import { computePartWear } from '../../data/liveAdapter.js';
import { projectFuelFill } from '../../data/liveProjectionHelpers.js';
import { isAbortError } from '../../data/liveScopeFetchers.js';

const METER_SOURCE_LABELS = Object.freeze({
  MANUEL: 'Saha okuması',
  YAKIT: 'Yakıt fişi',
  BAKIM: 'Bakım kaydı',
  MUAYENE: 'Zimmet muayenesi',
  IS_EMRI: 'İş emri kapanışı',
});

function adaptRawVaultRows(docRows = [], fin = false) {
  if (!Array.isArray(docRows)) return [];
  return docRows
    .filter((d) => fin || (d.varlik_tipi !== 'yakit' && d.varlik_tipi !== 'bakim'))
    .map((d) => ({
      belge_id: Number(d.belge_id),
      arac_id: Number(d.arac_id),
      varlik_tipi: d.varlik_tipi,
      varlik_id: d.varlik_id ? Number(d.varlik_id) : null,
      nesne_anahtari: d.nesne_anahtari,
      orijinal_ad: d.orijinal_ad,
      mime_tipi: d.mime_tipi,
      boyut_bayt: Number(d.boyut_bayt || 0),
      durum: d.durum,
      yukleyen_user_id: d.yukleyen_user_id != null ? Number(d.yukleyen_user_id) : null,
      yukleyen_ad: d.yukleyen_ad || 'Sistem',
      olusturma_tarihi: d.olusturma_tarihi || '',
    }));
}

const DOC_STEP = 100;
const ZIMMET_STEP = 100;
const METER_STEP = 250;

/**
 * ADD-25: Seçili varlık için LIMIT 250 küresel sayfalamadan bağımsız tam tarihçeyi
 * (yakıt, bakım, parça, sayaç geçmişi, belge kasası) AbortController + requestSeq ile paralel çeker.
 */
export function useDossierHistory(asset, { finance = false } = {}) {
  const aracNumId = asset?.arac_id;
  const [snap, setSnap] = useState(null);
  const [limits, setLimits] = useState({ docs: DOC_STEP, zimmets: ZIMMET_STEP, meters: METER_STEP });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const reqSeqRef = useRef(0);
  const ctrlRef = useRef(null);

  const loadAll = useCallback(async (customLimits = null) => {
    if (!aracNumId) return;
    if (ctrlRef.current) ctrlRef.current.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    const seq = ++reqSeqRef.current;
    const cfg = { signal: ctrl.signal, silent403: true };
    const lim = customLimits || limits;
    setLoading(true);
    setError(null);

    try {
      const [yRes, bRes, pRes, mRes, dRes, zRes] = await Promise.all([
        api.get(`/yakitlar/arac/${aracNumId}`, cfg),
        api.get(`/bakimlar/arac/${aracNumId}`, cfg),
        api.get(`/parcalar/arac/${aracNumId}`, cfg),
        api.get(`/araclar/${aracNumId}/sayac-gecmisi?limit=${lim.meters}`, cfg),
        api.get(`/belgeler?arac_id=${aracNumId}&limit=${lim.docs}&offset=0`, cfg),
        api.get(`/zimmetler?arac_id=${aracNumId}&limit=${lim.zimmets}&offset=0`, cfg).catch(() => ({ data: { zimmetler: [], toplam: 0 } })),
      ]);
      if (ctrl.signal.aborted || seq !== reqSeqRef.current) return;

      const meterRows = Array.isArray(mRes.data?.okumalar) ? mRes.data.okumalar : [];
      const docRows = Array.isArray(dRes.data?.belgeler) ? dRes.data.belgeler : [];
      const zimmetRows = Array.isArray(zRes.data?.zimmetler) ? zRes.data.zimmetler : [];
      setSnap({
        aracNumId,
        yakitRows: Array.isArray(yRes.data?.yakitlar) ? yRes.data.yakitlar : [],
        bakimRows: Array.isArray(bRes.data?.bakimlar) ? bRes.data.bakimlar : [],
        parcaRows: Array.isArray(pRes.data?.parcalar) ? pRes.data.parcalar : [],
        meterRows,
        meterHasMore: meterRows.length >= lim.meters && lim.meters < 500,
        docRows,
        docTotal: Number(dRes.data?.toplam ?? docRows.length),
        zimmetRows,
        zimmetTotal: Number(zRes.data?.toplam ?? zimmetRows.length),
      });
      setLoading(false);
    } catch (err) {
      if (ctrl.signal.aborted || seq !== reqSeqRef.current || isAbortError(err)) return;
      setLoading(false);
      setError({
        status: err?.response?.status || 503,
        code: err?.response?.data?.code || 'DOSSIER_HISTORY_FAILED',
        message: err?.response?.data?.message || 'Varlık tam tarihçesi yüklenemedi.',
      });
    }
  }, [aracNumId, limits]);

  const loadMoreDossier = useCallback((kind) => {
    setLimits((prev) => ({
      ...prev,
      docs: kind === 'docs' ? Math.min(200, prev.docs + DOC_STEP) : prev.docs,
      zimmets: kind === 'zimmets' ? Math.min(200, prev.zimmets + ZIMMET_STEP) : prev.zimmets,
      meters: kind === 'meters' ? Math.min(500, prev.meters + METER_STEP) : prev.meters,
    }));
  }, []);

  useEffect(() => {
    setLimits({ docs: DOC_STEP, zimmets: ZIMMET_STEP, meters: METER_STEP });
  }, [aracNumId]);

  useEffect(() => {
    loadAll();
    const unsub = subscribeDataChanged(
      [DATA_SCOPES.ALL, DATA_SCOPES.VEHICLE, DATA_SCOPES.MOVEMENT, DATA_SCOPES.FUEL_ANOMALY, DATA_SCOPES.COMPONENT, DATA_SCOPES.DOCUMENT, DATA_SCOPES.WORK_ORDER, DATA_SCOPES.HANDOVER],
      () => { loadAll(); }
    );
    return () => {
      if (ctrlRef.current) ctrlRef.current.abort();
      unsub();
    };
  }, [loadAll]);

  const projected = useMemo(() => {
    if (!asset || !snap || snap.aracNumId !== asset.arac_id) {
      return { enrichedAsset: asset, vaultDocs: null };
    }
    const existingAnomByYakit = new Map();
    for (const f of asset.dolumlar || []) {
      if (f.yakit_id && f.anomali_durum) {
        existingAnomByYakit.set(Number(f.yakit_id), {
          durum: f.anomali_durum,
          primary: { tip: f.anomali_tipi, beklenen_esik: f.beklenen_esik, sapma_yuzdesi: f.sapma_yuzdesi },
        });
      }
    }

    const yAsc = snap.yakitRows.slice().sort((x, y) => isoDateTR(x.tarih).localeCompare(isoDateTR(y.tarih)) || Number(x.km || 0) - Number(y.km || 0));
    const dolumlar = [];
    for (let i = 0; i < yAsc.length; i += 1) {
      const y = yAsc[i];
      const prev = i > 0 ? yAsc[i - 1] : null;
      const { fillObj } = projectFuelFill({
        y,
        prev,
        id: asset.id,
        sayac_turu: asset.sayac_turu,
        guncel_sayac: asset.guncel_sayac,
        hedef: asset.sinif?.baz ?? null,
        fin: finance,
        anomEntry: existingAnomByYakit.get(Number(y.yakit_id)) || null,
      });
      dolumlar.push(fillObj);
    }

    const bAsc = snap.bakimRows.slice().sort((x, y) => isoDateTR(x.tarih).localeCompare(isoDateTR(y.tarih)) || Number(x.km || 0) - Number(y.km || 0));
    const bakim_gecmisi = bAsc.map((b) => ({
      id: `BK-${b.bakim_id}`,
      bakim_id: Number(b.bakim_id),
      arac_num_id: asset.arac_id,
      kod: asset.kod,
      sayac_tipi: asset.sayac_turu,
      arsivlendi_mi: asset.durum === 'ARSIV',
      tarih: isoDateTR(b.tarih),
      bakim_tipi: b.bakim_tipi,
      sayac: Number(b.km || asset.guncel_sayac),
      km_raw: b.km != null ? Number(b.km) : null,
      tutar: finance && b.maliyet != null ? Number(b.maliyet) : null,
      fatura_no: b.fatura_no || `BKM-${b.bakim_id}`,
      fatura_no_raw: b.fatura_no || '',
      notlar: b.notlar || '',
    }));

    const parca_takip = snap.parcaRows
      .map((p) => computePartWear(p, asset.guncel_sayac, finance))
      .filter((p) => p.valid);

    const okumalar = snap.meterRows
      .map((r) => ({
        id: r.ref_id ? `OK-${r.kaynak}-${r.ref_id}` : undefined,
        tarih: isoDateTR(r.okuma_tarihi),
        deger: Number(r.sayac_degeri),
        kaynak: METER_SOURCE_LABELS[r.kaynak] || r.kaynak || 'Okuma',
      }))
      .filter((p) => p.tarih && Number.isFinite(p.deger))
      .sort((x, y) => x.tarih.localeCompare(y.tarih) || x.deger - y.deger);

    return {
      enrichedAsset: {
        ...asset,
        dolumlar,
        bakim_gecmisi,
        parca_takip,
        okumalar,
        zimmet_rows: snap.zimmetRows,
        _totals: { docs: snap.docTotal, zimmets: snap.zimmetTotal, meterHasMore: snap.meterHasMore },
        _loadMore: loadMoreDossier,
      },
      vaultDocs: adaptRawVaultRows(snap.docRows, finance),
    };
  }, [asset, snap, finance, loadMoreDossier]);

  return {
    enrichedAsset: projected.enrichedAsset,
    vaultDocs: projected.vaultDocs,
    loading,
    error,
    reload: loadAll,
  };
}
