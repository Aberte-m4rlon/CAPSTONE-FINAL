import type { SupabaseClient } from '@supabase/supabase-js';

/** Public bucket for small farmer profile pictures. Paths are always user-scoped. */
export const USER_AVATAR_BUCKET = 'alpasfarm-user-avatars';
export const MAX_USER_AVATAR_BYTES = 2 * 1024 * 1024;

const DATA_IMAGE = /^data:image\/(jpe?g|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$/i;

export interface UserAvatarImage {
  buffer: Buffer;
  contentType: string;
  extension: string;
}

/** Validate a browser data URL before forwarding it to avatar storage. */
export function parseUserAvatarImage(value: unknown): UserAvatarImage | null {
  if (typeof value !== 'string') return null;
  const match = DATA_IMAGE.exec(value.trim());
  if (!match) return null;

  const base64 = match[2].replace(/[\r\n]/g, '');
  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64, 'base64');
  } catch {
    return null;
  }
  if (!buffer.length || buffer.length > MAX_USER_AVATAR_BYTES) return null;
  if (buffer.toString('base64').replace(/=+$/, '') !== base64.replace(/=+$/, '')) return null;

  const subtype = match[1].toLowerCase();
  const contentType = subtype === 'jpg' ? 'image/jpeg' : `image/${subtype}`;
  return {
    buffer,
    contentType,
    extension: contentType === 'image/jpeg' ? 'jpg' : subtype,
  };
}

export function safeAvatarUserId(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(value) ? value : null;
}

export async function ensureUserAvatarBucket(client: SupabaseClient): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const { data, error } = await client.storage.getBucket(USER_AVATAR_BUCKET);
    if (data) {
      // Keep an existing bucket readable by the public avatar <img> tags.
      await client.storage.updateBucket(USER_AVATAR_BUCKET, {
        public: true,
        fileSizeLimit: MAX_USER_AVATAR_BYTES,
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
      });
      return { ok: true };
    }
    if (error && Number((error as { statusCode?: number }).statusCode) !== 404) {
      return { ok: false, message: error.message || 'Hindi mabasa ang avatar storage.' };
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Hindi mabasa ang avatar storage.' };
  }

  try {
    const { error } = await client.storage.createBucket(USER_AVATAR_BUCKET, {
      public: true,
      fileSizeLimit: MAX_USER_AVATAR_BYTES,
      allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    });
    if (error && !/already|exist|duplicate/i.test(error.message)) {
      return { ok: false, message: error.message || 'Hindi mabuo ang avatar storage.' };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Hindi mabuo ang avatar storage.' };
  }
}

/** Remove stale avatars inside this user's folder; never touches another user's path. */
export async function removeUserAvatarObjects(
  client: SupabaseClient,
  userId: string,
  keepPath?: string,
): Promise<void> {
  const storage = client.storage.from(USER_AVATAR_BUCKET);
  const { data, error } = await storage.list(userId, { limit: 20 });
  if (error || !data?.length) return;

  const paths = data
    .map((object) => `${userId}/${String(object.name ?? '')}`)
    .filter((path) => path !== keepPath && path.startsWith(`${userId}/`));
  if (paths.length) {
    await storage.remove(paths);
  }
}
