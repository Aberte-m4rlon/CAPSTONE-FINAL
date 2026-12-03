import { X, ShieldCheck, UserCircle2 } from 'lucide-react';
import { AlpasLogo } from './AlpasLogo';
import { SidebarItem } from './SidebarItem';
import { AICloudLauncher } from './AICloudLauncher';
import { getNavItemsForRole } from './navigationConfig';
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

  // Dynamic Navigation Items strictly based on active user role
  const navItems = getNavItemsForRole(role);

  const displayRoleLabel =
    role === 'super_admin' || role === 'system_admin'
      ? 'Admin'
      : role === 'farm_manager'
      ? 'Farm Manager'
      : role === 'worker'
      ? 'Farm Worker'
      : 'Farm User';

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

          {/* ── Center: Vertical navigation with always-visible labels ── */}
          <div className="alpas-nav-scroll-area">
            <nav className="alpas-nav-list" aria-label="Primary Navigation">
              {navItems.map((item) => {
                const badgeCount =
                  item.badgeKey === 'alerts' || item.to === '/daily-alerts' || item.to === '/notifications'
                    ? getBadge('/daily-alerts') || getBadge('/notifications')
                    : getBadge(item.to);
                return (
                  <SidebarItem
                    key={`${item.to}-${item.label}`}
                    to={item.to}
                    label={item.label}
                    icon={item.icon}
                    badge={badgeCount}
                    compact={collapsed}
                    onClick={onClose}
                  />
                );
              })}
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

        {/* Center: Scrollable Nav Items with Labels */}
        <div className="alpas-nav-scroll-area">
          <nav className="alpas-nav-list" aria-label="Main Navigation">
            {navItems.map((item) => {
              const badgeCount =
                item.badgeKey === 'alerts' || item.to === '/daily-alerts' || item.to === '/notifications'
                  ? getBadge('/daily-alerts') || getBadge('/notifications')
                  : getBadge(item.to);
              return (
                <SidebarItem
                  key={`${item.to}-${item.label}`}
                  to={item.to}
                  label={item.label}
                  icon={item.icon}
                  badge={badgeCount}
                  onClick={onClose}
                />
              );
            })}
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
