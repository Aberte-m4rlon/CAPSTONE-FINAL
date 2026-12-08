import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth, defaultRouteForRole, isAdminRole, type UserRole } from './lib/auth';
import { ToastProvider, ErrorBoundary } from './components/ui';
import { AppSplash } from './components/common/AppSplash';
import { AuthPage } from './pages/AuthPage';

const AppShell = lazy(() => import('./components/AppShell').then((m) => ({ default: m.AppShell })));
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const AnimalsPage = lazy(() => import('./pages/AnimalsPage').then((m) => ({ default: m.AnimalsPage })));
const MortalityPage = lazy(() => import('./pages/MortalityPage').then((m) => ({ default: m.MortalityPage })));
const AnimalProfilePage = lazy(() => import('./pages/AnimalProfilePage').then((m) => ({ default: m.AnimalProfilePage })));
const TreatmentsPage = lazy(() => import('./pages/TreatmentsPage').then((m) => ({ default: m.TreatmentsPage })));
const BreedingPage = lazy(() => import('./pages/BreedingPage').then((m) => ({ default: m.BreedingPage })));
const SalesPage = lazy(() => import('./pages/SalesPage').then((m) => ({ default: m.SalesPage })));
const VaccinationsPage = lazy(() => import('./pages/VaccinationsPage').then((m) => ({ default: m.VaccinationsPage })));
const InventoryPage = lazy(() => import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const DailyAlertsPage = lazy(() => import('./pages/DailyAlertsPage').then((m) => ({ default: m.DailyAlertsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const PublicAnimalPage = lazy(() => import('./pages/PublicAnimalPage').then((m) => ({ default: m.PublicAnimalPage })));
const ActivityLogPage = lazy(() => import('./pages/ActivityLogPage').then((m) => ({ default: m.ActivityLogPage })));
const ArchivedRecordsPage = lazy(() => import('./pages/ArchivedRecordsPage').then((m) => ({ default: m.ArchivedRecordsPage })));
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const SuperAdminPage = lazy(() => import('./pages/SuperAdminPage').then((m) => ({ default: m.SuperAdminPage })));
const LivestockMonitoringPage = lazy(() => import('./pages/LivestockMonitoringPage').then((m) => ({ default: m.LivestockMonitoringPage })));
const HealthScreeningPage = lazy(() => import('./pages/HealthScreeningPage').then((m) => ({ default: m.HealthScreeningPage })));
const MyAIPage = lazy(() => import('./pages/MyAIPage').then((m) => ({ default: m.MyAIPage })));
const ScanLocationMapPage = lazy(() => import('./pages/ScanLocationMapPage').then((m) => ({ default: m.ScanLocationMapPage })));

const POST_LOGIN_REDIRECT_KEY = 'alpas_post_login_redirect';

function savePostLoginRedirect(path: string) {
  try {
    if (path.startsWith('/qr-location')) {
      window.sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, path);
    }
  } catch {
    // Ignore storage errors
  }
}

function consumePostLoginRedirect(): string | null {
  try {
    const saved = window.sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY);
    if (saved && saved.startsWith('/qr-location')) {
      window.sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

// ─── Route guards ──────────────────────────────────────────────────────────────

/**
 * Requires authentication. Unauthenticated users are redirected to /login.
 */
function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="loading-center">
        <div className="spinner" />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

/**
 * Requires one of the allowed roles in addition to authentication.
 * Shows an "Access Denied" message if the role doesn't match instead of
 * silently redirecting, so the user knows why they can't access the page.
 */
function RequireRole({
  children,
  allowed,
}: {
  children: React.ReactNode;
  allowed: UserRole[];
}) {
  const { user, role, loading } = useAuth();

  if (loading || (user && !role)) {
    return (
      <div className="loading-center">
        <div className="spinner" />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  if (!role || !allowed.includes(role)) {
    return <Navigate to={defaultRouteForRole(role)} replace />;
  }

  return <>{children}</>;
}

// ─── Route tree ───────────────────────────────────────────────────────────────

const FARM_MANAGER_ROLES: UserRole[] = ['farm_manager'];
const ADMIN_ROLES: UserRole[] = ['system_admin', 'super_admin'];

/** Preserve OAuth / recovery / email-link query & hash parameters when redirecting `/` -> `/login`. */
function RootLoginRedirect() {
  const location = useLocation();
  return (
    <Navigate
      to={{ pathname: '/login', search: location.search, hash: location.hash }}
      replace
    />
  );
}

function AppRoutes() {
  const { user, role, loading, isPasswordRecovery } = useAuth();
  const location = useLocation();

  // Standalone public animal passport view (e.g. scanned via ear tag QR code)
  if (location.pathname.startsWith('/public/')) {
    return (
      <Routes>
        <Route path="/public/:id" element={<PublicAnimalPage />} />
        <Route path="*" element={<PublicAnimalPage />} />
      </Routes>
    );
  }

  if (loading || (user && !role)) {
    return (
      <div className="loading-center">
        <div className="spinner" />
      </div>
    );
  }

  // Public routes (no auth needed)
  if (!user) {
    if (location.pathname.startsWith('/qr-location')) {
      savePostLoginRedirect(`${location.pathname}${location.search}`);
    }
    return (
      <Routes>
        <Route path="/" element={<RootLoginRedirect />} />
        <Route path="/login" element={<AuthPage />} />
        <Route path="/register" element={<AuthPage />} />
        <Route path="/forgot-password" element={<AuthPage />} />
        {/* Redirect unauthenticated requests to login */}
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  const pendingQrRedirect =
    !isAdminRole(role) && !isPasswordRecovery && (location.pathname === '/login' || location.pathname === '/')
      ? consumePostLoginRedirect()
      : null;

  const authenticatedHome = isPasswordRecovery
    ? (isAdminRole(role) ? '/admin/settings' : '/settings')
    : (pendingQrRedirect || defaultRouteForRole(role));

  // Enforce strict Admin-only boundary on every pathname
  if (
    isAdminRole(role) &&
    !location.pathname.startsWith('/admin') &&
    location.pathname !== '/super-admin' &&
    !location.pathname.startsWith('/public/')
  ) {
    return <Navigate to={authenticatedHome} replace />;
  }

  // Authenticated routes
  return (
    <AppShell>
      <Routes>
        {/* ── Auth routes when already signed in (prevents redirect loops after OAuth) ── */}
        <Route path="/login" element={<Navigate to={authenticatedHome} replace />} />
        <Route path="/register" element={<Navigate to={authenticatedHome} replace />} />
        <Route path="/forgot-password" element={<Navigate to={authenticatedHome} replace />} />

        {/* ── Farm Management routes (strictly for Farm Manager; Admins stay inside /admin*) ── */}
        <Route path="/dashboard" element={<RequireRole allowed={FARM_MANAGER_ROLES}><Dashboard /></RequireRole>} />
        <Route path="/animals" element={<RequireRole allowed={FARM_MANAGER_ROLES}><AnimalsPage /></RequireRole>} />
        <Route path="/mortality" element={<RequireRole allowed={FARM_MANAGER_ROLES}><MortalityPage /></RequireRole>} />
        <Route path="/animals/:id" element={<RequireRole allowed={FARM_MANAGER_ROLES}><AnimalProfilePage /></RequireRole>} />
        <Route path="/treatments" element={<RequireRole allowed={FARM_MANAGER_ROLES}><TreatmentsPage /></RequireRole>} />
        <Route path="/health" element={<Navigate to="/treatments" replace />} />
        <Route path="/breeding" element={<RequireRole allowed={FARM_MANAGER_ROLES}><BreedingPage /></RequireRole>} />
        <Route path="/sales" element={<RequireRole allowed={FARM_MANAGER_ROLES}><SalesPage /></RequireRole>} />
        <Route path="/weights" element={<Navigate to="/animals" replace />} />
        <Route path="/vaccinations" element={<RequireRole allowed={FARM_MANAGER_ROLES}><VaccinationsPage /></RequireRole>} />
        <Route path="/feed" element={<Navigate to="/inventory" replace />} />
        <Route path="/inventory" element={<RequireRole allowed={FARM_MANAGER_ROLES}><InventoryPage /></RequireRole>} />
        <Route path="/analytics" element={<Navigate to="/reports" replace />} />
        <Route path="/reports" element={<RequireRole allowed={FARM_MANAGER_ROLES}><ReportsPage /></RequireRole>} />
        <Route path="/recommendations" element={<Navigate to="/dashboard" replace />} />
        <Route path="/daily-alerts" element={<RequireRole allowed={FARM_MANAGER_ROLES}><DailyAlertsPage /></RequireRole>} />
        <Route path="/qr-location" element={<RequireRole allowed={FARM_MANAGER_ROLES}><ScanLocationMapPage /></RequireRole>} />
        <Route path="/notifications" element={<Navigate to="/daily-alerts" replace />} />
        <Route path="/scanner" element={<Navigate to="/livestock-monitoring" replace />} />
        <Route path="/activity-log" element={<RequireRole allowed={FARM_MANAGER_ROLES}><ActivityLogPage /></RequireRole>} />
        <Route path="/archived-records" element={<RequireRole allowed={FARM_MANAGER_ROLES}><ArchivedRecordsPage /></RequireRole>} />
        <Route path="/settings" element={<RequireRole allowed={FARM_MANAGER_ROLES}><SettingsPage /></RequireRole>} />
        <Route path="/myai" element={<RequireRole allowed={FARM_MANAGER_ROLES}><MyAIPage /></RequireRole>} />
        <Route path="/camera-screening" element={<Navigate to="/health-screening" replace />} />
        <Route path="/health-screening" element={<RequireRole allowed={FARM_MANAGER_ROLES}><HealthScreeningPage /></RequireRole>} />
        <Route path="/livestock-monitoring" element={<RequireRole allowed={FARM_MANAGER_ROLES}><LivestockMonitoringPage /></RequireRole>} />

        {/* ── Unified Admin Console routes (Admin stays strictly here) ── */}
        <Route path="/admin" element={<RequireRole allowed={ADMIN_ROLES}><AdminPage /></RequireRole>} />
        <Route path="/admin/users" element={<RequireRole allowed={ADMIN_ROLES}><AdminPage /></RequireRole>} />
        <Route path="/admin/data" element={<RequireRole allowed={ADMIN_ROLES}><AdminPage /></RequireRole>} />
        <Route path="/admin/support" element={<RequireRole allowed={ADMIN_ROLES}><AdminPage /></RequireRole>} />
        <Route path="/admin/system" element={<RequireRole allowed={ADMIN_ROLES}><AdminPage /></RequireRole>} />
        <Route path="/admin/settings" element={<RequireRole allowed={ADMIN_ROLES}><AdminPage /></RequireRole>} />
        <Route path="/admin/*" element={<Navigate to="/admin" replace />} />

        {/* ── Super Admin route alias (scoped inside Admin Workspace) ── */}
        <Route path="/super-admin" element={<RequireRole allowed={ADMIN_ROLES}><SuperAdminPage /></RequireRole>} />

        {/* ── Root & catch-all redirects based on role ── */}
        <Route path="/" element={<Navigate to={authenticatedHome} replace />} />
        <Route path="*" element={<Navigate to={authenticatedHome} replace />} />
      </Routes>
    </AppShell>
  );
}

// ─── Root ─────────────────────────────────────────────────────────────────────

import { NotificationProvider } from './context/NotificationContext';
import { FarmDataProvider } from './lib/useFarmData';
import { ThemeProvider } from './context/ThemeContext';
import { LanguageProvider } from './context/LanguageContext';
import { PwaProvider } from './context/PwaContext';
import { OfflineIndicator, UpdatePrompt } from './components/pwa';

export default function App() {
  return (
    <>
      <AppSplash />
      <ErrorBoundary>
        <PwaProvider>
          <ThemeProvider>
            <LanguageProvider>
              <AuthProvider>
                <ToastProvider>
                  <NotificationProvider>
                    <FarmDataProvider>
                      <BrowserRouter>
                        <OfflineIndicator />
                        <UpdatePrompt />
                        <Suspense fallback={<div className="loading-center"><div className="spinner" /></div>}>
                          <AppRoutes />
                        </Suspense>
                      </BrowserRouter>
                    </FarmDataProvider>
                  </NotificationProvider>
                </ToastProvider>
              </AuthProvider>
            </LanguageProvider>
          </ThemeProvider>
        </PwaProvider>
      </ErrorBoundary>
    </>
  );
}
