-- WRITTEN ONLY / NOT APPLIED. Apply gate: Design PASS, a Tim card and one verified backup.
-- Never run this from a build session; prod v2 is SELECT-only for GTHO Build.
-- Held release (060 / 064 pattern): HELD_SCHEMA_VERSIONS = [65], the compiled ceiling stays 64.
-- 058 stays empty. #630 shipped with no migration, so its 065 reservation is released (brief §12 ruling 4).
-- Rollback SQL is tests/sql/065-onboarding-pr-d-rollback.sql; it is not a migration file.
-- Migration 065 (#437 PR D, Phase 1a): the S0-rulings migration (M1 to M3 come later).
-- Brief: session_briefs/ONBOARDING_PR_D_2026-12-06.md §3.6, §9 and §12 (Design's S0 rulings,
-- 2026-12-06 ~8:10 PM ET): one internal OAuth client (Option 1), G1 hardened by migration,
-- G2 in the gtho-onboarding function (no SQL here), caps keyed by tool, a set-based all-or-nothing
-- bulk insert under full RLS, and G5 transcripts.
-- Objects (exactly these; no new table):
--   1. bulk_insert-only caps: connector_confirm_tokens.row_count 1..400 and payload 1 MiB when
--      tool = 'bulk_insert' (insert / update / archive stay 1..200 and 256 KiB);
--      connector_calls.args 1 MiB when tool = 'bulk_insert' (the full call args are still stored).
--   2. connector_confirm_tokens.source_document text (1..120), bound to the token at preview.
--  2b. The onboarding preview record (§14 rulings 5 and 6, D1b): connector_confirm_tokens gains
--      preview_handle_hash (sha256 of an opaque gtp_ preview id) and preview_markers (the per-row
--      defaulted / left-blank markers, beside the token and outside the hashed payload). The table
--      keeps no SELECT policy, so only the service role and these definer functions read it.
--   3. connector_session_live(): false for an onboarding login whose session is not active and
--      unexpired (G1). connector_can_save() replaced to require it.
--   4. CONNECTOR ONBOARDING LIVE restrictive policy (FOR ALL) on every public base table, so
--      direct table access by an onboarding login checks the session like the functions do (G1).
--   5. connector_issue_confirm_token replaced (10 arguments; p_source_document and
--      p_preview_markers DEFAULT NULL so an 8-argument caller still resolves; the 064 8-argument
--      and the D1a 9-argument signatures are dropped first): bulk_insert only on
--      an onboarding connection; an onboarding connection must name a source document on every
--      token. An onboarding connection gets a preview id and never the confirm token (§14 ruling 5).
--  5b. connector_consume_confirm_token replaced (same 3 arguments, 064 body): an onboarding
--      connection commits by its preview id only; any other connection by its token only.
--   6. connector_commit_token(): the pending token bound to a commit call (tool, table, source).
--  6b. connector_preview_page(preview_id, page): read-only page of 25 rows from the stored payload
--      of this onboarding login's own unconsumed, unexpired bulk_insert preview, with its markers
--      (§13 ruling 4 as amended by §14 rulings 5 and 6, D1b).
--  6c. connector_audit_events action 'onboarding_extended' (§3.3 / T8: each extension is audited).
--   7. connector_log_writes replaced: 400 entries for a bulk_insert commit (else 200); the source
--      document comes from the token, not from the caller's rows.
--   8. connector_apply_rows replaced: op 'bulk_insert' needs its pending bulk_insert token, takes
--      1..400 rows, validates every row first (reports row numbers), then one multi-row INSERT in
--      the same transaction under full RLS. If the database refuses the batch the whole call
--      fails and the failing row is named when a per-row probe can find it.
--   9. assistant_conversations.session_id (nullable FK to onboarding_sessions). Conversations with
--      a session_id, and their transcript turns, are owner-only to read, insert, update and delete
--      (restrictive policies; §13 ruling 2). The hosted login stays refused (060 bot guards) and
--      the service role is unaffected. Existing non-onboarding transcripts keep their access (G5).
--  11. Onboarding limits (§15 ruling 1, D1b-2): no new table or column. Onboarding reserves in the
--      040 billing tables with purpose 'onboarding'. (a) assistant_billing_reserve replaced, same
--      signature: refuses purpose 'onboarding' and leaves onboarding rows out of the entry caps
--      (T31). (b) assistant_onboarding_reserve: live session, then the rate cap, then the session
--      cap counted since the session started. (c) assistant_onboarding_month_requests: every
--      farm's onboarding requests this calendar month (the GTHO-wide stop on new sessions).
--      (d) a partial index on onboarding reservations. (b) and (c) are service role only.
--  10. Stamp 65.
-- Do not amend 040, 060, 061 or 064.
BEGIN;

-- 1. Caps keyed by tool. Constraint names are the 060 / 064 ones (row_count is 060's auto name).
ALTER TABLE public.connector_confirm_tokens
  DROP CONSTRAINT IF EXISTS connector_confirm_tokens_row_count_check;
ALTER TABLE public.connector_confirm_tokens
  ADD CONSTRAINT connector_confirm_tokens_row_count_check
  CHECK (row_count BETWEEN 1 AND 200 OR (tool = 'bulk_insert' AND row_count BETWEEN 1 AND 400));
ALTER TABLE public.connector_confirm_tokens
  DROP CONSTRAINT IF EXISTS connector_confirm_tokens_payload_check;
ALTER TABLE public.connector_confirm_tokens
  ADD CONSTRAINT connector_confirm_tokens_payload_check
  CHECK (payload IS NULL OR octet_length(payload::text) <= 262144
         OR (tool = 'bulk_insert' AND octet_length(payload::text) <= 1048576));
ALTER TABLE public.connector_calls
  DROP CONSTRAINT IF EXISTS connector_calls_args_check;
ALTER TABLE public.connector_calls
  ADD CONSTRAINT connector_calls_args_check
  CHECK (octet_length(args::text) <= 262144 OR (tool = 'bulk_insert' AND octet_length(args::text) <= 1048576));

-- 2. Source document label bound to the token (§3.6). No SELECT policy, as for the rest of the row.
ALTER TABLE public.connector_confirm_tokens
  ADD COLUMN IF NOT EXISTS source_document text;
ALTER TABLE public.connector_confirm_tokens
  DROP CONSTRAINT IF EXISTS connector_confirm_tokens_source_document_check;
ALTER TABLE public.connector_confirm_tokens
  ADD CONSTRAINT connector_confirm_tokens_source_document_check
  CHECK (source_document IS NULL OR char_length(source_document) BETWEEN 1 AND 120);
COMMENT ON COLUMN public.connector_confirm_tokens.source_document IS
  '#437 PR D / 065: the source document named at preview. Stamped into connector_writes.source_document at apply.';

-- 2b. The onboarding preview record (§14 rulings 5 and 6). The preview id is the only handle an
--     onboarding caller ever holds; the confirm token itself is never returned to it.
ALTER TABLE public.connector_confirm_tokens
  ADD COLUMN IF NOT EXISTS preview_handle_hash text,
  ADD COLUMN IF NOT EXISTS preview_markers jsonb;
ALTER TABLE public.connector_confirm_tokens
  DROP CONSTRAINT IF EXISTS connector_confirm_tokens_preview_handle_hash_check;
ALTER TABLE public.connector_confirm_tokens
  ADD CONSTRAINT connector_confirm_tokens_preview_handle_hash_check
  CHECK (preview_handle_hash IS NULL OR preview_handle_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE public.connector_confirm_tokens
  DROP CONSTRAINT IF EXISTS connector_confirm_tokens_preview_markers_check;
ALTER TABLE public.connector_confirm_tokens
  ADD CONSTRAINT connector_confirm_tokens_preview_markers_check
  CHECK (preview_markers IS NULL OR (tool = 'bulk_insert' AND jsonb_typeof(preview_markers) = 'array'
         AND jsonb_array_length(preview_markers) = row_count AND octet_length(preview_markers::text) <= 1048576));
CREATE UNIQUE INDEX IF NOT EXISTS connector_confirm_tokens_preview_handle_hash_key
  ON public.connector_confirm_tokens (preview_handle_hash) WHERE preview_handle_hash IS NOT NULL;
COMMENT ON COLUMN public.connector_confirm_tokens.preview_handle_hash IS
  '#437 PR D / 065 (§14 ruling 5): sha256 of the onboarding preview id. Onboarding callers page and commit with the preview id; the confirm token never leaves the database.';
COMMENT ON COLUMN public.connector_confirm_tokens.preview_markers IS
  '#437 PR D / 065 (§14 ruling 6): per-row {defaulted, left_blank} markers of a bulk_insert preview, in row order. Not part of the hashed payload.';

-- 3. G1: an onboarding login is live only while its connection is active and its session is
--    active and unexpired. Any other caller (person or farm assistant) gets true. Never raises.
CREATE OR REPLACE FUNCTION public.connector_session_live()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT EXISTS (
           SELECT 1 FROM public.connector_connections c
           WHERE c.bot_user_id = auth.uid() AND c.kind = 'onboarding')
      OR EXISTS (
           SELECT 1 FROM public.connector_connections c
           JOIN public.onboarding_sessions s ON s.connection_id = c.id
           WHERE c.bot_user_id = auth.uid() AND c.kind = 'onboarding' AND c.revoked_at IS NULL
             AND s.status = 'active' AND s.expires_at > now());
$$;
REVOKE ALL ON FUNCTION public.connector_session_live() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_session_live() TO authenticated;

-- 3. connector_can_save: 064 body plus the session check.
CREATE OR REPLACE FUNCTION public.connector_can_save()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_op  uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_bot() THEN
    RETURN false;
  END IF;
  IF NOT public.connector_gate_open() THEN
    RETURN false;
  END IF;
  IF NOT public.connector_session_live() THEN
    RETURN false;
  END IF;
  v_op := public.bot_operation_id();
  IF v_op IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.connector_connections c
    WHERE c.bot_user_id = v_uid
      AND c.operation_id = v_op
      AND c.revoked_at IS NULL
      AND c.access_level = 'can_save');
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.connector_can_save() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_can_save() TO authenticated;

-- 5. Issue a confirm token. DROP the 064 8-argument signature; the new one keeps the same first
--    eight arguments and adds p_source_document and p_preview_markers DEFAULT NULL.
--    An onboarding connection gets {preview_id, token_id, token_hint, expires_at}: the preview id is
--    an opaque gtp_ handle whose hash is stored on the row, token_hint is the preview id's hint, and
--    the confirm token is never returned (§14 ruling 5). Other connections get the 064 reply.
--    Also DROP the D1a 9-argument signature (…, p_source_document text) in case a database ever ran
--    an earlier 065 draft, so exactly one issue signature remains (Design N3 on #671).
DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb);
DROP FUNCTION IF EXISTS public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb, text);
CREATE OR REPLACE FUNCTION public.connector_issue_confirm_token(
  p_preview_call_id uuid, p_tool text, p_target_table text, p_payload_hash text,
  p_read_versions jsonb, p_row_count integer, p_label text, p_payload jsonb,
  p_source_document text DEFAULT NULL, p_preview_markers jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn    public.connector_connections;
  v_token   text;
  v_handle  text;
  v_hint    text;
  v_id      uuid;
  v_expires timestamptz;
  v_source  text := NULLIF(btrim(p_source_document), '');
BEGIN
  v_conn := public.connector_caller();
  IF NOT public.connector_can_save() THEN
    RAISE EXCEPTION 'look-only' USING ERRCODE = '42501';
  END IF;
  IF p_tool = 'bulk_insert' AND v_conn.kind IS DISTINCT FROM 'onboarding' THEN
    RAISE EXCEPTION 'bulk-insert-onboarding-only' USING ERRCODE = '42501';
  END IF;
  IF v_conn.kind = 'onboarding' AND v_source IS NULL THEN
    RAISE EXCEPTION 'source-document-required' USING ERRCODE = '22023';
  END IF;
  IF v_source IS NOT NULL AND char_length(v_source) > 120 THEN
    RAISE EXCEPTION 'source-document-too-long' USING ERRCODE = '22023';
  END IF;
  IF p_preview_markers IS NOT NULL AND (p_tool IS DISTINCT FROM 'bulk_insert'
     OR jsonb_typeof(p_preview_markers) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_preview_markers) IS DISTINCT FROM p_row_count) THEN
    RAISE EXCEPTION 'preview-markers-invalid' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.connector_calls c
    WHERE c.id = p_preview_call_id AND c.connection_id = v_conn.id
      AND c.actor_user_id = auth.uid() AND c.status = 'started') THEN
    RAISE EXCEPTION 'connector_issue_confirm_token: preview call is not open for this assistant' USING ERRCODE = '42501';
  END IF;
  v_token := 'gtc_' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  v_hint := substr(v_token, 5, 8);
  IF v_conn.kind = 'onboarding' THEN
    v_handle := 'gtp_' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
    v_hint := substr(v_handle, 5, 8);
  END IF;
  INSERT INTO public.connector_confirm_tokens (
    operation_id, connection_id, actor_user_id, preview_call_id, tool, target_table, payload_hash,
    token_hash, token_hint, label, row_count, read_versions, payload, source_document, expires_at,
    preview_handle_hash, preview_markers)
  VALUES (
    v_conn.operation_id, v_conn.id, auth.uid(), p_preview_call_id, p_tool, p_target_table, p_payload_hash,
    encode(extensions.digest(v_token, 'sha256'), 'hex'), v_hint, p_label, p_row_count,
    COALESCE(p_read_versions, '{}'::jsonb), p_payload, v_source, now() + interval '10 minutes',
    CASE WHEN v_handle IS NULL THEN NULL ELSE encode(extensions.digest(v_handle, 'sha256'), 'hex') END,
    p_preview_markers)
  RETURNING id, expires_at INTO v_id, v_expires;
  IF v_handle IS NOT NULL THEN
    RETURN jsonb_build_object('preview_id', v_handle, 'token_id', v_id, 'token_hint', v_hint, 'expires_at', v_expires);
  END IF;
  RETURN jsonb_build_object('token', v_token, 'token_id', v_id, 'token_hint', v_hint, 'expires_at', v_expires);
