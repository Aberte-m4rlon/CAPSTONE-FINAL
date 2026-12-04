import type { VercelRequest, VercelResponse } from '@vercel/node';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { applyApiCors } from '../../_lib/cors';
import {
  CAMERA_RECORDINGS_BUCKET,
  appendCameraSessionRecordingSegment,
  loadCameraSessionRecording,
  loadCameraRecordingSummaries,
  upsertCameraSessionRecording,
  updateCameraSessionRecordingStatus,
  type CameraRecordingStatus,
} from '../../_lib/cameraRecordings';
import {
  authenticateCameraOwner,
  cameraGatewayOwnerId,
  cameraGatewayConfigured,
  isLocalGatewayTestRequest,
  setCameraCorsHeaders,
} from '../../_lib/cameraGateway';
import { getSupabaseServiceRole } from '../../_lib/supabaseServer';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RECORDING_STATUSES = new Set<CameraRecordingStatus>([
  'STARTING',
  'RECORDING',
  'PAUSED_DUE_TO_CAMERA_DISCONNECTION',
  'FINALIZING',
  'SAVED',
  'FAILED',
]);

function isGatewayRequest(req: VercelRequest): boolean {
  const candidate = req.headers['x-camera-gateway-token'];
  const expected = (process.env.CAMERA_GATEWAY_TOKEN || '').trim();
  if (typeof candidate !== 'string' || !candidate || candidate.length > 512 || expected.length < 32) return false;
  const left = Buffer.from(candidate);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

async function findSessionOwner(sessionId: string): Promise<{ userId: string; status: string; startedAt: string } | null> {
  const client = getSupabaseServiceRole();
  if (!client) throw new Error('Camera recording database access is not configured.');
  const { data, error } = await client.from('counting_sessions')
    .select('id,user_id,status,started_at')
    .eq('id', sessionId)
    .maybeSingle();
  if (error) throw new Error(`Could not verify recording session ownership: ${error.message}`);
  if (!data || typeof data.user_id !== 'string') return null;
  return { userId: data.user_id, status: String(data.status), startedAt: String(data.started_at) };
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  setCameraCorsHeaders(res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }

  if (req.method === 'GET') {
    const userId = await authenticateCameraOwner(req, res);
    if (!userId) return;
    const requestedSessionId = req.query.session_id;
    if (Array.isArray(requestedSessionId)
      || (requestedSessionId !== undefined
        && (typeof requestedSessionId !== 'string' || !UUID_PATTERN.test(requestedSessionId)))) {
      res.status(400).json({ error: 'Hindi wastong counting session.' });
      return;
    }
    try {
      if (typeof requestedSessionId === 'string') {
        if (req.query.status_only === 'true') {
          const [summary] = await loadCameraRecordingSummaries(userId, [requestedSessionId]);
          res.status(200).json({ recording: summary ?? null });
          return;
        }
        const recording = await loadCameraSessionRecording(userId, requestedSessionId);
        res.status(200).json({ recording });
        return;
      }
      const sessionIds = typeof req.query.session_ids === 'string'
        ? req.query.session_ids.split(',').filter((id) => UUID_PATTERN.test(id)).slice(0, 1000)
        : [];
      const recordings = await loadCameraRecordingSummaries(userId, sessionIds);
      res.status(200).json({ recordings });
    } catch (error) {
      console.error('Could not load authorized camera recordings.', error);
      res.status(503).json({ error: 'Hindi makuha ang CCTV recording ngayon.' });
    }
    return;
  }

  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed.' }); return; }
  if (!cameraGatewayConfigured() || !isGatewayRequest(req)) {
    res.status(401).json({ error: 'Camera gateway authentication failed.' });
    return;
  }

  if (isLocalGatewayTestRequest(req)) {
    res.status(204).end();
    return;
  }

  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  const sessionId = body.session_id;
  if (typeof sessionId !== 'string' || !UUID_PATTERN.test(sessionId)) {
    res.status(422).json({ error: 'Hindi wastong recording session.' });
    return;
  }

  try {
    const session = await findSessionOwner(sessionId);
    if (!session) {
      if (body.action === 'status') {
        res.status(200).json({ ok: true, ignored: true, reason: 'session_not_found' });
        return;
      }
      res.status(404).json({ error: 'Counting session was not found.' });
      return;
    }
    const configuredOwnerId = cameraGatewayOwnerId();
    if (configuredOwnerId && configuredOwnerId !== session.userId) {
      res.status(403).json({ error: 'Camera gateway is not authorized for this recording owner.' });
      return;
    }

    if (body.action === 'start') {
      if (session.status !== 'ONGOING') {
        res.status(409).json({ error: 'Only an active counting session can start a recording.' });
        return;
      }
      const recordingId = await upsertCameraSessionRecording({
        sessionId,
        userId: session.userId,
        startedAt: session.startedAt,
        status: 'STARTING',
        uploadStatus: 'PENDING',
      });
      res.status(200).json({ recording_id: recordingId });
      return;
    }

    if (body.action === 'status') {
      if (typeof body.status !== 'string' || !RECORDING_STATUSES.has(body.status as CameraRecordingStatus)) {
        res.status(422).json({ error: 'Hindi wastong recording status.' });
        return;
      }
      const status = body.status as CameraRecordingStatus;
      const client = getSupabaseServiceRole();
      if (!client) throw new Error('Camera recording database access is not configured.');
      const existingRecording = await client.from('counting_session_recordings')
        .select('id')
        .eq('session_id', sessionId)
        .eq('user_id', session.userId)
        .maybeSingle();
      if (existingRecording.error) throw new Error(`Could not load recording status: ${existingRecording.error.message}`);
      if (!existingRecording.data?.id) {
        await upsertCameraSessionRecording({
          sessionId,
          userId: session.userId,
          startedAt: session.startedAt,
          status: 'STARTING',
          uploadStatus: 'PENDING',
        });
      }
      if (session.status === 'ONGOING' || status === 'FINALIZING' || status === 'SAVED' || status === 'FAILED') {
        if (status === 'SAVED') {
          const { data: segments, error: segmentsError } = await client.from('counting_session_recording_segments')
            .select('id')
            .eq('session_id', sessionId)
            .eq('user_id', session.userId)
            .limit(1);
          if (segmentsError) throw new Error(`Could not verify completed recording: ${segmentsError.message}`);
          if (!segments?.length) {
            res.status(409).json({ error: 'A recording without a verified video segment cannot be marked saved.' });
            return;
          }
        }
        const patch: Record<string, unknown> = { status };
        if (typeof body.error_status === 'string') patch.error_status = body.error_status.slice(0, 200);
        if (validTimestamp(body.ended_at)) patch.ended_at = body.ended_at;
        if (typeof body.frame_width === 'number' && Number.isSafeInteger(body.frame_width) && body.frame_width > 0) patch.frame_width = body.frame_width;
        if (typeof body.frame_height === 'number' && Number.isSafeInteger(body.frame_height) && body.frame_height > 0) patch.frame_height = body.frame_height;
        const { error } = await client.from('counting_session_recordings')
          .update({ ...patch, updated_at: new Date().toISOString() })
          .eq('session_id', sessionId)
          .eq('user_id', session.userId);
        if (error) throw new Error(`Could not update recording state: ${error.message}`);
      }
      res.status(200).json({ updated: true });
      return;
    }

    if (body.action === 'prepare-upload') {
      if (!Number.isSafeInteger(body.sequence) || Number(body.sequence) < 1
        || !validTimestamp(body.started_at) || !validTimestamp(body.ended_at)
        || !Number.isFinite(body.duration_seconds) || Number(body.duration_seconds) <= 0
        || !Number.isSafeInteger(body.file_size_bytes) || Number(body.file_size_bytes) <= 0
        || Number(body.file_size_bytes) > 100 * 1024 * 1024) {
        res.status(422).json({ error: 'Hindi wastong video segment metadata.' });
        return;
      }
      const client = getSupabaseServiceRole();
      if (!client) throw new Error('Camera recording storage is not configured.');
      const recording = await client.from('counting_session_recordings')
        .select('id')
        .eq('session_id', sessionId)
        .eq('user_id', session.userId)
        .maybeSingle();
      if (recording.error) throw new Error(`Could not load recording before upload: ${recording.error.message}`);
      if (!recording.data?.id) { res.status(409).json({ error: 'Recording metadata has not been initialized.' }); return; }
      const storagePath = `${session.userId}/${sessionId}/${String(body.sequence).padStart(6, '0')}.mp4`;
      const { data, error } = await client.storage.from(CAMERA_RECORDINGS_BUCKET)
        .createSignedUploadUrl(storagePath, { upsert: true });
      if (error || !data?.signedUrl || !data.token) {
        throw new Error(`Could not prepare secure recording upload: ${error?.message ?? 'No upload URL returned.'}`);
      }
      await updateCameraSessionRecordingStatus(sessionId, session.userId, { upload_status: 'UPLOADING' });
      res.status(200).json({ signed_url: data.signedUrl, upload_token: data.token, storage_path: storagePath });
      return;
    }

    if (body.action === 'complete-upload') {
      if (typeof body.storage_path !== 'string' || !body.storage_path.startsWith(`${session.userId}/${sessionId}/`)
        || !Number.isSafeInteger(body.sequence) || Number(body.sequence) < 1
        || !validTimestamp(body.started_at) || !validTimestamp(body.ended_at)
        || !Number.isFinite(body.duration_seconds) || Number(body.duration_seconds) <= 0
        || !Number.isSafeInteger(body.file_size_bytes) || Number(body.file_size_bytes) <= 0
        || Number(body.file_size_bytes) > 100 * 1024 * 1024) {
        res.status(422).json({ error: 'Hindi wastong uploaded segment metadata.' });
        return;
      }
      const client = getSupabaseServiceRole();
      if (!client) throw new Error('Camera recording storage is not configured.');
      const segmentsResult = await client.from('counting_session_recording_segments')
        .select('id,storage_path,sequence,duration_seconds,file_size_bytes')
        .eq('session_id', sessionId)
        .eq('user_id', session.userId);
      if (segmentsResult.error) throw new Error(`Could not verify saved recording segments: ${segmentsResult.error.message}`);
      const alreadySaved = (segmentsResult.data ?? []).some((segment) => segment.sequence === Number(body.sequence));
      if (!alreadySaved) {
        const prefix = `${session.userId}/${sessionId}`;
        const filename = body.storage_path.slice(prefix.length + 1);
        const { data: objects, error: storageError } = await client.storage.from(CAMERA_RECORDINGS_BUCKET)
          .list(prefix, { search: filename });
        if (storageError || !objects?.some((object) => object.name === filename && Number(object.metadata?.size) === Number(body.file_size_bytes))) {
          throw new Error(`Uploaded video segment could not be verified in private storage: ${storageError?.message ?? 'size mismatch or missing object.'}`);
        }
        await appendCameraSessionRecordingSegment(
          session.userId,
          sessionId,
          body.storage_path,
          body.started_at,
          body.ended_at,
          Number(body.duration_seconds),
          Number(body.file_size_bytes),
          Number(body.sequence),
        );
      }
      const refreshed = await client.from('counting_session_recording_segments')
        .select('duration_seconds,file_size_bytes')
        .eq('session_id', sessionId)
        .eq('user_id', session.userId);
      if (refreshed.error) throw new Error(`Could not summarize uploaded recording: ${refreshed.error.message}`);
      const duration = (refreshed.data ?? []).reduce((total, row) => total + Number(row.duration_seconds), 0);
      const size = (refreshed.data ?? []).reduce((total, row) => total + Number(row.file_size_bytes), 0);
      const parent = await client.from('counting_session_recordings')
        .update({
          duration_seconds: duration,
          file_size_bytes: size,
          upload_status: 'SYNCED',
          updated_at: new Date().toISOString(),
        })
        .eq('session_id', sessionId)
        .eq('user_id', session.userId);
      if (parent.error) throw new Error(`Could not update recording upload state: ${parent.error.message}`);
      res.status(200).json({ saved: true });
      return;
    }

    if (body.action === 'open-gap') {
      const reason = body.reason;
      if (reason !== 'camera_disconnected' && reason !== 'gateway_restarted' && reason !== 'storage_unavailable') {
        res.status(422).json({ error: 'Hindi wastong recording interruption.' });
        return;
      }
      const client = getSupabaseServiceRole();
      if (!client) throw new Error('Camera recording database access is not configured.');
      const parent = await client.from('counting_session_recordings')
        .select('id')
        .eq('session_id', sessionId)
        .eq('user_id', session.userId)
        .maybeSingle();
      if (parent.error || !parent.data?.id) throw new Error(`Could not load recording for interruption: ${parent.error?.message ?? 'recording not found.'}`);
      const { data, error } = await client.from('counting_session_recording_gaps').insert({
        id: randomUUID(),
        recording_id: parent.data.id,
        session_id: sessionId,
        user_id: session.userId,
        started_at: new Date().toISOString(),
        reason,
      }).select('id').single();
      if (error) throw new Error(`Could not save recording interruption: ${error.message}`);
      res.status(200).json({ gap_id: data.id });
      return;
    }

    if (body.action === 'close-gap') {
      if (typeof body.gap_id !== 'string' || !UUID_PATTERN.test(body.gap_id)) {
        res.status(422).json({ error: 'Hindi wastong recording interruption.' });
        return;
      }
      const client = getSupabaseServiceRole();
      if (!client) throw new Error('Camera recording database access is not configured.');
      const { error } = await client.from('counting_session_recording_gaps')
        .update({ ended_at: new Date().toISOString() })
        .eq('id', body.gap_id)
        .eq('session_id', sessionId)
        .eq('user_id', session.userId)
        .is('ended_at', null);
      if (error) throw new Error(`Could not close recording interruption: ${error.message}`);
      res.status(200).json({ updated: true });
      return;
    }

    res.status(422).json({ error: 'Hindi wastong aksyon para sa camera recording.' });
  } catch (error) {
    console.error('Could not process camera recording request.', error);
    res.status(503).json({ error: 'Hindi ma-save o maihanda ang CCTV recording ngayon.' });
  }
}
