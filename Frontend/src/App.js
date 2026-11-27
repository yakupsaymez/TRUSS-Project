import React, { lazy, Suspense, useCallback } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { ThemeProvider } from '@/components/theme-provider';
import useAuthStore from '@/store/useAuthStore';
import ErrorBoundary from '@/components/v2/ErrorBoundary';

const Showcase = lazy(() => import('./showcase/Showcase'));
const Login = lazy(() => import('./showcase/Login'));
const Dashboard = lazy(() => import('./dashboard/Dashboard'));
const NotFoundV2 = lazy(() => import('@/pages/v2/NotFoundV2'));
const RegisterV2 = lazy(() => import('@/pages/v2/RegisterV2'));
const ForgotPasswordV2 = lazy(() => import('@/pages/v2/ForgotPasswordV2'));

function RouteFallback() {
  const location = useLocation();
  const isApp = location.pathname === '/app' || location.pathname.startsWith('/app/');
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Sayfa yükleniyor"
      className="flex min-h-screen w-full flex-col items-center justify-center gap-2.5 bg-background text-foreground"
    >
      <span className="font-display text-4xl font-black tracking-wide">TRUSS</span>
      <span className="font-mono text-xs tracking-widest text-muted-foreground">
        {isApp ? '/app · KOMUTA ÇEKİRDEĞİ YÜKLENİYOR' : '/ · VİTRİN SAHNESİ YÜKLENİYOR'}
      </span>
    </div>
  );
}

function ProtectedRoute({ children }) {
  const location = useLocation();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const token = useAuthStore((s) => s.token) || localStorage.getItem('token');

  if (!isAuthenticated && !token) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
}

function DashboardRoute() {
  const location = useLocation();
  const routerNavigate = useNavigate();
  const path = location.pathname.replace(/\/+$/, '') || '/app';
  const navigate = useCallback((to) => routerNavigate(to), [routerNavigate]);
  return <Dashboard path={path} navigate={navigate} />;
}

function RouterErrorBoundary({ children }) {
  const location = useLocation();
  return (
    <ErrorBoundary resetKey={`${location.pathname}${location.search}`}>
      {children}
    </ErrorBoundary>
  );
}

function App() {
  return (
    <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
      <Router>
        <RouterErrorBoundary>
          <Toaster
            position="top-right"
            toastOptions={{
              style: {
                background: 'var(--toast-bg)',
                color: 'var(--toast-text)',
                border: '1px solid var(--toast-border)',
                backdropFilter: 'blur(8px)',
              },
            }}
          />
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<Showcase />} />
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<RegisterV2 />} />
              <Route path="/forgot-password" element={<ForgotPasswordV2 />} />
              <Route path="/v2/login" element={<Navigate to="/login" replace />} />
              <Route path="/v2/register" element={<Navigate to="/register" replace />} />
              <Route path="/v2/forgot-password" element={<Navigate to="/forgot-password" replace />} />
              <Route path="/dashboard" element={<Navigate to="/app" replace />} />
              <Route
                path="/app/*"
                element={
                  <ProtectedRoute>
                    <DashboardRoute />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<NotFoundV2 />} />
            </Routes>
          </Suspense>
        </RouterErrorBoundary>
      </Router>
    </ThemeProvider>
  );
}

export default App;
