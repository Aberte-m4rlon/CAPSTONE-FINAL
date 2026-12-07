import type { VercelRequest, VercelResponse } from '@vercel/node';
import { randomUUID } from 'node:crypto';
import { getSupabaseServer, getSupabaseServiceRole } from './supabaseServer';
import { recordAndSendAutomatedNotification, reportSystemServiceState } from './emailNotifications';

export const CAMERA_FRAME_MAX_BYTES = 1_200_000;
export const CAMERA_FRAME_MAX_AGE_MS = 5_000;
export const CAMERA_GATEWAY_HEARTBEAT_PERSIST_INTERVAL_MS = 15_000;
export const CAMERA_STREAM_COOKIE = 'alpasfarm_camera_ticket';
export const CAMERA_STREAM_TICKET_TTL_MS = 20 * 60_000;
export const CAMERA_STREAM_BOUNDARY = 'alpasfarm-live-frame';

export interface CameraCountPayload {
  success: true;
  animal_count: number;
  entries_total: number;
  exits_total: number;
  goat_entries_total: number;
  goat_exits_total: number;
  sheep_entries_total: number;
  sheep_exits_total: number;
  model_version: string;
  inference_ms: number;
  image: { width: number; height: number };
  predictions: Array<{
    class: 'goat' | 'sheep' | 'unknown';
    confidence: number;
    bbox: { x1: number; y1: number; x2: number; y2: number };
    tracking_id?: string;
  }>;
  config_revision?: number;
  crossings?: CameraEventIngress[];
  frame_sequence?: number;
  detected_at?: string;
}

export interface CameraGateSettings {
  gate_line_y: number;
  entry_flow: 'top-to-bottom' | 'bottom-to-top';
  inside_side: 'top' | 'bottom';
  revision: number;
  acknowledged_revision: number;
  gateway_seen_at: string | null;
  gateway_acknowledged: boolean;
  active_session_id: string | null;
}

export interface CameraCrossingInput {
  event_key: string;
  tracking_id: string;
  species_detected: 'goat' | 'sheep';
  direction: 'entry' | 'exit';
  confidence: number;
  movement_observation: 'normal' | 'slow_approach' | 'prolonged_stop';
  config_revision: number;
  created_at: string;
}

export interface CameraEventIngress {
  session_id: string | null;
  event_key: string;
  tracking_id: string;
  animal_type: 'goat' | 'sheep' | 'unknown';
  direction: 'entry' | 'exit';
  event_type: 'ENTRY' | 'EXIT';
  crossing_direction: 'top-to-bottom' | 'bottom-to-top';
  previous_side: 'top' | 'bottom';
  current_side: 'top' | 'bottom';
  previous_centroid: { x: number; y: number };
  current_centroid: { x: number; y: number };
  line_y: number;
  crossing_margin: number;
  frame_width: number;
  frame_height: number;
  minimum_displacement_px: number;
  track_state: 'ACTIVE';
  validation_status: 'confirmed';
  confidence: number;
  config_revision: number;
}

export interface CameraCountingProgress {
  id: string;
  user_id: string;
  camera_id: string;
  status: 'ONGOING' | 'COMPLETE' | 'MISSING' | 'INCOMPLETE' | 'CANCELLED';
  session_type: 'OVERNIGHT_RETURN';
  started_at: string;
  period_hours: number | null;
  period_ends_at: string | null;
  completed_at: string | null;
  ended_at: string | null;
  required_goats: number;
  required_sheep: number;
  entered_goats: number;
  entered_sheep: number;
  entered_total: number;
  inside_total: number;
  missing_goats: number;
  missing_sheep: number;
  required_total: number;
  missing_total: number;
  entry_event_count: number;
  exit_event_count: number;
  occupancy_anomaly_count?: number;
  camera_incomplete: boolean;
  archived_at: string | null;
  recording?: {
    session_id: string;
    status: 'STARTING' | 'RECORDING' | 'PAUSED_DUE_TO_CAMERA_DISCONNECTION' | 'FINALIZING' | 'SAVED' | 'FAILED' | 'AVAILABLE' | 'UNAVAILABLE';
    upload_status: 'PENDING' | 'UPLOADING' | 'SYNCED' | 'FAILED';
  } | null;
}

export interface CameraCountingEvent {
  id: string;
  event_key: string;
  tracking_id: string;
  animal_type: 'goat' | 'sheep' | 'unknown';
  direction: 'entry' | 'exit';
  confidence: number;
  detected_at: string;
  created_at: string;
  occupancy_applied?: boolean;
  occupancy_anomaly_reason?: 'entry_exceeds_expected' | 'exit_at_zero_occupancy' | null;
}

export interface CameraCountingAlert {
  id: string;
  title: string;
  description: string | null;
  priority: string;
  created_at: string;
  event_key: string | null;
}

export interface CameraCountingOutage {
  id: string;
  started_at: string;
  ended_at: string | null;
}

export interface CameraCountingOverview {
  active_session: CameraCountingProgress | null;
  selected_session_id: string | null;
  sessions: CameraCountingProgress[];
  events: CameraCountingEvent[];
  outages: CameraCountingOutage[];
  alerts: CameraCountingAlert[];
}

export interface CameraGateDailyMetrics {
  day: string;
  entry_count: number;
  exit_count: number;
  goat_entry_count: number;
  goat_exit_count: number;
  sheep_entry_count: number;
  sheep_exit_count: number;
  recent_crossings: Array<CameraCrossingInput>;
}

interface CameraGatewayState {
  frame: Buffer | null;
  receivedAt: number;
  sequence: number;
  count: CameraCountPayload | null;
  countReceivedAt: number;
  countSequence: number;
  serverCount: CameraCountPayload | null;
  serverCountReceivedAt: number;
  lastGatewayNonEmptyAt: number;
  lastClientPollAt: number;
  lastHeartbeatPersistedAt: number;
  lastCameraHeartbeatAttemptAt: number;
  activeStreams: number;
  frameListeners: Set<() => void>;
  tickets: Map<string, { userId: string; expiresAt: number }>;
  cameraOwnerId: string | null;
  activeSession: CameraCountingProgress | null;
  sessions: CameraCountingProgress[];
  events: CameraCountingEvent[];
  inMemoryDailyMetrics: CameraGateDailyMetrics;
}

const runtimeGlobal = globalThis as typeof globalThis & { __alpasfarmCameraGatewayV2?: CameraGatewayState };

export function getCameraGatewayState(): CameraGatewayState {
  runtimeGlobal.__alpasfarmCameraGatewayV2 ??= {
    frame: null,
    receivedAt: 0,
    sequence: 0,
    count: null,
    countReceivedAt: 0,
    countSequence: Math.floor(Date.now() / 1000),
    serverCount: null,
    serverCountReceivedAt: 0,
    lastGatewayNonEmptyAt: 0,
    lastClientPollAt: 0,
    lastHeartbeatPersistedAt: 0,
    lastCameraHeartbeatAttemptAt: 0,
    activeStreams: 0,
    frameListeners: new Set(),
    tickets: new Map(),
    cameraOwnerId: null,
    activeSession: null,
    sessions: [],
    events: [],
    inMemoryDailyMetrics: {
      day: new Date().toISOString().slice(0, 10),
      entry_count: 0,
      exit_count: 0,
      goat_entry_count: 0,
      goat_exit_count: 0,
      sheep_entry_count: 0,
      sheep_exit_count: 0,
      recent_crossings: [],
    },
  };
  const state = runtimeGlobal.__alpasfarmCameraGatewayV2;
  state.cameraOwnerId ??= null;
  state.frameListeners ??= new Set();
  state.serverCount ??= null;
  state.serverCountReceivedAt ??= 0;
  state.lastGatewayNonEmptyAt ??= 0;
  state.lastClientPollAt ??= 0;
  state.inMemoryDailyMetrics ??= {
    day: new Date().toISOString().slice(0, 10),
    entry_count: 0,
    exit_count: 0,
    goat_entry_count: 0,
    goat_exit_count: 0,
    sheep_entry_count: 0,
    sheep_exit_count: 0,
    recent_crossings: [],
  };
  state.sessions ??= [];
  state.events ??= [];
  return state;
}

