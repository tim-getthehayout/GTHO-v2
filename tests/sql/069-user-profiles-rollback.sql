-- Signup hardening — rollback of migration 069 (only with Tim's card).
-- Drops user_profiles (every answer in it is lost; the signup metadata on auth.users stays) and its
-- guard, and stamps back to 68.
BEGIN;
DROP TABLE IF EXISTS public.user_profiles;
DROP FUNCTION IF EXISTS public.user_profiles_guard();
UPDATE public.operations SET schema_version = 68 WHERE schema_version = 69;
COMMIT;
