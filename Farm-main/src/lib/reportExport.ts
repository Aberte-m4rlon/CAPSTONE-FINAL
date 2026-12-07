import { jsPDF } from 'jspdf';

export type ExportFormat = 'pdf' | 'excel' | 'csv' | 'doc' | 'json';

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
  { format: 'excel', label: 'Excel Spreadsheet (.xls)', extension: 'xls', description: 'Buksan sa Microsoft Excel o Sheets' },
  { format: 'csv', label: 'CSV File (.csv)', extension: 'csv', description: 'Karaniwang talaan na hiwalay ng kuwit' },
  { format: 'doc', label: 'Word Document (.doc)', extension: 'doc', description: 'Maaring i-edit sa Microsoft Word o Docs' },
  { format: 'json', label: 'JSON Data (.json)', extension: 'json', description: 'Nakabalangkas na datos para sa backup' },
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

function csvCell(value: string): string {
  const safe = /^[=+@\-]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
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

function triggerBlobDownload(blob: Blob, fullFileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fullFileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function buildTabularHtmlDocument(
  options: TabularExportOptions,
  kind: 'excel' | 'doc',
  matrix: string[][],
): string {
  const generatedLabel = new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' });
  const headerCells = options.headers
    .map(
      (h) =>
        `<th style="background:#176B35;color:#FFFFFF;font-weight:700;padding:8px 10px;border:1px solid #C6DDD0;text-align:left;font-size:12px;">${escapeHtml(h)}</th>`,
    )
    .join('');

  const bodyRows = matrix
    .map((cells, rowIdx) => {
      const bg = rowIdx % 2 === 1 ? '#F6FBF8' : '#FFFFFF';
      const tds = cells
        .map(
          (cell) =>
            `<td style="background:${bg};color:#123B26;padding:7px 10px;border:1px solid #DCE7E0;font-size:12px;vertical-align:top;${
              kind === 'excel' ? "mso-number-format:'\\@';" : ''
            }">${escapeHtml(cell)}</td>`,
        )
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');

  const xmlns =
    kind === 'excel'
      ? 'xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"'
      : 'xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"';

  const excelMeta =
    kind === 'excel'
      ? `<!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>ALPASFARM</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->`
      : '';

  return `<!DOCTYPE html>
<html ${xmlns}>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(options.title)}</title>
${excelMeta}
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #123B26; margin: 20px; }
  h1 { font-size: 18px; margin: 0 0 4px 0; color: #176B35; }
  .meta { font-size: 12px; color: #50645A; margin: 0 0 14px 0; }
  table { width: 100%; border-collapse: collapse; }
</style>
</head>
<body>
  <h1>ALPASFARM — ${escapeHtml(options.title)}</h1>
  <p class="meta">${options.subtitle ? `${escapeHtml(options.subtitle)} · ` : ''}Kabuuang Talaan: ${matrix.length} · Nilikha noong ${escapeHtml(generatedLabel)}</p>
  <table>
    <thead><tr>${headerCells}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>
</body>
</html>`;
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

export function downloadTabularExport(format: ExportFormat, options: TabularExportOptions): number {
  const baseName = sanitizeFileBaseName(options.fileName);
  const matrix = normalizeTabularMatrix(options.headers, options.rows);

  if (format === 'pdf') {
    downloadPdfReport(options, matrix, baseName);
    return matrix.length;
  }

  if (format === 'excel') {
    const html = buildTabularHtmlDocument(options, 'excel', matrix);
    triggerBlobDownload(
      new Blob([`\uFEFF${html}`], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
      `${baseName}.xls`,
    );
    return matrix.length;
  }

  if (format === 'doc') {
    const html = buildTabularHtmlDocument(options, 'doc', matrix);
    triggerBlobDownload(
      new Blob([`\uFEFF${html}`], { type: 'application/msword;charset=utf-8;' }),
      `${baseName}.doc`,
    );
    return matrix.length;
  }

  if (format === 'json') {
    const payload = {
      title: options.title,
      subtitle: options.subtitle || undefined,
      generatedAt: new Date().toISOString(),
      totalRecords: matrix.length,
      headers: options.headers,
      records: matrix.map((cells) => {
        const record: Record<string, string> = {};
        options.headers.forEach((h, idx) => {
          record[h] = cells[idx] ?? '—';
        });
        return record;
      }),
    };
    triggerBlobDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8;' }),
      `${baseName}.json`,
    );
    return matrix.length;
  }

  const csvLines = [
    options.headers.map((h) => csvCell(h)).join(','),
    ...matrix.map((cells) => cells.map((cell) => csvCell(cell)).join(',')),
  ];
  triggerBlobDownload(
    new Blob([`\uFEFF${csvLines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' }),
    `${baseName}.csv`,
  );
  return matrix.length;
}
