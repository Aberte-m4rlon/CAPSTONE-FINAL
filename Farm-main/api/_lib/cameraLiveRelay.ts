import { getSupabaseServiceRole } from './supabaseServer';
import type { CameraCountPayload } from './cameraGateway';

export const CAMERA_LIVE_BUCKET = 'camera-live';
const FRAME_UPLOAD_MIN_INTERVAL_MS = 350;
const COUNT_UPLOAD_MIN_INTERVAL_MS = 450;
const RELAY_MAX_AGE_MS = 18_000;

interface RelayRuntimeState {
  bucketEnsured: boolean;
  lastFrameUploadAt: number;
  lastCountUploadAt: number;
  lastFrameSeq: number;
}

const runtimeGlobal = globalThis as typeof globalThis & { __alpasfarmCameraRelay?: RelayRuntimeState };

function getRelayRuntime(): RelayRuntimeState {
  if (!runtimeGlobal.__alpasfarmCameraRelay) {
    runtimeGlobal.__alpasfarmCameraRelay = {
      bucketEnsured: false,
      lastFrameUploadAt: 0,
      lastCountUploadAt: 0,
      lastFrameSeq: 0,
    };
  }
  return runtimeGlobal.__alpasfarmCameraRelay;
}

function supabaseStorageConfig(): { baseUrl: string; serviceKey: string } | null {
  const baseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '').trim();
  if (!baseUrl || !serviceKey) return null;
  return { baseUrl, serviceKey };
}

function safeOwnerPath(ownerId: string): string {
  return encodeURIComponent(ownerId.replace(/[^a-zA-Z0-9._-]/g, '_'));
}

async function ensureCameraLiveBucket(): Promise<boolean> {
  const rt = getRelayRuntime();
  if (rt.bucketEnsured) return true;
  const client = getSupabaseServiceRole();
  if (!client) return false;
  try {
    const { data, error } = await client.storage.getBucket(CAMERA_LIVE_BUCKET);
    if (!error && data) {
      rt.bucketEnsured = true;
      return true;
    }
    const { error: createError } = await client.storage.createBucket(CAMERA_LIVE_BUCKET, {
      public: false,
      fileSizeLimit: 2 * 1024 * 1024,
    });
    if (!createError || /already exists/i.test(createError.message)) {
      rt.bucketEnsured = true;
      return true;
    }
  } catch {
    // Non-fatal fallback
  }
  return false;
}

async function uploadStorageObject(
  objectPath: string,
  body: Buffer | string,
  contentType: string,
  timeoutMs = 3_500,
): Promise<boolean> {
  const cfg = supabaseStorageConfig();
  if (!cfg) return false;
  const url = `${cfg.baseUrl}/storage/v1/object/${CAMERA_LIVE_BUCKET}/${objectPath}`;
  const attempt = async () => fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.serviceKey}`,
      apikey: cfg.serviceKey,
      'Content-Type': contentType,
      'x-upsert': 'true',
      'cache-control': '0',
    },
    body: typeof body === 'string' ? body : new Uint8Array(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  try {
    let resp = await attempt();
    if (resp.status === 404 || resp.status === 400) {
      if (await ensureCameraLiveBucket()) {
        resp = await attempt();
      }
    }
    return resp.ok;
  } catch {
    return false;
  }
}

export async function persistLiveCameraFrame(ownerId: string | null | undefined, frame: Buffer): Promise<void> {
  if (!ownerId) return;
  const rt = getRelayRuntime();
  const now = Date.now();
  if (now - rt.lastFrameUploadAt < FRAME_UPLOAD_MIN_INTERVAL_MS) return;
  rt.lastFrameUploadAt = now;
  const ok = await uploadStorageObject(`${safeOwnerPath(ownerId)}/latest.jpg`, frame, 'image/jpeg');
  if (ok) rt.bucketEnsured = true;
}

export async function fetchLiveCameraFrame(
  ownerId: string,
  knownEtag?: string | null,
): Promise<
  | { status: 'fresh'; frame: Buffer; etag: string | null; updatedAtMs: number }
  | { status: 'unchanged' }
  | { status: 'missing' }
> {
  const cfg = supabaseStorageConfig();
  if (!cfg || !ownerId) return { status: 'missing' };
  const url = `${cfg.baseUrl}/storage/v1/object/${CAMERA_LIVE_BUCKET}/${safeOwnerPath(ownerId)}/latest.jpg`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${cfg.serviceKey}`,
    apikey: cfg.serviceKey,
  };
  if (knownEtag) headers['If-None-Match'] = knownEtag;

  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(3_500),
    });
    if (resp.status === 304) return { status: 'unchanged' };
    if (!resp.ok) return { status: 'missing' };

    const lastModifiedHeader = resp.headers.get('last-modified');
    const updatedAtMs = lastModifiedHeader ? Date.parse(lastModifiedHeader) : Date.now();
    if (Number.isFinite(updatedAtMs) && Date.now() - updatedAtMs > RELAY_MAX_AGE_MS) {
      return { status: 'missing' };
    }

    const arrayBuf = await resp.arrayBuffer();
    const frame = Buffer.from(arrayBuf);
    if (
      frame.length < 4 ||
      frame[0] !== 0xff ||
      frame[1] !== 0xd8 ||
      frame[frame.length - 2] !== 0xff ||
      frame[frame.length - 1] !== 0xd9
    ) {
      return { status: 'missing' };
    }
    return {
      status: 'fresh',
      frame,
      etag: resp.headers.get('etag'),
      updatedAtMs: Number.isFinite(updatedAtMs) ? updatedAtMs : Date.now(),
    };
  } catch {
    return { status: 'missing' };
  }
}