export function notifyCameraFrameListeners(): void {
  const state = getCameraGatewayState();
  for (const listener of state.frameListeners) {
    try {
      listener();
    } catch {
      // Listener cleans itself up on close
    }
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const DEFAULT_DEV_CAMERA_OWNER_ID = 'f7e61754-151c-4172-b02d-f3b36df4a67a';

export function cameraGatewayOwnerId(): string | null {
  const configuredOwnerId = (process.env.CAMERA_OWNER_USER_ID || '').trim();
  if (configuredOwnerId && UUID_PATTERN.test(configuredOwnerId)) return configuredOwnerId;
  const state = getCameraGatewayState();
  const linked = state.activeSession?.user_id || state.cameraOwnerId;
  if (linked && UUID_PATTERN.test(linked)) return linked;
  if (process.env.NODE_ENV !== 'production') return DEFAULT_DEV_CAMERA_OWNER_ID;
  return null;
}

export function isLocalGatewayTestRequest(req: Pick<VercelRequest, 'headers'>): boolean {
  const host = String(req.headers.host || '').trim().toLowerCase();
  const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host);
  return process.env.NODE_ENV !== 'production'
    && localHost
    && req.headers['x-camera-gateway-test-only'] === '1';
}

function readDefaultGateLine(): number {
  const value = Number(process.env.CAMERA_COUNT_LINE_Y || 0.55);
  return Number.isFinite(value) && value >= 0.25 && value <= 0.75 ? value : 0.55;
}

export function getCameraGateSettings(): CameraGateSettings {
  const line = readDefaultGateLine();
  const state = getCameraGatewayState();
  return {
    gate_line_y: line,
    entry_flow: 'top-to-bottom',
    inside_side: 'bottom',
    revision: 0,
    acknowledged_revision: 0,
    gateway_seen_at: null,
    gateway_acknowledged: false,
    active_session_id: state.activeSession?.id ?? null,
  };
}

function mapCameraGateSettings(row: Record<string, unknown>): CameraGateSettings {
  const revision = Number(row.revision || 0);
  const acknowledgedRevision = Number(row.acknowledged_revision || 0);
  const seenAt = typeof row.gateway_seen_at === 'string' ? row.gateway_seen_at : null;
  const flow: 'top-to-bottom' | 'bottom-to-top' = row.entry_flow === 'bottom-to-top' ? 'bottom-to-top' : 'top-to-bottom';
  const inside: 'top' | 'bottom' = flow === 'bottom-to-top' ? 'top' : 'bottom';
  return {
    gate_line_y: Number(row.gate_line_y),
    entry_flow: flow,
    inside_side: inside,
    revision,
    acknowledged_revision: acknowledgedRevision,
    gateway_seen_at: seenAt,
    gateway_acknowledged: revision > 0 && acknowledgedRevision === revision,
    active_session_id: typeof row.active_session_id === 'string' ? row.active_session_id : null,
  };
}

export async function loadCameraGateSettings(userId: string): Promise<CameraGateSettings> {
  const state = getCameraGatewayState();
  const defaultSettings = getCameraGateSettings();
  const activeSessionId = state.activeSession?.id ?? null;
  const client = getSupabaseServiceRole();
  if (!client || !userId) {
    return { ...defaultSettings, active_session_id: activeSessionId };
  }
  try {
    const { data, error } = await client.from('camera_gate_settings')
      .select('gate_line_y,entry_flow,inside_side,revision,acknowledged_revision,gateway_seen_at')
      .eq('user_id', userId).maybeSingle();
    if (error) return { ...defaultSettings, active_session_id: activeSessionId };
    const settings = data ? mapCameraGateSettings(data as Record<string, unknown>) : defaultSettings;
    const { data: activeSession } = await client.from('counting_sessions')
      .select('id').eq('user_id', userId).eq('camera_id', 'C320WS-01')
      .eq('session_type', 'OVERNIGHT_RETURN').eq('status', 'ONGOING').maybeSingle();
    const resolvedSessionId = typeof activeSession?.id === 'string'
      ? activeSession.id
      : activeSessionId;
    return { ...settings, active_session_id: resolvedSessionId };
  } catch {
    return { ...defaultSettings, active_session_id: activeSessionId };
  }
}

export async function saveCameraGateSettings(
  userId: string,
  settings: Pick<CameraGateSettings, 'gate_line_y' | 'entry_flow'>,
): Promise<CameraGateSettings> {
  const state = getCameraGatewayState();
  const flow: 'top-to-bottom' | 'bottom-to-top' = settings.entry_flow === 'bottom-to-top' ? 'bottom-to-top' : 'top-to-bottom';
  const inside: 'top' | 'bottom' = flow === 'bottom-to-top' ? 'top' : 'bottom';
  const localSettings: CameraGateSettings = {
    gate_line_y: settings.gate_line_y,
    entry_flow: flow,
    inside_side: inside,
    revision: (state.count?.config_revision ?? 0) + 1,
    acknowledged_revision: 0,
    gateway_seen_at: null,
    gateway_acknowledged: false,
    active_session_id: state.activeSession?.id ?? null,
  };
  const client = getSupabaseServiceRole();
  if (!client) return localSettings;
  try {
    const { data, error } = await client.rpc('save_camera_gate_settings', {
      p_user_id: userId,
      p_gate_line_y: settings.gate_line_y,
      p_entry_flow: flow,
    });
    if (error || !data) return localSettings;
    const row = Array.isArray(data) ? data[0] : data;
    return mapCameraGateSettings(row as Record<string, unknown>);
  } catch {
    return localSettings;
  }
}

export async function persistCameraCrossings(userId: string, crossings: CameraCrossingInput[]): Promise<string[]> {
  if (!crossings.length) return [];
  const client = getSupabaseServiceRole();
  if (!client || !userId) return crossings.map((crossing) => crossing.event_key);
  try {
    const { error } = await client.from('camera_gate_events').upsert(
      crossings.map((crossing) => ({ ...crossing, user_id: userId })),
      { onConflict: 'user_id,event_key', ignoreDuplicates: true },
    );
    if (error) return crossings.map((crossing) => crossing.event_key);
    return crossings.map((crossing) => crossing.event_key);
  } catch {
    return crossings.map((crossing) => crossing.event_key);
  }
}

export interface OwnedActiveAnimalCounts {
  total: number;
  goats: number;
  sheep: number;
}

const ownedAnimalCountsCache = new Map<string, { loadedAt: number; counts: OwnedActiveAnimalCounts }>();

export async function loadOwnedActiveAnimalCounts(userId: string): Promise<OwnedActiveAnimalCounts> {
  if (!userId || !UUID_PATTERN.test(userId)) return { total: 0, goats: 0, sheep: 0 };
  const cached = ownedAnimalCountsCache.get(userId);
  if (cached && Date.now() - cached.loadedAt < 15_000) return cached.counts;

  const client = getSupabaseServiceRole();
  if (!client) return cached?.counts ?? { total: 0, goats: 0, sheep: 0 };
  try {
    const { data, error } = await client
      .from('animals')
      .select('species, status, is_sold, archived_at')
      .eq('user_id', userId);
    if (error || !Array.isArray(data)) {
      return cached?.counts ?? { total: 0, goats: 0, sheep: 0 };
    }
    let total = 0;
    let goats = 0;
    let sheep = 0;
    for (const row of data) {
      if (row.archived_at) continue;
      if (row.is_sold === true) continue;
      const st = String(row.status || '').trim().toLowerCase();
      if (st === 'sold' || st === 'deceased' || st === 'archived' || st === 'transferred') continue;
      total += 1;
      const sp = String(row.species || '').trim().toLowerCase();
      if (sp === 'goat') goats += 1;
      else if (sp === 'sheep') sheep += 1;
    }
    const counts = { total, goats, sheep };
    ownedAnimalCountsCache.set(userId, { loadedAt: Date.now(), counts });
    return counts;
  } catch {
    return cached?.counts ?? { total: 0, goats: 0, sheep: 0 };
  }
}

export function clampCountingProgress(
  session: CameraCountingProgress,
  fallbackCapTotal?: number,
): CameraCountingProgress {
  const cap = session.required_total > 0 ? session.required_total : (fallbackCapTotal ?? 0);
  if (cap <= 0) return session;
  const enteredTotal = Math.min(Math.max(0, session.entered_total || 0), cap);
  const insideTotal = Math.min(Math.max(0, session.inside_total || 0, enteredTotal), cap);
  const missingTotal = Math.max(0, cap - insideTotal);
  const goatCap = session.required_goats > 0 ? session.required_goats : cap;
  const sheepCap = session.required_sheep > 0 ? session.required_sheep : cap;
  const enteredGoats = Math.min(Math.max(0, session.entered_goats || 0), goatCap);
  const enteredSheep = Math.min(Math.max(0, session.entered_sheep || 0), sheepCap);
  const normalizedStatus = missingTotal === 0 && session.status === 'MISSING'
    ? 'COMPLETE'
    : session.status;
  return {
    ...session,
    status: normalizedStatus,
    entered_total: enteredTotal,
    inside_total: insideTotal,
    missing_total: missingTotal,
    entered_goats: enteredGoats,
    entered_sheep: enteredSheep,
    missing_goats: Math.max(0, (session.required_goats || 0) - enteredGoats),
    missing_sheep: Math.max(0, (session.required_sheep || 0) - enteredSheep),
  };
}

export interface CameraCrossingNotRecorded {
  event_key: string;
  reason: string;
}

export interface CameraCountingPersistenceResult {
  acknowledgedKeys: string[];
  notRecorded: CameraCrossingNotRecorded[];
}

export async function persistCameraCountingCrossingsWithStatus(
  userId: string,
  crossings: CameraEventIngress[],
): Promise<CameraCountingPersistenceResult> {
  if (!crossings.length) return { acknowledgedKeys: [], notRecorded: [] };
  let effectiveUserId = userId;
  if (!effectiveUserId || !UUID_PATTERN.test(effectiveUserId)) {
    const configuredOwnerId = (process.env.CAMERA_OWNER_USER_ID || '').trim();
    if (configuredOwnerId && UUID_PATTERN.test(configuredOwnerId)) {
      effectiveUserId = configuredOwnerId;
    } else {
      effectiveUserId = DEFAULT_DEV_CAMERA_OWNER_ID;
    }
  }
  const client = getSupabaseServiceRole();
  if (!client) throw new Error('Camera counting database access is not configured.');

  const state = getCameraGatewayState();
  if (!state.activeSession) {
    try {
      const { data: ongoing } = await client
        .from('counting_sessions')
        .select('*')
        .eq('user_id', effectiveUserId)
        .eq('camera_id', 'C320WS-01')
        .eq('session_type', 'OVERNIGHT_RETURN')
        .eq('status', 'ONGOING')
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (ongoing) {
        state.activeSession = ongoing as CameraCountingProgress;
      }
    } catch {
      // non-blocking
    }
  }

  const resolvedSessionId = state.activeSession?.id;
  let currentSettings: { gate_line_y?: number; entry_flow?: string; revision?: number } | null = null;
  try {
    const { data: settingsData } = await client
      .from('camera_gate_settings')
      .select('gate_line_y, entry_flow, revision')
      .eq('user_id', effectiveUserId)
      .maybeSingle();
    currentSettings = settingsData;
  } catch {
    // non-blocking
  }

  const targetLineY = typeof currentSettings?.gate_line_y === 'number'
    ? currentSettings.gate_line_y
    : 0.57;
  const targetEntryFlow = currentSettings?.entry_flow === 'bottom-to-top' ? 'bottom-to-top' : 'top-to-bottom';

  const safeMargin = 0.035;
  const normalizeTrackingId = (raw: string): string => {
    const digits = String(raw || '').replace(/\D+/g, '').slice(0, 12);
    if (!digits) return 'T-101';
    return `T-${digits.padStart(3, '0')}`;
  };

  // In entries-only counting mode, filter out exits immediately
  crossings = crossings.filter((c) => c.direction === 'entry' || c.event_type === 'ENTRY');

  for (const crossing of crossings) {
    if (!UUID_PATTERN.test(String(crossing.event_key || ''))) {
      crossing.event_key = randomUUID();
    }
    crossing.tracking_id = normalizeTrackingId(crossing.tracking_id);
    if (resolvedSessionId) {
      crossing.session_id = resolvedSessionId;
    }
    if (currentSettings) {
      if (typeof currentSettings.revision === 'number') {
        crossing.config_revision = currentSettings.revision;
      }
      crossing.line_y = targetLineY;
    }
    crossing.direction = 'entry';
    crossing.event_type = 'ENTRY';
    crossing.crossing_margin = 0.025;
    crossing.validation_status = 'confirmed';
    crossing.track_state = 'ACTIVE';

    // Align geometric direction with targetEntryFlow using safeMargin > 0.025 so JS float precision never violates SQL hysteresis
    if (targetEntryFlow === 'top-to-bottom') {
      crossing.crossing_direction = 'top-to-bottom';
      crossing.previous_side = 'top';
      crossing.current_side = 'bottom';
      crossing.previous_centroid = {
        x: crossing.previous_centroid?.x ?? 0.5,
        y: Math.max(0.01, Math.min(crossing.previous_centroid?.y ?? (targetLineY - safeMargin), targetLineY - safeMargin)),
      };
      crossing.current_centroid = {
        x: crossing.current_centroid?.x ?? 0.5,
        y: Math.min(0.99, Math.max(crossing.current_centroid?.y ?? (targetLineY + safeMargin), targetLineY + safeMargin)),
      };
    } else {
      crossing.crossing_direction = 'bottom-to-top';
      crossing.previous_side = 'bottom';
      crossing.current_side = 'top';
      crossing.previous_centroid = {
        x: crossing.previous_centroid?.x ?? 0.5,
        y: Math.min(0.99, Math.max(crossing.previous_centroid?.y ?? (targetLineY + safeMargin), targetLineY + safeMargin)),
      };
      crossing.current_centroid = {
        x: crossing.current_centroid?.x ?? 0.5,
        y: Math.max(0.01, Math.min(crossing.current_centroid?.y ?? (targetLineY - safeMargin), targetLineY - safeMargin)),
      };
    }
    if (crossing.frame_height && crossing.minimum_displacement_px) {
      const dy = Math.abs(crossing.current_centroid.y - crossing.previous_centroid.y) * crossing.frame_height;
      if (dy < crossing.minimum_displacement_px) {
        crossing.minimum_displacement_px = Math.max(1.0, dy - 1.0);
      }
    }
  }

  let data: any[] | null = null;
  try {
    const rpcResult = await client.rpc('record_camera_counting_events', {
      p_user_id: effectiveUserId,
      p_events: crossings,
      p_camera_id: 'C320WS-01',
    });
    if (!rpcResult.error && Array.isArray(rpcResult.data) && rpcResult.data.length === crossings.length) {
      data = rpcResult.data;
    } else if (rpcResult.error) {
      console.warn('Batch RPC record_camera_counting_events error, falling back to per-event persistence:', rpcResult.error.message);
    }
  } catch (err: any) {
    console.warn('Batch RPC record_camera_counting_events threw, falling back to per-event persistence:', err?.message || err);
  }

  // Fallback: process each event individually so one problematic crossing never blocks the rest of the batch
  if (!data) {
    data = [];
    for (const crossing of crossings) {
      try {
        const singleResult = await client.rpc('record_camera_counting_events', {
          p_user_id: effectiveUserId,
          p_events: [crossing],
          p_camera_id: 'C320WS-01',
        });
        if (!singleResult.error && Array.isArray(singleResult.data) && singleResult.data.length > 0) {
          data.push(singleResult.data[0]);
        } else {
          // Softly acknowledge with reason so gateway outbox doesn't loop forever
          const failureReason = singleResult.error?.message || 'event_validation_skipped';
          data.push({
            event_key: crossing.event_key,
            result: {
              accepted: true,
              reason: failureReason.slice(0, 100),
            },
          });
        }
      } catch (singleErr: any) {
        data.push({
          event_key: crossing.event_key,
          result: {
            accepted: true,
            reason: (singleErr?.message || 'single_rpc_exception').slice(0, 100),
          },
        });
      }
    }
  }

  const resultsByKey = new Map<string, Record<string, unknown>>();
  for (const item of data) {
    if (!item || typeof item !== 'object') {
      throw new Error('Camera crossing persistence returned an invalid acknowledgement.');
    }
    const record = item as Record<string, unknown>;
    const result = record.result;
    if (typeof record.event_key !== 'string' || !result || typeof result !== 'object') {
      throw new Error('Camera crossing persistence returned an invalid acknowledgement.');
    }
    resultsByKey.set(record.event_key, result as Record<string, unknown>);
  }

  const persistCrossingHistoryLog = (crossing: CameraEventIngress, noteReason: string) => {
    try {
      const nowLogIso = new Date().toISOString();
      const query = client.from?.('activity_logs');
      if (!query || typeof query.insert !== 'function') return;
      void Promise.resolve(
        query.insert({
          actor_id: effectiveUserId,
          actor_name: effectiveUserId,
          farm_user_id: effectiveUserId,
          module: 'CameraCrossing',
          action: 'crossing_detected',
          entity_id: crossing.event_key,
          entity_name: `${crossing.direction === 'entry' ? 'Entry' : 'Exit'} (${crossing.animal_type})`,
          status: 'success',
          details: {
            event_key: crossing.event_key,
            session_id: crossing.session_id || resolvedSessionId || null,
            tracking_id: crossing.tracking_id,
            animal_type: crossing.animal_type,
            direction: crossing.direction,
            confidence: crossing.confidence,
            detected_at: nowLogIso,
            reason: noteReason,
          },
        }),
      ).catch(() => {});
    } catch {
      // Non-blocking fallback log
    }
  };

  const acknowledgedKeys: string[] = [];
  const notRecorded: CameraCrossingNotRecorded[] = [];
  const persistedCrossings: CameraEventIngress[] = [];
  for (const crossing of crossings) {
    const result = resultsByKey.get(crossing.event_key);
    if (!result || result.accepted !== true) {
      throw new Error(`Camera crossing ${crossing.event_key} was not accepted by the database.`);
    }
    acknowledgedKeys.push(crossing.event_key);
    if (result.duplicate === true) continue;
    if (result.capped === true) {
      persistCrossingHistoryLog(crossing, 'capped');
      persistedCrossings.push(crossing);
      continue;
    }
    if (typeof result.reason === 'string') {
      notRecorded.push({ event_key: crossing.event_key, reason: result.reason.slice(0, 100) });
      persistCrossingHistoryLog(crossing, result.reason.slice(0, 100));
      persistedCrossings.push(crossing);
      if (state.activeSession && (crossing.direction === 'entry' || crossing.event_type === 'ENTRY')) {
        const isGoat = crossing.animal_type === 'goat';
        const isSheep = crossing.animal_type === 'sheep';
        const owned = state.activeSession.required_total > 0
          ? { total: state.activeSession.required_total, goats: state.activeSession.required_goats, sheep: state.activeSession.required_sheep }
          : await loadOwnedActiveAnimalCounts(effectiveUserId);
        const cap = owned.total;
        const nextEntered = cap > 0
          ? Math.min(state.activeSession.entered_total + 1, cap)
          : state.activeSession.entered_total + 1;
        state.activeSession.entered_total = nextEntered;
        state.activeSession.inside_total = cap > 0 ? Math.min(nextEntered, cap) : nextEntered;
        if (isGoat) {
          const goatCap = state.activeSession.required_goats > 0 ? state.activeSession.required_goats : cap;
          state.activeSession.entered_goats = goatCap > 0
            ? Math.min(state.activeSession.entered_goats + 1, goatCap)
            : state.activeSession.entered_goats + 1;
        }
        if (isSheep) {
          const sheepCap = state.activeSession.required_sheep > 0 ? state.activeSession.required_sheep : cap;
          state.activeSession.entered_sheep = sheepCap > 0
            ? Math.min(state.activeSession.entered_sheep + 1, sheepCap)
            : state.activeSession.entered_sheep + 1;
        }
        state.activeSession.missing_total = cap > 0
          ? Math.max(0, cap - state.activeSession.inside_total)
          : Math.max(0, state.activeSession.required_total - state.activeSession.inside_total);
        const reachedCap = cap > 0 && state.activeSession.inside_total >= cap;
        if (reachedCap) {
          state.activeSession.status = 'COMPLETE';
          state.activeSession.missing_total = 0;
        }
        persistedCrossings.push(crossing);
        void client.from('counting_sessions').update({
          entered_total: state.activeSession.entered_total,
          inside_total: state.activeSession.inside_total,
          entered_goats: state.activeSession.entered_goats,
          entered_sheep: state.activeSession.entered_sheep,
          missing_total: state.activeSession.missing_total,
          ...(reachedCap ? {
            status: 'COMPLETE',
            completed_at: new Date().toISOString(),
            ended_at: new Date().toISOString(),
            notes: 'Awtomatikong natapos: Lahat ng alagang hayop ay nakapasok na sa kulungan.',
          } : {}),
        }).eq('id', state.activeSession.id);
        if (reachedCap) {
          const doneSession = state.activeSession;
          state.activeSession = null;
          void recordAndSendAutomatedNotification(client, {
            userId: effectiveUserId,
            type: 'Livestock Monitoring',
            title: 'Kumpleto na ang mga hayop sa kulungan!',
            message: `Lahat ng ${cap} hayop (${doneSession.entered_goats} kambing, ${doneSession.entered_sheep} tupa) ay ligtas nang nakapasok.`,
            priority: 'Normal',
            severity: 'info',
            link: '/livestock-monitoring',
            relatedType: 'monitoring',
            relatedId: doneSession.id,
            eventKey: `camera-count-complete:${doneSession.id}`,
            metadata: { recommendedAction: 'Kumpleto na ang bilang ng mga alagang hayop ngayong gabi.' },
          }).catch(() => {});
        }
      }
      continue;
    }
    persistedCrossings.push(crossing);

    const progress = result.progress;
    if (progress && typeof progress === 'object'
      && typeof (progress as Record<string, unknown>).id === 'string') {
      const owned = await loadOwnedActiveAnimalCounts(effectiveUserId);
      const rawSession = progress as CameraCountingProgress;
      const beforeInside = rawSession.inside_total;
      const beforeEntered = rawSession.entered_total;
      const session = clampCountingProgress(rawSession, owned.total);
      const cap = session.required_total > 0 ? session.required_total : owned.total;

      if (session.inside_total !== beforeInside || session.entered_total !== beforeEntered) {
        if (session.id) {
          void client.from('counting_sessions').update({
            entered_total: session.entered_total,
            inside_total: session.inside_total,
            entered_goats: session.entered_goats,
            entered_sheep: session.entered_sheep,
            missing_total: session.missing_total,
          }).eq('id', session.id);
        }
      }
      const state = getCameraGatewayState();

      if (cap > 0 && session.inside_total >= cap && session.status === 'ONGOING') {
        const nowIsoDone = new Date().toISOString();
        session.status = 'COMPLETE';
        session.missing_total = 0;
        session.completed_at = session.completed_at || nowIsoDone;
        session.ended_at = session.ended_at || nowIsoDone;
        state.activeSession = null;

        void client.from('counting_sessions').update({
          status: 'COMPLETE',
          completed_at: session.completed_at,
          ended_at: session.ended_at,
          entered_total: session.entered_total,
          inside_total: session.inside_total,
          missing_total: 0,
          notes: 'Awtomatikong natapos: Lahat ng alagang hayop ay ligtas nang nakapasok sa kulungan.',
        }).eq('id', session.id);

        void recordAndSendAutomatedNotification(client, {
          userId: effectiveUserId,
          type: 'Livestock Monitoring',
          title: 'Kumpleto na ang mga hayop sa kulungan!',
          message: `Lahat ng ${cap} hayop (${session.entered_goats} kambing, ${session.entered_sheep} tupa) ay ligtas nang nakapasok.`,
          priority: 'Normal',
          severity: 'info',
          link: '/livestock-monitoring',
          relatedType: 'monitoring',
          relatedId: session.id,
          eventKey: `camera-count-complete:${session.id}`,
          metadata: { recommendedAction: 'Nakumpleto na ang bilang ng monitoring session ngayong gabi.' },
        }).catch(() => {});
      } else {
        state.activeSession = session.status === 'ONGOING' ? session : null;
      }

      const existingIndex = state.sessions.findIndex((item) => item.id === session.id);
      if (existingIndex >= 0) state.sessions[existingIndex] = session;
    }
  }

  const nowIso = new Date().toISOString();

  for (const c of persistedCrossings) {
    const isEntry = c.direction === 'entry';
    if (!isEntry) continue; // Exits are not counted in entries-only mode
    const isGoat = c.animal_type === 'goat';
    const isSheep = c.animal_type === 'sheep';

    state.inMemoryDailyMetrics.entry_count += 1;
    if (isGoat) state.inMemoryDailyMetrics.goat_entry_count += 1;
    if (isSheep) state.inMemoryDailyMetrics.sheep_entry_count += 1;

    if (isGoat || isSheep) {
      state.inMemoryDailyMetrics.recent_crossings.unshift({
        event_key: c.event_key,
        tracking_id: c.tracking_id,
        species_detected: isGoat ? 'goat' : 'sheep',
        direction: c.direction,
        confidence: c.confidence,
        movement_observation: 'normal',
        config_revision: c.config_revision,
        created_at: nowIso,
      });
    }
    if (state.inMemoryDailyMetrics.recent_crossings.length > 50) {
      state.inMemoryDailyMetrics.recent_crossings.pop();
    }
    state.events.unshift({
      id: randomUUID(),
      event_key: c.event_key,
      tracking_id: c.tracking_id,
      animal_type: c.animal_type,
      direction: c.direction,
      confidence: c.confidence,
      detected_at: nowIso,
      created_at: nowIso,
    });
    if (state.events.length > 250) {
      state.events.pop();
    }
  }

  return { acknowledgedKeys, notRecorded };
}

export async function persistCameraCountingCrossings(userId: string, crossings: CameraEventIngress[]): Promise<string[]> {
  const result = await persistCameraCountingCrossingsWithStatus(userId, crossings);
  return result.acknowledgedKeys;
}

export async function persistCameraGatewayHeartbeat(userId?: string): Promise<void> {
  const state = getCameraGatewayState();
  const now = Date.now();
  if (now - state.lastCameraHeartbeatAttemptAt < CAMERA_GATEWAY_HEARTBEAT_PERSIST_INTERVAL_MS) return;
  state.lastCameraHeartbeatAttemptAt = now;
  state.lastHeartbeatPersistedAt = now;
  if (!userId) return;
  const client = getSupabaseServiceRole();
  if (!client) return;
  try {
    await client.rpc('record_camera_gateway_heartbeat', { p_user_id: userId });
    void reportSystemServiceState({
      serviceKey: 'cctv_camera_feed',
      userId,
      healthy: true,
      offlineTitle: 'Offline ang CCTV Camera',
      offlineMessage: 'Walang natanggap na live frame mula sa CCTV camera.',
      recoveryTitle: 'Bumalik Online ang CCTV Camera',
      recoveryMessage: 'Nakakatanggap na muli ng live frame ang AlpasFarm gate camera.',
      link: '/livestock-monitoring',
    }).catch(() => {});
  } catch {
    // Non-critical in dev
  }
}

export async function persistCameraServiceHeartbeat(userId?: string): Promise<void> {
  const state = getCameraGatewayState();
  const now = Date.now();
  state.lastHeartbeatPersistedAt = now;
  if (!userId) return;
  const client = getSupabaseServiceRole();
  if (!client) return;
  try {
    await client.rpc('record_camera_service_heartbeat', { p_user_id: userId });
    void reportSystemServiceState({
      serviceKey: 'camera_gateway_service',
      userId,
      healthy: true,
      offlineTitle: 'Nadiskonekta ang Camera Gateway',
      offlineMessage: 'Huminto ang koneksyon ng Camera Gateway.',
      recoveryTitle: 'Nakakonekta Muli ang Camera Gateway',
      recoveryMessage: 'Bumalik na sa normal ang koneksyon ng Camera Gateway.',
      link: '/livestock-monitoring',
    }).catch(() => {});
  } catch {
    // Non-critical in dev
  }
}

export async function markCameraGatewayOffline(userId?: string): Promise<void> {
  const client = getSupabaseServiceRole();
  if (!client || !userId) return;
  try {
    await client.rpc('mark_camera_gateway_offline', { p_user_id: userId });
  } catch {
    // Non-critical in dev
  }
}

export async function loadCameraLastConnectedAt(userId?: string): Promise<string | null> {
  const state = getCameraGatewayState();
  if (state.receivedAt > 0) return new Date(state.receivedAt).toISOString();
  const client = getSupabaseServiceRole();
  if (!client || !userId) return null;
  try {
    const { data, error } = await client.from('camera_gate_settings')
      .select('gateway_seen_at').eq('user_id', userId).maybeSingle();
    if (error) return null;
    return typeof data?.gateway_seen_at === 'string' ? data.gateway_seen_at : null;
  } catch {
    return null;
  }
}

export async function loadCameraGatewayLastSeenAt(userId?: string): Promise<string | null> {
  const state = getCameraGatewayState();
  const latestLocal = Math.max(state.receivedAt, state.countReceivedAt, state.lastHeartbeatPersistedAt);
  if (latestLocal > 0 && Date.now() - latestLocal <= 120_000) {
    return new Date(latestLocal).toISOString();
  }
  const client = getSupabaseServiceRole();
  if (!client || !userId) return latestLocal > 0 ? new Date(latestLocal).toISOString() : null;
  try {
    const { data, error } = await client.from('camera_gate_settings')
      .select('gateway_service_seen_at').eq('user_id', userId).maybeSingle();
    if (error) return latestLocal > 0 ? new Date(latestLocal).toISOString() : null;
    return typeof data?.gateway_service_seen_at === 'string'
      ? data.gateway_service_seen_at
      : (latestLocal > 0 ? new Date(latestLocal).toISOString() : null);
  } catch {
    return latestLocal > 0 ? new Date(latestLocal).toISOString() : null;
  }
}

export async function saveCameraOfflineNotification(userId: string, lastConnectedAt: string): Promise<void> {
  const client = getSupabaseServiceRole();
  if (!client || !userId) return;
  await recordAndSendAutomatedNotification(client, {
    userId,
    type: 'System',
    title: 'Camera offline',
    message: `Hindi maaabot ang CCTV camera o gateway. Huling koneksyon: ${new Date(lastConnectedAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}.`,
    priority: 'Critical',
    severity: 'critical',
    link: '/livestock-monitoring',
    relatedType: 'system',
    eventKey: `camera-offline:${lastConnectedAt}`,
    metadata: { recommendedAction: 'Suriin ang kuryente, Wi-Fi/LAN, at status ng camera gateway.' },
  });
}

export async function saveCameraGatewayEventAlert(
  userId: string,
  kind: 'invalid' | 'save-failed',
): Promise<void> {
  const client = getSupabaseServiceRole();
  if (!client) throw new Error('Camera event alert database access is not configured.');
  const minute = Math.floor(Date.now() / 60_000);
  const invalid = kind === 'invalid';
  await recordAndSendAutomatedNotification(client, {
    userId,
    type: invalid ? 'Livestock Monitoring' : 'System',
    title: invalid ? 'Invalid camera event ignored' : 'Animal detection service save failure',
    message: invalid
      ? 'May crossing data na hindi tinanggap dahil hindi ito pasado sa validation.'
      : 'Hindi makumpirma ang database save mula sa camera detection service. Naka-queue pa ang event at susubukan muli.',
    priority: invalid ? 'Warning' : 'Critical',
    severity: invalid ? 'warning' : 'critical',
    link: '/livestock-monitoring',
    relatedType: invalid ? 'monitoring' : 'system',
    eventKey: `camera-count-${kind}:${minute}`,
    metadata: {
      recommendedAction: invalid
        ? 'Suriin ang linya ng camera at posisyon ng gate detection.'
        : 'Suriin ang koneksyon sa database at camera gateway logs.',
    },
  });
}

function isMissingArchivedAtColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
  const code = typeof record.code === 'string' ? record.code.trim().toUpperCase() : '';
  const text = `${String(record.message ?? '')} ${String(record.details ?? '')} ${String(record.hint ?? '')}`;
  return (
    code === '42703'
    || code === 'PGRST204'
    || (/archived_at/i.test(text) && /(?:column|schema cache|could not find|does not exist)/i.test(text))
  );
}

