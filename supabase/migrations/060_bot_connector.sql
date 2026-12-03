-- WRITTEN ONLY / NOT APPLIED. Apply gate: Design PASS plus one verified backup, with no
-- Tim card (t1928u). Never run this from a build session; prod v2 is SELECT-only for GTHO Build.
-- Held release (057 pattern): HELD_SCHEMA_VERSIONS = [60], the compiled ceiling stays 59.
-- 058 stays an empty reserved slot.
-- Rollback SQL is tests/sql/060-bot-connector-rollback.sql (brief §12.6); it is not a migration
-- file, and it is lossless only while no bot row and no connection row exist.
-- Migration 060: the `bot` role, is_bot() and the one-farm pin, bot guards on existing objects,
-- the 11 connector/onboarding tables, the capture and confirm-token RPCs, the reviewer read and
-- the retention sweep (#437 PR A, P1b #552). Nothing here creates a bot, a gate key, a reviewer,
-- a cron job or an OAuth setting (brief §13).
-- Locked scope: session_briefs/BOT_CONNECTOR_060_2026-12-03.md §3–§9.
-- §14 defaults built (open with Tim): Q-T1 A (operations read-only for bots),
-- Q-T2 A (assistant_* and app_logs excluded), Q-T3 A (no member names in the begin_call
-- reply), Q-T4 (7 days is the P6a start-function default; this file only keeps the 30-day CHECK).
--
-- CONNECTOR GATE: the blocks fenced by the CONNECTOR GATE start/end marker lines (§1 schema
-- and key table, §4 connector_gate_open(), the one gate check in connector_caller(), the §7
-- connector_gate policy loop, and the §9 grant on connector_gate_open) are a Design addition
-- pending Tim's ack. They are self-contained: deleting every such block leaves the rest of 060 valid.
BEGIN;

-- ============================================================================================
-- 1. The private schema and gate (brief §4)
-- ============================================================================================
-- >>> CONNECTOR GATE (separable; pending Tim's ack) >>>
CREATE SCHEMA IF NOT EXISTS connector_private;
REVOKE ALL ON SCHEMA connector_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS connector_private.gate_keys (
  key_hash   text PRIMARY KEY CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  label      text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
REVOKE ALL ON TABLE connector_private.gate_keys FROM PUBLIC, anon, authenticated;
-- <<< END CONNECTOR GATE <<<

-- ============================================================================================
-- 2. Role CHECK, shape CHECK and unique index (brief §3.1)
-- ============================================================================================
ALTER TABLE public.operation_members DROP CONSTRAINT IF EXISTS operation_members_role_check;
ALTER TABLE public.operation_members ADD CONSTRAINT operation_members_role_check
  CHECK (role IN ('owner','admin','team_member','bot'));

ALTER TABLE public.operation_members DROP CONSTRAINT IF EXISTS operation_members_bot_shape;
ALTER TABLE public.operation_members ADD CONSTRAINT operation_members_bot_shape
  CHECK (role <> 'bot' OR (user_id IS NOT NULL AND accepted_at IS NOT NULL AND invite_token IS NULL AND is_dev = false));

CREATE UNIQUE INDEX IF NOT EXISTS operation_members_bot_user_unique
  ON public.operation_members (user_id) WHERE role = 'bot';

-- ============================================================================================
-- 3. Tables, in FK order (brief §6). Not in BACKUP_TABLES, not in the client sync registry.
-- ============================================================================================

-- 6.1 One row per bot login, ever. No FK on operation_id / bot_user_id (the audit outlives both).
CREATE TABLE IF NOT EXISTS public.connector_connections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id    uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('farm_assistant','onboarding')),
  bot_user_id     uuid NOT NULL,
  oauth_client_id text NOT NULL,
  client          text NOT NULL CHECK (client IN ('grok_bot','gtho_hosted','other')),
  label           text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 60),
  created_by      uuid NOT NULL,
  last_used_at    timestamptz,
  revoked_at      timestamptz,
  revoked_by      uuid,
  revoke_reason   text CHECK (revoke_reason IN ('disconnect','owner_left','member_removed','onboarding_ended','onboarding_expired')),
  auth_revoked_at timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT connector_connections_revoked_pair_check CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
  CONSTRAINT connector_connections_auth_revoked_check CHECK (auth_revoked_at IS NULL OR revoked_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS connector_connections_operation_id_idx ON public.connector_connections (operation_id);
CREATE UNIQUE INDEX IF NOT EXISTS connector_connections_farm_assistant_unique
  ON public.connector_connections (operation_id) WHERE kind = 'farm_assistant' AND revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS connector_connections_onboarding_unique
  ON public.connector_connections (operation_id) WHERE kind = 'onboarding' AND revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS connector_connections_bot_user_active_unique
  ON public.connector_connections (bot_user_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS connector_connections_label_unique
  ON public.connector_connections (operation_id, lower(btrim(label))) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS connector_connections_bot_user_id_idx ON public.connector_connections (bot_user_id);
ALTER TABLE public.connector_connections ENABLE ROW LEVEL SECURITY;

-- 6.2 Provisioning and lifecycle audit; insert-only (triggers in section 6).
CREATE TABLE IF NOT EXISTS public.connector_audit_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id    uuid NOT NULL,
  connection_id   uuid REFERENCES public.connector_connections(id),
  actor_user_id   uuid,
  action          text NOT NULL CHECK (action IN ('provision','reuse','approve','approve_failed','refused','disconnect','auth_revoked','owner_left','member_removed','onboarding_start','onboarding_end','onboarding_expired')),
  client          text CHECK (client IN ('grok_bot','gtho_hosted','other')),
  oauth_client_id text,
  detail          jsonb NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connector_audit_events_operation_id_idx ON public.connector_audit_events (operation_id);
ALTER TABLE public.connector_audit_events ENABLE ROW LEVEL SECURITY;

-- 6.10 Onboarding sessions (L3/L4; used in PR D). Created before connector_calls (FK order).
CREATE TABLE IF NOT EXISTS public.onboarding_sessions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id        uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  connection_id       uuid NOT NULL UNIQUE REFERENCES public.connector_connections(id),
  bot_user_id         uuid NOT NULL,
  client              text NOT NULL CHECK (client IN ('grok_bot','gtho_hosted','other')),
  started_by          uuid NOT NULL,
  started_at          timestamptz NOT NULL DEFAULT now(),
  -- §14 Q-T4: the default length (7 days) is passed by the P6a start function; the DB allows up to 30.
  expires_at          timestamptz NOT NULL,
  ended_at            timestamptz,
  ended_by            uuid,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','expired')),
  source_documents    jsonb NOT NULL DEFAULT '[]',
  audit_signed_off_at timestamptz,
  audit_signed_off_by uuid,
  full_log_consent    boolean NOT NULL DEFAULT false,
  full_log_consent_at timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT onboarding_sessions_expires_check CHECK (expires_at > started_at AND expires_at <= started_at + interval '30 days'),
  CONSTRAINT onboarding_sessions_status_ended_check CHECK ((status = 'active') = (ended_at IS NULL)),
  CONSTRAINT onboarding_sessions_consent_check CHECK (full_log_consent = false OR full_log_consent_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS onboarding_sessions_active_unique
  ON public.onboarding_sessions (operation_id) WHERE status = 'active';
ALTER TABLE public.onboarding_sessions ENABLE ROW LEVEL SECURITY;

-- 6.4 Cp=A, one row per tool call.
CREATE TABLE IF NOT EXISTS public.connector_calls (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id          uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  connection_id         uuid NOT NULL REFERENCES public.connector_connections(id),
  actor_user_id         uuid NOT NULL,
  client                text NOT NULL CHECK (client IN ('grok_bot','gtho_hosted','other')),
  oauth_client_id       text NOT NULL,
  onboarding_session_id uuid REFERENCES public.onboarding_sessions(id) ON DELETE SET NULL,
  tool                  text NOT NULL CHECK (char_length(tool) <= 64),
  tool_version          text NOT NULL,
  connector_version     text NOT NULL,
  schema_version        integer NOT NULL,
  intent                text NOT NULL CHECK (char_length(intent) BETWEEN 1 AND 500),
  intent_redacted       text NOT NULL CHECK (char_length(intent_redacted) <= 500),
  args                  jsonb NOT NULL DEFAULT '{}' CHECK (octet_length(args::text) <= 262144),
  status                text NOT NULL DEFAULT 'started' CHECK (status IN ('started','ok','error','refused')),
  result_summary        jsonb CHECK (octet_length(result_summary::text) <= 262144),
  row_count             integer CHECK (row_count >= 0),
  error_code            text CHECK (char_length(error_code) <= 64),
  error_message         text CHECK (char_length(error_message) <= 1000),
  latency_ms            integer CHECK (latency_ms >= 0),
  preview_call_id       uuid REFERENCES public.connector_calls(id) ON DELETE SET NULL,
  workflow_key          text CHECK (char_length(workflow_key) <= 64),
  partial_sequence      boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  finished_at           timestamptz
);
CREATE INDEX IF NOT EXISTS connector_calls_connection_created_idx ON public.connector_calls (connection_id, created_at);
CREATE INDEX IF NOT EXISTS connector_calls_operation_created_idx ON public.connector_calls (operation_id, created_at);
CREATE INDEX IF NOT EXISTS connector_calls_onboarding_session_idx ON public.connector_calls (onboarding_session_id) WHERE onboarding_session_id IS NOT NULL;
ALTER TABLE public.connector_calls ENABLE ROW LEVEL SECURITY;

-- 6.3 Wr=C one-time confirm tokens; hashed, shown once. No policy for anyone.
CREATE TABLE IF NOT EXISTS public.connector_confirm_tokens (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id    uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  connection_id   uuid NOT NULL REFERENCES public.connector_connections(id),
  actor_user_id   uuid NOT NULL,
  preview_call_id uuid NOT NULL REFERENCES public.connector_calls(id) ON DELETE CASCADE,
  tool            text NOT NULL CHECK (tool IN ('insert','update','archive','bulk_insert','undo')),
  target_table    text NOT NULL,
  payload_hash    text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  token_hash      text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  token_hint      text NOT NULL CHECK (char_length(token_hint) = 8),
  label           text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
  row_count       integer NOT NULL CHECK (row_count BETWEEN 1 AND 200),
  read_versions   jsonb NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  consumed_at     timestamptz,
  commit_call_id  uuid REFERENCES public.connector_calls(id) ON DELETE SET NULL,
  idempotency_key text CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 8 AND 128),
  commit_status   text CHECK (commit_status IN ('pending','committed','failed')),
  commit_result   jsonb,
  CONSTRAINT connector_confirm_tokens_expiry_check CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes'),
  CONSTRAINT connector_confirm_tokens_commit_pair_check CHECK ((consumed_at IS NULL) = (commit_status IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS connector_confirm_tokens_idempotency_unique
  ON public.connector_confirm_tokens (connection_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS connector_confirm_tokens_operation_created_idx ON public.connector_confirm_tokens (operation_id, created_at);
ALTER TABLE public.connector_confirm_tokens ENABLE ROW LEVEL SECURITY;

-- 6.5 Before/after per committed row; feeds undo.
CREATE TABLE IF NOT EXISTS public.connector_writes (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id               uuid NOT NULL REFERENCES public.connector_calls(id) ON DELETE CASCADE,
  operation_id          uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  connection_id         uuid NOT NULL REFERENCES public.connector_connections(id),
  onboarding_session_id uuid REFERENCES public.onboarding_sessions(id) ON DELETE SET NULL,
  source_document       text CHECK (char_length(source_document) <= 200),
  entity                text NOT NULL,
  row_id                uuid NOT NULL,
  op                    text NOT NULL CHECK (op IN ('create','update','archive','undo')),
  "before"              jsonb,
  "after"               jsonb NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connector_writes_call_id_idx ON public.connector_writes (call_id);
CREATE INDEX IF NOT EXISTS connector_writes_operation_entity_row_idx ON public.connector_writes (operation_id, entity, row_id);
CREATE INDEX IF NOT EXISTS connector_writes_onboarding_session_idx ON public.connector_writes (onboarding_session_id) WHERE onboarding_session_id IS NOT NULL;
ALTER TABLE public.connector_writes ENABLE ROW LEVEL SECURITY;

-- 6.6 Gaps the assistant reports.
CREATE TABLE IF NOT EXISTS public.connector_gaps (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id        uuid REFERENCES public.connector_calls(id) ON DELETE CASCADE,
  operation_id   uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  connection_id  uuid NOT NULL REFERENCES public.connector_connections(id),
  asked          text NOT NULL CHECK (char_length(asked) <= 1000),
  asked_redacted text NOT NULL CHECK (char_length(asked_redacted) <= 1000),
  reason         text NOT NULL CHECK (char_length(reason) <= 1000),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connector_gaps_operation_created_idx ON public.connector_gaps (operation_id, created_at);
ALTER TABLE public.connector_gaps ENABLE ROW LEVEL SECURITY;

-- 6.7 Weekly summaries, kept indefinitely. Written only by the sweep.
CREATE TABLE IF NOT EXISTS public.connector_weekly_summaries (
  operation_id      uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  week_start        date NOT NULL,
  tool              text NOT NULL,
  client            text NOT NULL,
  calls             integer NOT NULL DEFAULT 0,
  ok                integer NOT NULL DEFAULT 0,
  errors            integer NOT NULL DEFAULT 0,
  refused           integer NOT NULL DEFAULT 0,
  commits           integer NOT NULL DEFAULT 0,
  rows_written      integer NOT NULL DEFAULT 0,
  gaps              integer NOT NULL DEFAULT 0,
  partial_sequences integer NOT NULL DEFAULT 0,
  p50_latency_ms    integer,
  p95_latency_ms    integer,
  created_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operation_id, week_start, tool, client)
);
ALTER TABLE public.connector_weekly_summaries ENABLE ROW LEVEL SECURITY;

-- 6.8 Sf=A capture opt-ins. A farm with no row is not opted in.
CREATE TABLE IF NOT EXISTS public.connector_capture_optins (
  operation_id uuid PRIMARY KEY REFERENCES public.operations(id) ON DELETE CASCADE,
  opted_in     boolean NOT NULL,
  decided_at   timestamptz NOT NULL DEFAULT now(),
  decided_by   uuid NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.connector_capture_optins ENABLE ROW LEVEL SECURITY;

-- 6.8 Opt-in history; append-only, written by the AFTER INSERT OR UPDATE trigger.
CREATE TABLE IF NOT EXISTS public.connector_capture_optin_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.operations(id) ON DELETE CASCADE,
  opted_in     boolean NOT NULL,
  decided_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.connector_capture_optin_log ENABLE ROW LEVEL SECURITY;

-- 6.9 Reviewers. RLS on, no policies, no authenticated grant; rows only by service_role at go-live.
CREATE TABLE IF NOT EXISTS public.connector_reviewers (
  user_id    uuid PRIMARY KEY,
  note       text NOT NULL CHECK (char_length(note) <= 120),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.connector_reviewers ENABLE ROW LEVEL SECURITY;

-- ============================================================================================
-- 4. Identity helpers, shape, gate and the shared caller check (brief §3.2, §3.3, §4, §7.0, §7.4)
-- ============================================================================================

-- B1. Backed by the database, not JWT claims. A login that was ever a bot stays a bot.
CREATE OR REPLACE FUNCTION public.is_bot()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.operation_members m WHERE m.user_id = auth.uid() AND m.role = 'bot')
    OR EXISTS (SELECT 1 FROM public.connector_connections c WHERE c.bot_user_id = auth.uid()));
$$;

-- The operation_id of the caller's single accepted bot row, or NULL.
CREATE OR REPLACE FUNCTION public.bot_operation_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN count(*) = 1 THEN (array_agg(m.operation_id))[1] END
  FROM public.operation_members m
  WHERE m.user_id = auth.uid() AND m.role = 'bot' AND m.accepted_at IS NOT NULL;
$$;

-- Redacted shape for the reviewer view: keys kept, values replaced by their type. Arrays become
-- the shape of their first element plus "__count"; a non-object first element is carried as
-- "__item" (brief §7.4 leaves that case open; see the PR body).
CREATE OR REPLACE FUNCTION public.connector_shape(p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE
  v_out   jsonb;
  v_key   text;
  v_val   jsonb;
  v_first jsonb;
BEGIN
  IF p_value IS NULL THEN
    RETURN NULL;
  END IF;
  CASE jsonb_typeof(p_value)
    WHEN 'object' THEN
      v_out := '{}'::jsonb;
      FOR v_key, v_val IN SELECT e.key, e.value FROM jsonb_each(p_value) e LOOP
        v_out := v_out || jsonb_build_object(v_key, public.connector_shape(v_val));
      END LOOP;
      RETURN v_out;
    WHEN 'array' THEN
      IF jsonb_array_length(p_value) = 0 THEN
        RETURN jsonb_build_object('__count', 0);
      END IF;
      v_first := public.connector_shape(p_value -> 0);
      IF jsonb_typeof(v_first) = 'object' THEN
        RETURN v_first || jsonb_build_object('__count', jsonb_array_length(p_value));
      END IF;
      RETURN jsonb_build_object('__item', v_first, '__count', jsonb_array_length(p_value));
    WHEN 'string' THEN
      RETURN to_jsonb('<text>'::text);
    WHEN 'number' THEN
      RETURN to_jsonb('<number>'::text);
    WHEN 'boolean' THEN
      RETURN to_jsonb('<bool>'::text);
    ELSE
      RETURN 'null'::jsonb;
  END CASE;
END;
$$;

-- >>> CONNECTOR GATE (separable; pending Tim's ack) >>>
-- True when the request carries x-gtho-connector-key whose SHA-256 hex is a non-revoked
-- gate_keys row. A missing or malformed header gives false and never raises.
CREATE OR REPLACE FUNCTION public.connector_gate_open()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_header text;
BEGIN
  v_header := (nullif(current_setting('request.headers', true), '')::json ->> 'x-gtho-connector-key');
  IF v_header IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM connector_private.gate_keys k
    WHERE k.revoked_at IS NULL
      AND k.key_hash = encode(extensions.digest(v_header, 'sha256'), 'hex'));
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$$;
-- <<< END CONNECTOR GATE <<<

-- §7.0 Internal: returns the caller's active connection or raises 42501. No grant to authenticated.
CREATE OR REPLACE FUNCTION public.connector_caller()
RETURNS public.connector_connections LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_rows integer;
  v_op   uuid;
  v_conn public.connector_connections;
BEGIN
  IF v_uid IS NULL OR NOT public.is_bot() THEN
    RAISE EXCEPTION 'not-a-connected-assistant' USING ERRCODE = '42501';
  END IF;
  -- >>> CONNECTOR GATE (separable; pending Tim's ack) >>>
  IF NOT public.connector_gate_open() THEN
    RAISE EXCEPTION 'connector-gate-closed' USING ERRCODE = '42501';
  END IF;
  -- <<< END CONNECTOR GATE <<<
  -- One-farm pin, re-checked on every call: exactly one membership row, an accepted bot row.
  SELECT count(*) INTO v_rows FROM public.operation_members m WHERE m.user_id = v_uid;
  v_op := public.bot_operation_id();
  IF v_rows <> 1 OR v_op IS NULL THEN
    RAISE EXCEPTION 'one-farm-per-account' USING ERRCODE = '42501';
  END IF;
  SELECT c.* INTO v_conn FROM public.connector_connections c
  WHERE c.bot_user_id = v_uid AND c.operation_id = v_op AND c.revoked_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not-connected' USING ERRCODE = '42501';
  END IF;
  IF (auth.jwt() ->> 'client_id') IS DISTINCT FROM v_conn.oauth_client_id THEN
    RAISE EXCEPTION 'wrong-client' USING ERRCODE = '42501';
  END IF;
  IF v_conn.kind = 'onboarding' AND NOT EXISTS (
    SELECT 1 FROM public.onboarding_sessions s
    WHERE s.connection_id = v_conn.id AND s.status = 'active' AND s.expires_at > now()) THEN
    RAISE EXCEPTION 'onboarding-session-ended' USING ERRCODE = '42501';
  END IF;
  RETURN v_conn;
END;
$$;

-- ============================================================================================
-- 5. RPCs (brief §7, §8.2). Insert-only for the bot. SECURITY DEFINER, search_path public, pg_temp.
-- ============================================================================================

-- §7.1 Start a call: rate limits, then one connector_calls row stamped from the database.
CREATE OR REPLACE FUNCTION public.connector_begin_call(
  p_tool text, p_tool_version text, p_connector_version text, p_intent text,
  p_intent_redacted text, p_args jsonb, p_preview_call_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn    public.connector_connections;
  v_session public.onboarding_sessions;
  v_refusal text;
  v_call_id uuid;
  v_op_name text;
  v_stamp   integer;
  v_farms   jsonb;
BEGIN
  v_conn := public.connector_caller();

  IF p_preview_call_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.connector_calls c WHERE c.id = p_preview_call_id AND c.connection_id = v_conn.id) THEN
    RAISE EXCEPTION 'connector_begin_call: preview call is not this assistant''s' USING ERRCODE = '42501';
  END IF;

  IF (SELECT count(*) FROM public.connector_calls c
      WHERE c.connection_id = v_conn.id AND c.created_at > now() - interval '60 seconds') >= 60 THEN
    v_refusal := 'rate_limited_minute';
  ELSIF (SELECT count(*) FROM public.connector_calls c
         WHERE c.connection_id = v_conn.id AND c.created_at > now() - interval '24 hours') >= 5000 THEN
    v_refusal := 'rate_limited_day';
  END IF;

  IF v_conn.kind = 'onboarding' THEN
    SELECT s.* INTO v_session FROM public.onboarding_sessions s WHERE s.connection_id = v_conn.id;
  END IF;

  SELECT o.name, o.schema_version INTO v_op_name, v_stamp FROM public.operations o WHERE o.id = v_conn.operation_id;

  INSERT INTO public.connector_calls (
    operation_id, connection_id, actor_user_id, client, oauth_client_id, onboarding_session_id,
    tool, tool_version, connector_version, schema_version, intent, intent_redacted, args,
    status, error_code, preview_call_id, finished_at)
  VALUES (
    v_conn.operation_id, v_conn.id, auth.uid(), v_conn.client, v_conn.oauth_client_id, v_session.id,
    p_tool, p_tool_version, p_connector_version, v_stamp, p_intent, p_intent_redacted, COALESCE(p_args, '{}'::jsonb),
    CASE WHEN v_refusal IS NULL THEN 'started' ELSE 'refused' END, v_refusal, p_preview_call_id,
    CASE WHEN v_refusal IS NULL THEN NULL ELSE now() END)
  RETURNING id INTO v_call_id;

  UPDATE public.connector_connections c SET last_used_at = now()
  WHERE c.id = v_conn.id AND (c.last_used_at IS NULL OR c.last_used_at < now() - interval '60 seconds');

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name) ORDER BY f.name, f.id), '[]'::jsonb)
    INTO v_farms FROM public.farms f WHERE f.operation_id = v_conn.operation_id;

  -- §14 Q-T3 default A: no members list in this reply.
  RETURN jsonb_build_object(
    'call_id', v_call_id,
    'allowed', v_refusal IS NULL,
    'refusal', v_refusal,
    'farm', jsonb_build_object('operation_id', v_conn.operation_id, 'operation_name', v_op_name, 'farms', v_farms),
    'connection', jsonb_build_object('id', v_conn.id, 'kind', v_conn.kind, 'label', v_conn.label,
                                     'client', v_conn.client, 'created_at', v_conn.created_at),
    'onboarding_session', CASE WHEN v_session.id IS NULL THEN NULL
                               ELSE jsonb_build_object('id', v_session.id, 'expires_at', v_session.expires_at) END,
    'schema_version', v_stamp);
END;
$$;

-- §7.1 Finish a call once: own, still started, younger than 5 minutes. Only result columns change.
CREATE OR REPLACE FUNCTION public.connector_finish_call(
  p_call_id uuid, p_status text, p_result_summary jsonb, p_row_count integer,
  p_error_code text, p_error_message text, p_latency_ms integer)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
BEGIN
  v_conn := public.connector_caller();
  IF p_status IS NULL OR p_status NOT IN ('ok','error','refused') THEN
    RAISE EXCEPTION 'connector_finish_call: status must be ok, error or refused' USING ERRCODE = '22023';
  END IF;
  UPDATE public.connector_calls c
  SET status = p_status, result_summary = p_result_summary, row_count = p_row_count,
      error_code = p_error_code, error_message = p_error_message, latency_ms = p_latency_ms,
      finished_at = now()
  WHERE c.id = p_call_id
    AND c.connection_id = v_conn.id
    AND c.actor_user_id = auth.uid()
    AND c.status = 'started'
    AND c.created_at > now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector_finish_call: call is not open for this assistant' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- §7.2 Issue a one-time confirm token for a started preview call. The plain token exists only here.
CREATE OR REPLACE FUNCTION public.connector_issue_confirm_token(
  p_preview_call_id uuid, p_tool text, p_target_table text, p_payload_hash text,
  p_read_versions jsonb, p_row_count integer, p_label text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn    public.connector_connections;
  v_token   text;
  v_id      uuid;
  v_expires timestamptz;
BEGIN
  v_conn := public.connector_caller();
  IF NOT EXISTS (
    SELECT 1 FROM public.connector_calls c
    WHERE c.id = p_preview_call_id AND c.connection_id = v_conn.id
      AND c.actor_user_id = auth.uid() AND c.status = 'started') THEN
    RAISE EXCEPTION 'connector_issue_confirm_token: preview call is not open for this assistant' USING ERRCODE = '42501';
  END IF;
  v_token := 'gtc_' || rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  INSERT INTO public.connector_confirm_tokens (
    operation_id, connection_id, actor_user_id, preview_call_id, tool, target_table, payload_hash,
    token_hash, token_hint, label, row_count, read_versions, expires_at)
  VALUES (
    v_conn.operation_id, v_conn.id, auth.uid(), p_preview_call_id, p_tool, p_target_table, p_payload_hash,
    encode(extensions.digest(v_token, 'sha256'), 'hex'), substr(v_token, 5, 8), p_label, p_row_count,
    COALESCE(p_read_versions, '{}'::jsonb), now() + interval '10 minutes')
  RETURNING id, expires_at INTO v_id, v_expires;
  RETURN jsonb_build_object('token', v_token, 'token_id', v_id, 'token_hint', substr(v_token, 5, 8), 'expires_at', v_expires);
END;
$$;

-- §7.2 Consume a confirm token (status table in the brief).
CREATE OR REPLACE FUNCTION public.connector_consume_confirm_token(
  p_commit_call_id uuid, p_token text, p_payload_hash text, p_idempotency_key text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
  v_tok  public.connector_confirm_tokens;
BEGIN
  v_conn := public.connector_caller();
  IF NOT EXISTS (
    SELECT 1 FROM public.connector_calls c
    WHERE c.id = p_commit_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid()) THEN
    RAISE EXCEPTION 'connector_consume_confirm_token: commit call is not this assistant''s' USING ERRCODE = '42501';
  END IF;

  SELECT t.* INTO v_tok FROM public.connector_confirm_tokens t
  WHERE t.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  FOR UPDATE;
  IF NOT FOUND OR v_tok.connection_id IS DISTINCT FROM v_conn.id THEN
    RETURN jsonb_build_object('status', 'not_found', 'token_id', NULL, 'read_versions', NULL, 'commit_result', NULL);
  END IF;
  IF v_tok.consumed_at IS NULL AND now() >= v_tok.expires_at THEN
    RETURN jsonb_build_object('status', 'expired', 'token_id', v_tok.id, 'read_versions', NULL, 'commit_result', NULL);
  END IF;
  IF p_payload_hash IS DISTINCT FROM v_tok.payload_hash THEN
    RETURN jsonb_build_object('status', 'mismatch', 'token_id', v_tok.id, 'read_versions', NULL, 'commit_result', NULL);
  END IF;

  IF v_tok.consumed_at IS NULL THEN
    UPDATE public.connector_confirm_tokens t
    SET consumed_at = now(), idempotency_key = p_idempotency_key, commit_call_id = p_commit_call_id, commit_status = 'pending'
    WHERE t.id = v_tok.id;
    RETURN jsonb_build_object('status', 'ok', 'token_id', v_tok.id, 'read_versions', v_tok.read_versions, 'commit_result', NULL);
  END IF;

  IF p_idempotency_key IS NOT DISTINCT FROM v_tok.idempotency_key THEN
    IF v_tok.commit_status = 'committed' THEN
      RETURN jsonb_build_object('status', 'replay', 'token_id', v_tok.id, 'read_versions', v_tok.read_versions, 'commit_result', v_tok.commit_result);
    END IF;
    IF v_tok.commit_status = 'failed'
       OR (v_tok.commit_status = 'pending' AND v_tok.consumed_at < now() - interval '60 seconds') THEN
      UPDATE public.connector_confirm_tokens t
      SET commit_call_id = p_commit_call_id, commit_status = 'pending'
      WHERE t.id = v_tok.id;
      RETURN jsonb_build_object('status', 'ok', 'token_id', v_tok.id, 'read_versions', v_tok.read_versions, 'commit_result', NULL);
    END IF;
  END IF;

  RETURN jsonb_build_object('status', 'used', 'token_id', v_tok.id, 'read_versions', NULL, 'commit_result', NULL);
END;
$$;

-- §7.2 Finish a pending commit: committed or failed, with its result.
CREATE OR REPLACE FUNCTION public.connector_finish_commit(p_token_id uuid, p_status text, p_result jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
BEGIN
  v_conn := public.connector_caller();
  IF p_status IS NULL OR p_status NOT IN ('committed','failed') THEN
    RAISE EXCEPTION 'connector_finish_commit: status must be committed or failed' USING ERRCODE = '22023';
  END IF;
  UPDATE public.connector_confirm_tokens t
  SET commit_status = p_status, commit_result = p_result
  WHERE t.id = p_token_id AND t.connection_id = v_conn.id AND t.commit_status = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector_finish_commit: token is not pending for this assistant' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- §7.3 Log before/after rows for a commit, undo or bulk_insert call (at most 200).
CREATE OR REPLACE FUNCTION public.connector_log_writes(p_call_id uuid, p_rows jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn  public.connector_connections;
  v_call  public.connector_calls;
  v_count integer;
BEGIN
  v_conn := public.connector_caller();
  SELECT c.* INTO v_call FROM public.connector_calls c
  WHERE c.id = p_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid()
    AND c.tool IN ('commit','undo','bulk_insert') AND c.created_at > now() - interval '5 minutes';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector_log_writes: call is not open for this assistant' USING ERRCODE = '42501';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 200 THEN
    RAISE EXCEPTION 'connector_log_writes: rows must be an array of at most 200 entries' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.connector_writes (
    call_id, operation_id, connection_id, onboarding_session_id, source_document, entity, row_id, op, "before", "after")
  SELECT v_call.id, v_call.operation_id, v_call.connection_id, v_call.onboarding_session_id,
         r ->> 'source_document', r ->> 'entity', (r ->> 'row_id')::uuid, r ->> 'op',
         NULLIF(r -> 'before', 'null'::jsonb), r -> 'after'
  FROM jsonb_array_elements(p_rows) r;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- §7.3 Record a gap on one of the caller's calls.
CREATE OR REPLACE FUNCTION public.connector_log_gap(p_call_id uuid, p_asked text, p_asked_redacted text, p_reason text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_conn public.connector_connections;
  v_call public.connector_calls;
  v_id   uuid;
BEGIN
  v_conn := public.connector_caller();
  SELECT c.* INTO v_call FROM public.connector_calls c
  WHERE c.id = p_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'connector_log_gap: call is not this assistant''s' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.connector_gaps (call_id, operation_id, connection_id, asked, asked_redacted, reason)
  VALUES (v_call.id, v_call.operation_id, v_call.connection_id, p_asked, p_asked_redacted, p_reason)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- §7.4 Reviewer read (Sf=A). Members and opted-in farms get full values; otherwise the redacted shape.
CREATE OR REPLACE FUNCTION public.connector_review_calls(
  p_operation_id uuid, p_from timestamptz, p_to timestamptz, p_limit integer DEFAULT 500)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_member   boolean;
  v_reviewer boolean;
  v_full     boolean;
BEGIN
  IF auth.uid() IS NULL OR public.is_bot() THEN
    RAISE EXCEPTION 'connector_review_calls: not available' USING ERRCODE = '42501';
  END IF;
  v_member := EXISTS (
    SELECT 1 FROM public.operation_members m
    WHERE m.operation_id = p_operation_id AND m.user_id = auth.uid()
      AND m.accepted_at IS NOT NULL AND m.role <> 'bot');
  v_reviewer := EXISTS (SELECT 1 FROM public.connector_reviewers r WHERE r.user_id = auth.uid());
  IF NOT (v_member OR v_reviewer) THEN
    RAISE EXCEPTION 'connector_review_calls: not available' USING ERRCODE = '42501';
  END IF;
  v_full := v_member OR COALESCE(
    (SELECT o.opted_in FROM public.connector_capture_optins o WHERE o.operation_id = p_operation_id), false);
  RETURN QUERY
    SELECT CASE WHEN v_full THEN to_jsonb(c)
           ELSE to_jsonb(c) || jsonb_build_object(
             'intent', c.intent_redacted,
             'args', public.connector_shape(c.args),
             'result_summary', public.connector_shape(c.result_summary),
             'error_message', public.connector_shape(to_jsonb(c.error_message)))
           END
    FROM public.connector_calls c
    WHERE c.operation_id = p_operation_id
      AND (p_from IS NULL OR c.created_at >= p_from)
      AND (p_to IS NULL OR c.created_at < p_to)
    ORDER BY c.created_at DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 500), 0), 500);
END;
$$;

-- §8.2 Retention, summaries and onboarding expiry. service_role only; idempotent; one transaction.
CREATE OR REPLACE FUNCTION public.connector_retention_sweep(p_now timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_flagged integer;
  v_weeks   integer;
  v_calls   integer;
  v_tokens  integer;
  v_expired integer := 0;
  v_week0   timestamptz := (date_trunc('week', p_now AT TIME ZONE 'UTC')) AT TIME ZONE 'UTC';
  v_cutoff  timestamptz := p_now - interval '90 days';
  s         record;
BEGIN
  -- 1. Partial sequences. Completion map (constant): every (entity, op) listed for the workflow
  --    must be written by this call or a later call of the same connection within 10 minutes.
  WITH completion(workflow_key, entity, op) AS (
    VALUES ('move_close', 'event_paddock_windows', 'update'),
           ('move_close', 'event_paddock_windows', 'create'),
           ('feed_check', 'event_feed_checks', 'create'),
           ('feed_check', 'event_feed_check_items', 'create'),
           ('delivery', 'event_feed_entries', 'create'),
           ('delivery', 'batch_adjustments', 'create'))
  UPDATE public.connector_calls c SET partial_sequence = true
  WHERE c.created_at < p_now - interval '10 minutes'
    AND c.workflow_key IS NOT NULL
    AND c.partial_sequence = false
    AND EXISTS (
      SELECT 1 FROM completion m
      WHERE m.workflow_key = c.workflow_key
        AND NOT EXISTS (
          SELECT 1 FROM public.connector_writes w
          JOIN public.connector_calls c2 ON c2.id = w.call_id
          WHERE c2.connection_id = c.connection_id
            AND c2.created_at >= c.created_at
            AND c2.created_at <= c.created_at + interval '10 minutes'
            AND w.entity = m.entity AND w.op = m.op));
  GET DIAGNOSTICS v_flagged = ROW_COUNT;

  -- 2. Roll up complete ISO weeks (Monday 00:00 UTC) older than the current one. A week that
  --    starts before the 90-day cutoff may have lost raw rows already, so its summary is kept.
  INSERT INTO public.connector_weekly_summaries AS ws (
    operation_id, week_start, tool, client, calls, ok, errors, refused, commits, rows_written, gaps,
    partial_sequences, p50_latency_ms, p95_latency_ms)
  SELECT c.operation_id,
         (date_trunc('week', c.created_at AT TIME ZONE 'UTC'))::date,
         c.tool, c.client,
         count(*)::integer,
         (count(*) FILTER (WHERE c.status = 'ok'))::integer,
         (count(*) FILTER (WHERE c.status = 'error'))::integer,
         (count(*) FILTER (WHERE c.status = 'refused'))::integer,
         (count(*) FILTER (WHERE c.tool = 'commit' AND c.status = 'ok'))::integer,
         COALESCE(sum((SELECT count(*) FROM public.connector_writes w WHERE w.call_id = c.id)), 0)::integer,
         COALESCE(sum((SELECT count(*) FROM public.connector_gaps g WHERE g.call_id = c.id)), 0)::integer,
         (count(*) FILTER (WHERE c.partial_sequence))::integer,
         (percentile_cont(0.5) WITHIN GROUP (ORDER BY c.latency_ms))::integer,
         (percentile_cont(0.95) WITHIN GROUP (ORDER BY c.latency_ms))::integer
  FROM public.connector_calls c
  WHERE c.created_at < v_week0
  GROUP BY c.operation_id, (date_trunc('week', c.created_at AT TIME ZONE 'UTC'))::date, c.tool, c.client
  ON CONFLICT (operation_id, week_start, tool, client) DO UPDATE
    SET calls = EXCLUDED.calls, ok = EXCLUDED.ok, errors = EXCLUDED.errors, refused = EXCLUDED.refused,
        commits = EXCLUDED.commits, rows_written = EXCLUDED.rows_written, gaps = EXCLUDED.gaps,
        partial_sequences = EXCLUDED.partial_sequences, p50_latency_ms = EXCLUDED.p50_latency_ms,
        p95_latency_ms = EXCLUDED.p95_latency_ms
    WHERE (ws.week_start::timestamp AT TIME ZONE 'UTC') >= v_cutoff;
  GET DIAGNOSTICS v_weeks = ROW_COUNT;

  -- 3. Raw calls older than 90 days (cascades to writes and gaps), except onboarding calls whose
  --    session is not signed off, or was signed off less than 90 days ago.
  DELETE FROM public.connector_calls c
  WHERE c.created_at < v_cutoff
    AND NOT EXISTS (
      SELECT 1 FROM public.onboarding_sessions os
      WHERE os.id = c.onboarding_session_id
        AND (os.audit_signed_off_at IS NULL OR os.audit_signed_off_at > v_cutoff));
  GET DIAGNOSTICS v_calls = ROW_COUNT;

  -- 4. Confirm tokens older than 90 days.
  DELETE FROM public.connector_confirm_tokens t WHERE t.created_at < v_cutoff;
  GET DIAGNOSTICS v_tokens = ROW_COUNT;

  -- 5. Expire onboarding sessions: session expired, connection revoked, bot member row removed, audit row.
  FOR s IN
    SELECT os.id, os.operation_id, os.connection_id, os.bot_user_id, c.client, c.oauth_client_id
    FROM public.onboarding_sessions os
    JOIN public.connector_connections c ON c.id = os.connection_id
    WHERE os.status = 'active' AND os.expires_at <= p_now
    FOR UPDATE OF os
  LOOP
    UPDATE public.onboarding_sessions SET status = 'expired', ended_at = p_now, updated_at = p_now WHERE id = s.id;
    UPDATE public.connector_connections
    SET revoked_at = p_now, revoke_reason = 'onboarding_expired', updated_at = p_now
    WHERE id = s.connection_id AND revoked_at IS NULL;
    DELETE FROM public.operation_members
    WHERE operation_id = s.operation_id AND user_id = s.bot_user_id AND role = 'bot';
    INSERT INTO public.connector_audit_events (operation_id, connection_id, actor_user_id, action, client, oauth_client_id, detail)
    VALUES (s.operation_id, s.connection_id, NULL, 'onboarding_expired', s.client, s.oauth_client_id,
            jsonb_build_object('onboarding_session_id', s.id));
    v_expired := v_expired + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'partial_sequences_flagged', v_flagged,
    'weekly_summaries_upserted', v_weeks,
    'calls_deleted', v_calls,
    'confirm_tokens_deleted', v_tokens,
    'onboarding_sessions_expired', v_expired);
END;
$$;

-- ============================================================================================
-- 6. Triggers (brief §5.2, §6.1, §6.2, §6.8)
-- ============================================================================================

-- No-delete / append-only guard. SECURITY INVOKER on purpose: current_user is the caller's role,
-- so only postgres (the rollback) gets through; service_role is refused too.
CREATE OR REPLACE FUNCTION public.connector_refuse_change()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user = 'postgres' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION '%: % is not allowed', TG_TABLE_NAME, lower(TG_OP) USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS connector_connections_no_delete ON public.connector_connections;
CREATE TRIGGER connector_connections_no_delete
  BEFORE DELETE ON public.connector_connections
  FOR EACH ROW EXECUTE FUNCTION public.connector_refuse_change();

DROP TRIGGER IF EXISTS connector_audit_events_no_update ON public.connector_audit_events;
CREATE TRIGGER connector_audit_events_no_update
  BEFORE UPDATE ON public.connector_audit_events
  FOR EACH ROW EXECUTE FUNCTION public.connector_refuse_change();
DROP TRIGGER IF EXISTS connector_audit_events_no_delete ON public.connector_audit_events;
CREATE TRIGGER connector_audit_events_no_delete
  BEFORE DELETE ON public.connector_audit_events
  FOR EACH ROW EXECUTE FUNCTION public.connector_refuse_change();

DROP TRIGGER IF EXISTS connector_capture_optin_log_no_update ON public.connector_capture_optin_log;
CREATE TRIGGER connector_capture_optin_log_no_update
  BEFORE UPDATE ON public.connector_capture_optin_log
  FOR EACH ROW EXECUTE FUNCTION public.connector_refuse_change();
DROP TRIGGER IF EXISTS connector_capture_optin_log_no_delete ON public.connector_capture_optin_log;
CREATE TRIGGER connector_capture_optin_log_no_delete
  BEFORE DELETE ON public.connector_capture_optin_log
  FOR EACH ROW EXECUTE FUNCTION public.connector_refuse_change();

-- §6.8 Opt-in history row on every opt-in insert or update.
CREATE OR REPLACE FUNCTION public.connector_capture_optin_log_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO public.connector_capture_optin_log (operation_id, opted_in, decided_by)
  VALUES (NEW.operation_id, NEW.opted_in, NEW.decided_by);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS connector_capture_optins_log ON public.connector_capture_optins;
CREATE TRIGGER connector_capture_optins_log
  AFTER INSERT OR UPDATE ON public.connector_capture_optins
  FOR EACH ROW EXECUTE FUNCTION public.connector_capture_optin_log_write();

-- §5.2 step 2. One-farm pin on every path (service role included).
CREATE OR REPLACE FUNCTION public.guard_operation_member_bot_pin()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.role = 'bot' THEN
    IF EXISTS (SELECT 1 FROM public.operation_members m WHERE m.user_id = NEW.user_id AND m.id <> NEW.id) THEN
      RAISE EXCEPTION 'bot-login-one-farm' USING ERRCODE = '23514';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.operation_members m WHERE m.user_id = NEW.user_id AND m.role = 'bot' AND m.id <> NEW.id)
     OR EXISTS (SELECT 1 FROM public.connector_connections c WHERE c.bot_user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'bot-login-not-a-person' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS operation_members_bot_pin ON public.operation_members;
CREATE TRIGGER operation_members_bot_pin
  BEFORE INSERT OR UPDATE OF user_id, role, operation_id ON public.operation_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_operation_member_bot_pin();

-- §5.2 step 2a. Only the service-role provisioning function creates bot rows. Not SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.guard_operation_member_bot_insert()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.role = 'bot' AND current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'operation_members: connected assistants are created by the connect step' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS operation_members_bot_insert_guard ON public.operation_members;
CREATE TRIGGER operation_members_bot_insert_guard
  BEFORE INSERT ON public.operation_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_operation_member_bot_insert();

-- §5.2 step 4. The connection follows membership: a removed bot row revokes its connection, and
-- a connection ends when the owner who made it is no longer an owner.
CREATE OR REPLACE FUNCTION public.connector_member_follow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  c record;
BEGIN
  IF TG_OP = 'DELETE' AND OLD.role = 'bot' AND OLD.user_id IS NOT NULL THEN
    FOR c IN
      UPDATE public.connector_connections
      SET revoked_at = now(), revoke_reason = 'member_removed', revoked_by = auth.uid(), updated_at = now()
      WHERE bot_user_id = OLD.user_id AND revoked_at IS NULL
      RETURNING id, operation_id, client, oauth_client_id
    LOOP
      INSERT INTO public.connector_audit_events (operation_id, connection_id, actor_user_id, action, client, oauth_client_id)
      VALUES (c.operation_id, c.id, auth.uid(), 'member_removed', c.client, c.oauth_client_id);
    END LOOP;
  END IF;

  IF OLD.role = 'owner' AND OLD.user_id IS NOT NULL AND (
       TG_OP = 'DELETE'
       OR NEW.role <> 'owner'
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.accepted_at IS NULL) THEN
    FOR c IN
      UPDATE public.connector_connections
      SET revoked_at = now(), revoke_reason = 'owner_left', updated_at = now()
      WHERE operation_id = OLD.operation_id AND created_by = OLD.user_id AND revoked_at IS NULL
      RETURNING id, operation_id, bot_user_id, client, oauth_client_id
    LOOP
      -- Re-entry on this delete is a no-op: the connection is already revoked.
      DELETE FROM public.operation_members
      WHERE operation_id = OLD.operation_id AND user_id = c.bot_user_id AND role = 'bot';
      INSERT INTO public.connector_audit_events (operation_id, connection_id, actor_user_id, action, client, oauth_client_id)
      VALUES (c.operation_id, c.id, auth.uid(), 'owner_left', c.client, c.oauth_client_id);
    END LOOP;
  END IF;

  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS operation_members_connector_follow ON public.operation_members;
CREATE TRIGGER operation_members_connector_follow
  AFTER DELETE OR UPDATE OF role, user_id, accepted_at ON public.operation_members
  FOR EACH ROW EXECUTE FUNCTION public.connector_member_follow();

-- ============================================================================================
-- 7. Policies: the new tables' own policies (they need is_bot), then the restrictive ones
--    (brief §4, §5.2, §5.3, §6)
-- ============================================================================================

DROP POLICY IF EXISTS connector_connections_select ON public.connector_connections;
CREATE POLICY connector_connections_select ON public.connector_connections FOR SELECT TO authenticated
  USING (public.is_operation_admin(operation_id) AND NOT (SELECT public.is_bot()));

DROP POLICY IF EXISTS connector_audit_events_select ON public.connector_audit_events;
CREATE POLICY connector_audit_events_select ON public.connector_audit_events FOR SELECT TO authenticated
  USING (public.is_operation_admin(operation_id) AND NOT (SELECT public.is_bot()));

DROP POLICY IF EXISTS onboarding_sessions_select ON public.onboarding_sessions;
CREATE POLICY onboarding_sessions_select ON public.onboarding_sessions FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));

DROP POLICY IF EXISTS connector_calls_select ON public.connector_calls;
CREATE POLICY connector_calls_select ON public.connector_calls FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));

DROP POLICY IF EXISTS connector_writes_select ON public.connector_writes;
CREATE POLICY connector_writes_select ON public.connector_writes FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));

DROP POLICY IF EXISTS connector_gaps_select ON public.connector_gaps;
CREATE POLICY connector_gaps_select ON public.connector_gaps FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));

DROP POLICY IF EXISTS connector_weekly_summaries_select ON public.connector_weekly_summaries;
CREATE POLICY connector_weekly_summaries_select ON public.connector_weekly_summaries FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));

