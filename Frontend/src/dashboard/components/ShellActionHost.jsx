import { lazy, Suspense, useEffect, useState } from 'react';
import { useDash } from '../shell/context.js';
import { can } from '../data/rbac.js';
import { getState, useStore } from '../data/store.js';

const LazyFleetOnboardingDrawer = lazy(() => import('./drawers/FleetOnboardingDrawer.jsx'));
const LazyAssetQrLabelDrawer = lazy(() => import('./drawers/AssetQrLabelDrawer.jsx'));
const LazyQrFieldActionDrawer = lazy(() => import('./drawers/QrFieldActionDrawer.jsx'));
const LazyEfaturaErpDrawer = lazy(() => import('./drawers/EfaturaErpDrawer.jsx'));

export default function ShellActionHost() {
  const { role, liveReady } = useDash();
  const assets = useStore((s) => s.assets);
  const [fleetImportOpen, setFleetImportOpen] = useState(false);
  const [qrLabelAssetId, setQrLabelAssetId] = useState(null);
  const [qrFieldState, setQrFieldState] = useState({ open: false, query: '' });
  const [efaturaState, setEfaturaState] = useState({ open: false, tab: 'audit' });

  const canCreateAsset = can(role, 'arac.yaz');
  const canFinans = can(role, 'finans');
  const isDriver = role?.rol === 'DRIVER';

  useEffect(() => {
    if (!liveReady) return undefined;
    let alive = true;
    import('./drawers/pwaFieldRuntime.js')
      .then((mod) => {
        if (!alive) return;
        mod.registerProductionServiceWorker();
        const pending = mod.consumePendingQrTarget();
        if (pending) setQrFieldState({ open: true, query: pending });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [liveReady]);

  useEffect(() => {
    const handleOpenFleetImport = () => { if (canCreateAsset) setFleetImportOpen(true); };
    const handleOpenAssetQr = (ev) => {
      const assetId = ev?.detail?.assetId;
      if (!isDriver && assetId && getState().assets.some((a) => a.id === assetId)) setQrLabelAssetId(assetId);
    };
    const handleOpenQrField = (ev) => setQrFieldState({ open: true, query: String(ev?.detail?.query || '') });
    const handleOpenEfaturaErp = (ev) => {
      if (canFinans) setEfaturaState({ open: true, tab: ev?.detail?.tab === 'erp' ? 'erp' : 'audit' });
    };
    const handleSessionCleared = () => {
      setFleetImportOpen(false);
      setQrLabelAssetId(null);
      setQrFieldState({ open: false, query: '' });
      setEfaturaState({ open: false, tab: 'audit' });
      import('./drawers/pwaFieldRuntime.js').then((mod) => mod.clearPwaSessionArtifacts()).catch(() => {});
    };
    const bindings = [
      ['truss:open-fleet-import', handleOpenFleetImport],
      ['truss:open-asset-qr', handleOpenAssetQr],
      ['truss:open-qr-field', handleOpenQrField],
      ['truss:open-efatura-erp', handleOpenEfaturaErp],
      ['truss:session-cleared', handleSessionCleared],
      ['truss:auth-invalidated', handleSessionCleared],
    ];
    bindings.forEach(([ev, fn]) => window.addEventListener(ev, fn));
    return () => bindings.forEach(([ev, fn]) => window.removeEventListener(ev, fn));
  }, [canCreateAsset, canFinans, isDriver]);

  const qrAsset = !isDriver && qrLabelAssetId ? assets.find((a) => a.id === qrLabelAssetId) || null : null;
  if ((!fleetImportOpen || !canCreateAsset) && !qrAsset && !qrFieldState.open && (!efaturaState.open || !canFinans)) return null;

  return (
    <Suspense fallback={null}>
      {fleetImportOpen && canCreateAsset && <LazyFleetOnboardingDrawer open={fleetImportOpen} onClose={() => setFleetImportOpen(false)} />}
      {qrAsset && <LazyAssetQrLabelDrawer asset={qrAsset} open={Boolean(qrAsset)} onClose={() => setQrLabelAssetId(null)} />}
      {qrFieldState.open && <LazyQrFieldActionDrawer open={qrFieldState.open} initialQuery={qrFieldState.query} onClose={() => setQrFieldState({ open: false, query: '' })} />}
      {efaturaState.open && canFinans && <LazyEfaturaErpDrawer open={efaturaState.open} initialTab={efaturaState.tab} onClose={() => setEfaturaState({ open: false, tab: 'audit' })} />}
    </Suspense>
  );
}
