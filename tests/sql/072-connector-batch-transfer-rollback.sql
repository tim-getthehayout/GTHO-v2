-- Rolls back 072 (Farm Assistant location-to-location batch transfers).
-- Drops the two functions 072 added and restores the schema stamp.
-- connector_commit_token is not replaced by 072, so this file does not restore it.
BEGIN;

DROP FUNCTION IF EXISTS public.connector_apply_batch_moves(uuid, jsonb);
DROP FUNCTION IF EXISTS public.connector_batch_transfer_token(uuid);

UPDATE public.operations SET schema_version = 71 WHERE schema_version = 72;

COMMIT;
