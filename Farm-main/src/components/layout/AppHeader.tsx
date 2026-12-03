import { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Menu,
  ChevronDown,
  Moon,
  Sun,
  Search,
  Bell,
  Settings,
  LogOut,
  User,
  X,
  CheckCircle2,
  HeartPulse,
  Syringe,
  Heart,
  Scale,
  Package,
  AlertTriangle,
} from 'lucide-react';
import { useNotifications } from '../../context/NotificationContext';
import { useTheme } from '../../context/ThemeContext';
import { AlpasFarmLogo } from '../common/AlpasFarmLogo';
import { ConfirmDialog } from '../ui/Modal';
import { InstallButton } from '../pwa';
import { isAnimalActive } from '../../lib/animalLifecycle';
import type { Animal, InventoryItem, Vaccination, BreedingRecord, Notification } from '../../types';

export interface SearchResult {
  type: string;
  label: string;
  sub: string;
  link: string;
}

export interface AppHeaderProps {
  title: string;
  subtitle?: string;
  showPageTitle?: boolean;
  onOpenMobileNav?: () => void;
  onToggleSidebar?: () => void;
  user: any;
  role: string | null;
  signOut: () => Promise<void>;
  notifications?: Notification[];
  animals?: Animal[];
  inventory?: InventoryItem[];
  vaccinations?: Vaccination[];
  breedingRecords?: BreedingRecord[];
  onRefreshData?: () => void;
}