DROP POLICY IF EXISTS connector_capture_optins_select ON public.connector_capture_optins;
CREATE POLICY connector_capture_optins_select ON public.connector_capture_optins FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS connector_capture_optins_insert ON public.connector_capture_optins;
CREATE POLICY connector_capture_optins_insert ON public.connector_capture_optins FOR INSERT TO authenticated
  WITH CHECK (public.is_operation_admin(operation_id) AND NOT (SELECT public.is_bot())
              AND decided_by = (SELECT auth.uid()));
DROP POLICY IF EXISTS connector_capture_optins_update ON public.connector_capture_optins;
CREATE POLICY connector_capture_optins_update ON public.connector_capture_optins FOR UPDATE TO authenticated
  USING (public.is_operation_admin(operation_id) AND NOT (SELECT public.is_bot()))
  WITH CHECK (public.is_operation_admin(operation_id) AND NOT (SELECT public.is_bot())
              AND decided_by = (SELECT auth.uid()));

DROP POLICY IF EXISTS connector_capture_optin_log_select ON public.connector_capture_optin_log;
CREATE POLICY connector_capture_optin_log_select ON public.connector_capture_optin_log FOR SELECT TO authenticated
  USING (public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()));

-- connector_confirm_tokens and connector_reviewers: RLS on, no policy (§6.3, §6.9).

