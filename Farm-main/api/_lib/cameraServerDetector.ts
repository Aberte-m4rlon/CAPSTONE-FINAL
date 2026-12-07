import { randomUUID } from 'node:crypto';
import {
  cameraGatewayOwnerId,
  getCameraGatewayState,
  loadCameraGateSettings,
  persistCameraCountingCrossingsWithStatus,
  storeServerFallbackCount,
  type CameraCountPayload,
  type CameraEventIngress,
  type CameraGateSettings,
} from './cameraGateway';

interface RawMlPrediction {
  class?: unknown;
  confidence?: unknown;
  bbox?: { x1?: unknown; y1?: unknown; x2?: unknown; y2?: unknown };
}

interface RawMlResponse {
  success?: unknown;
  predictions?: RawMlPrediction[];
  model_version?: unknown;
  inference_ms?: unknown;
  image?: { width?: unknown; height?: unknown };
  night_mode?: unknown;
}

interface RawRoboflowPrediction {
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  confidence?: unknown;
  class?: unknown;
  class_name?: unknown;
}

interface RawRoboflowResponse {
  image?: { width?: unknown; height?: unknown };
  predictions?: RawRoboflowPrediction[];
  model_version?: unknown;
}

interface Box2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface FilteredDetection {
  species: 'goat' | 'sheep';
  confidence: number;
  bbox: Box2D;
  cx: number;
  cy: number;
}

interface ServerTrack {
  id: string;
  species: 'goat' | 'sheep';
  goatVotes: number;
  sheepVotes: number;
  confidence: number;
  bbox: Box2D;
  cx: number;
  cy: number;
  hits: number;
  misses: number;
  lastSeenAt: number;
  outsideCentroid: { x: number; y: number } | null;
  countedEntry: boolean;
}

interface RecentCountedMark {
  x: number;
  y: number;
  at: number;
}

interface ServerDetectorRuntime {
  inFlight: boolean;
  lastRunAt: number;
  lastProcessedFrameSeq: number;
  nextTrackNumber: number;
  tracks: Map<string, ServerTrack>;
  recentCounted: RecentCountedMark[];
  cachedSettings: CameraGateSettings | null;
  cachedSettingsAt: number;
  lastSummaryLogAt: number;
  lastErrorLogAt: number;
}

// High-contrast livestock prompts + negative background/person distractors.
// Distractors absorb people, buckets, bamboo, and fences so they never leak into goat/sheep boxes.
const ROBOFLOW_YOLO_WORLD_PROMPTS = [
  'goat animal',
  'sheep animal',
  'person',
  'blue bucket',
  'bamboo floor',
  'wood fence',
];

const runtimeGlobal = globalThis as typeof globalThis & {
  __alpasfarmCameraServerDetectorV1?: ServerDetectorRuntime;
};

function getDetectorRuntime(): ServerDetectorRuntime {
  runtimeGlobal.__alpasfarmCameraServerDetectorV1 ??= {
    inFlight: false,
    lastRunAt: 0,
    lastProcessedFrameSeq: 0,
    nextTrackNumber: 101,
    tracks: new Map(),
    recentCounted: [],
    cachedSettings: null,
    cachedSettingsAt: 0,
    lastSummaryLogAt: 0,
    lastErrorLogAt: 0,
  };
  const rt = runtimeGlobal.__alpasfarmCameraServerDetectorV1;
  rt.recentCounted ??= [];
  return rt;
}

export function resetServerDetectorTracks(): void {
  const rt = getDetectorRuntime();
  rt.tracks.clear();
  rt.recentCounted = [];
}

function computeIoU(a: Box2D, b: Box2D): { iou: number; containment: number } {
  const areaA = Math.max(1, (a.x2 - a.x1) * (a.y2 - a.y1));
  const areaB = Math.max(1, (b.x2 - b.x1) * (b.y2 - b.y1));
  const iw = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
  const ih = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
  const inter = iw * ih;
  if (inter <= 0) return { iou: 0, containment: 0 };
  return {
    iou: inter / (areaA + areaB - inter),
    containment: inter / Math.min(areaA, areaB),
  };
}

