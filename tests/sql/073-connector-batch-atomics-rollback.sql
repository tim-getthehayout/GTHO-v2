-- Rolls back 073 (Farm Assistant stored-feed atomics).
-- Drops the two functions 073 added and restores the schema stamp.
-- connector_batch_transfer_token from 072 is not replaced by 073, so this file does not drop it.
BEGIN;

DROP FUNCTION IF EXISTS public.connector_apply_batch_placements(uuid, jsonb);
DROP FUNCTION IF EXISTS public.connector_apply_feed_deliveries(uuid, text, jsonb);

UPDATE public.operations SET schema_version = 72 WHERE schema_version = 73;

COMMIT;
