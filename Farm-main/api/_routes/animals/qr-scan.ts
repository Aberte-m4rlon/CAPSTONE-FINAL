/**
 * Public QR Code Scan Alert Endpoint (`POST /api/animals/qr-scan`).
 * When anyone scans an animal's public QR passport, notifies the animal owner
 * via In-App Alert + Email + Background Web Push with the scanner phone's
 * GPS location (if granted) or automatic IP approximate location linked to
 * ALPASFARM's built-in interactive map (`/qr-location`).
 */
import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../../_lib/cors';
import { recordAndSendAutomatedNotification } from '../../_lib/emailNotifications';
import { checkRateLimit } from '../../_lib/rateLimit';
import { getSupabaseServiceRole } from '../../_lib/supabaseServer';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ScannerLocationResult {
  precision: 'gps' | 'ip' | 'unknown';
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  placeName: string | null;
  locationLabel: string;
  mapPath: string | null;
}

function getHeaderString(req: VercelRequest, name: string): string {
  const raw = req.headers[name.toLowerCase()];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? value.trim() : '';
}

function safeDecodeHeader(value: string): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

export function getClientIp(req: VercelRequest): string {
  const forwarded = getHeaderString(req, 'x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  const realIp = getHeaderString(req, 'x-real-ip');
  if (realIp) return realIp;
  return 'unknown';
}

export function parseDeviceLabel(userAgent: string): string {
  const ua = (userAgent || '').toLowerCase();
  if (!ua) return 'Mobile Phone';
  if (ua.includes('iphone')) return 'iPhone';
  if (ua.includes('ipad')) return 'iPad';
  if (ua.includes('android')) return 'Android Phone';
  if (ua.includes('mobile')) return 'Mobile Phone';
  return 'Web Browser';
}

function parseFiniteCoord(value: unknown, min: number, max: number): number | null {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

export function buildAlpasMapPath(params: {
  latitude: number | null;
  longitude: number | null;
  accuracyMeters?: number | null;
  precision?: 'gps' | 'ip' | 'unknown';
  animalId?: string | null;
  animalName?: string | null;
  animalTag?: string | null;
  placeName?: string | null;
  deviceLabel?: string | null;
  scannedAt?: string | null;
}): string | null {
  if (params.latitude === null || params.longitude === null) return null;
  const search = new URLSearchParams();
  search.set('lat', params.latitude.toFixed(6));
  search.set('lng', params.longitude.toFixed(6));
  if (typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters)) {
    search.set('acc', String(Math.round(params.accuracyMeters)));
  }
  if (params.precision) search.set('precision', params.precision);
  if (params.animalId) search.set('animalId', params.animalId);
  if (params.animalName) search.set('name', params.animalName.slice(0, 80));
  if (params.animalTag) search.set('tag', params.animalTag.slice(0, 40));
  if (params.placeName) search.set('place', params.placeName.slice(0, 140));
  if (params.deviceLabel) search.set('device', params.deviceLabel.slice(0, 40));
  if (params.scannedAt) search.set('scannedAt', params.scannedAt);
  return `/qr-location?${search.toString()}`;
}

async function reverseGeocodeCoords(lat: number, lng: number): Promise<string | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat.toFixed(6))}&lon=${encodeURIComponent(lng.toFixed(6))}&zoom=16&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AlpasFarm-QR-Alert/1.0 (https://alpasfarm.online)',
      },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      display_name?: string;
      address?: Record<string, string | undefined>;
    };
    const addr = data.address || {};
    const parts = [
      addr.road || addr.neighbourhood || addr.suburb || addr.village || addr.hamlet,
      addr.town || addr.city || addr.municipality,
      addr.state || addr.province || addr.region,
    ].filter((v): v is string => Boolean(v && v.trim()));
    if (parts.length > 0) {
      return Array.from(new Set(parts)).join(', ').slice(0, 180);
    }
    return typeof data.display_name === 'string' ? data.display_name.slice(0, 180) : null;
  } catch {
    return null;
  }
}

