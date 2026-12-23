-- Migration 073: Farm Assistant stored-feed atomics (first placement and feeding).
-- Brief: session_briefs/OI-0355_F1_F3_MCP_BATCH_ATOMICS_2026-12-23.md §6.
-- FILE ONLY until Tim's apply card with a verified backup.
-- Reuses public.connector_batch_transfer_token(uuid) from 072. Do not replace it.
-- Two invoker functions. No new table or column. No trigger: the web app maintains
-- balances itself, and a trigger would move stock twice.
-- Not a backup-table change. STAGED_COLUMNS[73] is an empty proof.
BEGIN;

-- Atomic first placement. Same posture as connector_apply_batch_moves:
-- SECURITY INVOKER so RLS and the connector gate apply as a direct write.
-- Writes one balance and one batch_moves row per placement, or nothing.
CREATE OR REPLACE FUNCTION public.connector_apply_batch_placements(p_commit_call_id uuid, p_rows jsonb)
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
  v_to        uuid;
  v_qty       numeric;
  v_moved     date;
  v_notes     text;
  v_before    numeric;
  v_bal_id    uuid;
  v_batch_json jsonb;
  v_sum       numeric;
  v_remaining numeric;
  v_nbal      integer;
  v_eps       constant numeric := 0.000000001;
  v_uuid      constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_ids       uuid[] := ARRAY[]::uuid[];
  v_log       jsonb := '[]'::jsonb;
  v_chunk     jsonb;
  v_off       integer;
  v_batch_archived boolean;
  v_loc_ok    boolean;
  v_bid       uuid;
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
    RAISE EXCEPTION 'connector_apply_batch_placements: rows must be an array of 1 to 200 entries' USING ERRCODE = '22023';
  END IF;

  v_tok := public.connector_batch_transfer_token(p_commit_call_id);
  IF v_tok IS NULL
     OR (v_tok ->> 'tool') IS DISTINCT FROM 'insert'
     OR (v_tok ->> 'target_table') IS DISTINCT FROM 'batch_moves' THEN
    RAISE EXCEPTION 'connector_apply_batch_placements: pending token must be an insert of batch_moves' USING ERRCODE = '42501';
  END IF;
  IF (v_tok ->> 'kind') IS DISTINCT FROM 'farm_assistant' THEN
    RAISE EXCEPTION 'onboarding-connection' USING ERRCODE = '42501';
  END IF;

  v_n := jsonb_array_length(p_rows);
  FOR v_i IN 0 .. v_n - 1 LOOP
    v_row := p_rows -> v_i;
    v_after := v_row -> 'after';
    IF v_after IS NULL OR jsonb_typeof(v_after) <> 'object' THEN
      RAISE EXCEPTION 'connector_apply_batch_placements: refused' USING ERRCODE = '22023';
    END IF;
    IF (v_row ->> 'place_mode') IS DISTINCT FROM 'create'
       OR (v_after ->> 'from_location_id') IS NOT NULL THEN
      RAISE EXCEPTION 'connector_apply_batch_placements: every row is a first placement' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(v_row ->> 'id', v_after ->> 'id') IS NULL
       OR COALESCE(v_row ->> 'id', v_after ->> 'id') !~* v_uuid
       OR (v_after ->> 'batch_id') !~* v_uuid
       OR (v_after ->> 'to_location_id') !~* v_uuid THEN
      RAISE EXCEPTION 'connector_apply_batch_placements: refused' USING ERRCODE = '22023';
    END IF;
    BEGIN
      PERFORM (v_after ->> 'quantity')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'connector_apply_batch_placements: refused' USING ERRCODE = '22023';
    END;
  END LOOP;

  IF EXISTS (
    SELECT 1
      FROM jsonb_array_elements(p_rows) AS r(row)
     GROUP BY (r.row -> 'after' ->> 'batch_id'), (r.row -> 'after' ->> 'to_location_id')
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'connector_apply_batch_placements: refused' USING ERRCODE = '22023';
  END IF;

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

  -- lock balances in (batch_id, location_id) order (empty when nothing is stored yet)
  PERFORM 1
    FROM public.batch_location_balances bl
   WHERE bl.operation_id = v_op_id
     AND bl.batch_id IN (
       SELECT (r.row -> 'after' ->> 'batch_id')::uuid
         FROM jsonb_array_elements(p_rows) AS r(row)
     )
   ORDER BY bl.batch_id, bl.location_id
     FOR UPDATE OF bl;

  FOR v_bid IN
    SELECT DISTINCT (r.row -> 'after' ->> 'batch_id')::uuid AS id
      FROM jsonb_array_elements(p_rows) AS r(row)
     ORDER BY 1
  LOOP
    SELECT count(*)::int INTO v_nbal
      FROM public.batch_location_balances bl
     WHERE bl.batch_id = v_bid AND bl.operation_id = v_op_id;
    IF v_nbal > 0 THEN
      RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
    END IF;

    SELECT b.remaining, b.archived IS TRUE, to_jsonb(b)
      INTO v_remaining, v_batch_archived, v_batch_json
      FROM public.batches b
     WHERE b.id = v_bid AND b.operation_id = v_op_id;
    IF v_batch_json IS NULL OR v_batch_archived OR v_remaining IS NULL THEN
      RAISE EXCEPTION 'connector_apply_batch_placements: refused' USING ERRCODE = '42501';
    END IF;

    FOR v_i IN 0 .. v_n - 1 LOOP
      v_row := p_rows -> v_i;
      IF (v_row -> 'after' ->> 'batch_id')::uuid IS DISTINCT FROM v_bid THEN
        CONTINUE;
      END IF;
      IF v_row -> 'remaining_before' IS NULL OR jsonb_typeof(v_row -> 'remaining_before') = 'null' THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END IF;
      BEGIN
        v_before := (v_row ->> 'remaining_before')::numeric;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END;
      IF abs(v_before - v_remaining) > v_eps THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END IF;
    END LOOP;

    SELECT COALESCE(SUM((r.row -> 'after' ->> 'quantity')::numeric), 0) INTO v_sum
      FROM jsonb_array_elements(p_rows) AS r(row)
     WHERE (r.row -> 'after' ->> 'batch_id')::uuid = v_bid;
    IF abs(v_sum - v_remaining) > v_eps THEN
      RAISE EXCEPTION 'connector_apply_batch_placements: refused' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_row := p_rows -> v_i;
    v_after := v_row -> 'after';
    v_id := COALESCE(v_row ->> 'id', v_after ->> 'id')::uuid;
    v_batch := (v_after ->> 'batch_id')::uuid;
    v_to := (v_after ->> 'to_location_id')::uuid;
    v_notes := v_after ->> 'notes';
    v_qty := (v_after ->> 'quantity')::numeric;
    IF (v_after ->> 'moved_at') IS NULL OR (v_after ->> 'moved_at') = '' THEN
      v_moved := CURRENT_DATE;
    ELSIF (v_after ->> 'moved_at') !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'connector_apply_batch_placements: refused' USING ERRCODE = '22023';
    ELSE
      v_moved := (v_after ->> 'moved_at')::date;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.locations l
       WHERE l.id = v_to AND l.operation_id = v_op_id AND l.archived IS NOT TRUE
    ) INTO v_loc_ok;
    IF NOT v_loc_ok OR v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'connector_apply_batch_placements: refused' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.batch_location_balances (operation_id, batch_id, location_id, quantity)
    VALUES (v_op_id, v_batch, v_to, v_qty)
    RETURNING id INTO v_bal_id;

    INSERT INTO public.batch_moves (
      id, operation_id, batch_id, from_location_id, to_location_id, quantity, moved_at, notes
    ) VALUES (
      v_id, v_op_id, v_batch, NULL, v_to, v_qty, v_moved, v_notes
    );

    v_ids := array_append(v_ids, v_id);
    v_log := v_log || jsonb_build_array(jsonb_build_object(
      'entity', 'batch_location_balances', 'row_id', v_bal_id, 'op', 'create', 'before', NULL,
      'after', (SELECT to_jsonb(bl) FROM public.batch_location_balances bl WHERE bl.id = v_bal_id)
    ));
    v_log := v_log || jsonb_build_array(jsonb_build_object(
      'entity', 'batch_moves', 'row_id', v_id, 'op', 'create', 'before', NULL,
      'after', jsonb_build_object(
        'id', v_id, 'operation_id', v_op_id, 'batch_id', v_batch,
        'from_location_id', NULL, 'to_location_id', v_to,
        'quantity', v_qty, 'moved_at', v_moved, 'notes', v_notes
      )
    ));
  END LOOP;

  FOR v_bid IN
    SELECT DISTINCT (r.row -> 'after' ->> 'batch_id')::uuid AS id
      FROM jsonb_array_elements(p_rows) AS r(row)
     ORDER BY 1
  LOOP
    SELECT COALESCE(SUM(bl.quantity), 0) INTO v_sum
      FROM public.batch_location_balances bl
     WHERE bl.batch_id = v_bid AND bl.operation_id = v_op_id;
    SELECT to_jsonb(b), (to_jsonb(b) ->> 'remaining')::numeric
      INTO v_batch_json, v_remaining
      FROM public.batches b
     WHERE b.id = v_bid AND b.operation_id = v_op_id;
    IF v_remaining IS NULL OR abs(v_sum - v_remaining) > v_eps THEN
      UPDATE public.batches
         SET remaining = v_sum,
             updated_at = now()
       WHERE id = v_bid AND operation_id = v_op_id;
      v_log := v_log || jsonb_build_array(jsonb_build_object(
        'entity', 'batches', 'row_id', v_bid, 'op', 'update',
        'before', v_batch_json,
        'after', (SELECT to_jsonb(b) FROM public.batches b WHERE b.id = v_bid)
      ));
    END IF;
  END LOOP;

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

