-- Signup alert — rollback of migration 070 (only with Tim's card).
-- Drops the trigger first (alerts stop at once), then the functions and signup_alerts (the record of
-- which alerts were sent is lost; nothing else is), and stamps back to 69. pg_net stays installed (other
-- Supabase features may use it) and the two Vault entries stay; delete them by hand if wanted.
BEGIN;
DROP TRIGGER IF EXISTS signup_alert_on_profile_complete ON public.user_profiles;
DROP FUNCTION IF EXISTS public.signup_alert_enqueue();
DROP FUNCTION IF EXISTS public.signup_alert_verify_secret(text);
DROP FUNCTION IF EXISTS public.signup_alert_selftest();
DROP FUNCTION IF EXISTS public.signup_alert_requeue(uuid);
DROP TABLE IF EXISTS public.signup_alerts;
UPDATE public.operations SET schema_version = 69 WHERE schema_version = 70;
COMMIT;