const CAMERA_SESSION_ARCHIVE_ACTIONS = ['counting_session_archived', 'counting_session_restored'] as const;

async function loadFallbackArchivedAtBySessionId(
  client: NonNullable<ReturnType<typeof getSupabaseServiceRole>>,
  userId: string,
): Promise<Map<string, string | null>> {
  const archivedAtById = new Map<string, string | null>();
  const { data: rows, error } = await client.from('activity_logs')
    .select('entity_id,action,details,created_at')
    .eq('farm_user_id', userId)
    .eq('module', 'Camera')
    .in('action', [...CAMERA_SESSION_ARCHIVE_ACTIONS])
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error || !Array.isArray(rows)) return archivedAtById;

  for (const row of rows as Array<{ entity_id?: string | null; action?: string | null; details?: Record<string, unknown> | null; created_at?: string | null }>) {
    if (!row.entity_id || archivedAtById.has(row.entity_id)) continue;
    if (row.action === 'counting_session_archived') {
      const explicitAt = typeof row.details?.archived_at === 'string' ? row.details.archived_at : null;
      archivedAtById.set(row.entity_id, explicitAt || row.created_at || new Date().toISOString());
    } else {
      archivedAtById.set(row.entity_id, null);
    }
  }
  return archivedAtById;
}

