import type { VercelRequest, VercelResponse } from '@vercel/node';
import { timingSafeEqual } from 'node:crypto';
import { applyApiCors } from '../../../_lib/cors';
import {
  cameraGatewayConfigured,
  cameraGatewayOwnerId,
  isLocalGatewayTestRequest,
  persistCameraCountingCrossingsWithStatus,
  setCameraCorsHeaders,
} from '../../../_lib/cameraGateway';
import { partitionCrossings } from '../../../_lib/cameraCrossingValidation';

export const config = { api: { bodyParser: { sizeLimit: '64kb' } }, maxDuration: 10 };

function tokenMatches(candidate: string | undefined, expected: string): boolean {
  if (!candidate || candidate.length > 512) return false;
  const left = Buffer.from(candidate);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  setCameraCorsHeaders(res);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed.' }); return; }
  if (!cameraGatewayConfigured()) {
    res.status(503).json({ error: 'Camera gateway is not configured.' });
    return;
  }

  const expectedToken = (process.env.CAMERA_GATEWAY_TOKEN || '').trim();
  const suppliedToken = req.headers['x-camera-gateway-token'];
  if (typeof suppliedToken !== 'string' || !tokenMatches(suppliedToken, expectedToken)) {
    res.status(401).json({ error: 'Camera gateway authentication failed.' });
    return;
  }

  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body as Record<string, unknown>
    : null;
  const partitioned = body && Object.keys(body).length === 1 && Object.prototype.hasOwnProperty.call(body, 'crossings')
    ? partitionCrossings(body.crossings)
    : null;
  if (!partitioned || !partitioned.valid.length) {
    res.status(422).json({ error: 'Camera crossing batch is invalid or empty.' });
    return;
  }

  const crossings = partitioned.valid;
  if (isLocalGatewayTestRequest(req)) {
    res.status(200).json({
      acknowledged_crossing_keys: [],
      unrecorded_crossings: [
        ...crossings.map((crossing) => ({
          event_key: crossing.event_key,
          reason: 'localhost_test_only',
        })),
        ...partitioned.invalid,
      ],
    });
    return;
  }

  const ownerId = cameraGatewayOwnerId();
  if (!ownerId) {
    res.status(503).json({ error: 'No camera owner is linked to this gateway yet. Open the farm counting page and retry.' });
    return;
  }

  const startedAt = performance.now();
  try {
    const persistence = await persistCameraCountingCrossingsWithStatus(ownerId, crossings);
    const elapsedMs = performance.now() - startedAt;
    const acknowledgedKeys = [
      ...persistence.acknowledgedKeys,
      ...partitioned.invalid.map((item) => item.event_key),
    ];
    console.info(`Camera crossing batch persisted in ${elapsedMs.toFixed(0)} ms (${persistence.acknowledgedKeys.length} event(s), ${partitioned.invalid.length} quarantined).`);
    res.status(200).json({
      acknowledged_crossing_keys: acknowledgedKeys,
      unrecorded_crossings: [...persistence.notRecorded, ...partitioned.invalid],
      persistence_ms: Math.round(elapsedMs),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Could not persist camera crossing events.', error);
    res.status(503).json({ error: 'Camera gate events could not be saved yet. The gateway should retry.', detail: message });
  }
}