END;
$$;
REVOKE ALL ON FUNCTION public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text, jsonb, text, jsonb) TO authenticated;

-- 5b. Consume a confirm token: the 064 body, except the row is found by the preview id for an
--     onboarding connection and by the token for any other (§14 ruling 5). So an onboarding
--     caller can never commit with a raw token, and a preview id means nothing elsewhere.
CREATE OR REPLACE FUNCTION public.connector_consume_confirm_token(
  p_commit_call_id uuid, p_token text, p_idempotency_key text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
  v_tok  public.connector_confirm_tokens;
  v_hash text;
BEGIN
  v_conn := public.connector_caller();
  IF NOT EXISTS (
    SELECT 1 FROM public.connector_calls c
    WHERE c.id = p_commit_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid()) THEN
    RAISE EXCEPTION 'connector_consume_confirm_token: commit call is not this assistant''s' USING ERRCODE = '42501';
  END IF;

  v_hash := encode(extensions.digest(COALESCE(p_token, ''), 'sha256'), 'hex');
  IF v_conn.kind = 'onboarding' THEN
    SELECT t.* INTO v_tok FROM public.connector_confirm_tokens t
    WHERE t.preview_handle_hash = v_hash
    FOR UPDATE;
  ELSE
    SELECT t.* INTO v_tok FROM public.connector_confirm_tokens t
    WHERE t.token_hash = v_hash AND t.preview_handle_hash IS NULL
    FOR UPDATE;
  END IF;
  IF NOT FOUND OR v_tok.connection_id IS DISTINCT FROM v_conn.id THEN
    RETURN jsonb_build_object('status', 'not_found', 'token_id', NULL, 'tool', NULL, 'target_table', NULL,
                              'payload', NULL, 'payload_hash', NULL, 'read_versions', NULL, 'commit_result', NULL);
  END IF;
  IF v_tok.consumed_at IS NULL AND now() >= v_tok.expires_at THEN
    RETURN jsonb_build_object('status', 'expired', 'token_id', v_tok.id, 'tool', NULL, 'target_table', NULL,
                              'payload', NULL, 'payload_hash', NULL, 'read_versions', NULL, 'commit_result', NULL);
  END IF;

  IF v_tok.consumed_at IS NULL THEN
    UPDATE public.connector_confirm_tokens t
    SET consumed_at = now(), idempotency_key = p_idempotency_key, commit_call_id = p_commit_call_id, commit_status = 'pending'
    WHERE t.id = v_tok.id;
    UPDATE public.connector_calls c
    SET preview_call_id = v_tok.preview_call_id
    WHERE c.id = p_commit_call_id AND c.preview_call_id IS NULL;
    RETURN jsonb_build_object('status', 'ok', 'token_id', v_tok.id, 'tool', v_tok.tool, 'target_table', v_tok.target_table,
                              'payload', v_tok.payload, 'payload_hash', v_tok.payload_hash,
                              'read_versions', v_tok.read_versions, 'commit_result', NULL);
  END IF;

  IF p_idempotency_key IS NOT DISTINCT FROM v_tok.idempotency_key THEN
    IF v_tok.commit_status = 'committed' THEN
      RETURN jsonb_build_object('status', 'replay', 'token_id', v_tok.id, 'tool', v_tok.tool, 'target_table', v_tok.target_table,
                                'payload', v_tok.payload, 'payload_hash', v_tok.payload_hash,
                                'read_versions', v_tok.read_versions, 'commit_result', v_tok.commit_result);
    END IF;
    IF v_tok.commit_status = 'failed'
       OR (v_tok.commit_status = 'pending' AND v_tok.consumed_at < now() - interval '60 seconds') THEN
      UPDATE public.connector_confirm_tokens t
      SET commit_call_id = p_commit_call_id, commit_status = 'pending'
      WHERE t.id = v_tok.id;
      UPDATE public.connector_calls c
      SET preview_call_id = v_tok.preview_call_id
      WHERE c.id = p_commit_call_id AND c.preview_call_id IS NULL;
      RETURN jsonb_build_object('status', 'ok', 'token_id', v_tok.id, 'tool', v_tok.tool, 'target_table', v_tok.target_table,
                                'payload', v_tok.payload, 'payload_hash', v_tok.payload_hash,
                                'read_versions', v_tok.read_versions, 'commit_result', NULL);
    END IF;
  END IF;

  RETURN jsonb_build_object('status', 'used', 'token_id', v_tok.id, 'tool', NULL, 'target_table', NULL,
                            'payload', NULL, 'payload_hash', NULL, 'read_versions', NULL, 'commit_result', NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.connector_consume_confirm_token(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_consume_confirm_token(uuid, text, text) TO authenticated;

-- 6. The pending token bound to this caller's commit call, or NULL. apply_rows is SECURITY INVOKER
--    and cannot read connector_confirm_tokens itself (no SELECT policy), so it asks here.
CREATE OR REPLACE FUNCTION public.connector_commit_token(p_commit_call_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
  v_out  jsonb;
BEGIN
  v_conn := public.connector_caller();
  SELECT jsonb_build_object('tool', t.tool, 'target_table', t.target_table, 'source_document', t.source_document)
    INTO v_out
    FROM public.connector_confirm_tokens t
   WHERE t.commit_call_id = p_commit_call_id
     AND t.connection_id = v_conn.id
     AND t.actor_user_id = auth.uid()
     AND t.commit_status = 'pending'
   ORDER BY t.consumed_at DESC NULLS LAST
   LIMIT 1;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.connector_commit_token(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_commit_token(uuid) TO authenticated;

-- 6b. One page of a stored bulk preview (§13 ruling 4; §14 rulings 5 and 6, D1b). The full resolved
--     rows live in the token's payload (written at preview, applied as-is at commit) and the
--     markers beside it. The caller names the preview by its preview id, never the token. Only the
--     onboarding login that issued it sees it: same connection (so the same farm, session and
--     owner), same actor, tool bulk_insert, unconsumed and unexpired. Anything else is NULL, so a
--     used or expired preview pages nothing. Read-only; 25 rows a page, row numbers 1-based.
CREATE OR REPLACE FUNCTION public.connector_preview_page(p_preview_id text, p_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn  public.connector_connections;
  v_tok   public.connector_confirm_tokens;
  v_size  constant integer := 25;
  v_total integer;
  v_pages integer;
  v_rows  jsonb;
BEGIN
  v_conn := public.connector_caller();
  IF v_conn.kind IS DISTINCT FROM 'onboarding' THEN
    RAISE EXCEPTION 'preview-page-onboarding-only' USING ERRCODE = '42501';
  END IF;
  IF NOT public.connector_session_live() THEN
    RAISE EXCEPTION 'onboarding-session-ended' USING ERRCODE = '42501';
  END IF;
  IF p_page IS NULL OR p_page < 1 OR p_page > 16 THEN
    RAISE EXCEPTION 'preview-page-invalid' USING ERRCODE = '22023';
  END IF;
  SELECT t.* INTO v_tok
    FROM public.connector_confirm_tokens t
   WHERE t.preview_handle_hash = encode(extensions.digest(COALESCE(p_preview_id, ''), 'sha256'), 'hex')
     AND t.connection_id = v_conn.id
     AND t.operation_id = v_conn.operation_id
     AND t.actor_user_id = auth.uid()
     AND t.tool = 'bulk_insert'
     AND t.consumed_at IS NULL
     AND t.expires_at > now()
     AND jsonb_typeof(t.payload -> 'rows') = 'array';
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_total := jsonb_array_length(v_tok.payload -> 'rows');
  v_pages := GREATEST(1, CEIL(v_total::numeric / v_size)::integer);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'row', o.n, 'id', o.r -> 'id', 'after', o.r -> 'after',
           'defaulted', COALESCE(v_tok.preview_markers -> (o.n::integer - 1) -> 'defaulted', '[]'::jsonb),
           'left_blank', COALESCE(v_tok.preview_markers -> (o.n::integer - 1) -> 'left_blank', '[]'::jsonb)) ORDER BY o.n), '[]'::jsonb)
    INTO v_rows
    FROM jsonb_array_elements(v_tok.payload -> 'rows') WITH ORDINALITY AS o(r, n)
   WHERE o.n > (p_page - 1) * v_size AND o.n <= p_page * v_size;
  RETURN jsonb_build_object(
    'label', v_tok.label, 'table', v_tok.target_table, 'source_document', v_tok.source_document,
    'row_count', v_total, 'page', p_page, 'page_size', v_size, 'total_pages', v_pages,
    'rows', v_rows, 'token_hint', v_tok.token_hint, 'expires_at', v_tok.expires_at);
END;
$$;
REVOKE ALL ON FUNCTION public.connector_preview_page(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_preview_page(text, integer) TO authenticated;

-- 6c. Audit action for a session extension (§3.3, T8). The 064 list plus 'onboarding_extended'.
ALTER TABLE public.connector_audit_events
  DROP CONSTRAINT IF EXISTS connector_audit_events_action_check;
ALTER TABLE public.connector_audit_events
  ADD CONSTRAINT connector_audit_events_action_check
  CHECK (action IN (
    'provision','reuse','approve','approve_failed','refused','disconnect','auth_revoked',
    'owner_left','member_removed','onboarding_start','onboarding_end','onboarding_expired',
    'access_changed','assignee_left','onboarding_extended'));

-- 7. Log before/after rows: 064 body, plus the bulk_insert cap and the token's source document.
CREATE OR REPLACE FUNCTION public.connector_log_writes(p_call_id uuid, p_rows jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn  public.connector_connections;
  v_call  public.connector_calls;
  v_count integer;
  v_key   text;
  v_tok   jsonb;
  v_cap   integer := 200;
BEGIN
  v_conn := public.connector_caller();
  SELECT c.* INTO v_call FROM public.connector_calls c
  WHERE c.id = p_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid()
    AND c.tool IN ('commit','undo','bulk_insert') AND c.created_at > now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector_log_writes: call is not open for this assistant' USING ERRCODE = '42501';
  END IF;
  v_tok := public.connector_commit_token(p_call_id);
  IF v_call.tool = 'bulk_insert' OR (v_tok ->> 'tool') = 'bulk_insert' THEN
    v_cap := 400;
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > v_cap THEN
    RAISE EXCEPTION 'connector_log_writes: rows must be an array of at most % entries', v_cap USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.connector_writes (
    call_id, operation_id, connection_id, onboarding_session_id, source_document, entity, row_id, op, "before", "after")
  SELECT v_call.id, v_call.operation_id, v_call.connection_id, v_call.onboarding_session_id,
         CASE WHEN v_tok IS NULL THEN r ->> 'source_document' ELSE v_tok ->> 'source_document' END, r ->> 'entity', (r ->> 'row_id')::uuid, r ->> 'op',
         NULLIF(r -> 'before', 'null'::jsonb), r -> 'after'
  FROM jsonb_array_elements(p_rows) r;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_call.workflow_key IS NULL THEN
    SELECT CASE
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_rows) r
        WHERE r ->> 'entity' = 'event_paddock_windows' AND r ->> 'op' IN ('create','update'))
        THEN 'move_close'
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_rows) r
        WHERE r ->> 'entity' = 'event_feed_checks' AND r ->> 'op' = 'create')
        THEN 'feed_check'
      WHEN EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_rows) r
        WHERE r ->> 'entity' = 'event_feed_entries' AND r ->> 'op' = 'create')
        THEN 'delivery'
      ELSE NULL
    END INTO v_key;
    IF v_key IS NOT NULL THEN
      UPDATE public.connector_calls c SET workflow_key = v_key
      WHERE c.id = v_call.id AND c.workflow_key IS NULL;
    END IF;
  END IF;

  RETURN v_count;
