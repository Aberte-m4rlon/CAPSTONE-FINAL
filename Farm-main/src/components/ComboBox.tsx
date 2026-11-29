import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, X } from 'lucide-react';

interface ComboBoxProps {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
}

interface FloatingMenuLayout {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

/**
 * ComboBox — type-to-filter dropdown with free-text fallback.
 * Portaled to document.body so parent modals and cards never clip options.
 */
export function ComboBox({ value, onChange, options, placeholder = 'Search or type...', className = '', disabled = false, id }: ComboBoxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [menuLayout, setMenuLayout] = useState<FloatingMenuLayout | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const suppressNextFocusOpenRef = useRef(false);

  // Filtered options based on query
  const filtered = query.trim()
    ? options.filter((o) => o.toLowerCase().includes(query.toLowerCase()))
    : options;

  const updateMenuLayout = useCallback(() => {
    const anchor = inputRef.current ?? containerRef.current;
    if (!anchor || typeof window === 'undefined') return;
    const rect = anchor.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(Math.max(rect.width, 220), Math.max(180, viewportWidth - 16));
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
    const spaceBelow = viewportHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;

    if (openUpward) {
      setMenuLayout({
        bottom: Math.max(8, viewportHeight - rect.top + 6),
        left,
        width,
        maxHeight: Math.min(260, Math.max(120, spaceAbove)),
      });
      return;
    }

    setMenuLayout({
      top: Math.max(8, rect.bottom + 6),
      left,
      width,
      maxHeight: Math.min(260, Math.max(120, spaceBelow)),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updateMenuLayout();
    const handleReposition = () => updateMenuLayout();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, updateMenuLayout]);

  // Close on outside click or touch (respecting portaled menuRef)
  useEffect(() => {
    const handler = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
      setQuery('');
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('touchstart', handler, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('touchstart', handler);
    };
  }, []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target.value);
    onChange(e.target.value); // allow free-text
    setOpen(true);
  };

  const handleSelect = (option: string) => {
    onChange(option);
    setQuery('');
    setOpen(false);
  };

  const handleClear = () => {
    onChange('');
    setQuery('');
    inputRef.current?.focus();
  };

  const handleFocus = () => {
    if (suppressNextFocusOpenRef.current) {
      suppressNextFocusOpenRef.current = false;
      return;
    }
    setQuery('');
    setOpen(true);
  };

  const handleToggleClick = () => {
    if (disabled) return;
    if (open) {
      suppressNextFocusOpenRef.current = true;
      setOpen(false);
      setQuery('');
      return;
    }
    setQuery('');
    setOpen(true);
    inputRef.current?.focus();
  };

  const displayValue = open ? query : value;

  const dropdownMenu = open && menuLayout && typeof document !== 'undefined'
    ? createPortal(
      <div
        ref={menuRef}
        role="listbox"
        className="combobox-portal-menu"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'fixed',
          top: menuLayout.top,
          bottom: menuLayout.bottom,
          left: menuLayout.left,
          width: menuLayout.width,
          maxHeight: menuLayout.maxHeight,
          zIndex: 20050,
          background: 'var(--neu-surface-raised, var(--color-surface-solid, #ffffff))',
          color: 'var(--alpafarm-text, #123B26)',
          border: '1px solid var(--neu-border-subtle, var(--color-border, #D1DDD6))',
          borderRadius: 16,
          boxShadow: 'var(--neu-shadow-raised, 0 16px 40px rgba(0, 0, 0, 0.28))',
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          padding: 6,
          display: 'flex',
          flexDirection: 'column',
          gap: 3,
          boxSizing: 'border-box',
        }}
      >
        {filtered.length === 0 ? (
          <div style={{ padding: '10px 14px', fontSize: 13, color: 'var(--alpafarm-text-secondary, #78877F)' }}>
            Walang tugma — magpatuloy sa pag-type para gamitin ang "{query || value}"
          </div>
        ) : (
          filtered.map((option) => (
            <button
              key={option}
              type="button"
              role="option"
              aria-selected={option === value}
              onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); handleSelect(option); }}
              onClick={(e) => { e.stopPropagation(); handleSelect(option); }}
              style={{
                display: 'block', width: '100%', textAlign: 'left',
                padding: '9px 12px', cursor: 'pointer', fontSize: 13.5,
                color: option === value ? 'var(--alpafarm-primary-strong, #176B35)' : 'var(--alpafarm-text, #123B26)',
                fontWeight: option === value ? 700 : 500,
                background: option === value ? 'var(--alpafarm-success-soft, #EAF6ED)' : 'transparent',
                border: 'none', borderRadius: 10, transition: 'background 0.14s ease',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--alpafarm-primary-soft, rgba(35, 139, 69, 0.14))')}
              onMouseLeave={(e) => (e.currentTarget.style.background = option === value ? 'var(--alpafarm-success-soft, #EAF6ED)' : 'transparent')}
            >
              {option}
            </button>
          ))
        )}
      </div>,
      document.body,
    )
    : null;

  return (
    <div ref={containerRef} style={{ position: 'relative', width: '100%' }}>
      <div style={{ position: 'relative' }}>
        <input
          ref={inputRef}
          id={id}
          className={`form-input ${className}`}
          style={{ paddingRight: 56 }}
          value={displayValue}
          onChange={handleInputChange}
          onFocus={handleFocus}
          onClick={() => { if (!disabled && !open) { setQuery(''); setOpen(true); } }}
          placeholder={placeholder}
          disabled={disabled}
          autoComplete="off"
        />
        <div style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', gap: 2 }}>
          {value && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center' }}
              tabIndex={-1}
              aria-label="Clear"
            >
              <X size={12} />
            </button>
          )}
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); }}
            onClick={handleToggleClick}
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center' }}
            tabIndex={-1}
            aria-label="Toggle dropdown"
            aria-expanded={open}
            disabled={disabled}
          >
            <ChevronDown size={14} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }} />
          </button>
        </div>
      </div>

      {dropdownMenu}
    </div>
  );
}
