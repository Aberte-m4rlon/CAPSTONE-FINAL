-- ============================================================================
-- ALPASFARM: Automated Email Notification, Queueing, Preferences & Triggers
-- Migration: 20261127000001_automated_email_notification_system.sql
-- ============================================================================

BEGIN;

-- ── 1. Extend notification_preferences with Email Controls & Policies ─────────
ALTER TABLE IF EXISTS public.notification_preferences
  ADD COLUMN IF NOT EXISTS email_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notification_email text,
  ADD COLUMN IF NOT EXISTS pending_notification_email text,
  ADD COLUMN IF NOT EXISTS notification_email_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS notification_email_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS min_email_severity text NOT NULL DEFAULT 'all',
  ADD COLUMN IF NOT EXISTS email_frequency text NOT NULL DEFAULT 'immediate',
  ADD COLUMN IF NOT EXISTS monitoring_in_app boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS monitoring_sms boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS monitoring_email boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS security_in_app boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS security_sms boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS security_email boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS security_critical_policy text NOT NULL DEFAULT 'always_notify',
  ADD COLUMN IF NOT EXISTS system_critical_policy text NOT NULL DEFAULT 'always_notify';

-- Ensure system_email defaults to true for automated system & outage recovery notices
ALTER TABLE IF EXISTS public.notification_preferences
  ALTER COLUMN system_email SET DEFAULT true;

ALTER TABLE IF EXISTS public.notification_preferences
  DROP CONSTRAINT IF EXISTS notification_preferences_min_email_severity_check,
  ADD CONSTRAINT notification_preferences_min_email_severity_check
    CHECK (min_email_severity IN ('all', 'normal', 'warning', 'critical')),
  DROP CONSTRAINT IF EXISTS notification_preferences_email_frequency_check,
  ADD CONSTRAINT notification_preferences_email_frequency_check
    CHECK (email_frequency IN ('immediate', 'hourly_digest', 'daily_digest')),
  DROP CONSTRAINT IF EXISTS notification_preferences_security_policy_check,
  ADD CONSTRAINT notification_preferences_security_policy_check
    CHECK (security_critical_policy IN ('always_notify', 'respect_preferences')),
  DROP CONSTRAINT IF EXISTS notification_preferences_system_policy_check,
  ADD CONSTRAINT notification_preferences_system_policy_check
    CHECK (system_critical_policy IN ('always_notify', 'respect_preferences'));