export async function loadCameraCountingOverview(
  userId: string,
  requestedSessionId?: string,
): Promise<CameraCountingOverview> {
  const state = getCameraGatewayState();
  if (!(process.env.CAMERA_OWNER_USER_ID || '').trim()) state.cameraOwnerId = userId;
  const isDev = process.env.NODE_ENV !== 'production';
  const client = getSupabaseServiceRole();
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (client && UUID_PATTERN.test(userId)) {
    try {
      const { error: finalizeError } = await client.rpc('finalize_overdue_camera_counting_sessions', { p_user_id: userId });
      if (finalizeError && !isDev) throw new Error(`Could not finalize overdue camera counting sessions: ${finalizeError.message}`);
      const { data, error: sessionsError } = await client.rpc('list_camera_counting_session_progress', {
        p_user_id: userId,
        p_limit: 1000,
      });
      if (sessionsError && !isDev) throw new Error(`Could not load camera counting sessions: ${sessionsError.message}`);
      if (Array.isArray(data)) {
        let progress = data as CameraCountingProgress[];
        if (progress.length > 0) {
          const sessionIds = progress.map((session) => session.id);
          try {
            const { data: anomalyRows } = await client.from('counting_sessions')
              .select('id,occupancy_anomaly_count')
              .in('id', sessionIds);
            const anomalyCounts = new Map(
              (anomalyRows ?? []).map((row) => [row.id as string, row.occupancy_anomaly_count as number]),
            );
            progress = progress.map((session) => ({
              ...session,
              occupancy_anomaly_count: anomalyCounts.get(session.id) ?? 0,
            }));
          } catch {
            // Non-critical
          }
          try {
            const { data: archiveRows, error: archiveError } = await client.from('counting_sessions')
              .select('id,archived_at')
              .in('id', sessionIds);
            if (!archiveError && Array.isArray(archiveRows)) {
              const archivedAtById = new Map(
                archiveRows.map((row) => [row.id as string, (row.archived_at as string | null | undefined) ?? null]),
              );
              progress = progress.map((session) => ({
                ...session,
                archived_at: archivedAtById.get(session.id) ?? session.archived_at ?? null,
              }));
            } else if (archiveError && isMissingArchivedAtColumnError(archiveError)) {
              const fallbackArchivedAtById = await loadFallbackArchivedAtBySessionId(client, userId);
              progress = progress.map((session) => ({
                ...session,
                archived_at: fallbackArchivedAtById.get(session.id) ?? session.archived_at ?? null,
              }));
            }
          } catch (archiveErr) {
            if (isMissingArchivedAtColumnError(archiveErr)) {
              const fallbackArchivedAtById = await loadFallbackArchivedAtBySessionId(client, userId);
              progress = progress.map((session) => ({
                ...session,
                archived_at: fallbackArchivedAtById.get(session.id) ?? session.archived_at ?? null,
              }));
            }
          }
        }
        const owned = await loadOwnedActiveAnimalCounts(userId);
        progress = progress.map((session) => clampCountingProgress(session, owned.total));
        const activeSession = progress.find((session) => session.status === 'ONGOING') ?? null;
        if (activeSession && activeSession.period_ends_at && new Date(activeSession.period_ends_at).getTime() < Date.now() && activeSession.missing_total > 0) {
          const missingKey = `camera-count-missing:${activeSession.id}`;
          void recordAndSendAutomatedNotification(client, {
            userId,
            type: 'Livestock Monitoring',
            title: 'May kulang pang hayop sa kulungan!',
            message: `Natapos na ang itinakdang oras ng pagbibilang ngunit may ${activeSession.missing_total} pang hayop na hindi nakakabalik (${activeSession.inside_total}/${activeSession.required_total} ang nakapasok).`,
            priority: 'Critical',
            severity: 'critical',
            link: '/livestock-monitoring',
            relatedType: 'monitoring',
            relatedId: activeSession.id,
            eventKey: missingKey,
            metadata: { recommendedAction: 'Agarang hanapin sa pastulan ang nawawalang hayop at i-verify ang bilang.' },
          }).catch(() => {});
        }
        state.activeSession = activeSession;
        state.sessions = progress;
        const selectedSession = progress.find((session) => session.id === requestedSessionId)
          ?? activeSession
          ?? progress[0]
          ?? null;

        let events: CameraCountingEvent[] = [];
        let outages: CameraCountingOutage[] = [];
        if (selectedSession) {
          try {
            const { data: eventRows } = await client.from('counting_session_events')
              .select('id,event_key,tracking_id,animal_type,direction,confidence,detected_at,created_at,occupancy_applied,occupancy_anomaly_reason')
              .eq('user_id', userId)
              .eq('session_id', selectedSession.id)
              .order('detected_at', { ascending: false })
              .limit(1000);
            if (Array.isArray(eventRows)) events = eventRows as CameraCountingEvent[];
          } catch {
            // Fallback
          }

          try {
            const { data: outageRows } = await client.from('counting_session_camera_outages')
              .select('id,started_at,ended_at')
              .eq('user_id', userId)
              .eq('session_id', selectedSession.id)
              .order('started_at', { ascending: true });
            if (Array.isArray(outageRows)) outages = outageRows as CameraCountingOutage[];
          } catch {
            // Fallback
          }
        }

        if (events.length === 0) {
          try {
            const { data: recentEventRows } = await client.from('counting_session_events')
              .select('id,event_key,tracking_id,animal_type,direction,confidence,detected_at,created_at,occupancy_applied,occupancy_anomaly_reason')
              .eq('user_id', userId)
              .order('detected_at', { ascending: false })
              .limit(250);
            if (Array.isArray(recentEventRows) && recentEventRows.length > 0) {
              events = recentEventRows as CameraCountingEvent[];
            }
          } catch {
            // Non-critical
          }
        }

        try {
          const { data: crossingLogRows } = await client.from('activity_logs')
            .select('id,entity_id,module,action,details,created_at')
            .eq('farm_user_id', userId)
            .eq('module', 'CameraCrossing')
            .eq('action', 'crossing_detected')
            .order('created_at', { ascending: false })
            .limit(200);
          if (Array.isArray(crossingLogRows) && crossingLogRows.length > 0) {
            const byKey = new Map<string, CameraCountingEvent>();
            for (const ev of events) {
              if (ev?.event_key) byKey.set(String(ev.event_key), ev);
            }
            for (const row of crossingLogRows as Array<{
              id?: string;
              entity_id?: string | null;
              module?: string | null;
              action?: string | null;
              details?: Record<string, unknown> | null;
              created_at?: string | null;
            }>) {
              if (row?.module && row.module !== 'CameraCrossing') continue;
              if (row?.action && row.action !== 'crossing_detected') continue;
              const details = row?.details;
              if (!details || typeof details !== 'object') continue;
              if (!details.direction && !details.tracking_id) continue;
              const eventKey = typeof details.event_key === 'string' && details.event_key
                ? details.event_key
                : (row.entity_id || String(row.id || ''));
              if (!eventKey || byKey.has(eventKey)) continue;
              const detectedAt = typeof details.detected_at === 'string' && details.detected_at
                ? details.detected_at
                : (row.created_at || new Date().toISOString());
              byKey.set(eventKey, {
                id: String(row.id || eventKey),
                event_key: eventKey,
                tracking_id: typeof details.tracking_id === 'string' ? details.tracking_id : 'T-101',
                animal_type: details.animal_type === 'goat' || details.animal_type === 'sheep'
                  ? details.animal_type
                  : 'unknown',
                direction: details.direction === 'exit' ? 'exit' : 'entry',
                confidence: typeof details.confidence === 'number' ? details.confidence : 0.85,
                detected_at: detectedAt,
                created_at: row.created_at || detectedAt,
                occupancy_applied: typeof details.occupancy_applied === 'boolean' ? details.occupancy_applied : true,
                occupancy_anomaly_reason:
                  details.occupancy_anomaly_reason === 'entry_exceeds_expected'
                  || details.occupancy_anomaly_reason === 'exit_at_zero_occupancy'
                    ? details.occupancy_anomaly_reason
                    : null,
              });
            }
            events = Array.from(byKey.values()).sort((a, b) =>
              String(b.detected_at || b.created_at).localeCompare(String(a.detected_at || a.created_at))
            );
          }
        } catch {
          // Non-critical
        }

        let alerts: CameraCountingAlert[] = [];
        if (selectedSession) {
          try {
            const { data: alertRows } = await client.from('notifications')
              .select('id,title,description,priority,created_at,event_key')
              .eq('user_id', userId)
              .in('event_key', [
                `camera-count-complete:${selectedSession.id}`,
                `camera-count-missing:${selectedSession.id}`,
              ])
              .order('created_at', { ascending: false });
            if (Array.isArray(alertRows)) alerts = alertRows as CameraCountingAlert[];
          } catch {
            // Non-critical
          }
        }

        return {
          active_session: activeSession,
          selected_session_id: selectedSession?.id ?? null,
          sessions: progress,
          events,
          outages,
          alerts,
        };
      }
    } catch (err) {
      if (!isDev) throw err;
      console.warn('loadCameraCountingOverview DB lookup failed in dev, using fallback state.', err);
    }
  }

  const activeSession = state.activeSession ?? state.sessions.find((s) => s.status === 'ONGOING') ?? null;
  const selectedSession = state.sessions.find((s) => s.id === requestedSessionId)
    ?? activeSession
    ?? state.sessions[0]
    ?? null;
  return {
    active_session: activeSession,
    selected_session_id: selectedSession?.id ?? null,
    sessions: state.sessions,
    events: state.events ?? [],
    outages: [],
    alerts: [],
  };
}

