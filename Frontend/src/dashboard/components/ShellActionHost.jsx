import { lazy, Suspense, useEffect, useState } from 'react';
import { useDash } from '../shell/context.js';
import { can } from '../data/rbac.js';
import { getState, useStore } from '../data/store.js';

const LazyFleetOnboardingDrawer = lazy(() => import('./drawers/FleetOnboardingDrawer.jsx'));
const LazyAssetQrLabelDrawer = lazy(() => import('./drawers/AssetQrLabelDrawer.jsx'));
const LazyQrFieldActionDrawer = lazy(() => import('./drawers/QrFieldActionDrawer.jsx'));
const LazyEfaturaErpDrawer = lazy(() => import('./drawers/EfaturaErpDrawer.jsx'));
const LazyPredictiveIsgDrawer = lazy(() => import('./drawers/PredictiveIsgDrawer.jsx'));
const LazyOperatorScorecardDrawer = lazy(() => import('./drawers/OperatorScorecardDrawer.jsx'));

export default function ShellActionHost() {
  const { role, liveReady } = useDash();
  const assets = useStore((s) => s.assets);
  const [modal, setModal] = useState(null);

  const canCreateAsset = can(role, 'arac.yaz');
  const canFinans = can(role, 'finans');
  const isDriver = role?.rol === 'DRIVER';
  const canOpsMgr = role?.rol === 'SYSTEM_ADMIN' || (role?.rol === 'FLEET_MANAGER' && !(role?.yetkiler?.envanter === false && role?.yetkiler?.zimmet === false && role?.yetkiler?.bakim === false));
  const canScorecard = isDriver || role?.rol === 'SYSTEM_ADMIN' || (role?.rol === 'FLEET_MANAGER' && !(role?.yetkiler?.ekip === false && role?.yetkiler?.zimmet === false && role?.yetkiler?.envanter === false && role?.yetkiler?.yakit === false && role?.yetkiler?.bakim === false));

  useEffect(() => {
    if (!liveReady) return undefined;
    let alive = true;
    import('./drawers/pwaFieldRuntime.js')
      .then((mod) => {
        if (!alive) return;
        mod.registerProductionServiceWorker();
        const pending = mod.consumePendingQrTarget();
        if (pending) setModal({ type: 'qr-field', query: pending });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [liveReady]);

  useEffect(() => {
    const clearAll = () => {
      setModal(null);
      import('./drawers/pwaFieldRuntime.js').then((mod) => mod.clearPwaSessionArtifacts()).catch(() => {});
    };
    const bindings = [
      ['truss:open-fleet-import', () => { if (canCreateAsset) setModal({ type: 'fleet-import' }); }],
      ['truss:open-asset-qr', (ev) => { const assetId = ev?.detail?.assetId; if (!isDriver && assetId && getState().assets.some((a) => a.id === assetId)) setModal({ type: 'asset-qr', assetId }); }],
      ['truss:open-qr-field', (ev) => setModal({ type: 'qr-field', query: String(ev?.detail?.query || '') })],
      ['truss:open-efatura-erp', (ev) => { if (canFinans) setModal({ type: 'efatura-erp', tab: ev?.detail?.tab === 'erp' ? 'erp' : 'audit' }); }],
      ['truss:open-predictive-isg', (ev) => { if (canOpsMgr) setModal({ type: 'predictive-isg', tab: ev?.detail?.tab === 'isg' ? 'isg' : 'predictive', site: String(ev?.detail?.site || '') }); }],
      ['truss:open-operator-scorecard', (ev) => { if (canScorecard) setModal({ type: 'operator-scorecard', userId: ev?.detail?.userId || null }); }],
      ['truss:session-cleared', clearAll],
      ['truss:auth-invalidated', clearAll],
    ];
    bindings.forEach(([ev, fn]) => window.addEventListener(ev, fn));
    return () => bindings.forEach(([ev, fn]) => window.removeEventListener(ev, fn));
  }, [canCreateAsset, canFinans, canOpsMgr, canScorecard, isDriver]);

  const qrAsset = modal?.type === 'asset-qr' && !isDriver ? assets.find((a) => a.id === modal.assetId) || null : null;
  const close = () => setModal(null);
  const active = (modal?.type === 'fleet-import' && canCreateAsset) || Boolean(qrAsset) || modal?.type === 'qr-field' || (modal?.type === 'efatura-erp' && canFinans) || (modal?.type === 'predictive-isg' && canOpsMgr) || (modal?.type === 'operator-scorecard' && canScorecard);
  if (!active) return null;

  return (
    <Suspense fallback={null}>
      {modal.type === 'fleet-import' && canCreateAsset && <LazyFleetOnboardingDrawer open onClose={close} />}
      {qrAsset && <LazyAssetQrLabelDrawer asset={qrAsset} open={Boolean(qrAsset)} onClose={close} />}
      {modal.type === 'qr-field' && <LazyQrFieldActionDrawer open initialQuery={modal.query || ''} onClose={close} />}
      {modal.type === 'efatura-erp' && canFinans && <LazyEfaturaErpDrawer open initialTab={modal.tab || 'audit'} onClose={close} />}
      {modal.type === 'predictive-isg' && canOpsMgr && <LazyPredictiveIsgDrawer open initialTab={modal.tab || 'predictive'} initialSite={modal.site || ''} onClose={close} />}
      {modal.type === 'operator-scorecard' && canScorecard && <LazyOperatorScorecardDrawer open initialUserId={modal.userId || null} onClose={close} />}
    </Suspense>
  );
}
