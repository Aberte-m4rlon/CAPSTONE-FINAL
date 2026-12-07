import QRCode from 'qrcode';
import type { Animal } from '../types';

export function buildAnimalEartagNumber(animal: Pick<Animal, 'tag_id'>): string {
  const tagId = String(animal.tag_id ?? '').trim();
  const digits = tagId.replace(/[^0-9]/g, '');
  if (!digits) return tagId || '001';
  return String(Number.parseInt(digits, 10)).padStart(3, '0');
}

export function getAnimalEartagText(
  animal: Partial<Pick<Animal, 'eartag_number'>> | null | undefined,
): string {
  const raw = animal?.eartag_number;
  if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
    return String(raw).trim();
  }
  return '—';
}

export function formatAnimalEartagLabel(
  animal: Partial<Pick<Animal, 'eartag_number'>> | null | undefined,
): string {
  const num = getAnimalEartagText(animal);
  return num === '—' ? 'Eartag: —' : `Eartag #${num}`;
}

export function buildAnimalQrPayload(animal: Pick<Animal, 'public_qr_token'>): string {
  if (!animal.public_qr_token) return '';
  const origin = typeof window === 'undefined' ? 'https://alpasfarm.site' : window.location.origin;
  return new URL(`/public/${encodeURIComponent(animal.public_qr_token)}`, origin).toString();
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

export async function buildLabeledAnimalQrDataUrl(
  animal: Pick<Animal, 'name' | 'tag_id' | 'eartag_number' | 'species' | 'sex' | 'public_qr_token'>,
  options?: { darkColor?: string },
): Promise<string> {
  const payload = buildAnimalQrPayload(animal);
  if (!payload) {
    throw new Error('Walang nakarehistrong public QR token para sa alagang ito.');
  }

  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, payload, {
    width: 360,
    margin: 2,
    color: { dark: options?.darkColor ?? '#111827', light: '#ffffff' },
  });

  const width = 560;
  const height = 720;
  const cardCanvas = document.createElement('canvas');
  cardCanvas.width = width;
  cardCanvas.height = height;
  const ctx = cardCanvas.getContext('2d');
  if (!ctx) {
    return qrCanvas.toDataURL('image/png');
  }

  // Outer crisp white background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Outer card frame
  drawRoundedRectPath(ctx, 18, 18, width - 36, height - 36, 28);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#238B45';
  ctx.stroke();

  // Brand title
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#238B45';
  ctx.font = '900 28px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('ALPASFARM', width / 2, 62);

  ctx.fillStyle = '#6B7280';
  ctx.font = '700 13px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('OPISYAL NA QR TAG NG ALAGA', width / 2, 92);

  // Subtle QR container
  drawRoundedRectPath(ctx, 84, 118, 392, 392, 22);
  ctx.fillStyle = '#F9FAFB';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#E5E7EB';
  ctx.stroke();

  // QR image
  ctx.drawImage(qrCanvas, 100, 134, 360, 360);

  // Prominent Eartag pill
  const eartagLabel = formatAnimalEartagLabel(animal).toUpperCase();
  ctx.font = '800 24px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const pillMetrics = ctx.measureText(eartagLabel);
  const pillWidth = Math.min(width - 80, Math.max(200, pillMetrics.width + 56));
  const pillX = (width - pillWidth) / 2;
  const pillY = 532;
  const pillHeight = 46;

  drawRoundedRectPath(ctx, pillX, pillY, pillWidth, pillHeight, 23);
  ctx.fillStyle = '#111827';
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.fillText(eartagLabel, width / 2, pillY + pillHeight / 2 + 1);

  // Animal name
  ctx.fillStyle = '#111827';
  ctx.font = '800 26px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const displayName = (animal.name || animal.tag_id || 'Alaga').trim();
  ctx.fillText(displayName.length > 26 ? `${displayName.slice(0, 25)}…` : displayName, width / 2, 608);

  // Secondary metadata (Tag ID · Species · Sex)
  const speciesLabel = animal.species === 'Sheep' ? 'Tupa' : 'Kambing';
  const sexLabel = animal.sex === 'Female' ? 'Babae' : 'Lalaki';
  ctx.fillStyle = '#4B5563';
  ctx.font = '600 16px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillText(`${animal.tag_id} · ${speciesLabel} · ${sexLabel}`, width / 2, 646);

  ctx.fillStyle = '#9CA3AF';
  ctx.font = '500 12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.fillText('I-scan gamit ang camera app para buksan ang profile', width / 2, 678);

  return cardCanvas.toDataURL('image/png');
}
