import { lazy, Suspense, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Money } from '../../shell/ui.jsx';
import { canManageBakim } from '../../data/rbac.js';
import { fmtDate, nf } from '../../data/format.js';

const LazyMaintEntryDrawer = lazy(() => import('../drawers/MaintEntryDrawer.jsx'));
const LazyMaintDeleteModal = lazy(() => import('../drawers/MaintDeleteModal.jsx'));

export default function DossierMaintSection({ a, onHistorySaved }) {
  const { role } = useDash();
  const [drawerState, setDrawerState] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [visibleLimit, setVisibleLimit] = useState(50);

  const writable = a.durum !== 'ARSIV';
  const showManage = canManageBakim(role) && writable;
  const rows = (a.bakim_gecmisi || []).slice().reverse();
  const shownRows = rows.slice(0, visibleLimit);

  return (
    <div className="dx-stack">
      <div className="dx-dos__top">
        <p className="dx-axcap">
          Gösterilen <b>{shownRows.length}</b> / Toplam <b>{rows.length}</b> · sayaç birimi <b>{a.sayac_turu}</b>
        </p>
        {showManage && (
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--solid"
            onClick={() => setDrawerState({ key: `create-${Date.now()}`, mode: 'create', entry: null })}
            data-testid="btn-dossier-maint-create"
          >
            + BAKIM EKLE
          </button>
        )}
      </div>
      <table className="dx-mini">
        <thead>
          <tr>
            <th>Tarih</th>
            <th>Tür / Notlar</th>
            <th className="c-num">Sayaç</th>
            <th className="c-num">Maliyet</th>
            {showManage && <th className="c-num">Eylem</th>}
          </tr>
        </thead>
        <tbody>
          {shownRows.map((b) => {
            const payload = { ...b, kod: a.kod, arac_num_id: a.arac_id };
            return (
              <tr key={b.id}>
                <td>
                  {fmtDate(b.tarih)}
                  <small className="dx-sub">{b.fatura_no}</small>
                </td>
                <td>
                  <b>{b.bakim_tipi}</b>
                  {b.notlar ? <small className="dx-sub">{b.notlar}</small> : null}
                </td>
                <td className="c-num">{nf(b.sayac)} {a.sayac_turu}</td>
                <td className="c-num"><Money v={b.tutar} compact /></td>
                {showManage && (
                  <td className="c-num">
                    {b.bakim_id ? (
                      <span className="dx-vault__d">
                        <button
                          type="button"
                          className="dx-btn dx-btn--xs dx-btn--line"
                          onClick={() => setDrawerState({ key: `edit-${b.bakim_id}-${Date.now()}`, mode: 'edit', entry: payload })}
                          data-testid="btn-edit-maint-row"
                        >
                          DÜZENLE
                        </button>
                        <button
                          type="button"
                          className="dx-btn dx-btn--xs dx-btn--ghost"
                          onClick={() => setDeleteTarget(payload)}
                          data-testid="btn-delete-maint-row"
                        >
                          SİL
                        </button>
                      </span>
                    ) : (
                      <span className="dx-dim">—</span>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
          {!shownRows.length && (
            <tr>
              <td colSpan={showManage ? 5 : 4} className="dx-empty">
                Kayıtlı bakım işlemi bulunmuyor.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {rows.length > shownRows.length && (
        <div className="dx-more">
          <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setVisibleLimit((n) => n + 50)} data-testid="btn-dossier-maint-load-more">
            DAHA FAZLA YÜKLE ({shownRows.length} / {rows.length})
          </button>
        </div>
      )}

      {drawerState && (
        <Suspense fallback={null}>
          <LazyMaintEntryDrawer
            key={drawerState.key}
            open={Boolean(drawerState)}
            mode={drawerState.mode}
            lockedAsset={a}
            entry={drawerState.entry}
            onClose={() => setDrawerState(null)}
            onSaved={() => onHistorySaved?.()}
          />
        </Suspense>
      )}
      {deleteTarget && (
        <Suspense fallback={null}>
          <LazyMaintDeleteModal
            key={`del-${deleteTarget.bakim_id}`}
            entry={deleteTarget}
            open={Boolean(deleteTarget)}
            onClose={() => setDeleteTarget(null)}
            onDeleted={() => onHistorySaved?.()}
          />
        </Suspense>
      )}
    </div>
  );
}