REVOKE ALL ON FUNCTION public.connector_apply_batch_placements(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_apply_batch_placements(uuid, jsonb) TO authenticated;

-- Atomic feeding. Insert lowers stock then writes the feeding row. Update puts the old
-- quantity back, then deducts the new one, then updates the row. Or nothing.
CREATE OR REPLACE FUNCTION public.connector_apply_feed_deliveries(p_commit_call_id uuid, p_op text, p_rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_op_id      uuid;
  v_tok        jsonb;
  v_n          integer;
  v_i          integer;
  v_row        jsonb;
  v_after      jsonb;
  v_id         uuid;
  v_batch      uuid;
  v_source     uuid;
  v_qty        numeric;
  v_stock_before numeric;
  v_placed     boolean;
  v_have       numeric;
  v_bal_id     uuid;
  v_bal_json   jsonb;
  v_batch_json jsonb;
  v_sum        numeric;
  v_remaining  numeric;
  v_feed_before jsonb;
  v_eps        constant numeric := 0.000000001;
  v_uuid       constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_ids        uuid[] := ARRAY[]::uuid[];
  v_log        jsonb := '[]'::jsonb;
  v_chunk      jsonb;
  v_off        integer;
  v_batch_archived boolean;
  v_loc_ok     boolean;
  v_stock      boolean;
  v_edit       boolean;
  v_restore    jsonb;
  v_old_batch  uuid;
  v_old_source uuid;
  v_old_qty    numeric;
  v_old_before numeric;
  v_old_placed boolean;
  v_event      uuid;
  v_paddock    uuid;
  v_date       date;
  v_time       text;
  v_entry_type text;
  v_dest_type  text;
  v_dest_event uuid;
  v_source_event uuid;
  v_feed_type  uuid;
  v_unit_snap  text;
  v_wpu        numeric;
  v_dm         numeric;
  v_kind       text;
  v_transfer   uuid;
  v_ret_batch  uuid;
  v_ret_loc    uuid;
  v_created    timestamptz;
BEGIN
  IF p_op IS DISTINCT FROM 'insert' AND p_op IS DISTINCT FROM 'update' THEN
    RAISE EXCEPTION 'connector_apply_feed_deliveries: p_op must be insert or update' USING ERRCODE = '22023';
  END IF;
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
    RAISE EXCEPTION 'connector_apply_feed_deliveries: rows must be an array of 1 to 200 entries' USING ERRCODE = '22023';
  END IF;

  v_tok := public.connector_batch_transfer_token(p_commit_call_id);
  IF v_tok IS NULL
     OR (v_tok ->> 'tool') IS DISTINCT FROM p_op
     OR (v_tok ->> 'target_table') IS DISTINCT FROM 'event_feed_entries' THEN
    RAISE EXCEPTION 'connector_apply_feed_deliveries: pending token must match the feeding' USING ERRCODE = '42501';
  END IF;
  IF (v_tok ->> 'kind') IS DISTINCT FROM 'farm_assistant' THEN
    RAISE EXCEPTION 'onboarding-connection' USING ERRCODE = '42501';
  END IF;

  v_n := jsonb_array_length(p_rows);
  FOR v_i IN 0 .. v_n - 1 LOOP
    v_row := p_rows -> v_i;
    v_after := v_row -> 'after';
    IF v_after IS NULL OR jsonb_typeof(v_after) <> 'object'
       OR COALESCE(v_row ->> 'id', v_after ->> 'id') !~* v_uuid THEN
      RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- lock batches in id order
  PERFORM 1
    FROM public.batches b
   WHERE b.operation_id = v_op_id
     AND b.id IN (
       SELECT (r.row -> 'after' ->> 'batch_id')::uuid
         FROM jsonb_array_elements(p_rows) AS r(row)
        WHERE (r.row -> 'after' ->> 'batch_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       UNION
       SELECT (r.row -> 'restore' ->> 'batch_id')::uuid
         FROM jsonb_array_elements(p_rows) AS r(row)
        WHERE (r.row -> 'restore' ->> 'batch_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     )
   ORDER BY b.id
     FOR UPDATE OF b;

  -- lock balances in (batch_id, location_id) order
  PERFORM 1
    FROM public.batch_location_balances bl
   WHERE bl.operation_id = v_op_id
     AND bl.batch_id IN (
       SELECT (r.row -> 'after' ->> 'batch_id')::uuid
         FROM jsonb_array_elements(p_rows) AS r(row)
        WHERE (r.row -> 'after' ->> 'batch_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       UNION
       SELECT (r.row -> 'restore' ->> 'batch_id')::uuid
         FROM jsonb_array_elements(p_rows) AS r(row)
        WHERE (r.row -> 'restore' ->> 'batch_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     )
   ORDER BY bl.batch_id, bl.location_id
     FOR UPDATE OF bl;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_row := p_rows -> v_i;
    v_after := v_row -> 'after';
    v_id := COALESCE(v_row ->> 'id', v_after ->> 'id')::uuid;
    v_stock := (v_row ? 'placed') AND jsonb_typeof(v_row -> 'placed') = 'boolean';
    v_edit := COALESCE((v_row ->> 'stock_edit')::boolean, false);
    v_placed := CASE WHEN v_stock THEN (v_row ->> 'placed')::boolean ELSE false END;

    IF (v_after ->> 'batch_id') IS NULL OR (v_after ->> 'batch_id') = '' THEN
      v_batch := NULL;
    ELSIF (v_after ->> 'batch_id') !~* v_uuid THEN
      RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
    ELSE
      v_batch := (v_after ->> 'batch_id')::uuid;
    END IF;

    BEGIN
      v_qty := (v_after ->> 'quantity')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
    END;

    IF v_edit THEN
      v_restore := v_row -> 'restore';
      IF v_restore IS NULL OR jsonb_typeof(v_restore) <> 'object' THEN
        RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
      END IF;
      IF (v_restore ->> 'batch_id') !~* v_uuid THEN
        RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
      END IF;
      v_old_batch := (v_restore ->> 'batch_id')::uuid;
      v_old_placed := COALESCE((v_restore ->> 'placed')::boolean, false);
      BEGIN
        v_old_qty := (v_restore ->> 'quantity')::numeric;
        v_old_before := (v_restore ->> 'stock_before')::numeric;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END;
      IF v_old_qty IS NULL OR v_old_qty <= 0 OR v_restore -> 'stock_before' IS NULL
         OR jsonb_typeof(v_restore -> 'stock_before') = 'null' THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END IF;
      IF (v_restore ->> 'source_location_id') IS NULL OR (v_restore ->> 'source_location_id') = '' THEN
        v_old_source := NULL;
      ELSIF (v_restore ->> 'source_location_id') !~* v_uuid THEN
        RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
      ELSE
        v_old_source := (v_restore ->> 'source_location_id')::uuid;
      END IF;

      SELECT b.archived IS TRUE, to_jsonb(b), (to_jsonb(b) ->> 'remaining')::numeric
        INTO v_batch_archived, v_batch_json, v_remaining
        FROM public.batches b
       WHERE b.id = v_old_batch AND b.operation_id = v_op_id;
      IF v_batch_json IS NULL OR v_batch_archived THEN
        RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '42501';
      END IF;

      IF v_old_placed THEN
        IF v_old_source IS NULL THEN
          RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
        END IF;
        SELECT bl.id, bl.quantity, to_jsonb(bl)
          INTO v_bal_id, v_have, v_bal_json
          FROM public.batch_location_balances bl
         WHERE bl.batch_id = v_old_batch AND bl.location_id = v_old_source AND bl.operation_id = v_op_id
         FOR UPDATE;
        IF v_bal_id IS NULL OR abs(v_have - v_old_before) > v_eps THEN
          RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
        END IF;
        UPDATE public.batch_location_balances
           SET quantity = quantity + v_old_qty,
               updated_at = now()
         WHERE id = v_bal_id;
        v_log := v_log || jsonb_build_array(jsonb_build_object(
          'entity', 'batch_location_balances', 'row_id', v_bal_id, 'op', 'update',
          'before', v_bal_json,
          'after', (SELECT to_jsonb(bl) FROM public.batch_location_balances bl WHERE bl.id = v_bal_id)
        ));
        SELECT COALESCE(SUM(bl.quantity), 0) INTO v_sum
          FROM public.batch_location_balances bl
         WHERE bl.batch_id = v_old_batch AND bl.operation_id = v_op_id;
        IF abs(v_sum - v_remaining) > v_eps THEN
          UPDATE public.batches
             SET remaining = v_sum, updated_at = now()
           WHERE id = v_old_batch AND operation_id = v_op_id;
          v_log := v_log || jsonb_build_array(jsonb_build_object(
            'entity', 'batches', 'row_id', v_old_batch, 'op', 'update',
            'before', v_batch_json,
            'after', (SELECT to_jsonb(b) FROM public.batches b WHERE b.id = v_old_batch)
          ));
        END IF;
      ELSE
        IF EXISTS (
          SELECT 1 FROM public.batch_location_balances bl
           WHERE bl.batch_id = v_old_batch AND bl.operation_id = v_op_id
        ) OR v_remaining IS NULL OR abs(v_remaining - v_old_before) > v_eps THEN
          RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
        END IF;
        UPDATE public.batches
           SET remaining = remaining + v_old_qty, updated_at = now()
         WHERE id = v_old_batch AND operation_id = v_op_id;
        v_log := v_log || jsonb_build_array(jsonb_build_object(
          'entity', 'batches', 'row_id', v_old_batch, 'op', 'update',
          'before', v_batch_json,
          'after', (SELECT to_jsonb(b) FROM public.batches b WHERE b.id = v_old_batch)
        ));
      END IF;
    END IF;

    IF v_stock OR v_edit THEN
      IF v_batch IS NULL OR v_qty IS NULL OR v_qty <= 0 THEN
        RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
      END IF;
      IF v_row -> 'stock_before' IS NULL OR jsonb_typeof(v_row -> 'stock_before') = 'null' THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END IF;
      BEGIN
        v_stock_before := (v_row ->> 'stock_before')::numeric;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END;
      IF (v_after ->> 'source_location_id') IS NULL OR (v_after ->> 'source_location_id') = '' THEN
        v_source := NULL;
      ELSIF (v_after ->> 'source_location_id') !~* v_uuid THEN
        RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
      ELSE
        v_source := (v_after ->> 'source_location_id')::uuid;
      END IF;

      SELECT b.archived IS TRUE, to_jsonb(b), (to_jsonb(b) ->> 'remaining')::numeric
        INTO v_batch_archived, v_batch_json, v_remaining
        FROM public.batches b
       WHERE b.id = v_batch AND b.operation_id = v_op_id;
      IF v_batch_json IS NULL OR v_batch_archived THEN
        RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '42501';
      END IF;

      IF v_placed THEN
        IF v_source IS NULL THEN
          RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
        END IF;
        SELECT EXISTS (
          SELECT 1 FROM public.locations l
           WHERE l.id = v_source AND l.operation_id = v_op_id AND l.archived IS NOT TRUE
        ) INTO v_loc_ok;
        IF NOT v_loc_ok THEN
          RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '42501';
        END IF;
        SELECT bl.id, bl.quantity, to_jsonb(bl)
          INTO v_bal_id, v_have, v_bal_json
          FROM public.batch_location_balances bl
         WHERE bl.batch_id = v_batch AND bl.location_id = v_source AND bl.operation_id = v_op_id
         FOR UPDATE;
        IF v_bal_id IS NULL
           OR abs(v_have - v_stock_before) > v_eps
           OR v_qty > v_have + v_eps THEN
          RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
        END IF;
        UPDATE public.batch_location_balances
           SET quantity = GREATEST(quantity - v_qty, 0),
               updated_at = now()
         WHERE id = v_bal_id;
        v_log := v_log || jsonb_build_array(jsonb_build_object(
          'entity', 'batch_location_balances', 'row_id', v_bal_id, 'op', 'update',
          'before', v_bal_json,
          'after', (SELECT to_jsonb(bl) FROM public.batch_location_balances bl WHERE bl.id = v_bal_id)
        ));
        SELECT COALESCE(SUM(bl.quantity), 0) INTO v_sum
          FROM public.batch_location_balances bl
         WHERE bl.batch_id = v_batch AND bl.operation_id = v_op_id;
        IF v_remaining IS NULL OR abs(v_sum - v_remaining) > v_eps THEN
          UPDATE public.batches
             SET remaining = v_sum, updated_at = now()
           WHERE id = v_batch AND operation_id = v_op_id;
          v_log := v_log || jsonb_build_array(jsonb_build_object(
            'entity', 'batches', 'row_id', v_batch, 'op', 'update',
            'before', v_batch_json,
            'after', (SELECT to_jsonb(b) FROM public.batches b WHERE b.id = v_batch)
          ));
        END IF;
      ELSE
        IF v_source IS NOT NULL
           OR EXISTS (
             SELECT 1 FROM public.batch_location_balances bl
              WHERE bl.batch_id = v_batch AND bl.operation_id = v_op_id
           )
           OR v_remaining IS NULL
           OR abs(v_remaining - v_stock_before) > v_eps
           OR v_qty > v_remaining + v_eps THEN
          RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
        END IF;
        UPDATE public.batches
           SET remaining = GREATEST(remaining - v_qty, 0),
               updated_at = now()
         WHERE id = v_batch AND operation_id = v_op_id;
        v_log := v_log || jsonb_build_array(jsonb_build_object(
          'entity', 'batches', 'row_id', v_batch, 'op', 'update',
          'before', v_batch_json,
          'after', (SELECT to_jsonb(b) FROM public.batches b WHERE b.id = v_batch)
        ));
      END IF;
    END IF;

    v_event := CASE WHEN (v_after ->> 'event_id') ~* v_uuid THEN (v_after ->> 'event_id')::uuid ELSE NULL END;
    v_paddock := CASE WHEN (v_after ->> 'location_id') ~* v_uuid THEN (v_after ->> 'location_id')::uuid ELSE NULL END;
    IF (v_after ->> 'date') IS NULL OR (v_after ->> 'date') !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
    END IF;
    v_date := (v_after ->> 'date')::date;
    v_time := v_after ->> 'time';
    v_entry_type := COALESCE(NULLIF(v_after ->> 'entry_type', ''), 'delivery');
    v_dest_type := v_after ->> 'destination_type';
    v_dest_event := CASE WHEN (v_after ->> 'destination_event_id') ~* v_uuid THEN (v_after ->> 'destination_event_id')::uuid ELSE NULL END;
    v_source_event := CASE WHEN (v_after ->> 'source_event_id') ~* v_uuid THEN (v_after ->> 'source_event_id')::uuid ELSE NULL END;
    v_feed_type := CASE WHEN (v_after ->> 'feed_type_id') ~* v_uuid THEN (v_after ->> 'feed_type_id')::uuid ELSE NULL END;
    v_unit_snap := v_after ->> 'unit_snapshot';
    v_kind := v_after ->> 'kind';
    v_transfer := CASE WHEN (v_after ->> 'transfer_id') ~* v_uuid THEN (v_after ->> 'transfer_id')::uuid ELSE NULL END;
    v_ret_batch := CASE WHEN (v_after ->> 'return_batch_id') ~* v_uuid THEN (v_after ->> 'return_batch_id')::uuid ELSE NULL END;
    v_ret_loc := CASE WHEN (v_after ->> 'return_storage_location_id') ~* v_uuid THEN (v_after ->> 'return_storage_location_id')::uuid ELSE NULL END;
    BEGIN
      v_wpu := CASE WHEN v_after ->> 'weight_per_unit_kg_snapshot' IS NULL THEN NULL ELSE (v_after ->> 'weight_per_unit_kg_snapshot')::numeric END;
      v_dm := CASE WHEN v_after ->> 'dm_pct_snapshot' IS NULL THEN NULL ELSE (v_after ->> 'dm_pct_snapshot')::numeric END;
      v_created := CASE WHEN v_after ->> 'created_at' IS NULL THEN now() ELSE (v_after ->> 'created_at')::timestamptz END;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
    END;
    IF (v_after ->> 'source_location_id') IS NULL OR (v_after ->> 'source_location_id') = '' THEN
      v_source := NULL;
    ELSIF (v_after ->> 'source_location_id') ~* v_uuid THEN
      v_source := (v_after ->> 'source_location_id')::uuid;
    ELSE
      RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '22023';
    END IF;

    IF p_op = 'insert' THEN
      INSERT INTO public.event_feed_entries (
        id, operation_id, event_id, batch_id, location_id, date, time, quantity,
        entry_type, destination_type, destination_event_id, source_event_id, source_location_id,
        feed_type_id, unit_snapshot, weight_per_unit_kg_snapshot, dm_pct_snapshot, kind,
        transfer_id, return_batch_id, return_storage_location_id, created_at, updated_at
      ) VALUES (
        v_id, v_op_id, v_event, v_batch, v_paddock, v_date, v_time, v_qty,
        v_entry_type, v_dest_type, v_dest_event, v_source_event, v_source,
        v_feed_type, v_unit_snap, v_wpu, v_dm, v_kind,
        v_transfer, v_ret_batch, v_ret_loc, v_created, v_created
      );
      v_log := v_log || jsonb_build_array(jsonb_build_object(
        'entity', 'event_feed_entries', 'row_id', v_id, 'op', 'create', 'before', NULL,
        'after', (SELECT to_jsonb(e) FROM public.event_feed_entries e WHERE e.id = v_id)
      ));
    ELSE
      SELECT to_jsonb(e) INTO v_feed_before
        FROM public.event_feed_entries e
       WHERE e.id = v_id AND e.operation_id = v_op_id
       FOR UPDATE;
      IF v_feed_before IS NULL THEN
        RAISE EXCEPTION 'connector_apply_feed_deliveries: refused' USING ERRCODE = '42501';
      END IF;
      UPDATE public.event_feed_entries
         SET event_id = v_event,
             batch_id = v_batch,
             location_id = v_paddock,
             date = v_date,
             time = v_time,
             quantity = v_qty,
             entry_type = v_entry_type,
             destination_type = v_dest_type,
             destination_event_id = v_dest_event,
             source_event_id = v_source_event,
             source_location_id = v_source,
             feed_type_id = v_feed_type,
             unit_snapshot = v_unit_snap,
             weight_per_unit_kg_snapshot = v_wpu,
             dm_pct_snapshot = v_dm,
             kind = v_kind,
             transfer_id = v_transfer,
             return_batch_id = v_ret_batch,
             return_storage_location_id = v_ret_loc,
             updated_at = now()
       WHERE id = v_id AND operation_id = v_op_id;
      v_log := v_log || jsonb_build_array(jsonb_build_object(
        'entity', 'event_feed_entries', 'row_id', v_id, 'op', 'update',
        'before', v_feed_before,
        'after', (SELECT to_jsonb(e) FROM public.event_feed_entries e WHERE e.id = v_id)
      ));
    END IF;

    v_ids := array_append(v_ids, v_id);
  END LOOP;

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

REVOKE ALL ON FUNCTION public.connector_apply_feed_deliveries(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_apply_feed_deliveries(uuid, text, jsonb) TO authenticated;

UPDATE public.operations SET schema_version = 73 WHERE schema_version < 73;

COMMIT;