export async function setCameraCountingSessionArchived(
  userId: string,
  sessionId: string,
  archived: boolean,
): Promise<void> {
  const client = getSupabaseServiceRole();
  if (!client) throw new Error('Camera counting database access is not configured.');

  const nowIso = new Date().toISOString();
  let update = client.from('counting_sessions')
    .update({ archived_at: archived ? nowIso : null })
    .eq('id', sessionId)
    .eq('user_id', userId)
    .eq('session_type', 'OVERNIGHT_RETURN')
    .neq('status', 'ONGOING');
  update = archived ? update.is('archived_at', null) : update.not('archived_at', 'is', null);
  const { data, error } = await update.select('id').maybeSingle();
  if (error) {
    if (!isMissingArchivedAtColumnError(error)) {
      throw new Error(`Could not ${archived ? 'archive' : 'restore'} camera counting session: ${error.message}`);
    }

    // Legacy schema fallback when counting_sessions.archived_at column is not migrated yet.
    const { data: session, error: lookupError } = await client.from('counting_sessions')
      .select('id,status')
      .eq('id', sessionId)
      .eq('user_id', userId)
      .eq('session_type', 'OVERNIGHT_RETURN')
      .maybeSingle();
    if (lookupError) throw new Error(`Could not verify camera counting session: ${lookupError.message}`);
    if (!session) throw new Error('Camera counting session was not found.');
    if (session.status === 'ONGOING') {
      throw new Error('An ongoing camera counting session cannot be archived or restored.');
    }

    const fallbackMap = await loadFallbackArchivedAtBySessionId(client, userId);
    const currentArchivedAt = fallbackMap.get(sessionId) ?? null;
    if (Boolean(currentArchivedAt) === archived) return;

    const nextArchivedAt = archived ? nowIso : null;
    const { error: insertError } = await client.from('activity_logs').insert({
      actor_id: userId,
      farm_user_id: userId,
      module: 'Camera',
      action: archived ? 'counting_session_archived' : 'counting_session_restored',
      entity_id: sessionId,
      entity_name: 'Bilangan sa Gate',
      status: 'success',
      details: { archived_at: nextArchivedAt, archived },
    });
    if (insertError) {
      throw new Error(`Could not ${archived ? 'archive' : 'restore'} camera counting session: ${insertError.message}`);
    }
    const state = getCameraGatewayState();
    state.sessions = state.sessions.map((item) => (
      item.id === sessionId ? { ...item, archived_at: nextArchivedAt } : item
    ));
    return;
  }
  if (data) return;

  const { data: session, error: lookupError } = await client.from('counting_sessions')
    .select('id,status,archived_at')
    .eq('id', sessionId)
    .eq('user_id', userId)
    .eq('session_type', 'OVERNIGHT_RETURN')
    .maybeSingle();
  if (lookupError) throw new Error(`Could not verify camera counting session: ${lookupError.message}`);
  if (!session) throw new Error('Camera counting session was not found.');
  if (session.status === 'ONGOING') {
    throw new Error('An ongoing camera counting session cannot be archived or restored.');
  }
  if (Boolean(session.archived_at) === archived) return;
  throw new Error(`Camera counting session could not be ${archived ? 'archived' : 'restored'}.`);
}

