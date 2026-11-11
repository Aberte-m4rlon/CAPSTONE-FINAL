BEGIN;

ALTER TABLE public.counting_sessions
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE INDEX IF NOT EXISTS counting_sessions_user_archive_started_idx
  ON public.counting_sessions(user_id, archived_at, started_at DESC)
  WHERE session_type = 'OVERNIGHT_RETURN';

CREATE OR REPLACE FUNCTION public.list_camera_counting_session_progress(
  p_user_id uuid,
  p_limit integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(
    jsonb_agg(
      public.get_camera_counting_session_progress(session.id)
        || jsonb_build_object('archived_at', session.archived_at)
      ORDER BY session.started_at DESC
    ),
    '[]'::jsonb
  )
  FROM (
    SELECT id, started_at, archived_at
    FROM public.counting_sessions
    WHERE user_id = p_user_id AND session_type = 'OVERNIGHT_RETURN'
    ORDER BY started_at DESC
    LIMIT greatest(1, least(coalesce(p_limit, 30), 1000))
  ) AS session;
$$;

REVOKE ALL ON FUNCTION public.list_camera_counting_session_progress(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_camera_counting_session_progress(uuid, integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
