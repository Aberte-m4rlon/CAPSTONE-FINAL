import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../../_lib/cors';
import {
  authenticateCameraOwner,
  finishCameraCountingSession,
  getCameraGatewayState,
  loadCameraCountingOverview,
  persistCameraCountingCrossingsWithStatus,
  setCameraCountingSessionArchived,
  setCameraCorsHeaders,
  startCameraCountingSession,
} from '../../_lib/cameraGateway';
import { partitionCrossings } from '../../_lib/cameraCrossingValidation';
import { loadCameraRecordingSummaries, upsertCameraSessionRecording, updateCameraSessionRecordingStatus } from '../../_lib/cameraRecordings';
import { resetServerDetectorTracks } from '../../_lib/cameraServerDetector';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function countingDatabaseErrorMessage(message: string, fallback: string): string {
  if (/database access is not configured/i.test(message)) {
    return 'Hindi naka-configure ang counting database access sa server. Itakda ang SUPABASE_SERVICE_ROLE_KEY at i-deploy muli.';
  }
  if (/schema cache|(?:relation|column|function) .* does not exist|\b(?:42P01|42703|PGRST202|PGRST204|PGRST205)\b/i.test(message)) {
    return 'Hindi tugma ang counting database sa app. Ilapat ang Supabase migration (hal. 20261110100000_archive_camera_counting_sessions.sql), saka subukan muli.';
  }
  return fallback;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  setCameraCorsHeaders(res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }

  const userId = await authenticateCameraOwner(req, res);
  if (!userId) return;

  if (req.method === 'GET') {
    const requested = req.query.session_id;
    if (Array.isArray(requested) || (requested !== undefined && (typeof requested !== 'string' || !UUID_PATTERN.test(requested)))) {
      res.status(400).json({ error: 'Hindi wastong counting session.' });
      return;
    }
    try {
      const overview = await loadCameraCountingOverview(userId, requested as string | undefined);
      const recordingSummaries = await loadCameraRecordingSummaries(
        userId,
        overview.sessions.map((session) => session.id),
      );
      const recordingsBySession = new Map(recordingSummaries.map((recording) => [recording.session_id, recording]));
      overview.sessions = overview.sessions.map((session) => ({
        ...session,
        recording: recordingsBySession.get(session.id) ?? null,
      }));
      if (overview.active_session) {
        overview.active_session = overview.sessions.find((session) => session.id === overview.active_session?.id) ?? overview.active_session;
      }
      res.status(200).json(overview);
    } catch (error) {
      console.error('Could not load camera counting sessions.', error);
      const message = error instanceof Error ? error.message : '';
      res.status(503).json({
        error: countingDatabaseErrorMessage(message, 'Hindi makuha ang counting session at history mula sa database.'),
      });
    }
    return;
  }

  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed.' }); return; }
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  try {
    if (body.action === 'record-crossing' && body.crossing && typeof body.crossing === 'object') {
      const partitioned = partitionCrossings([body.crossing]);
      if (!partitioned || !partitioned.valid.length) {
        res.status(422).json({ error: 'Hindi wastong crossing event.' });
        return;
      }
      const validCrossing = partitioned.valid[0];
      const gwState = getCameraGatewayState();
      const nowMs = Date.now();
      const recentlyRecorded = gwState.events.some(
        (ev) =>
          ev.tracking_id === validCrossing.tracking_id
          && ev.direction === validCrossing.direction
          && Math.abs(nowMs - Date.parse(ev.detected_at)) < 5_000,
      );
      if (!recentlyRecorded) {
        await persistCameraCountingCrossingsWithStatus(userId, [validCrossing]);
      }
      const overview = await loadCameraCountingOverview(userId, validCrossing.session_id ?? undefined);
      res.status(200).json({ recorded: !recentlyRecorded, overview });
      return;
    }
    if (body.action === 'start'
      && Object.keys(body).every((key) => key === 'action' || key === 'period_hours')
      && Number.isInteger(body.period_hours) && Number(body.period_hours) >= 1 && Number(body.period_hours) <= 24) {
      const sessionId = await startCameraCountingSession(userId, Number(body.period_hours));
      resetServerDetectorTracks();
      try {
        await upsertCameraSessionRecording({
          sessionId,
          userId,
          status: 'STARTING',
          uploadStatus: 'PENDING',
        });
      } catch (recordingError) {
        console.warn('upsertCameraSessionRecording skipped in dev.', recordingError);
      }
      const overview = await loadCameraCountingOverview(userId, sessionId);
      res.status(200).json({ created: overview.active_session?.id === sessionId, overview });
      return;
    }
    if (body.action === 'cancel'
      && Object.keys(body).every((key) => key === 'action' || key === 'session_id')
      && typeof body.session_id === 'string' && UUID_PATTERN.test(body.session_id)) {
      await finishCameraCountingSession(userId, body.session_id, 'CANCELLED');
      await updateCameraSessionRecordingStatus(body.session_id, userId, {
        status: 'FINALIZING',
        ended_at: new Date().toISOString(),
      });
      const overview = await loadCameraCountingOverview(userId, body.session_id);
      res.status(200).json({ overview });
      return;
    }
    if ((body.action === 'archive' || body.action === 'restore')
      && Object.keys(body).every((key) => key === 'action' || key === 'session_id')
      && typeof body.session_id === 'string' && UUID_PATTERN.test(body.session_id)) {
      await setCameraCountingSessionArchived(userId, body.session_id, body.action === 'archive');
      const overview = await loadCameraCountingOverview(userId, body.session_id);
      res.status(200).json({ overview });
      return;
    }
    res.status(422).json({ error: 'Hindi wastong aksyon para sa counting session.' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Counting session was not saved.';
    if (/No active goats or sheep/i.test(message)) {
      res.status(422).json({ error: 'Magdagdag muna ng aktibong kambing o tupa bago magsimula ng bilang.' });
      return;
    }
    if (/ongoing camera counting session|session was not found/i.test(message)) {
      res.status(/not found/i.test(message) ? 404 : 409).json({ error: message });
      return;
    }
    const userMessage = countingDatabaseErrorMessage(message, 'Hindi na-save ang counting session. Subukan muli kapag maayos ang koneksyon.');
    if (/schema cache|(?:relation|column|function) .* does not exist|\b(?:42P01|42703|PGRST202|PGRST204|PGRST205)\b/i.test(message)) {
      console.warn('Counting database migration pending:', message);
    } else {
      console.error('Could not update camera counting session.', error);
    }
    res.status(503).json({
      error: userMessage,
    });
  }
}
