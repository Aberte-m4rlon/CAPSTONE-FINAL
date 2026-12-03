/**
 * Farmer profile picture storage.
 *
 * POST   /api/user/avatar  → upload, publish URL, and save it in auth metadata
 * DELETE /api/user/avatar  → remove the signed-in user's avatar
 *
 * The verified Supabase user id is the only storage prefix used, so one farmer
 * can never overwrite another farmer's picture. Service-role credentials stay
 * on the server.
 */

import { randomUUID } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../_lib/cors';
import { authenticateSupabaseRequest } from '../_lib/supabaseAuth';
import { getSupabaseServiceRole } from '../_lib/supabaseServer';
import {
  ensureUserAvatarBucket,
  parseUserAvatarImage,
  removeUserAvatarObjects,
  safeAvatarUserId,
  USER_AVATAR_BUCKET,
} from '../_lib/userAvatar';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const auth = await authenticateSupabaseRequest(req.headers.authorization);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const userId = safeAvatarUserId(auth.user.id);
  if (!userId) {
    res.status(400).json({ error: 'Hindi wastong user account.' });
    return;
  }

  const client = getSupabaseServiceRole();
  if (!client) {
    res.status(503).json({ error: 'Avatar storage is not configured on the server.' });
    return;
  }

  const bucket = await ensureUserAvatarBucket(client);
  if (!bucket.ok) {
    res.status(503).json({ error: bucket.message });
    return;
  }

  const existingMetadata =
    auth.user.user_metadata && typeof auth.user.user_metadata === 'object'
      ? { ...(auth.user.user_metadata as Record<string, unknown>) }
      : {};

  if (req.method === 'DELETE') {
    await removeUserAvatarObjects(client, userId);
    const { error } = await client.auth.admin.updateUserById(auth.user.id, {
      user_metadata: { ...existingMetadata, avatar_url: null, avatar_path: null, picture: null },
    });
    if (error) {
      console.error('[user-avatar] Metadata reset failed:', error.message);
      res.status(503).json({ error: 'Hindi matanggal ang profile picture sa account.' });
      return;
    }
    res.status(200).json({ ok: true });
    return;
  }

  const image = parseUserAvatarImage(req.body?.imageDataUrl);
  if (!image) {
    res.status(422).json({ error: 'Hindi wastong larawan. Gumamit ng JPG, PNG, o WebP (max 2MB matapos i-compress).' });
    return;
  }

  const path = `${userId}/avatar-${Date.now()}-${randomUUID()}.${image.extension}`;
  const { error: uploadError } = await client.storage
    .from(USER_AVATAR_BUCKET)
    .upload(path, image.buffer, { contentType: image.contentType, upsert: false });
  if (uploadError) {
    console.error('[user-avatar] Upload failed:', uploadError.message);
    res.status(503).json({ error: 'Hindi nai-upload ang profile picture.' });
    return;
  }

  const { data: publicData } = client.storage.from(USER_AVATAR_BUCKET).getPublicUrl(path);
  if (!publicData?.publicUrl) {
    await client.storage.from(USER_AVATAR_BUCKET).remove([path]);
    res.status(503).json({ error: 'Hindi mabuo ang public avatar URL.' });
    return;
  }

  const { error: metadataError } = await client.auth.admin.updateUserById(auth.user.id, {
    user_metadata: { ...existingMetadata, avatar_url: publicData.publicUrl, avatar_path: path },
  });
  if (metadataError) {
    await client.storage.from(USER_AVATAR_BUCKET).remove([path]);
    console.error('[user-avatar] Metadata update failed:', metadataError.message);
    res.status(503).json({ error: 'Hindi na-save ang profile picture sa account.' });
    return;
  }

  // Keep only the newest picture in this user's folder.
  await removeUserAvatarObjects(client, userId, path);

  res.status(200).json({ avatarUrl: publicData.publicUrl, path });
}