export async function resolveScannerLocation(
  req: VercelRequest,
  body: Record<string, unknown>,
  options?: { reverseGeocodeFn?: (lat: number, lng: number) => Promise<string | null> },
): Promise<ScannerLocationResult> {
  const gpsLat = parseFiniteCoord(body.latitude, -90, 90);
  const gpsLng = parseFiniteCoord(body.longitude, -180, 180);
  const rawAcc = parseFiniteCoord(body.accuracyMeters, 0, 100_000);
  const accuracyMeters = rawAcc !== null ? Math.round(rawAcc) : null;

  if (gpsLat !== null && gpsLng !== null) {
    const lookupFn = options?.reverseGeocodeFn ?? reverseGeocodeCoords;
    const placeName = await lookupFn(gpsLat, gpsLng).catch(() => null);
    const coordStr = `${gpsLat.toFixed(5)}, ${gpsLng.toFixed(5)}`;
    const accPart = accuracyMeters !== null ? ` (±${accuracyMeters}m)` : '';
    const locationLabel = placeName
      ? `GPS${accPart}: ${placeName} (${coordStr})`
      : `GPS${accPart}: ${coordStr}`;
    return {
      precision: 'gps',
      latitude: gpsLat,
      longitude: gpsLng,
      accuracyMeters,
      placeName,
      locationLabel,
      mapPath: buildAlpasMapPath({
        latitude: gpsLat,
        longitude: gpsLng,
        accuracyMeters,
        precision: 'gps',
        placeName,
      }),
    };
  }

  // Fallback: Automatic Vercel edge IP geolocation headers (works even if GPS permission is declined)
  const ipCity = safeDecodeHeader(getHeaderString(req, 'x-vercel-ip-city'));
  const ipRegion = safeDecodeHeader(getHeaderString(req, 'x-vercel-ip-country-region'));
  const ipCountry = safeDecodeHeader(getHeaderString(req, 'x-vercel-ip-country'));
  const ipLat = parseFiniteCoord(getHeaderString(req, 'x-vercel-ip-latitude'), -90, 90);
  const ipLng = parseFiniteCoord(getHeaderString(req, 'x-vercel-ip-longitude'), -180, 180);

  const ipParts = [ipCity, ipRegion, ipCountry].filter(Boolean);
  if (ipParts.length > 0 || (ipLat !== null && ipLng !== null)) {
    const placeName = ipParts.join(', ') || null;
    const coordStr = ipLat !== null && ipLng !== null ? ` (${ipLat.toFixed(4)}, ${ipLng.toFixed(4)})` : '';
    const locationLabel = placeName
      ? `Tinatayang lokasyon (IP): ${placeName}${coordStr}`
      : `Tinatayang lokasyon (IP):${coordStr}`;
    return {
      precision: 'ip',
      latitude: ipLat,
      longitude: ipLng,
      accuracyMeters: null,
      placeName,
      locationLabel,
      mapPath: buildAlpasMapPath({
        latitude: ipLat,
        longitude: ipLng,
        precision: 'ip',
        placeName,
      }),
    };
  }

  return {
    precision: 'unknown',
    latitude: null,
    longitude: null,
    accuracyMeters: null,
    placeName: null,
    locationLabel: 'Hindi naibahagi ang lokasyon ng phone',
    mapPath: null,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }

  const rawBody = typeof req.body === 'string'
    ? (() => { try { return JSON.parse(req.body); } catch { return null; } })()
    : req.body;
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    res.status(400).json({ error: 'Invalid request body.' });
    return;
  }
  const body = rawBody as Record<string, unknown>;
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!UUID_PATTERN.test(token)) {
    res.status(400).json({ error: 'Hindi valid ang QR code.' });
    return;
  }

  const clientIp = getClientIp(req);
  const ipHash = createHash('sha256').update(clientIp).digest('hex').slice(0, 12);
  const rl = checkRateLimit(`public-qr-scan:${ipHash}:${token}`, 6, 10 * 60_000);
  if (!rl.allowed) {
    res.status(200).json({ ok: true, notified: false, throttled: true });
    return;
  }

  const supabase = getSupabaseServiceRole();
  if (!supabase) {
    res.status(503).json({ error: 'Notification service unavailable.' });
    return;
  }

  try {
    const { data: animal, error: animalErr } = await supabase
      .from('animals')
      .select('id, user_id, name, tag_id, species, public_profile_enabled')
      .eq('public_qr_token', token)
      .eq('archived', false)
      .maybeSingle();

    if (animalErr || !animal || !animal.user_id || animal.public_profile_enabled === false) {
      res.status(404).json({ error: 'Hindi mahanap ang hayop.' });
      return;
    }

    const loc = await resolveScannerLocation(req, body);
    const deviceLabel = parseDeviceLabel(getHeaderString(req, 'user-agent'));
    const scannedAtIso = new Date().toISOString();
    const scanSessionRaw = typeof body.scanSessionId === 'string' ? body.scanSessionId.trim().slice(0, 48) : '';
    const sessionKey = scanSessionRaw ? scanSessionRaw.replace(/[^a-zA-Z0-9_-]/g, '') : ipHash;
    const tenMinBucket = Math.floor(Date.now() / (10 * 60_000));
    const eventKey = `qr_scan:${animal.id}:${sessionKey}:${tenMinBucket}:${loc.precision}`;

    const fullMapPath = buildAlpasMapPath({
      latitude: loc.latitude,
      longitude: loc.longitude,
      accuracyMeters: loc.accuracyMeters,
      precision: loc.precision,
      animalId: String(animal.id),
      animalName: String(animal.name || ''),
      animalTag: String(animal.tag_id || ''),
      placeName: loc.placeName,
      deviceLabel,
      scannedAt: scannedAtIso,
    });

    const speciesTag = /sheep|tupa/i.test(String(animal.species || '')) ? 'Tupa' : 'Kambing';
    const title = `May nag-scan ng QR code: ${animal.name} (${animal.tag_id})`;
    const messageLines = [
      `May nag-scan sa QR code ng iyong ${speciesTag.toLowerCase()} na si ${animal.name} (${animal.tag_id}) gamit ang ${deviceLabel}.`,
      `Lokasyon ng phone: ${loc.locationLabel}`,
    ];
    if (fullMapPath) {
      messageLines.push('Buksan ang ALPASFARM Map upang makita ang eksaktong pin ng lokasyon.');
    }

    const result = await recordAndSendAutomatedNotification(supabase, {
      userId: String(animal.user_id),
      type: 'Livestock Monitoring',
      title,
      message: messageLines.join('\n'),
      priority: 'Critical',
      severity: 'critical',
      link: fullMapPath || `/animals/${animal.id}`,
      animalId: String(animal.id),
      relatedType: 'qr_scan',
      relatedId: String(animal.id),
      eventKey,
      metadata: {
        animalTag: String(animal.tag_id || ''),
        animalName: String(animal.name || ''),
        species: speciesTag,
        condition: loc.precision === 'gps'
          ? 'QR Code Scanned (Eksaktong GPS Lokasyon)'
          : 'QR Code Scanned (Tinatayang Lokasyon)',
        recommendedAction: fullMapPath
          ? 'Pindutin ang "Buksan sa ALPASFARM Map" sa ibaba upang makita ang lokasyon kung saan na-scan ang QR code ng hayop.'
          : 'Tingnan ang profile ng hayop at kumpirmahin kung nasa kulungan pa ang iyong alaga.',
        locationLabel: loc.locationLabel,
        mapsUrl: fullMapPath,
      },
    });

    res.status(200).json({
      ok: true,
      notified: result.emailStatus !== 'duplicate',
      duplicate: result.emailStatus === 'duplicate',
      locationPrecision: loc.precision,
      locationLabel: loc.locationLabel,
      latitude: loc.latitude,
      longitude: loc.longitude,
      accuracyMeters: loc.accuracyMeters,
      placeName: loc.placeName,
      mapPath: fullMapPath,
    });
  } catch (err) {
    console.error('[public-qr-scan] Error:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Hindi maipadala ang QR scan alert.' });
  }
}
