BEGIN;

CREATE TABLE IF NOT EXISTS public.counting_session_recordings (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL UNIQUE REFERENCES public.counting_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'RECORDING'
    CHECK (status IN ('RECORDING', 'FINALIZING', 'AVAILABLE', 'UNAVAILABLE')),
  upload_status text NOT NULL DEFAULT 'PENDING'
    CHECK (upload_status IN ('PENDING', 'UPLOADING', 'SYNCED', 'FAILED')),
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  duration_seconds numeric(12, 3) NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  file_size_bytes bigint NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0),
  video_format text NOT NULL DEFAULT 'video/mp4',
  error_status text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE TABLE IF NOT EXISTS public.counting_session_recording_segments (
  id uuid PRIMARY KEY,
  recording_id uuid NOT NULL REFERENCES public.counting_session_recordings(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.counting_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sequence integer NOT NULL CHECK (sequence >= 0),
  storage_path text NOT NULL UNIQUE,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL,
  duration_seconds numeric(12, 3) NOT NULL CHECK (duration_seconds > 0),
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0),
  video_format text NOT NULL DEFAULT 'video/mp4',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (recording_id, sequence),
  CHECK (ended_at > started_at)
);

CREATE INDEX IF NOT EXISTS counting_session_recordings_user_session_idx
  ON public.counting_session_recordings(user_id, session_id);
CREATE INDEX IF NOT EXISTS counting_session_recording_segments_session_time_idx
  ON public.counting_session_recording_segments(user_id, session_id, started_at);

ALTER TABLE public.counting_session_recordings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.counting_session_recording_segments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS counting_session_recordings_select_own
  ON public.counting_session_recordings;
CREATE POLICY counting_session_recordings_select_own
  ON public.counting_session_recordings
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS counting_session_recording_segments_select_own
  ON public.counting_session_recording_segments;
CREATE POLICY counting_session_recording_segments_select_own
  ON public.counting_session_recording_segments
  FOR SELECT TO authenticated USING (user_id = auth.uid());

REVOKE ALL ON public.counting_session_recordings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.counting_session_recording_segments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.counting_session_recordings TO authenticated;
GRANT SELECT ON public.counting_session_recording_segments TO authenticated;
GRANT ALL ON public.counting_session_recordings TO service_role;
GRANT ALL ON public.counting_session_recording_segments TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'camera-countings',
  'camera-countings',
  false,
  104857600,
  ARRAY['video/mp4']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = greatest(storage.buckets.file_size_limit, EXCLUDED.file_size_limit),
    allowed_mime_types = EXCLUDED.allowed_mime_types;

NOTIFY pgrst, 'reload schema';
COMMIT;