-- >>> CONNECTOR GATE (separable; pending Tim's ack) >>>
-- Restrictive connector_gate on every public base table (93 after 060). People are unaffected
-- (is_bot() is false for them); service_role and postgres bypass RLS.
DO $gate$
DECLARE
  t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename LOOP
    EXECUTE format('DROP POLICY IF EXISTS connector_gate ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY connector_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open())) '
      'WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open()))', t);
  END LOOP;
END
$gate$;
-- <<< END CONNECTOR GATE <<<

-- §5.3 operations (farm version). §14 Q-T1 default A: read-only for bots.
DROP POLICY IF EXISTS operations_no_bot_insert ON public.operations;
CREATE POLICY operations_no_bot_insert ON public.operations AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operations_no_bot_update ON public.operations;
CREATE POLICY operations_no_bot_update ON public.operations AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (NOT (SELECT public.is_bot())) WITH CHECK (NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operations_no_bot_delete ON public.operations;
CREATE POLICY operations_no_bot_delete ON public.operations AS RESTRICTIVE FOR DELETE TO authenticated
  USING (NOT (SELECT public.is_bot()));

-- §5.2 step 3 operation_members (members list).
DROP POLICY IF EXISTS operation_members_no_bot_insert ON public.operation_members;
CREATE POLICY operation_members_no_bot_insert ON public.operation_members AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_members_no_bot_update ON public.operation_members;
CREATE POLICY operation_members_no_bot_update ON public.operation_members AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (NOT (SELECT public.is_bot())) WITH CHECK (NOT (SELECT public.is_bot()));
DROP POLICY IF EXISTS operation_members_no_bot_delete ON public.operation_members;
CREATE POLICY operation_members_no_bot_delete ON public.operation_members AS RESTRICTIVE FOR DELETE TO authenticated
  USING (NOT (SELECT public.is_bot()));

-- §5.3 / §14 Q-T2 default A: the 17 assistant_* tables and app_logs (18). Fails if one is missing.
DO $assistant$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'assistant_billing_policies', 'assistant_billing_reservations', 'assistant_billing_settlements',
    'assistant_billing_usage', 'assistant_conversations', 'assistant_execution_results',
    'assistant_field_mappings', 'assistant_proposal_revisions', 'assistant_proposals',
    'assistant_restore_fences', 'assistant_review_cards', 'assistant_review_confirmations',
    'assistant_session_checkpoints', 'assistant_session_locks', 'assistant_testing_audio',
    'assistant_testing_consents', 'assistant_transcript_turns', 'app_logs'] LOOP
    IF to_regclass(format('public.%I', t)) IS NULL THEN
      RAISE EXCEPTION '060: expected table public.% is missing', t;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS assistant_no_bot ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY assistant_no_bot ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT (SELECT public.is_bot())) WITH CHECK (NOT (SELECT public.is_bot()))', t);
  END LOOP;
