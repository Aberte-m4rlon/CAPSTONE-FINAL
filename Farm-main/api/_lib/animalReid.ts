import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticateSupabaseRequest } from './supabaseAuth';
import { getSupabaseServiceRole } from './supabaseServer';

export const ANIMAL_PHOTO_BUCKET = 'animal-profile-photos';
export const MAX_REID_IMAGE_BYTES = 10 * 1024 * 1024;

const SAFE_ANIMAL_ID = /^[A-Za-z0-9_-]{4,96}$/;
const DATA_IMAGE = /^data:image\/(jpe?g|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i;
const ADMIN_ROLES = new Set(['system_admin', 'super_admin']);

export interface AnimalImagePayload {
  dataUrl: string;
  buffer: Buffer;
  contentType: string;
  extension: string;
}

export interface AnimalRow {
  id: string;
  user_id: string;
  name: string | null;
  species: string | null;
  tag_id: string | null;
  eartag_number: number | null;
  breed: string | null;
  photo_url: string | null;
  archived?: boolean | null;
}

export interface AnimalReidContext {
  userId: string;
  animal: AnimalRow | null;
  isAdmin: boolean;
}

export type ReidApiResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: number; error: string };

/** Validate a browser data URL before forwarding it to storage or the private ML service. */
export function parseAnimalImage(value: unknown): AnimalImagePayload | null {
  if (typeof value !== 'string') return null;
  const dataUrl = value.trim();
  const match = DATA_IMAGE.exec(dataUrl);
  if (!match) return null;

  const base64 = match[2].replace(/[\r\n]/g, '');
  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64, 'base64');
  } catch {
    return null;
  }
  if (!buffer.length || buffer.length > MAX_REID_IMAGE_BYTES) return null;
  if (buffer.toString('base64').replace(/=+$/, '') !== base64.replace(/=+$/, '')) return null;

  const subtype = match[1].toLowerCase();
  const contentType = subtype === 'jpg' ? 'image/jpeg' : `image/${subtype}`;
  return {
    dataUrl,
    buffer,
    contentType,
    extension: contentType === 'image/jpeg' ? 'jpg' : subtype,
  };
}

/** Only https or the explicit Hostinger private Docker hop may reach the ML server. */
export function reidBackendUrl(): string | null {
  const configured = (process.env.ML_BACKEND_URL || '').trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    const localHttp = process.env.NODE_ENV !== 'production'
      && process.env.VERCEL !== '1'
      && url.protocol === 'http:'
      && ['localhost', '127.0.0.1'].includes(url.hostname);
    const privateContainerHttp = process.env.HOSTINGER_PRIVATE_ML_BACKEND === '1'
      && url.protocol === 'http:'
      && url.hostname === 'ml-server'
      && url.port === '8000';
    if (url.protocol !== 'https:' && !localHttp && !privateContainerHttp) return null;
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

export async function callReidApi(
  endpoint: string,
  payload: Record<string, unknown>,
): Promise<ReidApiResult> {
  const backend = reidBackendUrl();
  const apiKey = (process.env.SPECIES_API_KEY || process.env.ML_API_SECRET || '').trim();
  if (!backend || !apiKey) {
    return { ok: false, status: 503, error: 'AI recognition service is not configured.' };
  }

  try {
    const response = await fetch(`${backend}/api/v1/reid/${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(90_000),
    });
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        const value = JSON.parse(text);
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          parsed = value as Record<string, unknown>;
        }
      } catch {
        // A malformed upstream body is handled by the status check below.
      }
    }

    if (!response.ok) {
      const detail = typeof parsed.detail === 'string' ? parsed.detail : '';
      const safeDetail = detail && !/(key|secret|token|password|authorization)/i.test(detail)
        ? detail.slice(0, 180)
        : '';
      const status = response.status === 401 || response.status === 403 || response.status >= 500
        ? 503
        : response.status;
      if (status === 503) console.error(`[animal-reid] ${endpoint} upstream HTTP ${response.status}.`);
      return {
        ok: false,
        status,
        error: safeDetail || 'AI recognition service is temporarily unavailable.',
      };
    }
    return { ok: true, data: parsed };
  } catch (error) {
    console.error(`[animal-reid] ${endpoint} request failed:`, error instanceof Error ? error.message : error);
    return { ok: false, status: 503, error: 'AI recognition service is temporarily unavailable.' };
  }
}

/** Authenticate the farmer and verify ownership before any photo or gallery operation. */
export async function authorizeAnimalReidRequest(
  req: VercelRequest,
  res: VercelResponse,
  animalId?: string,
): Promise<AnimalReidContext | null> {
  const auth = await authenticateSupabaseRequest(req.headers.authorization);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return null;
  }

  const client = getSupabaseServiceRole();
  if (!client) {
    res.status(503).json({ error: 'AI recognition service is not configured.' });
    return null;
  }

  const { data: profile, error: profileError } = await client
    .from('profiles')
    .select('role, is_active')
    .eq('id', auth.user.id)
    .maybeSingle();
  if (profileError) {
    console.error('[animal-reid] Profile lookup failed:', profileError.message);
    res.status(503).json({ error: 'Hindi pansamantalang mabuksan ang AI recognition.' });
    return null;
  }
  const isAdmin = Boolean(
    profile && profile.is_active !== false && ADMIN_ROLES.has(String(profile.role)),
  );

  if (!animalId) return { userId: auth.user.id, animal: null, isAdmin };
  if (!SAFE_ANIMAL_ID.test(animalId)) {
    res.status(422).json({ error: 'Hindi wastong animal ID.' });
    return null;
  }

  const { data, error } = await client
    .from('animals')
    .select('id, user_id, name, species, tag_id, eartag_number, breed, photo_url, archived')
    .eq('id', animalId)
    .maybeSingle();
  if (error) {
    console.error('[animal-reid] Animal lookup failed:', error.message);
    res.status(503).json({ error: 'Hindi pansamantalang mabuksan ang alaga.' });
    return null;
  }
  if (!data) {
    res.status(404).json({ error: 'Hindi mahanap ang alaga.' });
    return null;
  }
  const animal = data as AnimalRow;
  if (!isAdmin && animal.user_id !== auth.user.id) {
    res.status(403).json({ error: 'Ang may-ari lamang ng alaga ang maaaring magbago nito.' });
    return null;
  }
  return { userId: auth.user.id, animal, isAdmin };
}
