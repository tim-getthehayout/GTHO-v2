-- Migration 071: guided-setup session window of 60 days.
-- Brief: design-scratch/OI-0354_ONBOARDING_ASSISTANT_2026-12-20.md §6.
-- Builds on 060 (onboarding_sessions_expires_check, 30 days).
-- FILE ONLY until Tim's apply card with a verified backup.
-- Widens one CHECK. No data write: existing sessions keep their expires_at.
-- No RLS, grant or function changes. Not a backup-table change.
BEGIN;

-- 1. The 060 check caps a session at 30 days. Drop it and add the 60-day check.
-- DROP IF EXISTS makes a second apply safe: the constraint is replaced, not duplicated.
ALTER TABLE public.onboarding_sessions DROP CONSTRAINT IF EXISTS onboarding_sessions_expires_check;
ALTER TABLE public.onboarding_sessions ADD CONSTRAINT onboarding_sessions_expires_check
  CHECK (expires_at > started_at AND expires_at <= started_at + interval '60 days');

COMMENT ON COLUMN public.onboarding_sessions.expires_at IS
  'When this guided-setup session ends. The start function passes the length. The DB allows up to 60 days from started_at.';

-- 2. Stamp. No row of onboarding_sessions is inserted, updated or deleted.
UPDATE public.operations SET schema_version = 71 WHERE schema_version < 71;

COMMIT;
