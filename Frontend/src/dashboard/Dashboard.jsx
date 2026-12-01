import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './dashboard.css';
import useAuthStore from '@/store/useAuthStore';
import CommandStage from './CommandStage.jsx';
import { DashCtx, VIEWS } from './shell/context.js';
import { Rail, CommandPalette, Toasts } from './shell/Shell.jsx';
import TopBar from './shell/TopBar.jsx';
import { makeRole } from './data/rbac.js';
import { resetLiveStore, useStore } from './data/store.js';
import { resolveHasFinanceAccess } from './data/liveAdapter.js';
import { useLiveCommandData } from './data/useLiveCommandData.js';
import { useTickets, scopeTickets, acikSayisi } from './data/requests.js';
import Overview from './views/Overview.jsx';
import Fleet from './views/Fleet.jsx';
import FieldMap from './views/FieldMap.jsx';
import Movements from './views/Movements.jsx';
import Parts from './views/Parts.jsx';
import WorkOrders from './views/WorkOrders.jsx';
import Calendar from './views/Calendar.jsx';
import Team from './views/Team.jsx';
import Requests from './views/Requests.jsx';
import Settings from './views/Settings.jsx';
import VehicleDossier from './views/VehicleDossier.jsx';

const LazyQuickCreateHost = lazy(() => import('./components/QuickCreateHost.jsx'));
const LazyActionCenterDrawer = lazy(() => import('./components/drawers/ActionCenterDrawer.jsx'));
const LazyOfflineOutboxDrawer = lazy(() => import('./components/drawers/OfflineOutboxDrawer.jsx'));

const readQueuedOutboxCount = () => {
  try { return Math.max(0, Number(localStorage.getItem('truss_outbox_count')) || 0); } catch { return 0; }
};

const COMPONENTS = { '': Overview, filo: Fleet, hareketler: Movements, harita: FieldMap, parcalar: Parts, 'is-emirleri': WorkOrders, takvim: Calendar, ekip: Team, talepler: Requests, ayarlar: Settings };

/**
 * TRUSS Operasyonel Komuta Paneli (/app/*) — sayfa kabuğu.
 * Mühürlü vitrin WebGL sahne motoru (`CommandStage` -> `showcase/gl/Stage.js`) tam ekran arka planda çalışır;
 * aktif oturum `/api/users/me` ile doğrulanır ve komuta verisi PostgreSQL 16 uçlarından beslenir.
 */
