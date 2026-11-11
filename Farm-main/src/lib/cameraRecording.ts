import { supabase } from './supabase';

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

export interface CameraRecordingGap {
  id: string;
  started_at: string;
  ended_at: string | null;
  reason: 'camera_disconnected' | 'gateway_restarted' | 'storage_unavailable';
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
  status: CameraRecordingStatus;
  upload_status: 'PENDING' | 'UPLOADING' | 'SYNCED' | 'FAILED';
}

async function loadRecording<T>(sessionId: string, statusOnly: boolean): Promise<T | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token) throw new Error('Mag-sign in muli para makita ang CCTV recording.');
  const query = statusOnly ? '&status_only=true' : '';
  const response = await fetch(`/api/camera/recordings?session_id=${encodeURIComponent(sessionId)}${query}`, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Authorization: `Bearer ${data.session.access_token}` },
  });
  const payload = await response.json().catch(() => ({})) as { recording?: T | null; error?: unknown };
  if (!response.ok) {
    throw new Error(typeof payload.error === 'string' ? payload.error : 'Hindi makuha ang CCTV recording.');
  }
  return payload.recording ?? null;
}

export async function loadFarmCameraRecording(sessionId: string): Promise<CameraSessionRecording | null> {
  return loadRecording<CameraSessionRecording>(sessionId, false);
}

export async function loadFarmCameraRecordingStatus(sessionId: string): Promise<CameraRecordingSummary | null> {
  return loadRecording<CameraRecordingSummary>(sessionId, true);
}
