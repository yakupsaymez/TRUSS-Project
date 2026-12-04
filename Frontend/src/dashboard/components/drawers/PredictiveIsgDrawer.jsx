import { useEffect, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Drawer } from '../../shell/Shell.jsx';
import { Tag } from '../../shell/ui.jsx';
import PredictiveHorizonTab from './PredictiveHorizonTab.jsx';
import SiteIsgManifestoTab from './SiteIsgManifestoTab.jsx';

export default function PredictiveIsgDrawer({ open, initialTab = 'predictive', initialSite = '', onClose }) {
  const { role } = useDash();
  const [tab, setTab] = useState(initialTab === 'isg' ? 'isg' : 'predictive');

  useEffect(() => {
    if (open) setTab(initialTab === 'isg' ? 'isg' : 'predictive');
  }, [open, initialTab]);

  const canOpsMgr =
    role?.rol === 'SYSTEM_ADMIN' ||
    (role?.rol === 'FLEET_MANAGER' &&
      !(role?.yetkiler?.envanter === false && role?.yetkiler?.zimmet === false && role?.yetkiler?.bakim === false));

  if (!canOpsMgr) return null;

  return (
    <Drawer open={open} onClose={onClose} label="Kestirimci Duruş Takvimi ve Şantiye İSG Manifestosu">
      <div data-testid="drawer-predictive-isg" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <div className="dx-dos__h" style={{ paddingBottom: 12 }}>
          <div className="dx-dos__top">
            <span className="dx-code">OPS.V36 · KESTİRİMCİ BAKIM PROJEKSİYONU &amp; ŞANTİYE İSG KAPI MÜHRÜ</span>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={onClose}>KAPAT ×</button>
          </div>
          <div className="dx-dos__title">
            <h2>Kestirimci Duruş &amp; Şantiye İSG</h2>
            <Tag tone="ok">30/60/90G</Tag>
            <Tag tone="mute">SHA-256 A4 MANİFESTO</Tag>
          </div>
          <div className="dx-seg" role="tablist" aria-label="Kestirimci takvim ve saha İSG sekmeleri" style={{ marginTop: 10 }}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'predictive'}
              data-testid="tab-predictive-horizon"
              className={tab === 'predictive' ? 'is-on' : ''}
              onClick={() => setTab('predictive')}
            >
              30/60/90G Duruş &amp; Nakit Takvimi
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'isg'}
              data-testid="tab-site-isg-manifesto"
              className={tab === 'isg' ? 'is-on' : ''}
              onClick={() => setTab('isg')}
            >
              Şantiye Toplu İSG Manifestosu
            </button>
          </div>
        </div>

        <div className="dx-dos__body dx-stack">
          {tab === 'isg' ? <SiteIsgManifestoTab initialSite={initialSite} /> : <PredictiveHorizonTab onClose={onClose} />}
        </div>
      </div>
    </Drawer>
  );
}
