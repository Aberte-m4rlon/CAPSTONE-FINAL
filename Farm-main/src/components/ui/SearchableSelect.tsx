import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface SearchableSelectOption {
  label: string;
  value: string | number;
  disabled?: boolean;
  searchText?: string;
  description?: string;
  groupLabel?: string;
}

interface NormalizedOption {
  value: string;
  label: string;
  disabled: boolean;
  searchText: string;
  description?: string;
  groupLabel?: string;
}

interface FloatingMenuLayout {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

export interface SearchableSelectProps {
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  onChange?: (event: ChangeEvent<HTMLSelectElement>) => void;
  onValueChange?: (value: string) => void;
  options?: SearchableSelectOption[];
  children?: ReactNode;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  searchable?: boolean;
  allowClear?: boolean;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
  className?: string;
  style?: CSSProperties;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

function flattenReactText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flattenReactText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return flattenReactText(node.props?.children);
  }
  return '';
}

function collectOptionsFromChildren(
  children: ReactNode,
  groupLabel?: string,
  acc: NormalizedOption[] = [],
): NormalizedOption[] {
  Children.forEach(children, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return;

    if (child.type === Fragment) {
      collectOptionsFromChildren(child.props.children as ReactNode, groupLabel, acc);
      return;
    }

    if (child.type === 'optgroup') {
      const nextGroup = typeof child.props.label === 'string' ? child.props.label : groupLabel;
      collectOptionsFromChildren(child.props.children as ReactNode, nextGroup, acc);
      return;
    }

    if (child.type === 'option') {
      const label = flattenReactText(child.props.children as ReactNode).trim();
      const rawValue = child.props.value !== undefined ? String(child.props.value) : label;
      const customSearch = typeof child.props['data-search'] === 'string' ? child.props['data-search'] : undefined;
      acc.push({
        value: rawValue,
        label: label || rawValue,
        disabled: Boolean(child.props.disabled),
        searchText: [label, rawValue, customSearch, groupLabel].filter(Boolean).join(' ').toLowerCase(),
        groupLabel,
      });
    }
  });
  return acc;
}

export function extractSelectOptions(
  options?: SearchableSelectOption[],
  children?: ReactNode,
): NormalizedOption[] {
  if (Array.isArray(options)) {
    return options.map((opt) => {
      const value = String(opt.value ?? '');
      const label = String(opt.label ?? value);
      return {
        value,
        label,
        disabled: Boolean(opt.disabled),
        searchText: [label, value, opt.searchText, opt.description, opt.groupLabel]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
        description: opt.description,
        groupLabel: opt.groupLabel,
      };
    });
  }
  return collectOptionsFromChildren(children);
}

function createSyntheticSelectChangeEvent(value: string, name?: string): ChangeEvent<HTMLSelectElement> {
  const target = { value, name: name ?? '' };
  return {
    target,
    currentTarget: target,
  } as unknown as ChangeEvent<HTMLSelectElement>;
}