function normalizeSpeciesLabel(rawLabel: unknown): 'goat' | 'sheep' | null {
  if (typeof rawLabel !== 'string') return null;
  const label = rawLabel.trim().toLowerCase();
  if (!label) return null;
  if (label === 'goat' || label === 'goats' || label === 'kambing' || label.includes('goat')) return 'goat';
  if (label === 'sheep' || label === 'sheeps' || label === 'lamb' || label === 'tupa' || label.includes('sheep')) return 'sheep';
  return null;
}

function isPersonLabel(rawLabel: unknown): boolean {
  if (typeof rawLabel !== 'string') return false;
  const label = rawLabel.trim().toLowerCase();
  return label === 'person' || label === 'human' || label === 'man' || label === 'woman';
}

function getRoboflowConfig(): {
  apiKey: string;
  apiUrl: string;
  modelId: string;
  confidence: number;
  isYoloWorld: boolean;
  yoloWorldVersion: string;
} | null {
  const apiKey = (process.env.ROBOFLOW_API_KEY || '').trim();
  if (!apiKey) return null;
  const apiUrl = (process.env.ROBOFLOW_API_URL || 'https://serverless.roboflow.com').trim().replace(/\/+$/, '');
  const modelId = (process.env.ROBOFLOW_MODEL_ID || 'yolo_world/v2-l').trim().replace(/^\/+|\/+$/g, '');
  const yoloWorldMatch = modelId.match(/^yolo_world\/([A-Za-z0-9_-]+)$/i);
  const isYoloWorld = Boolean(yoloWorldMatch);
  if (!isYoloWorld && !/^[A-Za-z0-9_-]+\/[0-9]+$/.test(modelId)) return null;
  const defaultConf = isYoloWorld ? '0.35' : '0.40';
  const parsedConf = Number(process.env.ROBOFLOW_CONFIDENCE_THRESHOLD || defaultConf);
  const confidence = Number.isFinite(parsedConf) ? Math.min(0.95, Math.max(0.10, parsedConf)) : Number(defaultConf);
  return {
    apiKey,
    apiUrl,
    modelId,
    confidence,
    isYoloWorld,
    yoloWorldVersion: yoloWorldMatch ? yoloWorldMatch[1] : 'v2-l',
  };
}

function readJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 8 < buf.length) {
    if (buf[offset] !== 0xff) break;
    const marker = buf[offset + 1];
    offset += 2;
    if (marker === 0xd9 || marker === 0xda) break;
    const segmentLength = buf.readUInt16BE(offset);
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (width > 0 && height > 0) return { width, height };
      break;
    }
    if (segmentLength < 2) break;
    offset += segmentLength;
  }
  return null;
}

