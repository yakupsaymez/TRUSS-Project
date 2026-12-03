import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Tag } from '../../shell/ui.jsx';
import { fmtDate, nf } from '../../data/format.js';
import { can } from '../../data/rbac.js';
import { getVaultSignedAccess } from '../../data/vaultClient.js';
import InspectBlueprintSvg from '../../components/dossier/InspectBlueprintSvg.jsx';
import {
  INSPECTION_ITEMS, adaptZimmetRowsForAsset, canRecordInspection, fetchAssetHandoversLive,
} from '../../components/dossier/inspectionClient.js';

const LazyInspectionDrawer = lazy(() => import('../../components/drawers/InspectionComposerDrawer.jsx'));
const STATE_TONE = { OK: 'ok', KUSURLU: 'amb', KRITIK: 'sig' };
const STATE_TEXT = { OK: 'SAĞLAM', KUSURLU: 'KUSURLU', KRITIK: 'KRİTİK' };

export default function InspectTab({ a, vaultDocs = null, onHistorySaved = null }) {
  const { role, user, compose, go, closeVehicle, toast } = useDash();
  const isMachine = a.sayac_turu === 'SMH' || a.tip !== 'ARAC';
  const [fallbackState, setFallbackState] = useState(null);
  const fallbackRows = fallbackState?.aracId === a.arac_id ? fallbackState.rows : null;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selId, setSelId] = useState(null);
  const [visibleLimit, setVisibleLimit] = useState(20);
  const [signedUrls, setSignedUrls] = useState({});

  useEffect(() => {
    if (Array.isArray(a.zimmet_rows)) return undefined;
    const ctrl = new AbortController();
    const targetId = a.arac_id;
    fetchAssetHandoversLive(targetId, ctrl.signal).then((rows) => { if (!ctrl.signal.aborted) setFallbackState({ aracId: targetId, rows }); }).catch(() => null);
    return () => ctrl.abort();
  }, [a.arac_id, a.zimmet_rows]);

  const { activeAssignment, inspections } = useMemo(
    () => adaptZimmetRowsForAsset(a.zimmet_rows ?? fallbackRows ?? [], isMachine),
    [a.zimmet_rows, fallbackRows, isMachine]
  );

  const activeIns = useMemo(() => {
    if (!inspections.length) return null;
    const found = selId ? inspections.find((m) => m.id === selId || m.muayene_id === Number(selId)) : null;
    return found || inspections[inspections.length - 1];
  }, [inspections, selId]);

  const photos = useMemo(() => {
    if (!activeIns) return [];
    const byId = new Map();
    for (const d of activeIns.belgeler || []) byId.set(Number(d.belge_id), d);
    for (const v of Array.isArray(vaultDocs) ? vaultDocs : []) {
      if (v.varlik_tipi === 'zimmet' && Number(v.varlik_id) === Number(activeIns.muayene_id) && !byId.has(Number(v.belge_id))) byId.set(Number(v.belge_id), v);
    }
    return [...byId.values()];
  }, [activeIns, vaultDocs]);

  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    for (const doc of photos) {
      if (signedUrls[doc.belge_id]) continue;
      getVaultSignedAccess(doc.belge_id, { signal: ctrl.signal }).then((res) => {
        if (!cancelled && !ctrl.signal.aborted && res.ok && res.data?.erisim_url) {
          setSignedUrls((prev) => ({ ...prev, [doc.belge_id]: res.data.erisim_url }));
        }
      });
    }
    return () => { cancelled = true; ctrl.abort(); };
  }, [photos, signedUrls]);

  const canWrite = canRecordInspection(role, user, a, activeAssignment);
  const canOpenWo = can(role, 'is_emri.ac') && a.durum !== 'ARSIV';

  const handleOpenSigned = async (belgeId, indir = false) => {
    const res = await getVaultSignedAccess(belgeId, { indir });
    toast(res);
    if (res.ok && res.data?.erisim_url) setSignedUrls((prev) => ({ ...prev, [belgeId]: res.data.erisim_url }));
  };

  const tipLabel = (t) => (t === 'TESLIM_ALMA' || t === 'TESLIM' ? 'Teslim Alma' : t === 'TESLIM_ETME' || t === 'IADE' ? 'Teslim Etme' : t);
  const sonucLabel = (s) => ({ TEMIZ: 'TEMİZ', SAGLAM: 'SAĞLAM', KUSURLU: 'KUSURLU', KRITIK: 'KRİTİK', OK: 'SAĞLAM' }[s] || s);
  const woDurumLabel = (s) => ({ acik: 'AÇIK', onay_bekliyor: 'ONAY BEKLİYOR', serviste: 'SERVİSTE', tamamlandi: 'TAMAMLANDI', iptal: 'İPTAL' }[String(s || 'acik').toLowerCase()] || 'AÇIK');
  const woOncelikLabel = (s) => ({ dusuk: 'DÜŞÜK', normal: 'NORMAL', yuksek: 'YÜKSEK', kritik: 'KRİTİK' }[String(s || 'yuksek').toLowerCase()] || 'YÜKSEK');

  return (
    <div className="dx-stack" data-testid="dossier-inspect-tab">
      <div className="dx-tools">
        <span className="dx-code">OZALİT: {isMachine ? 'İŞ MAKİNESİ (SMH)' : 'ARAÇ ŞASİSİ (KM)'} · TUTANAK: Gösterilen {Math.min(visibleLimit, inspections.length)} / Toplam {inspections.length}</span>
        {canWrite && (
          <button type="button" className="dx-btn dx-btn--xs dx-btn--solid" style={{ marginLeft: 'auto' }} onClick={() => setDrawerOpen(true)} data-testid="btn-open-inspection-drawer">
            + YENİ MUAYENE TUTANAĞI
          </button>
        )}
      </div>

      {inspections.length > 0 && (
        <div className="dx-insp__tabs" role="tablist" aria-label="Muayene tutanakları">
          {inspections.slice().reverse().slice(0, visibleLimit).map((m) => (
            <button key={m.id} type="button" role="tab" aria-selected={activeIns?.id === m.id} className={activeIns?.id === m.id ? 'is-on' : ''} onClick={() => setSelId(m.id)} data-testid={`inspect-tab-${m.muayene_id}`}>
              <b>{tipLabel(m.muayene_tipi)}</b>
              <span>{m.id} · {fmtDate(m.tarih)}</span>
              <small>{m.kusurlar.length} kusur · {Math.max(m.foto_sayisi, m.belgeler.length)} fotoğraf</small>
            </button>
          ))}
          {(inspections.length > visibleLimit || (a._totals?.zimmets || 0) > (a.zimmet_rows?.length || 0)) && (
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => { setVisibleLimit((n) => n + 20); a._loadMore?.('zimmets'); }} data-testid="btn-inspect-load-more">
              DAHA FAZLA YÜKLE
            </button>
          )}
        </div>
      )}

      <div className="dx-insp">
        <InspectBlueprintSvg isMachine={isMachine} values={activeIns ? activeIns.values : null} />
        <div className="dx-insp__r">
          {!activeIns ? (
            <div className="dx-panel fig" data-testid="inspect-empty-state">
              <div className="dx-pb"><p className="dx-empty">Bu varlık için kayıtlı zimmet muayene tutanağı bulunmuyor.</p></div>
            </div>
          ) : (
            <>
              <dl className="dx-facts dx-facts--2">
                <div><dt>Sürücü · Tür</dt><dd>{activeIns.surucu} · <i>{tipLabel(activeIns.muayene_tipi)}</i></dd></div>
                <div>
                  <dt>Sayaç · Genel Sonuç</dt>
                  <dd className="mono-s">
                    {activeIns.sayac_degeri != null ? `${nf(activeIns.sayac_degeri, a.sayac_turu === 'SMH' ? 1 : 0)} ${a.sayac_turu}` : '—'} ·{' '}
                    <Tag tone={activeIns.genel_sonuc === 'KRITIK' ? 'sig' : activeIns.genel_sonuc === 'KUSURLU' ? 'amb' : 'ok'}>{sonucLabel(activeIns.genel_sonuc)}</Tag>
                  </dd>
                </div>
              </dl>

              {activeIns.olusmus_is_emri_id && (
                <div className="dx-verdict is-err" data-testid="inspect-linked-wo">
                  <b>ATOMİK KUSUR İŞ EMRİ · İE-{activeIns.olusmus_is_emri_id}</b>{' '}
                  ({woDurumLabel(activeIns.is_emri_durum)} · {woOncelikLabel(activeIns.is_emri_oncelik)}){' '}
                  <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => { closeVehicle?.(); go('is-emirleri'); }}>İŞ EMRİNE GİT →</button>
                </div>
              )}

              <ol className="dx-defects" data-testid="inspect-checklist-results">
                {INSPECTION_ITEMS.map((item) => {
                  const st = activeIns.values[item.col] || 'OK';
                  const label = isMachine ? item.machLabel : item.carLabel;
                  return (
                    <li key={item.col}>
                      <i className={`dx-num ${st === 'KRITIK' ? 'is-sig' : st === 'KUSURLU' ? 'is-amb' : ''}`}>{item.no}</i>
                      <span><b>{label}</b><small>{STATE_TEXT[st]}</small></span>
                      {st !== 'OK' && !activeIns.olusmus_is_emri_id && canOpenWo ? (
                        <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => compose({ arac_id: a.id, baslik: `${label} kusuru (${activeIns.id})`, kategori: 'MUAYENE_KUSURU', oncelik: st === 'KRITIK' ? 'KRITIK' : 'YUKSEK', aciklama: activeIns.notlar || `${label}: ${STATE_TEXT[st]}` })}>İŞ EMRİ →</button>
                      ) : (
                        <Tag tone={STATE_TONE[st]}>{STATE_TEXT[st]}</Tag>
                      )}
                    </li>
                  );
                })}
              </ol>

              {activeIns.notlar && <p className="dx-note">{activeIns.notlar}</p>}

              <section className="dx-sub" data-testid="inspect-vault-photos">
                <h3 className="dx-h3"><span>SAHA FOTOĞRAFLARI</span> İmzalı zimmet görselleri</h3>
                {photos.length > 0 ? (
                  <ul className="dx-vault">
                    {photos.map((doc) => {
                      const url = signedUrls[doc.belge_id] || null;
                      return (
                        <li key={doc.belge_id} data-testid="inspect-photo-row">
                          <span className="dx-vault__t">
                            <b>{doc.orijinal_ad}</b>
                            <small>Belge #{doc.belge_id} · {Math.max(1, Math.round(Number(doc.boyut_bayt || 0) / 1024))} KB</small>
                          </span>
                          <span className="dx-vault__d">
                            {url && <a href={url} target="_blank" rel="noopener noreferrer" className="dx-btn dx-btn--xs dx-btn--solid" data-testid="link-inspect-photo-erisim">ÖNİZLE / AÇ ↗</a>}
                            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => handleOpenSigned(doc.belge_id, true)} data-testid="btn-inspect-photo-access">İNDİR (/erisim)</button>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="dx-axcap">Bu muayene tutanağına yüklenmiş saha fotoğrafı bulunmuyor.</p>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      {drawerOpen && activeAssignment && (
        <Suspense fallback={null}>
          <LazyInspectionDrawer
            open={drawerOpen} asset={a} activeAssignment={activeAssignment} onClose={() => setDrawerOpen(false)}
            onSaved={(newId) => { const targetId = a.arac_id; if (newId) setSelId(`ZM-${newId}`); onHistorySaved?.(); fetchAssetHandoversLive(targetId).then((rows) => setFallbackState({ aracId: targetId, rows })).catch(() => null); }}
          />
        </Suspense>
      )}
    </div>
  );
}
