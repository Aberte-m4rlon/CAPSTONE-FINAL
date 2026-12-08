export interface QrScanPinData {
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  precision: 'gps' | 'ip' | 'unknown';
  animalId?: string | null;
  animalName?: string | null;
  animalTag?: string | null;
  placeName?: string | null;
  deviceLabel?: string | null;
  scannedAt?: string | null;
}

function parseFinite(raw: string | null | undefined, min: number, max: number): number | null {
  if (!raw || !raw.trim()) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

export function buildQrLocationPath(pin: QrScanPinData): string {
  const params = new URLSearchParams();
  params.set('lat', pin.latitude.toFixed(6));
  params.set('lng', pin.longitude.toFixed(6));
  if (typeof pin.accuracyMeters === 'number' && Number.isFinite(pin.accuracyMeters)) {
    params.set('acc', String(Math.round(pin.accuracyMeters)));
  }
  params.set('precision', pin.precision);
  if (pin.animalId) params.set('animalId', pin.animalId);
  if (pin.animalName) params.set('name', pin.animalName);
  if (pin.animalTag) params.set('tag', pin.animalTag);
  if (pin.placeName) params.set('place', pin.placeName);
  if (pin.deviceLabel) params.set('device', pin.deviceLabel);
  if (pin.scannedAt) params.set('scannedAt', pin.scannedAt);
  return `/qr-location?${params.toString()}`;
}

export function parseQrLocationSearch(search: string): QrScanPinData | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const latitude = parseFinite(params.get('lat'), -90, 90);
  const longitude = parseFinite(params.get('lng'), -180, 180);
  if (latitude === null || longitude === null) return null;

  const accuracyMeters = parseFinite(params.get('acc'), 0, 100_000);
  const rawPrecision = (params.get('precision') || '').trim().toLowerCase();
  const precision: 'gps' | 'ip' | 'unknown' =
    rawPrecision === 'gps' ? 'gps' : rawPrecision === 'ip' ? 'ip' : 'unknown';

  return {
    latitude,
    longitude,
    accuracyMeters,
    precision,
    animalId: params.get('animalId') || null,
    animalName: params.get('name') || null,
    animalTag: params.get('tag') || null,
    placeName: params.get('place') || null,
    deviceLabel: params.get('device') || null,
    scannedAt: params.get('scannedAt') || null,
  };
}

export function extractQrScanPinFromNotification(notif: {
  link?: string | null;
  action_url?: string | null;
  title?: string | null;
  message?: string | null;
  description?: string | null;
  animal_id?: string | null;
  created_at?: string | null;
}): QrScanPinData | null {
  const rawLink = notif.action_url || notif.link || '';
  if (rawLink.includes('/qr-location')) {
    const queryIdx = rawLink.indexOf('?');
    if (queryIdx !== -1) {
      const parsed = parseQrLocationSearch(rawLink.slice(queryIdx));
      if (parsed) {
        return {
          ...parsed,
          animalId: parsed.animalId || notif.animal_id || null,
          scannedAt: parsed.scannedAt || notif.created_at || null,
        };
      }
    }
  }

  // Fallback for earlier QR notifications that embedded coordinates in the message text
  const text = `${notif.title || ''}\n${notif.message || notif.description || ''}`;
  if (!/nag-scan ng qr|qr code scanned/i.test(text)) return null;

  const coordMatch = text.match(/\((-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})\)/);
  if (!coordMatch) return null;
  const latitude = parseFinite(coordMatch[1], -90, 90);
  const longitude = parseFinite(coordMatch[2], -180, 180);
  if (latitude === null || longitude === null) return null;

  const accMatch = text.match(/±(\d+)\s*m/i);
  const accuracyMeters = accMatch ? Number(accMatch[1]) : null;
  const precision: 'gps' | 'ip' = /\bGPS\b/i.test(text) ? 'gps' : 'ip';
  const titleMatch = String(notif.title || '').match(/QR code:\s*(.+?)\s*\(([^)]+)\)/i);
  const placeMatch = text.match(/Lokasyon ng phone:\s*(?:GPS[^:]*:|Tinatayang lokasyon \(IP\):)\s*([^\n(]+)/i);

  return {
    latitude,
    longitude,
    accuracyMeters,
    precision,
    animalId: notif.animal_id || null,
    animalName: titleMatch?.[1]?.trim() || null,
    animalTag: titleMatch?.[2]?.trim() || null,
    placeName: placeMatch?.[1]?.trim() || null,
    deviceLabel: null,
    scannedAt: notif.created_at || null,
  };
}

/** Haversine distance in meters between two WGS84 coordinates. */
export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatDistanceLabel(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) return `${Math.round(meters)} metro`;
  return `${(meters / 1000).toFixed(2)} km`;
}

/** Cardinal compass direction from point 1 (farmer) to point 2 (scanned pin). */
export function calculateCompassDirection(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
): string {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const y = Math.sin(toRad(toLng - fromLng)) * Math.cos(toRad(toLat));
  const x =
    Math.cos(toRad(fromLat)) * Math.sin(toRad(toLat)) -
    Math.sin(toRad(fromLat)) * Math.cos(toRad(toLat)) * Math.cos(toRad(toLng - fromLng));
  const bearing = (toDeg(Math.atan2(y, x)) + 360) % 360;
  const sectors = [
    'Hilaga (N)',
    'Hilagang-Silangan (NE)',
    'Silangan (E)',
    'Timog-Silangan (SE)',
    'Timog (S)',
    'Timog-Kanluran (SW)',
    'Kanluran (W)',
    'Hilagang-Kanluran (NW)',
  ];
  return sectors[Math.round(bearing / 45) % 8];
}
