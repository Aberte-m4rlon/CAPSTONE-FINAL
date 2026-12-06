import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Admin sign-in routes super_admin and system_admin directly to /admin and isolates them from farmer routes', () => {
  const authSrc = readRepoFile('src/lib/auth.tsx');
  assert.ok(
    authSrc.includes("if (role === 'super_admin' || role === 'system_admin') return '/admin';"),
    'defaultRouteForRole must route both admin roles to /admin',
  );
  assert.ok(
    authSrc.includes("route.startsWith('/admin') || route === '/super-admin'"),
    'canAccessRoute must restrict admin roles strictly to admin routes',
  );
  assert.ok(
    authSrc.includes('fetchProfile(data.user.id, data.user.email)'),
    'Supabase email signIn must resolve profile role using the authenticated Supabase UUID',
  );

  const appSrc = readRepoFile('src/App.tsx');
  assert.ok(
    appSrc.includes("const FARM_MANAGER_ROLES: UserRole[] = ['farm_manager']"),
    'Farmer workspace routes must be restricted strictly to farm_manager',
  );
  assert.ok(
    appSrc.includes("path=\"/admin/users\"") && appSrc.includes("path=\"/admin/data\"") && appSrc.includes("path=\"/admin/system\"") && appSrc.includes("path=\"/admin/settings\""),
    'App.tsx must register dedicated /admin/* workspace routes',
  );
});

test('Admin navigation, header, shell, and farm data provider keep Admin strictly inside Admin Workspace', () => {
  const navSrc = readRepoFile('src/components/layout/navigationConfig.tsx');
  assert.ok(
    navSrc.includes("if (isAdmin) {") && navSrc.includes("to: '/admin/data'") && navSrc.includes("to: '/admin/users'"),
    'getNavItemsForRole must return strictly Admin navigation items for admin roles',
  );

  const mobileNavSrc = readRepoFile('src/components/layout/MobileBottomNav.tsx');
  assert.ok(
    mobileNavSrc.includes('Admin Mobile Bottom Navigation') && mobileNavSrc.includes("to=\"/admin/data\""),
    'MobileBottomNav must render Admin-only bottom tabs for admins',
  );

  const shellSrc = readRepoFile('src/components/layout/AppShell.tsx');
  assert.ok(
    shellSrc.includes('!isAdmin && location.pathname !== \'/livestock-monitoring\' && <FloatingAICloud />') &&
    shellSrc.includes('{!isAdmin && <BreedingDueAlertCenter />}'),
    'AppShell must hide farmer AI Cloud and breeding alerts when signed in as Admin',
  );

  const farmDataSrc = readRepoFile('src/lib/useFarmData.tsx');
  assert.ok(
    farmDataSrc.includes('if (!user || isAdminAccount)'),
    'useFarmData must skip farmer table loading for admin accounts',
  );
});

test('Admin API exposes comprehensive system-wide table counts, per-user breakdowns, and monthly trends', () => {
  const apiSrc = readRepoFile('api/admin/users.ts');
  for (const field of ['grandTotalRecords', 'coreOperationsTotal', 'cameraGateTotal', 'tableCounts', 'monthlyTrend', 'recentActivity', 'record_breakdown', 'total_records']) {
    assert.ok(apiSrc.includes(field), `api/admin/users.ts must return ${field}`);
  }
  assert.ok(
    apiSrc.includes('grandTotalRecords') &&
    apiSrc.includes("if (!['system_admin', 'super_admin'].includes(resolvedRequesterRole))"),
    'api/admin/users.ts must unify admin PATCH permissions',
  );
  const authSrc = readRepoFile('src/lib/auth.tsx');
  assert.ok(
    authSrc.includes("if (role === 'super_admin' || role === 'system_admin') return 'Admin';") &&
    authSrc.includes('return isAdminRole(role);'),
    'Super Admin and System Admin must share one unified Admin label and user-management permission',
  );
  const adminPageSrc = readRepoFile('src/pages/AdminPage.tsx');
  assert.ok(
    adminPageSrc.includes('Kabuuang Data Records') && adminPageSrc.includes('BarChart') && adminPageSrc.includes('admin-table-tile'),
    'AdminPage.tsx must render interactive system data counts, charts, and table tiles',
  );
});

