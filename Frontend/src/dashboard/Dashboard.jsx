import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './dashboard.css';
import CommandStage from './CommandStage.jsx';
import { DashCtx, VIEWS } from './shell/context.js';
import { Rail, CommandPalette, Toasts } from './shell/Shell.jsx';
import TopBar from './shell/TopBar.jsx';
import { makeRole, ROLES } from './data/rbac.js';
import { bumpTokenVersion, sessionCheck } from './data/api.js';
import { useStore } from './data/store.js';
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

const COMPONENTS = { '': Overview, filo: Fleet, harita: FieldMap, hareketler: Movements, parcalar: Parts, 'is-emirleri': WorkOrders, takvim: Calendar, ekip: Team, talepler: Requests, ayarlar: Settings };
const KEYS = { theme: 'truss.app.tema', rol: 'truss.app.rol', fin: 'truss.app.finans' };
const save = (k, v) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* depolama kapalı */
  }
};
const load = (k, d) => {
  try {
    return localStorage.getItem(k) ?? d;
  } catch {
    return d;
  }
};

/**
 * TRUSS Operasyonel Komuta Paneli (/app/*) — sayfa kabuğu.
 * Mühürlü vitrin WebGL sahne motoru (`CommandStage` -> `showcase/gl/Stage.js`) tam ekran arka planda çalışır;
 * Lenis kullanılmaz, kaydırma yerel 120fps ve panel içidir.
 */
export default function Dashboard({ path, navigate }) {
  const sub = path.replace(/^\/app\/?/, '').split('/')[0];
  const view = VIEWS.find((v) => v.key === sub) || VIEWS[0];
  const View = COMPONENTS[view.key];
  const theme = 'night';
  const setTheme = useCallback(() => {}, []);
  const [roleId, setRoleIdRaw] = useState(() => (ROLES.some((r) => r.rol === load(KEYS.rol, '')) ? load(KEYS.rol, '') : 'FLEET_MANAGER'));
  const [finance, setFinanceRaw] = useState(() => load(KEYS.fin, '1') !== '0');
  const role = useMemo(() => makeRole(roleId, finance), [roleId, finance]);
  const ekip = useStore((s) => s.ekip);
  const user = ekip.find((u) => u.id === role.kullanici) || null;
  const [dossier, setDossier] = useState(null);
  const [dossierOpen, setDossierOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [prefill, setPrefill] = useState(null);
  const tickets = useTickets();
  const openTickets = acikSayisi(scopeTickets(role, tickets));
  const mainRef = useRef(null);

  const toast = useCallback((t) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((x) => [...x.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 5200);
  }, []);
  const dismiss = useCallback((id) => setToasts((x) => x.filter((y) => y.id !== id)), []);

  const go = useCallback((key) => navigate(key ? `/app/${key}` : '/app'), [navigate]);
  const toggleTheme = useCallback(() => {}, []);

  /** Rol değişimi oturumu yeniden imzalar; bağlı hesap dondurulmuşsa 403 ACCOUNT_DISABLED → /login?reason=disabled. */
  const setRoleId = useCallback(
    (id) => {
      if (id === roleId) return;
      const chk = sessionCheck(id);
      if (!chk.ok) {
        toast(chk);
        navigate('/login?reason=disabled');
        return;
      }
      const tv = bumpTokenVersion();
      const r = makeRole(id, finance);
      toast({ status: 200, code: 'OTURUM_YENIDEN_IMZALANDI', message: `${r.etiket} · ${chk.data?.ad ?? r.alt} · token_version → ${tv}` });
      save(KEYS.rol, id);
      setRoleIdRaw(id);
    },
    [roleId, finance, toast, navigate],
  );
  const setFinance = useCallback(
    (v) => {
      const tv = bumpTokenVersion();
      toast({ status: 200, code: v ? 'FINANS_ACILDI' : 'FINANS_KILITLENDI', message: `hasFinanceAccess = ${v} · token_version → ${tv}${v ? '' : ' · ₺ ••••·•• // FİNANS KİLİTLİ'}` });
      save(KEYS.fin, v ? '1' : '0');
      setFinanceRaw(v);
    },
    [toast],
  );
  const openVehicle = useCallback((id, opts = {}) => {
    setDossier({ id, tab: opts.tab || 'sayac', fill: opts.fill || null, t: Date.now() });
    setDossierOpen(true);
  }, []);
  const closeVehicle = useCallback(() => setDossierOpen(false), []);
  const compose = useCallback(
    (p) => {
      setPrefill({ ...p, _t: Date.now() });
      setDossierOpen(false);
      go('is-emirleri');
    },
    [go],
  );
  const clearPrefill = useCallback(() => setPrefill(null), []);

  useEffect(() => {
    save(KEYS.theme, 'night');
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
      } else if (e.key === 'Escape') {
        setPalette((p) => {
          if (!p) setDossierOpen(false);
          return false;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const ctx = useMemo(
    () => ({ theme, setTheme, toggleTheme, role, roleId, setRoleId, finance, setFinance, user, view, go, navigate, openVehicle, closeVehicle, compose, prefill, clearPrefill, toast, openTickets, openPalette: () => setPalette(true) }),
    [theme, toggleTheme, role, roleId, setRoleId, finance, setFinance, user, view, go, navigate, openVehicle, closeVehicle, compose, prefill, clearPrefill, toast, openTickets],
  );

  return (
    <DashCtx.Provider value={ctx}>
      <div className="db-root">
        <CommandStage viewKey={view.key} />
        <div className="dx db-shell" data-theme={theme} data-finance={finance ? 'open' : 'locked'} data-interactive="">
          <Rail openTickets={openTickets} />
          <main className="dx-main db-main" ref={mainRef} id="dx-main" tabIndex={-1}>
            <TopBar />
            <div className="db-body db-content">
              <View key={view.key} />
            </div>
          </main>
          <VehicleDossier state={dossier} open={dossierOpen} onClose={closeVehicle} />
          <CommandPalette open={palette} onClose={() => setPalette(false)} />
          <Toasts items={toasts} dismiss={dismiss} />
        </div>
      </div>
    </DashCtx.Provider>
  );
}
