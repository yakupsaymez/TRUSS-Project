import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useDash } from '../shell/context.js';
import { Drawer } from '../shell/Shell.jsx';
import { useStore } from '../data/store.js';
import { partsFlat } from '../data/derive.js';
import WearMicrometer from '../charts/WearMicrometer.jsx';
import { useDossierHistory } from '../components/dossier/useDossierHistory.js';
import DossierHead from './dossier/DossierHead.jsx';
import { MeterTab, FuelTab } from './dossier/LedgerTabs.jsx';

const LazyInspectTab = lazy(() => import('./dossier/InspectTab.jsx'));
const LazyVaultTab = lazy(() => import('./dossier/VaultTab.jsx'));
const LazyMaintSection = lazy(() => import('../components/dossier/DossierMaintSection.jsx'));
const LazyPartsSection = lazy(() => import('../components/dossier/DossierPartsSection.jsx'));
const LazyIsgComplianceDrawer = lazy(() => import('../components/dossier/IsgComplianceDrawer.jsx'));

export default function VehicleDossier({ state, open, onClose }) {
  const S = useStore((s) => s);
  const a = state ? S.assets.find((x) => x.id === state.id) : null;
  return (
    <Drawer open={open && !!a} onClose={onClose} label={a ? `Teknik araç dosyası ${a.kod}` : 'Teknik araç dosyası'}>
      {a && <DossierBody key={a.id} a={a} S={S} state={state} onClose={onClose} />}
    </Drawer>
  );
}

function DossierBody({ a, S, state, onClose }) {
  const { finance } = useDash();
  const [tab, setTab] = useState(state.tab || 'sayac');
  const [isgOpen, setIsgOpen] = useState(false);
  const bodyRef = useRef(null);
  const { enrichedAsset, vaultDocs, error: histErr, reload: reloadHistory } = useDossierHistory(a, { finance });
  const active = enrichedAsset || a;

  useEffect(() => {
    if (state?.tab) setTab(state.tab);
  }, [state?.seq, state?.t, state?.tab]);

  useEffect(() => {
    bodyRef.current?.scrollTo(0, 0);
  }, [tab]);

  return (
    <>
      <DossierHead a={active} S={S} onClose={onClose} tab={tab} setTab={setTab} onOpenIsg={() => setIsgOpen(true)} />
      <div className="dx-dos__body" ref={bodyRef}>
        {histErr && (
          <div className="dx-panel fig" role="alert" data-testid="dossier-history-error">
            <div className="dx-pb">
              <p className="dx-verdict is-err">
                <b>{histErr.status} · {histErr.code}</b> {histErr.message}{' '}
                <button type="button" className="dx-btn dx-btn--solid dx-btn--xs" onClick={reloadHistory} data-testid="btn-retry-dossier-history">
                  YENİDEN DENE
                </button>
              </p>
            </div>
          </div>
        )}
        {tab === 'sayac' && <MeterTab a={active} onHistorySaved={reloadHistory} />}
        {tab === 'zimmet' && (
          <Suspense fallback={null}>
            <LazyInspectTab a={active} vaultDocs={vaultDocs} onHistorySaved={reloadHistory} />
          </Suspense>
        )}
        {tab === 'kasa' && (
          <Suspense fallback={null}>
            <LazyVaultTab a={active} S={S} externalDocs={vaultDocs} onVaultChanged={reloadHistory} />
          </Suspense>
        )}
        {tab === 'parca' && (
          <div className="dx-stack">
            <WearMicrometer parts={partsFlat([active])} limit={50} showAsset={false} />
            <Suspense fallback={null}>
              <LazyPartsSection a={active} onHistorySaved={reloadHistory} />
            </Suspense>
          </div>
        )}
        {tab === 'yakit' && <FuelTab a={active} focus={state.fill} onHistorySaved={reloadHistory} />}
        {tab === 'bakim' && (
          <Suspense fallback={null}>
            <LazyMaintSection a={active} onHistorySaved={reloadHistory} />
          </Suspense>
        )}
      </div>
      {isgOpen && (
        <Suspense fallback={null}>
          <LazyIsgComplianceDrawer asset={active} open={isgOpen} onClose={() => setIsgOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