test('Admin workspace uses responsive layout classes, mobile cards, and one global theme control', () => {
  const adminPageSrc = readRepoFile('src/pages/AdminPage.tsx');
  assert.ok(
    adminPageSrc.includes('className="admin-header-actions"') &&
    adminPageSrc.includes('className="admin-filter-row"') &&
    adminPageSrc.includes('className="admin-users-summary-strip"') &&
    adminPageSrc.includes('className="admin-mobile-card"') &&
    adminPageSrc.includes('className="admin-system-grid"'),
    'admin header actions, user strip, mobile cards, and system grid must use responsive layout classes',
  );
  assert.ok(
    adminPageSrc.includes('report-table-desktop') &&
    adminPageSrc.includes('className="report-cards-mobile"'),
    'admin tables must switch to readable cards on phones',
  );
  assert.ok(
    !adminPageSrc.includes("theme === 'light' ? 'is-selected'") &&
    !adminPageSrc.includes("setTheme('dark')"),
    'AdminPage must not duplicate the global theme toggle',
  );
  assert.ok(
    !adminPageSrc.includes('className="admin-nav-pills"'),
    'AdminPage must rely on the main navbar instead of duplicate section tab buttons',
  );
  assert.ok(
    adminPageSrc.includes("color: row.ok === null ? 'var(--alpafarm-warning)' : row.ok ? 'var(--alpafarm-success)' : 'var(--alpafarm-danger)'"),
    'admin system status colors must use dark-mode-aware theme tokens',
  );

  const themeCss = readRepoFile('src/alpasfarm-theme.css');
  assert.ok(
    themeCss.includes('.admin-header-actions') &&
    themeCss.includes('.admin-nav-pills') && themeCss.includes('overflow-x: auto') &&
    themeCss.includes('.admin-filter-row') &&
    themeCss.includes('.admin-users-summary-strip') &&
    themeCss.includes('.admin-mobile-stat-grid') &&
    themeCss.includes('.admin-system-grid'),
    'admin CSS must provide scrollable nav/filters, stacked header actions, user strip, and responsive mobile cards',
  );

  const headerSrc = readRepoFile('src/components/layout/AppHeader.tsx');
  assert.ok(
    headerSrc.includes('toggleTheme();') && headerSrc.includes('setProfileOpen(false);'),
    'the single global theme toggle must close the profile dropdown after use',
  );
});

test('Farmer-to-Admin support contact flow and Admin Support Inbox are wired end to end', async () => {
  const supportRoute = readRepoFile('api/_routes/support.ts');
  assert.ok(
    supportRoute.includes('resolveLiveAdminContact') &&
    supportRoute.includes('foldSupportActivityLogs') &&
    supportRoute.includes("module: 'Support'"),
    'api/_routes/support.ts must resolve live admin contact and store/fold Support inquiries',
  );

  const routerSrc = readRepoFile('api/router.ts');
  const vercelJson = readRepoFile('vercel.json');
  assert.ok(
    routerSrc.includes("'/api/support': supportHandler") &&
    vercelJson.includes('"/api/support"'),
    '/api/support must be routed through api/router.ts and vercel.json',
  );

  const shellSrc = readRepoFile('src/components/layout/AppShell.tsx');
  assert.ok(
    shellSrc.includes('adminEmail={') && shellSrc.includes('senderDefaults={{'),
    'AppShell must pass admin contact fallback and farmer senderDefaults into HelpSupportModal',
  );

  const modalSrc = readRepoFile('src/components/auth/HelpSupportModal.tsx');
  assert.ok(
    modalSrc.includes("fetch('/api/support'") && modalSrc.includes('handleSendMessage'),
    'HelpSupportModal must fetch live admin contact info and send direct support messages',
  );

  const adminSrc = readRepoFile('src/pages/AdminPage.tsx');
  const appSrc = readRepoFile('src/App.tsx');
  const navSrc = readRepoFile('src/components/layout/navigationConfig.tsx');
  assert.ok(
    appSrc.includes('path="/admin/support"') &&
    navSrc.includes("to: '/admin/support'") &&
    adminSrc.includes("section === 'support'") &&
    adminSrc.includes('handleSendSupportReply'),
    'Admin workspace must expose /admin/support inbox with reply workflow',
  );
});
