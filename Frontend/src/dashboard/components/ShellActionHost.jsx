import { lazy, Suspense, useEffect, useState } from 'react';
import { useDash } from '../shell/context.js';
import { can } from '../data/rbac.js';

const LazyFleetOnboardingDrawer = lazy(() => import('./drawers/FleetOnboardingDrawer.jsx'));

/**
 * V3.6-P1A — Kabuk seviyesinde tembel (lazy) aksiyon ve sihirbaz taşıyıcısı.
 * Dashboard.jsx ve TopBar.jsx dosyalarına dokunmadan (0 B diff) global olayları dinler.
 */
export default function ShellActionHost() {
  const { role } = useDash();
  const [fleetImportOpen, setFleetImportOpen] = useState(false);
  const canCreateAsset = can(role, 'arac.yaz');

  useEffect(() => {
    const handleOpenFleetImport = () => {
      if (canCreateAsset) setFleetImportOpen(true);
    };
    const handleSessionCleared = () => {
      setFleetImportOpen(false);
    };
    window.addEventListener('truss:open-fleet-import', handleOpenFleetImport);
    window.addEventListener('truss:session-cleared', handleSessionCleared);
    window.addEventListener('truss:auth-invalidated', handleSessionCleared);
    return () => {
      window.removeEventListener('truss:open-fleet-import', handleOpenFleetImport);
      window.removeEventListener('truss:session-cleared', handleSessionCleared);
      window.removeEventListener('truss:auth-invalidated', handleSessionCleared);
    };
  }, [canCreateAsset]);

  if (!fleetImportOpen || !canCreateAsset) return null;

  return (
    <Suspense fallback={null}>
      <LazyFleetOnboardingDrawer open={fleetImportOpen} onClose={() => setFleetImportOpen(false)} />
    </Suspense>
  );
}
