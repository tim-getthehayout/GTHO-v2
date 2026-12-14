-- Migration 070: signup alerts (Refs OI-0348). When a new person finishes the first-run profile questions,
-- Tim gets one plain-text email and Orchestrator one signed webhook, sent by the gtho-signup-alert Edge Function.
-- Brief: design-scratch/SIGNUP_ALERT_2026-12-14.md §3 (trigger), §4 (data model), §5 (function auth).
-- Builds on 069 (user_profiles). FILE ONLY until Tim's apply card with a verified backup (brief §10).
-- Additive only: the pg_net extension, one server-only table, four functions, one trigger, the
-- backfill and the stamp. No existing table or column changes. Not in BACKUP_TABLES, not synced.
-- The trigger can never block a signup or a profile save: every error inside it is a warning only, and
-- the HTTP call is asynchronous (pg_net queues it and sends it after the transaction commits).
BEGIN;

-- 0. Was the table already there? The 'skipped' backfill runs only on the apply that creates it, so a
-- second apply never marks a person who finished after the first one.
SELECT set_config('gtho.m070_creates_table', (to_regclass('public.signup_alerts') IS NULL)::text, true);

-- 1. pg_net: asynchronous HTTP from Postgres (Supabase-provided; its own schema is net).
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- 2. One alert per person, ever (user_id is unique). Server-only: no client role can see or change it.
-- Status values: pending (queued), sent, failed, not_configured (a key, URL or Vault entry missing),
-- suppressed (rate cap), skipped (finished before 070; never alerted).
CREATE TABLE IF NOT EXISTS public.signup_alerts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  queued_at        timestamptz NOT NULL DEFAULT now(),
  attempts         integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_attempt_at  timestamptz,
  email_status     text NOT NULL DEFAULT 'pending'
                   CHECK (email_status IN ('pending','sent','failed','not_configured','suppressed','skipped')),
  email_sent_at    timestamptz,
  email_error      text CHECK (email_error IS NULL OR char_length(email_error) <= 200),
  orch_status      text NOT NULL DEFAULT 'pending'
                   CHECK (orch_status IN ('pending','sent','failed','not_configured','suppressed','skipped')),
  orch_sent_at     timestamptz,
  orch_error       text CHECK (orch_error IS NULL OR char_length(orch_error) <= 200)
);
COMMENT ON TABLE public.signup_alerts IS
  'Signup alert / 070: one row per person who finished the profile questions; the outcome of the email to Tim and the Orchestrator webhook. Server only (service_role). Not farm data. Not in BACKUP_TABLES, not synced.';

-- 3. Privileges and RLS: service_role only. RLS on with no permissive policy, so even a stray grant shows
-- nothing; plus the restrictive onboarding-live policy every public table carries (AGENTS.md rule 6d).
REVOKE ALL ON TABLE public.signup_alerts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.signup_alerts TO service_role;
ALTER TABLE public.signup_alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS connector_onboarding_live ON public.signup_alerts;
CREATE POLICY connector_onboarding_live ON public.signup_alerts AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live()))
  WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live()));

-- 4. Brief §4: everyone who finished the questions before 070 (and is not grandfathered) gets a 'skipped'
-- row, so a later edit can never alert for them. Only on the apply that created the table.
DO $bf$
BEGIN
  IF current_setting('gtho.m070_creates_table', true) = 'true' THEN
    INSERT INTO public.signup_alerts (user_id, email_status, orch_status)
    SELECT p.user_id, 'skipped', 'skipped'
    FROM public.user_profiles p
    WHERE p.profile_completed_at IS NOT NULL AND p.grandfathered IS NOT TRUE
    ON CONFLICT (user_id) DO NOTHING;
  END IF;
END
$bf$;

-- 5. The trigger function. Inserts the person's one alert row; only when that row is new does it read the
-- function URL and the trigger secret from Vault and queue one pg_net POST of {alert_id, user_id}.
-- Missing Vault entries: both channels not_configured, a warning, no call. Any error: a warning only.
CREATE OR REPLACE FUNCTION public.signup_alert_enqueue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_id uuid;
  v_url text;
  v_secret text;
