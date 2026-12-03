import { jsPDF } from 'jspdf';
import type { AnimalSale } from '../types';

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPeso(amount: number): string {
  return `₱${Number(amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatPhpAscii(amount: number): string {
  return `PHP ${Number(amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatSaleDate(dateStr: string): string {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('fil-PH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function receiptNumber(sale: AnimalSale): string {
  const cleanId = (sale.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
  return `ALP-${cleanId || 'SALE'}`;
}

/**
 * Print an official ALPAS FARM sales receipt using a hidden iframe so popup blockers
 * do not interfere and only the formatted receipt is sent to the printer.
 */
export function printSaleReceipt(sale: AnimalSale): void {
  const speciesLabel = sale.species === 'Goat' ? 'Kambing' : 'Tupa';
  const refNo = receiptNumber(sale);
  const formattedDate = formatSaleDate(sale.sale_date);

  const html = `<!doctype html>
<html lang="fil">
<head>
  <meta charset="utf-8" />
  <title>Resibo ng Pagbebenta - ${escapeHtml(sale.animal_tag_id)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: 'Segoe UI', Arial, sans-serif;
      color: #123E2C;
      margin: 0;
      padding: 28px;
      background: #ffffff;
    }
    .receipt {
      max-width: 620px;
      margin: 0 auto;
      border: 1.5px solid #08783F;
      border-radius: 14px;
      padding: 26px 28px;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #E8F8E8;
      padding-bottom: 14px;
      margin-bottom: 18px;
    }
    .brand { font-size: 22px; font-weight: 900; color: #08783F; letter-spacing: -0.02em; }
    .sub { font-size: 12px; color: #58786B; margin-top: 2px; }
    .meta { text-align: right; font-size: 12px; color: #58786B; }
    .meta strong { display: block; font-size: 14px; color: #123E2C; }
    .total-box {
      background: #F0FDF4;
      border: 1px solid #BBF7D0;
      border-radius: 10px;
      padding: 14px 16px;
      text-align: center;
      margin-bottom: 18px;
    }
    .total-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #58786B; font-weight: 700; }
    .total-amount { font-size: 28px; font-weight: 900; color: #08783F; margin: 4px 0; }
    .status-pill {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      background: #DCFCE7;
      color: #166534;
    }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    td { padding: 8px 4px; border-bottom: 1px solid #E5EFE8; }
    td:first-child { color: #58786B; width: 46%; }
    td:last-child { text-align: right; font-weight: 700; color: #123E2C; }
    .notes {
      margin-top: 14px;
      padding: 10px 12px;
      background: #F8FAF8;
      border: 1px solid #E2E8F0;
      border-radius: 8px;
      font-size: 12px;
      white-space: pre-wrap;
    }
    .signatures {
      display: flex;
      justify-content: space-between;
      gap: 28px;
      margin-top: 34px;
      font-size: 12px;
      color: #58786B;
    }
    .sig-line {
      flex: 1;
      border-top: 1px solid #94A3B8;
      padding-top: 6px;
      text-align: center;
    }
    .footer-note {
      margin-top: 18px;
      text-align: center;
      font-size: 11px;
      color: #64748B;
    }
    @media print {
      body { padding: 0; }
      .receipt { border-width: 1px; }
    }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="header">
      <div>
        <div class="brand">ALPAS FARM</div>
        <div class="sub">Opisyal na Resibo ng Pagbebenta</div>
      </div>
      <div class="meta">
        <strong>Resibo #${escapeHtml(refNo)}</strong>
        <div>${escapeHtml(formattedDate)}</div>
      </div>
    </div>

    <div class="total-box">
      <div class="total-label">Halaga ng Benta</div>
      <div class="total-amount">${escapeHtml(formatPeso(sale.selling_price))}</div>
      <span class="status-pill">${escapeHtml(sale.payment_status)}</span>
    </div>

    <table>
      <tr><td>Tag ID</td><td>${escapeHtml(sale.animal_tag_id)}</td></tr>
      <tr><td>Pangalan ng Alaga</td><td>${escapeHtml(sale.animal_name)}</td></tr>
      <tr><td>Uri</td><td>${escapeHtml(speciesLabel)}</td></tr>
      <tr><td>Timbang Bago Ibenta</td><td>${escapeHtml(sale.sold_weight)} kg</td></tr>
      ${sale.price_per_kg ? `<tr><td>Presyo bawat Kilo</td><td>${escapeHtml(formatPeso(sale.price_per_kg))}/kg</td></tr>` : ''}
      <tr><td>Bumibili (Buyer)</td><td>${escapeHtml(sale.buyer_name || 'Hindi tinukoy')}</td></tr>
      ${sale.buyer_contact ? `<tr><td>Contact Number</td><td>${escapeHtml(sale.buyer_contact)}</td></tr>` : ''}
      <tr><td>Halagang Natanggap</td><td>${escapeHtml(formatPeso(sale.amount_received))}</td></tr>
      ${sale.remaining_balance > 0 ? `<tr><td>Natitirang Balanse</td><td>${escapeHtml(formatPeso(sale.remaining_balance))}</td></tr>` : ''}
      <tr><td>Petsa ng Benta</td><td>${escapeHtml(formattedDate)}</td></tr>
    </table>

    ${sale.notes ? `<div class="notes"><strong>Mga Tala:</strong><br/>${escapeHtml(sale.notes)}</div>` : ''}

    <div class="signatures">
      <div class="sig-line">Pirma ng Nagbenta / Farm Staff</div>
      <div class="sig-line">Pirma ng Bumibili</div>
    </div>

    <div class="footer-note">ALPASFARM Smart Livestock Management System · Salamat sa inyong tiwala!</div>
  </div>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.srcdoc = html;

  iframe.onload = () => {
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      iframe.remove();
    };
    const fallbackTimer = window.setTimeout(cleanup, 60_000);
    const handleAfterPrint = () => {
      window.clearTimeout(fallbackTimer);
      window.setTimeout(cleanup, 300);
    };
    try {
      iframe.contentWindow?.addEventListener('afterprint', handleAfterPrint, { once: true });
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch {
      window.clearTimeout(fallbackTimer);
      window.setTimeout(cleanup, 1500);
    }
  };

  document.body.appendChild(iframe);
}

/**
 * Download the sales receipt as a clean PDF document.
 */
export function downloadSaleReceiptPdf(sale: AnimalSale): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a5' });
  const refNo = receiptNumber(sale);
  const speciesLabel = sale.species === 'Goat' ? 'Kambing' : 'Tupa';

  doc.setFillColor(8, 120, 63);
  doc.rect(0, 0, 148, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('ALPAS FARM', 12, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text('Opisyal na Resibo ng Pagbebenta', 12, 18.5);
  doc.text(`Resibo #${refNo}`, 136, 12, { align: 'right' });
  doc.text(sale.sale_date, 136, 18.5, { align: 'right' });

  doc.setFillColor(240, 253, 244);
  doc.roundedRect(12, 32, 124, 24, 3, 3, 'F');
  doc.setTextColor(88, 120, 107);
  doc.setFontSize(8.5);
  doc.text('HALAGA NG BENTA', 74, 39, { align: 'center' });
  doc.setTextColor(8, 120, 63);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(formatPhpAscii(sale.selling_price), 74, 48, { align: 'center' });
  doc.setFontSize(9);
  doc.text(`Status: ${sale.payment_status}`, 74, 53.5, { align: 'center' });

  const rows: Array<[string, string]> = [
    ['Tag ID', sale.animal_tag_id],
    ['Pangalan ng Alaga', sale.animal_name],
    ['Uri', speciesLabel],
    ['Timbang Bago Ibenta', `${sale.sold_weight} kg`],
    ...(sale.price_per_kg ? [['Presyo bawat Kilo', `${formatPhpAscii(sale.price_per_kg)}/kg`] as [string, string]] : []),
    ['Bumibili', sale.buyer_name || 'Hindi tinukoy'],
    ...(sale.buyer_contact ? [['Contact Number', sale.buyer_contact] as [string, string]] : []),
    ['Halagang Natanggap', formatPhpAscii(sale.amount_received)],
    ...(sale.remaining_balance > 0 ? [['Natitirang Balanse', formatPhpAscii(sale.remaining_balance)] as [string, string]] : []),
    ['Petsa ng Benta', sale.sale_date],
  ];

  let y = 65;
  doc.setFontSize(9.5);
  for (const [label, val] of rows) {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(88, 120, 107);
    doc.text(label, 12, y);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(18, 62, 44);
    doc.text(val, 136, y, { align: 'right' });
    doc.setDrawColor(229, 239, 232);
    doc.line(12, y + 2.5, 136, y + 2.5);
    y += 8.5;
  }

  if (sale.notes) {
    y += 3;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(88, 120, 107);
    doc.text('Mga Tala:', 12, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(18, 62, 44);
    const wrapped = doc.splitTextToSize(sale.notes, 124);
    doc.text(wrapped, 12, y);
  }

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('ALPASFARM Smart Livestock Management System', 74, 198, { align: 'center' });

  doc.save(`ALPASFARM-Resibo-${sale.animal_tag_id || refNo}.pdf`);
}
