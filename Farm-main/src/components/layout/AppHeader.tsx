import { useState, useRef, useEffect, useMemo, useCallback, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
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
import { LanguageToggle } from '../common/LanguageToggle';
import { ConfirmDialog } from '../ui/Modal';
import { InstallButton } from '../pwa';
import { isAnimalActive } from '../../lib/animalLifecycle';
import type {
  Animal,
  AnimalSale,
  BreedingRecord,
  InventoryItem,
  MortalityRecord,
  Notification,
  TreatmentRecord,
  Vaccination,
} from '../../types';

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
  sales?: AnimalSale[];
  treatmentRecords?: TreatmentRecord[];
  mortalityRecords?: MortalityRecord[];
  onRefreshData?: () => void;
}

const FARMER_PAGE_SUGGESTIONS: Array<{ keywords: string; label: string; sub: string; link: string }> = [
  { keywords: 'dashboard kalagayan bukid home stats kpi', label: 'Kalagayan ng Bukid (Dashboard)', sub: 'Buod ng hayop, benta, at mga alerto', link: '/dashboard' },
  { keywords: 'hayop alaga kambing tupa goat sheep eartag tag id listahan', label: 'Kambing at Tupa', sub: 'Listahan at profile ng mga alagang hayop', link: '/animals' },
  { keywords: 'ulat report reports pdf excel csv word json print download estadistika', label: 'Mga Ulat (PDF / Excel / CSV)', sub: 'Mag-download at mag-print ng mga ulat ng bukid', link: '/reports' },
  { keywords: 'benta sales kita presyo buyer resibo pdf', label: 'Benta ng Kambing at Tupa', sub: 'Talaan ng bentahan, kita, at resibo', link: '/sales' },
  { keywords: 'gamot imbentaryo inventory supplies stock bakuna bitamina kagamitan', label: 'Gamot at Gamit (Imbentaryo)', sub: 'Natitirang gamot, bakuna, at supplies', link: '/inventory' },
  { keywords: 'gamutan treatment medicine sakit lagnat purga', label: 'Mga Gamutan', sub: 'Kasaysayan ng ibinigay na gamot sa alaga', link: '/treatments' },
  { keywords: 'bakuna vaccine vaccination booster petsa', label: 'Mga Bakuna', sub: 'Iskedyul ng pagbabakuna at booster', link: '/vaccinations' },
  { keywords: 'pagpaparami breeding buntis pregnant mating supling anak', label: 'Pagpaparami (Breeding)', sub: 'Mating, pagbubuntis, at panganganak', link: '/breeding' },
  { keywords: 'suriiin health scan ai camera kalusugan sakit', label: 'Suriin ang Hayop (AI Scanner)', sub: 'Visual health screening ng kambing at tupa', link: '/health-screening' },
  { keywords: 'camera gate cctv live bilang counting tawid', label: 'Camera sa Gate (Live CCTV)', sub: 'Bilang at pagdaan ng mga hayop sa gate', link: '/livestock-monitoring' },
  { keywords: 'namatay mortality death dahilan', label: 'Mga Namatay na Hayop', sub: 'Talaan at ulat ng pagkamatay', link: '/mortality' },
  { keywords: 'paalala alert alerts notification abiso', label: 'Mga Paalala', sub: 'Mga alerto at notification sa bukid', link: '/daily-alerts' },
  { keywords: 'kasaysayan activity log history audit', label: 'Kasaysayan ng Bukid (Activity Log)', sub: 'Mga ginawang pagbabago sa sistema', link: '/activity-log' },
  { keywords: 'archive naka-archive restore ibalik', label: 'Mga Naka-archive', sub: 'Mga itinagong tala at hayop', link: '/archived-records' },
  { keywords: 'katulong ai chat tanong myai', label: 'Katulong sa Bukid (AI Chat)', sub: 'Magtanong tungkol sa mga hayop at tala', link: '/myai' },
  { keywords: 'setting settings profile password email gmail account', label: 'Aking Profile at Settings', sub: 'I-edit ang pangalan, email, at password', link: '/settings' },
];