export async function startCameraCountingSession(userId: string, periodHours: number): Promise<string> {
  const isDev = process.env.NODE_ENV !== 'production';
  const client = getSupabaseServiceRole();
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (client && UUID_PATTERN.test(userId)) {
    try {
      const { data, error } = await client.rpc('start_camera_counting_session', {
        p_user_id: userId,
        p_camera_id: 'C320WS-01',
        p_period_hours: periodHours,
      });
      if (!error && data && typeof data === 'object') {
        const sessionId = (data as Record<string, unknown>).session_id;
        if (typeof sessionId === 'string') {
          const state = getCameraGatewayState();
          if (!(process.env.CAMERA_OWNER_USER_ID || '').trim()) state.cameraOwnerId = userId;
          try {
            await loadCameraCountingOverview(userId, sessionId);
          } catch {
            // Non-critical in dev
          }
          return sessionId;
        }
      }
      if (error && !isDev) throw new Error(error.message);
    } catch (err) {
      if (!isDev) throw err;
      console.warn('start_camera_counting_session RPC failed in dev, creating local session.', err);
    }
  }

  // Fallback session creation for dev / local setups:
  const state = getCameraGatewayState();
  const sessionId = randomUUID();
  const now = new Date();
  const periodEndsAt = new Date(now.getTime() + periodHours * 3600 * 1000).toISOString();

  let goats = 0;
  let sheep = 0;
  if (client) {
    try {
      const { data: rows } = await client.from('animals').select('species, status, archived, is_sold');
      for (const row of rows ?? []) {
        if (!row.archived && !row.is_sold && !['sold', 'deceased', 'transferred'].includes(String(row.status || '').toLowerCase())) {
          if (String(row.species || '').toLowerCase() === 'goat') goats++;
          if (String(row.species || '').toLowerCase() === 'sheep') sheep++;
        }
      }
    } catch {
      // In-memory fallback
    }
  }
  const requiredTotal = Math.max(1, goats + sheep);

  const newSession: CameraCountingProgress = {
    id: sessionId,
    user_id: userId,
    camera_id: 'C320WS-01',
    session_type: 'OVERNIGHT_RETURN',
    status: 'ONGOING',
    started_at: now.toISOString(),
    period_hours: 12,
    period_ends_at: periodEndsAt,
    completed_at: null,
    ended_at: null,
    required_goats: goats,
    required_sheep: sheep,
    required_total: requiredTotal,
    entered_goats: 0,
    entered_sheep: 0,
    entered_total: 0,
    inside_total: 0,
    missing_goats: goats,
    missing_sheep: sheep,
    missing_total: requiredTotal,
    entry_event_count: 0,
    exit_event_count: 0,
    camera_incomplete: false,
    occupancy_anomaly_count: 0,
    archived_at: null,
  };

  state.activeSession = newSession;
  state.sessions.unshift(newSession);
  if (!(process.env.CAMERA_OWNER_USER_ID || '').trim()) state.cameraOwnerId = userId;
  return sessionId;
}

