import { compressImageFile } from './myai';
import { supabase } from './supabase';

const MAX_RAW_AVATAR_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface UserAvatarResult {
  avatarUrl: string | null;
  path: string | null;
}

async function requireAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Kailangan ang naka-log in na account para mag-upload ng profile picture.');
  return token;
}

async function refreshAvatarSession(): Promise<void> {
  // The API saves the URL in auth metadata, so pull the refreshed user object
  // into the app immediately instead of waiting for the next token refresh.
  try {
    await Promise.race([
      supabase.auth.refreshSession(),
      new Promise<void>((resolve) => { setTimeout(resolve, 5000); }),
    ]);
  } catch {
    // Non-blocking: the URL is already persisted server-side.
  }
}

/** Compress and upload the signed-in farmer's profile picture. */
export async function uploadFarmerAvatar(file: File): Promise<UserAvatarResult> {
  if (!ALLOWED_TYPES.has(file.type)) {
    throw new Error('Piliin ang JPG, PNG, o WebP na larawan.');
  }
  if (file.size > MAX_RAW_AVATAR_BYTES) {
    throw new Error('Masyadong malaki ang larawan. Gumamit ng mas maliit na file.');
  }

  const accessToken = await requireAccessToken();
  const imageDataUrl = await compressImageFile(file, 512, 0.84);
  const response = await fetch('/api/user/avatar', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ imageDataUrl }),
  });
  const json = await response.json().catch(() => ({})) as {
    avatarUrl?: string;
    path?: string;
    error?: string;
  };
  if (!response.ok || !json.avatarUrl) {
    throw new Error(json.error || 'Hindi nai-upload ang profile picture. Subukan muli.');
  }

  await refreshAvatarSession();
  return { avatarUrl: String(json.avatarUrl), path: typeof json.path === 'string' ? json.path : null };
}

/** Remove the signed-in farmer's profile picture and fall back to initials. */
export async function removeFarmerAvatar(): Promise<void> {
  const accessToken = await requireAccessToken();
  const response = await fetch('/api/user/avatar', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const json = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) {
    throw new Error(json.error || 'Hindi matanggal ang profile picture. Subukan muli.');
  }
  await refreshAvatarSession();
}