-- ── 2. Extend notification_deliveries for Retry Queue, Logging & History ──────
ALTER TABLE IF EXISTS public.notification_deliveries
  ADD COLUMN IF NOT EXISTS subject text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS severity text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS max_attempts int NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_deliveries_idempotency
  ON public.notification_deliveries (user_id, channel, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_email_queue
  ON public.notification_deliveries (channel, status, next_retry_at)
  WHERE channel = 'email' AND status IN ('pending', 'retrying');

CREATE INDEX IF NOT EXISTS idx_notification_deliveries_user_channel_created
  ON public.notification_deliveries (user_id, channel, created_at DESC);

-- ── 3. Service Health State Table (Outage & Recovery Transitions) ─────────────
CREATE TABLE IF NOT EXISTS public.system_service_health_states (
  service_key text NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'healthy' CHECK (status IN ('healthy', 'degraded', 'offline')),
  consecutive_failures int NOT NULL DEFAULT 0,
  last_error text,
  outage_started_at timestamptz,
  recovered_at timestamptz,
  last_checked_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (service_key, user_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_system_service_health_global_key
  ON public.system_service_health_states (service_key)
  WHERE user_id IS NULL;

ALTER TABLE public.system_service_health_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.system_service_health_states FROM anon, authenticated, PUBLIC;
GRANT ALL PRIVILEGES ON TABLE public.system_service_health_states TO service_role;

-- ── 4. Shared Helper: Enqueue Notification & Email Delivery Idempotently ──────
CREATE OR REPLACE FUNCTION public.enqueue_automated_notification(
  p_user_id uuid,
  p_type text,
  p_title text,
  p_message text,
  p_priority text DEFAULT 'Normal',
  p_severity text DEFAULT 'normal',
  p_link text DEFAULT '/daily-alerts',
  p_animal_id uuid DEFAULT NULL,
  p_related_type text DEFAULT NULL,
  p_related_id text DEFAULT NULL,
  p_event_key text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_notif_id uuid;
  v_event_key text;
  v_sev text;
BEGIN
  IF p_user_id IS NULL OR NULLIF(btrim(COALESCE(p_title, '')), '') IS NULL THEN
    RETURN NULL;
  END IF;

  v_sev := CASE lower(COALESCE(p_severity, p_priority, 'normal'))
    WHEN 'critical' THEN 'critical'
    WHEN 'emergency' THEN 'critical'
    WHEN 'high' THEN 'warning'
    WHEN 'warning' THEN 'warning'
    WHEN 'info' THEN 'info'
    ELSE 'normal'
  END;

  v_event_key := NULLIF(btrim(COALESCE(p_event_key, '')), '');

  INSERT INTO public.notifications (
    user_id,
    type,
    title,
    description,
    message,
    priority,
    severity,
    link,
    animal_id,
    related_type,
    related_id,
    event_key,
    read,
    is_read
  ) VALUES (
    p_user_id,
    COALESCE(NULLIF(btrim(p_type), ''), 'System'),
    left(p_title, 160),
    left(COALESCE(p_message, p_title), 4000),
    left(COALESCE(p_message, p_title), 4000),
    COALESCE(NULLIF(btrim(p_priority), ''), 'Normal'),
    v_sev,
    COALESCE(NULLIF(btrim(p_link), ''), '/daily-alerts'),
    p_animal_id,
    p_related_type,
    p_related_id,
    v_event_key,
    false,
    false
  )
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL
  DO NOTHING
  RETURNING id INTO v_notif_id;

  IF v_notif_id IS NOT NULL AND p_metadata IS NOT NULL AND p_metadata <> '{}'::jsonb THEN
    UPDATE public.notification_deliveries
    SET metadata = COALESCE(metadata, '{}'::jsonb) || p_metadata
    WHERE notification_id = v_notif_id
      AND channel = 'email';
  END IF;

  RETURN v_notif_id;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_automated_notification(uuid, text, text, text, text, text, text, uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_automated_notification(uuid, text, text, text, text, text, text, uuid, text, text, text, jsonb) TO service_role;

-- ── 5. Queue Email Automatically Whenever a Meaningful Notification Inserts ───
CREATE OR REPLACE FUNCTION public.trg_queue_email_on_notification_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_email text;
  v_idem_key text;
  v_category text;
  v_sev text;
BEGIN
  -- Skip pre-existing bulk/manual sync alerts? Only queue substantive event keys or operational types.
  IF COALESCE(NEW.event_key, '') LIKE 'alert_%' AND COALESCE(NEW.priority, 'Normal') NOT IN ('Critical', 'Warning') THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(
    CASE
      WHEN COALESCE(np.notification_email_verified, false) AND NULLIF(btrim(np.notification_email), '') IS NOT NULL
      THEN np.notification_email
      ELSE NULL
    END,
    u.email
  )
  INTO v_email
  FROM auth.users u
  LEFT JOIN public.notification_preferences np ON np.user_id = u.id
  WHERE u.id = NEW.user_id;

  v_idem_key := COALESCE(NULLIF(btrim(NEW.event_key), ''), 'notif:' || NEW.id::text);
  v_category := COALESCE(NULLIF(btrim(NEW.type), ''), 'System');
  v_sev := CASE lower(COALESCE(NEW.severity, NEW.priority, 'normal'))
    WHEN 'critical' THEN 'critical'
    WHEN 'warning' THEN 'warning'
    WHEN 'high' THEN 'warning'
    WHEN 'info' THEN 'info'
    ELSE 'normal'
  END;

  INSERT INTO public.notification_deliveries (
    user_id,
    notification_id,
    channel,
    recipient,
    subject,
    category,
    severity,
    status,
    idempotency_key,
    attempt_count,
    next_retry_at,
    metadata
  ) VALUES (
    NEW.user_id,
    NEW.id,
    'email',
    v_email,
    'ALPASFARM - ' || NEW.title,
    v_category,
    v_sev,
    'pending',
    v_idem_key,
    0,
    now(),
    jsonb_build_object(
      'title', NEW.title,
      'message', COALESCE(NEW.message, NEW.description, NEW.title),
      'link', COALESCE(NEW.link, '/daily-alerts'),
      'animal_id', NEW.animal_id,
      'related_type', NEW.related_type,
      'related_id', NEW.related_id
    )
  )
  ON CONFLICT (user_id, channel, idempotency_key) WHERE idempotency_key IS NOT NULL
  DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_queue_email ON public.notifications;
CREATE TRIGGER trg_notifications_queue_email
  AFTER INSERT ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_queue_email_on_notification_insert();

-- ── 6. Trigger: Animal Health Records (Abnormal Temp / Critical Risk) ─────────
CREATE OR REPLACE FUNCTION public.trg_health_record_email_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_animal record;
  v_temp_crit numeric := 40.0;
  v_species_label text;
  v_reasons text;
  v_rec text;
  v_sev text := 'normal';
  v_prio text := 'Normal';
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.risk_level IS NOT DISTINCT FROM OLD.risk_level AND NEW.temperature IS NOT DISTINCT FROM OLD.temperature THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(temp_critical, 40.0) INTO v_temp_crit FROM public.settings WHERE user_id = NEW.user_id LIMIT 1;
  v_temp_crit := COALESCE(v_temp_crit, 40.0);

  IF NOT (
    (NEW.temperature IS NOT NULL AND (NEW.temperature >= v_temp_crit OR NEW.temperature <= 38.0))
    OR lower(COALESCE(NEW.risk_level, '')) IN ('critical', 'high', 'emergency', 'high risk')
  ) THEN
    RETURN NEW;
  END IF;

  SELECT id, tag_id, name, species INTO v_animal FROM public.animals WHERE id = NEW.animal_id;
  v_species_label := CASE WHEN lower(COALESCE(v_animal.species, '')) = 'sheep' THEN 'Tupa' ELSE 'Kambing' END;

  IF lower(COALESCE(NEW.risk_level, '')) IN ('critical', 'emergency') OR (NEW.temperature IS NOT NULL AND NEW.temperature >= (v_temp_crit + 0.8)) THEN
    v_sev := 'critical';
    v_prio := 'Critical';
  ELSE
    v_sev := 'warning';
    v_prio := 'Warning';
  END IF;

  v_reasons := COALESCE(
    NULLIF(btrim(NEW.reasons), ''),
    CASE
      WHEN NEW.temperature IS NOT NULL AND NEW.temperature >= v_temp_crit THEN format('Mataas ang lagnat (%s °C)', NEW.temperature)
      WHEN NEW.temperature IS NOT NULL AND NEW.temperature <= 38.0 THEN format('Mababang temperatura (%s °C)', NEW.temperature)
      ELSE format('Antas ng panganib: %s', COALESCE(NEW.risk_level, 'Mataas'))
    END
  );
  v_rec := COALESCE(NULLIF(btrim(NEW.recommendation), ''), 'Ihiwalay ang hayop sa kawan, obserbahan ang paghinga/gana sa pagkain, at kumonsulta sa beterinaryo.');

  PERFORM public.enqueue_automated_notification(
    NEW.user_id,
    'Health',
    format('Alerto sa Kalusugan (%s): %s (%s)', v_species_label, COALESCE(v_animal.name, v_animal.tag_id, 'Hayop'), COALESCE(v_animal.tag_id, '')),
    format('Animal ID: %s | Uri: %s | Kondisyon: %s | Temperatura: %s °C | Rekomendasyon: %s',
      COALESCE(v_animal.tag_id, NEW.animal_id::text),
      v_species_label,
      v_reasons,
      COALESCE(NEW.temperature::text, 'Hindi naitala'),
      v_rec
    ),
    v_prio,
    v_sev,
    '/animals/' || NEW.animal_id::text,
    NEW.animal_id,
    'health',
    NEW.id::text,
    'health_record_' || NEW.id::text || '_' || lower(COALESCE(NEW.risk_level, 'alert')),
    jsonb_build_object(
      'animal_id', NEW.animal_id,
      'animal_tag', COALESCE(v_animal.tag_id, ''),
      'animal_name', COALESCE(v_animal.name, ''),
      'species', v_species_label,
      'condition', v_reasons,
      'recommended_action', v_rec,
      'recorded_at', to_char(NEW.created_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI PHT')
    )
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_health_records_email_alert ON public.health_records;
CREATE TRIGGER trg_health_records_email_alert
  AFTER INSERT OR UPDATE ON public.health_records
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_health_record_email_alert();

-- ── 7. Trigger: AI Health Screening Alerts ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.trg_camera_health_screening_email_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_animal record;
  v_species_label text;
  v_risk text := upper(COALESCE(NEW.risk_level, ''));
  v_vis text := lower(COALESCE(NEW.visible_status, ''));
  v_sev text := 'warning';
  v_prio text := 'Warning';
  v_concern text;
  v_rec text;
BEGIN
  IF NOT (
    v_risk IN ('EMERGENCY', 'HIGH RISK', 'MODERATE RISK', 'HIGH', 'CRITICAL')
    OR v_vis IN ('attention', 'high_risk', 'emergency')
    OR NEW.prediction = 'possible_health_concern'
  ) THEN
    RETURN NEW;
  END IF;

  SELECT id, tag_id, name, species INTO v_animal FROM public.animals WHERE id = NEW.animal_id;
  v_species_label := CASE WHEN lower(COALESCE(v_animal.species, NEW.detected_species, '')) = 'sheep' THEN 'Tupa' ELSE 'Kambing' END;

  IF v_risk IN ('EMERGENCY', 'CRITICAL') OR v_vis = 'emergency' THEN
    v_sev := 'critical';
    v_prio := 'Critical';
  ELSIF v_risk IN ('HIGH RISK', 'HIGH', 'MODERATE RISK') OR v_vis IN ('attention', 'high_risk') THEN
    v_sev := 'warning';
    v_prio := 'Warning';
  ELSE
    v_sev := 'normal';
    v_prio := 'Normal';
  END IF;

  v_concern := COALESCE(NULLIF(btrim(NEW.observed_concern), ''), 'May nakitang senyales ng sakit sa AI Health Scanner');
  v_rec := COALESCE(NULLIF(btrim(NEW.recommendation), ''), 'Magpatupad ng pisikal na pagsusuri at magpakonsulta sa beterinaryo kung kinakailangan.');

  PERFORM public.enqueue_automated_notification(
    NEW.user_id,
    'Health',
    format('AI Health Scanner (%s): %s (%s)', COALESCE(NULLIF(v_risk, ''), 'ALERT'), COALESCE(v_animal.name, v_animal.tag_id, 'Hayop'), v_species_label),
    format('Animal ID: %s | Uri: %s | Resulta: %s | Rekomendasyon: %s',
      COALESCE(v_animal.tag_id, NEW.animal_id::text),
      v_species_label,
      v_concern,
      v_rec
    ),
    v_prio,
    v_sev,
    '/animals/' || NEW.animal_id::text,
    NEW.animal_id,
    'health',
    NEW.id::text,
    'ai_health_screen_' || NEW.id::text,
    jsonb_build_object(
      'animal_tag', COALESCE(v_animal.tag_id, ''),
      'species', v_species_label,
      'condition', v_concern,
      'recommended_action', v_rec,
      'recorded_at', to_char(NEW.created_at AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD HH24:MI PHT')
    )
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_camera_health_screenings_email ON public.camera_health_screenings;
CREATE TRIGGER trg_camera_health_screenings_email
  AFTER INSERT ON public.camera_health_screenings
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_camera_health_screening_email_alert();

-- ── 8. Trigger: Animal Health Status Escalated to Critical ─────────────────────
CREATE OR REPLACE FUNCTION public.trg_animal_critical_status_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_species_label text;
BEGIN
  IF lower(COALESCE(NEW.health_status, '')) = 'critical' AND lower(COALESCE(OLD.health_status, '')) <> 'critical' THEN
    v_species_label := CASE WHEN lower(COALESCE(NEW.species, '')) = 'sheep' THEN 'Tupa' ELSE 'Kambing' END;
    PERFORM public.enqueue_automated_notification(
      NEW.user_id,
      'Health',
      format('KRITIKAL NA LAGAY: %s (%s)', NEW.name, NEW.tag_id),
      format('Ang status ng %s na si %s (%s) ay nagbago sa Critical. Kailangan ng agarang atensyong beterinaryo.',
        lower(v_species_label), NEW.name, NEW.tag_id
      ),
      'Critical',
      'critical',
      '/animals/' || NEW.id::text,
      NEW.id,
      'health',
      NEW.id::text,
      'animal_critical_' || NEW.id::text || '_' || to_char(now() AT TIME ZONE 'Asia/Manila', 'YYYYMMDDHH24'),
      jsonb_build_object(
        'animal_tag', NEW.tag_id,
        'species', v_species_label,
        'condition', 'Critical Health Status',
        'recommended_action', 'Suriin agad ang hayop at tumawag ng beterinaryo.'
      )
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_animals_critical_status_email ON public.animals;
CREATE TRIGGER trg_animals_critical_status_email
  AFTER UPDATE OF health_status ON public.animals
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_animal_critical_status_email();

-- ── 9. Trigger: Inventory Thresholds (Zero Stock, Low Stock, Expiration) ──────
CREATE OR REPLACE FUNCTION public.trg_inventory_email_alert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_warning_days int := 15;
  v_today date := (now() AT TIME ZONE 'Asia/Manila')::date;
  v_is_new boolean := (TG_OP = 'INSERT');
  v_old_qty numeric := CASE WHEN TG_OP = 'UPDATE' THEN COALESCE(OLD.quantity, 0) ELSE NEW.quantity + 1 END;
BEGIN
  SELECT COALESCE(expiry_warning_days, 15) INTO v_warning_days FROM public.settings WHERE user_id = NEW.user_id LIMIT 1;
  v_warning_days := COALESCE(v_warning_days, 15);

  -- Out of Stock (quantity reaches 0)
  IF COALESCE(NEW.quantity, 0) <= 0 AND (v_is_new OR v_old_qty > 0) THEN
    PERFORM public.enqueue_automated_notification(
      NEW.user_id,
      'Inventory',
      format('Naubos na ang Stock: %s', NEW.name),
      format('Ang %s (%s) ay 0 %s na lamang. Mag-restock kaagad upang hindi maantala ang pagpapakain o paggamot.',
        NEW.name, COALESCE(NEW.category, 'Suplay'), COALESCE(NEW.unit, 'unit')
      ),
      'Critical',
      'critical',
      '/inventory',
      NULL,
      'inventory',
      NEW.id::text,
      'inv_out_' || NEW.id::text || '_' || v_today::text,
      jsonb_build_object('recommended_action', 'Bumili at magdagdag agad ng panibagong stock sa Inventory.')
    );
  -- Low Stock (crosses <= minimum_stock and > 0)
  ELSIF COALESCE(NEW.minimum_stock, 0) > 0
        AND NEW.quantity > 0
        AND NEW.quantity <= NEW.minimum_stock
        AND (v_is_new OR v_old_qty > OLD.minimum_stock OR NEW.minimum_stock IS DISTINCT FROM OLD.minimum_stock) THEN
    PERFORM public.enqueue_automated_notification(
      NEW.user_id,
      'Inventory',
      format('Mababang Stock: %s', NEW.name),
      format('Ang %s (%s) ay bumaba na sa %s %s (minimum threshold: %s %s). Maghanda ng restock.',
        NEW.name, COALESCE(NEW.category, 'Suplay'), NEW.quantity, COALESCE(NEW.unit, 'unit'), NEW.minimum_stock, COALESCE(NEW.unit, 'unit')
      ),
      'Warning',
      'warning',
      '/inventory',
      NULL,
      'inventory',
      NEW.id::text,
      'inv_low_' || NEW.id::text || '_' || v_today::text,
      jsonb_build_object('recommended_action', 'Mag-order ng kapalit na stock bago ito tuluyang maubos.')
    );
  END IF;

  -- Expiration warning / expired
  IF NEW.expiry_date IS NOT NULL
     AND NEW.expiry_date <= (v_today + v_warning_days)
     AND (v_is_new OR NEW.expiry_date IS DISTINCT FROM OLD.expiry_date) THEN
    IF NEW.expiry_date < v_today THEN
      PERFORM public.enqueue_automated_notification(
        NEW.user_id,
        'Inventory',
        format('Expired na Stock: %s', NEW.name),
        format('Ang %s (%s) ay nag-expire na noong %s. Huwag gamitin sa mga alaga.',
          NEW.name, COALESCE(NEW.category, 'Suplay'), NEW.expiry_date::text
        ),
        'Critical',
        'critical',
        '/inventory',
        NULL,
        'inventory',
        NEW.id::text,
        'inv_expired_' || NEW.id::text || '_' || NEW.expiry_date::text,
        jsonb_build_object('recommended_action', 'Ihiwalay at palitan ang expired na gamot/suplay.')
      );
    ELSE
      PERFORM public.enqueue_automated_notification(
        NEW.user_id,
        'Inventory',
        format('Malapit Mag-expire: %s', NEW.name),
        format('Ang %s (%s) ay mag-e-expire sa %s (%s araw na lang).',
          NEW.name, COALESCE(NEW.category, 'Suplay'), NEW.expiry_date::text, (NEW.expiry_date - v_today)
        ),
        'Warning',
        'warning',
        '/inventory',
        NULL,
        'inventory',
        NEW.id::text,
        'inv_expiring_' || NEW.id::text || '_' || NEW.expiry_date::text || '_' || v_today::text,
        jsonb_build_object('recommended_action', 'Unahing gamitin kung ligtas pa o maghanda ng kapalit na batch.')
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_inventory_email_alerts ON public.inventory;
CREATE TRIGGER trg_inventory_email_alerts
  AFTER INSERT OR UPDATE OF quantity, minimum_stock, expiry_date ON public.inventory
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_inventory_email_alert();

-- ── 10. Triggers: Breeding, Births, Mortality, Sales ──────────────────────────
CREATE OR REPLACE FUNCTION public.trg_breeding_record_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_animal record;
  v_species_label text;
BEGIN
  SELECT id, tag_id, name, species INTO v_animal FROM public.animals WHERE id = NEW.animal_id;
  v_species_label := CASE WHEN lower(COALESCE(v_animal.species, '')) = 'sheep' THEN 'Tupa' ELSE 'Kambing' END;

  PERFORM public.enqueue_automated_notification(
    NEW.user_id,
    'Breeding',
    format('Bagong Tala ng Pagpaparami: %s (%s)', COALESCE(v_animal.name, 'Inahin'), COALESCE(v_animal.tag_id, '')),
    format('Naitala ang breeding record para kay %s (%s). Petsa ng pagpapakasta: %s.%s',
      COALESCE(v_animal.name, v_species_label),
      v_species_label,
      COALESCE(NEW.mating_date::text, 'Hindi nakatala'),
      CASE WHEN NEW.expected_kidding_date IS NOT NULL THEN ' Inaasahang panganganak: ' || NEW.expected_kidding_date::text || '.' ELSE '' END
    ),
    'Normal',
    'normal',
    '/breeding',
    NEW.animal_id,
    'breeding',
    NEW.id::text,
    'breeding_created_' || NEW.id::text,
    jsonb_build_object('animal_tag', COALESCE(v_animal.tag_id, ''), 'species', v_species_label)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_breeding_records_email ON public.breeding_records;
CREATE TRIGGER trg_breeding_records_email
  AFTER INSERT ON public.breeding_records
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_breeding_record_email();

CREATE OR REPLACE FUNCTION public.trg_birth_event_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mother record;
  v_species_label text;
BEGIN
  SELECT id, tag_id, name, species INTO v_mother FROM public.animals WHERE id = NEW.mother_id;
  v_species_label := CASE WHEN lower(COALESCE(v_mother.species, '')) = 'sheep' THEN 'Tupa' ELSE 'Kambing' END;

  PERFORM public.enqueue_automated_notification(
    NEW.user_id,
    'Breeding',
    format('Tala ng Panganganak (%s): %s', CASE WHEN NEW.outcome = 'successful' THEN 'Matagumpay' ELSE 'May Abiso' END, COALESCE(v_mother.name, v_mother.tag_id, 'Inahin')),
    format('Naitala ang resulta ng panganganak para kay %s (%s) noong %s.%s',
      COALESCE(v_mother.name, v_species_label),
      v_species_label,
      COALESCE(NEW.actual_birth_date::text, NEW.event_date::text),
      CASE WHEN NEW.notes IS NOT NULL THEN ' Tala: ' || NEW.notes ELSE '' END
    ),
    CASE WHEN NEW.outcome = 'failed' THEN 'Warning' ELSE 'Success' END,
    CASE WHEN NEW.outcome = 'failed' THEN 'warning' ELSE 'info' END,
    '/animals/' || NEW.mother_id::text,
    NEW.mother_id,
    'breeding',
    NEW.id::text,
    'birth_event_' || NEW.id::text,
    jsonb_build_object('animal_tag', COALESCE(v_mother.tag_id, ''), 'species', v_species_label)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_breeding_birth_events_email ON public.breeding_birth_events;
CREATE TRIGGER trg_breeding_birth_events_email
  AFTER INSERT ON public.breeding_birth_events
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_birth_event_email();

CREATE OR REPLACE FUNCTION public.trg_mortality_record_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_animal record;
  v_species_label text;
BEGIN
  SELECT id, tag_id, name, species INTO v_animal FROM public.animals WHERE id = NEW.animal_id;
  v_species_label := CASE WHEN lower(COALESCE(v_animal.species, '')) = 'sheep' THEN 'Tupa' ELSE 'Kambing' END;

  PERFORM public.enqueue_automated_notification(
    NEW.user_id,
    'Health',
    format('Naitalang Namatay ang %s: %s (%s)', v_species_label, COALESCE(v_animal.name, 'Hayop'), COALESCE(v_animal.tag_id, '')),
    format('Petsa: %s | Dahilan: %s%s. Naka-archive na ang active status habang nananatili ang history.',
      NEW.date_of_death::text,
      COALESCE(NEW.cause_details, NEW.cause_of_death),
      CASE WHEN NEW.symptoms_before_death IS NOT NULL THEN ' | Sintomas: ' || NEW.symptoms_before_death ELSE '' END
    ),
    'Critical',
    'critical',
    '/mortality',
    NEW.animal_id,
    'animal',
    NEW.id::text,
    'mortality_' || NEW.id::text,
    jsonb_build_object(
      'animal_tag', COALESCE(v_animal.tag_id, ''),
      'species', v_species_label,
      'recommended_action', 'Suriin ang iba pang hayop sa kawan upang maiwasan ang posibleng hawa o parehong sanhi.'
    )
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_mortality_records_email ON public.mortality_records;
CREATE TRIGGER trg_mortality_records_email
  AFTER INSERT ON public.mortality_records
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_mortality_record_email();

CREATE OR REPLACE FUNCTION public.trg_animal_sale_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_species_label text;
BEGIN
  v_species_label := CASE WHEN lower(COALESCE(NEW.species, '')) = 'sheep' THEN 'Tupa' ELSE 'Kambing' END;
  PERFORM public.enqueue_automated_notification(
    NEW.user_id,
    'Sales',
    format('Naibenta ang %s: %s (%s)', v_species_label, NEW.animal_name, NEW.animal_tag_id),
    format('Naitala ang pagbebenta kay %s: PHP %s (%s kg, Bayad: PHP %s).',
      COALESCE(NEW.buyer_name, 'Bumibili'),
      NEW.selling_price::text,
      NEW.sold_weight::text,
      NEW.amount_received::text
    ),
    'Normal',
    'normal',
    '/sales',
    NEW.animal_id,
    'sale',
    NEW.id::text,
    'sale_' || NEW.id::text,
    jsonb_build_object('animal_tag', NEW.animal_tag_id, 'species', v_species_label)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_animal_sales_email ON public.animal_sales;
CREATE TRIGGER trg_animal_sales_email
  AFTER INSERT ON public.animal_sales
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_animal_sale_email();

-- ── 11. Triggers: Livestock Monitoring (Entry/Exit, Anomaly, Count Mismatch) ──
CREATE OR REPLACE FUNCTION public.trg_counting_event_monitoring_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_species_label text;
  v_dir_label text;
  v_has_anomaly boolean := (NULLIF(btrim(COALESCE(NEW.occupancy_anomaly_reason, '')), '') IS NOT NULL);
BEGIN
  v_species_label := CASE lower(COALESCE(NEW.animal_type, ''))
    WHEN 'goat' THEN 'Kambing'
    WHEN 'sheep' THEN 'Tupa'
    ELSE 'Hayop'
  END;
  v_dir_label := CASE WHEN lower(COALESCE(NEW.direction, '')) = 'exit' THEN 'lumabas' ELSE 'pumasok' END;

  PERFORM public.enqueue_automated_notification(
    NEW.user_id,
    'Livestock Monitoring',
    CASE
      WHEN v_has_anomaly THEN format('Kakaibang Galaw sa Gate (%s)', v_species_label)
      ELSE format('Paggalaw sa Gate: %s %s', v_species_label, v_dir_label)
    END,
    CASE
      WHEN v_has_anomaly THEN format('Natukoy ang hindi pangkaraniwang galaw (%s) para sa tracking ID %s. Detalye: %s', v_species_label, COALESCE(NEW.tracking_id, 'N/A'), NEW.occupancy_anomaly_reason)
      ELSE format('Isang %s (Track %s, %s%% kumpiyansa) ang %s sa binabantayang gate.', lower(v_species_label), COALESCE(NEW.tracking_id, 'N/A'), round(COALESCE(NEW.confidence, 0) * 100)::text, v_dir_label)
    END,
    CASE WHEN v_has_anomaly THEN 'Warning' ELSE 'Normal' END,
    CASE WHEN v_has_anomaly THEN 'warning' ELSE 'normal' END,
    '/livestock-monitoring',
    NULL,
    'monitoring',
    NEW.session_id::text,
    'gate_crossing_' || COALESCE(NEW.event_key::text, NEW.id::text),
    jsonb_build_object(
      'species', v_species_label,
      'tracking_id', COALESCE(NEW.tracking_id, ''),
      'direction', COALESCE(NEW.direction, 'entry')
    )
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_counting_events_email ON public.counting_session_events;
CREATE TRIGGER trg_counting_events_email
  AFTER INSERT ON public.counting_session_events
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_counting_event_monitoring_email();

CREATE OR REPLACE FUNCTION public.trg_counting_session_mismatch_email()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(NEW.status, '') IN ('COMPLETE', 'ENDED', 'OVERDUE', 'INCOMPLETE')
     AND COALESCE(OLD.status, '') = 'ONGOING'
     AND COALESCE(NEW.required_total, 0) > 0
     AND COALESCE(NEW.inside_total, 0) <> NEW.required_total THEN
    PERFORM public.enqueue_automated_notification(
      NEW.user_id,
      'Livestock Monitoring',
      'Hindi Tugma ang Bilang ng Hayop sa Kulungan',
      format('Inaasahan: %s hayop | Kasalukuyang bilang sa loob: %s | Kulang: %s.',
        NEW.required_total,
        COALESCE(NEW.inside_total, 0),
        GREATEST(NEW.required_total - COALESCE(NEW.inside_total, 0), 0)
      ),
      'Critical',
      'critical',
      '/livestock-monitoring',
      NULL,
      'monitoring',
      NEW.id::text,
      'camera-count-mismatch:' || NEW.id::text,
      jsonb_build_object('recommended_action', 'Suriin ang paligid at ikumpirma ang bilang sa kulungan.')
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_counting_sessions_mismatch_email ON public.counting_sessions;
CREATE TRIGGER trg_counting_sessions_mismatch_email
  AFTER UPDATE OF status ON public.counting_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_counting_session_mismatch_email();

NOTIFY pgrst, 'reload schema';
COMMIT;
