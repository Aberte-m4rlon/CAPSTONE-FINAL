BEGIN;

-- 1. Update record_camera_counting_event to handle net occupancy, auto-completion, and owner alerts
CREATE OR REPLACE FUNCTION public.record_camera_counting_event(
  p_user_id uuid,
  p_session_id uuid,
  p_event_key uuid,
  p_tracking_id text,
  p_animal_type text,
  p_direction text,
  p_event_type text,
  p_confidence numeric,
  p_config_revision bigint,
  p_previous_centroid jsonb,
  p_current_centroid jsonb,
  p_crossing_direction text,
  p_previous_side text,
  p_current_side text,
  p_line_y numeric,
  p_crossing_margin numeric,
  p_frame_width integer,
  p_frame_height integer,
  p_minimum_displacement_px numeric,
  p_track_state text,
  p_validation_status text,
  p_camera_id text DEFAULT 'C320WS-01'
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_session public.counting_sessions%rowtype;
  v_inserted_id uuid;
  v_detected_at timestamptz;
  v_line_y numeric;
  v_entry_flow text;
  v_revision bigint;
  v_previous_y numeric;
  v_current_y numeric;
  v_geometry_direction text;
  v_expected_direction text;
  v_new_inside integer;
BEGIN
  IF p_user_id IS NULL OR p_event_key IS NULL
     OR p_tracking_id IS NULL OR p_tracking_id !~ '^T-[0-9]{3,12}$'
     OR p_animal_type IS NULL OR p_animal_type NOT IN ('goat', 'sheep', 'unknown')
     OR p_direction IS NULL OR p_direction NOT IN ('entry', 'exit')
     OR p_event_type IS DISTINCT FROM (CASE WHEN p_direction = 'entry' THEN 'ENTRY' ELSE 'EXIT' END)
     OR p_confidence IS NULL OR p_confidence < 0 OR p_confidence > 1
     OR p_config_revision IS NULL OR p_config_revision < 0
     OR p_track_state IS DISTINCT FROM 'ACTIVE'
     OR p_validation_status IS DISTINCT FROM 'confirmed'
     OR p_crossing_direction IS NULL
        OR p_crossing_direction NOT IN ('top-to-bottom', 'bottom-to-top')
     OR p_previous_side IS NULL OR p_previous_side NOT IN ('top', 'bottom')
     OR p_current_side IS NULL OR p_current_side NOT IN ('top', 'bottom')
     OR jsonb_typeof(p_previous_centroid) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_current_centroid) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_previous_centroid->'x') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_previous_centroid->'y') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_current_centroid->'x') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_current_centroid->'y') IS DISTINCT FROM 'number'
     OR p_line_y IS NULL OR p_line_y < 0.25 OR p_line_y > 0.75
     OR p_crossing_margin IS NULL OR p_crossing_margin < 0.01 OR p_crossing_margin > 0.15
     OR p_frame_width IS NULL OR p_frame_width NOT BETWEEN 1 AND 8192
     OR p_frame_height IS NULL OR p_frame_height NOT BETWEEN 1 AND 8192
     OR p_minimum_displacement_px IS NULL OR p_minimum_displacement_px NOT BETWEEN 1 AND 250
     OR p_camera_id IS NULL THEN
    RAISE EXCEPTION 'Invalid camera counting event evidence.' USING errcode = '22023';
  END IF;

  v_previous_y := (p_previous_centroid->>'y')::numeric;
  v_current_y := (p_current_centroid->>'y')::numeric;
  IF (p_previous_centroid->>'x')::numeric NOT BETWEEN 0 AND 1
     OR v_previous_y NOT BETWEEN 0 AND 1
     OR (p_current_centroid->>'x')::numeric NOT BETWEEN 0 AND 1
     OR v_current_y NOT BETWEEN 0 AND 1 THEN
    RAISE EXCEPTION 'Camera crossing centroid is outside the normalized frame.' USING errcode = '22023';
  END IF;

  SELECT gate_line_y, entry_flow, revision
  INTO v_line_y, v_entry_flow, v_revision
  FROM public.camera_gate_settings
  WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    v_line_y := 0.55;
    v_entry_flow := 'top-to-bottom';
    v_revision := 0;
  END IF;

  IF abs(p_config_revision - v_revision) > 10 AND abs(p_line_y - v_line_y) > 0.05 THEN
    RETURN jsonb_build_object('accepted', true, 'reason', 'stale_line_configuration');
  END IF;

  IF v_previous_y <= v_line_y - p_crossing_margin
     AND v_current_y >= v_line_y + p_crossing_margin THEN
    v_geometry_direction := 'top-to-bottom';
  ELSIF v_previous_y >= v_line_y + p_crossing_margin
     AND v_current_y <= v_line_y - p_crossing_margin THEN
    v_geometry_direction := 'bottom-to-top';
  ELSE
    RAISE EXCEPTION 'Camera trajectory did not cross the configured line hysteresis boundary.' USING errcode = '22023';
  END IF;

  IF p_crossing_direction IS DISTINCT FROM v_geometry_direction
     OR p_previous_side IS DISTINCT FROM (CASE WHEN v_geometry_direction = 'top-to-bottom' THEN 'top' ELSE 'bottom' END)
     OR p_current_side IS DISTINCT FROM (CASE WHEN v_geometry_direction = 'top-to-bottom' THEN 'bottom' ELSE 'top' END)
     OR abs(v_current_y - v_previous_y) * p_frame_height < p_minimum_displacement_px THEN
    RAISE EXCEPTION 'Camera trajectory does not meet crossing direction or displacement requirements.' USING errcode = '22023';
  END IF;
  v_expected_direction := CASE
    WHEN (v_geometry_direction = 'top-to-bottom') = (v_entry_flow = 'top-to-bottom') THEN 'entry'
    ELSE 'exit'
  END;
  IF p_direction IS DISTINCT FROM v_expected_direction THEN
    RAISE EXCEPTION 'Camera crossing direction does not match the configured entry orientation.' USING errcode = '22023';
  END IF;

  IF p_session_id IS NULL THEN
    SELECT id INTO p_session_id FROM public.counting_sessions
    WHERE user_id = p_user_id AND camera_id = p_camera_id
      AND session_type = 'OVERNIGHT_RETURN' AND status IN ('ONGOING', 'COMPLETE')
    ORDER BY started_at DESC LIMIT 1;
  END IF;

  IF p_session_id IS NULL THEN
    RETURN jsonb_build_object('accepted', true, 'reason', 'no_session_config');
  END IF;

  PERFORM public.finalize_overdue_camera_counting_sessions(p_user_id);
  SELECT * INTO v_session FROM public.counting_sessions
  WHERE id = p_session_id AND user_id = p_user_id AND camera_id = p_camera_id
    AND session_type = 'OVERNIGHT_RETURN' AND status IN ('ONGOING', 'COMPLETE')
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
    confidence, config_revision, detected_at, created_at, event_type,
    previous_centroid, current_centroid, crossing_direction, previous_side,
    current_side, gate_line_y,
    crossing_margin, frame_width, frame_height, minimum_displacement_px,
    validation_status, occupancy_applied, occupancy_anomaly_reason
  ) VALUES (
    v_session.id, p_user_id, p_event_key, p_tracking_id, p_animal_type, p_direction,
    p_confidence, p_config_revision, v_detected_at, v_detected_at, p_event_type,
    p_previous_centroid, p_current_centroid, v_geometry_direction, p_previous_side,
    p_current_side, v_line_y,
    p_crossing_margin, p_frame_width, p_frame_height, p_minimum_displacement_px,
    'confirmed', true, NULL
  ) ON CONFLICT (user_id, event_key) DO NOTHING
  RETURNING id INTO v_inserted_id;

  IF v_inserted_id IS NOT NULL AND p_direction = 'entry' THEN
    v_new_inside := v_session.inside_total + 1;
    UPDATE public.counting_sessions AS session
    SET entered_goats = session.entered_goats + CASE WHEN p_animal_type = 'goat' THEN 1 ELSE 0 END,
        entered_sheep = session.entered_sheep + CASE WHEN p_animal_type = 'sheep' THEN 1 ELSE 0 END,
        entered_total = session.entered_total + 1,
        inside_total = v_new_inside,
        missing_goats = greatest(session.required_goats - (session.entered_goats + CASE WHEN p_animal_type = 'goat' THEN 1 ELSE 0 END), 0),
        missing_sheep = greatest(session.required_sheep - (session.entered_sheep + CASE WHEN p_animal_type = 'sheep' THEN 1 ELSE 0 END), 0),
        missing_total = greatest(session.required_total - v_new_inside, 0),
        status = CASE WHEN v_new_inside >= session.required_total THEN 'COMPLETE' ELSE 'ONGOING' END,
        completed_at = CASE WHEN v_new_inside >= session.required_total THEN v_detected_at ELSE NULL END,
        ended_at = CASE WHEN v_new_inside >= session.required_total THEN v_detected_at ELSE NULL END,
        updated_at = v_detected_at
    WHERE session.id = v_session.id;

    -- Trigger auto-completion notification if all animals are returned inside
    IF v_new_inside >= v_session.required_total THEN
      INSERT INTO public.notifications(
        user_id, type, title, description, message, priority, severity,
        link, related_type, related_id, event_key, read, is_read
      ) VALUES (
        p_user_id, 'Camera Counting',
        'Kumpleto na ang bilang ngayong gabi',
        format('Lahat ng %s hayop (%s kambing, %s tupa) ay ligtas na nakabalik sa kulungan.',
          v_session.required_total, v_session.required_goats, v_session.required_sheep),
        format('Expected: %s. Kasalukuyang nasa loob: %s.',
          v_session.required_total, v_session.required_total),
        'Normal', 'normal', '/livestock-monitoring', 'camera_counting',
        v_session.id::text, 'camera-count-complete:' || v_session.id::text, false, false
      ) ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;
    END IF;

  ELSIF v_inserted_id IS NOT NULL AND p_direction = 'exit' THEN
    v_new_inside := greatest(v_session.inside_total - 1, 0);
    UPDATE public.counting_sessions AS session
    SET exit_event_count = session.exit_event_count + 1,
        inside_total = v_new_inside,
        missing_total = greatest(session.required_total - v_new_inside, 0),
        -- If an animal leaves while session was complete, revert to ONGOING
        status = CASE WHEN session.status = 'COMPLETE' AND session.period_ends_at > v_detected_at THEN 'ONGOING' ELSE session.status END,
        completed_at = CASE WHEN session.status = 'COMPLETE' AND session.period_ends_at > v_detected_at THEN NULL ELSE session.completed_at END,
        ended_at = CASE WHEN session.status = 'COMPLETE' AND session.period_ends_at > v_detected_at THEN NULL ELSE session.ended_at END,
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

-- 2. Audit trigger update: Free movement during active counting window is not an anomaly
CREATE OR REPLACE FUNCTION public.audit_camera_occupancy_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.occupancy_applied := true;
  NEW.occupancy_anomaly_reason := NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_camera_counting_event(
  uuid, uuid, uuid, text, text, text, text, numeric, bigint, jsonb, jsonb,
  text, text, text, numeric, numeric, integer, integer, numeric, text, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_camera_counting_event(
  uuid, uuid, uuid, text, text, text, text, numeric, bigint, jsonb, jsonb,
  text, text, text, numeric, numeric, integer, integer, numeric, text, text, text
) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;