export function AppHeader({
  title,
  subtitle,
  showPageTitle = true,
  onOpenMobileNav,
  onToggleSidebar,
  user,
  role,
  signOut,
  animals = [],
  inventory = [],
  vaccinations = [],
  breedingRecords = [],
}: AppHeaderProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    notifications,
    unreadCount,
    handleNotificationClick,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    clearAll,
  } = useNotifications();

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [clearAllConfirmOpen, setClearAllConfirmOpen] = useState(false);
  const [clearingNotifs, setClearingNotifs] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const searchRef       = useRef<HTMLDivElement>(null);
  const mobileSearchRef = useRef<HTMLDivElement>(null);
  const profileRef      = useRef<HTMLDivElement>(null);
  const notifRef        = useRef<HTMLDivElement>(null);

  // ── Theme context ─────────────────────────────────────────────────────────
  const { darkMode, toggleTheme } = useTheme();

  // ── Search logic ──────────────────────────────────────────────────────────
  const isAdmin = role === 'super_admin' || role === 'system_admin';
  const profileSettingsRoute = isAdmin ? '/admin/settings' : '/settings';

  useEffect(() => {
    if (!searchQuery.trim() || (!isAdmin && searchQuery.trim().length < 2 && !/^\d+$/.test(searchQuery.trim()))) {
      setSearchResults([]);
      setSearchOpen(false);
      return;
    }
    const q = searchQuery.toLowerCase();
    const results: SearchResult[] = [];

    if (isAdmin) {
      const adminQuickTargets: Array<{ keywords: string; type: string; label: string; sub: string; link: string }> = [
        { keywords: 'dashboard overview buod admin stats kpi chart', type: 'Admin Workspace', label: 'Admin Dashboard', sub: 'Kabuuang estadistika ng sistema at buwanang trend', link: '/admin' },
        { keywords: 'user users miyembro bukid farm role account randy email', type: 'Admin Workspace', label: 'Mga User at Bukid', sub: 'Tingnan ang lahat ng rehistradong user at farm data', link: `/admin/users?q=${encodeURIComponent(searchQuery.trim())}` },
        { keywords: 'data datos table database weight timbang health scan screening gamot treatment bakuna vaccine inventory camera gate logs activity', type: 'Admin Workspace', label: 'Datos ng Sistema', sub: 'Bilang ng records sa lahat ng database tables at logs', link: `/admin/data?q=${encodeURIComponent(searchQuery.trim())}` },
        { keywords: 'system server security kalusugan status roles hierarchy audit', type: 'Admin Workspace', label: 'Sistema at Seguridad', sub: 'Kalusugan ng server, database, at papel ng bawat role', link: '/admin/system' },
        { keywords: 'setting settings profile password theme dark light mode account', type: 'Admin Workspace', label: 'Account at Setting', sub: 'Pamahalaan ang password, pangalan, at tema ng admin', link: '/admin/settings' },
      ];
      adminQuickTargets
        .filter((item) => item.label.toLowerCase().includes(q) || item.sub.toLowerCase().includes(q) || item.keywords.includes(q))
        .forEach((item) => results.push({ type: item.type, label: item.label, sub: item.sub, link: item.link }));
      if (results.length === 0) {
        results.push({ type: 'Admin Search', label: `Hanapin "${searchQuery.trim()}" sa Mga User`, sub: 'Buksan ang user & farm filter', link: `/admin/users?q=${encodeURIComponent(searchQuery.trim())}` });
        results.push({ type: 'Admin Search', label: `Hanapin "${searchQuery.trim()}" sa Datos at Logs`, sub: 'Buksan ang system data & activity logs', link: `/admin/data?q=${encodeURIComponent(searchQuery.trim())}` });
      }
      setSearchResults(results);
      setSearchOpen(results.length > 0);
      return;
    }

    const activeAnimals = animals.filter(isAnimalActive);
    const exactNumberMatches = /^\d+$/.test(q)
      ? activeAnimals.filter((animal) => String(animal.eartag_number ?? '') === String(Number(q)))
      : [];
    const matchingAnimals = exactNumberMatches.length > 0
      ? exactNumberMatches
      : activeAnimals.filter((a) => String(a.eartag_number ?? '') === q || a.name.toLowerCase().includes(q) || a.tag_id.toLowerCase().includes(q) || (a.breed ?? '').toLowerCase().includes(q));

    matchingAnimals
      .sort((a, b) => Number(String(b.eartag_number ?? '') === q) - Number(String(a.eartag_number ?? '') === q))
      .slice(0, 5)
      .forEach((a) =>
        results.push({
          type: 'Kambing at Tupa',
          label: a.eartag_number != null ? `Eartag ${a.eartag_number} — ${a.name}` : a.name,
          sub: `${a.species === 'Goat' ? 'Kambing' : 'Tupa'} · ${a.breed ?? 'Walang lahi'}`,
          link: `/animals/${a.id}`,
        })
      );

    inventory
      .filter((i) => i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((i) =>
        results.push({
          type: 'Gamot at Gamit',
          label: i.name,
          sub: `${i.category} · ${i.quantity} ${i.unit}`,
          link: '/inventory',
        })
      );

    vaccinations
      .filter((v) => v.vaccine_name.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((v) => {
        const animal = animals.find((a) => a.id === v.animal_id);
        results.push({
          type: 'Mga Bakuna',
          label: v.vaccine_name,
          sub: animal ? `${animal.name} · ${v.date_given}` : v.date_given,
          link: '/vaccinations',
        });
      });

    breedingRecords
      .filter((b) => b.status.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((b) => {
        const animal = animals.find((a) => a.id === b.animal_id);
        results.push({
          type: 'Breeding',
          label: animal ? animal.name : 'Breeding record',
          sub: `${b.status} · ${b.mating_date}`,
          link: '/breeding',
        });
      });

    setSearchResults(results);
    setSearchOpen(results.length > 0);
  }, [searchQuery, animals, inventory, vaccinations, breedingRecords, isAdmin]);

  // ── Close dropdowns on outside tap/click or Escape ────────────────────────
  useEffect(() => {
    const pointerHandler = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        searchRef.current && !searchRef.current.contains(target) &&
        (!mobileSearchRef.current || !mobileSearchRef.current.contains(target))
      ) {
        setSearchOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(target)) setProfileOpen(false);
      if (notifRef.current   && !notifRef.current.contains(target))   setNotifOpen(false);
    };
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setProfileOpen(false);
        setNotifOpen(false);
      }
    };
    document.addEventListener('pointerdown', pointerHandler);
    document.addEventListener('keydown', keyHandler);
    return () => {
      document.removeEventListener('pointerdown', pointerHandler);
      document.removeEventListener('keydown', keyHandler);
    };
  }, []);

  // Menus should never stay open after navigating to another page.
  useEffect(() => {
    setSearchOpen(false);
    setProfileOpen(false);
    setNotifOpen(false);
  }, [location.pathname]);

  const handleSignOut = async () => {
    if (signingOut) return;
    setProfileOpen(false);
    setSigningOut(true);
    try {
      await signOut();
      setLogoutConfirmOpen(false);
      navigate('/login', { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  const handleConfirmClearAll = async () => {
    if (clearingNotifs) return;
    setClearingNotifs(true);
    try {
      await clearAll();
      setClearAllConfirmOpen(false);
    } finally {
      setClearingNotifs(false);
    }
  };

  const getNotificationIcon = (type: string) => {
    const t = (type || '').toLowerCase();
    switch (t) {
      case 'health':
        return <HeartPulse size={16} color="#EF4444" />;
      case 'expiry':
        return <AlertTriangle size={16} color="#F59E0B" />;
      case 'vaccination':
      case 'vaccine':
        return <Syringe size={16} color="#238B45" />;
      case 'breeding':
        return <Heart size={16} color="#238B45" />;
      case 'weight':
        return <Scale size={16} color="#238B45" />;
      case 'inventory':
        return <Package size={16} color="#238B45" />;
      default:
        return <Bell size={16} color="#238B45" />;
    }
  };

  const displayLabel = (user?.user_metadata?.full_name || user?.email || 'F').trim();
  const initials = displayLabel ? displayLabel[0].toUpperCase() : 'F';
  const rawAvatarUrl = user?.user_metadata?.avatar_url;
  const avatarUrl = (rawAvatarUrl === undefined ? user?.user_metadata?.picture : rawAvatarUrl) as string | undefined;
  const [avatarLoadFailed, setAvatarLoadFailed] = useState(false);

  useEffect(() => {
    setAvatarLoadFailed(false);
  }, [avatarUrl]);

  const groupedResults = searchResults.reduce<Record<string, SearchResult[]>>((acc, r) => {
    (acc[r.type] ??= []).push(r);
    return acc;
  }, {});

  const renderSearchDropdown = () => {
    if (!searchOpen || searchResults.length === 0) return null;
    return (
      <div className="search-dropdown">
        {Object.entries(groupedResults).map(([group, items]) => (
          <div key={group} className="search-group">
            <span className="search-group-title">{group}</span>
            {items.map((res, i) => (
              <div
                key={i}
                className="search-result-item"
                onClick={() => {
                  navigate(res.link);
                  setSearchOpen(false);
                  setSearchQuery('');
                }}
              >
                <span className="search-res-label">{res.label}</span>
                <span className="search-res-sub">{res.sub}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="topbar-wrapper">
      <header className="topbar">
        {/* ── 0. Desktop Sidebar Toggle / Mobile Drawer Trigger ── */}
        <button
          type="button"
          className="topbar-icon-btn topbar-menu-btn"
          onClick={() => {
            if (typeof window !== 'undefined' && window.innerWidth < 768) {
              onOpenMobileNav?.();
            } else {
              onToggleSidebar?.();
            }
          }}
          aria-label="Buksan o isara ang menu"
          title="Menu"
        >
          <Menu size={19} strokeWidth={2.2} />
        </button>

        {/* ── 1. Logo Section (Mobile Brand) ── */}
        <div className="logo-section">
          {/* Mobile Header Branding: Official ALPASFARM Logo */}
          <div
            className="topbar-mobile-brand"
            onClick={() => navigate(isAdmin ? '/admin' : '/dashboard')}
            role="button"
            tabIndex={0}
            aria-label="AlpasFarm Home"
          >
            <AlpasFarmLogo size="mobile-header" />
          </div>
        </div>

        {/* ── 2. Page Title Section ── */}
        {showPageTitle && <div className="page-title-section">
          <h1 className="topbar-title">{title}</h1>
          {subtitle && <p className="topbar-sub">{subtitle}</p>}
        </div>}

        {/* ── 3. Search Section: Flexible Non-Clipping Search (Desktop Only) ── */}
        <div className="search-section desktop-search-only" ref={searchRef}>
          <div className="search-box">
            <Search size={17} className="search-icon" />
            <input
              type="text"
              className="search-input"
              placeholder={isAdmin ? 'Maghanap ng user, bukid, o module ng sistema...' : 'Maghanap ng alaga, tag ID, gamit, o record...'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
              aria-label="Global search"
            />
            {searchQuery && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => {
                  setSearchQuery('');
                  setSearchResults([]);
                  setSearchOpen(false);
                }}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {renderSearchDropdown()}
        </div>

        {/* ── 4. Actions Section: Notifications (Farm only) | Profile Pill ── */}
        <div className="actions-section topbar-right">
        {/* Notifications Dropdown (Farm Manager workspace only) */}
        {!isAdmin && <div ref={notifRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className="topbar-icon-btn notif-bell-btn"
            onClick={() => {
              setProfileOpen(false);
              setSearchOpen(false);
              setNotifOpen((open) => !open);
            }}
            aria-label={unreadCount > 0 ? `Mga paalala, may kailangang tingnan` : 'Mga paalala'}
            aria-haspopup="dialog"
            aria-expanded={notifOpen}
            aria-controls="notification-dropdown"
            title="Mga paalala"
          >
            <Bell size={19} />
            {unreadCount > 0 && (
              <span className="notif-badge-dot" aria-hidden="true" />
            )}
          </button>

          {notifOpen && (
            <div id="notification-dropdown" className="profile-dropdown notif-dropdown" role="dialog" aria-label="Mga Paalala">
              <div className="pd-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px' }}>
                <div>
                  <p style={{ fontWeight: 700, fontSize: 13.5, margin: 0, color: 'var(--color-text-primary)' }}>Mga Paalala</p>
                  <span style={{ fontSize: 11, color: 'var(--color-text-secondary)' }}>
                    {unreadCount > 0 ? 'May bagong paalala' : 'Walang bagong paalala'}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      className="alpas-btn alpas-btn-secondary alpas-btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        void markAllAsRead();
                      }}
                      style={{ fontSize: 11, padding: '5px 10px', minHeight: 28, display: 'inline-flex', alignItems: 'center', gap: 4, borderRadius: 999 }}
                    >
                      <CheckCircle2 size={13} />
                      Nabasa lahat
                    </button>
                  )}
                  {notifications.length > 0 && (
                    <button
                      type="button"
                      className="alpas-btn alpas-btn-secondary alpas-btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setNotifOpen(false);
                        setClearAllConfirmOpen(true);
                      }}
                      style={{ fontSize: 11, padding: '5px 10px', minHeight: 28, display: 'inline-flex', alignItems: 'center', gap: 4, borderRadius: 999, color: 'var(--alpafarm-danger, #dc2626)' }}
                    >
                      Burahin
                    </button>
                  )}
                </div>
              </div>
              <div className="notif-dropdown-list" style={{ maxHeight: 360, overflowY: 'auto', padding: '4px 6px' }}>
                {notifications.length === 0 && (
                  <div className="search-empty" style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--alpafarm-text-secondary)', fontSize: 13 }}>
                    Wala pang paalala.
                  </div>
                )}
                {notifications.slice(0, 10).map((n) => {
                  const isUnread = !n.read && !n.is_read;
                  return (
                    <div
                      role="button"
                      tabIndex={0}
                      key={n.id}
                      className={`pd-item notif-dropdown-item ${isUnread ? 'notif-item-unread' : 'notif-item-read'}`}
                      style={{
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        gap: 4,
                        padding: '10px 12px',
                        margin: '4px 2px',
                        borderRadius: 14,
                        cursor: 'pointer',
                        border: isUnread ? '1px solid rgba(32, 184, 106, 0.25)' : '1px solid var(--neu-border-subtle)',
                        background: isUnread ? 'var(--alpafarm-success-soft, rgba(67, 160, 71, 0.08))' : 'var(--neu-surface-soft)',
                        boxShadow: isUnread ? 'var(--neu-shadow-xs)' : 'none',
                        transition: 'background 0.15s ease, transform 0.15s ease',
                      }}
                      onClick={() => {
                        handleNotificationClick(n, navigate);
                        setNotifOpen(false);
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
                        <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                          {getNotificationIcon(n.type)}
                        </div>
                        <span
                          className={`badge badge-${
                            n.priority === 'Critical' || n.priority === 'critical'
                              ? 'red'
                              : n.priority === 'Warning' || n.priority === 'high'
                              ? 'orange'
                              : n.priority === 'Success'
                              ? 'green'
                              : 'green'
                          }`}
                          style={{ fontSize: 10, padding: '1px 6px' }}
                        >
                          {n.type}
                        </span>
                        {isUnread && (
                          <button
                            type="button"
                            title="I-marka bilang nabasa"
                            aria-label="I-marka bilang nabasa"
                            onClick={(e) => {
                              e.stopPropagation();
                              void markAsRead(n.id);
                            }}
                            style={{
                              marginLeft: 'auto',
                              background: 'var(--alpafarm-success-soft, rgba(35, 139, 69, 0.14))',
                              color: 'var(--alpafarm-primary-strong, #15803d)',
                              border: '1px solid rgba(32, 184, 106, 0.25)',
                              borderRadius: 8,
                              padding: '2px 7px',
                              fontSize: 10,
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            Nabasa
                          </button>
                        )}
                        <button
                          type="button"
                          title="Burahin"
                          aria-label="Burahin ang paalala"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteNotification(n.id);
                          }}
                          style={{
                            marginLeft: isUnread ? 4 : 'auto',
                            background: 'var(--neu-surface-raised)',
                            border: '1px solid var(--neu-border-light)',
                            borderRadius: 7,
                            color: 'var(--alpafarm-text-secondary, #64748b)',
                            padding: 3,
                            display: 'inline-flex',
                            alignItems: 'center',
                            cursor: 'pointer',
                          }}
                        >
                          <X size={12} />
                        </button>
                      </div>
                      <span
                        style={{
                          fontWeight: isUnread ? 700 : 500,
                          fontSize: 12.5,
                          color: 'var(--alpafarm-text, #0f172a)',
                          lineHeight: 1.3,
                        }}
                      >
                        {n.title}
                      </span>
                      {(n.description || n.message) && (
                        <span
                          style={{
                            fontSize: 11,
                            color: 'var(--color-text-secondary, #667085)',
                            lineHeight: 1.3,
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden',
                          }}
                        >
                          {n.description || n.message}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                className="pd-item"
                style={{
                  justifyContent: 'center',
                  fontWeight: 600,
                  fontSize: 12,
                  color: 'var(--color-primary, #43A047)',
                  borderTop: '1px solid var(--border-light, rgba(0,0,0,0.06))',
                  marginTop: 2,
                  padding: '10px 14px',
                  cursor: 'pointer',
                }}
                onClick={() => {
                  navigate('/daily-alerts');
                  setNotifOpen(false);
                }}
              >
                Tingnan ang lahat ng paalala
              </button>
            </div>
          )}
        </div>}

        {!isAdmin && <span className="topbar-divider" aria-hidden="true" />}

        {/* User Profile Menu */}
        <div className="profile-menu" ref={profileRef}>
          <button
            type="button"
            className="profile-pill-btn"
            onClick={() => {
              setNotifOpen(false);
              setSearchOpen(false);
              setProfileOpen((open) => !open);
            }}
            aria-label="User profile"
            aria-expanded={profileOpen}
            title={user?.user_metadata?.full_name || user?.email || 'User Profile'}
          >
            <span className="profile-avatar">
              {avatarUrl && !avatarLoadFailed ? (
                <img
                  src={avatarUrl}
                  alt="avatar"
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarLoadFailed(true)}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }}
                />
              ) : (
                <span>{initials}</span>
              )}
            </span>
            <ChevronDown size={15} strokeWidth={2.3} className="profile-pill-chevron" />
          </button>

          {profileOpen && (
            <div className="profile-dropdown">
              <div className="pd-header">
                <p>{user?.user_metadata?.full_name || user?.email || 'User'}</p>
                <span>{isAdmin ? 'ADMIN' : role ? role.replace('_', ' ').toUpperCase() : 'FARM USER'}</span>
              </div>
              <button
                type="button"
                className="pd-item"
                onClick={() => {
                  navigate(profileSettingsRoute);
                  setProfileOpen(false);
                }}
              >
                <User size={16} />
                <span>Aking Profile</span>
              </button>
              <button
                type="button"
                className="pd-item"
                onClick={() => {
                  toggleTheme();
                  setProfileOpen(false);
                }}
              >
                {darkMode ? <Sun size={16} /> : <Moon size={16} />}
                <span>{darkMode ? 'Light Mode' : 'Dark Mode'}</span>
              </button>
              <button
                type="button"
                className="pd-item"
                onClick={() => {
                  navigate(profileSettingsRoute);
                  setProfileOpen(false);
                }}
              >
                <Settings size={16} />
                <span>Mga Setting</span>
              </button>
              <InstallButton variant="menuitem" onSuccess={() => setProfileOpen(false)} />
              <button
                type="button"
                className="pd-item text-danger"
                onClick={() => {
                  setProfileOpen(false);
                  setLogoutConfirmOpen(true);
                }}
              >
                <LogOut size={16} />
                <span>Mag-logout</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>

    {/* ── Mobile Separate Global Search Bar (9999px Glass Pill) ── */}
    <div className="topbar-mobile-search" ref={mobileSearchRef}>
      <div className="search-box">
        <Search size={16} className="search-icon" />
        <input
          type="text"
          className="search-input"
          placeholder={isAdmin ? 'Maghanap ng user, bukid, o module ng sistema...' : 'Maghanap ng alaga, tag ID, gamit, o record...'}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
          aria-label="Mobile global search"
        />
        {searchQuery && (
          <button
            type="button"
            className="search-clear-btn"
            onClick={() => {
              setSearchQuery('');
              setSearchResults([]);
              setSearchOpen(false);
            }}
            aria-label="Clear search"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {renderSearchDropdown()}
    </div>

    <ConfirmDialog
      open={logoutConfirmOpen}
      title="Mag-logout ka na ba?"
      message="Sigurado ka bang gusto mong lumabas sa account mo? Kailangan mong mag-sign in muli para ma-access ang ALPASFARM."
      confirmLabel="Oo, mag-logout"
      cancelLabel="Huwag muna"
      danger
      loading={signingOut}
      onConfirm={() => { void handleSignOut(); }}
      onCancel={() => { if (!signingOut) setLogoutConfirmOpen(false); }}
    />

    <ConfirmDialog
      open={clearAllConfirmOpen}
      title="Burahin lahat ng paalala?"
      message="Mabubura ang lahat ng naka-save na paalala sa listahan mo. Sigurado ka bang gusto mong magpatuloy?"
      confirmLabel="Oo, burahin lahat"
      cancelLabel="Huwag muna"
      danger
      loading={clearingNotifs}
      onConfirm={() => { void handleConfirmClearAll(); }}
      onCancel={() => { if (!clearingNotifs) setClearAllConfirmOpen(false); }}
    />
  </div>
  );
}
