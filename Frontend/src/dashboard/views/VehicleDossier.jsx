import { useEffect, useRef, useState } from 'react';
import { Drawer } from '../shell/Shell.jsx';
import { useStore } from '../data/store.js';
import { partsFlat } from '../data/derive.js';
import WearMicrometer from '../charts/WearMicrometer.jsx';
import DossierHead from './dossier/DossierHead.jsx';
import InspectTab from './dossier/InspectTab.jsx';
import VaultTab from './dossier/VaultTab.jsx';
import { MeterTab, FuelTab } from './dossier/LedgerTabs.jsx';

/**
 * Sağdan açılan Teknik Araç Dosyası (çekmece kabuğu).
 * Her açılış `state.t` anahtarıyla iç gövdeyi yeniden kurar → sekme seçimi effect içinde setState gerektirmez.
 */
export default function VehicleDossier({ state, open, onClose }) {
  const S = useStore((s) => s);
  const a = state ? S.assets.find((x) => x.id === state.id) : null;
  return (
    <Drawer open={open && !!a} onClose={onClose} label={a ? `Teknik araç dosyası ${a.kod}` : 'Teknik araç dosyası'}>
      {a && <DossierBody key={state.t} a={a} S={S} state={state} onClose={onClose} />}
    </Drawer>
  );
}

function DossierBody({ a, S, state, onClose }) {
  const [tab, setTab] = useState(state.tab || 'sayac');
  const bodyRef = useRef(null);
  useEffect(() => {
    bodyRef.current?.scrollTo(0, 0);
  }, [tab]);
  return (
    <>
      <DossierHead a={a} S={S} onClose={onClose} tab={tab} setTab={setTab} />
      <div className="dx-dos__body" ref={bodyRef}>
        {tab === 'sayac' && <MeterTab a={a} />}
        {tab === 'zimmet' && <InspectTab a={a} />}
        {tab === 'kasa' && <VaultTab a={a} S={S} />}
        {tab === 'parca' && <WearMicrometer parts={partsFlat([a])} limit={12} showAsset={false} />}
        {tab === 'yakit' && <FuelTab a={a} focus={state.fill} />}
      </div>
    </>
  );
}
