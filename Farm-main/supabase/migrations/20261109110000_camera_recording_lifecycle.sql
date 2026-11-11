BEGIN;

ALTER TABLE public.counting_session_recordings
  DROP CONSTRAINT IF EXISTS counting_session_recordings_status_check;

ALTER TABLE public.counting_session_recordings
  ADD CONSTRAINT counting_session_recordings_status_check
    CHECK (status IN (
      'STARTING',
      'RECORDING',
      'PAUSED_DUE_TO_CAMERA_DISCONNECTION',
      'FINALIZING',
      'SAVED',
      'FAILED',
      'AVAILABLE',
      'UNAVAILABLE'
    ));

ALTER TABLE public.counting_session_recordings
  ADD COLUMN IF NOT EXISTS frame_width integer CHECK (frame_width IS NULL OR frame_width > 0),
  ADD COLUMN IF NOT EXISTS frame_height integer CHECK (frame_height IS NULL OR frame_height > 0),
  ADD COLUMN IF NOT EXISTS camera_id text NOT NULL DEFAULT 'C320WS-01',
  ADD COLUMN IF NOT EXISTS thumbnail_path text;

CREATE TABLE IF NOT EXISTS public.counting_session_recording_gaps (
  id uuid PRIMARY KEY,
  recording_id uuid NOT NULL REFERENCES public.counting_session_recordings(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.counting_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  reason text NOT NULL CHECK (reason IN ('camera_disconnected', 'gateway_restarted', 'storage_unavailable')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE INDEX IF NOT EXISTS counting_session_recording_gaps_owner_session_idx
  ON public.counting_session_recording_gaps(user_id, session_id, started_at);

ALTER TABLE public.counting_session_recording_gaps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS counting_session_recording_gaps_select_own
  ON public.counting_session_recording_gaps;
CREATE POLICY counting_session_recording_gaps_select_own
  ON public.counting_session_recording_gaps
  FOR SELECT TO authenticated USING (user_id = auth.uid());

REVOKE ALL ON public.counting_session_recording_gaps FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.counting_session_recording_gaps TO authenticated;
GRANT ALL ON public.counting_session_recording_gaps TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