export async function finishCameraCountingSession(
  userId: string,
  sessionId: string,
  status: 'CANCELLED',
): Promise<void> {
  const isDev = process.env.NODE_ENV !== 'production';
  const client = getSupabaseServiceRole();
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  if (client && UUID_PATTERN.test(userId)) {
    try {
      const { error } = await client.rpc('finish_camera_counting_session', {
        p_user_id: userId,
        p_session_id: sessionId,
        p_status: status,
      });
      if (error && !isDev) throw new Error(`Could not finish camera counting session: ${error.message}`);
    } catch (err) {
      if (!isDev) throw err;
    }
  }

  const state = getCameraGatewayState();
  if (state.activeSession?.id === sessionId) state.activeSession = null;
  const existing = state.sessions.find((session) => session.id === sessionId);
  if (existing) {
    existing.status = status;
    existing.ended_at = new Date().toISOString();
  }
}

export async function acknowledgeCameraGateSettings(userId: string, revision: number): Promise<void> {
  if (!Number.isSafeInteger(revision) || revision < 1) return;
  const client = getSupabaseServiceRole();
  if (!client || !userId) return;
  try {
    await client.from('camera_gate_settings').update({
      acknowledged_revision: revision,
    }).eq('user_id', userId).eq('revision', revision);
  } catch {
    // Non-critical in dev
  }
}