async function detectViaRoboflow(
  frameBuffer: Buffer,
  cfg: {
    apiKey: string;
    apiUrl: string;
    modelId: string;
    confidence: number;
    isYoloWorld: boolean;
    yoloWorldVersion: string;
  },
): Promise<{
  predictions: RawMlPrediction[];
  personBoxes: Box2D[];
  frameW: number;
  frameH: number;
  modelVersion: string;
  inferenceMs: number;
  nightMode: boolean;
}> {
  const started = Date.now();
  const base64Body = frameBuffer.toString('base64');
  let response: Response;
  if (cfg.isYoloWorld) {
    const url = `${cfg.apiUrl}/yolo_world/infer?api_key=${encodeURIComponent(cfg.apiKey)}`;
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image: { type: 'base64', value: base64Body },
        text: ROBOFLOW_YOLO_WORLD_PROMPTS,
        yolo_world_version_id: cfg.yoloWorldVersion,
        // Request slightly lower threshold so person distractors are reliably captured for suppression
        confidence: Math.max(0.18, cfg.confidence - 0.12),
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } else {
    const url = `${cfg.apiUrl}/${cfg.modelId}?api_key=${encodeURIComponent(cfg.apiKey)}&confidence=${Math.round(cfg.confidence * 100)}`;
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: base64Body,
      signal: AbortSignal.timeout(6_000),
    });
  }
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Roboflow HTTP ${response.status}: ${errText.slice(0, 160)}`);
  }
  const data = await response.json() as RawRoboflowResponse;
  if (!data || !Array.isArray(data.predictions)) {
    throw new Error('Roboflow returned no predictions array.');
  }
  const jpegDims = readJpegDimensions(frameBuffer);
  const frameW = Number.isInteger(data.image?.width) && Number(data.image?.width) > 0
    ? Number(data.image?.width)
    : (jpegDims?.width ?? 640);
  const frameH = Number.isInteger(data.image?.height) && Number(data.image?.height) > 0
    ? Number(data.image?.height)
    : (jpegDims?.height ?? 360);

  const predictions: RawMlPrediction[] = [];
  const personBoxes: Box2D[] = [];
  for (const item of data.predictions) {
    if (!item || typeof item !== 'object') continue;
    const cx = Number(item.x);
    const cy = Number(item.y);
    const bw = Number(item.width);
    const bh = Number(item.height);
    const conf = Number(item.confidence);
    if (![cx, cy, bw, bh, conf].every(Number.isFinite) || bw <= 0 || bh <= 0) continue;
    const bbox: Box2D = {
      x1: Math.max(0, cx - bw / 2),
      y1: Math.max(0, cy - bh / 2),
      x2: Math.min(frameW, cx + bw / 2),
      y2: Math.min(frameH, cy + bh / 2),
    };
    const rawLabel = item.class ?? item.class_name;
    if (isPersonLabel(rawLabel) && conf >= 0.25) {
      personBoxes.push(bbox);
      continue;
    }
    const species = normalizeSpeciesLabel(rawLabel);
    if (!species) continue;
    predictions.push({ class: species, confidence: conf, bbox });
  }
  return {
    predictions,
    personBoxes,
    frameW,
    frameH,
    modelVersion: `roboflow:${cfg.modelId}`,
    inferenceMs: Math.max(1, Date.now() - started),
    nightMode: false,
  };
}

function filterAndDedupePredictions(
  rawPredictions: RawMlPrediction[],
  personBoxes: Box2D[],
  frameW: number,
  frameH: number,
  nightMode: boolean,
  explicitMinConf?: number,
): FilteredDetection[] {
  const minConf = explicitMinConf ?? (nightMode ? 0.30 : 0.40);
  const frameArea = Math.max(1, frameW * frameH);
  const candidates: FilteredDetection[] = [];

  for (const item of rawPredictions) {
    if (!item || typeof item !== 'object') continue;
    const species = normalizeSpeciesLabel(item.class);
    const conf = typeof item.confidence === 'number' && Number.isFinite(item.confidence) ? item.confidence : -1;
    if (!species || conf < minConf || conf > 1) continue;
    const rawBox = item.bbox;
    if (!rawBox || typeof rawBox !== 'object') continue;
    const x1 = Number(rawBox.x1);
    const y1 = Number(rawBox.y1);
    const x2 = Number(rawBox.x2);
    const y2 = Number(rawBox.y2);
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
    const safeX1 = Math.max(0, Math.min(frameW - 1, x1));
    const safeY1 = Math.max(0, Math.min(frameH - 1, y1));
    const safeX2 = Math.min(frameW, Math.max(safeX1 + 1, x2));
    const safeY2 = Math.min(frameH, Math.max(safeY1 + 1, y2));
    const bw = safeX2 - safeX1;
    const bh = safeY2 - safeY1;
    const areaRatio = (bw * bh) / frameArea;
    // Reject tiny noise and unrealistic full-frame boxes
    if (bw < 28 || bh < 28 || areaRatio < 0.008 || areaRatio > 0.65) continue;
    const aspect = bw / Math.max(1, bh);
    if (aspect < 0.38 || aspect > 3.8) continue;

    const cx = ((safeX1 + safeX2) / 2) / frameW;
    const cy = ((safeY1 + safeY2) / 2) / frameH;
    // Exclude top ceiling/rafter strip matching camera-gateway DEFAULT_STATIC_BACKGROUND_REGIONS
    if (cy < 0.12) continue;

    const box: Box2D = { x1: safeX1, y1: safeY1, x2: safeX2, y2: safeY2 };
    // Never box or count a human caretaker walking through the gate
    const overlapsPerson = personBoxes.some((pBox) => {
      const { iou, containment } = computeIoU(box, pBox);
      return iou >= 0.22 || containment >= 0.40;
    });
    if (overlapsPerson) continue;

    candidates.push({ species, confidence: conf, bbox: box, cx, cy });
  }

  candidates.sort((a, b) => b.confidence - a.confidence);
  const kept: FilteredDetection[] = [];
  for (const det of candidates) {
    const overlaps = kept.some((existing) => {
      const { iou, containment } = computeIoU(det.bbox, existing.bbox);
      return iou >= 0.30 || containment >= 0.50;
    });
    if (!overlaps) kept.push(det);
  }
  return kept.slice(0, 50);
}

async function getCachedGateSettings(ownerId: string | null): Promise<CameraGateSettings> {
  const rt = getDetectorRuntime();
  const now = Date.now();
  if (rt.cachedSettings && now - rt.cachedSettingsAt < 5_000) {
    return rt.cachedSettings;
  }
  try {
    const loaded = await loadCameraGateSettings(ownerId ?? '');
    rt.cachedSettings = loaded;
    rt.cachedSettingsAt = now;
    return loaded;
  } catch {
    return rt.cachedSettings ?? {
      gate_line_y: 0.57,
      entry_flow: 'top-to-bottom',
      inside_side: 'bottom',
      revision: 0,
      acknowledged_revision: 0,
      gateway_seen_at: null,
      gateway_acknowledged: false,
      active_session_id: null,
    };
  }
}

async function runFallbackInferenceTick(): Promise<void> {
  const rt = getDetectorRuntime();
  const state = getCameraGatewayState();
  const roboflowCfg = getRoboflowConfig();
  const backendUrl = (process.env.ML_BACKEND_URL || '').trim().replace(/\/+$/, '');
  const apiSecret = (process.env.ML_API_SECRET || '').trim();
  const hasLocalMl = Boolean(backendUrl && apiSecret);
  if (!roboflowCfg && !hasLocalMl) return;

  const now = Date.now();
  if (!state.frame || now - state.receivedAt > 15_000) return;
  if (!roboflowCfg && now - (state.lastGatewayNonEmptyAt || 0) <= 3_000) return;
  if (state.sequence === rt.lastProcessedFrameSeq && now - rt.lastRunAt < 1_500) return;

  const hasActiveViewer = now - (state.lastClientPollAt || 0) <= 15_000 || state.activeStreams > 0;
  const hasOngoingSession = state.activeSession?.status === 'ONGOING';
  if (!hasActiveViewer && !hasOngoingSession) return;

  rt.inFlight = true;
  rt.lastRunAt = now;
  const frameBuffer = state.frame;
  const frameSeq = state.sequence;

  try {
    let rawPredictions: RawMlPrediction[] | null = null;
    let personBoxes: Box2D[] = [];
    let frameW = 640;
    let frameH = 360;
    let modelVersion = 'server-ml-fallback';
    let inferenceMs = 0;
    let nightMode = false;
    let explicitMinConf: number | undefined;

    if (roboflowCfg) {
      try {
        const rf = await detectViaRoboflow(frameBuffer, roboflowCfg);
        rawPredictions = rf.predictions;
        personBoxes = rf.personBoxes;
        frameW = rf.frameW;
        frameH = rf.frameH;
        modelVersion = rf.modelVersion;
        inferenceMs = rf.inferenceMs;
        nightMode = rf.nightMode;
        explicitMinConf = roboflowCfg.confidence;
      } catch (rfErr) {
        if (now - rt.lastErrorLogAt > 30_000) {
          rt.lastErrorLogAt = now;
          console.warn('[cameraServerDetector] Roboflow API error, falling back to local ML:', rfErr instanceof Error ? rfErr.message : String(rfErr));
        }
      }
    }

    if (rawPredictions === null && hasLocalMl) {
      const form = new FormData();
      form.append('image', new Blob([new Uint8Array(frameBuffer)], { type: 'image/jpeg' }), 'gate-frame.jpg');
      const response = await fetch(`${backendUrl}/api/v1/detect`, {
        method: 'POST',
        headers: { 'X-API-Key': apiSecret },
        body: form,
        signal: AbortSignal.timeout(3_500),
      });
      if (!response.ok) {
        if (now - rt.lastErrorLogAt > 30_000) {
          rt.lastErrorLogAt = now;
          console.warn(`[cameraServerDetector] ML backend returned HTTP ${response.status}.`);
        }
        return;
      }

      const body = await response.json() as RawMlResponse;
      if (body?.success !== true || !Array.isArray(body.predictions)) return;
      rawPredictions = body.predictions;
      frameW = Number.isInteger(body.image?.width) && Number(body.image?.width) > 0
        ? Number(body.image?.width)
        : 640;
      frameH = Number.isInteger(body.image?.height) && Number(body.image?.height) > 0
        ? Number(body.image?.height)
        : 360;
      nightMode = body.night_mode === true;
      modelVersion = typeof body.model_version === 'string' && body.model_version
        ? body.model_version
        : 'server-ml-fallback';
      inferenceMs = typeof body.inference_ms === 'number' && Number.isFinite(body.inference_ms)
        ? body.inference_ms
        : Math.max(1, Date.now() - now);
    }

    if (rawPredictions === null) return;
    const detections = filterAndDedupePredictions(rawPredictions, personBoxes, frameW, frameH, nightMode, explicitMinConf);

    const ownerId = cameraGatewayOwnerId();
    const settings = await getCachedGateSettings(ownerId);
    const lineY = settings.gate_line_y;
    const topToBottom = settings.entry_flow !== 'bottom-to-top';
    const margin = 0.03;
    const minDispPx = 18;
    const detectedAt = Date.now();

    // Prune spatial double-count cooldown marks older than 2.5s
    rt.recentCounted = rt.recentCounted.filter((mark) => detectedAt - mark.at <= 2_500);

    // Greedy association between current tracks and new detections
    const unmatchedTrackIds = new Set(rt.tracks.keys());
    const matchedDetIndices = new Set<number>();
    const pairs: Array<{ trackId: string; detIdx: number; score: number }> = [];

    for (const [trackId, track] of rt.tracks.entries()) {
      for (let i = 0; i < detections.length; i += 1) {
        const det = detections[i];
        const { iou } = computeIoU(track.bbox, det.bbox);
        const dist = Math.hypot(track.cx - det.cx, track.cy - det.cy);
        if (iou >= 0.15 || dist <= 0.18) {
          const score = iou * 2 + Math.max(0, 0.25 - dist);
          pairs.push({ trackId, detIdx: i, score });
        }
      }
    }
    pairs.sort((a, b) => b.score - a.score);

    const crossingsToPersist: CameraEventIngress[] = [];

    const updateTrackCrossingState = (track: ServerTrack) => {
      const isOutside = topToBottom ? track.cy <= lineY - margin : track.cy >= lineY + margin;
      const isInside = topToBottom ? track.cy >= lineY + margin : track.cy <= lineY - margin;
      if (isOutside && !track.countedEntry) {
        if (!track.outsideCentroid) {
          track.outsideCentroid = { x: track.cx, y: track.cy };
        } else if (topToBottom ? track.cy < track.outsideCentroid.y : track.cy > track.outsideCentroid.y) {
          track.outsideCentroid = { x: track.cx, y: track.cy };
        }
      }
      if (
        !track.countedEntry
        && track.hits >= 2
        && track.outsideCentroid
        && isInside
        && Math.abs(track.cy - track.outsideCentroid.y) * frameH >= minDispPx
      ) {
        // Prevent double-counting if the same animal briefly re-IDed right inside the gate
        const duplicateNearby = rt.recentCounted.some(
          (mark) => Math.hypot(mark.x - track.cx, mark.y - track.cy) <= 0.14,
        );
        track.countedEntry = true;
        if (duplicateNearby) return;
        rt.recentCounted.push({ x: track.cx, y: track.cy, at: detectedAt });

        const crossing: CameraEventIngress = {
          session_id: state.activeSession?.status === 'ONGOING' ? state.activeSession.id : null,
          event_key: randomUUID(),
          tracking_id: track.id,
          animal_type: track.species,
          direction: 'entry',
          event_type: 'ENTRY',
          crossing_direction: topToBottom ? 'top-to-bottom' : 'bottom-to-top',
          previous_side: topToBottom ? 'top' : 'bottom',
          current_side: topToBottom ? 'bottom' : 'top',
          previous_centroid: track.outsideCentroid,
          current_centroid: { x: track.cx, y: track.cy },
          line_y: lineY,
          crossing_margin: margin,
          frame_width: frameW,
          frame_height: frameH,
          minimum_displacement_px: minDispPx,
          track_state: 'ACTIVE',
          validation_status: 'confirmed',
          confidence: track.confidence,
          config_revision: settings.revision ?? 0,
        };
        crossingsToPersist.push(crossing);
      }
    };

    const emaAlpha = 0.68;
    for (const pair of pairs) {
      if (!unmatchedTrackIds.has(pair.trackId) || matchedDetIndices.has(pair.detIdx)) continue;
      unmatchedTrackIds.delete(pair.trackId);
      matchedDetIndices.add(pair.detIdx);
      const track = rt.tracks.get(pair.trackId)!;
      const det = detections[pair.detIdx];
      // EMA smoothing removes frame-to-frame box jitter while staying responsive
      track.bbox = {
        x1: track.bbox.x1 * (1 - emaAlpha) + det.bbox.x1 * emaAlpha,
        y1: track.bbox.y1 * (1 - emaAlpha) + det.bbox.y1 * emaAlpha,
        x2: track.bbox.x2 * (1 - emaAlpha) + det.bbox.x2 * emaAlpha,
        y2: track.bbox.y2 * (1 - emaAlpha) + det.bbox.y2 * emaAlpha,
      };
      track.cx = ((track.bbox.x1 + track.bbox.x2) / 2) / frameW;
      track.cy = ((track.bbox.y1 + track.bbox.y2) / 2) / frameH;
      track.confidence = det.confidence;
      if (det.species === 'goat') track.goatVotes += 1;
      else track.sheepVotes += 1;
      track.species = track.goatVotes >= track.sheepVotes ? 'goat' : 'sheep';
      track.hits += 1;
      track.misses = 0;
      track.lastSeenAt = detectedAt;
      updateTrackCrossingState(track);
    }

    // Age & expire unmatched tracks
    for (const trackId of unmatchedTrackIds) {
      const track = rt.tracks.get(trackId);
      if (!track) continue;
      track.misses += 1;
      if (detectedAt - track.lastSeenAt > 2_500) {
        rt.tracks.delete(trackId);
      }
    }

    // Create tracks for newly detected animals
    for (let i = 0; i < detections.length; i += 1) {
      if (matchedDetIndices.has(i)) continue;
      const det = detections[i];
      const id = `T-${rt.nextTrackNumber++}`;
      const track: ServerTrack = {
        id,
        species: det.species,
        goatVotes: det.species === 'goat' ? 1 : 0,
        sheepVotes: det.species === 'sheep' ? 1 : 0,
        confidence: det.confidence,
        bbox: det.bbox,
        cx: det.cx,
        cy: det.cy,
        hits: 1,
        misses: 0,
        lastSeenAt: detectedAt,
        outsideCentroid: null,
        countedEntry: false,
      };
      updateTrackCrossingState(track);
      rt.tracks.set(id, track);
    }

    if (crossingsToPersist.length > 0 && ownerId) {
      try {
        const res = await persistCameraCountingCrossingsWithStatus(ownerId, crossingsToPersist);
        console.info(
          `[cameraServerDetector] Persisted ${res.acknowledgedKeys.length} server-detected entry crossing(s) for owner ${ownerId}.`,
        );
      } catch (persistError) {
        console.error('[cameraServerDetector] Failed to persist crossing event:', persistError);
      }
    }

    // Temporal confirmation: show immediately if confidence >= 0.65, otherwise require >= 2 hits
    const visiblePredictions: CameraCountPayload['predictions'] = [];
    for (const track of rt.tracks.values()) {
      const confirmed = track.hits >= 2 || track.confidence >= 0.65;
      if (confirmed && track.misses <= 2 && detectedAt - track.lastSeenAt <= 1_500) {
        visiblePredictions.push({
          class: track.species,
          confidence: track.confidence,
          bbox: track.bbox,
          tracking_id: track.id,
        });
      }
    }

    const metrics = state.inMemoryDailyMetrics;
    const payload: CameraCountPayload = {
      success: true,
      animal_count: visiblePredictions.length,
      entries_total: metrics.entry_count || 0,
      exits_total: 0,
      goat_entries_total: metrics.goat_entry_count || 0,
      goat_exits_total: 0,
      sheep_entries_total: metrics.sheep_entry_count || 0,
      sheep_exits_total: 0,
      model_version: modelVersion,
      inference_ms: inferenceMs || Math.max(1, detectedAt - now),
      image: { width: frameW, height: frameH },
      predictions: visiblePredictions,
      config_revision: settings.revision ?? 0,
      crossings: [],
    };

    storeServerFallbackCount(payload);
    rt.lastProcessedFrameSeq = frameSeq;

    if (detectedAt - rt.lastSummaryLogAt >= 30_000) {
      rt.lastSummaryLogAt = detectedAt;
      console.info(
        `[cameraServerDetector] Active detector: ${visiblePredictions.length} visible animal(s), ${payload.inference_ms.toFixed(0)}ms (${payload.model_version}).`,
      );
    }
  } catch (error) {
    if (Date.now() - rt.lastErrorLogAt > 30_000) {
      rt.lastErrorLogAt = Date.now();
      console.warn('[cameraServerDetector] Inference error:', error instanceof Error ? error.message : String(error));
    }
  } finally {
    rt.inFlight = false;
  }
}

export function triggerServerFallbackDetection(options?: { clientPoll?: boolean }): Promise<void> {
  const rt = getDetectorRuntime();
  const state = getCameraGatewayState();
  const now = Date.now();
  if (options?.clientPoll) {
    state.lastClientPollAt = now;
  }
  const hasRoboflow = Boolean(getRoboflowConfig());
  const minIntervalMs = hasRoboflow ? 250 : 300;
  if (rt.inFlight) return Promise.resolve();
  if (now - rt.lastRunAt < minIntervalMs) return Promise.resolve();
  if (!state.frame || now - state.receivedAt > 15_000) return Promise.resolve();
  if (!hasRoboflow && now - (state.lastGatewayNonEmptyAt || 0) <= 3_000) return Promise.resolve();
  return runFallbackInferenceTick();
}
