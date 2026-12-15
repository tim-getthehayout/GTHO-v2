-- Signup alert — read-only pre-check before applying migration 070. Nothing here writes.
BEGIN TRANSACTION READ ONLY;
-- 1. Expect 69.
SELECT max(schema_version) AS max_schema_version FROM public.operations;
-- 2. Expect NULL (070 not applied yet) and a user_profiles table (069 applied).
SELECT to_regclass('public.signup_alerts') AS signup_alerts, to_regclass('public.user_profiles') AS user_profiles;
-- 3. Expect true: pg_net can be installed and Vault is there.
SELECT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net') AS pg_net_available,
       to_regclass('vault.decrypted_secrets') IS NOT NULL AS vault_present;
-- 4. The number of people 070 will mark 'skipped' (finished the questions before 070, not grandfathered).
--    After the apply, SELECT count(*) FROM public.signup_alerts WHERE email_status = 'skipped' must equal this.
SELECT count(*) AS expected_skipped FROM public.user_profiles
WHERE profile_completed_at IS NOT NULL AND grandfathered IS NOT TRUE;
-- 5. Expect true (the helpers 070's policy and secret check call exist; 060, 065 and pgcrypto).
SELECT to_regprocedure('public.is_bot()') IS NOT NULL AND to_regprocedure('public.connector_session_live()') IS NOT NULL
       AND to_regprocedure('extensions.digest(bytea,text)') IS NOT NULL AS helpers_present;
ROLLBACK;
