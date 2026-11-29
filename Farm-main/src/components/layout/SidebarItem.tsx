import { type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

export interface SidebarItemProps {
  to: string;
  label: string;
  icon: ReactNode;
  badge?: number;
  compact?: boolean;
  onClick?: () => void;
  style?: React.CSSProperties;
}

export function SidebarItem({
  to,
  label,
  icon,
  badge = 0,
  compact = false,
  onClick,
  style,
}: SidebarItemProps) {
  const { pathname } = useLocation();
  const isOverviewFallback =
    (to === '/admin' && (pathname === '/super-admin' || pathname === '/')) ||
    (to === '/super-admin' && (pathname === '/dashboard' || pathname === '/'));

  return (
    <NavLink
      to={to}
      end={to === '/admin' || to === '/dashboard' || to === '/super-admin'}
      onClick={onClick}
      className={({ isActive }) =>
        `alpas-nav-item ${isActive || isOverviewFallback ? 'active' : ''} ${compact ? 'compact' : ''}`
      }
      style={style}
      aria-label={badge > 0 ? `${label}, may kailangang tingnan` : label}
    >
      {({ isActive }) => {
        const active = isActive || isOverviewFallback;
        return (
        <>
          {/* Center Icon with optional notification badge */}
          <span className="alpas-nav-icon">
            {icon}
            {badge > 0 && (
              <span className="alpas-nav-badge alpas-nav-badge-collapsed" aria-hidden="true">
                {badge > 99 ? '99+' : badge}
              </span>
            )}
          </span>

          {/* Label */}
          <span className="alpas-nav-label">
            {label}
          </span>

          {/* Right Notification Badge */}
          {badge > 0 && (
            <span className="alpas-nav-badge-expanded" aria-hidden="true">
              {badge > 99 ? '99+' : badge}
            </span>
          )}

          {/* Active Chevron matching Reference Image */}
          {active && badge === 0 && !compact && (
            <ChevronRight size={16} strokeWidth={2.5} className="alpas-nav-active-chevron" aria-hidden="true" />
          )}

          {/* Floating Tooltip on Hover */}
          <span className="alpas-nav-tooltip" role="tooltip">
            {label}
          </span>
        </>
        );
      }}
    </NavLink>
  );
}
