import { randomUUID } from 'node:crypto';
import { getSupabaseServiceRole } from './supabaseServer';

export const CAMERA_RECORDINGS_BUCKET = 'camera-countings';

export interface CameraRecordingMetadataInput {
  sessionId: string;
  userId: string;
  startedAt?: string;
  endedAt?: string | null;
  durationSeconds?: number;
  fileSizeBytes?: number;
  status?: CameraRecordingStatus;
  uploadStatus?: 'PENDING' | 'UPLOADING' | 'SYNCED' | 'FAILED';
  videoFormat?: string;
  errorStatus?: string | null;
  storagePath?: string | null;
  frameWidth?: number | null;
  frameHeight?: number | null;
}

export type CameraRecordingStatus =
  | 'STARTING'
  | 'RECORDING'
  | 'PAUSED_DUE_TO_CAMERA_DISCONNECTION'
  | 'FINALIZING'
  | 'SAVED'
  | 'FAILED'
  | 'AVAILABLE'
  | 'UNAVAILABLE';

export interface CameraRecordingSegment {
  id: string;
  sequence: number;
  started_at: string;
  ended_at: string;
  duration_seconds: number;
  file_size_bytes: number;
  video_format: string;
  playback_url: string;
  download_url: string;
}

export interface CameraSessionRecording {
  id: string;
  session_id: string;
  status: CameraRecordingStatus;
  upload_status: 'PENDING' | 'UPLOADING' | 'SYNCED' | 'FAILED';
  started_at: string;
  ended_at: string | null;
  duration_seconds: number;
  file_size_bytes: number;
  video_format: string;
  error_status: string | null;
  segments: CameraRecordingSegment[];
  gaps: CameraRecordingGap[];
}

export interface CameraRecordingSummary {
  session_id: string;
  status: CameraSessionRecording['status'];
  upload_status: CameraSessionRecording['upload_status'];
}

export interface CameraRecordingGap {
  id: string;
  started_at: string;
  ended_at: string | null;
  reason: 'camera_disconnected' | 'gateway_restarted' | 'storage_unavailable';
}

export async function loadCameraRecordingSummaries(
  userId: string,
  sessionIds: string[],
): Promise<CameraRecordingSummary[]> {
  if (!sessionIds.length) return [];
  const client = getSupabaseServiceRole();
  if (!client) throw new Error('Camera recording database access is not configured.');
  const { data, error } = await client.from('counting_session_recordings')
    .select('session_id,status,upload_status')
    .eq('user_id', userId)
    .in('session_id', sessionIds);
  if (error) throw new Error(`Could not load camera recording status: ${error.message}`);
  return (data ?? []) as CameraRecordingSummary[];
}

export async function upsertCameraSessionRecording(
  input: CameraRecordingMetadataInput,
): Promise<string> {
  const client = getSupabaseServiceRole();
  if (!client) throw new Error('Camera recording database access is not configured.');

  const existing = await client.from('counting_session_recordings')
    .select('id')
    .eq('session_id', input.sessionId)
    .eq('user_id', input.userId)
    .maybeSingle();

  const recordingId = existing.data?.id ? String(existing.data.id) : randomUUID();
  const upsertRow = {
    id: recordingId,
    session_id: input.sessionId,
    user_id: input.userId,
    status: input.status ?? 'RECORDING',
    upload_status: input.uploadStatus ?? 'PENDING',
    started_at: input.startedAt ?? new Date().toISOString(),
    ended_at: input.endedAt ?? null,
    duration_seconds: Number(input.durationSeconds ?? 0),
    file_size_bytes: Number(input.fileSizeBytes ?? 0),
    video_format: input.videoFormat ?? 'video/mp4',
    error_status: input.errorStatus ?? null,
    frame_width: input.frameWidth ?? null,
    frame_height: input.frameHeight ?? null,
    updated_at: new Date().toISOString(),
  };

  const { error } = await client.from('counting_session_recordings').upsert(upsertRow, {
    onConflict: 'session_id',
    ignoreDuplicates: false,
  });
  if (error) throw new Error(`Could not save camera recording metadata: ${error.message}`);

  return recordingId;
}

export async function updateCameraSessionRecordingStatus(
  sessionId: string,
  userId: string,
  patch: Partial<Pick<CameraSessionRecording, 'status' | 'upload_status' | 'ended_at' | 'duration_seconds' | 'file_size_bytes' | 'error_status'>>,
): Promise<void> {
  const client = getSupabaseServiceRole();
  if (!client) throw new Error('Camera recording database access is not configured.');

  const { error } = await client.from('counting_session_recordings')
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
    })
    .eq('session_id', sessionId)
    .eq('user_id', userId);
  if (error) throw new Error(`Could not update camera recording status: ${error.message}`);
}