function highlightSearchMatch(text: string, rawQuery: string): ReactNode {
  const q = rawQuery.trim();
  if (!q) return text;
  const tokens = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (tokens.length === 0) return text;
  const regex = new RegExp(`(${tokens.join('|')})`, 'ig');
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="search-match-highlight">
        {part}
      </mark>
    ) : (
      part
    ),
  );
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
  sales = [],
  treatmentRecords = [],
  mortalityRecords = [],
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
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSearchIdx, setActiveSearchIdx] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileCoords, setProfileCoords] = useState<{ top: number; left: number; width: number } | null>(null);
  const [notifCoords, setNotifCoords] = useState<{ top: number; left: number; width: number } | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const searchRef       = useRef<HTMLDivElement>(null);
  const mobileSearchRef = useRef<HTMLDivElement>(null);
  const profileRef      = useRef<HTMLDivElement>(null);
  const profileMenuRef  = useRef<HTMLDivElement>(null);
  const notifRef        = useRef<HTMLDivElement>(null);
  const notifMenuRef    = useRef<HTMLDivElement>(null);
  const desktopSearchItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const mobileSearchItemRefs  = useRef<Array<HTMLButtonElement | null>>([]);

  // ── Theme context ─────────────────────────────────────────────────────────
  const { darkMode, toggleTheme } = useTheme();

  // ── Instant Auto-Suggest Search logic ─────────────────────────────────────
  const isAdmin = role === 'super_admin' || role === 'system_admin';
  const profileSettingsRoute = isAdmin ? '/admin/settings' : '/settings';

  const searchResults = useMemo<SearchResult[]>(() => {
    const trimmed = searchQuery.trim();
    const q = trimmed.toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const matchesTokens = (...parts: Array<string | number | null | undefined>) => {
      if (tokens.length === 0) return true;
      const haystack = parts.filter((v) => v !== null && v !== undefined).join(' ').toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    };

    const results: SearchResult[] = [];

    if (isAdmin) {
      const adminQuickTargets: Array<{ keywords: string; type: string; label: string; sub: string; link: string }> = [
        { keywords: 'dashboard overview buod admin stats kpi chart', type: 'Admin Workspace', label: 'Admin Dashboard', sub: 'Kabuuang estadistika ng sistema at buwanang trend', link: '/admin' },
        { keywords: 'user users miyembro bukid farm role account email', type: 'Admin Workspace', label: 'Mga User at Bukid', sub: 'Tingnan ang lahat ng rehistradong user at farm data', link: trimmed ? `/admin/users?q=${encodeURIComponent(trimmed)}` : '/admin/users' },
        { keywords: 'data datos table database weight timbang health scan screening gamot treatment bakuna vaccine inventory camera gate logs activity', type: 'Admin Workspace', label: 'Datos ng Sistema', sub: 'Bilang ng records sa lahat ng database tables at logs', link: trimmed ? `/admin/data?q=${encodeURIComponent(trimmed)}` : '/admin/data' },
        { keywords: 'support contact message mensahe inbox tulong farmer magsasaka', type: 'Admin Workspace', label: 'Mga Mensahe (Support Inbox)', sub: 'Basahin at sagutin ang mga mensahe ng mga magsasaka', link: '/admin/support' },
        { keywords: 'system server security kalusugan status roles hierarchy audit', type: 'Admin Workspace', label: 'Sistema at Seguridad', sub: 'Kalusugan ng server, database, at papel ng bawat role', link: '/admin/system' },
        { keywords: 'setting settings profile password email gmail personal account', type: 'Admin Workspace', label: 'Aking Profile', sub: 'Personal na impormasyon, Email / Gmail, at password', link: '/admin/settings' },
      ];
      adminQuickTargets
        .filter((item) => matchesTokens(item.label, item.sub, item.keywords))
        .forEach((item) => results.push({ type: item.type, label: item.label, sub: item.sub, link: item.link }));
      if (trimmed) {
        results.push({ type: 'Admin Search', label: `Hanapin "${trimmed}" sa Mga User`, sub: 'Buksan ang user & farm filter', link: `/admin/users?q=${encodeURIComponent(trimmed)}` });
        results.push({ type: 'Admin Search', label: `Hanapin "${trimmed}" sa Datos at Logs`, sub: 'Buksan ang system data & activity logs', link: `/admin/data?q=${encodeURIComponent(trimmed)}` });
      }
      return results;
    }

    const activeAnimals = animals.filter(isAnimalActive);

    // Empty query on focus -> Instant popular suggestions & top animals
    if (!trimmed) {
      activeAnimals.slice(0, 4).forEach((a) => {
        results.push({
          type: 'Mga Alagang Hayop',
          label: `${a.eartag_number != null ? `Eartag ${a.eartag_number}` : a.tag_id} — ${a.name}`,
          sub: `${a.species === 'Goat' ? 'Kambing' : 'Tupa'} · ${a.breed || 'Walang lahi'}`,
          link: `/animals/${a.id}`,
        });
      });
      FARMER_PAGE_SUGGESTIONS.slice(0, 5).forEach((page) => {
        results.push({
          type: 'Mabilisang Puntahan',
          label: page.label,
          sub: page.sub,
          link: page.link,
        });
      });
      return results;
    }

    // 1. Matching farm pages / tools
    FARMER_PAGE_SUGGESTIONS
      .filter((page) => matchesTokens(page.label, page.sub, page.keywords))
      .slice(0, 3)
      .forEach((page) => {
        results.push({
          type: 'Mga Pahina',
          label: page.label,
          sub: page.sub,
          link: page.link,
        });
      });

    // 2. Matching animals (prioritize active & exact tag/eartag match)
    const matchingAnimals = [...animals]
      .filter((a) =>
        matchesTokens(
          a.eartag_number,
          a.tag_id,
          a.name,
          a.breed,
          a.species === 'Goat' ? 'Goat Kambing' : 'Sheep Tupa',
          a.sex === 'Female' ? 'Female Babae Inahin' : 'Male Lalaki Barako',
          a.status,
        ),
      )
      .sort((a, b) => {
        const aExact = Number(String(a.eartag_number ?? '') === q || a.tag_id.toLowerCase() === q || a.name.toLowerCase().startsWith(q));
        const bExact = Number(String(b.eartag_number ?? '') === q || b.tag_id.toLowerCase() === q || b.name.toLowerCase().startsWith(q));
        if (aExact !== bExact) return bExact - aExact;
        return Number(isAnimalActive(b)) - Number(isAnimalActive(a));
      });

    matchingAnimals.slice(0, 6).forEach((a) =>
      results.push({
        type: 'Kambing at Tupa',
        label: `${a.eartag_number != null ? `Eartag ${a.eartag_number}` : a.tag_id} — ${a.name}`,
        sub: `${a.species === 'Goat' ? 'Kambing' : 'Tupa'} · ${a.breed || 'Walang lahi'}${!isAnimalActive(a) ? ` · ${a.status}` : ''}`,
        link: `/animals/${a.id}`,
      }),
    );

    // 3. Matching inventory items
    inventory
      .filter((i) => matchesTokens(i.name, i.category, i.unit, i.supplier))
      .slice(0, 4)
      .forEach((i) =>
        results.push({
          type: 'Gamot at Gamit',
          label: i.name,
          sub: `${i.category} · ${i.quantity} ${i.unit}`,
          link: `/inventory?q=${encodeURIComponent(i.name)}`,
        }),
      );

    // 4. Matching vaccinations
    vaccinations
      .filter((v) => {
        const animal = animals.find((a) => a.id === v.animal_id);
        return matchesTokens(v.vaccine_name, v.date_given, v.veterinarian, v.notes, animal?.name, animal?.tag_id);
      })
      .slice(0, 3)
      .forEach((v) => {
        const animal = animals.find((a) => a.id === v.animal_id);
        results.push({
          type: 'Mga Bakuna',
          label: v.vaccine_name,
          sub: animal ? `${animal.name} (${animal.tag_id}) · ${v.date_given}` : v.date_given,
          link: `/vaccinations?q=${encodeURIComponent(v.vaccine_name)}`,
        });
      });

    // 5. Matching treatments
    treatmentRecords
      .filter((t) => {
        const animal = animals.find((a) => a.id === t.animal_id);
        return matchesTokens(t.medicine_name, t.status, t.treatment_notes, animal?.name, animal?.tag_id);
      })
      .slice(0, 3)
      .forEach((t) => {
        const animal = animals.find((a) => a.id === t.animal_id);
        results.push({
          type: 'Mga Gamutan',
          label: t.medicine_name,
          sub: animal ? `${animal.name} · ${t.start_date}` : t.start_date,
          link: `/treatments?q=${encodeURIComponent(t.medicine_name)}`,
        });
      });

    // 6. Matching breeding records
    breedingRecords
      .filter((b) => {
        const female = animals.find((a) => a.id === b.animal_id);
        const male = b.partner_id ? animals.find((a) => a.id === b.partner_id) : undefined;
        const statusWords = b.status === 'Pregnant' ? 'pregnant buntis' : b.status === 'Kidded' ? 'kidded nanganak' : b.status;
        return matchesTokens(statusWords, b.mating_date, female?.name, female?.tag_id, male?.name, male?.tag_id);
      })
      .slice(0, 3)
      .forEach((b) => {
        const animal = animals.find((a) => a.id === b.animal_id);
        results.push({
          type: 'Pagpaparami',
          label: animal ? `${animal.name} (${animal.tag_id})` : 'Breeding record',
          sub: `${b.status} · ${b.mating_date}`,
          link: `/breeding?q=${encodeURIComponent(animal?.name || b.status)}`,
        });
      });

    // 7. Matching sales records
    sales
      .filter((s) => matchesTokens(s.animal_name, s.animal_tag_id, s.buyer_name, s.payment_status, s.sale_date))
      .slice(0, 3)
      .forEach((s) => {
        results.push({
          type: 'Mga Benta',
          label: `${s.animal_name} (${s.animal_tag_id})`,
          sub: `₱${Number(s.selling_price).toLocaleString('en-PH')} · ${s.payment_status}${s.buyer_name ? ` · ${s.buyer_name}` : ''}`,
          link: `/sales?q=${encodeURIComponent(s.animal_name || s.animal_tag_id)}`,
        });
      });

    // 8. Matching mortality records
    mortalityRecords
      .filter((m) => !m.corrected_at)
      .filter((m) => {
        const animal = animals.find((a) => a.id === m.animal_id);
        return matchesTokens(m.cause_of_death, m.cause_details, m.date_of_death, animal?.name, animal?.tag_id);
      })
      .slice(0, 2)
      .forEach((m) => {
        const animal = animals.find((a) => a.id === m.animal_id);
        results.push({
          type: 'Namatay na Hayop',
          label: animal ? `${animal.name} (${animal.tag_id})` : 'Mortality record',
          sub: `${m.cause_of_death} · ${m.date_of_death}`,
          link: `/mortality?q=${encodeURIComponent(animal?.name || m.date_of_death)}`,
        });
      });

    // 9. Always provide direct search actions so Enter or click can filter pages immediately
    if (results.length === 0 || trimmed.length >= 2) {
      results.push({
        type: 'Hanapin sa Talaan',
        label: `Hanapin "${trimmed}" sa Kambing at Tupa`,
        sub: 'Buksan ang listahan at salain ang resulta',
        link: `/animals?q=${encodeURIComponent(trimmed)}`,
      });
      results.push({
        type: 'Hanapin sa Talaan',
        label: `Hanapin "${trimmed}" sa Mga Ulat`,
        sub: 'Salain ang mga ulat ng bukid',
        link: `/reports?q=${encodeURIComponent(trimmed)}`,
      });
    }

    return results;
  }, [searchQuery, isAdmin, animals, inventory, vaccinations, breedingRecords, sales, treatmentRecords, mortalityRecords]);

  useEffect(() => {
    setActiveSearchIdx(0);
    if (searchFocused || searchQuery.trim().length > 0) {
      setSearchOpen(searchResults.length > 0);
    }
  }, [searchQuery, searchFocused, searchResults.length]);

  useEffect(() => {
    if (!searchOpen) return;
    const activeDesktop = desktopSearchItemRefs.current[activeSearchIdx];
    const activeMobile = mobileSearchItemRefs.current[activeSearchIdx];
    const targetEl = activeDesktop && activeDesktop.offsetParent !== null ? activeDesktop : activeMobile;
    targetEl?.scrollIntoView({ block: 'nearest' });
  }, [activeSearchIdx, searchOpen]);

  const handleSelectSearchResult = (res: SearchResult) => {
    navigate(res.link);
    setSearchOpen(false);
    setSearchFocused(false);
    setSearchQuery('');
  };

  const handleSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!searchOpen) setSearchOpen(true);
      if (searchResults.length > 0) {
        setActiveSearchIdx((prev) => (prev + 1) % searchResults.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!searchOpen) setSearchOpen(true);
      if (searchResults.length > 0) {
        setActiveSearchIdx((prev) => (prev - 1 + searchResults.length) % searchResults.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      const target = searchResults[activeSearchIdx] ?? searchResults[0];
      if (target) {
        e.preventDefault();
        handleSelectSearchResult(target);
      } else if (searchQuery.trim()) {
        e.preventDefault();
        navigate(isAdmin ? `/admin/users?q=${encodeURIComponent(searchQuery.trim())}` : `/animals?q=${encodeURIComponent(searchQuery.trim())}`);
        setSearchOpen(false);
        setSearchFocused(false);
      }
      return;
    }
    if (e.key === 'Escape') {
      setSearchOpen(false);
      setSearchFocused(false);
    }
  };

  const computeDropdownCoords = useCallback((anchor: HTMLElement | null, preferredWidth: number) => {
    if (!anchor || typeof window === 'undefined') return null;
    const rect = anchor.getBoundingClientRect();
    const viewportW = window.visualViewport?.width ?? window.innerWidth;
    const width = Math.min(preferredWidth, Math.max(200, viewportW - 16));
    const preferredLeft = rect.right - width;
    const left = Math.max(8, Math.min(preferredLeft, viewportW - width - 8));
    return {
      top: Math.max(8, rect.bottom + 8),
      left,
      width,
    };
  }, []);

  useEffect(() => {
    if (!profileOpen && !notifOpen) return;
    const syncPositions = () => {
      if (profileOpen) setProfileCoords(computeDropdownCoords(profileRef.current, 236));
      if (notifOpen) setNotifCoords(computeDropdownCoords(notifRef.current, 340));
    };
    syncPositions();
    window.addEventListener('resize', syncPositions);
    window.addEventListener('scroll', syncPositions, true);
    window.visualViewport?.addEventListener('resize', syncPositions);
    return () => {
      window.removeEventListener('resize', syncPositions);
      window.removeEventListener('scroll', syncPositions, true);
      window.visualViewport?.removeEventListener('resize', syncPositions);
    };
  }, [profileOpen, notifOpen, computeDropdownCoords]);

  // ── Close dropdowns on outside tap/click or Escape ────────────────────────
  useEffect(() => {
    const pointerHandler = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        searchRef.current && !searchRef.current.contains(target) &&
        (!mobileSearchRef.current || !mobileSearchRef.current.contains(target))
      ) {
        setSearchOpen(false);
        setSearchFocused(false);
      }
      if (
        profileRef.current && !profileRef.current.contains(target) &&
        (!profileMenuRef.current || !profileMenuRef.current.contains(target))
      ) {
        setProfileOpen(false);
      }
      if (
        notifRef.current   && !notifRef.current.contains(target) &&
        (!notifMenuRef.current || !notifMenuRef.current.contains(target))
      ) {
        setNotifOpen(false);
      }
    };
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setSearchFocused(false);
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
    setSearchFocused(false);
    setProfileOpen(false);
    setNotifOpen(false);
  }, [location.pathname, location.search]);

  const handleSignOut = async () => {
    setProfileOpen(false);
    setLogoutConfirmOpen(false);
    setSigningOut(true);
    try {
      await signOut();
      navigate('/login', { replace: true });
    } finally {
      setSigningOut(false);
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

  const renderSearchDropdown = (target: 'desktop' | 'mobile') => {
    if (!searchOpen || searchResults.length === 0) return null;
    let runningIdx = 0;
    const targetRefs = target === 'desktop' ? desktopSearchItemRefs : mobileSearchItemRefs;
    return (
      <div className="search-dropdown" role="listbox" aria-label="Mga mungkahi sa paghahanap">
        {Object.entries(groupedResults).map(([group, items]) => (
          <div key={group} className="search-group">
            <span className="search-group-title">{group}</span>
            {items.map((res) => {
              const itemIdx = runningIdx++;
              const isActive = itemIdx === activeSearchIdx;
              return (
                <button
                  key={`${target}-${group}-${res.link}-${itemIdx}`}
                  ref={(el) => {
                    targetRefs.current[itemIdx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={`search-result-item${isActive ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveSearchIdx(itemIdx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleSelectSearchResult(res);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSelectSearchResult(res);
                  }}
                >
                  <span className="search-res-label">{highlightSearchMatch(res.label, searchQuery)}</span>
                  <span className="search-res-sub">{highlightSearchMatch(res.sub, searchQuery)}</span>
                </button>
              );
            })}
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
              placeholder={isAdmin ? 'Maghanap ng user, bukid, o module ng sistema...' : 'Maghanap ng alaga, tag ID, gamit, o ulat...'}
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchFocused(true);
                setSearchOpen(true);
              }}
              onFocus={() => {
                setSearchFocused(true);
                setSearchOpen(true);
              }}
              onKeyDown={handleSearchKeyDown}
              role="combobox"
              aria-expanded={searchOpen}
              aria-autocomplete="list"
              aria-label="Global search"
              autoComplete="off"
            />
            {searchQuery && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => {
                  setSearchQuery('');
                  setSearchOpen(false);
                  setSearchFocused(false);
                }}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {renderSearchDropdown('desktop')}
        </div>

        {/* ── 4. Actions Section: Language Toggle | Notifications (Farm only) | Profile Pill ── */}
        <div className="actions-section topbar-right">
        <LanguageToggle
          onOpen={() => {
            setProfileOpen(false);
            setNotifOpen(false);
            setSearchOpen(false);
          }}
        />
        {/* Notifications Dropdown (Farm Manager workspace only) */}
        {!isAdmin && <div ref={notifRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className="topbar-icon-btn notif-bell-btn"
            onClick={() => {
              setProfileOpen(false);
              setSearchOpen(false);
              setSearchFocused(false);
              if (document.activeElement instanceof HTMLElement && document.activeElement.tagName === 'INPUT') {
                document.activeElement.blur();
              }
              setNotifOpen((open) => {
                const next = !open;
                if (next) setNotifCoords(computeDropdownCoords(notifRef.current, 340));
                return next;
              });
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

          {notifOpen && typeof document !== 'undefined' && createPortal(
            <div id="notification-dropdown" className="profile-dropdown notif-dropdown"
              ref={notifMenuRef}
              role="dialog"
              aria-label="Mga Paalala"
              style={{
                position: 'fixed',
                top: notifCoords ? notifCoords.top : 68,
                left: notifCoords ? notifCoords.left : 8,
                right: 'auto',
                width: notifCoords ? notifCoords.width : 340,
                marginTop: 0,
                zIndex: 20055,
              }}
            >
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
                        void clearAll();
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
            </div>,
            document.body,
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
              setProfileOpen((open) => {
                const next = !open;
                if (next) setProfileCoords(computeDropdownCoords(profileRef.current, 236));
                return next;
              });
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

          {profileOpen && profileCoords && typeof document !== 'undefined' && createPortal(
            <div
              ref={profileMenuRef}
              className="profile-dropdown"
              role="menu"
              aria-label="User profile menu"
              style={{
                position: 'fixed',
                top: profileCoords.top,
                left: profileCoords.left,
                right: 'auto',
                width: profileCoords.width,
                minWidth: 0,
                zIndex: 20060,
              }}
            >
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
              {isAdmin && (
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
              )}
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
            </div>,
            document.body,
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
          placeholder={isAdmin ? 'Maghanap ng user, bukid, o module ng sistema...' : 'Maghanap ng alaga, tag ID, gamit, o ulat...'}
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setSearchFocused(true);
            setSearchOpen(true);
          }}
          onFocus={() => {
            setSearchFocused(true);
            setSearchOpen(true);
          }}
          onKeyDown={handleSearchKeyDown}
          role="combobox"
          aria-expanded={searchOpen}
          aria-autocomplete="list"
          aria-label="Mobile global search"
          autoComplete="off"
        />
        {searchQuery && (
          <button
            type="button"
            className="search-clear-btn"
            onClick={() => {
              setSearchQuery('');
              setSearchOpen(false);
              setSearchFocused(false);
            }}
            aria-label="Clear search"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {renderSearchDropdown('mobile')}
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
      onCancel={() => setLogoutConfirmOpen(false)}
    />
  </div>
  );
}
