-- Cap camera counting session entry/inside counts at required_total (owned active animals)
-- so counts never exceed the farm owner's actual livestock count.

CREATE OR REPLACE FUNCTION public.record_camera_counting_event(
  p_session_id uuid,
  p_user_id uuid,
  p_camera_id text,
  p_event_key text,
  p_tracking_id text,
  p_animal_type text,
  p_direction text,
  p_confidence numeric,
  p_config_revision bigint DEFAULT 0,
  p_previous_centroid jsonb DEFAULT NULL,
  p_current_centroid jsonb DEFAULT NULL,
  p_crossing_direction text DEFAULT NULL,
  p_previous_side text DEFAULT NULL,
  p_current_side text DEFAULT NULL,
  p_gate_line_y numeric DEFAULT 0.55,
  p_crossing_margin numeric DEFAULT 0.025,
  p_frame_width integer DEFAULT 960,
  p_frame_height integer DEFAULT 540,
  p_minimum_displacement_px numeric DEFAULT 12,
  p_event_type text DEFAULT 'ENTRY',
  p_line_label text DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_session public.counting_sessions;
  v_detected_at timestamptz;
  v_inserted_id uuid;
  v_new_inside integer;
  v_new_entered integer;
  v_cap integer;
  v_line_y numeric;
  v_entry_flow text;
  v_previous_y numeric;
  v_current_y numeric;
  v_margin numeric;
  v_geometry_direction text;
  v_expected_direction text;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Camera crossing owner is required.' USING errcode = '22023';
  END IF;
  IF coalesce(nullif(trim(p_event_key), ''), '') = '' OR coalesce(nullif(trim(p_tracking_id), ''), '') = '' THEN
    RAISE EXCEPTION 'Camera crossing event_key and tracking_id are required.' USING errcode = '22023';
  END IF;
  IF p_animal_type NOT IN ('goat', 'sheep', 'unknown') THEN
    RAISE EXCEPTION 'Camera crossing species must be goat, sheep, or unknown.' USING errcode = '22023';
  END IF;
  IF p_direction NOT IN ('entry', 'exit') THEN
    RAISE EXCEPTION 'Camera crossing direction must be entry or exit.' USING errcode = '22023';
  END IF;

  SELECT s.gate_line_y, s.entry_flow INTO v_line_y, v_entry_flow
  FROM public.camera_gate_settings AS s
  WHERE s.user_id = p_user_id AND s.camera_id = p_camera_id;
  v_line_y := coalesce(v_line_y, p_gate_line_y, 0.55);
  v_entry_flow := coalesce(v_entry_flow, 'top-to-bottom');
  v_margin := greatest(coalesce(p_crossing_margin, 0.025), 0.025);

  v_previous_y := nullif(p_previous_centroid->>'y', '')::numeric;
  v_current_y := nullif(p_current_centroid->>'y', '')::numeric;
  IF v_previous_y IS NULL OR v_current_y IS NULL THEN
    RAISE EXCEPTION 'Camera crossing centroids are required.' USING errcode = '22023';
  END IF;

  IF v_previous_y <= (v_line_y - v_margin) AND v_current_y >= (v_line_y + v_margin) THEN
    v_geometry_direction := 'top-to-bottom';
  ELSIF v_previous_y >= (v_line_y + v_margin) AND v_current_y <= (v_line_y - v_margin) THEN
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

  v_cap := greatest(coalesce(v_session.required_total, 0), 0);
  IF v_cap > 0 AND coalesce(v_session.inside_total, 0) >= v_cap AND p_direction = 'entry' THEN
    RETURN jsonb_build_object(
      'accepted', true,
      'duplicate', false,
      'capped', true,
      'session_id', v_session.id,
      'progress', public.get_camera_counting_session_progress(v_session.id)
    );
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
    v_new_entered := CASE WHEN v_cap > 0 THEN least(v_session.entered_total + 1, v_cap) ELSE v_session.entered_total + 1 END;
    v_new_inside := CASE WHEN v_cap > 0 THEN least(v_session.inside_total + 1, v_cap) ELSE v_session.inside_total + 1 END;
    UPDATE public.counting_sessions AS session
    SET entered_goats = least(session.entered_goats + CASE WHEN p_animal_type = 'goat' THEN 1 ELSE 0 END, greatest(session.required_goats, v_cap)),
        entered_sheep = least(session.entered_sheep + CASE WHEN p_animal_type = 'sheep' THEN 1 ELSE 0 END, greatest(session.required_sheep, v_cap)),
        entered_total = v_new_entered,
        inside_total = v_new_inside,
        missing_goats = greatest(session.required_goats - least(session.entered_goats + CASE WHEN p_animal_type = 'goat' THEN 1 ELSE 0 END, greatest(session.required_goats, v_cap)), 0),
        missing_sheep = greatest(session.required_sheep - least(session.entered_sheep + CASE WHEN p_animal_type = 'sheep' THEN 1 ELSE 0 END, greatest(session.required_sheep, v_cap)), 0),
        missing_total = greatest(v_cap - v_new_inside, 0),
        status = CASE WHEN v_cap > 0 AND v_new_inside >= v_cap THEN 'COMPLETE' ELSE 'ONGOING' END,
        completed_at = CASE WHEN v_cap > 0 AND v_new_inside >= v_cap THEN v_detected_at ELSE NULL END,
        ended_at = CASE WHEN v_cap > 0 AND v_new_inside >= v_cap THEN v_detected_at ELSE NULL END,
        updated_at = v_detected_at
    WHERE session.id = v_session.id;

    IF v_cap > 0 AND v_new_inside >= v_cap THEN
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
        missing_total = greatest(v_cap - v_new_inside, 0),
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
