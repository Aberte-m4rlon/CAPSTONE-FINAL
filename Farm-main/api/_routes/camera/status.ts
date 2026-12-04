import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../../_lib/cors';
import {
  activeCameraFrame,
  authenticateCameraOwner,
  cameraGatewayOwnerId,
  getCameraGatewayState,
  loadCameraGatewayLastSeenAt,
  loadCameraLastConnectedAt,
  markCameraGatewayOffline,
  saveCameraOfflineNotification,
  setCameraCorsHeaders,
} from '../../_lib/cameraGateway';
import { headLiveCameraFrameFresh } from '../../_lib/cameraLiveRelay';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  setCameraCorsHeaders(res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed.' }); return; }
  const userId = await authenticateCameraOwner(req, res);
  if (!userId) return;
  const targetOwnerId = cameraGatewayOwnerId() || userId;
  try {
    const state = getCameraGatewayState();
    const ramConnected = Boolean(activeCameraFrame());
    const relayCheck = ramConnected
      ? { fresh: true, lastModifiedIso: null }
      : await headLiveCameraFrameFresh(targetOwnerId);
    const connected = ramConnected || relayCheck.fresh;

    const lastFrameAt = ramConnected && state.receivedAt
      ? new Date(state.receivedAt).toISOString()
      : (relayCheck.lastModifiedIso || await loadCameraLastConnectedAt(targetOwnerId));
    const gatewayLastSeenAt = await loadCameraGatewayLastSeenAt(targetOwnerId);
    if (!connected && lastFrameAt && Date.now() - Date.parse(lastFrameAt) > 60_000) {
      await markCameraGatewayOffline(targetOwnerId).catch((error) => {
        console.warn('Could not record camera interruption for the overnight count.', error);
      });
      await saveCameraOfflineNotification(targetOwnerId, lastFrameAt);
    }
    res.status(200).json({
      active: connected,
      camera_reachable: connected,
      stream_connected: connected,
      frames_received: state.sequence > 0 ? state.sequence : (connected ? 1 : 0),
      last_frame_at: lastFrameAt,
      gateway_online: Boolean(
        connected ||
        (gatewayLastSeenAt && Date.now() - Date.parse(gatewayLastSeenAt) <= 60_000) ||
        (state.receivedAt > 0 && Date.now() - state.receivedAt <= 60_000) ||
        (state.lastHeartbeatPersistedAt > 0 && Date.now() - state.lastHeartbeatPersistedAt <= 60_000)
      ),
      gateway_last_seen_at: gatewayLastSeenAt || lastFrameAt,
    });
  } catch (error) {
    console.error('Could not load the persisted camera connection time.', error);
    res.status(503).json({ error: 'Hindi makuha ang huling koneksyon ng camera.' });
  }
}
