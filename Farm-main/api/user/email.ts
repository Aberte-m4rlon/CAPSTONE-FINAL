/**
 * Account Email / Gmail update endpoint for all authenticated roles
 * (Farm Manager, System Admin, Super Admin).
 *
 * POST / PATCH /api/user/email
 *
 * Uses the verified Supabase user id from the bearer token so a user can only
 * update their own account email/Gmail via server-side service-role credentials.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../_lib/cors';
import { checkRateLimit } from '../_lib/rateLimit';
import { authenticateSupabaseRequest } from '../_lib/supabaseAuth';
import { getSupabaseServiceRole } from '../_lib/supabaseServer';
import { updateAccountEmail } from '../_lib/userEmail';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST' && req.method !== 'PATCH') {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const auth = await authenticateSupabaseRequest(req.headers.authorization);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const rl = checkRateLimit(`user-email:${auth.user.id}`, 6, 15 * 60_000);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSeconds));
    res.status(429).json({
      error: 'Masyadong maraming pagsubok magpalit ng email. Maghintay muna bago subukan muli.',
    });
    return;
  }

  const client = getSupabaseServiceRole();
  if (!client) {
    res.status(503).json({ error: 'Hindi available ang email update service sa server.' });
    return;
  }

  const body =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};

  const result = await updateAccountEmail({
    adminClient: client,
    targetUserId: auth.user.id,
    newEmail: body.email ?? body.newEmail,
    actorUserId: auth.user.id,
    allowInactiveTarget: false,
  });

  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  res.status(200).json({
    ok: true,
    email: result.email,
    previousEmail: result.previousEmail,
    role: result.role,
  });
}
