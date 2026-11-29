/**
 * Public QR profile endpoint. Accepts only an unpredictable QR token and calls
 * a restricted database function that returns an explicit public-field list.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { applyApiCors } from './_lib/cors';

const DEFAULT_SUPABASE_URL = 'https://hhhagfydxhetspmudyrl.supabase.co';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PublicOwnerContact {
  owner_name: string | null;
  farm_name: string | null;
  owner_phone: string | null;
  owner_email: string | null;
  farm_location: string | null;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readBoolPref(value: unknown, fallback = true): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'false') return false;
    if (lower === 'true') return true;
  }
  return fallback;
}

/** Resolve sanitized owner & farm contact fields while honoring Settings privacy flags. */
export function buildPublicOwnerContact(input: {
  profileRow?: { full_name?: string | null; email?: string | null } | null;
  settingsRow?: { farm_name?: string | null } | null;
  authUser?: { email?: string | null; phone?: string | null; user_metadata?: Record<string, unknown> | null } | null;
}): PublicOwnerContact {
  const meta = input.authUser?.user_metadata || {};
  const showPhone = readBoolPref(meta.show_contact_number, true);
  const showEmail = readBoolPref(meta.show_email, true);
  const showLocation = readBoolPref(meta.show_farm_location, true);

  return {
    owner_name: cleanText(input.profileRow?.full_name) || cleanText(meta.full_name),
    farm_name: cleanText(input.settingsRow?.farm_name),
    owner_phone: showPhone ? (cleanText(meta.phone) || cleanText(input.authUser?.phone)) : null,
    owner_email: showEmail
      ? (cleanText(input.profileRow?.email) || cleanText(input.authUser?.email) || cleanText(meta.email))
      : null,
    farm_location: showLocation ? (cleanText(meta.farm_location) || cleanText(meta.location)) : null,
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed.' }); return; }

  const token = req.query.token;
  if (typeof token !== 'string' || !UUID_PATTERN.test(token.trim())) {
    res.status(400).json({ error: 'Hindi valid ang QR code.' });
    return;
  }

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  const key = serviceKey || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!key) {
    res.status(503).json({ error: 'Hindi pansamantalang mabuksan ang public profile.' });
    return;
  }

  try {
    const supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const cleanToken = token.trim();
    const { data, error } = await supabase.rpc('get_public_animal_profile', { p_token: cleanToken });
    if (error) {
      console.error('[public-animal] Profile lookup failed:', error.message);
      res.status(503).json({ error: 'Hindi pansamantalang mabuksan ang public profile.' });
      return;
    }

    const profile = Array.isArray(data) ? data[0] : data;
    if (!profile || typeof profile !== 'object') {
      res.status(404).json({ error: 'Hindi mahanap ang Kambing/Tupa.' });
      return;
    }
    const profileRecord = { ...(profile as Record<string, unknown>) };
    if (profileRecord.status === 'disabled') {
      res.status(410).json({ error: 'Hindi available ang public profile ng hayop.' });
      return;
    }

    const hasOwnerContactInRpc = 'owner_name' in profileRecord
      || 'farm_name' in profileRecord
      || 'owner_phone' in profileRecord
      || 'owner_email' in profileRecord
      || 'farm_location' in profileRecord;

    if (!hasOwnerContactInRpc && serviceKey) {
      const { data: animalOwner } = await supabase
        .from('animals')
        .select('user_id, public_profile_enabled')
        .eq('public_qr_token', cleanToken)
        .eq('archived', false)
        .maybeSingle();

      if (animalOwner?.user_id && animalOwner.public_profile_enabled !== false) {
        const [{ data: profileRow }, { data: settingsRow }, { data: authRes }] = await Promise.all([
          supabase.from('profiles').select('full_name, email').eq('id', animalOwner.user_id).maybeSingle(),
          supabase.from('settings').select('farm_name').eq('user_id', animalOwner.user_id).maybeSingle(),
          supabase.auth.admin.getUserById(animalOwner.user_id),
        ]);
        Object.assign(
          profileRecord,
          buildPublicOwnerContact({
            profileRow,
            settingsRow,
            authUser: authRes?.user ?? null,
          }),
        );
      }
    }

    res.status(200).json(profileRecord);
  } catch (error) {
    console.error('[public-animal] Request failed:', error instanceof Error ? error.message : 'unknown error');
    res.status(503).json({ error: 'Hindi pansamantalang mabuksan ang public profile.' });
  }
}
