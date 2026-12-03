import { useEffect, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Drawer } from '../../shell/Shell.jsx';
import { Tag } from '../../shell/ui.jsx';
import { can } from '../../data/rbac.js';
import EfaturaAuditTab from './EfaturaAuditTab.jsx';
import ErpJournalExportTab from './ErpJournalExportTab.jsx';

export default function EfaturaErpDrawer({ open, initialTab = 'audit', onClose }) {
  const { role } = useDash();
  const [tab, setTab] = useState(initialTab === 'erp' ? 'erp' : 'audit');

  useEffect(() => {
    if (open) setTab(initialTab === 'erp' ? 'erp' : 'audit');
  }, [open, initialTab]);

  if (!can(role, 'finans')) return null;

  return (
    <Drawer open={open} onClose={onClose} label="e-Fatura Mutabakat Denetçisi ve ERP Mahsup İhracı">
      <div data-testid="drawer-efatura-erp" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <div className="dx-dos__h" style={{ paddingBottom: 12 }}>
          <div className="dx-dos__top">
            <span className="dx-code">FIN.UBL · GİB UBL-TR 2.1 DENETÇİSİ &amp; ERP MUHASEBE KÖPRÜSÜ</span>
            <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={onClose}>KAPAT ×</button>
          </div>
          <div className="dx-dos__title">
            <h2>e-Fatura Mutabakat &amp; ERP Mahsup</h2>
            <Tag tone="ok">UBL-TR 2.1</Tag>
            <Tag tone="mute">LOGO · MİKRO · SAP FI</Tag>
          </div>
          <div className="dx-seg" role="tablist" aria-label="Finans denetim ve ihraç sekmeleri" style={{ marginTop: 10 }}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'audit'}
              data-testid="tab-efatura-audit"
              className={tab === 'audit' ? 'is-on' : ''}
              onClick={() => setTab('audit')}
            >
              e-Fatura Mutabakat Denetçisi
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'erp'}
              data-testid="tab-erp-journal"
              className={tab === 'erp' ? 'is-on' : ''}
              onClick={() => setTab('erp')}
            >
              ERP Muhasebe Mahsup Fişi
            </button>
          </div>
        </div>

        <div className="dx-dos__body dx-stack">
          {tab === 'audit' ? <EfaturaAuditTab /> : <ErpJournalExportTab />}
        </div>
      </div>
    </Drawer>
  );
}
