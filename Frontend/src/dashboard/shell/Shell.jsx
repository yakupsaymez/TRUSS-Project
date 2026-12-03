import { lazy, Suspense, useEffect, useRef } from 'react';
import useOverlayStack from '@/hooks/useOverlayStack';
import Mark from '../../components/Mark.jsx';
import { useDash, VIEWS } from './context.js';

const LazyCommandPaletteModal = lazy(() => import('../components/CommandPaletteModal.jsx'));
const LazyShellActionHost = lazy(() => import('../components/ShellActionHost.jsx'));

/** Sol mekanik ray (mobilde alt sekme şeridi). */
export function Rail({ openTickets }) {
  const { view, go, navigate, user, role, openDevFeedback } = useDash();
  const isDriver = user?.rol === 'DRIVER' || role?.rol === 'DRIVER';
  const visibleViews = isDriver ? VIEWS.filter((v) => v.key !== 'ekip') : VIEWS;
  useEffect(() => { if (isDriver && (view.key === 'ekip' || view.key === 'team')) go(''); }, [isDriver, view.key, go]);
  return (
    <nav className="dx-rail db-rail" aria-label="Komuta görünümleri">
      <a
        href="/app"
        className="dx-rail__brand brand"
        aria-label="TRUSS komuta paneli"
        onClick={(e) => {
          e.preventDefault();
          go('');
        }}
      >
        <Mark size={20} />
        <span className="dx-rail__word">TRUSS</span>
      </a>
      <ul className="dx-rail__list">
        {visibleViews.map((v) => (
          <li key={v.idx}>
            <a
              href={v.key ? `/app/${v.key}` : '/app'}
              className={`dx-rail__i ${view.key === v.key ? 'is-on' : ''}`}
              aria-current={view.key === v.key ? 'page' : undefined}
              title={v.ad}
              onClick={(e) => {
                e.preventDefault();
                go(v.key);
              }}
            >
              <b>{v.idx}</b>
              <span>{v.kisa}</span>
              {v.key === 'talepler' && openTickets > 0 && <em aria-label={`${openTickets} açık talep`}>{openTickets}</em>}
            </a>
          </li>
        ))}
      </ul>
      <div className="dx-rail__foot">
        <button
          type="button"
          className="dx-rail__x"
          style={{ height: 32, fontSize: '9px' }}
          onClick={() => openDevFeedback?.()}
          data-testid="btn-rail-dev-feedback"
        >
          <span>Geliştiriciye Bildir</span>
        </button>
        <a
          href="/kvkk"
          className="dx-rail__x"
          style={{ height: 30, fontSize: '9px' }}
          onClick={(e) => {
            e.preventDefault();
            navigate('/kvkk');
          }}
        >
          <span>6698 KVKK</span>
        </a>
        <a
          href="/"
          className="dx-rail__x"
          style={{ height: 32 }}
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
        >
          <b>←</b>
          <span>VİTRİN</span>
        </a>
      </div>
    </nav>
  );
}

/** ⌘K komut paleti: LIFO Escape yığınına kayıtlıdır (alttaki açık çekmeceyi kapatmaz). */
export function CommandPalette({ open, onClose }) {
  useOverlayStack(open, onClose, { lockScroll: true });
  useEffect(() => {
    import('../components/CommandPaletteModal.jsx').catch(() => {});
  }, []);
  return (
    <>
      {open ? (
        <Suspense fallback={null}>
          <LazyCommandPaletteModal onClose={onClose} />
        </Suspense>
      ) : null}
      <Suspense fallback={null}>
        <LazyShellActionHost />
      </Suspense>
    </>
  );
}

/** Sağdan mekanik olarak açılan çekmece (LIFO Escape yığınına kayıtlı). */
export function Drawer({ open, onClose, label, children }) {
  const ref = useRef(null);
  useOverlayStack(open, onClose, { lockScroll: true });
  useEffect(() => {
    if (!open) return undefined;
    const id = setTimeout(() => ref.current?.focus({ preventScroll: true }), 80);
    return () => clearTimeout(id);
  }, [open]);
  return (
    <div className={`dx-drawer ${open ? 'is-open' : ''}`} inert={!open}>
      <div className="dx-drawer__scrim" onClick={onClose} aria-hidden="true" />
      <aside className="dx-drawer__panel" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={ref}>
        {children}
      </aside>
    </div>
  );
}

export const toneOf = (s) => (s < 300 ? 'ok' : s === 403 ? 'amb' : s === 409 || s === 422 ? 'err' : 'mute');

export function Toasts({ items, dismiss }) {
  return (
    <ol className="dx-toasts" aria-live="polite">
      {items.map((t) => (
        <li key={t.id} className={`dx-toast is-${toneOf(t.status)}`}>
          <b>{t.status}</b>
          <span className="dx-toast__c">{t.code}</span>
          <p>{t.message}</p>
          <button type="button" onClick={() => dismiss(t.id)} aria-label="Bildirimi kapat">
            ×
          </button>
        </li>
      ))}
    </ol>
  );
}