BEGIN
  BEGIN
    INSERT INTO public.signup_alerts (user_id) VALUES (NEW.user_id)
      ON CONFLICT (user_id) DO NOTHING
      RETURNING id INTO v_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'signup-alert-enqueue-failed (%)', SQLSTATE;
    RETURN NEW;
  END;
  IF v_id IS NULL THEN
    RETURN NEW; -- already alerted, skipped or queued: an edit never alerts again
  END IF;
  BEGIN
    SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'signup_alert_function_url' LIMIT 1;
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'signup_alert_trigger_secret' LIMIT 1;
    IF coalesce(v_url, '') = '' OR coalesce(v_secret, '') = '' THEN
      UPDATE public.signup_alerts SET email_status = 'not_configured', orch_status = 'not_configured' WHERE id = v_id;
      RAISE WARNING 'signup-alert-not-configured';
      RETURN NEW;
    END IF;
    PERFORM net.http_post(
      url := v_url,
      body := jsonb_build_object('alert_id', v_id, 'user_id', NEW.user_id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-gtho-signup-alert-secret', v_secret),
      timeout_milliseconds := 5000
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'signup-alert-post-failed (%)', SQLSTATE;
    BEGIN
      UPDATE public.signup_alerts
      SET email_status = 'failed', orch_status = 'failed',
          email_error = 'queue failed (' || SQLSTATE || ')', orch_error = 'queue failed (' || SQLSTATE || ')'
      WHERE id = v_id;
    EXCEPTION WHEN OTHERS THEN
      NULL; -- never let the bookkeeping break the profile save
    END;
  END;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.signup_alert_enqueue() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.signup_alert_enqueue() FROM PUBLIC, anon, authenticated, service_role;

-- 6. Fires when a profile is complete and the person is not grandfathered. Every later edit of a complete
-- row runs the function too, but the unique user_id makes it a no-op (step 5 returns early).
DROP TRIGGER IF EXISTS signup_alert_on_profile_complete ON public.user_profiles;
CREATE TRIGGER signup_alert_on_profile_complete
  AFTER INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW
  WHEN (NEW.profile_completed_at IS NOT NULL AND NEW.grandfathered IS NOT TRUE)
  EXECUTE FUNCTION public.signup_alert_enqueue();

-- 7. Brief §5: the Edge Function checks the trigger secret through this; the secret never leaves Vault.
-- Compares SHA-256 digests of the two values (fixed length), never the raw strings.
CREATE OR REPLACE FUNCTION public.signup_alert_verify_secret(p_secret text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_secret text;
BEGIN
  IF coalesce(p_secret, '') = '' THEN
    RETURN false;
  END IF;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'signup_alert_trigger_secret' LIMIT 1;
  IF coalesce(v_secret, '') = '' THEN
    RETURN false;
  END IF;
  RETURN extensions.digest(convert_to(p_secret, 'UTF8'), 'sha256') = extensions.digest(convert_to(v_secret, 'UTF8'), 'sha256');
END;
$$;
ALTER FUNCTION public.signup_alert_verify_secret(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.signup_alert_verify_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.signup_alert_verify_secret(text) TO service_role;

-- 8. Brief §10 step 10: the self-test. Queues one POST of {"test": true}; the function then sends the
-- [TEST] email and a test:true webhook with example data. Creates no account and no alert row.
-- Returns the pg_net request id (read the answer in net._http_response).
CREATE OR REPLACE FUNCTION public.signup_alert_selftest()
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_url text;
  v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'signup_alert_function_url' LIMIT 1;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'signup_alert_trigger_secret' LIMIT 1;
  IF coalesce(v_url, '') = '' OR coalesce(v_secret, '') = '' THEN
    RAISE EXCEPTION 'signup-alert-not-configured' USING ERRCODE = '55000';
  END IF;
  RETURN net.http_post(
    url := v_url,
    body := jsonb_build_object('test', true),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-gtho-signup-alert-secret', v_secret),
    timeout_milliseconds := 5000
  );
END;
$$;
ALTER FUNCTION public.signup_alert_selftest() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.signup_alert_selftest() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.signup_alert_selftest() TO service_role;

-- 9. Brief §4: send one alert again after a fix (for example a corrected key). Channels that are failed,
-- not_configured or suppressed go back to pending and the alert is queued again; sent and skipped
-- channels are never touched, so nothing already delivered is sent twice. Returns the pg_net request id,
-- or NULL when there was nothing to send again.
CREATE OR REPLACE FUNCTION public.signup_alert_requeue(p_alert_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_user uuid;
  v_url text;
  v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'signup_alert_function_url' LIMIT 1;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'signup_alert_trigger_secret' LIMIT 1;
  IF coalesce(v_url, '') = '' OR coalesce(v_secret, '') = '' THEN
    RAISE EXCEPTION 'signup-alert-not-configured' USING ERRCODE = '55000';
  END IF;
  UPDATE public.signup_alerts
  SET email_status = CASE WHEN email_status IN ('failed','not_configured','suppressed') THEN 'pending' ELSE email_status END,
      email_error  = CASE WHEN email_status IN ('failed','not_configured','suppressed') THEN NULL ELSE email_error END,
      orch_status  = CASE WHEN orch_status IN ('failed','not_configured','suppressed') THEN 'pending' ELSE orch_status END,
      orch_error   = CASE WHEN orch_status IN ('failed','not_configured','suppressed') THEN NULL ELSE orch_error END
  WHERE id = p_alert_id
    AND (email_status IN ('failed','not_configured','suppressed') OR orch_status IN ('failed','not_configured','suppressed'))
  RETURNING user_id INTO v_user;
  IF v_user IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN net.http_post(
    url := v_url,
    body := jsonb_build_object('alert_id', p_alert_id, 'user_id', v_user),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-gtho-signup-alert-secret', v_secret),
    timeout_milliseconds := 5000
  );
END;
$$;
ALTER FUNCTION public.signup_alert_requeue(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.signup_alert_requeue(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.signup_alert_requeue(uuid) TO service_role;

-- 10. Stamp.
UPDATE public.operations SET schema_version = 70 WHERE schema_version < 70;

COMMIT;
