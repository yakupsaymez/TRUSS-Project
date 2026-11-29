import { lazy, Suspense, useMemo } from 'react';
import { createPortal } from 'react-dom';
import useOverlayStack from '@/hooks/useOverlayStack';
import { useDash } from '../shell/context.js';
import { useStore } from '../data/store.js';
import { scopeAssets } from '../data/rbac.js';

const LazyAssetCreateDrawer = lazy(() => import('./drawers/AssetCreateDrawer.jsx'));
const LazyFuelEntryDrawer = lazy(() => import('./drawers/FuelEntryDrawer.jsx'));
const LazyTeamUserCreateDrawer = lazy(() => import('./drawers/TeamUserCreateDrawer.jsx'));
const LazyWoComposer = lazy(() => import('../views/workorders/WoComposer.jsx'));

/**
 * OPUS-11 — ⌘K Hızlı Oluştur taşıyıcısı.
 * Aktif sekmeden ayrılmadan ilgili React.lazy çekmeceyi açar; LIFO Escape yalnız açık çekmeceyi kapatır.
 */
export default function QuickCreateHost({ kind, onClose }) {
  const { role } = useDash();
  const assets = useStore((s) => s.assets);
  const scopedAssets = useMemo(() => scopeAssets(role, assets), [role, assets]);
  useOverlayStack(kind === 'wo', onClose, { lockScroll: true });

  if (!kind || typeof document === 'undefined') return null;
  const host = document.querySelector('.dx.db-shell') || document.body;

  return (
    <Suspense fallback={null}>
      {kind === 'asset' && <LazyAssetCreateDrawer open onClose={onClose} />}
      {kind === 'fuel' && <LazyFuelEntryDrawer open mode="create" assets={scopedAssets} onClose={onClose} />}
      {kind === 'user' && <LazyTeamUserCreateDrawer open onClose={onClose} />}
      {kind === 'wo' &&
        createPortal(
          <div className="dx-drawer is-open" style={{ zIndex: 58 }} data-testid="drawer-quick-wo">
            <div className="dx-drawer__scrim" onClick={onClose} aria-hidden="true" />
            <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label="Yeni iş emri aç" tabIndex={-1}>
              <div className="dx-dos__body">
                <LazyWoComposer prefill={null} assets={scopedAssets} inOverlayDrawer onDone={() => onClose()} />
              </div>
            </aside>
          </div>,
          host
        )}
    </Suspense>
  );
}