END;
$$;

-- 5. Atomic apply (G4). SECURITY INVOKER so every RLS policy, the connector gate and every
--    table trigger apply to the bot exactly as for a direct write. No delete operation (Dl=A).
-- 8. Atomic apply: 064 body, plus op 'bulk_insert' (set-based, 1..400, token-bound).
CREATE OR REPLACE FUNCTION public.connector_apply_rows(
  p_commit_call_id uuid, p_op text, p_table text, p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v_denied constant text[] := ARRAY[
    'operations', 'operation_members', 'user_preferences', 'release_notes',
    'connector_connections', 'connector_audit_events', 'connector_confirm_tokens',
    'connector_calls', 'connector_writes', 'connector_gaps', 'connector_weekly_summaries',
    'connector_capture_optins', 'connector_capture_optin_log', 'connector_reviewers',
    'onboarding_sessions',
    'assistant_billing_policies', 'assistant_billing_reservations', 'assistant_billing_settlements',
    'assistant_billing_usage', 'assistant_conversations', 'assistant_execution_results',
    'assistant_field_mappings', 'assistant_proposal_revisions', 'assistant_proposals',
    'assistant_restore_fences', 'assistant_review_cards', 'assistant_review_confirmations',
    'assistant_session_checkpoints', 'assistant_session_locks', 'assistant_testing_audio',
    'assistant_testing_consents', 'assistant_transcript_turns', 'app_logs'
  ];
  v_op_id   uuid;
  v_reg     regclass;
  v_table   text;
  v_n       integer;
  v_i       integer;
  v_row     jsonb;
  v_id      uuid;
  v_before  jsonb;
  v_after   jsonb;
  v_locked  jsonb;
  v_ids     uuid[] := ARRAY[]::uuid[];
  v_log     jsonb := '[]'::jsonb;
  v_cols    text[];
  v_set     text;
  v_changed text[];
  v_col     text;
  v_log_op  text;
  v_ins     text;
  v_sel     text;
  v_touched integer;
  v_cap     integer := 200;
  v_tok     jsonb;
  v_keys    text;
  v_first   text;
  v_afters  jsonb;
  v_state   text;
  v_msg     text;
  v_bad     integer;
BEGIN
  IF NOT public.connector_can_save() THEN
    RAISE EXCEPTION 'look-only' USING ERRCODE = '42501';
  END IF;
  IF public.connector_restore_in_progress() THEN
    RAISE EXCEPTION 'restore-in-progress' USING ERRCODE = 'P0001';
  END IF;
  IF p_op IS NULL OR p_op NOT IN ('insert', 'update', 'archive', 'bulk_insert') THEN
    RAISE EXCEPTION 'connector_apply_rows: op must be insert, update, archive or bulk_insert' USING ERRCODE = '22023';
  END IF;
  IF p_table IS NULL OR p_table !~ '^[a-z][a-z0-9_]*$' OR p_table = ANY (v_denied) THEN
    RAISE EXCEPTION 'connector_apply_rows: table is not allowed' USING ERRCODE = '42501';
  END IF;
  v_reg := to_regclass(format('public.%I', p_table));
  IF v_reg IS NULL OR NOT EXISTS (
       SELECT 1 FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.oid = v_reg AND n.nspname = 'public' AND c.relkind = 'r') THEN
    RAISE EXCEPTION 'connector_apply_rows: table is not allowed' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_attribute a
       WHERE a.attrelid = v_reg AND a.attname = 'operation_id' AND a.attnum > 0 AND NOT a.attisdropped) THEN
    RAISE EXCEPTION 'connector_apply_rows: table is not allowed' USING ERRCODE = '42501';
  END IF;
  v_table := p_table;
  -- 065: the 400-row cap belongs to bulk_insert only, and only with its pending token.
  IF p_op = 'bulk_insert' THEN
    v_tok := public.connector_commit_token(p_commit_call_id);
    IF (v_tok ->> 'tool') IS DISTINCT FROM 'bulk_insert' OR (v_tok ->> 'target_table') IS DISTINCT FROM p_table THEN
      RAISE EXCEPTION 'connector_apply_rows: bulk_insert needs its pending bulk_insert token' USING ERRCODE = '42501';
    END IF;
    v_cap := 400;
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array'
     OR jsonb_array_length(p_rows) < 1 OR jsonb_array_length(p_rows) > v_cap THEN
    RAISE EXCEPTION 'connector_apply_rows: rows must be an array of 1 to % entries', v_cap USING ERRCODE = '22023';
  END IF;
  v_op_id := public.bot_operation_id();
  IF v_op_id IS NULL THEN
    RAISE EXCEPTION 'one-farm-per-account' USING ERRCODE = '42501';
  END IF;

  v_n := jsonb_array_length(p_rows);

  -- 065 bulk_insert: validate every row first (row numbers are 1-based), then one multi-row
  -- INSERT. Same transaction, same RLS, policies and triggers as a direct insert.
  IF p_op = 'bulk_insert' THEN
    FOR v_i IN 0 .. v_n - 1 LOOP
      v_row := p_rows -> v_i;
      v_after := v_row -> 'after';
      IF v_after IS NULL OR jsonb_typeof(v_after) <> 'object' THEN
        RAISE EXCEPTION 'connector-bulk-row %: needs an after object', v_i + 1 USING ERRCODE = '22023';
      END IF;
      IF NULLIF(v_row -> 'before', 'null'::jsonb) IS NOT NULL THEN
        RAISE EXCEPTION 'connector-bulk-row %: bulk_insert rows have no before', v_i + 1 USING ERRCODE = '22023';
      END IF;
      v_keys := COALESCE(v_row ->> 'id', v_after ->> 'id');
      IF v_keys IS NULL OR v_keys !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'connector-bulk-row %: needs a UUID id', v_i + 1 USING ERRCODE = '22023';
      END IF;
      IF (v_after ->> 'id') IS NOT NULL AND (v_after ->> 'id') IS DISTINCT FROM v_keys THEN
        RAISE EXCEPTION 'connector-bulk-row %: id does not match', v_i + 1 USING ERRCODE = '22023';
      END IF;
      IF v_after ? 'operation_id'
         AND (v_after ->> 'operation_id') IS DISTINCT FROM v_op_id::text THEN
        RAISE EXCEPTION 'connector-bulk-row %: operation_id is not this farm''s', v_i + 1 USING ERRCODE = '42501';
      END IF;
      SELECT string_agg(k, ',' ORDER BY k) INTO v_keys
        FROM jsonb_object_keys(v_after || jsonb_build_object('operation_id', v_op_id, 'id', v_keys)) k;
      IF v_i = 0 THEN
        v_first := v_keys;
      ELSIF v_keys IS DISTINCT FROM v_first THEN
        RAISE EXCEPTION 'connector-bulk-row %: has different columns from row 1', v_i + 1 USING ERRCODE = '22023';
      END IF;
    END LOOP;

    SELECT jsonb_agg((e.r -> 'after') || jsonb_build_object(
             'operation_id', v_op_id, 'id', COALESCE(e.r ->> 'id', e.r -> 'after' ->> 'id')) ORDER BY e.n)
      INTO v_afters
      FROM jsonb_array_elements(p_rows) WITH ORDINALITY e(r, n);

    SELECT COALESCE(array_agg(k ORDER BY k), ARRAY[]::text[])
      INTO v_cols
      FROM jsonb_object_keys(v_afters -> 0) k
     WHERE EXISTS (
       SELECT 1 FROM pg_attribute a
       WHERE a.attrelid = v_reg AND a.attname = k AND a.attnum > 0 AND NOT a.attisdropped);
    SELECT string_agg(format('%I', c), ', '), string_agg(format('r.%I', c), ', ')
      INTO v_ins, v_sel
      FROM unnest(v_cols) c;

    BEGIN
      EXECUTE format(
        'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_recordset(NULL::public.%I, $1) r',
        v_table, v_ins, v_sel, v_table)
        USING v_afters;
      GET DIAGNOSTICS v_touched = ROW_COUNT;
    EXCEPTION WHEN OTHERS THEN
      -- The batch was refused and rolled back. Find the first row the database refuses on its
      -- own (in order, so a duplicate inside the batch names the later row), then fail the
      -- whole call. QUERY_CANCELED (statement_timeout) is not caught by OTHERS.
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      v_bad := NULL;
      FOR v_i IN 0 .. v_n - 1 LOOP
        BEGIN
          EXECUTE format(
            'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) r',
            v_table, v_ins, v_sel, v_table)
            USING v_afters -> v_i;
        EXCEPTION WHEN OTHERS THEN
          GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
          v_bad := v_i + 1;
          EXIT;
        END;
      END LOOP;
      IF v_bad IS NULL THEN
        RAISE EXCEPTION 'connector-bulk-failed: %', v_msg USING ERRCODE = v_state;
      END IF;
      RAISE EXCEPTION 'connector-bulk-row %: %', v_bad, v_msg USING ERRCODE = v_state;
    END;
    IF v_touched IS DISTINCT FROM v_n THEN
      RAISE EXCEPTION 'connector-bulk-failed: inserted % of % rows', v_touched, v_n USING ERRCODE = 'P0001';
    END IF;

    SELECT jsonb_agg(jsonb_build_object(
             'entity', v_table, 'row_id', (x.a ->> 'id')::uuid, 'op', 'create', 'before', NULL, 'after', x.a)
             ORDER BY x.n),
           array_agg((x.a ->> 'id')::uuid ORDER BY x.n)
      INTO v_log, v_ids
      FROM jsonb_array_elements(v_afters) WITH ORDINALITY x(a, n);
    PERFORM public.connector_log_writes(p_commit_call_id, v_log);
    RETURN jsonb_build_object('row_count', v_n, 'ids', to_jsonb(v_ids));
  END IF;

  FOR v_i IN 0 .. v_n - 1 LOOP
    v_row := p_rows -> v_i;
    v_id := COALESCE((v_row ->> 'id')::uuid, (v_row -> 'after' ->> 'id')::uuid);
    v_before := NULLIF(v_row -> 'before', 'null'::jsonb);
    v_after := v_row -> 'after';
    IF v_after IS NULL OR jsonb_typeof(v_after) <> 'object' THEN
      RAISE EXCEPTION 'connector_apply_rows: each row needs an after object' USING ERRCODE = '22023';
    END IF;
    IF v_after ? 'operation_id'
       AND (v_after ->> 'operation_id') IS DISTINCT FROM v_op_id::text THEN
      RAISE EXCEPTION 'connector_apply_rows: operation_id is not this farm''s' USING ERRCODE = '42501';
    END IF;
    v_after := v_after || jsonb_build_object('operation_id', v_op_id);
    IF v_id IS NOT NULL THEN
      v_after := v_after || jsonb_build_object('id', v_id);
    END IF;

    SELECT COALESCE(array_agg(k), ARRAY[]::text[])
      INTO v_cols
      FROM jsonb_object_keys(v_after) k
     WHERE EXISTS (
       SELECT 1 FROM pg_attribute a
       WHERE a.attrelid = v_reg AND a.attname = k AND a.attnum > 0 AND NOT a.attisdropped);

    IF p_op = 'insert' THEN
      IF v_cols IS NULL OR array_length(v_cols, 1) IS NULL THEN
        RAISE EXCEPTION 'connector_apply_rows: insert row has no columns' USING ERRCODE = '22023';
      END IF;
      SELECT string_agg(format('%I', c), ', '), string_agg(format('r.%I', c), ', ')
        INTO v_ins, v_sel
        FROM unnest(v_cols) c;
      EXECUTE format(
        'INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1) r RETURNING id',
        v_table, v_ins, v_sel, v_table)
        USING v_after INTO v_id;
      v_log_op := 'create';
      v_log := v_log || jsonb_build_array(jsonb_build_object(
        'entity', v_table, 'row_id', v_id, 'op', v_log_op, 'before', NULL, 'after', v_after));
      v_ids := array_append(v_ids, v_id);
    ELSE
      IF v_id IS NULL THEN
        RAISE EXCEPTION 'connector_apply_rows: update and archive need a row id' USING ERRCODE = '22023';
      END IF;
      IF v_before IS NULL OR jsonb_typeof(v_before) <> 'object' THEN
        RAISE EXCEPTION 'connector_apply_rows: update and archive need a before object' USING ERRCODE = '22023';
      END IF;
      EXECUTE format(
        'SELECT to_jsonb(t) FROM public.%I t WHERE t.id = $1 FOR UPDATE',
        v_table)
        USING v_id INTO v_locked;
      IF v_locked IS NULL THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END IF;
      IF (v_locked ->> 'operation_id') IS DISTINCT FROM v_op_id::text THEN
        RAISE EXCEPTION 'connector_apply_rows: operation_id is not this farm''s' USING ERRCODE = '42501';
      END IF;
      -- Per-key compare (not jsonb @>, which is a subset test and misses
      -- extra keys inside jsonb columns such as locations.geojson).
      -- Only keys present in the preview snapshot are compared, so columns
      -- the preview did not load do not false-conflict with to_jsonb(row).
      IF EXISTS (
        SELECT 1
          FROM jsonb_object_keys(v_before) k
         WHERE (v_locked -> k) IS DISTINCT FROM (v_before -> k)
      ) THEN
        RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
      END IF;

      v_changed := ARRAY[]::text[];
      FOR v_col IN SELECT key FROM jsonb_each(v_after) LOOP
        IF v_col IN ('id', 'operation_id') THEN
          CONTINUE;
        END IF;
        IF NOT EXISTS (
             SELECT 1 FROM pg_attribute a
             WHERE a.attrelid = v_reg AND a.attname = v_col AND a.attnum > 0 AND NOT a.attisdropped) THEN
          RAISE EXCEPTION 'connector_apply_rows: column is not allowed' USING ERRCODE = '42501';
        END IF;
        IF (v_after -> v_col) IS DISTINCT FROM (v_locked -> v_col) THEN
          v_changed := array_append(v_changed, v_col);
        END IF;
      END LOOP;

      IF p_op = 'archive' THEN
        FOREACH v_col IN ARRAY COALESCE(v_changed, ARRAY[]::text[]) LOOP
          IF v_col NOT IN ('archived', 'archived_at', 'deleted_at', 'updated_at') THEN
            RAISE EXCEPTION 'connector_apply_rows: archive may only change archive columns' USING ERRCODE = '22023';
          END IF;
        END LOOP;
        v_log_op := 'archive';
      ELSE
        v_log_op := 'update';
      END IF;

      IF v_changed IS NOT NULL AND array_length(v_changed, 1) IS NOT NULL THEN
        SELECT string_agg(format('%I = r.%I', c, c), ', ') INTO v_set FROM unnest(v_changed) c;
        EXECUTE format(
          'UPDATE public.%I t SET %s FROM jsonb_populate_record(NULL::public.%I, $1) r WHERE t.id = $2 AND t.operation_id = $3',
          v_table, v_set, v_table)
          USING v_after, v_id, v_op_id;
        GET DIAGNOSTICS v_touched = ROW_COUNT;
        IF v_touched = 0 THEN
          RAISE EXCEPTION 'connector-conflict' USING ERRCODE = 'P0001';
        END IF;
      END IF;
      v_log := v_log || jsonb_build_array(jsonb_build_object(
        'entity', v_table, 'row_id', v_id, 'op', v_log_op, 'before', v_before, 'after', v_after));
      v_ids := array_append(v_ids, v_id);
    END IF;
  END LOOP;

  PERFORM public.connector_log_writes(p_commit_call_id, v_log);
  RETURN jsonb_build_object('row_count', coalesce(array_length(v_ids, 1), 0), 'ids', to_jsonb(v_ids));
