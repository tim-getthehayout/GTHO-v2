-- Signup hardening — read-only pre-check before applying migration 069. Nothing here writes.
BEGIN TRANSACTION READ ONLY;
-- 1. Expect 68.
SELECT max(schema_version) AS max_schema_version FROM public.operations;
-- 2. Expect NULL.
SELECT to_regclass('public.user_profiles') AS user_profiles;
-- 3. The number of people 069 will mark grandfathered (accepted human members with an auth user).
--    After the apply, SELECT count(*) FROM public.user_profiles WHERE grandfathered must equal this.
SELECT count(DISTINCT m.user_id) AS expected_grandfathered
FROM public.operation_members m
JOIN auth.users u ON u.id = m.user_id
WHERE m.user_id IS NOT NULL AND m.accepted_at IS NOT NULL AND m.role IN ('owner', 'admin', 'team_member');
-- 4. Expect true (the helpers 069's policies call exist; 060 and 065).
SELECT to_regprocedure('public.is_bot()') IS NOT NULL AND to_regprocedure('public.connector_session_live()') IS NOT NULL AS helpers_present;
ROLLBACK;
