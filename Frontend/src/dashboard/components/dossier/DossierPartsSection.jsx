import { lazy, Suspense, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Money, Tag } from '../../shell/ui.jsx';
import { canManageBakim } from '../../data/rbac.js';
import { partsFlat } from '../../data/derive.js';
import { nf } from '../../data/format.js';

const LazyPartFormDrawer = lazy(() => import('../drawers/PartFormDrawer.jsx'));
const LazyPartActionModal = lazy(() => import('../drawers/PartActionModal.jsx'));

export default function DossierPartsSection({ a, onHistorySaved }) {
  const { role } = useDash();
  const [partDrawer, setPartDrawer] = useState(null);
  const [partAction, setPartAction] = useState(null);
  const writable = a.durum !== 'ARSIV';
  const showManage = canManageBakim(role) && writable;
  const parts = partsFlat([a]);

  if (!showManage && !partDrawer && !partAction) return null;

  return (
    <section className="dx-sub">
      {showManage && (
      <div className="dx-dos__top">
        <h3 className="dx-h3"><span>PARÇA YÖNETİMİ</span> İzlenen parça ({parts.length}) · {a.sayac_turu}</h3>
        <button
          type="button"
          className="dx-btn dx-btn--xs dx-btn--solid"
          onClick={() => setPartDrawer({ key: `pcreate-${Date.now()}`, mode: 'create', part: null })}
          data-testid="btn-dossier-part-create"
        >
          + PARÇA TANIMLA
        </button>
      </div>
      )}
      {showManage && parts.length > 0 && (
        <table className="dx-mini">
          <thead>
            <tr>
              <th>Parça</th>
              <th className="c-num">Takılma / Ömür</th>
              <th className="c-num">Kalan</th>
              <th className="c-num">Maliyet</th>
              <th className="c-num">Eylem</th>
            </tr>
          </thead>
          <tbody>
            {parts.map((p) => (
              <tr key={p.id}>
                <td><b>{p.parca_adi}</b></td>
                <td className="c-num">{nf(p.takilma_sayac)} / {nf(p.omur)} {a.sayac_turu}</td>
                <td className="c-num"><Tag tone={p.kalan <= 0 ? 'sig' : p.ratio < 0.25 ? 'amb' : 'mute'}>{nf(p.kalan)}</Tag></td>
                <td className="c-num"><Money v={p.maliyet} compact /></td>
                <td className="c-num">
                  <span className="dx-vault__d">
                    <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setPartAction({ key: `rst-${p.parca_id}-${Date.now()}`, mode: 'reset', part: p })} data-testid="btn-reset-part">YENİLE (SIFIRLA)</button>
                    <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setPartDrawer({ key: `pedit-${p.parca_id}-${Date.now()}`, mode: 'edit', part: p })} data-testid="btn-edit-part">DÜZENLE</button>
                    <button type="button" className="dx-btn dx-btn--xs dx-btn--ghost" onClick={() => setPartAction({ key: `pdel-${p.parca_id}-${Date.now()}`, mode: 'delete', part: p })} data-testid="btn-delete-part">SİL</button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {partDrawer && (
        <Suspense fallback={null}>
          <LazyPartFormDrawer key={partDrawer.key} open mode={partDrawer.mode} lockedAsset={a} part={partDrawer.part} onClose={() => setPartDrawer(null)} onSaved={() => onHistorySaved?.()} />
        </Suspense>
      )}
      {partAction && (
        <Suspense fallback={null}>
          <LazyPartActionModal key={partAction.key} open mode={partAction.mode} part={partAction.part} onClose={() => setPartAction(null)} onDone={() => onHistorySaved?.()} />
        </Suspense>
      )}
    </section>
  );
}
