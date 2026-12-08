import { Download } from 'lucide-react';
import {
  downloadTabularExport,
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

export function ExportMenuButton({
  getExportData,
  disabled = false,
  label = 'I-download PDF',
  size = 'md',
  buttonClassName = '',
  title = 'I-download bilang PDF (.pdf)',
  align: _align = 'right',
}: ExportMenuButtonProps) {
  const { toast } = useToast();

  const handleDownloadPdf = () => {
    if (disabled) return;
    const data = getExportData();
    if (!data || data.rows.length === 0) {
      toast('Walang datos na maaaring i-download.', 'warning');
      return;
    }
    const count = downloadTabularExport('pdf', data);
    toast(`Na-download ang ${count} talaan bilang PDF (.pdf).`, 'success');
  };

  const baseTriggerClass = buttonClassName
    ? buttonClassName
    : `alpas-btn alpas-btn-secondary ${size === 'sm' ? 'alpas-btn-sm' : 'alpas-btn-md'}`;

  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      className={`${baseTriggerClass} alpas-export-trigger`.trim()}
      onClick={handleDownloadPdf}
    >
      <Download size={14} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}
