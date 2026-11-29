import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Home, Bell, BarChart2, LayoutGrid, Users, Database, ShieldCheck } from 'lucide-react';
import { GoatIcon } from './GoatIcon';
import { MobileNavItem } from './MobileNavItem';
import { MoreMenuSheet } from './MoreMenuSheet';

export interface MobileBottomNavProps {
  role: string | null;
  getBadge: (to: string) => number;
}

export function MobileBottomNav({ role, getBadge }: MobileBottomNavProps) {
  const location = useLocation();
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  useEffect(() => {
    setMoreMenuOpen(false);
  }, [location.pathname]);

  const isAdmin = role === 'super_admin' || role === 'system_admin';

  if (isAdmin) {
    const isAdminHome = location.pathname === '/admin' || location.pathname === '/super-admin';
    const isAdminUsers = location.pathname.startsWith('/admin/users');
    const isAdminData = location.pathname.startsWith('/admin/data');
    const isAdminSystem = location.pathname.startsWith('/admin/system');
    const isAdminMore = !isAdminHome && !isAdminUsers && !isAdminData && !isAdminSystem;

    return (
      <>
        <nav className="mobile-bottom-nav" aria-label="Admin Mobile Bottom Navigation">
          <MobileNavItem
            to="/admin"
            label="Dashboard"
            icon={<Home size={20} strokeWidth={2.2} />}
            isActive={isAdminHome && !moreMenuOpen}
          />
          <MobileNavItem
            to="/admin/users"
            label="Mga User"
            icon={<Users size={20} strokeWidth={2.2} />}
            isActive={isAdminUsers && !moreMenuOpen}
          />
          <MobileNavItem
            to="/admin/data"
            label="Datos"
            icon={<Database size={20} strokeWidth={2.2} />}
            isActive={isAdminData && !moreMenuOpen}
          />
          <MobileNavItem
            to="/admin/system"
            label="Sistema"
            icon={<ShieldCheck size={20} strokeWidth={2.2} />}
            isActive={isAdminSystem && !moreMenuOpen}
          />
          <MobileNavItem
            label="Iba Pa"
            icon={<LayoutGrid size={20} strokeWidth={2.2} />}
            isActive={moreMenuOpen || isAdminMore}
            onClick={() => setMoreMenuOpen((prev) => !prev)}
            ariaLabel="Buksan ang admin menu"
          />
        </nav>

        <MoreMenuSheet
          isOpen={moreMenuOpen}
          onClose={() => setMoreMenuOpen(false)}
          role={role}
          getBadge={getBadge}
        />
      </>
    );
  }

  const dashboardPath = '/dashboard';

  const isDashboardActive =
    location.pathname === '/dashboard' ||
    location.pathname === '/';
  const isAnimalsActive = location.pathname.startsWith('/animals');
  const isAlertsActive =
    location.pathname.startsWith('/daily-alerts') ||
    location.pathname.startsWith('/notifications') ||
    location.pathname.startsWith('/alerts');
  const isReportsActive = location.pathname.startsWith('/reports');
  const isMoreRouteActive = !isDashboardActive && !isAnimalsActive && !isAlertsActive && !isReportsActive;

  const alertBadgeCount =
    getBadge('/daily-alerts') || getBadge('/notifications') || getBadge('/alerts');

  return (
    <>
      <nav className="mobile-bottom-nav" aria-label="Mobile Bottom Navigation">
        <MobileNavItem
          to={dashboardPath}
          label="Dashboard"
          icon={<Home size={20} strokeWidth={2.2} />}
          isActive={isDashboardActive && !moreMenuOpen}
        />

        <MobileNavItem
          to="/animals"
          label="Hayop"
          icon={<GoatIcon size={20} strokeWidth={2.2} />}
          isActive={isAnimalsActive && !moreMenuOpen}
        />

        <MobileNavItem
          to="/daily-alerts"
          label="Paalala"
          icon={<Bell size={20} strokeWidth={2.2} />}
          badge={alertBadgeCount}
          isActive={isAlertsActive && !moreMenuOpen}
        />

        <MobileNavItem
          to="/reports"
          label="Ulat"
          icon={<BarChart2 size={20} strokeWidth={2.2} />}
          isActive={isReportsActive && !moreMenuOpen}
        />

        <MobileNavItem
          label="Iba Pa"
          icon={<LayoutGrid size={20} strokeWidth={2.2} />}
          isActive={moreMenuOpen || isMoreRouteActive}
          onClick={() => setMoreMenuOpen((prev) => !prev)}
          ariaLabel="Buksan ang iba pang mga pahina"
        />
      </nav>

      <MoreMenuSheet
        isOpen={moreMenuOpen}
        onClose={() => setMoreMenuOpen(false)}
        role={role}
        getBadge={getBadge}
      />
    </>
  );
}