export async function headLiveCameraFrameFresh(
  ownerId: string,
  maxAgeMs = RELAY_MAX_AGE_MS,
): Promise<{ fresh: boolean; lastModifiedIso: string | null }> {
  const cfg = supabaseStorageConfig();
  if (!cfg || !ownerId) return { fresh: false, lastModifiedIso: null };
  const url = `${cfg.baseUrl}/storage/v1/object/${CAMERA_LIVE_BUCKET}/${safeOwnerPath(ownerId)}/latest.jpg`;
  try {
    const resp = await fetch(url, {
      method: 'HEAD',
      headers: {
        Authorization: `Bearer ${cfg.serviceKey}`,
        apikey: cfg.serviceKey,
      },
      signal: AbortSignal.timeout(3_000),
    });
    if (!resp.ok) return { fresh: false, lastModifiedIso: null };
    const lastModifiedHeader = resp.headers.get('last-modified');
    if (!lastModifiedHeader) return { fresh: true, lastModifiedIso: new Date().toISOString() };
    const ts = Date.parse(lastModifiedHeader);
    if (!Number.isFinite(ts)) return { fresh: false, lastModifiedIso: null };
    return {
      fresh: Date.now() - ts <= maxAgeMs,
      lastModifiedIso: new Date(ts).toISOString(),
    };
  } catch {
    return { fresh: false, lastModifiedIso: null };
  }
}

export async function persistLiveCameraCount(
  ownerId: string | null | undefined,
  count: CameraCountPayload,
): Promise<void> {
  if (!ownerId) return;
  const rt = getRelayRuntime();
  const now = Date.now();
  const hasVisibleOrCrossings = Boolean(count.predictions?.length || count.crossings?.length);
  const minInterval = hasVisibleOrCrossings ? 150 : COUNT_UPLOAD_MIN_INTERVAL_MS;
  if (now - rt.lastCountUploadAt < minInterval) return;
  rt.lastCountUploadAt = now;

  const { crossings: _crossings, config_revision: _rev, ...visibleCount } = count;
  const payload = JSON.stringify({
    receivedAt: now,
    count: visibleCount,
  });
  const ok = await uploadStorageObject(
    `${safeOwnerPath(ownerId)}/latest-count.json`,
    payload,
    'application/json',
    2_500,
  );
  if (ok) rt.bucketEnsured = true;
}

export async function loadLiveCameraCount(
  ownerId: string,
  maxAgeMs = RELAY_MAX_AGE_MS,
): Promise<CameraCountPayload | null> {
  const cfg = supabaseStorageConfig();
  if (!cfg || !ownerId) return null;
  const url = `${cfg.baseUrl}/storage/v1/object/${CAMERA_LIVE_BUCKET}/${safeOwnerPath(ownerId)}/latest-count.json`;
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.serviceKey}`,
        apikey: cfg.serviceKey,
      },
      signal: AbortSignal.timeout(2_500),
    });
    if (!resp.ok) return null;
    const parsed = (await resp.json()) as { receivedAt?: number; count?: CameraCountPayload };
    if (!parsed || typeof parsed !== 'object' || !parsed.count) return null;
    const receivedAt = Number(parsed.receivedAt || 0);
    if (!Number.isFinite(receivedAt) || Date.now() - receivedAt > maxAgeMs) return null;
    return parsed.count;
  } catch {
    return null;
  }
}
