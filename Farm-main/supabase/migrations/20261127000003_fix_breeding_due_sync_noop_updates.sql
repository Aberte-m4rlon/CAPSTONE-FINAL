-- Prevent sync_breeding_due_alerts() from performing no-op UPDATEs on already-read
-- breeding_due:% notifications every 60 seconds, which flooded public.activity_logs
-- via the activity_audit trigger.
BEGIN;

CREATE OR REPLACE FUNCTION public.sync_breeding_due_alerts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_record record;
  v_created integer := 0;
  v_was_active_same_date boolean;
  v_event_key text;
  v_count integer;
  v_today date := (now() AT TIME ZONE 'Asia/Manila')::date;
BEGIN
  IF auth.uid() IS NULL AND COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Kailangan ng naka-login na user.';
  END IF;

  FOR v_record IN
    SELECT br.id AS breeding_id, br.user_id, br.animal_id, br.expected_kidding_date,
      a.name AS animal_name, a.tag_id, a.species
    FROM public.breeding_records AS br
    JOIN public.animals AS a ON a.id = br.animal_id AND a.user_id = br.user_id
    WHERE br.status = 'Pregnant'
      AND br.expected_kidding_date IS NOT NULL
      AND br.expected_kidding_date <= v_today
      AND br.actual_kidding_date IS NULL
      AND br.archived_at IS NULL
      AND a.archived IS NOT TRUE
      AND a.archived_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.breeding_birth_events AS be
        WHERE be.breeding_id = br.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.animal_sales AS sale
        WHERE sale.user_id = br.user_id AND sale.animal_id = br.animal_id
      )
      AND (auth.uid() IS NULL OR br.user_id = auth.uid())
    ORDER BY br.expected_kidding_date, a.name, br.id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(
      v_record.breeding_id::text || ':' || v_record.expected_kidding_date::text,
      1
    ));
    SELECT EXISTS (
      SELECT 1 FROM public.breeding_due_alerts AS existing
      WHERE existing.breeding_id = v_record.breeding_id
        AND existing.active
        AND existing.expected_due_date = v_record.expected_kidding_date
    ) INTO v_was_active_same_date;

    IF NOT v_was_active_same_date THEN
      INSERT INTO public.breeding_due_alerts (
        user_id, breeding_id, animal_id, expected_due_date, active,
        acknowledged_at, resolved_at, updated_at
      ) VALUES (
        v_record.user_id, v_record.breeding_id, v_record.animal_id,
        v_record.expected_kidding_date, true, NULL, NULL, now()
      )
      ON CONFLICT (breeding_id) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        animal_id = EXCLUDED.animal_id,
        acknowledged_at = CASE
          WHEN public.breeding_due_alerts.expected_due_date IS DISTINCT FROM EXCLUDED.expected_due_date
            OR public.breeding_due_alerts.active IS NOT TRUE THEN NULL
          ELSE public.breeding_due_alerts.acknowledged_at
        END,
        expected_due_date = EXCLUDED.expected_due_date,
        active = true,
        resolved_at = NULL,
        updated_at = now();
    END IF;

    v_event_key := 'breeding_due:' || v_record.breeding_id::text || ':' || v_record.expected_kidding_date::text;
    INSERT INTO public.notifications (
      user_id, type, title, description, message, priority, severity,
      link, related_type, related_id, animal_id, event_key, read, is_read, updated_at
    ) VALUES (
      v_record.user_id, 'Breeding',
      'Oras na ng Panganganak',
      format('Due na manganak si %s (%s). Pakitingnan ang kulungan at i-record ang resulta.', v_record.animal_name, v_record.tag_id),
      format('Posibleng manganak na si %s. Pakitingnan ang kulungan at i-record ang resulta ng panganganak.', v_record.animal_name),
      'Warning', 'warning',
      '/breeding?breedingId=' || v_record.breeding_id::text,
      'breeding', v_record.breeding_id::text, v_record.animal_id,
      v_event_key, false, false, now()
    ) ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING;

    IF NOT v_was_active_same_date THEN
      v_created := v_created + 1;
      PERFORM public.record_breeding_activity(
        v_record.user_id, v_record.breeding_id, v_record.animal_id,
        'due_alert_generated',
        COALESCE(NULLIF(v_record.animal_name, ''), v_record.tag_id),
        jsonb_build_object('expected_due_date', v_record.expected_kidding_date, 'animal_tag', v_record.tag_id)
      );
    END IF;
  END LOOP;

  UPDATE public.breeding_due_alerts AS due
  SET active = false, resolved_at = COALESCE(due.resolved_at, now()), updated_at = now()
  WHERE due.active
    AND (auth.uid() IS NULL OR due.user_id = auth.uid())
    AND NOT EXISTS (
      SELECT 1 FROM public.breeding_records AS br
      JOIN public.animals AS a ON a.id = br.animal_id AND a.user_id = br.user_id
      WHERE br.id = due.breeding_id
        AND br.user_id = due.user_id
        AND br.status = 'Pregnant'
        AND br.expected_kidding_date <= v_today
        AND br.actual_kidding_date IS NULL
        AND br.archived_at IS NULL
        AND a.archived IS NOT TRUE
        AND a.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.breeding_birth_events AS be WHERE be.breeding_id = br.id)
        AND NOT EXISTS (SELECT 1 FROM public.animal_sales AS sale WHERE sale.user_id = br.user_id AND sale.animal_id = br.animal_id)
    );

  UPDATE public.notifications AS n
  SET read = true, is_read = true, updated_at = now()
  WHERE n.type = 'Breeding'
    AND n.related_type = 'breeding'
    AND n.event_key LIKE 'breeding_due:%'
    AND (n.read IS NOT TRUE OR n.is_read IS NOT TRUE)
    AND (auth.uid() IS NULL OR n.user_id = auth.uid())
    AND NOT EXISTS (
      SELECT 1 FROM public.breeding_due_alerts AS due
      WHERE due.user_id = n.user_id
        AND due.breeding_id::text = n.related_id
        AND due.active
    );

  SELECT count(*) INTO v_count FROM public.breeding_due_alerts AS due
  WHERE due.active AND due.expected_due_date <= v_today
    AND (auth.uid() IS NULL OR due.user_id = auth.uid());
  RETURN v_count;
END;
$$;

COMMIT;
