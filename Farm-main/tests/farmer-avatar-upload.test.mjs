import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Avatar API is authenticated and isolated by verified user id', () => {
  const route = readRepoFile('api/user/avatar.ts');

  assert.ok(
    route.includes("authenticateSupabaseRequest(req.headers.authorization)") &&
    route.includes('getSupabaseServiceRole()'),
    'avatar uploads must verify the bearer and use server-only credentials',
  );
  assert.ok(
    route.includes("req.method !== 'POST' && req.method !== 'DELETE'") &&
    route.includes('Access-Control-Allow-Methods') &&
    route.includes('POST, DELETE, OPTIONS'),
    'the route must expose both upload and remove actions',
  );
  assert.ok(
    route.includes('parseUserAvatarImage(req.body?.imageDataUrl)') &&
    route.includes('ensureUserAvatarBucket(client)') &&
    route.includes('safeAvatarUserId(auth.user.id)'),
    'the API must validate images, prepare its bucket, and sanitize the user path',
  );
  assert.ok(
    route.includes('`${userId}/avatar-${Date.now()}-${randomUUID()}.${image.extension}`') &&
    route.includes('.upload(path, image.buffer'),
    'storage paths must be prefixed by the verified user id',
  );
  assert.ok(
    route.includes('auth.admin.updateUserById(auth.user.id') &&
    route.includes('user_metadata: { ...existingMetadata, avatar_url: publicData.publicUrl, avatar_path: path }') &&
    !route.includes('data: { avatar_url:'),
    'the published URL must be saved in that user’s auth user_metadata (GoTrue Admin API ignores data)',
  );
  assert.ok(
    route.includes('removeUserAvatarObjects(client, userId, path)') &&
    route.includes('user_metadata: { ...existingMetadata, avatar_url: null, avatar_path: null, picture: null }'),
    'replace and delete must clean up the user’s old pictures and clear metadata',
  );
});

test('Hostinger API server exposes the avatar route with a bounded body', () => {
  const server = readRepoFile('deploy/hostinger/api-server.mjs');

  assert.ok(
    server.includes("['/api/user/avatar', 'user/avatar.mjs']"),
    'the Hostinger API server must map /api/user/avatar to the built handler',
  );
  assert.ok(
    server.includes("requestUrl.pathname === '/api/user/avatar' ? 3 * 1024 * 1024"),
    'avatar JSON bodies need a dedicated cap close to the compressed image limit',
  );
});

test('Avatar storage helper uses a dedicated public bucket with a hard size limit', () => {
  const helper = readRepoFile('api/_lib/userAvatar.ts');

  assert.ok(
    helper.includes("USER_AVATAR_BUCKET = 'alpasfarm-user-avatars'") &&
    helper.includes('public: true') &&
    helper.includes('client.storage.updateBucket(USER_AVATAR_BUCKET') &&
    helper.includes('fileSizeLimit: MAX_USER_AVATAR_BYTES'),
    'avatars need a dedicated public bucket with a bounded file size, including existing buckets',
  );
  assert.ok(
    helper.includes("DATA_IMAGE = /^data:image\\/(jpe?g|png|webp);base64,") &&
    helper.includes('buffer.length > MAX_USER_AVATAR_BYTES') &&
    helper.includes("buffer.toString('base64').replace(/=+$/, '') !== base64.replace(/=+$/, '')"),
    'only well-formed limited image data URLs may reach storage',
  );
  assert.ok(
    helper.includes('storage.list(userId, { limit: 20 })') &&
    helper.includes('path !== keepPath && path.startsWith(`${userId}/`)'),
    'cleanup must only touch objects inside the current user’s folder',
  );
});

test('Client helper compresses the photo, uploads it, and refreshes auth metadata', () => {
  const helper = readRepoFile('src/lib/userAvatar.ts');

  assert.ok(
    helper.includes("compressImageFile(file, 512, 0.84)") &&
    helper.includes("ALLOWED_TYPES.has(file.type)") &&
    helper.includes('MAX_RAW_AVATAR_BYTES'),
    'large photos must be downscaled and type-checked before upload',
  );
  assert.ok(
    helper.includes("fetch('/api/user/avatar', {") &&
    helper.includes('method: \'POST\'') &&
    helper.includes('method: \'DELETE\''),
    'the helper must call the dedicated avatar route for both upload and removal',
  );
  assert.ok(
    helper.includes('supabase.auth.refreshSession()'),
    'the header avatar must update immediately after the server saves metadata',
  );
});

test('Settings profile card exposes an upload control and a remove action', () => {
  const settings = readRepoFile('src/pages/SettingsPage.tsx');
  const theme = readRepoFile('src/alpasfarm-theme.css');

  assert.ok(
    settings.includes("import { removeFarmerAvatar, uploadFarmerAvatar } from '../lib/userAvatar';") &&
    settings.includes('onChange={handleAvatarUpload}') &&
    settings.includes('accept="image/jpeg,image/png,image/webp"') &&
    settings.includes('aria-label="Mag-upload ng profile picture"'),
    'farmers need a real file picker on their profile card',
  );
  assert.ok(
    settings.includes('src={avatarUrl}') &&
    settings.includes('alt={`Profile picture ni ${displayName}`}') &&
    settings.includes('referrerPolicy="no-referrer"') &&
    settings.includes('onError={() => setAvatarLoadFailed(true)}') &&
    settings.includes('onClick={handleAvatarRemove}') &&
    settings.includes('<Trash2 size={13} /> Tanggalin'),
    'the card must preview the saved photo with error fallback and allow removing it',
  );
  assert.ok(
    theme.includes('.farmer-profile-avatar-editable {') &&
    theme.includes('.farmer-profile-avatar-camera {') &&
    theme.includes('.farmer-profile-avatar-actions {'),
    'the upload affordance must be styled for both the avatar and its actions',
  );
});