export async function appendCameraSessionRecordingSegment(
  userId: string,
  sessionId: string,
  storagePath: string,
  startedAt: string,
  endedAt: string,
  durationSeconds: number,
  fileSizeBytes: number,
  sequence: number,
): Promise<string> {
  const client = getSupabaseServiceRole();
  if (!client) throw new Error('Camera recording database access is not configured.');
  const { data: parent, error: parentError } = await client.from('counting_session_recordings')
    .select('id')
    .eq('session_id', sessionId)
    .eq('user_id', userId)
    .maybeSingle();
  if (parentError) throw new Error(`Could not load recording for segment: ${parentError.message}`);
  if (!parent?.id) throw new Error('Cannot save a segment without its counting session recording.');
  const recordingId = randomUUID();
  const { error } = await client.from('counting_session_recording_segments').upsert({
    id: recordingId,
    session_id: sessionId,
    user_id: userId,
    recording_id: String(parent.id),
    storage_path: storagePath,
    started_at: startedAt,
    ended_at: endedAt,
    duration_seconds: durationSeconds,
    file_size_bytes: fileSizeBytes,
    sequence,
    video_format: 'video/mp4',
  }, { onConflict: 'recording_id,sequence', ignoreDuplicates: true });
  if (error) throw new Error(`Could not save recording segment: ${error.message}`);
  return recordingId;
}

export async function loadCameraSessionRecording(
  userId: string,
  sessionId: string,
): Promise<CameraSessionRecording | null> {
  const client = getSupabaseServiceRole();
  if (!client) throw new Error('Camera recording database access is not configured.');
  const { data: recording, error: recordingError } = await client.from('counting_session_recordings')
    .select('id,session_id,status,upload_status,started_at,ended_at,duration_seconds,file_size_bytes,video_format,error_status')
    .eq('user_id', userId)
    .eq('session_id', sessionId)
    .maybeSingle();
  if (recordingError) throw new Error(`Could not load camera recording: ${recordingError.message}`);
  if (!recording) return null;

  const { data: rows, error: segmentsError } = await client.from('counting_session_recording_segments')
    .select('id,sequence,storage_path,started_at,ended_at,duration_seconds,file_size_bytes,video_format')
    .eq('user_id', userId)
    .eq('session_id', sessionId)
    .order('sequence', { ascending: true });
  if (segmentsError) throw new Error(`Could not load camera recording segments: ${segmentsError.message}`);

  const segments: CameraRecordingSegment[] = [];
  for (const row of rows ?? []) {
    const { data: signed, error: signedError } = await client.storage
      .from(CAMERA_RECORDINGS_BUCKET)
      .createSignedUrl(String(row.storage_path), 10 * 60);
    if (signedError || !signed?.signedUrl) {
      throw new Error(`Could not create secure playback access for recording segment ${row.id}.`);
    }
    const { data: download, error: downloadError } = await client.storage
      .from(CAMERA_RECORDINGS_BUCKET)
      .createSignedUrl(String(row.storage_path), 10 * 60, { download: true });
    if (downloadError || !download?.signedUrl) {
      throw new Error(`Could not create secure download access for recording segment ${row.id}.`);
    }
    segments.push({
      id: String(row.id),
      sequence: Number(row.sequence),
      started_at: String(row.started_at),
      ended_at: String(row.ended_at),
      duration_seconds: Number(row.duration_seconds),
      file_size_bytes: Number(row.file_size_bytes),
      video_format: String(row.video_format),
      playback_url: signed.signedUrl,
      download_url: download.signedUrl,
    });
  }
  const { data: gapRows, error: gapsError } = await client.from('counting_session_recording_gaps')
    .select('id,started_at,ended_at,reason')
    .eq('user_id', userId)
    .eq('session_id', sessionId)
    .order('started_at', { ascending: true });
  if (gapsError) throw new Error(`Could not load recording interruptions: ${gapsError.message}`);
  return {
    ...(recording as Omit<CameraSessionRecording, 'segments'>),
    duration_seconds: Number(recording.duration_seconds),
    file_size_bytes: Number(recording.file_size_bytes),
    segments,
    gaps: (gapRows ?? []) as CameraRecordingGap[],
  };
}