END;
$$;
REVOKE ALL ON FUNCTION public.connector_apply_rows(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_apply_rows(uuid, text, text, jsonb) TO authenticated;

-- 4. G1: CONNECTOR ONBOARDING LIVE restrictive policy on every public base table. People and
--    farm assistants are unaffected (connector_session_live() is true for them). An onboarding
--    login past expires_at, or whose session ended, reads and writes nothing even before the daily
--    sweep runs. A later migration that adds a public table must add this policy too.
-- >>> CONNECTOR ONBOARDING LIVE >>>
DO $live$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_onboarding_live ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY connector_onboarding_live ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live())) '
      'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_session_live()))', t);
  END LOOP;
END
$live$;
-- <<< END CONNECTOR ONBOARDING LIVE <<<

-- 9. G5 transcripts. The onboarding chat (§9: owner-only) is stored in the existing transcript
--    tables with the session it belongs to. Existing rows keep session_id NULL and their access.
ALTER TABLE public.assistant_conversations
  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES public.onboarding_sessions(id);
CREATE INDEX IF NOT EXISTS assistant_conversations_session_id_idx
  ON public.assistant_conversations (session_id) WHERE session_id IS NOT NULL;
COMMENT ON COLUMN public.assistant_conversations.session_id IS
  '#437 PR D / 065: the onboarding session this conversation belongs to. Non-null rows and their turns are owner-only (read, insert, update, delete) and are excluded from backup, export, restore and the demo clone.';

