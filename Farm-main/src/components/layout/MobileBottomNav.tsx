import { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Home, Bell, BarChart2, LayoutGrid } from 'lucide-react';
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

  const dashboardPath =
    role === 'super_admin' ? '/super-admin' : role === 'system_admin' ? '/admin' : '/dashboard';

  const isDashboardActive =
    location.pathname === '/dashboard' ||
    location.pathname === '/' ||
    location.pathname === '/super-admin' ||
    location.pathname === '/admin';
  const isAnimalsActive = location.pathname.startsWith('/animals');
  const isAlertsActive =
    location.pathname.startsWith('/daily-alerts') ||
    location.pathname.startsWith('/notifications') ||
    location.pathname.startsWith('/alerts');
  const isReportsActive = location.pathname.startsWith('/reports');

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
          isActive={moreMenuOpen}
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
