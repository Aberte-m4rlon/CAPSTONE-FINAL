import type { CameraEventIngress } from './cameraGateway';

function validateCentroid(value: unknown): { x: number; y: number } | null {
  if (!value || typeof value !== 'object') return null;
  const point = value as Record<string, unknown>;
  if (Object.keys(point).some((key) => key !== 'x' && key !== 'y')
    || typeof point.x !== 'number' || !Number.isFinite(point.x) || point.x < 0 || point.x > 1
    || typeof point.y !== 'number' || !Number.isFinite(point.y) || point.y < 0 || point.y > 1) return null;
  return { x: point.x, y: point.y };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_CROSSING_FIELDS = new Set([
  'session_id', 'event_key', 'tracking_id', 'animal_type', 'direction', 'event_type',
  'crossing_direction', 'previous_side', 'current_side', 'previous_centroid', 'current_centroid', 'line_y', 'crossing_margin',
  'frame_width', 'frame_height', 'minimum_displacement_px', 'track_state', 'validation_status',
  'confidence', 'config_revision',
]);

function validateSingleCrossing(item: Record<string, unknown>): CameraEventIngress | null {
  if (Object.keys(item).some((key) => !ALLOWED_CROSSING_FIELDS.has(key))) return null;
  const sessionId = item.session_id;
  const rawTid = item.tracking_id;
  const trackingIdStr = typeof rawTid === 'number' ? String(rawTid) : typeof rawTid === 'string' ? rawTid : '';
  const validTid = Boolean(trackingIdStr && /^(?:T-)?[A-Za-z0-9_-]{1,36}$/.test(trackingIdStr));
  const previousCentroid = validateCentroid(item.previous_centroid);
  const currentCentroid = validateCentroid(item.current_centroid);
  const topToBottom = item.crossing_direction === 'top-to-bottom';
  if (typeof item.event_key !== 'string'
    || !UUID_PATTERN.test(item.event_key)
    || !(sessionId === null || (typeof sessionId === 'string' && UUID_PATTERN.test(sessionId)))
    || !validTid
    || (item.animal_type !== 'goat' && item.animal_type !== 'sheep' && item.animal_type !== 'unknown')
    || (item.direction !== 'entry' && item.direction !== 'exit')
    || (item.event_type !== 'ENTRY' && item.event_type !== 'EXIT')
    || (item.crossing_direction !== 'top-to-bottom' && item.crossing_direction !== 'bottom-to-top')
    || (item.previous_side !== 'top' && item.previous_side !== 'bottom')
    || (item.current_side !== 'top' && item.current_side !== 'bottom')
    || !previousCentroid || !currentCentroid
    || typeof item.line_y !== 'number' || !Number.isFinite(item.line_y) || item.line_y < 0.25 || item.line_y > 0.75
    || typeof item.crossing_margin !== 'number' || !Number.isFinite(item.crossing_margin) || item.crossing_margin < 0.001 || item.crossing_margin > 0.20
    || !Number.isInteger(item.frame_width) || (item.frame_width as number) < 1 || (item.frame_width as number) > 8192
    || !Number.isInteger(item.frame_height) || (item.frame_height as number) < 1 || (item.frame_height as number) > 8192
    || typeof item.minimum_displacement_px !== 'number' || !Number.isFinite(item.minimum_displacement_px)
    || item.minimum_displacement_px < 1 || item.minimum_displacement_px > 250
    || item.track_state !== 'ACTIVE' || item.validation_status !== 'confirmed'
    || item.event_type !== (item.direction === 'entry' ? 'ENTRY' : 'EXIT')
    || item.previous_side !== (topToBottom ? 'top' : 'bottom')
    || item.current_side !== (topToBottom ? 'bottom' : 'top')
    || (topToBottom && (previousCentroid.y > item.line_y - item.crossing_margin
      || currentCentroid.y < item.line_y + item.crossing_margin))
    || (!topToBottom && (previousCentroid.y < item.line_y + item.crossing_margin
      || currentCentroid.y > item.line_y - item.crossing_margin))
    || Math.abs(currentCentroid.y - previousCentroid.y) * Number(item.frame_height) < item.minimum_displacement_px
    || typeof item.confidence !== 'number' || !Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1
    || !Number.isSafeInteger(item.config_revision) || (item.config_revision as number) < 0) return null;

  return {
    session_id: sessionId as string | null,
    event_key: item.event_key,
    tracking_id: trackingIdStr.startsWith('T-') ? trackingIdStr : `T-${trackingIdStr}`,
    animal_type: item.animal_type,
    direction: item.direction,
    event_type: item.event_type,
    crossing_direction: item.crossing_direction,
    previous_side: item.previous_side,
    current_side: item.current_side,
    previous_centroid: previousCentroid,
    current_centroid: currentCentroid,
    line_y: item.line_y,
    crossing_margin: item.crossing_margin,
    frame_width: item.frame_width as number,
    frame_height: item.frame_height as number,
    minimum_displacement_px: item.minimum_displacement_px,
    track_state: 'ACTIVE',
    validation_status: 'confirmed',
    confidence: item.confidence,
    config_revision: item.config_revision as number,
  };
}

export interface PartitionedCrossings {
  valid: CameraEventIngress[];
  invalid: Array<{ event_key: string; reason: string }>;
}

/** Validate a crossing batch while quarantining per-item failures with valid UUID keys. */
export function partitionCrossings(value: unknown): PartitionedCrossings | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) return null;
  const crossingKeys = new Set<string>();
  const valid: CameraEventIngress[] = [];
  const invalid: Array<{ event_key: string; reason: string }> = [];

  for (const crossing of value) {
    if (!crossing || typeof crossing !== 'object' || Array.isArray(crossing)) return null;
    const item = crossing as Record<string, unknown>;
    if (typeof item.event_key !== 'string' || !UUID_PATTERN.test(item.event_key) || crossingKeys.has(item.event_key)) {
      return null;
    }
    crossingKeys.add(item.event_key);
    const parsed = validateSingleCrossing(item);
    if (parsed) valid.push(parsed);
    else invalid.push({ event_key: item.event_key, reason: 'invalid_crossing_evidence' });
  }
  return { valid, invalid };
}

export function validateCrossings(value: unknown): CameraEventIngress[] | null {
  if (Array.isArray(value) && value.length === 0) return [];
  const partitioned = partitionCrossings(value);
  if (!partitioned || partitioned.invalid.length > 0) return null;
  return partitioned.valid;
}
