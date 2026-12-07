import { type ReactNode, useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Leaf } from 'lucide-react';
import { isAdminRole, SUPER_ADMIN_EMAILS_FALLBACK, useAuth } from '../../lib/auth';
import { useFarmData } from '../../lib/useFarmData';
import { isAnimalActive } from '../../lib/animalLifecycle';
import { useNotifications } from '../../context/NotificationContext';
import { AppSidebar } from './AppSidebar';
import { MobileSidebar } from './MobileSidebar';
import { MobileBottomNav } from './MobileBottomNav';
import { AppHeader } from './AppHeader';
import { FloatingAICloud } from '../FloatingAICloud';
import { BreedingDueAlertCenter } from '../domain/breeding/BreedingDueAlertCenter';
import { HelpSupportModal } from '../auth/HelpSupportModal';

export const PAGE_TITLES: Record<string, { title: string; subtitle: string }> = {
  '/dashboard':        { title: 'Kalagayan ng Bukid', subtitle: 'Tingnan ang mga kailangang asikasuhin para sa mga alaga.' },
  '/animals':          { title: 'Kambing at Tupa',      subtitle: 'Pamamahala ng mga kambing at tupa sa bukid' },
  '/mortality':        { title: 'Mga Namatay na Hayop', subtitle: 'Kasaysayan ng mga kambing at tupang namatay.' },
  '/treatments':       { title: 'Mga Gamutan', subtitle: 'Mga naitalang gamot para sa bawat alaga.' },
  '/breeding':         { title: 'Pagpaparami', subtitle: 'Pagbubuntis at panganganak ng kambing at tupa.' },
  '/sales':            { title: 'Benta ng Kambing at Tupa', subtitle: 'Pamamahala sa pagbebenta ng kambing at tupa at kita' },
  '/vaccinations':     { title: 'Mga Bakuna',           subtitle: 'Iskedyul ng bakuna at mga paalala' },
  '/inventory':        { title: 'Gamot at Gamit', subtitle: 'Tingnan ang natitirang gamot at gamit sa bukid.' },
  '/reports':          { title: 'Mga Ulat',             subtitle: 'Mga ulat sa kalusugan, bakuna, at bukid' },
  '/daily-alerts':     { title: 'Mga Paalala',          subtitle: 'Mga alerto at paalala sa bukid' },
  '/activity-log':     { title: 'Kasaysayan ng Bukid', subtitle: 'Mga pagbabagong ginawa sa talaan ng bukid.' },
  '/archived-records': { title: 'Mga Naka-archive', subtitle: 'Tingnan o ibalik ang mga itinagong tala.' },
  '/myai':             { title: 'Katulong sa Bukid', subtitle: 'Magtanong tungkol sa mga tala ng bukid.' },
  '/livestock-monitoring': { title: 'Camera sa Gate', subtitle: 'Bilang at pagdaan ng mga hayop.' },
  '/health-screening': { title: 'Suriin ang Hayop', subtitle: 'Tingnan ang mga nakikitang senyales sa kambing o tupa.' },
  '/admin':            { title: 'Admin Dashboard', subtitle: 'Buod ng sistema, bilang ng datos, at mga aktibong bukid' },
  '/admin/users':      { title: 'Mga User at Bukid', subtitle: 'Pamamahala ng mga rehistradong account at detalye ng bukid' },
  '/admin/data':       { title: 'Datos ng Sistema', subtitle: 'Kabuuang talaan sa lahat ng module at live activity stream' },
  '/admin/support':    { title: 'Mga Mensahe ng Magsasaka', subtitle: 'Suporta at mga katanungan mula sa mga bukid' },
  '/admin/system':     { title: 'Sistema at Seguridad', subtitle: 'Kalusugan ng server, mga tungkulin, at audit overview' },
  '/admin/settings':   { title: 'Aking Profile', subtitle: 'Personal na impormasyon, Email / Gmail, at password' },
  '/super-admin':      { title: 'Admin Dashboard', subtitle: 'Pangkalahatang kontrol sa system' },
  '/settings':         { title: 'Aking Profile',        subtitle: 'Personal na impormasyon, Email / Gmail, at password' },
};

const PAGES_WITH_OWN_HEADING = new Set([
  '/dashboard', '/animals', '/mortality', '/treatments', '/breeding', '/sales', '/vaccinations',
  '/inventory', '/reports', '/daily-alerts', '/activity-log', '/archived-records',
  '/livestock-monitoring', '/health-screening', '/admin', '/admin/users', '/admin/data', '/admin/support', '/admin/system', '/admin/settings', '/super-admin', '/settings',
]);

export interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const { user, role, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const farmData = useFarmData();
  const { notifications, unreadCount, refresh: refreshNotifications } = useNotifications();

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileSidebarOpen(false);
  }, [location.pathname]);

  const pathKey =
    Object.keys(PAGE_TITLES)
      .sort((a, b) => b.length - a.length)
      .find((k) => location.pathname === k || location.pathname.startsWith(`${k}/`)) ?? '/dashboard';
  const pageTitle = PAGE_TITLES[pathKey] ?? { title: 'AlpasFarm', subtitle: '' };
  const pageOwnsTitle = PAGES_WITH_OWN_HEADING.has(pathKey);

  // ── Badges ──────────────────────────────────────────────────────────────────
  const isAdmin = isAdminRole(role);
  const unreadNotifs = isAdmin ? 0 : unreadCount;
  const overdueVacc  = isAdmin ? 0 : farmData.animals.filter((a) => a.vaccination_status === 'Overdue' && isAnimalActive(a)).length;
  const lowStock     = isAdmin ? 0 : farmData.inventory.filter((i) => Number(i.quantity) <= Number(i.minimum_stock)).length;

  function getBadge(to: string): number {
    if (isAdmin) return 0;
    if (to === '/notifications' || to === '/daily-alerts' || to === '/alerts') return unreadNotifs;
    if (to === '/vaccinations')  return overdueVacc;
    if (to === '/inventory')     return lowStock;
    return 0;
  }

  const handleCombinedRefresh = () => {
    farmData.refresh();
    refreshNotifications();
  };

  return (
    <div className={`app-layout ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {/* Desktop Sidebar */}
      <AppSidebar
        role={role}
        getBadge={getBadge}
        user={user}
        signOut={signOut}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onOpenSupport={() => setSupportOpen(true)}
      />

      {/* Mobile Drawer Sidebar */}
      <MobileSidebar
        open={mobileSidebarOpen}
        onClose={() => setMobileSidebarOpen(false)}
        role={role}
        getBadge={getBadge}
      />

      {/* Main Area */}
      <div className="main-area">
        <AppHeader
          title={pageTitle.title}
          subtitle={pageTitle.subtitle}
          showPageTitle={!pageOwnsTitle}
          onOpenMobileNav={() => setMobileSidebarOpen(true)}
          onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
          user={user}
          role={role}
          signOut={signOut}
          notifications={notifications}
          animals={farmData.animals}
          inventory={farmData.inventory}
          vaccinations={farmData.vaccinations}
          breedingRecords={farmData.breedingRecords}
          sales={farmData.sales}
          treatmentRecords={farmData.treatmentRecords}
          mortalityRecords={farmData.mortalityRecords}
          onRefreshData={handleCombinedRefresh}
        />

        <main className="content">{children}</main>

        {/* Desktop Footer */}
        <footer className="alpas-desktop-footer">
          <span className="alpas-footer-left">
            <Leaf size={16} color="#12A849" strokeWidth={2.3} />
            <strong>ALPASFARM</strong>
            <span className="alpas-footer-sep">|</span>
            <span>Smart Livestock Management System</span>
          </span>
          <span className="alpas-footer-right">
            <span className="alpas-footer-dot" aria-hidden="true" />
            <span>Mas Ligtas na Bukid. Mas Masaganang Bukas.</span>
            <Leaf size={16} color="#12A849" strokeWidth={2.3} />
          </span>
        </footer>
      </div>

      {/* Hide the floating assistant on camera monitoring and inside the Admin Workspace. */}
      {!isAdmin && location.pathname !== '/livestock-monitoring' && <FloatingAICloud />}

      {/* Mobile Fixed Bottom Navigation (<= 768px) */}
      <MobileBottomNav role={role} getBadge={getBadge} />

      {/* Admin Support Modal (Farm Manager only) */}
      {!isAdmin && (
        <HelpSupportModal
          open={supportOpen}
          onClose={() => setSupportOpen(false)}
          onSelectForgotPassword={() => {
            setSupportOpen(false);
            navigate('/settings');
          }}
          adminEmail={
            (import.meta.env.VITE_ADMIN_EMAIL as string | undefined)?.trim()
            || SUPER_ADMIN_EMAILS_FALLBACK[0]
            || 'admin@alpasfarm.com'
          }
          adminPhone={(import.meta.env.VITE_ADMIN_PHONE as string | undefined)?.trim() || ''}
          senderDefaults={{
            name: typeof user?.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '',
            email: user?.email || '',
            phone: typeof user?.user_metadata?.phone === 'string' ? user.user_metadata.phone : '',
            farmName: farmData.settings?.farm_name || '',
          }}
        />
      )}

      {/* Database-backed birth reminders stay available across farmer pages only. */}
      {!isAdmin && <BreedingDueAlertCenter />}
    </div>
  );
}
