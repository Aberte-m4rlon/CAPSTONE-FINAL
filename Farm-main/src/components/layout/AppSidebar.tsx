import { X, ShieldCheck, Headphones } from 'lucide-react';
import { AlpasLogo } from './AlpasLogo';
import { GoatIcon } from './GoatIcon';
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
  onOpenAICloud,
  onOpenSupport,
}: AppSidebarProps) {

  // Dynamic Navigation Items strictly based on active user role
  const navItems = getNavItemsForRole(role);

  const displayRoleLabel =
    role === 'super_admin'
      ? 'Super Admin'
      : role === 'system_admin'
      ? 'System Admin'
      : role === 'farm_manager'
      ? 'Farm Manager'
      : role === 'worker'
      ? 'Farm Worker'
      : 'Super Admin';

  // Desktop and tablet sidebar stays expanded so navigation labels remain visible.
  if (!isMobile) {
    return (
      <aside
        className="alpas-sidebar desktop-sidebar expanded"
        aria-label="Main Navigation"
      >
        <div className="alpas-sidebar-inner">
          {/* ── Top: White ALPASFARM Brand Header ── */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '4px 8px 14px',
              borderBottom: '1px solid rgba(255, 255, 255, 0.16)',
              marginBottom: '4px',
              textAlign: 'center',
              gap: '6px',
            }}
          >
            <div
              style={{
                width: '52px',
                height: '52px',
                borderRadius: '9999px',
                background: 'rgba(255, 255, 255, 0.96)',
                border: '2px solid rgba(255, 255, 255, 0.85)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 6px 16px rgba(10, 46, 26, 0.24)',
                overflow: 'hidden',
              }}
            >
              <GoatIcon size={28} color="#16813F" strokeWidth={2.1} />
            </div>
            <div>
              <div
                style={{
                  color: '#FFFFFF',
                  fontSize: '17px',
                  fontWeight: 800,
                  letterSpacing: '0.06em',
                  lineHeight: 1.15,
                }}
              >
                ALPASFARM
              </div>
              <div
                style={{
                  color: 'rgba(221, 244, 227, 0.88)',
                  fontSize: '10.5px',
                  fontWeight: 500,
                  letterSpacing: '0.03em',
                  marginTop: '2px',
                }}
              >
                Track · Monitor · Manage
              </div>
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
                    onClick={onClose}
                  />
                );
              })}
            </nav>
          </div>

          {/* ── Bottom: Contact Admin Support Pill ── */}
          <div className="alpas-sidebar-footer">
            <button
              type="button"
              onClick={onOpenSupport}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '9px',
                padding: '10px 12px',
                borderRadius: '14px',
                border: '1px solid rgba(255, 255, 255, 0.24)',
                background: 'rgba(255, 255, 255, 0.10)',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: 600,
                cursor: 'pointer',
                textAlign: 'left',
                transition: 'background-color 0.18s ease',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = 'rgba(255, 255, 255, 0.18)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = 'rgba(255, 255, 255, 0.10)';
              }}
            >
              <Headphones size={18} style={{ flexShrink: 0 }} />
              <span style={{ lineHeight: 1.2 }}>Makipag-ugnay sa Admin</span>
            </button>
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
          <AICloudLauncher onClick={onOpenAICloud} />
        </div>
      </div>
    </aside>
  );
}
