import { lazy, Suspense, useEffect, useState } from 'react';
import { useDash } from '../shell/context.js';
import { can } from '../data/rbac.js';
import { getState, useStore } from '../data/store.js';

const LazyFleetOnboardingDrawer = lazy(() => import('./drawers/FleetOnboardingDrawer.jsx'));
const LazyAssetQrLabelDrawer = lazy(() => import('./drawers/AssetQrLabelDrawer.jsx'));
const LazyQrFieldActionDrawer = lazy(() => import('./drawers/QrFieldActionDrawer.jsx'));

/**
 * V3.6-P1A/P1B — Kabuk seviyesinde tembel (lazy) aksiyon ve saha QR taşıyıcısı.
 * Dashboard.jsx ve TopBar.jsx dosyalarına dokunmadan (0 B diff) global olayları dinler.
 */
export default function ShellActionHost() {
  const { role, liveReady } = useDash();
  const assets = useStore((s) => s.assets);
  const [fleetImportOpen, setFleetImportOpen] = useState(false);
  const [qrLabelAssetId, setQrLabelAssetId] = useState(null);
  const [qrFieldState, setQrFieldState] = useState({ open: false, query: '' });

  const canCreateAsset = can(role, 'arac.yaz');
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
    const handleOpenFleetImport = () => {
      if (canCreateAsset) setFleetImportOpen(true);
    };
    const handleOpenAssetQr = (ev) => {
      const assetId = ev?.detail?.assetId;
      if (!isDriver && assetId && getState().assets.some((a) => a.id === assetId)) {
        setQrLabelAssetId(assetId);
      }
    };
    const handleOpenQrField = (ev) => {
      setQrFieldState({ open: true, query: String(ev?.detail?.query || '') });
    };
    const handleSessionCleared = () => {
      setFleetImportOpen(false);
      setQrLabelAssetId(null);
      setQrFieldState({ open: false, query: '' });
      import('./drawers/pwaFieldRuntime.js').then((mod) => mod.clearPwaSessionArtifacts()).catch(() => {});
    };
    window.addEventListener('truss:open-fleet-import', handleOpenFleetImport);
    window.addEventListener('truss:open-asset-qr', handleOpenAssetQr);
    window.addEventListener('truss:open-qr-field', handleOpenQrField);
    window.addEventListener('truss:session-cleared', handleSessionCleared);
    window.addEventListener('truss:auth-invalidated', handleSessionCleared);
    return () => {
      window.removeEventListener('truss:open-fleet-import', handleOpenFleetImport);
      window.removeEventListener('truss:open-asset-qr', handleOpenAssetQr);
      window.removeEventListener('truss:open-qr-field', handleOpenQrField);
      window.removeEventListener('truss:session-cleared', handleSessionCleared);
      window.removeEventListener('truss:auth-invalidated', handleSessionCleared);
    };
  }, [canCreateAsset, isDriver]);

  const qrAsset = !isDriver && qrLabelAssetId ? assets.find((a) => a.id === qrLabelAssetId) || null : null;
  if ((!fleetImportOpen || !canCreateAsset) && !qrAsset && !qrFieldState.open) return null;

  return (
    <Suspense fallback={null}>
      {fleetImportOpen && canCreateAsset && <LazyFleetOnboardingDrawer open={fleetImportOpen} onClose={() => setFleetImportOpen(false)} />}
      {qrAsset && <LazyAssetQrLabelDrawer asset={qrAsset} open={Boolean(qrAsset)} onClose={() => setQrLabelAssetId(null)} />}
      {qrFieldState.open && <LazyQrFieldActionDrawer open={qrFieldState.open} initialQuery={qrFieldState.query} onClose={() => setQrFieldState({ open: false, query: '' })} />}
    </Suspense>
  );
}
