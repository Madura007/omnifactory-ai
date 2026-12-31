import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ShieldOff } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { usePlatform } from './context/PlatformContext';

const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const ComposerPage = lazy(() =>
  import('./pages/ComposerPage').then((m) => ({ default: m.ComposerPage })),
);
const SystemWorkbenchPage = lazy(() =>
  import('./pages/SystemWorkbenchPage').then((m) => ({ default: m.SystemWorkbenchPage })),
);
const IntegrationPage = lazy(() =>
  import('./pages/IntegrationPage').then((m) => ({ default: m.IntegrationPage })),
);
const AiCommandCenterPage = lazy(() =>
  import('./pages/AiCommandCenterPage').then((m) => ({ default: m.AiCommandCenterPage })),
);
const BlueprintPage = lazy(() =>
  import('./pages/BlueprintPage').then((m) => ({ default: m.BlueprintPage })),
);
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));

function PageLoader() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center">
      <div className="flex items-center gap-2.5 text-xs text-[var(--of-text-muted)]">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--of-border-strong)] border-t-cyan-500" />
        <span>正在加载工作台模块…</span>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, authLoading } = usePlatform();
  const location = useLocation();

  if (authLoading) {
    return (
      <div className="of-grid-bg flex min-h-screen items-center justify-center bg-[var(--of-bg)]">
        <div className="flex flex-col items-center gap-3 text-sm text-[var(--of-text-muted)]">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--of-border-strong)] border-t-cyan-500" />
          <span>正在校验会话安全状态…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <Layout>{children}</Layout>;
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = usePlatform();
  if (user?.role !== 'admin') {
    return (
      <div className="of-surface mx-auto my-12 max-w-md rounded-2xl p-8 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-500">
          <ShieldOff className="h-6 w-6" />
        </div>
        <h1 className="text-base font-semibold text-[var(--of-text)]">无权限访问（403）</h1>
        <p className="mt-1.5 text-xs text-[var(--of-text-muted)]">
          运维后台仅限系统管理员（admin）访问。当前角色为{' '}
          <span className="font-mono font-semibold">{user?.role ?? 'unknown'}</span>。
        </p>
      </div>
    );
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <DashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/dashboard"
            element={
              <RequireAuth>
                <DashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/composer"
            element={
              <RequireAuth>
                <ComposerPage />
              </RequireAuth>
            }
          />
          <Route
            path="/systems/:code"
            element={
              <RequireAuth>
                <SystemWorkbenchPage />
              </RequireAuth>
            }
          />
          <Route
            path="/integration"
            element={
              <RequireAuth>
                <IntegrationPage />
              </RequireAuth>
            }
          />
          <Route
            path="/ai"
            element={
              <RequireAuth>
                <AiCommandCenterPage />
              </RequireAuth>
            }
          />
          <Route
            path="/blueprint"
            element={
              <RequireAuth>
                <BlueprintPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin"
            element={
              <RequireAuth>
                <RequireAdmin>
                  <AdminPage />
                </RequireAdmin>
              </RequireAuth>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
