import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from './_lib/cors';
import activityAuthHandler from './_routes/activity/auth';
import aiChatHandler from './_routes/ai/chat';
import animalsQrScanHandler from './_routes/animals/qr-scan';
import animalsUploadPhotoHandler from './_routes/animals/upload-photo';
import authIndexHandler from './_routes/auth/index';
import authEmailHandler from './_routes/auth/email';
import authGoogleCallbackHandler from './_routes/auth/google/callback';
import authSmsHandler from './_routes/auth/sms';
import cameraCountingSessionsHandler from './_routes/camera/counting-sessions';
import cameraDetectionsHandler from './_routes/camera/detections';
import cameraGatewayCrossingsHandler from './_routes/camera/gateway/crossings';
import cameraGatewayDetectionsHandler from './_routes/camera/gateway/detections';
import cameraGatewayHeartbeatHandler from './_routes/camera/gateway/heartbeat';
import cameraGatewaySettingsHandler from './_routes/camera/gateway/settings';
import cameraRecordingsHandler from './_routes/camera/recordings';
import cameraStatusHandler from './_routes/camera/status';
import cameraStreamHandler from './_routes/camera/stream';
import cameraStreamTicketHandler from './_routes/camera/stream-ticket';
import dbQueryHandler from './_routes/db/query';
import dbRpcHandler from './_routes/db/rpc';
import healthMovementScreenHandler from './_routes/health/movement-screen';
import healthScreenHandler from './_routes/health/screen';
import healthTrainingHandler from './_routes/health/training';
import healthVetAssistantHandler from './_routes/health/vet-assistant';
import notificationsDispatchHandler from './_routes/notifications/dispatch';
import notificationsTestHandler from './_routes/notifications/test';
import pushHandler from './_routes/push';
import supportHandler from './_routes/support';

type RouteHandler = (req: VercelRequest, res: VercelResponse) => Promise<unknown> | unknown;

const ROUTES: Record<string, RouteHandler> = {
  '/api/activity/auth': activityAuthHandler,
  '/api/ai/chat': aiChatHandler,
  '/api/animals/qr-scan': animalsQrScanHandler,
  '/api/animals/upload-photo': animalsUploadPhotoHandler,
  '/api/auth': authIndexHandler,
  '/api/auth/index': authIndexHandler,
  '/api/auth/email': authEmailHandler,
  '/api/auth/google/callback': authGoogleCallbackHandler,
  '/api/auth/sms': authSmsHandler,
  '/api/camera/counting-sessions': cameraCountingSessionsHandler,
  '/api/camera/detections': cameraDetectionsHandler,
  '/api/camera/gateway/crossings': cameraGatewayCrossingsHandler,
  '/api/camera/gateway/detections': cameraGatewayDetectionsHandler,
  '/api/camera/gateway/heartbeat': cameraGatewayHeartbeatHandler,
  '/api/camera/gateway/settings': cameraGatewaySettingsHandler,
  '/api/camera/recordings': cameraRecordingsHandler,
  '/api/camera/status': cameraStatusHandler,
  '/api/camera/stream': cameraStreamHandler,
  '/api/camera/stream-ticket': cameraStreamTicketHandler,
  '/api/db/query': dbQueryHandler,
  '/api/db/rpc': dbRpcHandler,
  '/api/health/movement-screen': healthMovementScreenHandler,
  '/api/health/screen': healthScreenHandler,
  '/api/health/training': healthTrainingHandler,
  '/api/health/vet-assistant': healthVetAssistantHandler,
  '/api/notifications/dispatch': notificationsDispatchHandler,
  '/api/notifications/test': notificationsTestHandler,
  '/api/push': pushHandler,
  '/api/support': supportHandler,
};

export const config = { maxDuration: 60 };

function resolvePathname(req: VercelRequest): string {
  const explicitRoute = req.query?.__route;
  const routeValue = Array.isArray(explicitRoute) ? explicitRoute[0] : explicitRoute;
  if (typeof routeValue === 'string' && routeValue.trim()) {
    return routeValue.trim().replace(/\/+$/, '') || '/api';
  }
  const rawUrl = typeof req.url === 'string' && req.url.trim() ? req.url : '';
  if (rawUrl) {
    try {
      const clean = new URL(rawUrl, 'https://alpasfarm.local').pathname.replace(/\/+$/, '');
      if (clean) return clean;
    } catch {
      // Ignore malformed URL
    }
  }
  return '/api';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const pathname = resolvePathname(req);
  const routeHandler = ROUTES[pathname];
  if (!routeHandler) {
    applyApiCors(req, res);
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'API route not found.' });
    return;
  }
  await routeHandler(req, res);
}