export default function Dashboard({ path, navigate }) {
  const sub = path.replace(/^\/app\/?/, '').split('/')[0];
  const authUser = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const logoutAuth = useAuthStore((s) => s.logout);
  const roleId = authUser?.role || 'FLEET_MANAGER';
  const rawView = VIEWS.find((v) => v.key === sub) || VIEWS[0];
  const view = roleId === 'DRIVER' && rawView.key === 'ekip' ? VIEWS[0] : rawView;
  const View = COMPONENTS[view.key];
  const theme = 'night';
  const setTheme = useCallback(() => {}, []);

  const retryLoad = useLiveCommandData(authUser, token, navigate);
  const finance = resolveHasFinanceAccess(authUser);
  const role = useMemo(() => {
    const base = makeRole(roleId, finance, authUser?.yetkiler);
    return authUser?.role === 'DRIVER' ? { ...base, surucu_id: `DRV-${authUser.user_id}` } : base;
  }, [roleId, finance, authUser?.role, authUser?.user_id, authUser?.yetkiler]);

  const user = useMemo(
    () =>
      authUser
        ? {
            id: `USR-${String(authUser.user_id).padStart(2, '0')}`,
            user_id: authUser.user_id,
            ad: authUser.ad_soyad,
            eposta: authUser.email,
            rol: authUser.role,
            org_unvan: authUser.org_unvan || null,
          }
        : null,
    [authUser]
  );

  const [dossier, setDossier] = useState(null);
  const [dossierOpen, setDossierOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [actionCenterOpen, setActionCenterOpen] = useState(false);
  const [outboxOpen, setOutboxOpen] = useState(false);
  const [outboxCount, setOutboxCount] = useState(readQueuedOutboxCount);
  const [quickCreate, setQuickCreate] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [prefill, setPrefill] = useState(null);
  const tickets = useTickets();
  const openTickets = acikSayisi(scopeTickets(role, tickets));
  const mainRef = useRef(null);
  const dossierSeqRef = useRef(0);

  const toast = useCallback((t) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((x) => [...x.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 5200);
  }, []);
  const dismiss = useCallback((id) => setToasts((x) => x.filter((y) => y.id !== id)), []);

  const go = useCallback((key) => navigate(key ? `/app/${key}` : '/app'), [navigate]);
  const toggleTheme = useCallback(() => {}, []);

  useEffect(() => {
    if (roleId === 'DRIVER' && (sub === 'ekip' || sub === 'team')) {
      navigate('/app', { replace: true, state: null });
    }
  }, [roleId, sub, navigate]);

  const logout = useCallback(async () => {
    navigate('/login', { replace: true, state: null });
    resetLiveStore();
    await logoutAuth();
  }, [logoutAuth, navigate]);

  const openVehicle = useCallback((id, opts = {}) => {
    setDossier({ id, tab: opts.tab || 'sayac', fill: opts.fill || null, t: Date.now(), seq: ++dossierSeqRef.current });
    setDossierOpen(true);
  }, []);
  const closeVehicle = useCallback(() => setDossierOpen(false), []);
  const compose = useCallback(
    (p) => {
      setPrefill({ ...p, _t: Date.now() });
      setDossierOpen(false);
      go('is-emirleri');
    },
    [go]
  );
  const clearPrefill = useCallback(() => setPrefill(null), []);
  const openQuickCreate = useCallback((kind) => {
    setPalette(false);
    setQuickCreate(kind);
  }, []);

  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', '#0b0b0a');
    return () => meta?.setAttribute('content', '#0b0b0a');
  }, []);

  useEffect(() => {
    const html = document.documentElement;
    html.classList.add('is-app');
    return () => {
      html.classList.remove('is-app');
      document.title = 'TRUSS — Filo, İş Makinesi & Varlık Komuta Platformu';
    };
  }, []);

  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
    document.title = `${view.idx} ${view.ad} — TRUSS Komuta`;
  }, [view]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const liveReady = useStore((s) => s.liveReady);
  const loadError = useStore((s) => s.loadError);

  useEffect(() => {
    const syncCount = () => setOutboxCount(readQueuedOutboxCount());
    const flushIfQueued = () => {
      syncCount();
      if (readQueuedOutboxCount() <= 0 || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
      import('../services/offlineFieldOutbox.js')
        .then((m) => m.flushFieldOutbox())
        .then((r) => { if (r?.synced > 0) toast({ ok: true, status: 200, code: 'SAHA_KUYRUGU_ESITLENDI', message: `${r.synced} çevrimdışı saha kaydı eşitlendi.` }); })
        .catch(() => null);
    };
    const onOnline = () => {
      import('../services/offlineFieldOutbox.js')
        .then((m) => (readQueuedOutboxCount() > 0 ? m.flushFieldOutbox() : null))
        .then((r) => { if (r?.synced > 0) toast({ ok: true, status: 200, code: 'SAHA_KUYRUGU_ESITLENDI', message: `${r.synced} çevrimdışı saha kaydı eşitlendi.` }); })
        .catch(() => null);
    };
    if (liveReady && authUser) flushIfQueued();
    window.addEventListener('truss:outbox-changed', syncCount);
    window.addEventListener('truss:session-cleared', syncCount);
    window.addEventListener('storage', syncCount);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('truss:outbox-changed', syncCount);
      window.removeEventListener('truss:session-cleared', syncCount);
      window.removeEventListener('storage', syncCount);
      window.removeEventListener('online', onOnline);
    };
  }, [liveReady, authUser, toast]);

  const ctx = useMemo(
    () => ({ theme, setTheme, toggleTheme, role, roleId, finance, user, logout, liveReady, loadError, retryLoad, view, go, navigate, openVehicle, closeVehicle, compose, prefill, clearPrefill, toast, openTickets, outboxCount, openPalette: () => setPalette(true), openActionCenter: () => setActionCenterOpen(true), openOutbox: () => setOutboxOpen(true), openQuickCreate }),
    [theme, setTheme, toggleTheme, role, roleId, finance, user, logout, liveReady, loadError, retryLoad, view, go, navigate, openVehicle, closeVehicle, compose, prefill, clearPrefill, toast, openTickets, outboxCount, openQuickCreate]
  );

  return (
    <DashCtx.Provider value={ctx}>
      <div className="db-root">
        <CommandStage viewKey={view.key} />
        <div className="dx db-shell" data-theme={theme} data-finance={finance ? 'open' : 'locked'} data-live-ready={liveReady ? '1' : '0'} data-interactive="">
          <Rail openTickets={openTickets} />
          <main className="dx-main db-main" ref={mainRef} id="dx-main" tabIndex={-1}>
            <TopBar />
            <div className="db-body db-content">
              {loadError && (
                <div className="dx-panel fig" role="alert" data-testid="live-load-error">
                  <div className="dx-pb">
                    <p className="dx-verdict is-err">
                      <b>{loadError.status || 503} · {loadError.code || 'LOAD_ERROR'}</b>{' '}
                      {loadError.message}{' '}
                      <button type="button" className="dx-btn dx-btn--solid dx-btn--xs" onClick={retryLoad} data-testid="live-retry-btn">
                        YENİDEN DENE
                      </button>
                    </p>
                  </div>
                </div>
              )}
              <View key={view.key} />
            </div>
          </main>
          <VehicleDossier state={dossier} open={dossierOpen} onClose={closeVehicle} />
          <CommandPalette open={palette} onClose={() => setPalette(false)} />
          {actionCenterOpen && (
            <Suspense fallback={null}>
              <LazyActionCenterDrawer open={actionCenterOpen} onClose={() => setActionCenterOpen(false)} />
            </Suspense>
          )}
          {outboxOpen && (
            <Suspense fallback={null}>
              <LazyOfflineOutboxDrawer open={outboxOpen} onClose={() => setOutboxOpen(false)} />
            </Suspense>
          )}
          {quickCreate && (
            <Suspense fallback={null}>
              <LazyQuickCreateHost kind={quickCreate} onClose={() => setQuickCreate(null)} />
            </Suspense>
          )}
          <Toasts items={toasts} dismiss={dismiss} />
        </div>
      </div>
    </DashCtx.Provider>
  );
}
