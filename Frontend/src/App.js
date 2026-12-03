import React, { lazy, Suspense, useCallback, useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import Mark from '@/components/Mark';
import ErrorBoundary from '@/components/ErrorBoundary';
import useAuthStore from '@/store/useAuthStore';

const Showcase = lazy(() => import('./showcase/Showcase'));
const Login = lazy(() => import('./showcase/Login'));
const Dashboard = lazy(() => import('./dashboard/Dashboard'));
const RegisterPage = lazy(() => import('@/pages/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('@/pages/ForgotPasswordPage'));
const LegalPage = lazy(() => import('@/pages/LegalPage'));
const NotFoundPage = lazy(() => import('@/pages/NotFoundPage'));

function RouteFallback() {
  const location = useLocation();
  const isApp = location.pathname === '/app' || location.pathname.startsWith('/app/');
  return (
    <div role="status" aria-live="polite" aria-label="Sayfa yükleniyor" className="v3-sys">
      <div className="v3-brand">
        <Mark size={22} />
        <span className="v3-brand__word">TRUSS</span>
      </div>
      <p className="v3-copy mt-2">
        <code>{isApp ? 'KOMUTA MERKEZİ YÜKLENİYOR' : 'VİTRİN YÜKLENİYOR'}</code>
      </p>
    </div>
  );
}

function ProtectedRoute({ children }) {
  const location = useLocation();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token) || localStorage.getItem('token');
  const lastExitReason = useAuthStore((s) => s.lastExitReason);

  if (!isAuthenticated && !token) {
    if (location.search) {
      try {
        const rawQr = new URLSearchParams(location.search).get('qr_arac');
        const cleaned = rawQr ? rawQr.trim().slice(0, 32) : '';
        if (cleaned && /^[A-Za-z0-9\s_-]{1,32}$/.test(cleaned)) {
          sessionStorage.setItem('truss:pending_qr_arac', JSON.stringify({ q: cleaned, ts: Date.now() }));
        }
      } catch {
        /* depolama kisiti yoksay */
      }
    }
    if (lastExitReason) {
      const target =
        lastExitReason === 'disabled'
          ? '/login?reason=disabled'
          : lastExitReason === 'expired'
            ? '/login?reason=expired'
            : '/login';
      return <Navigate to={target} replace state={null} />;
    }
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
}

function DashboardRoute() {
  const location = useLocation();
  const routerNavigate = useNavigate();
  const authUser = useAuthStore((s) => s.user);
  const navRef = useRef(routerNavigate);
  navRef.current = routerNavigate;
  const path = location.pathname.replace(/\/+$/, '') || '/app';
  const navigate = useCallback((to, opts) => navRef.current(to, opts), []);
  const sessionKey = authUser ? `${authUser.org_id || 0}:${authUser.user_id || 0}` : 'session';
  return <Dashboard key={sessionKey} path={path} navigate={navigate} />;
}

function RouterErrorBoundary({ children }) {
  const location = useLocation();
  return <ErrorBoundary resetKey={`${location.pathname}${location.search}`}>{children}</ErrorBoundary>;
}

export default function App() {
  return (
    <Router>
      <RouterErrorBoundary>
        <Toaster
          position="top-right"
          toastOptions={{
            style: {
              background: 'var(--toast-bg)',
              color: 'var(--toast-text)',
              border: '1px solid var(--toast-border)',
              borderRadius: '0px',
              backdropFilter: 'blur(12px)',
            },
          }}
        />
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<Showcase />} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/kvkk" element={<LegalPage />} />
            <Route path="/yasal" element={<Navigate to="/kvkk" replace />} />
            <Route path="/dashboard" element={<Navigate to="/app" replace />} />
            <Route
              path="/app/*"
              element={
                <ProtectedRoute>
                  <DashboardRoute />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </RouterErrorBoundary>
    </Router>
  );
}
