-- Migration 072: Farm Assistant location-to-location batch transfers.
-- Brief: session_briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md §3 and §4.
-- FILE ONLY until Tim's apply card with a verified backup.
-- One invoker function plus a definer helper that adds the connection kind.
-- connector_commit_token is unchanged. No new table or column. No trigger on
-- batch_moves: the web app updates balances itself, and a trigger would move stock twice.
-- Not a backup-table change. STAGED_COLUMNS[72] is an empty proof.
BEGIN;

-- The pending insert token, plus the connection kind. connector_apply_batch_moves is
-- SECURITY INVOKER, so it cannot call connector_caller (revoked from authenticated)
-- or read connector_connections (bots are hidden by RLS). This helper is the only
-- new definer: it calls the existing token function and adds kind.
CREATE OR REPLACE FUNCTION public.connector_batch_transfer_token(p_commit_call_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_conn public.connector_connections;
  v_tok  jsonb;
BEGIN
  v_conn := public.connector_caller();
  v_tok := public.connector_commit_token(p_commit_call_id);
  IF v_tok IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN v_tok || jsonb_build_object('kind', v_conn.kind);
END;
$fn$;

REVOKE ALL ON FUNCTION public.connector_batch_transfer_token(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_batch_transfer_token(uuid) TO authenticated;

-- Atomic location-to-location transfer. Same posture as connector_apply_rows:
-- SECURITY INVOKER so RLS, the connector gate and table triggers apply as a direct write.
-- Writes the from balance, the to balance and the batch_moves row for every row, or nothing.
CREATE OR REPLACE FUNCTION public.connector_apply_batch_moves(p_commit_call_id uuid, p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_op_id     uuid;
  v_tok       jsonb;
  v_n         integer;
  v_i         integer;
  v_row       jsonb;
  v_after     jsonb;
  v_id        uuid;
  v_batch     uuid;
  v_from      uuid;
  v_to        uuid;
  v_qty       numeric;
  v_moved     date;
  v_notes     text;
  v_from_before numeric;
  v_to_before   numeric;
  v_have      numeric;
  v_to_have   numeric;
  v_from_id   uuid;
  v_to_id     uuid;
  v_to_existed boolean;
  v_from_json jsonb;
  v_to_json   jsonb;
  v_batch_json jsonb;
  v_sum       numeric;
  v_remaining numeric;
  v_eps       constant numeric := 0.000000001;
  v_uuid      constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_ids       uuid[] := ARRAY[]::uuid[];
  v_log       jsonb := '[]'::jsonb;
  v_chunk     jsonb;
  v_off       integer;
  v_batch_archived boolean;
  v_loc_ok    boolean;
BEGIN
  IF NOT public.connector_can_save() THEN
    RAISE EXCEPTION 'look-only' USING ERRCODE = '42501';
  END IF;
  IF public.connector_restore_in_progress() THEN
    RAISE EXCEPTION 'restore-in-progress' USING ERRCODE = 'P0001';
  END IF;
  v_op_id := public.bot_operation_id();
  IF v_op_id IS NULL THEN
    RAISE EXCEPTION 'one-farm-per-account' USING ERRCODE = '42501';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array'
     OR jsonb_array_length(p_rows) < 1 OR jsonb_array_length(p_rows) > 200 THEN
    RAISE EXCEPTION 'connector_apply_batch_moves: rows must be an array of 1 to 200 entries' USING ERRCODE = '22023';
  END IF;

  v_tok := public.connector_batch_transfer_token(p_commit_call_id);
  IF v_tok IS NULL
     OR (v_tok ->> 'tool') IS DISTINCT FROM 'insert'
     OR (v_tok ->> 'target_table') IS DISTINCT FROM 'batch_moves' THEN
    RAISE EXCEPTION 'connector_apply_batch_moves: pending token must be an insert of batch_moves' USING ERRCODE = '42501';
  END IF;
  IF (v_tok ->> 'kind') IS DISTINCT FROM 'farm_assistant' THEN
    RAISE EXCEPTION 'onboarding-connection' USING ERRCODE = '42501';
  END IF;

  v_n := jsonb_array_length(p_rows);
  FOR v_i IN 0 .. v_n - 1 LOOP
    v_row := p_rows -> v_i;
    v_after := v_row -> 'after';
    IF v_after IS NULL OR jsonb_typeof(v_after) <> 'object'
       OR (v_after ->> 'from_location_id') IS NULL THEN
      RAISE EXCEPTION 'connector_apply_batch_moves: every row needs from_location_id' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(v_row ->> 'id', v_after ->> 'id') IS NULL
       OR COALESCE(v_row ->> 'id', v_after ->> 'id') !~* v_uuid
       OR (v_after ->> 'batch_id') !~* v_uuid
       OR (v_after ->> 'from_location_id') !~* v_uuid
       OR (v_after ->> 'to_location_id') !~* v_uuid THEN
      RAISE EXCEPTION 'connector_apply_batch_moves: refused' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- lock batches in id order
  PERFORM 1
    FROM public.batches b
   WHERE b.operation_id = v_op_id
     AND b.id IN (
       SELECT (r.row -> 'after' ->> 'batch_id')::uuid
         FROM jsonb_array_elements(p_rows) AS r(row)
     )
   ORDER BY b.id
     FOR UPDATE OF b;

  -- lock balances in (batch_id, location_id) order
  PERFORM 1
    FROM public.batch_location_balances bl
   WHERE bl.operation_id = v_op_id
     AND (bl.batch_id, bl.location_id) IN (
       SELECT (r.row -> 'after' ->> 'batch_id')::uuid, (r.row -> 'after' ->> 'from_location_id')::uuid
         FROM jsonb_array_elements(p_rows) AS r(row)
       UNION
       SELECT (r.row -> 'after' ->> 'batch_id')::uuid, (r.row -> 'after' ->> 'to_location_id')::uuid
         FROM jsonb_array_elements(p_rows) AS r(row)
     )
   ORDER BY bl.batch_id, bl.location_id
     FOR UPDATE OF bl;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_row := p_rows -> v_i;
    v_after := v_row -> 'after';
    v_id := COALESCE(v_row ->> 'id', v_after ->> 'id')::uuid;
    v_batch := (v_after ->> 'batch_id')::uuid;
    v_from := (v_after ->> 'from_location_id')::uuid;
    v_to := (v_after ->> 'to_location_id')::uuid;
    v_notes := v_after ->> 'notes';
    IF (v_after ->> 'moved_at') IS NULL OR (v_after ->> 'moved_at') = '' THEN
      v_moved := CURRENT_DATE;
    ELSIF (v_after ->> 'moved_at') !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'connector_apply_batch_moves: refused' USING ERRCODE = '22023';
    ELSE
      v_moved := (v_after ->> 'moved_at')::date;
    END IF;
    BEGIN
      v_qty := (v_after ->> 'quantity')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'connector_apply_batch_moves: refused' USING ERRCODE = '22023';
    END;

    SELECT b.archived IS TRUE, to_jsonb(b)
      INTO v_batch_archived, v_batch_json
      FROM public.batches b
     WHERE b.id = v_batch AND b.operation_id = v_op_id;
    IF v_batch_json IS NULL OR v_batch_archived THEN
      RAISE EXCEPTION 'connector_apply_batch_moves: refused' USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.locations l
       WHERE l.id = v_from AND l.operation_id = v_op_id AND l.archived IS NOT TRUE
    ) INTO v_loc_ok;
    IF NOT v_loc_ok THEN
      RAISE EXCEPTION 'connector_apply_batch_moves: refused' USING ERRCODE = '42501';
    END IF;
    SELECT EXISTS (
      SELECT 1 FROM public.locations l
       WHERE l.id = v_to AND l.operation_id = v_op_id AND l.archived IS NOT TRUE
    ) INTO v_loc_ok;
    IF NOT v_loc_ok OR v_from = v_to OR v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'connector_apply_batch_moves: refused' USING ERRCODE = '22023';
    END IF;

    SELECT bl.id, bl.quantity, to_jsonb(bl)
      INTO v_from_id, v_have, v_from_json
      FROM public.batch_location_balances bl
     WHERE bl.batch_id = v_batch AND bl.location_id = v_from AND bl.operation_id = v_op_id
     FOR UPDATE;
    IF v_have IS NULL THEN
      v_have := 0;
    END IF;

    SELECT bl.id, bl.quantity, to_jsonb(bl)
      INTO v_to_id, v_to_have, v_to_json
      FROM public.batch_location_balances bl
     WHERE bl.batch_id = v_batch AND bl.location_id = v_to AND bl.operation_id = v_op_id
     FOR UPDATE;
    v_to_existed := v_to_id IS NOT NULL;
    IF v_to_have IS NULL THEN
      v_to_have := 0;
    END IF;

    -- Preview stored the running befores. A later row is compared to the balance
    -- after earlier rows in this call, not to the balance from before the call.
    -- A null before, a changed balance, or stock that is now short is a conflict.
    IF v_row -> 'from_before' IS NULL OR jsonb_typeof(v_row -> 'from_before') = 'null'
       OR v_row -> 'to_before' IS NULL OR jsonb_typeof(v_row -> 'to_before') = 'null' THEN
      RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
    END IF;
    BEGIN
      v_from_before := (v_row ->> 'from_before')::numeric;
      v_to_before := (v_row ->> 'to_before')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
    END;
    IF v_from_id IS NULL
       OR abs(v_have - v_from_before) > v_eps
       OR abs(v_to_have - v_to_before) > v_eps
       OR v_qty > v_have + v_eps THEN
      RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.batch_location_balances
       SET quantity = GREATEST(quantity - v_qty, 0),
           updated_at = now()
     WHERE id = v_from_id;

    IF v_to_existed THEN
      UPDATE public.batch_location_balances
         SET quantity = quantity + v_qty,
             updated_at = now()
       WHERE id = v_to_id;
    ELSE
      INSERT INTO public.batch_location_balances (operation_id, batch_id, location_id, quantity)
      VALUES (v_op_id, v_batch, v_to, v_qty)
      RETURNING id INTO v_to_id;
    END IF;

    INSERT INTO public.batch_moves (
      id, operation_id, batch_id, from_location_id, to_location_id, quantity, moved_at, notes
    ) VALUES (
      v_id, v_op_id, v_batch, v_from, v_to, v_qty, v_moved, v_notes
    );

    v_ids := array_append(v_ids, v_id);
    v_log := v_log || jsonb_build_array(jsonb_build_object(
      'entity', 'batch_moves', 'row_id', v_id, 'op', 'create', 'before', NULL,
      'after', jsonb_build_object(
        'id', v_id, 'operation_id', v_op_id, 'batch_id', v_batch,
        'from_location_id', v_from, 'to_location_id', v_to,
        'quantity', v_qty, 'moved_at', v_moved, 'notes', v_notes
      )
    ));
    v_log := v_log || jsonb_build_array(jsonb_build_object(
      'entity', 'batch_location_balances', 'row_id', v_from_id, 'op', 'update',
      'before', v_from_json,
      'after', (SELECT to_jsonb(bl) FROM public.batch_location_balances bl WHERE bl.id = v_from_id)
    ));
    v_log := v_log || jsonb_build_array(jsonb_build_object(
      'entity', 'batch_location_balances', 'row_id', v_to_id,
      'op', CASE WHEN v_to_existed THEN 'update' ELSE 'create' END,
      'before', CASE WHEN v_to_existed THEN v_to_json ELSE NULL END,
      'after', (SELECT to_jsonb(bl) FROM public.batch_location_balances bl WHERE bl.id = v_to_id)
    ));

    SELECT COALESCE(SUM(bl.quantity), 0) INTO v_sum
      FROM public.batch_location_balances bl
     WHERE bl.batch_id = v_batch AND bl.operation_id = v_op_id;
    v_remaining := (v_batch_json ->> 'remaining')::numeric;
    IF v_remaining IS NULL OR abs(v_sum - v_remaining) > v_eps THEN
      UPDATE public.batches
         SET remaining = v_sum,
             updated_at = now()
       WHERE id = v_batch AND operation_id = v_op_id;
      v_log := v_log || jsonb_build_array(jsonb_build_object(
        'entity', 'batches', 'row_id', v_batch, 'op', 'update',
        'before', v_batch_json,
        'after', (SELECT to_jsonb(b) FROM public.batches b WHERE b.id = v_batch)
      ));
      SELECT to_jsonb(b) INTO v_batch_json FROM public.batches b WHERE b.id = v_batch;
    END IF;
  END LOOP;

  -- connector_log_writes accepts at most 200 entries (400 only for bulk_insert).
  v_off := 0;
  WHILE v_off < jsonb_array_length(v_log) LOOP
    SELECT COALESCE(jsonb_agg(s.elem ORDER BY s.ord), '[]'::jsonb) INTO v_chunk
      FROM (
        SELECT t.elem, t.ord
          FROM jsonb_array_elements(v_log) WITH ORDINALITY AS t(elem, ord)
         WHERE t.ord > v_off AND t.ord <= v_off + 200
      ) s;
    PERFORM public.connector_log_writes(p_commit_call_id, v_chunk);
    v_off := v_off + 200;
  END LOOP;

  RETURN jsonb_build_object('row_count', coalesce(array_length(v_ids, 1), 0), 'ids', to_jsonb(v_ids));
END;
$fn$;

REVOKE ALL ON FUNCTION public.connector_apply_batch_moves(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_apply_batch_moves(uuid, jsonb) TO authenticated;

UPDATE public.operations SET schema_version = 72 WHERE schema_version < 72;

COMMIT;
