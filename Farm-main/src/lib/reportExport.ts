import { jsPDF } from 'jspdf';

export type ExportFormat = 'pdf';

export interface TabularExportOptions {
  title: string;
  subtitle?: string;
  fileName: string;
  headers: string[];
  rows: Array<Record<string, unknown> | Array<unknown>>;
}

export interface ExportFormatMeta {
  format: ExportFormat;
  label: string;
  extension: string;
  description: string;
}

export const EXPORT_FORMATS: ExportFormatMeta[] = [
  { format: 'pdf', label: 'PDF Document (.pdf)', extension: 'pdf', description: 'Malinis na ulat para basahin o i-print' },
];

export function sanitizeFileBaseName(value: string, fallback = 'alpasfarm-ulat'): string {
  const cleaned = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  return cleaned || fallback;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Oo' : 'Hindi';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function toPdfAscii(value: string): string {
  return value
    .replace(/₱/g, 'PHP ')
    .replace(/[•·]/g, '-')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeTabularMatrix(
  headers: string[],
  rows: Array<Record<string, unknown> | Array<unknown>>,
): string[][] {
  return rows.map((row) => {
    if (Array.isArray(row)) {
      return headers.map((_, idx) => formatCellValue(row[idx]));
    }
    return headers.map((h) => formatCellValue(row[h]));
  });
}

function downloadPdfReport(options: TabularExportOptions, matrix: string[][], baseName: string): void {
  const orientation = options.headers.length >= 6 ? 'landscape' : 'portrait';
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const usableWidth = pageWidth - margin * 2;
  const colCount = Math.max(1, options.headers.length);
  const colWidth = usableWidth / colCount;
  const generatedLabel = toPdfAscii(new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' }));

  const drawHeader = () => {
    doc.setFillColor(23, 107, 53);
    doc.rect(0, 0, pageWidth, 24, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(toPdfAscii(`ALPASFARM - ${options.title}`), margin, 10.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const subtitleText = toPdfAscii(
      `${options.subtitle ? `${options.subtitle} | ` : ''}${matrix.length} talaan | ${generatedLabel}`,
    );
    doc.text(subtitleText, margin, 17.5);
  };

  const drawTableHeader = (startY: number): number => {
    const headerLinesList = options.headers.map((h) =>
      doc.splitTextToSize(toPdfAscii(h), Math.max(12, colWidth - 3)),
    );
    const maxLines = Math.max(1, ...headerLinesList.map((lines) => lines.length));
    const rowHeight = maxLines * 4.2 + 3.5;

    doc.setFillColor(234, 246, 237);
    doc.rect(margin, startY, usableWidth, rowHeight, 'F');
    doc.setDrawColor(186, 222, 198);
    doc.rect(margin, startY, usableWidth, rowHeight, 'S');
    doc.setTextColor(23, 107, 53);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);

    headerLinesList.forEach((lines, idx) => {
      doc.text(lines, margin + idx * colWidth + 1.5, startY + 4.4);
    });

    return startY + rowHeight;
  };

  drawHeader();
  let y = drawTableHeader(29);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);

  matrix.forEach((rowCells, rowIdx) => {
    const wrappedCells = rowCells.map((cell) =>
      doc.splitTextToSize(toPdfAscii(cell) || '-', Math.max(12, colWidth - 3)),
    );
    const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
    const rowHeight = Math.max(6.8, maxLines * 3.9 + 2.8);

    if (y + rowHeight > pageHeight - 14) {
      doc.addPage();
      drawHeader();
      y = drawTableHeader(29);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
    }

    if (rowIdx % 2 === 1) {
      doc.setFillColor(248, 251, 249);
      doc.rect(margin, y, usableWidth, rowHeight, 'F');
    }
    doc.setDrawColor(226, 235, 229);
    doc.rect(margin, y, usableWidth, rowHeight, 'S');
    doc.setTextColor(24, 52, 36);

    wrappedCells.forEach((lines, colIdx) => {
      doc.text(lines, margin + colIdx * colWidth + 1.5, y + 4.1);
    });

    y += rowHeight;
  });

  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 107);
    doc.text(
      `ALPASFARM Smart Livestock Management | Pahina ${page} ng ${totalPages}`,
      pageWidth / 2,
      pageHeight - 6,
      { align: 'center' },
    );
  }

  doc.save(`${baseName}.pdf`);
}

export function downloadTabularExport(_format: ExportFormat, options: TabularExportOptions): number {
  const baseName = sanitizeFileBaseName(options.fileName);
  const matrix = normalizeTabularMatrix(options.headers, options.rows);
  downloadPdfReport(options, matrix, baseName);
  return matrix.length;
}

export function downloadPdfTabularExport(options: TabularExportOptions): number {
  return downloadTabularExport('pdf', options);
}
