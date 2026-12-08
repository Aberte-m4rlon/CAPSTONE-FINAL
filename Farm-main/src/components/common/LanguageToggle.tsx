import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Globe } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { LANGUAGE_OPTIONS, type AppLanguage } from '../../lib/i18n';

export interface LanguageToggleProps {
  compact?: boolean;
  onOpen?: () => void;
}

interface DropdownCoords {
  top: number;
  left: number;
  width: number;
}

export function LanguageToggle({ compact = false, onOpen }: LanguageToggleProps) {
  const { language, setLanguage } = useLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  const [coords, setCoords] = useState<DropdownCoords | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const activeOption = LANGUAGE_OPTIONS.find((opt) => opt.code === language) ?? LANGUAGE_OPTIONS[0];

  const updateCoords = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const viewportW = window.visualViewport?.width ?? window.innerWidth;
    const width = 166;
    const preferredLeft = rect.right - width;
    const left = Math.max(8, Math.min(preferredLeft, viewportW - width - 8));
    setCoords({
      top: Math.max(8, rect.bottom + 8),
      left,
      width,
    });
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    updateCoords();

    const handleReposition = () => updateCoords();
    const handleClickOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setMenuOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };

    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    window.visualViewport?.addEventListener('resize', handleReposition);
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      window.visualViewport?.removeEventListener('resize', handleReposition);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen, updateCoords]);

  const handleSelect = (code: AppLanguage) => {
    setLanguage(code);
    setMenuOpen(false);
  };

  const portaledDropdown =
    menuOpen && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            className="lang-toggle-dropdown"
            role="menu"
            aria-label="Select language"
            data-no-translate="true"
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              zIndex: 20060,
            }}
          >
            {LANGUAGE_OPTIONS.map((opt) => {
              const active = language === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={`lang-toggle-menu-item${active ? ' is-active' : ''}`}
                  onClick={() => handleSelect(opt.code)}
                >
                  <span className="lang-toggle-menu-badge">{opt.shortLabel}</span>
                  <span className="lang-toggle-menu-label">{opt.label}</span>
                  {active && <Check size={14} className="lang-toggle-menu-check" aria-hidden="true" />}
                </button>
              );
            })}
          </div>,
          document.body,
        )
      : null;

  return (
    <div
      ref={containerRef}
      className={`lang-toggle-root${compact ? ' is-compact-only' : ''}`}
      data-no-translate="true"
    >
      {/* Desktop segmented toggle (TL | EN | BIS) */}
      {!compact && (
        <div
          className="lang-toggle-segmented"
          role="group"
          aria-label="Language switcher (Tagalog, English, Bisaya)"
        >
          <Globe size={14} className="lang-toggle-globe" aria-hidden="true" />
          {LANGUAGE_OPTIONS.map((opt) => {
            const active = language === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                className={`lang-toggle-seg-btn${active ? ' is-active' : ''}`}
                onClick={() => handleSelect(opt.code)}
                aria-pressed={active}
                title={opt.label}
              >
                {opt.shortLabel}
              </button>
            );
          })}
        </div>
      )}

      {/* Mobile / compact dropdown pill (🌐 TL ▾) */}
      <div className="lang-toggle-compact-wrap">
        <button
          ref={triggerRef}
          type="button"
          className="lang-toggle-pill-btn"
          onClick={() => {
            if (!menuOpen) {
              onOpen?.();
              updateCoords();
            }
            setMenuOpen((prev) => !prev);
          }}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`Language: ${activeOption.label}`}
          title={`Language: ${activeOption.label}`}
        >
          <Globe size={15} aria-hidden="true" />
          <span className="lang-toggle-pill-code">{activeOption.shortLabel}</span>
          <ChevronDown
            size={13}
            aria-hidden="true"
            style={{
              transform: menuOpen ? 'rotate(180deg)' : 'none',
              transition: 'transform 0.16s ease',
            }}
          />
        </button>

        {portaledDropdown}
      </div>
    </div>
  );
}
