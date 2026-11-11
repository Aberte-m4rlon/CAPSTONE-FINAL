BEGIN;

ALTER TABLE public.counting_sessions
  ADD COLUMN IF NOT EXISTS inside_total integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.counting_sessions'::regclass
      AND conname = 'counting_sessions_inside_total_nonnegative_check'
  ) THEN
    ALTER TABLE public.counting_sessions
      ADD CONSTRAINT counting_sessions_inside_total_nonnegative_check
      CHECK (inside_total >= 0) NOT VALID;
  END IF;
END;
$$;

UPDATE public.counting_sessions
SET inside_total = greatest(coalesce(entered_total, 0) - coalesce(exit_event_count, 0), 0),
    missing_total = greatest(
      coalesce(required_total, 0)
        - greatest(coalesce(entered_total, 0) - coalesce(exit_event_count, 0), 0),
      0
    )
WHERE session_type = 'OVERNIGHT_RETURN';

ALTER TABLE public.counting_sessions
  VALIDATE CONSTRAINT counting_sessions_inside_total_nonnegative_check;

CREATE OR REPLACE FUNCTION public.get_camera_counting_session_progress(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_session public.counting_sessions%rowtype;
BEGIN
  SELECT * INTO v_session FROM public.counting_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  RETURN jsonb_build_object(
    'id', v_session.id, 'user_id', v_session.user_id, 'camera_id', v_session.camera_id,
    'session_type', v_session.session_type, 'status', v_session.status,
    'started_at', v_session.started_at, 'period_hours', v_session.period_hours,
    'period_ends_at', v_session.period_ends_at,
    'completed_at', v_session.completed_at, 'ended_at', v_session.ended_at,
    'required_goats', v_session.required_goats, 'required_sheep', v_session.required_sheep,
    'required_total', v_session.required_total,
    'entered_goats', v_session.entered_goats, 'entered_sheep', v_session.entered_sheep,
    'entered_total', v_session.entered_total, 'inside_total', v_session.inside_total,
    'missing_goats', v_session.missing_goats, 'missing_sheep', v_session.missing_sheep,
    'missing_total', v_session.missing_total,
    'entry_event_count', v_session.entered_total, 'exit_event_count', v_session.exit_event_count,
    'camera_incomplete', v_session.camera_incomplete
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_camera_counting_event(
  p_user_id uuid,
  p_session_id uuid,
  p_event_key uuid,
  p_tracking_id text,
  p_animal_type text,
  p_direction text,
  p_confidence numeric,
  p_config_revision bigint,
  p_camera_id text DEFAULT 'C320WS-01'
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_session public.counting_sessions%rowtype;
  v_inserted_id uuid;
  v_detected_at timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_event_key IS NULL
     OR p_tracking_id IS NULL OR p_tracking_id !~ '^T-[0-9]{3,12}$'
     OR p_animal_type IS NULL OR p_animal_type NOT IN ('goat', 'sheep')
     OR p_direction IS NULL OR p_direction NOT IN ('entry', 'exit')
     OR p_confidence IS NULL OR p_confidence < 0 OR p_confidence > 1
     OR p_config_revision IS NULL OR p_config_revision < 0
     OR p_camera_id IS NULL THEN
    RAISE EXCEPTION 'Invalid camera counting event.' USING errcode = '22023';
  END IF;
  IF p_session_id IS NULL THEN
    RETURN jsonb_build_object('accepted', true, 'reason', 'no_session_config');
  END IF;

  PERFORM public.finalize_overdue_camera_counting_sessions(p_user_id);
  SELECT * INTO v_session FROM public.counting_sessions
  WHERE id = p_session_id AND user_id = p_user_id AND camera_id = p_camera_id
    AND session_type = 'OVERNIGHT_RETURN' AND status = 'ONGOING'
  FOR UPDATE;
  IF NOT FOUND OR v_session.period_ends_at IS NULL THEN
    RETURN jsonb_build_object('accepted', true, 'reason', 'no_active_session');
  END IF;

  v_detected_at := clock_timestamp();
  IF v_detected_at >= v_session.period_ends_at THEN
    RETURN jsonb_build_object('accepted', true, 'reason', 'counting_period_ended');
  END IF;

  INSERT INTO public.counting_session_events(
    session_id, user_id, event_key, tracking_id, animal_type, direction,
    confidence, config_revision, detected_at, created_at
  ) VALUES (
    v_session.id, p_user_id, p_event_key, p_tracking_id, p_animal_type, p_direction,
    p_confidence, p_config_revision, v_detected_at, v_detected_at
  ) ON CONFLICT (user_id, event_key) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NOT NULL AND p_direction = 'entry' THEN
    UPDATE public.counting_sessions AS session
    SET entered_goats = session.entered_goats + CASE WHEN p_animal_type = 'goat' THEN 1 ELSE 0 END,
        entered_sheep = session.entered_sheep + CASE WHEN p_animal_type = 'sheep' THEN 1 ELSE 0 END,
        entered_total = session.entered_total + 1,
        inside_total = session.inside_total + 1,
        missing_goats = greatest(session.required_goats - session.entered_goats - CASE WHEN p_animal_type = 'goat' THEN 1 ELSE 0 END, 0),
        missing_sheep = greatest(session.required_sheep - session.entered_sheep - CASE WHEN p_animal_type = 'sheep' THEN 1 ELSE 0 END, 0),
        missing_total = greatest(session.required_total - session.inside_total - 1, 0),
        updated_at = v_detected_at
    WHERE session.id = v_session.id;
  ELSIF v_inserted_id IS NOT NULL AND p_direction = 'exit' THEN
    UPDATE public.counting_sessions AS session
    SET exit_event_count = session.exit_event_count + 1,
        inside_total = greatest(session.inside_total - 1, 0),
        missing_total = greatest(
          session.required_total - greatest(session.inside_total - 1, 0),
          0
        ),
        updated_at = v_detected_at
    WHERE session.id = v_session.id;
  END IF;

  RETURN jsonb_build_object(
    'accepted', true, 'duplicate', v_inserted_id IS NULL, 'event_id', v_inserted_id,
    'session_id', v_session.id,
    'progress', public.get_camera_counting_session_progress(v_session.id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_overdue_camera_counting_sessions(p_user_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_session public.counting_sessions%rowtype;
  v_status text;
  v_count integer := 0;
  v_outage_text text;
  v_has_outage boolean;
BEGIN
  FOR v_session IN
    SELECT * FROM public.counting_sessions
    WHERE session_type = 'OVERNIGHT_RETURN' AND status = 'ONGOING'
      AND period_ends_at IS NOT NULL AND period_ends_at <= clock_timestamp()
      AND (p_user_id IS NULL OR user_id = p_user_id)
    ORDER BY period_ends_at
    FOR UPDATE
  LOOP
    UPDATE public.counting_session_camera_outages
    SET ended_at = v_session.period_ends_at
    WHERE session_id = v_session.id AND ended_at IS NULL;

    SELECT EXISTS (
      SELECT 1 FROM public.counting_session_camera_outages outage
      WHERE outage.session_id = v_session.id
        AND outage.started_at < v_session.period_ends_at
        AND coalesce(outage.ended_at, v_session.period_ends_at) > outage.started_at
    ) INTO v_has_outage;

    v_session.missing_total := greatest(v_session.required_total - v_session.inside_total, 0);
    v_status := CASE WHEN v_session.missing_total = 0 THEN 'COMPLETE' ELSE 'MISSING' END;
    UPDATE public.counting_sessions
    SET status = v_status,
        missing_total = v_session.missing_total,
        camera_incomplete = v_has_outage,
        ended_at = v_session.period_ends_at,
        completed_at = CASE WHEN v_status = 'COMPLETE' THEN v_session.period_ends_at ELSE NULL END,
        updated_at = clock_timestamp()
    WHERE id = v_session.id AND status = 'ONGOING';

    IF FOUND THEN
      IF v_status = 'MISSING' THEN
        v_outage_text := CASE WHEN v_has_outage
          THEN ' May camera interruption kaya maaaring hindi kumpleto ang bilang; beripikahin muna ang mga hayop sa kulungan.'
          ELSE '' END;
        INSERT INTO public.notifications(
          user_id, type, title, description, message, priority, severity,
          link, related_type, related_id, event_key, read, is_read
        ) VALUES (
          v_session.user_id, 'Camera Counting',
          CASE WHEN v_has_outage THEN 'Bilang na kailangang beripikahin' ELSE 'May kulang sa bilang ngayong gabi' END,
          format('May %s hayop na hindi naitala sa loob ng kulungan ngayong gabi.%s',
            v_session.missing_total, v_outage_text),
          format('Expected: %s. Nasa loob: %s.%s',
            v_session.required_total, v_session.inside_total, v_outage_text),
          'Warning', 'warning', '/livestock-monitoring', 'camera_counting',
          v_session.id::text, 'camera-count-missing:' || v_session.id::text, false, false
        ) ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
      ELSE
        INSERT INTO public.notifications(
          user_id, type, title, description, message, priority, severity,
          link, related_type, related_id, event_key, read, is_read
        ) VALUES (
          v_session.user_id, 'Camera Counting',
          CASE WHEN v_has_outage THEN 'Bilang natapos; may camera interruption' ELSE 'Kumpleto ang bilang ngayong gabi' END,
          CASE WHEN v_has_outage
            THEN 'Naabot ang expected count, pero may camera interruption. Maaaring hindi kumpleto ang tala.'
            ELSE 'Kumpleto ang bilang ng mga hayop na naitala sa loob ng kulungan.' END,
          format('Expected: %s. Nasa loob: %s.',
            v_session.required_total, v_session.inside_total),
          CASE WHEN v_has_outage THEN 'Warning' ELSE 'Normal' END,
          CASE WHEN v_has_outage THEN 'warning' ELSE 'normal' END,
          '/livestock-monitoring', 'camera_counting', v_session.id::text,
          'camera-count-complete:' || v_session.id::text, false, false
        ) ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
      END IF;
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