-- True when the conversation belongs to an onboarding session. SECURITY DEFINER so a member who
-- cannot see the conversation row still gets the right answer for its turns.
CREATE OR REPLACE FUNCTION public.assistant_conversation_is_onboarding(p_operation_id uuid, p_conversation_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assistant_conversations c
    WHERE c.operation_id = p_operation_id AND c.id = p_conversation_id AND c.session_id IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.assistant_conversation_is_onboarding(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_conversation_is_onboarding(uuid, uuid) TO authenticated;

-- Restrictive owner-only policies (§13 ruling 2): read, insert, update and delete. A non-owner
-- member can neither see a session conversation nor create one, move a conversation into a
-- session, or add, change or delete its turns. session_id IS NULL rows keep their 040 access.
DROP POLICY IF EXISTS assistant_conversations_onboarding_owner_select ON public.assistant_conversations;
CREATE POLICY assistant_conversations_onboarding_owner_select ON public.assistant_conversations
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (session_id IS NULL OR public.is_operation_owner(operation_id));
DROP POLICY IF EXISTS assistant_conversations_onboarding_owner_insert ON public.assistant_conversations;
CREATE POLICY assistant_conversations_onboarding_owner_insert ON public.assistant_conversations
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (session_id IS NULL OR public.is_operation_owner(operation_id));
DROP POLICY IF EXISTS assistant_conversations_onboarding_owner_update ON public.assistant_conversations;
CREATE POLICY assistant_conversations_onboarding_owner_update ON public.assistant_conversations
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (session_id IS NULL OR public.is_operation_owner(operation_id))
  WITH CHECK (session_id IS NULL OR public.is_operation_owner(operation_id));
DROP POLICY IF EXISTS assistant_conversations_onboarding_owner_delete ON public.assistant_conversations;
CREATE POLICY assistant_conversations_onboarding_owner_delete ON public.assistant_conversations
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (session_id IS NULL OR public.is_operation_owner(operation_id));
DROP POLICY IF EXISTS assistant_transcript_turns_onboarding_owner_select ON public.assistant_transcript_turns;
CREATE POLICY assistant_transcript_turns_onboarding_owner_select ON public.assistant_transcript_turns
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT public.assistant_conversation_is_onboarding(operation_id, conversation_id)
         OR public.is_operation_owner(operation_id));
DROP POLICY IF EXISTS assistant_transcript_turns_onboarding_owner_insert ON public.assistant_transcript_turns;
CREATE POLICY assistant_transcript_turns_onboarding_owner_insert ON public.assistant_transcript_turns
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (NOT public.assistant_conversation_is_onboarding(operation_id, conversation_id)
              OR public.is_operation_owner(operation_id));
DROP POLICY IF EXISTS assistant_transcript_turns_onboarding_owner_update ON public.assistant_transcript_turns;
CREATE POLICY assistant_transcript_turns_onboarding_owner_update ON public.assistant_transcript_turns
  AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (NOT public.assistant_conversation_is_onboarding(operation_id, conversation_id)
         OR public.is_operation_owner(operation_id))
  WITH CHECK (NOT public.assistant_conversation_is_onboarding(operation_id, conversation_id)
              OR public.is_operation_owner(operation_id));
DROP POLICY IF EXISTS assistant_transcript_turns_onboarding_owner_delete ON public.assistant_transcript_turns;
CREATE POLICY assistant_transcript_turns_onboarding_owner_delete ON public.assistant_transcript_turns
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (NOT public.assistant_conversation_is_onboarding(operation_id, conversation_id)
         OR public.is_operation_owner(operation_id));

-- 11a. Entry-assistant reserve: the 040 body plus two changes (§15 ruling 1a). It refuses purpose
--      'onboarding' (that goes through 11b only), and its rate, monthly and audio counts skip
--      onboarding rows, so onboarding never counts against the entry assistant's caps (T31).
CREATE OR REPLACE FUNCTION public.assistant_billing_reserve(p_operation uuid, p_purpose text, p_request text, p_kind text)
RETURNS SETOF public.assistant_billing_reservations LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE policy assistant_billing_policies; existing assistant_billing_reservations;
  monthly_start timestamptz; used_requests bigint; used_audio numeric; rate_count bigint;
BEGIN
  PERFORM public.assistant_assert_restore_unfenced(p_operation);
  IF p_purpose = 'onboarding' THEN RAISE EXCEPTION 'billing-purpose-reserved'; END IF;
  INSERT INTO assistant_billing_policies (operation_id, billing_timezone) SELECT id, timezone FROM operations WHERE id = p_operation ON CONFLICT (operation_id) DO NOTHING;
  SELECT * INTO policy FROM assistant_billing_policies WHERE operation_id = p_operation FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'billing-policy-required'; END IF;
  SELECT * INTO existing FROM assistant_billing_reservations WHERE operation_id = p_operation AND request_ref = p_request;
  -- A replayed reservation is not a second grant of provider access.
  IF FOUND THEN
    IF p_kind = 'settlement' AND existing.kind = 'settlement' AND existing.purpose = p_purpose THEN RETURN NEXT existing; RETURN; END IF;
    RAISE EXCEPTION 'billing-request-already-reserved';
  END IF;
  IF p_kind NOT IN ('request','settlement') THEN RAISE EXCEPTION 'invalid-reservation-kind'; END IF;
  IF p_kind = 'request' THEN
    IF policy.billing_timezone IS NULL THEN RAISE EXCEPTION 'billing-calendar-timezone-required'; END IF;
    monthly_start := date_trunc('month', now() AT TIME ZONE policy.billing_timezone) AT TIME ZONE policy.billing_timezone;
    -- Unknown provider usage does not block new requests (040 comment holds). Onboarding rows
    -- (purpose 'onboarding') are left out of every entry count.
    SELECT count(*) INTO rate_count FROM assistant_billing_reservations WHERE operation_id = p_operation
      AND kind = 'request' AND purpose <> 'onboarding' AND created_at > now() - make_interval(secs => policy.rate_window_seconds);
    SELECT coalesce(sum(greatest(CASE WHEN r.kind = 'request' THEN 1 ELSE 0 END, coalesce(u.request_count, 0))),0) INTO used_requests
      FROM assistant_billing_reservations r LEFT JOIN assistant_billing_usage u ON u.operation_id = r.operation_id AND u.lease = r.lease
      WHERE r.operation_id = p_operation AND r.purpose <> 'onboarding' AND r.created_at >= monthly_start;
    SELECT coalesce(sum(audio_minutes),0) INTO used_audio FROM assistant_billing_usage
      WHERE operation_id = p_operation AND purpose <> 'onboarding' AND created_at >= monthly_start;
    IF rate_count >= policy.rate_requests OR used_requests >= policy.monthly_requests OR used_audio >= policy.monthly_audio_minutes
    THEN RAISE EXCEPTION 'billing-cap-reached'; END IF;
  END IF;
  RETURN QUERY INSERT INTO assistant_billing_reservations (operation_id,purpose,request_ref,kind,routing)
    VALUES (p_operation,p_purpose,p_request,p_kind,'shared') RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.assistant_billing_reserve(uuid,text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_billing_reserve(uuid,text,text,text) TO service_role;

-- 11b. Onboarding reserve, one per farmer turn (§15 ruling 1b, 2b). Values come from the function's
--      GTHO_ONBOARDING_LIMITS secret; the database only enforces them. Serializes with 11a on the
--      same per-farm policy row lock.
CREATE OR REPLACE FUNCTION public.assistant_onboarding_reserve(p_operation uuid, p_session uuid, p_request text,
  p_rate_requests integer, p_rate_window_seconds integer, p_session_requests integer)
RETURNS SETOF public.assistant_billing_reservations LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE policy assistant_billing_policies; session_row onboarding_sessions; rate_count bigint; used_session bigint;
BEGIN
  PERFORM public.assistant_assert_restore_unfenced(p_operation);
  IF p_rate_requests IS NULL OR p_rate_requests <= 0 OR p_rate_window_seconds IS NULL OR p_rate_window_seconds <= 0
     OR p_session_requests IS NULL OR p_session_requests <= 0 THEN
    RAISE EXCEPTION 'invalid-onboarding-limits';
  END IF;
  INSERT INTO assistant_billing_policies (operation_id, billing_timezone) SELECT id, timezone FROM operations WHERE id = p_operation ON CONFLICT (operation_id) DO NOTHING;
  SELECT * INTO policy FROM assistant_billing_policies WHERE operation_id = p_operation FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'billing-policy-required'; END IF;
  SELECT * INTO session_row FROM onboarding_sessions
    WHERE id = p_session AND operation_id = p_operation AND status = 'active' AND expires_at > now();
  IF NOT FOUND THEN RAISE EXCEPTION 'onboarding-session-not-live'; END IF;
  IF EXISTS (SELECT 1 FROM assistant_billing_reservations WHERE operation_id = p_operation AND request_ref = p_request) THEN
    RAISE EXCEPTION 'billing-request-already-reserved';
  END IF;
  SELECT count(*) INTO rate_count FROM assistant_billing_reservations WHERE operation_id = p_operation
    AND kind = 'request' AND purpose = 'onboarding' AND created_at > now() - make_interval(secs => p_rate_window_seconds);
  IF rate_count >= p_rate_requests THEN RAISE EXCEPTION 'onboarding-cap-reached' USING DETAIL = 'rate'; END IF;
  SELECT coalesce(sum(greatest(1, coalesce(u.request_count, 0))), 0) INTO used_session
    FROM assistant_billing_reservations r LEFT JOIN assistant_billing_usage u ON u.operation_id = r.operation_id AND u.lease = r.lease
    WHERE r.operation_id = p_operation AND r.purpose = 'onboarding' AND r.created_at >= session_row.started_at;
  IF used_session >= p_session_requests THEN RAISE EXCEPTION 'onboarding-cap-reached' USING DETAIL = 'session'; END IF;
  RETURN QUERY INSERT INTO assistant_billing_reservations (operation_id,purpose,request_ref,kind,routing)
    VALUES (p_operation,'onboarding',p_request,'request','shared') RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.assistant_onboarding_reserve(uuid,uuid,text,integer,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_onboarding_reserve(uuid,uuid,text,integer,integer,integer) TO service_role;

-- 11c. GTHO-wide onboarding requests this calendar month in p_timezone (§15 ruling 1c). Start
--      compares it with the secret's monthlyRequestStop; a soft gate on NEW sessions only.
CREATE OR REPLACE FUNCTION public.assistant_onboarding_month_requests(p_timezone text)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE month_start timestamptz; used bigint;
BEGIN
  month_start := date_trunc('month', now() AT TIME ZONE p_timezone) AT TIME ZONE p_timezone;
  SELECT coalesce(sum(greatest(1, coalesce(u.request_count, 0))), 0) INTO used
    FROM assistant_billing_reservations r LEFT JOIN assistant_billing_usage u ON u.operation_id = r.operation_id AND u.lease = r.lease
    WHERE r.purpose = 'onboarding' AND r.created_at >= month_start;
  RETURN used;
END;
$$;
REVOKE ALL ON FUNCTION public.assistant_onboarding_month_requests(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assistant_onboarding_month_requests(text) TO service_role;

-- 11d. The monthly count reads onboarding rows only.
CREATE INDEX IF NOT EXISTS assistant_billing_reservations_onboarding_idx
  ON public.assistant_billing_reservations (created_at) WHERE purpose = 'onboarding';

-- 10. Stamp.
UPDATE public.operations SET schema_version = 65 WHERE schema_version < 65;

COMMIT;
