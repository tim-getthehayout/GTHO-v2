-- Migration 069: user_profiles, one row per person (signup hardening, Refs OI-0342).
-- Brief: design-scratch/SIGNUP_HARDENING_2026-12-14.md §5 (data model), §6 (gate), §7 (existing users).
-- FILE ONLY until Tim's apply card with a verified backup. Not in BACKUP_TABLES, not synced, not on devices.
-- Additive only: one new table, its guard and policies, the grandfather backfill and the stamp. No existing
-- table changes.
BEGIN;

-- 0. Was the table already there? The grandfather backfill runs only on the apply that creates it, so a
-- second apply never marks a person who joined after the first one.
SELECT set_config('gtho.m069_creates_table', (to_regclass('public.user_profiles') IS NULL)::text, true);

-- 1. One row per person. Name, country and region come from signup metadata (copied by the app after the
-- first confirmed sign-in); the rest from the first-run questions. Herd size and website stay on the
-- owner's own row in this release (brief §5: one table; nobody reads another person's row).
CREATE TABLE IF NOT EXISTS public.user_profiles (
  user_id               uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name             text CHECK (full_name IS NULL OR char_length(btrim(full_name)) BETWEEN 1 AND 120),
  country               text CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
  region                text CHECK (region IS NULL OR region ~ '^[A-Z]{2}$'),
  how_heard             text CHECK (how_heard IS NULL OR how_heard IN ('search','social','friend','advisor','event','other')),
  how_heard_other       text CHECK (how_heard_other IS NULL OR char_length(how_heard_other) <= 200),
  intended_use          text CHECK (intended_use IS NULL OR intended_use IN ('own_farm','advising','study','looking')),
  herd_size_band        text CHECK (herd_size_band IS NULL OR herd_size_band IN ('under_25','25_100','101_500','over_500')),
  phone                 text CHECK (phone IS NULL OR char_length(phone) <= 40),
  website               text CHECK (website IS NULL OR char_length(website) <= 300),
  profile_completed_at  timestamptz,
  prompt_seen_at        timestamptz,
  grandfathered         boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- A completed profile carries every field every role needs (herd size is the owner's and is checked by
  -- the gate for owners, not here, because an invited member never answers it).
  CONSTRAINT user_profiles_complete CHECK (
    profile_completed_at IS NULL OR (
      full_name IS NOT NULL AND country IS NOT NULL
      AND (country <> 'US' OR region IS NOT NULL)
      AND how_heard IS NOT NULL
      AND (how_heard <> 'other' OR char_length(btrim(coalesce(how_heard_other, ''))) >= 1)
      AND intended_use IS NOT NULL
    )
  )
);
COMMENT ON TABLE public.user_profiles IS
  'Signup hardening / 069: one row per person, readable and writable only by that person. Not farm data. Not in BACKUP_TABLES, not synced. grandfathered is set only by this migration.';

-- 2. Guard: the person and created_at never change; updated_at is stamped.
CREATE OR REPLACE FUNCTION public.user_profiles_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'user-profile-user-fixed' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := OLD.created_at;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.user_profiles_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS user_profiles_guard ON public.user_profiles;
CREATE TRIGGER user_profiles_guard BEFORE INSERT OR UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.user_profiles_guard();

-- 3. Privileges: anon nothing; a signed-in person reads their row and writes the answer columns only.
-- grandfathered, created_at and updated_at are not client-writable (column privileges); there is no
-- DELETE for clients (the row goes with the auth user, ON DELETE CASCADE).
REVOKE ALL ON TABLE public.user_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_profiles TO authenticated;
GRANT INSERT (user_id, full_name, country, region, how_heard, how_heard_other, intended_use, herd_size_band,
              phone, website, profile_completed_at, prompt_seen_at) ON TABLE public.user_profiles TO authenticated;
GRANT UPDATE (user_id, full_name, country, region, how_heard, how_heard_other, intended_use, herd_size_band,
              phone, website, profile_completed_at, prompt_seen_at) ON TABLE public.user_profiles TO authenticated;
GRANT ALL ON TABLE public.user_profiles TO service_role;

-- 4. RLS: own row only, never a bot, plus the restrictive onboarding-live policy (AGENTS.md rule 6d).
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_profiles_own_select ON public.user_profiles;
DROP POLICY IF EXISTS user_profiles_own_insert ON public.user_profiles;
DROP POLICY IF EXISTS user_profiles_own_update ON public.user_profiles;
CREATE POLICY user_profiles_own_select ON public.user_profiles FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND NOT (SELECT public.is_bot()));
CREATE POLICY user_profiles_own_insert ON public.user_profiles FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND NOT (SELECT public.is_bot()));
CREATE POLICY user_profiles_own_update ON public.user_profiles FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND NOT (SELECT public.is_bot()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS connector_onboarding_live ON public.user_profiles;
CREATE POLICY connector_onboarding_live ON public.user_profiles AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live()))
  WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live()));

-- 5. Brief §7: every person who is an accepted (human) member of an operation that exists now is
-- grandfathered: prompted once, never blocked. Bots, hosted logins and pending invites are not people
-- with an account here (role bot, or no user yet). Only on the apply that created the table.
DO $gf$
BEGIN
  IF current_setting('gtho.m069_creates_table', true) = 'true' THEN
    INSERT INTO public.user_profiles (user_id, grandfathered)
    SELECT DISTINCT m.user_id, true
    FROM public.operation_members m
    JOIN auth.users u ON u.id = m.user_id
    WHERE m.user_id IS NOT NULL
      AND m.accepted_at IS NOT NULL
      AND m.role IN ('owner', 'admin', 'team_member')
    ON CONFLICT (user_id) DO NOTHING;
  END IF;
END
$gf$;

-- 6. Stamp.
UPDATE public.operations SET schema_version = 69 WHERE schema_version < 69;

COMMIT;
