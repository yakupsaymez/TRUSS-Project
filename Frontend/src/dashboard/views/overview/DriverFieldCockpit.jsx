import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { DATA_SCOPES, subscribeDataChanged } from '@/utils/dataEvents';
import { useDash } from '../../shell/context.js';
import { Panel, Tag, ViewHead } from '../../shell/ui.jsx';
import { useStore } from '../../data/store.js';
import { canCreateFuel, scopeAssets } from '../../data/rbac.js';
import { WO_LABEL, WO_LIVE, WO_TONE } from '../../data/derive.js';
import { fmtDate, nf } from '../../data/format.js';
import { coordStatus, fmtCoord } from '../../data/geo.js';
import { adaptZimmetRowsForAsset, fetchAssetHandoversLive } from '../../components/dossier/inspectionClient.js';

const LazyLocationUpdateDrawer = lazy(() => import('../../components/drawers/LocationUpdateDrawer.jsx'));
const LazyFuelEntryDrawer = lazy(() => import('../../components/drawers/FuelEntryDrawer.jsx'));
const LazyInspectionDrawer = lazy(() => import('../../components/drawers/InspectionComposerDrawer.jsx'));

function computeDeadlineBadge(isoDate, today) {
  if (!isoDate) return { text: 'TANIMSIZ', tone: 'mute' };
  const diff = Math.round((Date.parse(`${isoDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (!Number.isFinite(diff)) return { text: fmtDate(isoDate), tone: 'mute' };
  if (diff < 0) return { text: `${Math.abs(diff)}G GECİKMİŞ (${fmtDate(isoDate)})`, tone: 'sig' };
  if (diff <= 30) return { text: `${diff}G KALDI (${fmtDate(isoDate)})`, tone: 'amb' };
  return { text: `${diff}G (${fmtDate(isoDate)})`, tone: 'ok' };
}

/** ADD-24: DRIVER Saha Kokpiti (00 GENEL). */
export default function DriverFieldCockpit() {
  const { role, user, openVehicle, go, openDevFeedback } = useDash();
  const S = useStore((s) => s);
  const myAsset = useMemo(() => scopeAssets(role, S.assets).find((a) => a.durum !== 'ARSIV') || null, [role, S.assets]);
  const [zimmetRows, setZimmetRows] = useState([]);
  const [locTarget, setLocTarget] = useState(null);
  const [fuelTarget, setFuelTarget] = useState(null);
  const [inspectTarget, setInspectTarget] = useState(null);

  useEffect(() => {
    if (!myAsset?.arac_id) { setZimmetRows([]); return undefined; }
    let alive = true;
    const ctrl = new AbortController();
    const pull = () => {
      fetchAssetHandoversLive(myAsset.arac_id, ctrl.signal).then((rows) => { if (alive && !ctrl.signal.aborted) setZimmetRows(rows); }).catch(() => null);
    };
    pull();
    const unsub = subscribeDataChanged([DATA_SCOPES.ALL, DATA_SCOPES.HANDOVER, DATA_SCOPES.VEHICLE, DATA_SCOPES.WORK_ORDER], pull);
    return () => { alive = false; ctrl.abort(); unsub(); };
  }, [myAsset?.arac_id]);

  const { activeAssignment: fetchedAssignment, inspections } = useMemo(
    () => adaptZimmetRowsForAsset(zimmetRows, myAsset?.sayac_turu === 'SMH'),
    [zimmetRows, myAsset?.sayac_turu]
  );

  const activeAssignment = useMemo(() => {
    if (fetchedAssignment) return fetchedAssignment;
    if (!myAsset) return null;
    const storeZd = (S.zimmet_devirleri || []).find((z) => z.arac_id === myAsset.id && z.aktif);
    if (!storeZd?.atama_id) return null;
    return {
      atama_id: Number(storeZd.atama_id), arac_id: myAsset.arac_id,
      sofor_user_id: Number(user?.user_id || myAsset.zimmetli_surucu?.user_id || 0),
      sofor_ad_soyad: user?.ad || myAsset.zimmetli_surucu?.ad || 'Sürücü',
      hasTeslimAlma: (myAsset.zimmet_muayeneleri || []).some((m) => m.tur === 'TESLIM'),
      hasTeslimEtme: (myAsset.zimmet_muayeneleri || []).some((m) => m.tur === 'IADE'),
    };
  }, [fetchedAssignment, myAsset, S.zimmet_devirleri, user]);

  const openWos = useMemo(() => (myAsset ? S.is_emirleri.filter((w) => w.arac_id === myAsset.id && WO_LIVE(w)) : []), [myAsset, S.is_emirleri]);
  const lastInsp = inspections.length > 0 ? inspections[inspections.length - 1] : (myAsset?.zimmet_muayeneleri || [])[myAsset?.zimmet_muayeneleri?.length - 1] || null;

  return (
    <div className="dx-view" data-testid="driver-field-cockpit">
      <ViewHead
        idx="00" kicker="SAHA KOMUTA · SÜRÜCÜ KOKPİTİ" title="Saha Operasyon Kokpiti"
        serif="Zimmetli varlık durumu, yasal vade ufku ve anlık saha bildirimleri."
        meta={
          <>
            <span>SÜRÜCÜ <b>{user?.ad || '—'}</b></span>
            <span>ZİMMET <b>{myAsset ? myAsset.kod : 'ATANMADI'}</b></span>
            <span>BUGÜN <b>{fmtDate(S.today)} · UTC+3</b></span>
            <button type="button" className="dx-btn" data-testid="btn-cockpit-scorecard" onClick={() => window.dispatchEvent(new CustomEvent('truss:open-operator-scorecard', { detail: {} }))}>PERFORMANS KARNEM</button>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => openDevFeedback?.()} data-testid="btn-cockpit-dev-feedback">GELİŞTİRİCİYE BİLDİR</button>
          </>
        }
      />

      {!myAsset ? (
        <div className="dx-panel fig" data-testid="driver-cockpit-empty">
          <div className="dx-pb"><p className="dx-verdict"><b>AKTİF ZİMMET BULUNMUYOR</b> Üzerinize tanımlı aktif araç veya iş makinesi zimmeti bulunmuyor. Operasyon yöneticinizle iletişime geçin.</p></div>
        </div>
      ) : (
        <>
          <Panel code="DRV.01" title={`${myAsset.kod} · ${myAsset.marka_model}`} sub={`${myAsset.alt_etiket} · ${myAsset.sayac_turu === 'SMH' ? 'İŞ MAKİNESİ (SMH)' : 'ARAÇ (KM)'}`}>
            <div className="dx-stack">
              <dl className="dx-facts">
                <div><dt>Güncel Sayaç</dt><dd>{nf(myAsset.guncel_sayac, myAsset.sayac_turu === 'SMH' ? 1 : 0)} <i>{myAsset.sayac_turu}</i></dd></div>
                <div>
                  <dt>Son Saha Konumu</dt>
                  <dd>{myAsset.son_konum_adi || myAsset.saha?.ad || '—'} <i>{coordStatus(myAsset.enlem, myAsset.boylam) === 'OK' ? `(${fmtCoord(myAsset.enlem, 'K', 'G')} ${fmtCoord(myAsset.boylam, 'D', 'B')})` : '(Koordinat yok)'}</i></dd>
                </div>
                {[['Muayene Vadesi', myAsset.muayene_tarihi], ['Trafik Sigortası', myAsset.sigorta_tarihi], ['Kasko Vadesi', myAsset.kasko_tarihi]].map(([lbl, dt]) => {
                  const b = computeDeadlineBadge(dt, S.today);
                  return <div key={lbl}><dt>{lbl}</dt><dd><Tag tone={b.tone}>{b.text}</Tag></dd></div>;
                })}
              </dl>

              <div className="dx-chips" role="group" aria-label="Hızlı saha aksiyonları">
                <button type="button" className="dx-btn dx-btn--solid" onClick={() => openVehicle(myAsset.id, { tab: 'sayac' })} data-testid="btn-cockpit-meter">SAYAÇ OKUMASI GİR</button>
                <button type="button" className="dx-btn dx-btn--line" onClick={() => setLocTarget(myAsset)} data-testid="btn-cockpit-location">KONUM GÜNCELLE</button>
                {canCreateFuel(role) && <button type="button" className="dx-btn dx-btn--line" onClick={() => setFuelTarget(myAsset)} data-testid="btn-cockpit-fuel">YAKIT FİŞİ GİR</button>}
                {activeAssignment && <button type="button" className="dx-btn dx-btn--sig" onClick={() => setInspectTarget({ asset: myAsset, assignment: activeAssignment })} data-testid="btn-cockpit-inspect">MUAYENE / HASAR BİLDİR</button>}
                <button type="button" className="dx-btn dx-btn--ghost" onClick={() => openVehicle(myAsset.id, { tab: 'zimmet' })} data-testid="btn-cockpit-dossier">ARAÇ DOSYASINI AÇ →</button>
              </div>
            </div>
          </Panel>

          <div className="dx-grid2">
            <Panel code="DRV.02" title="Açık Saha İş Emirleri" sub={`${myAsset.kod} üzerindeki aktif arıza ve bakım kayıtları`}>
              {openWos.length > 0 ? (
                <table className="dx-mini">
                  <thead><tr><th>No</th><th>Başlık</th><th>Durum</th></tr></thead>
                  <tbody>
                    {openWos.map((w) => (
                      <tr key={w.id} onClick={() => go('is-emirleri')}><td className="mono-s"><b>{w.id}</b></td><td>{w.baslik}</td><td><Tag tone={WO_TONE[w.durum]}>{WO_LABEL[w.durum]}</Tag></td></tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="dx-empty">Aracınızda açık iş emri bulunmuyor.</p>
              )}
            </Panel>

            <Panel code="DRV.03" title="Son Zimmet Muayenesi" sub="Kayıtlı son teslim alma / teslim etme tutanağı">
              {lastInsp ? (
                <div className="dx-stack">
                  <p className="dx-verdict">
                    <b>
                      {lastInsp.id} · {fmtDate(lastInsp.tarih)}
                      {(lastInsp.muayene_tipi || lastInsp.tur) ? ` · ${{ TESLIM_ALMA: 'Teslim Alma', TESLIM_ETME: 'Teslim Etme', TESLIM: 'Teslim Alma', IADE: 'Teslim Etme' }[lastInsp.muayene_tipi || lastInsp.tur] || lastInsp.muayene_tipi || lastInsp.tur}` : ''}
                    </b>{' '}
                    Sonuç: <Tag tone={lastInsp.genel_sonuc === 'KRITIK' ? 'sig' : lastInsp.genel_sonuc === 'KUSURLU' ? 'amb' : 'ok'}>{{ TEMIZ: 'TEMİZ', SAGLAM: 'SAĞLAM', KUSURLU: 'KUSURLU', KRITIK: 'KRİTİK' }[lastInsp.genel_sonuc] || lastInsp.genel_sonuc}</Tag>
                    {lastInsp.sayac_degeri != null ? ` · Sayaç: ${nf(lastInsp.sayac_degeri, myAsset.sayac_turu === 'SMH' ? 1 : 0)} ${myAsset.sayac_turu}` : ''}
                  </p>
                  <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => openVehicle(myAsset.id, { tab: 'zimmet' })}>OZALİT VE FOTOĞRAFLARI GÖRÜNTÜLE →</button>
                </div>
              ) : (
                <p className="dx-empty">Henüz kayıtlı zimmet muayene tutanağı yok.</p>
              )}
            </Panel>
          </div>
        </>
      )}

      {locTarget && <Suspense fallback={null}><LazyLocationUpdateDrawer open={Boolean(locTarget)} lockedAsset={locTarget} onClose={() => setLocTarget(null)} /></Suspense>}
      {fuelTarget && <Suspense fallback={null}><LazyFuelEntryDrawer open={Boolean(fuelTarget)} mode="create" lockedAsset={fuelTarget} onClose={() => setFuelTarget(null)} /></Suspense>}
      {inspectTarget && (
        <Suspense fallback={null}>
          <LazyInspectionDrawer open={Boolean(inspectTarget)} asset={inspectTarget.asset} activeAssignment={inspectTarget.assignment} onClose={() => setInspectTarget(null)} onSaved={() => openVehicle(inspectTarget.asset.id, { tab: 'zimmet' })} />
        </Suspense>
      )}
    </div>
  );
}