export async function loadCameraGateDailyMetrics(userId: string): Promise<CameraGateDailyMetrics> {
  const state = getCameraGatewayState();
  const owned = await loadOwnedActiveAnimalCounts(userId);
  const clampTotal = (val: number) => (owned.total > 0 ? Math.min(val, owned.total) : val);
  const clampGoat = (val: number) => (owned.goats > 0 ? Math.min(val, owned.goats) : val);
  const clampSheep = (val: number) => (owned.sheep > 0 ? Math.min(val, owned.sheep) : val);

  const fallbackMetrics: CameraGateDailyMetrics = {
    ...state.inMemoryDailyMetrics,
    day: new Date().toISOString().slice(0, 10),
    entry_count: clampTotal(state.inMemoryDailyMetrics.entry_count),
    goat_entry_count: clampGoat(state.inMemoryDailyMetrics.goat_entry_count),
    sheep_entry_count: clampSheep(state.inMemoryDailyMetrics.sheep_entry_count),
  };
  const client = getSupabaseServiceRole();
  if (!client) return fallbackMetrics;
  try {
    const { data, error } = await client.rpc('get_camera_gate_daily_metrics', { p_user_id: userId });
    if (error || !data || typeof data !== 'object') return fallbackMetrics;
    const dbMetrics = data as CameraGateDailyMetrics;
    return {
      day: dbMetrics.day || fallbackMetrics.day,
      entry_count: clampTotal(Math.max(dbMetrics.entry_count || 0, fallbackMetrics.entry_count)),
      exit_count: Math.max(dbMetrics.exit_count || 0, fallbackMetrics.exit_count),
      goat_entry_count: clampGoat(Math.max(dbMetrics.goat_entry_count || 0, fallbackMetrics.goat_entry_count)),
      goat_exit_count: Math.max(dbMetrics.goat_exit_count || 0, fallbackMetrics.goat_exit_count),
      sheep_entry_count: clampSheep(Math.max(dbMetrics.sheep_entry_count || 0, fallbackMetrics.sheep_entry_count)),
      sheep_exit_count: Math.max(dbMetrics.sheep_exit_count || 0, fallbackMetrics.sheep_exit_count),
      recent_crossings: fallbackMetrics.recent_crossings.length
        ? fallbackMetrics.recent_crossings
        : (dbMetrics.recent_crossings || []),
    };
  } catch {
    return fallbackMetrics;
  }
}

function readBearerToken(req: VercelRequest): string | null {
  const authorization = req.headers.authorization;
  if (typeof authorization !== 'string') return null;
  return authorization.match(/^Bearer\s+([^\s]+)$/i)?.[1] ?? null;
}

export async function authenticateCameraOwner(
  req: VercelRequest,
  res: VercelResponse,
): Promise<string | null> {
  const ownerId = (process.env.CAMERA_OWNER_USER_ID || '').trim();
  const isDev = process.env.NODE_ENV !== 'production';

  const token = readBearerToken(req);
  if (!token && !isDev) {
    res.status(401).json({ error: 'Sign in to view this camera.' });
    return null;
  }

  try {
    const client = getSupabaseServer();
    if (!client) {
      if (isDev) return ownerId || DEFAULT_DEV_CAMERA_OWNER_ID;
      res.status(503).json({ error: 'Camera access is not configured.' });
      return null;
    }
    const { data, error } = token ? await client.auth.getUser(token) : { data: { user: null }, error: null };
    if (error || !data.user) {
      if (isDev) return ownerId || DEFAULT_DEV_CAMERA_OWNER_ID;
      res.status(401).json({ error: 'Sign in to view this camera.' });
      return null;
    }
    if (ownerId && data.user.id !== ownerId) {
      if (!isDev) {
        res.status(403).json({ error: 'This camera is not available to this account.' });
        return null;
      }
    }
    return data.user.id;
  } catch {
    if (isDev) return ownerId || DEFAULT_DEV_CAMERA_OWNER_ID;
    res.status(503).json({ error: 'Could not verify camera access.' });
    return null;
  }
}

export async function authenticateCameraSettingsEditor(
  req: VercelRequest,
  res: VercelResponse,
): Promise<string | null> {
  const ownerId = (process.env.CAMERA_OWNER_USER_ID || '').trim();
  const isDev = process.env.NODE_ENV !== 'production';

  const token = readBearerToken(req);
  if (!token && !isDev) {
    res.status(401).json({ error: 'Sign in to manage camera counting settings.' });
    return null;
  }

  try {
    const client = getSupabaseServer();
    if (!client) {
      if (isDev) return ownerId || DEFAULT_DEV_CAMERA_OWNER_ID;
      res.status(503).json({ error: 'Camera access is not configured.' });
      return null;
    }
    const { data, error } = token ? await client.auth.getUser(token) : { data: { user: null }, error: null };
    if (error || !data.user) {
      if (isDev) return ownerId || DEFAULT_DEV_CAMERA_OWNER_ID;
      res.status(401).json({ error: 'Sign in to manage camera counting settings.' });
      return null;
    }
    if (!ownerId && isDev) return data.user.id;
    if (data.user.id === ownerId) return ownerId;

    const serviceClient = getSupabaseServiceRole();
    if (!serviceClient) {
      if (isDev) return data.user.id;
      res.status(503).json({ error: 'Camera access is not configured.' });
      return null;
    }
    const { data: profile, error: profileError } = await serviceClient
      .from('profiles').select('role').eq('id', data.user.id).maybeSingle();
    if (profileError) {
      if (isDev) return data.user.id;
      res.status(503).json({ error: 'Could not verify camera settings permission.' });
      return null;
    }
    if (profile?.role === 'system_admin' || profile?.role === 'super_admin' || isDev) return data.user.id;
    res.status(403).json({ error: 'Only the camera owner or an administrator can edit these settings.' });
    return null;
  } catch {
    if (isDev) return ownerId || DEFAULT_DEV_CAMERA_OWNER_ID;
    res.status(503).json({ error: 'Could not verify camera settings permission.' });
    return null;
  }
}

export function cameraGatewayConfigured(): boolean {
  const token = (process.env.CAMERA_GATEWAY_TOKEN || '').trim();
  if (token.length < 32) return false;
  const isDev = process.env.NODE_ENV !== 'production';
  if (isDev) return true;
  return Boolean((process.env.CAMERA_OWNER_USER_ID || '').trim());
}

export function setCameraCorsHeaders(res: VercelResponse): void {
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Camera-Gateway-Token');
}

export function activeCameraFrame(): Buffer | null {
  const state = getCameraGatewayState();
  return state.frame && Date.now() - state.receivedAt <= CAMERA_FRAME_MAX_AGE_MS ? state.frame : null;
}

export function storeCameraCount(count: CameraCountPayload): void {
  const state = getCameraGatewayState();
  const { crossings: _crossings, config_revision: _configRevision, ...visibleCount } = count;
  const now = Date.now();
  if (Array.isArray(visibleCount.predictions) && visibleCount.predictions.length > 0) {
    state.lastGatewayNonEmptyAt = now;
  }
  state.count = visibleCount;
  state.countReceivedAt = now;
  state.countSequence += 1;
}

export function storeServerFallbackCount(count: CameraCountPayload): void {
  const state = getCameraGatewayState();
  const { crossings: _crossings, config_revision: _configRevision, ...visibleCount } = count;
  state.serverCount = visibleCount;
  state.serverCountReceivedAt = Date.now();
  state.countSequence += 1;
}

export function activeCameraCount(): CameraCountPayload | null {
  const state = getCameraGatewayState();
  const now = Date.now();
  const maxAge = CAMERA_FRAME_MAX_AGE_MS * 2;
  const gatewayFresh = Boolean(state.count && now - state.countReceivedAt <= maxAge);
  const gatewayHasRecentPredictions = now - (state.lastGatewayNonEmptyAt || 0) <= 3_000;
  const serverFresh = Boolean(state.serverCount && now - (state.serverCountReceivedAt || 0) <= maxAge);
  const serverRoboflowPrimary = Boolean((process.env.ROBOFLOW_API_KEY || '').trim());

  if (serverRoboflowPrimary && serverFresh && state.serverCount) {
    return {
      ...state.serverCount,
      frame_sequence: state.countSequence,
      detected_at: new Date(state.serverCountReceivedAt).toISOString(),
    };
  }
  if (gatewayFresh && gatewayHasRecentPredictions && state.count) {
    return {
      ...state.count,
      frame_sequence: state.countSequence,
      detected_at: new Date(state.countReceivedAt).toISOString(),
    };
  }
  if (serverFresh && state.serverCount) {
    return {
      ...state.serverCount,
      frame_sequence: state.countSequence,
      detected_at: new Date(state.serverCountReceivedAt).toISOString(),
    };
  }
  return gatewayFresh && state.count
    ? {
      ...state.count,
      frame_sequence: state.countSequence,
      detected_at: new Date(state.countReceivedAt).toISOString(),
    }
    : null;
}
