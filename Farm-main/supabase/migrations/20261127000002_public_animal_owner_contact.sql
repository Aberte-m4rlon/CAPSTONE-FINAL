-- Include owner & farm contact info in public animal QR profile while respecting
-- the owner's Settings privacy preferences (show_contact_number, show_email, show_farm_location).
BEGIN;

CREATE OR REPLACE FUNCTION public.get_public_animal_profile(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_animal public.animals%ROWTYPE;
  v_birth_count integer := 0;
  v_profile record;
  v_settings record;
  v_auth record;
  v_meta jsonb := '{}'::jsonb;
  v_show_phone boolean := true;
  v_show_email boolean := true;
  v_show_location boolean := true;
  v_owner_name text;
  v_farm_name text;
  v_owner_phone text;
  v_owner_email text;
  v_farm_location text;
BEGIN
  SELECT a.* INTO v_animal
  FROM public.animals AS a
  WHERE a.public_qr_token = p_token
    AND COALESCE(a.archived, false) = false;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF NOT COALESCE(v_animal.public_profile_enabled, true) THEN
    RETURN jsonb_build_object('status', 'disabled');
  END IF;

  IF lower(COALESCE(v_animal.sex, '')) IN ('female', 'inahin', 'babae') THEN
    SELECT count(*)::integer INTO v_birth_count
    FROM public.breeding_birth_events AS event
    WHERE event.user_id = v_animal.user_id
      AND event.mother_id = v_animal.id
      AND event.outcome = 'successful'
      AND event.actual_birth_date IS NOT NULL;
  END IF;

  SELECT p.full_name, p.email INTO v_profile
  FROM public.profiles AS p
  WHERE p.id = v_animal.user_id;

  SELECT s.farm_name INTO v_settings
  FROM public.settings AS s
  WHERE s.user_id = v_animal.user_id
  LIMIT 1;

  SELECT u.email, u.phone, u.raw_user_meta_data INTO v_auth
  FROM auth.users AS u
  WHERE u.id = v_animal.user_id;

  v_meta := COALESCE(v_auth.raw_user_meta_data, '{}'::jsonb);
  v_show_phone := lower(COALESCE(NULLIF(btrim(v_meta ->> 'show_contact_number'), ''), 'true')) <> 'false';
  v_show_email := lower(COALESCE(NULLIF(btrim(v_meta ->> 'show_email'), ''), 'true')) <> 'false';
  v_show_location := lower(COALESCE(NULLIF(btrim(v_meta ->> 'show_farm_location'), ''), 'true')) <> 'false';

  v_owner_name := NULLIF(btrim(COALESCE(v_profile.full_name, v_meta ->> 'full_name', '')), '');
  v_farm_name := NULLIF(btrim(COALESCE(v_settings.farm_name, '')), '');
  v_owner_phone := CASE
    WHEN v_show_phone THEN NULLIF(btrim(COALESCE(v_meta ->> 'phone', v_auth.phone, '')), '')
    ELSE NULL
  END;
  v_owner_email := CASE
    WHEN v_show_email THEN NULLIF(btrim(COALESCE(v_profile.email, v_auth.email, v_meta ->> 'email', '')), '')
    ELSE NULL
  END;
  v_farm_location := CASE
    WHEN v_show_location THEN NULLIF(btrim(COALESCE(v_meta ->> 'farm_location', v_meta ->> 'location', '')), '')
    ELSE NULL
  END;

  RETURN jsonb_build_object(
    'status', 'available',
    'tag_id', v_animal.tag_id,
    'name', v_animal.name,
    'species', v_animal.species,
    'breed', v_animal.breed,
    'sex', v_animal.sex,
    'date_of_birth', CASE WHEN v_animal.public_show_birth_date THEN v_animal.date_of_birth END,
    'color_markings', v_animal.color_markings,
    'photo_url', v_animal.photo_url,
    'current_status', COALESCE(v_animal.status, 'Active'),
    'birth_count', v_birth_count,
    'owner_name', v_owner_name,
    'farm_name', v_farm_name,
    'owner_phone', v_owner_phone,
    'owner_email', v_owner_email,
    'farm_location', v_farm_location
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_animal_profile(uuid) FROM PUBLIC, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.get_public_animal_profile(uuid) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
