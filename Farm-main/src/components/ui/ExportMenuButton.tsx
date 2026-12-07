import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Download, FileCode, FileSpreadsheet, FileText } from 'lucide-react';
import {
  downloadTabularExport,
  EXPORT_FORMATS,
  type ExportFormat,
  type TabularExportOptions,
} from '../../lib/reportExport';
import { useToast } from './Toast';

export interface ExportMenuButtonProps {
  getExportData: () => TabularExportOptions | null;
  disabled?: boolean;
  label?: string;
  size?: 'sm' | 'md';
  buttonClassName?: string;
  title?: string;
  align?: 'left' | 'right';
}

interface MenuLayout {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
}

function getFormatIcon(format: ExportFormat) {
  switch (format) {
    case 'pdf':
      return <FileText size={16} color="#DC2626" />;
    case 'excel':
    case 'csv':
      return <FileSpreadsheet size={16} color="#16813F" />;
    case 'doc':
      return <FileText size={16} color="#2563EB" />;
    case 'json':
    default:
      return <FileCode size={16} color="#7C3AED" />;
  }
}

export function ExportMenuButton({
  getExportData,
  disabled = false,
  label = 'I-download',
  size = 'md',
  buttonClassName = '',
  title = 'Pumili ng format na ida-download (PDF, Excel, CSV, Word, JSON)',
  align = 'right',
}: ExportMenuButtonProps) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState<MenuLayout | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updateLayout = useCallback(() => {
    const anchor = triggerRef.current;
    if (!anchor || typeof window === 'undefined') return;
    const rect = anchor.getBoundingClientRect();
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const width = Math.min(268, Math.max(220, viewportWidth - 16));
    const preferredLeft = align === 'right' ? rect.right - width : rect.left;
    const left = Math.max(8, Math.min(preferredLeft, viewportWidth - width - 8));
    const spaceBelow = viewportHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;

    if (spaceBelow < 260 && spaceAbove > spaceBelow) {
      setLayout({ bottom: Math.max(8, window.innerHeight - rect.top + 6), left, width });
      return;
    }

    setLayout({ top: Math.max(8, rect.bottom + 6), left, width });
  }, [align]);

  useEffect(() => {
    if (!open) return;
    updateLayout();

    const handleReposition = () => updateLayout();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    window.visualViewport?.addEventListener('resize', handleReposition);
    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside, { passive: true });

    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
      window.visualViewport?.removeEventListener('resize', handleReposition);
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [open, updateLayout]);

  const handleSelectFormat = (format: ExportFormat, formatLabel: string) => {
    setOpen(false);
    const data = getExportData();
    if (!data || data.rows.length === 0) {
      toast('Walang datos na maaaring i-download.', 'warning');
      return;
    }
    const count = downloadTabularExport(format, data);
    toast(`Na-download ang ${count} talaan bilang ${formatLabel}.`, 'success');
  };

  const menu =
    open && layout && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            className="alpas-export-menu"
            role="menu"
            aria-label="Pumili ng format ng file"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: layout.top,
              bottom: layout.bottom,
              left: layout.left,
              width: layout.width,
              zIndex: 20050,
            }}
          >
            <div className="alpas-export-menu-head">I-download bilang File</div>
            {EXPORT_FORMATS.map((item) => (
              <button
                key={item.format}
                type="button"
                role="menuitem"
                className="alpas-export-menu-item"
                onClick={() => handleSelectFormat(item.format, item.label)}
              >
                <span className="alpas-export-menu-icon">{getFormatIcon(item.format)}</span>
                <span className="alpas-export-menu-text">
                  <strong>{item.label}</strong>
                  <small>{item.description}</small>
                </span>
              </button>
            ))}
          </div>,
          document.body,
        )
      : null;

  const baseTriggerClass = buttonClassName
    ? buttonClassName
    : `alpas-btn alpas-btn-secondary ${size === 'sm' ? 'alpas-btn-sm' : 'alpas-btn-md'}`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        title={title}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`${baseTriggerClass} alpas-export-trigger`.trim()}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
      >
        <Download size={14} aria-hidden="true" />
        <span>{label}</span>
        <ChevronDown
          size={13}
          aria-hidden="true"
          style={{
            transform: open ? 'rotate(180deg)' : 'none',
            transition: 'transform 0.16s ease',
          }}
        />
      </button>
      {menu}
    </>
  );
}
