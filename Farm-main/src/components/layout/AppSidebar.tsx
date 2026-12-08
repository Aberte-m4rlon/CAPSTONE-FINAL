import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronDown, X, ShieldCheck, UserCircle2 } from 'lucide-react';
import { AlpasLogo } from './AlpasLogo';
import { SidebarItem } from './SidebarItem';
import { AICloudLauncher } from './AICloudLauncher';
import { getSidebarNavGroupsForRole, type NavItemConfig } from './navigationConfig';
import { InstallButton } from '../pwa';

export interface AppSidebarProps {
  role: string | null;
  getBadge: (to: string) => number;
  open?: boolean;
  onClose?: () => void;
  isMobile?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onOpenAICloud?: () => void;
  onOpenSupport?: () => void;
  user?: any;
  signOut?: () => Promise<void>;
}

function isRouteActiveForItem(pathname: string, to: string): boolean {
  if (to === '/admin' || to === '/dashboard' || to === '/super-admin') {
    return pathname === to;
  }
  return pathname === to || pathname.startsWith(`${to}/`);
}

export function AppSidebar({
  role,
  getBadge,
  open = false,
  onClose,
  isMobile = false,
  collapsed = false,
  onToggleCollapse,
  onOpenAICloud,
  onOpenSupport,
}: AppSidebarProps) {
  const { pathname } = useLocation();

  // Grouped navigation entries strictly based on active user role
  const navEntries = useMemo(() => getSidebarNavGroupsForRole(role), [role]);

  const activeGroupId = useMemo(() => {
    for (const entry of navEntries) {
      if (entry.kind === 'group' && entry.group.items.some((item) => isRouteActiveForItem(pathname, item.to))) {
        return entry.group.id;
      }
    }
    return null;
  }, [navEntries, pathname]);

  const [openGroupId, setOpenGroupId] = useState<string | null>(activeGroupId);

  useEffect(() => {
    if (activeGroupId) {
      setOpenGroupId(activeGroupId);
    }
  }, [activeGroupId]);

  const resolveBadgeCount = (item: NavItemConfig): number => {
    if (item.badgeKey === 'alerts' || item.to === '/daily-alerts' || item.to === '/notifications') {
      return getBadge('/daily-alerts') || getBadge('/notifications');
    }
    return getBadge(item.to);
  };

  const renderNavEntries = (compactMode: boolean) =>
    navEntries.map((entry) => {
      if (entry.kind === 'item') {
        const item = entry.item;
        return (
          <SidebarItem
            key={`${item.to}-${item.label}`}
            to={item.to}
            label={item.label}
            icon={item.icon}
            badge={resolveBadgeCount(item)}
            compact={compactMode}
            onClick={onClose}
          />
        );
      }

      const { group } = entry;
      const isExpanded = !compactMode && openGroupId === group.id;
      const hasActiveChild = group.items.some((item) => isRouteActiveForItem(pathname, item.to));
      const groupBadgeCount = group.items.reduce((sum, item) => sum + resolveBadgeCount(item), 0);

      return (
        <div
          key={`group-${group.id}`}
          className={`alpas-nav-group${isExpanded ? ' is-open' : ''}${hasActiveChild ? ' has-active-child' : ''}`}
        >
          <button
            type="button"
            className={`alpas-nav-item alpas-nav-group-trigger${hasActiveChild && !isExpanded ? ' is-group-active' : ''}${compactMode ? ' compact' : ''}`}
            aria-expanded={isExpanded}
            aria-controls={`sidebar-group-${group.id}-${isMobile ? 'mobile' : 'desktop'}`}
            onClick={() => {
              if (compactMode) {
                onToggleCollapse?.();
                setOpenGroupId(group.id);
                return;
              }
              setOpenGroupId((prev) => (prev === group.id ? null : group.id));
            }}
          >
            <span className="alpas-nav-icon">
              {group.icon}
              {groupBadgeCount > 0 && !isExpanded && (
                <span className="alpas-nav-badge alpas-nav-badge-collapsed" aria-hidden="true">
                  {groupBadgeCount > 99 ? '99+' : groupBadgeCount}
                </span>
              )}
            </span>

            <span className="alpas-nav-label">{group.label}</span>

            {groupBadgeCount > 0 && !isExpanded && !compactMode && (
              <span className="alpas-nav-badge-expanded" aria-hidden="true">
                {groupBadgeCount > 99 ? '99+' : groupBadgeCount}
              </span>
            )}

            {!compactMode && (
              <ChevronDown
                size={15}
                strokeWidth={2.4}
                className="alpas-nav-group-chevron"
                aria-hidden="true"
                style={{
                  transform: isExpanded ? 'rotate(180deg)' : 'none',
                }}
              />
            )}

            <span className="alpas-nav-tooltip" role="tooltip">
              {group.label}
            </span>
          </button>

          {isExpanded && (
            <div
              id={`sidebar-group-${group.id}-${isMobile ? 'mobile' : 'desktop'}`}
              className="alpas-nav-group-children"
              role="region"
              aria-label={group.label}
            >
              {group.items.map((child) => (
                <SidebarItem
                  key={`${child.to}-${child.label}`}
                  to={child.to}
                  label={child.label}
                  icon={child.icon}
                  badge={resolveBadgeCount(child)}
                  compact={false}
                  onClick={onClose}
                />
              ))}
            </div>
          )}
        </div>
      );
    });

  const displayRoleLabel =
    role === 'super_admin' || role === 'system_admin'
      ? 'Admin'
      : role === 'farm_manager'
      ? 'Farm Manager'
      : role === 'worker'
      ? 'Farm Worker'
      : 'Admin';

  // Desktop and tablet sidebar stays expanded (or collapsible via topbar toggle).
  if (!isMobile) {
    return (
      <aside
        className={`alpas-sidebar desktop-sidebar ${collapsed ? 'is-collapsed' : 'expanded'}`}
        aria-label="Main Navigation"
      >
        {/* Subtle organic leaf wave watermark matching reference image */}
        <svg
          className="alpas-sidebar-watermark"
          viewBox="0 0 280 260"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M280 80C215 110 175 165 165 260H280V80Z"
            fill="rgba(39, 196, 91, 0.10)"
          />
          <path
            d="M280 155C235 170 205 205 198 260H280V155Z"
            fill="rgba(255, 255, 255, 0.05)"
          />
        </svg>

        <div className="alpas-sidebar-inner">
          {/* ── Top: ALPAS FARM Brand Header (Official App Icon Logo) ── */}
          <div className="alpas-sidebar-brand-block">
            <div className="alpas-sidebar-emblem">
              <img
                src="/icons/icon-192.png?v=3"
                alt="ALPAS FARM"
                style={{
                  width: collapsed ? 38 : 54,
                  height: collapsed ? 38 : 54,
                  borderRadius: collapsed ? 11 : 15,
                  objectFit: 'cover',
                  display: 'block',
                  boxShadow: 'var(--neu-shadow-raised-sm, -3px -3px 8px rgba(255, 255, 255, 0.90), 4px 5px 12px rgba(22, 107, 49, 0.18))',
                  border: '1.5px solid var(--alpafarm-border-strong, rgba(255, 255, 255, 0.95))',
                }}
              />
            </div>
            <div className="sidebar-brand-text">
              <div className="alpas-sidebar-brand-title">ALPAS FARM</div>
              <div className="alpas-sidebar-brand-sub">Livestock Management System</div>
            </div>
          </div>

          {/* ── Center: Grouped vertical navigation with collapsible dropdowns ── */}
          <div className="alpas-nav-scroll-area">
            <nav className="alpas-nav-list" aria-label="Primary Navigation">
              {renderNavEntries(collapsed)}
            </nav>
          </div>

          {/* ── Bottom: Role Pill for Admins or Support Button for Farm Managers ── */}
          <div className="alpas-sidebar-footer">
            {role === 'super_admin' || role === 'system_admin' ? (
              <div className="sidebar-role-pill" title={displayRoleLabel}>
                <div className="sidebar-role-icon-wrap">
                  <ShieldCheck size={16} />
                </div>
                {!collapsed && <span className="sidebar-role-label">{displayRoleLabel}</span>}
              </div>
            ) : (
              <button
                type="button"
                className="alpas-sidebar-support-btn"
                onClick={onOpenSupport}
                title="Makipag-ugnay sa Admin"
              >
                <UserCircle2 size={19} style={{ flexShrink: 0 }} />
                <span className="sidebar-support-label">Makipag-ugnay sa Admin</span>
              </button>
            )}
          </div>
        </div>
      </aside>
    );
  }

  // Mobile Drawer Navigation (When opened via hamburger)
  return (
    <aside
      className={`alpas-sidebar mobile-drawer ${open ? 'open' : ''}`}
      aria-label="Mobile Navigation"
    >
      <div className="alpas-sidebar-inner">
        {/* Top: Mobile Drawer Brand Header */}
        <div className="alpas-sidebar-header">
          <AlpasLogo collapsed={false} />
          {onClose && (
            <button
              type="button"
              className="alpas-sidebar-close-btn"
              onClick={onClose}
              aria-label="Close navigation drawer"
            >
              <X size={20} />
            </button>
          )}
        </div>

        {/* Center: Scrollable Grouped Nav Items */}
        <div className="alpas-nav-scroll-area">
          <nav className="alpas-nav-list" aria-label="Main Navigation">
            {renderNavEntries(false)}
          </nav>
        </div>

        {/* Bottom: Mobile Role Badge, Install Button & AI Cloud Launcher */}
        <div className="alpas-sidebar-footer">
          <div className="sidebar-role-pill">
            <div className="sidebar-role-icon-wrap">
              <ShieldCheck size={16} />
            </div>
            <span className="sidebar-role-label">{displayRoleLabel}</span>
          </div>
          <InstallButton variant="button" onSuccess={onClose} />
          {role !== 'super_admin' && role !== 'system_admin' && <AICloudLauncher onClick={onOpenAICloud} />}
        </div>
      </div>
    </aside>
  );
}
