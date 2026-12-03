import React, { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronRight, UserCircle2, X } from 'lucide-react';
import { getNavItemsForRole } from './navigationConfig';

export interface MoreMenuSheetProps {
  isOpen: boolean;
  onClose: () => void;
  role: string | null;
  getBadge: (to: string) => number;
  onOpenSupport?: () => void;
}

const PRIMARY_DESTINATIONS = new Set([
  '/dashboard',
  '/super-admin',
  '/animals',
  '/livestock-monitoring',
  '/health-screening',
]);

const DESCRIPTIONS: Record<string, string> = {
  '/admin': 'Pangkalahatang buod at estadistika ng sistema',
  '/admin/users': 'Mga rehistradong user, bukid, at pamamahala ng role',
  '/admin/data': 'Kabuuang bilang ng datos sa lahat ng module',
  '/admin/system': 'Kalusugan ng server, seguridad, at antas ng tungkulin',
  '/admin/settings': 'Profile, password, at tema ng admin account',
  '/mortality': 'Kasaysayan ng mga namatay na kambing at tupa',
  '/livestock-monitoring': 'Bilangin ang mga hayop na dumadaan sa gate',
  '/health-screening': 'AI health scan para sa kambing o tupa',
  '/daily-alerts': 'Mga alerto at paalala sa bukid',
  '/inventory': 'Gamot, bakuna, at iba pang gamit',
  '/breeding': 'Pagbubuntis at panganganak',
  '/vaccinations': 'Mga bakuna at petsa ng susunod na turok',
  '/treatments': 'Mga gamot na naibigay sa mga alaga',
  '/sales': 'Mga naibenta at kinita',
  '/reports': 'Mga buod ng tala sa bukid',
  '/myai': 'Magtanong tungkol sa bukid',
  '/activity-log': 'Mga pagbabagong ginawa sa talaan',
  '/settings': 'Account at detalye ng bukid',
  '/archived-records': 'Tingnan o ibalik ang mga itinagong tala',
};

export function MoreMenuSheet({ isOpen, onClose, role, getBadge, onOpenSupport }: MoreMenuSheetProps) {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prevOverflow; };
  }, [isOpen]);

  if (!isOpen) return null;

  const isAdmin = role === 'super_admin' || role === 'system_admin';
  const menuItems = getNavItemsForRole(role).filter((item) =>
    isAdmin ? !['/admin', '/admin/users', '/admin/data', '/admin/system'].includes(item.to) : !PRIMARY_DESTINATIONS.has(item.to),
  );
  const handleSelect = (to: string) => {
    onClose();
    navigate(to);
  };

  return (
    <div className="bottom-sheet-overlay" onClick={onClose} role="presentation">
      <section
        className="bottom-sheet-panel more-menu-panel"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Iba pang bahagi ng ALPASFARM"
      >
        <div className="bottom-sheet-handle" onClick={onClose} aria-hidden="true" />
        <div className="bottom-sheet-header">
          <div>
            <h2 className="bottom-sheet-title">Iba Pa</h2>
            <p className="bottom-sheet-subtitle">{isAdmin ? 'Mga module at setting ng admin' : 'Mga module at setting ng bukid'}</p>
          </div>
          <button type="button" className="bottom-sheet-close-btn" onClick={onClose} aria-label="Isara ang menu">
            <X size={20} />
          </button>
        </div>

        <div className="more-menu-list">
          {menuItems.map((item) => {
            const badge = item.badgeKey ? getBadge(item.to) : 0;
            const isActive = location.pathname === item.to || location.pathname.startsWith(`${item.to}/`);
            return (
              <button
                key={item.to}
                type="button"
                className={`more-menu-item ${isActive ? 'active' : ''}`}
                onClick={() => handleSelect(item.to)}
              >
                <div className="more-menu-icon-box">{item.icon}</div>
                <div className="more-menu-info">
                  <div className="more-menu-title-row">
                    <span className="more-menu-item-title">{item.label}</span>
                    {badge > 0 && <span className="more-menu-badge" aria-hidden="true">{badge}</span>}
                  </div>
                  <span className="more-menu-item-desc">{DESCRIPTIONS[item.to] ?? item.label}</span>
                </div>
                <ChevronRight size={18} className="more-menu-chevron" />
              </button>
            );
          })}
          {!isAdmin && onOpenSupport && (
            <button
              type="button"
              className="more-menu-item"
              onClick={() => {
                onClose();
                onOpenSupport();
              }}
            >
              <div className="more-menu-icon-box"><UserCircle2 size={20} strokeWidth={2.2} /></div>
              <div className="more-menu-info">
                <div className="more-menu-title-row">
                  <span className="more-menu-item-title">Makipag-ugnay sa Admin</span>
                </div>
                <span className="more-menu-item-desc">Tulong sa account, password, at suporta</span>
              </div>
              <ChevronRight size={18} className="more-menu-chevron" />
            </button>
          )}
        </div>

        <div className="bottom-sheet-footer">
          <button type="button" className="bottom-sheet-cancel-btn" onClick={onClose}>Isara</button>
        </div>
      </section>
    </div>
  );
}
