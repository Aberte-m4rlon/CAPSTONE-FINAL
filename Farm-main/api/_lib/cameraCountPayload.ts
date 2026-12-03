import { validateCrossings } from './cameraCrossingValidation';
import type { CameraCountPayload } from './cameraGateway';

export function validateCameraCountPayload(value: unknown): CameraCountPayload | null {
  if (!value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  const allowedFields = new Set(['success', 'animal_count', 'entries_total', 'exits_total', 'goat_entries_total', 'goat_exits_total', 'sheep_entries_total', 'sheep_exits_total', 'model_version', 'inference_ms', 'image', 'predictions', 'config_revision', 'crossings']);
  if (Object.keys(input).some((key) => !allowedFields.has(key))) return null;
  const image = input.image;
  if (!image || typeof image !== 'object') return null;
  const dimensions = image as Record<string, unknown>;
  const width = dimensions.width;
  const height = dimensions.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || (width as number) < 1 || (width as number) > 8192
    || (height as number) < 1 || (height as number) > 8192) return null;
  const predictions = input.predictions;
  if (predictions !== undefined && (!Array.isArray(predictions) || predictions.length > 50)) return null;
  const safePredictions: CameraCountPayload['predictions'] = [];
  for (const prediction of Array.isArray(predictions) ? predictions : []) {
    if (!prediction || typeof prediction !== 'object') return null;
    const item = prediction as Record<string, unknown>;
    const bbox = item.bbox;
    if (!bbox || typeof bbox !== 'object') return null;
    const box = bbox as Record<string, unknown>;
    const { x1, y1, x2, y2 } = box;
    const numX1 = x1 as number;
    const numY1 = y1 as number;
    const numX2 = x2 as number;
    const numY2 = y2 as number;
    const frameW = width as number;
    const frameH = height as number;
    const rawTrackingId = item.tracking_id;
    const normalizedTrackingId = rawTrackingId === undefined || rawTrackingId === null
      ? undefined
      : typeof rawTrackingId === 'number' && Number.isFinite(rawTrackingId)
        ? String(rawTrackingId)
        : typeof rawTrackingId === 'string'
          ? rawTrackingId
          : null;
    if ((item.class !== 'goat' && item.class !== 'sheep' && item.class !== 'unknown')
      || typeof item.confidence !== 'number' || !Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1
      || ![numX1, numY1, numX2, numY2].every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
      || numX1 < -2.0 || numY1 < -2.0 || numX2 <= numX1 || numY2 <= numY1
      || numX2 > frameW + 2.0 || numY2 > frameH + 2.0
      || normalizedTrackingId === null
      || (normalizedTrackingId !== undefined && !/^[A-Za-z0-9_-]{1,36}$/.test(normalizedTrackingId))) return null;
    const safeX1 = Math.max(0, Math.min(frameW - 1, numX1));
    const safeY1 = Math.max(0, Math.min(frameH - 1, numY1));
    const safeX2 = Math.min(frameW, Math.max(safeX1 + 1, numX2));
    const safeY2 = Math.min(frameH, Math.max(safeY1 + 1, numY2));
    safePredictions.push({
      class: item.class,
      confidence: item.confidence,
      bbox: { x1: safeX1, y1: safeY1, x2: safeX2, y2: safeY2 },
      ...(normalizedTrackingId !== undefined ? { tracking_id: normalizedTrackingId } : {}),
    });
  }
  const configRevision = input.config_revision;
  if (configRevision !== undefined && (!Number.isSafeInteger(configRevision) || (configRevision as number) < 0)) return null;
  const crossings = input.crossings === undefined ? [] : validateCrossings(input.crossings);
  if (!crossings) return null;
  if (input.success !== true || !Number.isInteger(input.animal_count)
    || (input.animal_count as number) < 0 || (input.animal_count as number) > 50
    || !Number.isSafeInteger(input.entries_total) || (input.entries_total as number) < 0
    || !Number.isSafeInteger(input.exits_total) || (input.exits_total as number) < 0
    || typeof input.model_version !== 'string' || input.model_version.length > 128
    || typeof input.inference_ms !== 'number' || !Number.isFinite(input.inference_ms)
    || input.inference_ms < 0 || input.inference_ms > 120_000) return null;
  const speciesTotals = ['goat_entries_total', 'goat_exits_total', 'sheep_entries_total', 'sheep_exits_total'] as const;
  for (const key of speciesTotals) {
    if (input[key] !== undefined && (!Number.isSafeInteger(input[key]) || (input[key] as number) < 0)) return null;
  }

  return {
    success: true,
    animal_count: input.animal_count as number,
    entries_total: input.entries_total as number,
    exits_total: input.exits_total as number,
    goat_entries_total: (input.goat_entries_total as number | undefined) ?? 0,
    goat_exits_total: (input.goat_exits_total as number | undefined) ?? 0,
    sheep_entries_total: (input.sheep_entries_total as number | undefined) ?? 0,
    sheep_exits_total: (input.sheep_exits_total as number | undefined) ?? 0,
    model_version: input.model_version,
    inference_ms: input.inference_ms,
    image: { width: width as number, height: height as number },
    predictions: safePredictions,
    ...(configRevision !== undefined ? { config_revision: configRevision as number } : {}),
    crossings,
  };
}