END
$assistant$;

-- ============================================================================================
-- 8. §5.1 / §5.2 step 1 function replacements: the current bodies unchanged (pg_get_functiondef
--    from the PR A fixture, which matches 057/040/041/056 on main) plus one bot guard as the first
--    statement. Signature, SECURITY DEFINER, search_path and grants are kept (CREATE OR REPLACE
--    keeps the ACL). The 040/041 bodies keep search_path '' and call public.is_bot() qualified.
-- ============================================================================================

CREATE OR REPLACE FUNCTION public.claim_invite_by_token(p_token uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF public.is_bot() THEN RAISE EXCEPTION 'claim_invite_by_token: not available to a connected assistant' USING ERRCODE = '42501'; END IF;
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'claim_invite_by_token: not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.operation_members
  SET user_id = p_user_id,
      accepted_at = now(),
      invite_token = NULL,
      updated_at = now()
  WHERE invite_token = p_token
    AND user_id IS NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_pending_invite(p_email text, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF public.is_bot() THEN RAISE EXCEPTION 'claim_pending_invite: not available to a connected assistant' USING ERRCODE = '42501'; END IF;
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'claim_pending_invite: not authorized' USING ERRCODE = '42501';
  END IF;
  IF lower(auth.jwt() ->> 'email') IS DISTINCT FROM lower(p_email) THEN
    RAISE EXCEPTION 'claim_pending_invite: not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.operation_members
  SET user_id = p_user_id,
      accepted_at = now(),
      invite_token = NULL,
      updated_at = now()
  WHERE email = p_email
    AND user_id IS NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assistant_restore_prepare(p_operation uuid)
 RETURNS TABLE(outcome text, fence_token uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE installed_token uuid;
BEGIN
  IF public.is_bot() THEN RAISE EXCEPTION 'assistant_restore_prepare: not available to a connected assistant' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.operation_members WHERE operation_id = p_operation
    AND user_id = auth.uid() AND accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'restore-operation-membership-required' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'restore-read-committed-required';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('gtho-assistant-restore:' || p_operation::text, 0)) THEN
    RAISE EXCEPTION 'restore-authority-check-unavailable' USING ERRCODE = '55P03';
  END IF;
  IF EXISTS (SELECT 1 FROM public.assistant_restore_fences WHERE operation_id = p_operation) THEN
    RETURN QUERY SELECT 'restore-in-progress'::text, NULL::uuid; RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.assistant_session_checkpoints WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_execution_results WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_session_locks WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_billing_policies WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_billing_reservations WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_billing_usage WHERE operation_id = p_operation)
    OR EXISTS (SELECT 1 FROM public.assistant_billing_settlements WHERE operation_id = p_operation) THEN
    RETURN QUERY SELECT 'retained-authority'::text, NULL::uuid; RETURN;
  END IF;
  INSERT INTO public.assistant_restore_fences(operation_id) VALUES (p_operation)
    RETURNING assistant_restore_fences.fence_token INTO installed_token;
  RETURN QUERY SELECT 'prepared'::text, installed_token;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assistant_restore_finish(p_operation uuid, p_fence_token uuid)
 RETURNS TABLE(outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.is_bot() THEN RAISE EXCEPTION 'assistant_restore_finish: not available to a connected assistant' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.operation_members WHERE operation_id = p_operation
    AND user_id = auth.uid() AND accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'restore-operation-membership-required' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'restore-read-committed-required';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('gtho-assistant-restore:' || p_operation::text, 0)) THEN
    RAISE EXCEPTION 'restore-authority-check-unavailable' USING ERRCODE = '55P03';
  END IF;
  DELETE FROM public.assistant_restore_fences WHERE operation_id = p_operation AND fence_token = p_fence_token;
  IF FOUND THEN RETURN QUERY SELECT 'finished'::text;
  ELSE RETURN QUERY SELECT 'token-mismatch'::text; END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assistant_restore_abort(p_operation uuid, p_fence_token uuid)
 RETURNS TABLE(outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.is_bot() THEN RAISE EXCEPTION 'assistant_restore_abort: not available to a connected assistant' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.operation_members WHERE operation_id = p_operation
    AND user_id = auth.uid() AND accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'restore-operation-membership-required' USING ERRCODE = '42501';
  END IF;
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'restore-read-committed-required';
  END IF;
  IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('gtho-assistant-restore:' || p_operation::text, 0)) THEN
    RAISE EXCEPTION 'restore-authority-check-unavailable' USING ERRCODE = '55P03';
  END IF;
  DELETE FROM public.assistant_restore_fences WHERE operation_id = p_operation AND fence_token = p_fence_token;
  IF FOUND THEN RETURN QUERY SELECT 'aborted'::text;
  ELSE RETURN QUERY SELECT 'token-mismatch'::text; END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assistant_discard_empty_start(p_operation uuid, p_conversation uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  locked_id uuid;
BEGIN
  IF public.is_bot() THEN RAISE EXCEPTION 'assistant_discard_empty_start: not available to a connected assistant' USING ERRCODE = '42501'; END IF;
  IF p_operation IS NULL OR p_conversation IS NULL THEN
    RAISE EXCEPTION 'discard-empty-args-required';
  END IF;

  -- Always require a JWT user; no service_role / null-uid bypass.
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'discard-empty-auth-required' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.operation_members
    WHERE operation_id = p_operation
      AND user_id = (SELECT auth.uid())
      AND accepted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'discard-empty-membership-required' USING ERRCODE = '42501';
  END IF;

  -- Upfront restore-fence admission (same helper as other assistant writers).
  PERFORM public.assistant_assert_restore_unfenced(p_operation);

  -- Serialize on the conversation row (or no-op if already gone).
  SELECT c.id INTO locked_id
  FROM public.assistant_conversations c
  WHERE c.operation_id = p_operation AND c.id = p_conversation
  FOR UPDATE;
  IF locked_id IS NULL THEN
    RETURN 'discarded';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.assistant_transcript_turns
    WHERE operation_id = p_operation AND conversation_id = p_conversation
  ) THEN
    RAISE EXCEPTION 'discard-empty-refused-turns-exist';
  END IF;

  -- Never touch assistant_billing_* tables.
  -- Consent first: assistant_testing_consents FK is NO ACTION on conversation.
  DELETE FROM public.assistant_testing_consents
    WHERE operation_id = p_operation AND conversation_id = p_conversation;
  DELETE FROM public.voice_entry_attempts
    WHERE operation_id = p_operation AND conversation_id = p_conversation;
  DELETE FROM public.assistant_session_checkpoints
    WHERE operation_id = p_operation AND conversation_id = p_conversation;
  DELETE FROM public.assistant_session_locks
    WHERE operation_id = p_operation AND conversation_ref = p_conversation::text;
  DELETE FROM public.assistant_conversations
    WHERE operation_id = p_operation AND id = p_conversation;

  RETURN 'discarded';
END;
$function$
;

-- §5.2 step 1: the 056 body plus the bot block right after the early return (SECURITY INVOKER kept).
CREATE OR REPLACE FUNCTION public.guard_operation_member_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_admin boolean;
  v_owner boolean;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF OLD.role = 'bot' OR NEW.role = 'bot' THEN
    IF (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
      RAISE EXCEPTION 'operation_members: connected assistants are managed from Connected assistants' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.operation_id IS DISTINCT FROM OLD.operation_id THEN
    RAISE EXCEPTION 'operation_members: operation_id cannot change' USING ERRCODE = '42501';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN
    RAISE EXCEPTION 'operation_members: user_id and accepted_at are set only by the invite claim' USING ERRCODE = '42501';
  END IF;

  v_admin := public.is_operation_admin(OLD.operation_id);
  v_owner := public.is_operation_owner(OLD.operation_id);

  IF NOT v_admin THEN
    -- RLS already limits a non-admin to their own row; only profile fields may change.
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.is_dev IS DISTINCT FROM OLD.is_dev
       OR NEW.invite_token IS DISTINCT FROM OLD.invite_token
       OR NEW.invited_at IS DISTINCT FROM OLD.invited_at THEN
      RAISE EXCEPTION 'operation_members: only an owner or admin can change role, dev access or invites' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Owner is never granted or removed from the app (no transfer flow exists).
  IF NEW.role IS DISTINCT FROM OLD.role AND (OLD.role = 'owner' OR NEW.role = 'owner') THEN
    RAISE EXCEPTION 'operation_members: the owner role cannot be granted or removed here' USING ERRCODE = '42501';
  END IF;

  -- An admin can't change an owner's row (an unchanged replay, updated_at only, is allowed).
  IF NOT v_owner AND OLD.role = 'owner'
     AND (NEW.display_name, NEW.email, NEW.phone, NEW.role, NEW.is_dev, NEW.invite_token, NEW.invited_at)
         IS DISTINCT FROM
         (OLD.display_name, OLD.email, OLD.phone, OLD.role, OLD.is_dev, OLD.invite_token, OLD.invited_at) THEN
    RAISE EXCEPTION 'operation_members: an admin cannot change the owner' USING ERRCODE = '42501';
  END IF;

  -- Invite links belong to pending rows only (Regenerate).
  IF NEW.invite_token IS DISTINCT FROM OLD.invite_token AND OLD.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'operation_members: an accepted member has no invite link' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$
;

-- ============================================================================================
-- 9. Grants
-- ============================================================================================

-- New tables: nothing for PUBLIC/anon/authenticated by default, then the listed grants; service_role ALL.
DO $grants$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'connector_connections', 'connector_audit_events', 'onboarding_sessions', 'connector_calls',
    'connector_confirm_tokens', 'connector_writes', 'connector_gaps', 'connector_weekly_summaries',
    'connector_capture_optins', 'connector_capture_optin_log', 'connector_reviewers'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END
$grants$;
GRANT SELECT ON TABLE public.connector_connections       TO authenticated;
GRANT SELECT ON TABLE public.connector_audit_events      TO authenticated;
GRANT SELECT ON TABLE public.onboarding_sessions         TO authenticated;
GRANT SELECT ON TABLE public.connector_calls             TO authenticated;
GRANT SELECT ON TABLE public.connector_writes            TO authenticated;
GRANT SELECT ON TABLE public.connector_gaps              TO authenticated;
GRANT SELECT ON TABLE public.connector_weekly_summaries  TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.connector_capture_optins TO authenticated;
GRANT SELECT ON TABLE public.connector_capture_optin_log TO authenticated;

-- Helpers for policies and gtho-mcp.
REVOKE ALL ON FUNCTION public.is_bot()               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bot_operation_id()     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.connector_shape(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_bot()               TO authenticated;
GRANT EXECUTE ON FUNCTION public.bot_operation_id()     TO authenticated;
GRANT EXECUTE ON FUNCTION public.connector_shape(jsonb) TO authenticated;
-- >>> CONNECTOR GATE (separable; pending Tim's ack) >>>
REVOKE ALL ON FUNCTION public.connector_gate_open()   FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_gate_open() TO authenticated;
-- <<< END CONNECTOR GATE <<<

-- §7 RPCs: REVOKE PUBLIC, anon; GRANT authenticated.
REVOKE ALL ON FUNCTION public.connector_begin_call(text, text, text, text, text, jsonb, uuid)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.connector_finish_call(uuid, text, jsonb, integer, text, text, integer)       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text)  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.connector_consume_confirm_token(uuid, text, text, text)                     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.connector_finish_commit(uuid, text, jsonb)                                   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.connector_log_writes(uuid, jsonb)                                            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.connector_log_gap(uuid, text, text, text)                                    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.connector_review_calls(uuid, timestamptz, timestamptz, integer)              FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.connector_begin_call(text, text, text, text, text, jsonb, uuid)             TO authenticated;
GRANT EXECUTE ON FUNCTION public.connector_finish_call(uuid, text, jsonb, integer, text, text, integer)      TO authenticated;
GRANT EXECUTE ON FUNCTION public.connector_issue_confirm_token(uuid, text, text, text, jsonb, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.connector_consume_confirm_token(uuid, text, text, text)                    TO authenticated;
GRANT EXECUTE ON FUNCTION public.connector_finish_commit(uuid, text, jsonb)                                  TO authenticated;
GRANT EXECUTE ON FUNCTION public.connector_log_writes(uuid, jsonb)                                           TO authenticated;
GRANT EXECUTE ON FUNCTION public.connector_log_gap(uuid, text, text, text)                                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.connector_review_calls(uuid, timestamptz, timestamptz, integer)             TO authenticated;

-- Internal: connector_caller and the sweep are never executable by authenticated (C3).
REVOKE ALL ON FUNCTION public.connector_caller()                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.connector_retention_sweep(timestamptz)  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.connector_retention_sweep(timestamptz) TO service_role;

-- Trigger functions are not RPCs.
REVOKE ALL ON FUNCTION public.connector_refuse_change()           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.connector_capture_optin_log_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_operation_member_bot_pin()    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_operation_member_bot_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.connector_member_follow()           FROM PUBLIC, anon, authenticated;

-- ============================================================================================
-- 10. Stamp
-- ============================================================================================
UPDATE public.operations SET schema_version = 60 WHERE schema_version < 60;

COMMIT;
