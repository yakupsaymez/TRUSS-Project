import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import useAuthStore from '@/store/useAuthStore';
import './styles.css';
import Masthead from './components/Masthead.jsx';
import Terminal from './components/Terminal.jsx';
import { KTitle } from './components/kinetic.jsx';
import { LOGIN_REASONS, resolveRedirectTarget, formatLoginError } from './lib/loginAuth.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export { LOGIN_REASONS, resolveRedirectTarget, formatLoginError };

export default function Login({ navigate: navigateProp }) {
  const routerNavigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token);
  const login = useAuthStore((s) => s.login);

  const [f, setF] = useState({ email: '', password: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [term, setTerm] = useState({ open: false, tab: 'DEMO' });

  const nav = navigateProp || routerNavigate;
  const redirectTarget = resolveRedirectTarget(location.state?.from);
  const hasSession = Boolean(isAuthenticated || token || localStorage.getItem('token'));

  const reasonKey = searchParams.get('reason');
  const reason = reasonKey && LOGIN_REASONS[reasonKey] ? LOGIN_REASONS[reasonKey] : null;

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const go = useCallback(
    (to) => {
      setTerm((t) => ({ ...t, open: false }));
      nav(to);
    },
    [nav],
  );

  const openTerminal = useCallback((tab = 'DEMO') => setTerm({ open: true, tab }), []);

  if (hasSession && !busy) {
    return <Navigate to={redirectTarget} replace />;
  }

  const submit = async (e) => {
    e.preventDefault();
    if (reasonKey) {
      setSearchParams({}, { replace: true });
    }
    const trimmedEmail = f.email.trim();
    if (!trimmedEmail || !f.password) {
      setMsg({ ok: false, s: 'E-posta adresi ve parola gerekli.' });
      return;
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setMsg({ ok: false, s: 'Geçerli bir kurumsal e-posta adresi girin.' });
      return;
    }

    setBusy(true);
    setMsg({ ok: true, s: 'Kimlik doğrulanıyor…' });
    try {
      await login({ email: trimmedEmail, sifre: f.password });
      setMsg({ ok: true, s: 'Oturum açıldı · yönlendiriliyor…' });
      nav(redirectTarget, { replace: true });
    } catch (err) {
      setMsg({ ok: false, s: formatLoginError(err) });
      setBusy(false);
    }
  };

  const set = (k) => (e) => {
    const val = e.target.value;
    setF((x) => ({ ...x, [k]: val }));
    if (msg && !msg.ok) setMsg(null);
  };

  return (
    <>
      <div className="gl-fallback" style={{ display: 'block', zIndex: 0 }} aria-hidden="true" />
      <Masthead route="login" navigate={go} openTerminal={openTerminal} />
      <main className="login">
        <div className="login__grid">
          <div className="login__brand">
            <p className="mono login__k" data-l="in">
              KURUMSAL OTURUM MERKEZİ
            </p>
            <KTitle as="h1" lines={['SİSTEME', 'GİRİŞ.']} variant="hero" className="login__title" />
            <p className="serif login__serif" data-l="in">
              Organizasyonunuzun izole çalışma alanına bağlanın.
            </p>
          </div>
          <form className="login__form fig" onSubmit={submit} data-l="in" noValidate>
            <div className="fig__cap mono">
              <span>OTURUM · ANLIK SÜRÜM DOĞRULAMALI</span>
              <span className="fig__live">
                <i /> TLS
              </span>
            </div>
            <label className="login__row">
              <span className="mono">Kurumsal E-Posta</span>
              <input type="email" value={f.email} onChange={set('email')} autoComplete="username" placeholder="ad.soyad@firma.com.tr" disabled={busy} required />
            </label>
            <label className="login__row">
              <span className="mono">Parola</span>
              <input type="password" value={f.password} onChange={set('password')} autoComplete="current-password" placeholder="••••••••••" disabled={busy} required />
            </label>
            {reason && (
              <p className="login__reason mono" role="alert">
                <b>{reason.code}</b>
                <span>{reason.s}</span>
              </p>
            )}
            {msg && (
              <p className={`login__msg mono ${msg.ok ? '' : 'is-bad'}`} role={msg.ok ? 'status' : 'alert'} aria-live="polite">
                {msg.s}
              </p>
            )}
            <div className="login__actions">
              <a
                href="/"
                className="term__login mono"
                onClick={(e) => {
                  e.preventDefault();
                  go('/');
                }}
              >
                ← Vitrine dön
              </a>
              <button className="btn btn--sodium btn--lg" type="submit" disabled={busy}>
                Oturum aç →
              </button>
            </div>
            <nav className="login__actions" aria-label="Kurumsal kayıt ve parola bağlantıları">
              <Link to="/register" className="term__login mono" onClick={() => setTerm((t) => ({ ...t, open: false }))}>
                Kurumsal Kayıt →
              </Link>
              <Link to="/forgot-password" className="term__login mono" onClick={() => setTerm((t) => ({ ...t, open: false }))}>
                Parolamı Unuttum
              </Link>
            </nav>
          </form>
        </div>
      </main>
      <Terminal term={term} setTerm={setTerm} navigate={go} />
    </>
  );
}
