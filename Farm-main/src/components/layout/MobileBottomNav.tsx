import { useLocation } from 'react-router-dom';
import { Home, Bell, BarChart2, Settings } from 'lucide-react';
import { GoatIcon } from './GoatIcon';
import { MobileNavItem } from './MobileNavItem';

export interface MobileBottomNavProps {
  role: string | null;
  getBadge: (to: string) => number;
}

export function MobileBottomNav({ role, getBadge }: MobileBottomNavProps) {
  const location = useLocation();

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
  const isSettingsActive = location.pathname.startsWith('/settings');

  const alertBadgeCount =
    getBadge('/daily-alerts') || getBadge('/notifications') || getBadge('/alerts');

  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile Bottom Navigation">
      <MobileNavItem
        to={dashboardPath}
        label="Dashboard"
        icon={<Home size={20} strokeWidth={2.2} />}
        isActive={isDashboardActive}
      />

      <MobileNavItem
        to="/animals"
        label="Hayop"
        icon={<GoatIcon size={20} strokeWidth={2.2} />}
        isActive={isAnimalsActive}
      />

      <MobileNavItem
        to="/daily-alerts"
        label="Paalala"
        icon={<Bell size={20} strokeWidth={2.2} />}
        badge={alertBadgeCount}
        isActive={isAlertsActive}
      />

      <MobileNavItem
        to="/reports"
        label="Ulat"
        icon={<BarChart2 size={20} strokeWidth={2.2} />}
        isActive={isReportsActive}
      />

      <MobileNavItem
        to="/settings"
        label="Settings"
        icon={<Settings size={20} strokeWidth={2.2} />}
        isActive={isSettingsActive}
      />
    </nav>
  );
}
