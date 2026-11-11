BEGIN;

ALTER TABLE public.counting_sessions
  ADD COLUMN IF NOT EXISTS occupancy_anomaly_count integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT counting_sessions_occupancy_anomaly_count_check
    CHECK (occupancy_anomaly_count >= 0) NOT VALID;

ALTER TABLE public.counting_session_events
  ADD COLUMN IF NOT EXISTS occupancy_applied boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS occupancy_anomaly_reason text;

ALTER TABLE public.counting_session_events
  ADD CONSTRAINT counting_session_events_occupancy_anomaly_reason_check
    CHECK (
      occupancy_anomaly_reason IS NULL
      OR occupancy_anomaly_reason IN ('entry_exceeds_expected', 'exit_at_zero_occupancy')
    ) NOT VALID;

ALTER TABLE public.counting_sessions
  VALIDATE CONSTRAINT counting_sessions_occupancy_anomaly_count_check;
ALTER TABLE public.counting_session_events
  VALIDATE CONSTRAINT counting_session_events_occupancy_anomaly_reason_check;

CREATE OR REPLACE FUNCTION public.audit_camera_occupancy_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_inside_total integer;
  v_required_total integer;
BEGIN
  IF NEW.validation_status <> 'confirmed' THEN
    RETURN NEW;
  END IF;

  SELECT inside_total, required_total
  INTO v_inside_total, v_required_total
  FROM public.counting_sessions
  WHERE id = NEW.session_id AND user_id = NEW.user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cannot audit an occupancy event without its session.'
      USING errcode = '23503';
  END IF;

  NEW.occupancy_applied := true;
  NEW.occupancy_anomaly_reason := NULL;
  IF NEW.direction = 'entry' AND v_inside_total + 1 > v_required_total THEN
    NEW.occupancy_anomaly_reason := 'entry_exceeds_expected';
  ELSIF NEW.direction = 'exit' AND v_inside_total = 0 THEN
    NEW.occupancy_applied := false;
    NEW.occupancy_anomaly_reason := 'exit_at_zero_occupancy';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.count_camera_occupancy_anomaly()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.occupancy_anomaly_reason IS NOT NULL THEN
    UPDATE public.counting_sessions
    SET occupancy_anomaly_count = occupancy_anomaly_count + 1,
        updated_at = NEW.detected_at
    WHERE id = NEW.session_id AND user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS audit_camera_occupancy_event ON public.counting_session_events;
CREATE TRIGGER audit_camera_occupancy_event
  BEFORE INSERT ON public.counting_session_events
  FOR EACH ROW EXECUTE FUNCTION public.audit_camera_occupancy_event();

DROP TRIGGER IF EXISTS count_camera_occupancy_anomaly ON public.counting_session_events;
CREATE TRIGGER count_camera_occupancy_anomaly
  AFTER INSERT ON public.counting_session_events
  FOR EACH ROW EXECUTE FUNCTION public.count_camera_occupancy_anomaly();

REVOKE ALL ON FUNCTION public.audit_camera_occupancy_event() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.count_camera_occupancy_anomaly() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