export function SearchableSelect({
  value,
  defaultValue,
  onChange,
  onValueChange,
  options,
  children,
  placeholder = '-- Pumili --',
  searchPlaceholder = 'Maghanap ng pangalan, ID, o opsyon...',
  emptyMessage = 'Walang nahanap na tugma.',
  searchable = true,
  allowClear,
  disabled = false,
  required = false,
  id,
  name,
  className = '',
  style,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: SearchableSelectProps) {
  const isControlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState<string>(() => {
    if (defaultValue === undefined || defaultValue === null) return '';
    return Array.isArray(defaultValue) ? String(defaultValue[0] ?? '') : String(defaultValue);
  });

  const currentValue = isControlled
    ? value === null || value === undefined
      ? ''
      : Array.isArray(value)
        ? String(value[0] ?? '')
        : String(value)
    : uncontrolledValue;

  const normalizedOptions = useMemo(
    () => extractSelectOptions(options, children),
    [options, children],
  );

  const selectedOption = useMemo(
    () => normalizedOptions.find((opt) => opt.value === currentValue) ?? null,
    [normalizedOptions, currentValue],
  );

  const hasEmptyOption = useMemo(
    () => normalizedOptions.some((opt) => opt.value === '' && !opt.disabled),
    [normalizedOptions],
  );

  const canClear = !disabled && Boolean(allowClear ?? hasEmptyOption) && currentValue !== '';

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuLayout, setMenuLayout] = useState<FloatingMenuLayout | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const filteredOptions = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return normalizedOptions;
    return normalizedOptions.filter((opt) =>
      tokens.every((token) => opt.searchText.includes(token)),
    );
  }, [normalizedOptions, query]);

  const updateMenuLayout = useCallback(() => {
    const anchor = triggerRef.current ?? containerRef.current;
    if (!anchor || typeof window === 'undefined') return;

    const rect = anchor.getBoundingClientRect();
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const width = Math.min(Math.max(rect.width, 240), Math.max(200, viewportWidth - 16));
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
    const spaceBelow = viewportHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < 210 && spaceAbove > spaceBelow;

    if (openUpward) {
      setMenuLayout({
        bottom: Math.max(8, window.innerHeight - rect.top + 6),
        left,
        width,
        maxHeight: Math.min(340, Math.max(150, spaceAbove)),
      });
      return;
    }

    setMenuLayout({
      top: Math.max(8, rect.bottom + 6),
      left,
      width,
      maxHeight: Math.min(340, Math.max(150, spaceBelow)),
    });
  }, []);

  const commitValue = useCallback(
    (nextValue: string) => {
      if (!isControlled) {
        setUncontrolledValue(nextValue);
      }
      onValueChange?.(nextValue);
      onChange?.(createSyntheticSelectChangeEvent(nextValue, name));
      setOpen(false);
      setQuery('');
      requestAnimationFrame(() => {
        triggerRef.current?.focus({ preventScroll: true });
      });
    },
    [isControlled, name, onChange, onValueChange],
  );

  // Sync highlighted option index when opening or filtering
  useEffect(() => {
    if (!open) return;
    const selectedIdx = filteredOptions.findIndex((opt) => opt.value === currentValue && !opt.disabled);
    if (selectedIdx >= 0) {
      setActiveIndex(selectedIdx);
      return;
    }
    const firstEnabledIdx = filteredOptions.findIndex((opt) => !opt.disabled);
    setActiveIndex(firstEnabledIdx);
  }, [open, filteredOptions, currentValue]);

  // Reposition on scroll/resize/virtual keyboard + capture Escape before parent Modals
  useEffect(() => {
    if (!open) return;
    updateMenuLayout();

    const handleReposition = () => updateMenuLayout();
    const handleKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setOpen(false);
        setQuery('');
        triggerRef.current?.focus({ preventScroll: true });
      }
    };

    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    window.visualViewport?.addEventListener('resize', handleReposition);
    window.visualViewport?.addEventListener('scroll', handleReposition);
    window.addEventListener('keydown', handleKeyDownCapture, true);

    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
      window.visualViewport?.removeEventListener('resize', handleReposition);
      window.visualViewport?.removeEventListener('scroll', handleReposition);
      window.removeEventListener('keydown', handleKeyDownCapture, true);
    };
  }, [open, updateMenuLayout]);

  // Focus search bar when opening
  useEffect(() => {
    if (!open || !searchable) return;
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [open, searchable]);

  // Close when clicking/tapping outside trigger and portaled menu
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
      setQuery('');
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [open]);

  // Keep active option visible during keyboard navigation
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const moveHighlight = (delta: 1 | -1) => {
    if (filteredOptions.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < filteredOptions.length; step++) {
      next = (next + delta + filteredOptions.length) % filteredOptions.length;
      if (!filteredOptions[next]?.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleMenuKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveHighlight(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveHighlight(-1);
    } else if (e.key === 'Enter') {
      const candidate = filteredOptions[activeIndex];
      if (candidate && !candidate.disabled) {
        e.preventDefault();
        e.stopPropagation();
        commitValue(candidate.value);
      }
    }
  };

  const handleTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setQuery('');
        setOpen(true);
      } else {
        moveHighlight(e.key === 'ArrowDown' ? 1 : -1);
      }
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (!open) {
        e.preventDefault();
        setQuery('');
        setOpen(true);
      }
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      setQuery(e.key);
      setOpen(true);
    }
  };

  const displayLabel = selectedOption ? selectedOption.label : placeholder;
  const isPlaceholderShown = !selectedOption || selectedOption.value === '';

  const dropdownMenu =
    open && menuLayout && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            className="alpas-select-menu"
            role="listbox"
            aria-label={ariaLabel || 'Mga opsyon'}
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
            }}
          >
            {searchable && (
              <div className="alpas-select-search-wrap">
                <Search size={14} className="alpas-select-search-icon" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="search"
                  className="alpas-select-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={handleMenuKeyDown}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                />
                {query && (
                  <button
                    type="button"
                    className="alpas-select-search-clear"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setQuery('');
                      searchInputRef.current?.focus({ preventScroll: true });
                    }}
                    aria-label="I-clear ang paghahanap"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )}

            <div className="alpas-select-options">
              {filteredOptions.length === 0 ? (
                <div className="alpas-select-empty">{emptyMessage}</div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === currentValue;
                  const isHighlighted = idx === activeIndex && !opt.disabled;
                  return (
                    <button
                      key={`${opt.value}-${idx}`}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      disabled={opt.disabled}
                      aria-selected={isSelected}
                      className={`alpas-select-option${isSelected ? ' is-selected' : ''}${isHighlighted ? ' is-highlighted' : ''}${opt.disabled ? ' is-disabled' : ''}`}
                      onMouseEnter={() => {
                        if (!opt.disabled) setActiveIndex(idx);
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!opt.disabled) commitValue(opt.value);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!opt.disabled) commitValue(opt.value);
                      }}
                    >
                      <span className="alpas-select-option-text">
                        <span>{opt.label}</span>
                        {opt.description && <small>{opt.description}</small>}
                      </span>
                      {isSelected && <Check size={15} className="alpas-select-option-check" aria-hidden="true" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={containerRef} className="alpas-select-root" style={{ position: 'relative', width: '100%' }}>
      {name && <input type="hidden" name={name} value={currentValue} />}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-required={required}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (open) {
            setOpen(false);
            setQuery('');
          } else {
            setQuery('');
            setOpen(true);
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`alpas-select alpas-select-trigger ${className}`}
        style={{
          width: '100%',
          minHeight: '42px',
          padding: canClear ? '8px 58px 8px 14px' : '8px 36px 8px 14px',
          fontSize: '13.5px',
          fontFamily: 'inherit',
          textAlign: 'left',
          display: 'flex',
          alignItems: 'center',
          borderRadius: '14px',
          boxShadow: 'var(--neu-shadow-sm)',
          outline: 'none',
          opacity: disabled ? 0.75 : 1,
          cursor: disabled ? 'not-allowed' : 'pointer',
          ...style,
        }}
      >
        <span
          className={`alpas-select-value${isPlaceholderShown ? ' is-placeholder' : ''}`}
          style={{
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {displayLabel}
        </span>
      </button>

      <span className="alpas-select-actions">
        {canClear && (
          <button
            type="button"
            tabIndex={-1}
            className="alpas-select-clear-btn"
            aria-label="I-clear ang napili"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              commitValue('');
            }}
          >
            <X size={13} />
          </button>
        )}
        <span
          className="alpas-select-chevron"
          style={{
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.16s ease',
          }}
        >
          <ChevronDown size={15} />
        </span>
      </span>

      {dropdownMenu}
    </div>
  );
}
