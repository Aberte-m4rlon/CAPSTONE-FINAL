import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { LANGUAGE_OPTIONS, type AppLanguage } from '../../lib/i18n';

export interface LanguageToggleProps {
  compact?: boolean;
  onOpen?: () => void;
}

export function LanguageToggle({ compact = false, onOpen }: LanguageToggleProps) {
  const { language, setLanguage } = useLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const activeOption = LANGUAGE_OPTIONS.find((opt) => opt.code === language) ?? LANGUAGE_OPTIONS[0];

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const handleSelect = (code: AppLanguage) => {
    setLanguage(code);
    setMenuOpen(false);
  };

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
          type="button"
          className="lang-toggle-pill-btn"
          onClick={() => {
            if (!menuOpen) onOpen?.();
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

        {menuOpen && (
          <div className="lang-toggle-dropdown" role="menu" aria-label="Select language">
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
          </div>
        )}
      </div>
    </div>
  );
}
