import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useDash } from '../../shell/context.js';
import { Money } from '../../shell/ui.jsx';
import { canCreateFuel, canManageFuel } from '../../data/rbac.js';
import { consUnit, sapmaLabel } from '../../data/derive.js';
import { fmtDate, nf } from '../../data/format.js';

const LazyFuelEntryDrawer = lazy(() => import('../drawers/FuelEntryDrawer.jsx'));
const LazyFuelDeleteModal = lazy(() => import('../drawers/FuelDeleteModal.jsx'));

export function FuelTab({ a, focus, onHistorySaved }) {
  const { role } = useDash();
  const ref = useRef(null);
  const [drawerState, setDrawerState] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [visibleLimit, setVisibleLimit] = useState(50);

  const writable = a.durum !== 'ARSIV';
  const showCreate = canCreateFuel(role) && writable;
  const showManage = canManageFuel(role) && writable;
  const rows = a.dolumlar.slice().reverse();
  const focusIdx = focus ? rows.findIndex((f) => f.id === focus) : -1;
  const effLimit = focusIdx >= visibleLimit ? focusIdx + 5 : visibleLimit;
  const shownRows = rows.slice(0, effLimit);

  useEffect(() => {
    if (focus) ref.current?.querySelector(`[data-fill="${focus}"]`)?.scrollIntoView({ block: 'center' });
  }, [focus]);

  return (
    <div className="dx-stack" ref={ref}>
      <div className="dx-dos__top">
        <p className="dx-axcap">
          Gösterilen <b>{shownRows.length}</b> / Toplam <b>{rows.length}</b> · Hedef tüketim <b>{a.sinif.baz != null ? `${nf(a.sinif.baz, 1)} ${consUnit(a)}` : 'tanımlanmadı'}</b> · beklenen eşik{' '}
          <b>{a.sinif.beklenen_esik != null ? `${nf(a.sinif.beklenen_esik, 1)} ${consUnit(a)}` : 'sunucu kuralı'}</b>
        </p>
        {showCreate && (
          <button
            type="button"
            className="dx-btn dx-btn--xs dx-btn--solid"
            onClick={() => setDrawerState({ key: `create-${Date.now()}`, mode: 'create', entry: null })}
            data-testid="btn-dossier-fuel-create"
          >
            + YAKIT EKLE
          </button>
        )}
      </div>
      <table className="dx-mini">
        <thead>
          <tr>
            <th>Tarih</th>
            <th className="c-num">Litre</th>
            <th className="c-num">{consUnit(a)}</th>
            <th>Sapma</th>
            <th className="c-num">Tutar</th>
            {showManage && <th className="c-num">Eylem</th>}
          </tr>
        </thead>
        <tbody>
          {shownRows.map((f) => {
            const pct = Number.isFinite(Number(f.sapma_yuzdesi)) ? Number(f.sapma_yuzdesi) : null;
            const entryPayload = { ...f, kod: a.kod, arac_num_id: a.arac_id };
            return (
              <tr key={f.id} data-fill={f.id} className={`${f.id === focus ? 'is-focus' : ''} ${f.aktif_anomali ? 'is-hi' : ''}`}>
                <td>
                  {fmtDate(f.tarih)}
                  <small className="dx-sub">{f.istasyon || f.yakit_tipi || '—'}</small>
                </td>
                <td className="c-num">{nf(f.litre, 1)}</td>
                <td className="c-num">{f.tuketim != null ? nf(f.tuketim, 1) : '—'}</td>
                <td>
                  {pct != null ? (
                    <>
                      <span className="dx-zbar" aria-label={sapmaLabel(pct)}>
                        <i className="dx-zbar__band" />
                        <i className="dx-zbar__mk" style={{ left: `${((Math.max(-60, Math.min(80, pct)) + 60) / 140) * 100}%` }} />
                      </span>
                      <small className="dx-sub">{sapmaLabel(pct)}</small>
                    </>
                  ) : (
                    <small className="dx-sub">—</small>
                  )}
                </td>
                <td className="c-num">
                  <Money v={f.tutar} digits={0} />
                </td>
                {showManage && (
                  <td className="c-num">
                    {f.yakit_id ? (
                      <span className="dx-vault__d">
                        <button
                          type="button"
                          className="dx-btn dx-btn--xs dx-btn--line"
                          onClick={() => setDrawerState({ key: `edit-${f.yakit_id}-${Date.now()}`, mode: 'edit', entry: entryPayload })}
                          data-testid="btn-edit-fuel-row"
                        >
                          DÜZENLE
                        </button>
                        <button
                          type="button"
                          className="dx-btn dx-btn--xs dx-btn--ghost"
                          onClick={() => setDeleteTarget(entryPayload)}
                          data-testid="btn-delete-fuel-row"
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
              <td colSpan={showManage ? 6 : 5} className="dx-empty">
                Kayıtlı yakıt dolumu bulunmuyor.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {rows.length > shownRows.length && (
        <div className="dx-more">
          <button type="button" className="dx-btn dx-btn--xs dx-btn--line" onClick={() => setVisibleLimit((n) => n + 50)} data-testid="btn-dossier-fuel-load-more">
            DAHA FAZLA YÜKLE ({shownRows.length} / {rows.length})
          </button>
        </div>
      )}

      {drawerState && (
        <Suspense fallback={null}>
          <LazyFuelEntryDrawer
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
          <LazyFuelDeleteModal
            key={`del-${deleteTarget.yakit_id}`}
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
