import type { VercelRequest, VercelResponse } from '@vercel/node';
import { validateCameraCountPayload } from '../../../_lib/cameraCountPayload';
import { timingSafeEqual } from 'node:crypto';
import { applyApiCors } from '../../../_lib/cors';
import {
  cameraGatewayOwnerId,
  cameraGatewayConfigured,
  acknowledgeCameraGateSettings,
  isLocalGatewayTestRequest,
  persistCameraCountingCrossingsWithStatus,
  saveCameraGatewayEventAlert,
  setCameraCorsHeaders,
  storeCameraCount,
  type CameraCountPayload,
} from '../../../_lib/cameraGateway';
import { persistLiveCameraCount } from '../../../_lib/cameraLiveRelay';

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

  const payload = validateCameraCountPayload(req.body);
  const localTest = isLocalGatewayTestRequest(req);
  if (!payload) {
    const ownerId = cameraGatewayOwnerId();
    if (!localTest && ownerId) void saveCameraGatewayEventAlert(ownerId, 'invalid').catch((error) => {
      console.error('Could not persist the invalid camera event alert.', error);
    });
    res.status(422).json({ error: 'Camera count is invalid.' });
    return;
  }
  if (localTest) {
    storeCameraCount(payload);
    res.status(200).json({ acknowledged_crossing_keys: [], unrecorded_crossings: [] });
    return;
  }
  const ownerId = cameraGatewayOwnerId();
  if (!ownerId && payload.crossings?.length) {
    res.status(503).json({ error: 'No camera owner is linked to this gateway yet. Open the farm counting page and retry.' });
    return;
  }
  try {
    // Keep the live OpenCV count fresh while the durable crossing outbox retries a DB error.
    storeCameraCount(payload);
    const [persistence] = await Promise.all([
      persistCameraCountingCrossingsWithStatus(ownerId ?? '', payload.crossings ?? []),
      persistLiveCameraCount(ownerId, payload),
    ]);
    if (payload.config_revision !== undefined) {
      if (ownerId) await acknowledgeCameraGateSettings(ownerId, payload.config_revision);
    }
    res.status(200).json({
      acknowledged_crossing_keys: persistence.acknowledgedKeys,
      unrecorded_crossings: persistence.notRecorded,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('Could not persist camera gate events before accepting the frame.', error);
    const alertOwnerId = cameraGatewayOwnerId();
    if (alertOwnerId) void saveCameraGatewayEventAlert(alertOwnerId, 'save-failed').catch((notificationError) => {
      console.error('Could not persist the camera event save-failure alert.', notificationError);
    });
    res.status(503).json({ error: 'Camera gate events could not be saved yet. The gateway should retry.', detail: message });
  }
}
