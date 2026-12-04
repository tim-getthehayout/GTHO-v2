# #437 PR A — 060 schema doc: bot logins, connector capture and onboarding tables (P1a #551)

**Date:** 2026-12-03 | **Owner:** GTHO Design | **For:** GTHO Build (P1b #552 writes the file) | **Parent:** #437 (OI-0282) | **Slot:** **060**, held stamp. 058 stays empty.
**Status:** **LOCKED by Design**, including §14. Tim locked Q-T1–Q-T4 and acked the connector gate on card **t1966s7823** (8:05 AM ET, 2026-12-03). PR A review rulings Q-A–Q-D are in §16. Q-T3's per-farm switch is a PR B follow-up and is **not** in 060 (see §14).
**Authority:**
- Tim t1919u: FULL plan.
- Card t1915s7631: **Q1 A**, one 060 with every table. **Q2 A**, the bot gets every table except the farm version, the members list and the usage logs.
- t1927u: batched into 4 PRs. #437 comment 2621; child group comments 2542–2620.
- t1928u / t1929u: after Design PASS and merge, take one verified backup, then apply and release with no Tim card.
- Locked OI-0282 decisions, unchanged: Ts=B, Wr=C, Cp=A, Sf=A, Qp=B, Dl=A (card t1400s5504) and Sg=A′ (card t1405s5526). Client-neutral per card t1417s5582.
- Spike #550: **GO-A′, claim-first** (comment 2657; implications in #437 comment 2661). Hole routing: #388 comment 2654.
- Card **t1966s7823** (8:05 AM ET, 2026-12-03), Tim verbatim: gate — "Yes, add the connector gate on every table so bots only get in with the GTHO connector's key and are blocked otherwise"; Q-T1 — "No, the bot can't edit the farm record"; Q-T2 — "Yes, the bot gets none of the assistant tables or app logs"; Q-T3 — "Yes, the bot can see member names and ids, off by default"; Q-T4 — "Yes, setup sessions switch off after 7 days, extendable to a 30-day max". The schema-60 solo-release card step was skipped; release follows t1928u, immediately after the verified apply.

**Base:** `origin/main` `06f027b4`. Prod v2 is at **stamp 59**:
- 057 applied 2026-12-02 5:46 PM ET (ledger `20261202224623`).
- 059 applied 6:37 PM ET (ledger `20261202233747`).
- Schema 59 released in PR #577 at `5aa0b6b`.
- Catalog read SELECT-only on 2026-12-03 ~5:30 AM ET: 82 public tables, 296 policies, 0 restrictive policies, ledger 49 rows.
  - `operation_members_role_check` is `role IN ('owner','admin','team_member')`.
  - `pgcrypto` is installed in schema `extensions`. `pg_cron` and `pg_net` are available but not installed.
  - `operation_members.user_id` references `auth.users(id)` with no ON DELETE action.

**Supersedes:** the "060 notes" in the #550 handoff. The OI-0282 brief `FARM_CONNECTOR_2026-11-23.md` §4.2 fallback (GTHO-issued per-connection token) is **not built**; GO-A′ made it unnecessary.

---

## 0. What 060 is, in one paragraph

060 adds the role **`bot`** and enforces it in the database:
- A bot login is a member of exactly one farm.
- It can never become a person, claim an invite, create a farm, touch the members list or change the farm version.
- It can only reach farm data **through `gtho-mcp`**, via the connector gate (§4).

060 also adds every connector table the FULL plan needs (Q1 A):
- connections, the provisioning audit, confirm tokens, calls, writes, gaps, weekly summaries, capture opt-ins (with their log), reviewers and onboarding sessions;
- the insert-only capture RPCs, the reviewer read and the retention sweep.

Nothing here creates a bot or turns anything on. No bot row can exist until the go-live card (#563). Until then the gate has no key, so any bot JWT fails closed.

## 1. Rules carried in (do not re-decide)

| Code | Rule | Source |
|---|---|---|
| R-A′ | Only the bot's minted session calls `getAuthorizationDetails` / `approveAuthorization`, inside an owner-only edge function. The owner's page and session never call them. The `authorization_id` is a secret until claimed: claim it at once, never log it. TTL is 10 min (Auth default). | #550 Q1; comments 2657 / 2661 |
| R-REV | Disconnect does two things. It removes the bot's `operation_members` row (immediate RLS cut-off). It also revokes Auth with `ban_duration` (or global sign-out). **Never `banned_until`**, which the admin PUT ignores. Membership removal alone leaves the JWT valid until it expires. | #550 Q3 |
| R-REF | Nothing may depend on strict refresh-token reuse detection. | #550 Q2 |
| R-057 | 057 is applied and verified on prod, which is satisfied. The 047 + `app_logs` member INSERT checks and the `anon` revoke are the base that 060 builds on. 060 does not rewrite any 057 policy. | #388; ledger `20261202224623` |
| L1 | One bot login per farm (farm assistant). It belongs to that farm only, and RLS enforces it. | brief §2 |
| L3 | Onboarding uses a fresh per-session login, `bot` role, that farm only. It switches off at session end. | brief §5.2 |
| Wr=C / Dl=A | Every save is previewed and confirmed with a one-time token bound to the payload (10 min). Archive only, no hard delete. | brief §4.4 |
| Cp=A / Sf=A | Every call is captured. Raw rows are kept 90 days and weekly summaries are kept. A second farm's values are visible to reviewers only with that farm's withdrawable opt-in; otherwise they see a redacted view. | brief §5.1 |
| Slowbooks | Connection `label`, `created_by`, `last_used_at`, `revoked_at`. Rows deactivate and are **never deleted**, so labels stay meaningful in the audit. GTHO-issued secrets are **stored hashed and shown once**, with a short hint. Commits carry an `idempotency_key`. The connection **ends when the owner who made it is no longer an owner**. A `context` (whoami) tool exists, every response names the farm, and previews carry `left_blank` / `defaulted`. | #437 comment 2621; Slowbooks `api_tokens` prior art |

## 2. Q2 A in database terms

"Every table except farm version, members and usage logs" means the following.

| Area | Bot access after 060 | Mechanism |
|---|---|---|
| Farm data tables: every public table with `operation_id` not listed below (the 47 member-INSERT tables plus `calf_milk_feedings`, `milk_pickups`, `stored_feed_plans`, `stored_feed_plan_rows`, `stored_feed_plan_locks`, `dose_units`, `input_product_units`, `historical_animal_basis`, `historical_feedings`, `offline_voice_notes`, `voice_entry_attempts`, `submission_field_states`, `submission_repro_steps`; Build lists the exact set from the fixture in the PR body) | Same as an accepted member, through the existing policies. Only on its farm, and **only with the connector gate open**. | Existing 057/044/045/051/052/055 member policies plus the restrictive gate (§4) |
| `operations` (farm version) | **SELECT its own row only.** No INSERT, UPDATE or DELETE. The connector never shows `schema_version` as an editable column. | Existing SELECT policy; restrictive `NOT is_bot()` policies on INSERT/UPDATE/DELETE (§5.3). Default for §14 Q-T1. |
| `operation_members` (members) | **SELECT its own row only** (056 already limits non-admins to their own row). No INSERT, UPDATE or DELETE. | 056 SELECT; restrictive `NOT is_bot()` write policies; the guard trigger and the pin trigger (§5.2) |
| Usage logs: the eleven 060 tables (§6) | **None directly.** Writes go only through the capture RPCs (§7), and reads only through the context reply. | RLS on, no bot policy; the SELECT policies exclude `is_bot()` |
| In-app assistant tables (17 `assistant_*`) and `app_logs` | **None** (**Q-T2 A, locked** t1966s7823). | Restrictive `NOT is_bot()` FOR ALL on those 18 tables (§5.3) |
| `user_preferences` | Its own row only (existing). The connector exposes no tool for it. | Existing |
| `release_notes` | SELECT (existing, public read). No tool. | Existing |

## 3. The `bot` role and identity helpers

### 3.1 Role list

- Drop and recreate `operation_members_role_check` as `CHECK (role IN ('owner','admin','team_member','bot'))`.
- New `operation_members_bot_shape`: `CHECK (role <> 'bot' OR (user_id IS NOT NULL AND accepted_at IS NOT NULL AND invite_token IS NULL AND is_dev = false))`.
- New `CREATE UNIQUE INDEX operation_members_bot_user_unique ON public.operation_members (user_id) WHERE role = 'bot';`
- App side (#552): add `'bot'` to `VALID_ROLES` in `src/entities/operation-member.js`, so admins' pulls of bot rows validate.

### 3.2 `public.is_bot()` (the B1 helper)

```sql
CREATE OR REPLACE FUNCTION public.is_bot()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.operation_members m WHERE m.user_id = auth.uid() AND m.role = 'bot')
    OR EXISTS (SELECT 1 FROM public.connector_connections c WHERE c.bot_user_id = auth.uid()));
$$;
REVOKE ALL ON FUNCTION public.is_bot() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_bot() TO authenticated;
```

`is_bot()` is backed by the database, not by JWT claims. Connection rows are never deleted, so a login that was ever a bot **stays a bot**, even after Disconnect removed its membership. A disconnected bot with a still-unexpired access token therefore still can't bootstrap a farm or claim an invite. Policies call it as `(SELECT public.is_bot())`, so it runs once per statement (initPlan).

### 3.3 `public.bot_operation_id()`

`STABLE SECURITY DEFINER`, same `search_path`. It returns the `operation_id` of the caller's single accepted `bot` row, or NULL. Same grants as `is_bot()`. The capture RPCs use it to stamp the farm.

### 3.4 How a bot login is made (P2b builds it; the shape is fixed here)

The owner-only provisioning edge function (service role, audited) does this:

1. Creates the auth user:
   - email `bot-<connection_id>@gtho-bot.invalid`, no password, `email_confirm: true`;
   - `app_metadata = {"gtho_bot": true, "connection_id": "<id>", "operation_id": "<id>"}`;
   - `user_metadata = {"display_name": "<label>"}`.
2. Inserts the `connector_connections` row (§6.1).
3. Inserts the member row: `role 'bot'`, `display_name` = label, `email` = the bot email, `accepted_at = now()`.
4. Writes `connector_audit_events` `provision`.

The connection id is generated first, so the email can carry it. The minted session is signed out after approve (#550 Q1e). The app refuses any session whose `app_metadata.gtho_bot` is true, or whose membership role is `bot` (#552).

## 4. The connector gate (why it exists, and exactly what it is)

**Why.** The OAuth access token the client holds is an ordinary Supabase JWT. It works against PostgREST directly, not only through `gtho-mcp`. Without a gate, a connected client could:
- skip preview and confirm (Wr=C);
- skip capture (Cp=A);
- skip the per-call checks.

It still could not leave its farm, because RLS holds that line. The gate makes `gtho-mcp` the only door for bot logins. **Tim acked the gate** on card t1966s7823 (8:05 AM ET, 2026-12-03), verbatim: "Yes, add the connector gate on every table so bots only get in with the GTHO connector's key and are blocked otherwise." The 5 fenced blocks in 060 and 2 in the rollback stay in.

**What.**
- A private schema `connector_private`: `REVOKE ALL ON SCHEMA connector_private FROM PUBLIC, anon, authenticated` (the 044 `unit_private` pattern).
- Table `connector_private.gate_keys`:
  - `key_hash text PRIMARY KEY CHECK (key_hash ~ '^[0-9a-f]{64}$')`;
  - `label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60)`;
  - `created_at timestamptz NOT NULL DEFAULT now()`;
  - `revoked_at timestamptz`.
- Function `public.connector_gate_open() RETURNS boolean`, `STABLE SECURITY DEFINER SET search_path = public, pg_temp`. It is true when a non-revoked row has `key_hash = encode(extensions.digest(<header>, 'sha256'), 'hex')`, where `<header>` is `(nullif(current_setting('request.headers', true), '')::json ->> 'x-gtho-connector-key')`. If the header is missing it returns false and never raises. `REVOKE ALL FROM PUBLIC, anon; GRANT EXECUTE TO authenticated`.
- **Restrictive policy on every public base table** (all **93** after 060 = 82 + 11, see §6.8 / §11; an earlier draft of this sentence said 92), created by a `DO` loop over `pg_tables WHERE schemaname = 'public'`:
  `CREATE POLICY connector_gate ON public.<t> AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open())) WITH CHECK (NOT (SELECT public.is_bot()) OR (SELECT public.connector_gate_open()));`
  People are unaffected, because `is_bot()` is false for them. `service_role` and `postgres` bypass RLS.
- The capture RPCs check the gate themselves (§7), because definer functions bypass RLS.
- **The key:**
  - It is 32 random bytes, base64url, generated at go-live (#563).
  - It lives as the `gtho-mcp` secret `GTHO_CONNECTOR_GATE_KEY`, sent as header `x-gtho-connector-key` on every PostgREST/RPC call `gtho-mcp` makes.
  - Only its SHA-256 hex goes in `gate_keys`, inserted by Orchestrator under the go-live card.
  - **The key is never logged, never shown, and never reaches the client.** Rotation: insert the new hash, deploy the new secret, then set `revoked_at` on the old one.
- **Future tables:** the catalog test (§11.2 C1) fails if any public table lacks `connector_gate`. A later migration that adds a table must add the policy too.

## 5. Bot guards on existing objects (B2–B4)

### 5.1 Definer RPCs refuse bots (B2, widened)

Use `CREATE OR REPLACE` with the **current prod body unchanged**: Build copies `pg_get_functiondef` from the PR A fixture, which matches 057/040/041 on main. Then insert one guard as the first statement:
`IF public.is_bot() THEN RAISE EXCEPTION '<fn>: not available to a connected assistant' USING ERRCODE = '42501'; END IF;`
In 040/041 bodies that use `SET search_path = ''`, keep that and call `public.is_bot()` fully qualified. Keep each function's existing signature, `SECURITY DEFINER`, `search_path` and grants.

| Function | Why a bot must not run it |
|---|---|
| `claim_invite_by_token(uuid, uuid)` | The token path has no email binding (#388 ruling). |
| `claim_pending_invite(text, uuid)` | Belt and braces: the `.invalid` email already never matches. |
| `assistant_restore_prepare(uuid)` | A bot could fence its farm's assistant writes. |
| `assistant_restore_finish(uuid, uuid)` | Same family. |
| `assistant_restore_abort(uuid, uuid)` | Same family. |
| `assistant_discard_empty_start(uuid, uuid)` | In-app assistant state (Q-T2 default). |

Leave these unchanged and record them:
- `assistant_assert_restore_unfenced` (service_role only);
- `assistant_restore_write_guard` (trigger);
- the 056 helpers (needed inside policies; they return booleans only);
- `rls_auto_enable()`, the Supabase-managed event-trigger function that shows `anon` EXECUTE in the catalog but is not callable as an RPC.

### 5.2 `operation_members` (B3/B4)

1. **Guard function.** `CREATE OR REPLACE public.guard_operation_member_update()` with the 056 body. Immediately after the `current_user NOT IN ('authenticated','anon')` early return, insert:
   `IF OLD.role = 'bot' OR NEW.role = 'bot' THEN IF (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN RAISE EXCEPTION 'operation_members: connected assistants are managed from Connected assistants' USING ERRCODE = '42501'; END IF; RETURN NEW; END IF;`
   An unchanged replay from an admin's sync queue still passes.
2. **Pin trigger.** `operation_members_bot_pin`, `BEFORE INSERT OR UPDATE OF user_id, role, operation_id`, on every path (service role included). Function `public.guard_operation_member_bot_pin()`, `SECURITY DEFINER SET search_path = public, pg_temp`:
   - If `NEW.user_id` is NULL, return NEW.
   - If `NEW.role = 'bot'` and another row exists for `NEW.user_id`, raise `23514` `bot-login-one-farm`.
   - If `NEW.role <> 'bot'` and (a `bot` row exists for `NEW.user_id` with another id, or `connector_connections.bot_user_id = NEW.user_id`), raise `23514` `bot-login-not-a-person`. This also blocks a claim RPC binding a bot to a pending invite, even through the service role.
2a. **Bot-insert guard.** `operation_members_bot_insert_guard`, `BEFORE INSERT`, function `public.guard_operation_member_bot_insert()`: plain plpgsql, **not** SECURITY DEFINER, `SET search_path = public, pg_temp`. If `NEW.role = 'bot' AND current_user IN ('authenticated','anon')`, raise `42501` `operation_members: connected assistants are created by the connect step`. Only the service-role provisioning function creates bot rows. (Updates are covered by step 1.)
3. **Restrictive policies** `TO authenticated`:
   - `operation_members_no_bot_insert` FOR INSERT WITH CHECK `(NOT (SELECT public.is_bot()))`. This closes 056's bootstrap-owner branch (b) and its upsert branch (c) for bots.
   - `operation_members_no_bot_update` FOR UPDATE, USING and WITH CHECK the same.
   - `operation_members_no_bot_delete` FOR DELETE USING the same.
4. **Connection follow-up trigger.** `operation_members_connector_follow`, `AFTER DELETE OR UPDATE OF role, user_id, accepted_at`, FOR EACH ROW. Function `public.connector_member_follow()`, `SECURITY DEFINER SET search_path = public, pg_temp`:
   - **Bot row deleted:** `UPDATE connector_connections SET revoked_at = now(), revoke_reason = 'member_removed', revoked_by = auth.uid() WHERE bot_user_id = OLD.user_id AND revoked_at IS NULL`, plus an audit row `member_removed`.
   - **Ends-with-owner:** this fires when `OLD.role = 'owner'` and the row was deleted, or `NEW.role <> 'owner'`, or `NEW.user_id IS DISTINCT FROM OLD.user_id`, or `NEW.accepted_at IS NULL`. For each active connection with `operation_id = OLD.operation_id AND created_by = OLD.user_id`:
     - set `revoked_at = now()`, `revoke_reason = 'owner_left'`;
     - `DELETE FROM operation_members WHERE operation_id = OLD.operation_id AND user_id = c.bot_user_id AND role = 'bot'` (re-entry is a no-op because the row is already revoked);
     - write an audit row `owner_left`.
     - The connection then shows `auth_revoked_at IS NULL`, so the Auth revoke sweep (§8.3) bans the login.
   - A farm deletion cascades the member rows, so this trigger revokes every connection of that farm.

### 5.3 `operations` and the excluded tables

- `operations_no_bot_insert` (INSERT WITH CHECK), `operations_no_bot_update` (UPDATE USING/CHECK) and `operations_no_bot_delete` (DELETE USING): all `AS RESTRICTIVE TO authenticated`, `NOT (SELECT public.is_bot())`.
  - Today UPDATE and DELETE are already owner/admin or owner only, so these are defence in depth. INSERT is the real B3 fix (057 left it `WITH CHECK (true)`).
- `assistant_no_bot` `AS RESTRICTIVE FOR ALL TO authenticated USING/WITH CHECK (NOT (SELECT public.is_bot()))` on each of the 17 `assistant_*` tables (`assistant_billing_policies`, `assistant_billing_reservations`, `assistant_billing_settlements`, `assistant_billing_usage`, `assistant_conversations`, `assistant_execution_results`, `assistant_field_mappings`, `assistant_proposal_revisions`, `assistant_proposals`, `assistant_restore_fences`, `assistant_review_cards`, `assistant_review_confirmations`, `assistant_session_checkpoints`, `assistant_session_locks`, `assistant_testing_audio`, `assistant_testing_consents`, `assistant_transcript_turns`) and on `app_logs`: **18 tables** (Q-T2 A, locked t1966s7823). Build checks this list against `pg_tables` in the fixture and lists any difference in the PR body.

## 6. New tables (all `public`, RLS enabled, `REVOKE ALL FROM anon, authenticated`, then the grants listed; `service_role` ALL)

Conventions for every table below:
- `id uuid PRIMARY KEY DEFAULT gen_random_uuid()` unless stated.
- `created_at timestamptz NOT NULL DEFAULT now()`.
- `client text NOT NULL CHECK (client IN ('grok_bot','gtho_hosted','other'))` wherever `client` appears.
- No table here is in `BACKUP_TABLES`. These are operational telemetry and audit, not farm data (brief §5.1), so CP-55 export and CP-56 restore ignore them.
- None is in the client sync registry.

### 6.1 `connector_connections` (one row per bot login, ever)

| Column | Type / constraint |
|---|---|
| `operation_id` | `uuid NOT NULL`, **no FK** (the audit outlives a deleted farm), indexed |
| `kind` | `text NOT NULL CHECK (kind IN ('farm_assistant','onboarding'))` |
| `bot_user_id` | `uuid NOT NULL`, **no FK** (the auth user may be deleted later), indexed |
| `oauth_client_id` | `text NOT NULL` (the pre-registered OAuth client) |
| `client` | as above |
| `label` | `text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 60)` |
| `created_by` | `uuid NOT NULL` (the owner who approved) |
| `last_used_at` | `timestamptz` |
| `revoked_at` | `timestamptz` |
| `revoked_by` | `uuid` (NULL when revoked by a trigger or the sweep) |
| `revoke_reason` | `text CHECK (revoke_reason IN ('disconnect','owner_left','member_removed','onboarding_ended','onboarding_expired'))`; `CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))` |
| `auth_revoked_at` | `timestamptz` (when the Auth ban / sign-out succeeded); `CHECK (auth_revoked_at IS NULL OR revoked_at IS NOT NULL)` |
| `updated_at` | `timestamptz NOT NULL DEFAULT now()` |

Indexes:
- `UNIQUE (operation_id) WHERE kind = 'farm_assistant' AND revoked_at IS NULL` (L1);
- `UNIQUE (operation_id) WHERE kind = 'onboarding' AND revoked_at IS NULL`;
- `UNIQUE (bot_user_id) WHERE revoked_at IS NULL`;
- `UNIQUE (operation_id, lower(btrim(label))) WHERE revoked_at IS NULL`;
- `(bot_user_id)`.

There is **no DELETE** for anyone except the rollback. A trigger `connector_connections_no_delete` BEFORE DELETE raises `42501` unless `current_user = 'postgres'`.

Grants and RLS:
- `GRANT SELECT TO authenticated`.
- Policy `connector_connections_select` FOR SELECT TO authenticated USING `(public.is_operation_admin(operation_id) AND NOT (SELECT public.is_bot()))`. Owner and admin see the Connected assistants list.
- Writes come only from the service-role edge functions (provision, disconnect, onboarding start/end, sweep) and the definer triggers.

### 6.2 `connector_audit_events` (provisioning and lifecycle audit; insert-only)

| Column | Type / constraint |
|---|---|
| `operation_id` | `uuid NOT NULL` (no FK), indexed |
| `connection_id` | `uuid REFERENCES connector_connections(id)` (nullable for `refused`) |
| `actor_user_id` | `uuid` (the owner/admin, or NULL for system) |
| `action` | `text NOT NULL CHECK (action IN ('provision','reuse','approve','approve_failed','refused','disconnect','auth_revoked','owner_left','member_removed','onboarding_start','onboarding_end','onboarding_expired'))` |
| `client`, `oauth_client_id` | nullable here |
| `detail` | `jsonb NOT NULL DEFAULT '{}'` (no secrets, no `authorization_id`) |

- SELECT for `is_operation_admin(operation_id) AND NOT is_bot()`.
- Triggers `BEFORE UPDATE` and `BEFORE DELETE` raise `42501` unless `current_user = 'postgres'`, so the table is append-only even for `service_role`.

### 6.3 `connector_confirm_tokens` (Wr=C one-time tokens; hashed, shown once)

| Column | Type / constraint |
|---|---|
| `operation_id` | `uuid NOT NULL REFERENCES operations(id) ON DELETE CASCADE` |
| `connection_id` | `uuid NOT NULL REFERENCES connector_connections(id)` |
| `actor_user_id` | `uuid NOT NULL` (the bot) |
| `preview_call_id` | `uuid NOT NULL REFERENCES connector_calls(id) ON DELETE CASCADE` |
| `tool` | `text NOT NULL CHECK (tool IN ('insert','update','archive','bulk_insert','undo'))` |
| `target_table` | `text NOT NULL` |
| `payload_hash` | `text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$')` |
| `token_hash` | `text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$')` |
| `token_hint` | `text NOT NULL CHECK (char_length(token_hint) = 8)` |
| `label` | `text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120)` (one-line preview summary, e.g. "Insert 3 rows into animals") |
| `row_count` | `integer NOT NULL CHECK (row_count BETWEEN 1 AND 200)` |
| `read_versions` | `jsonb NOT NULL DEFAULT '{}'` (`{row_id: updated_at}` read at preview) |
| `expires_at` | `timestamptz NOT NULL`; `CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes')` |
| `consumed_at` | `timestamptz` |
| `commit_call_id` | `uuid REFERENCES connector_calls(id) ON DELETE SET NULL` |
| `idempotency_key` | `text CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 8 AND 128)` |
| `commit_status` | `text CHECK (commit_status IN ('pending','committed','failed'))`; `CHECK ((consumed_at IS NULL) = (commit_status IS NULL))` |
| `commit_result` | `jsonb` |

- Indexes: `UNIQUE (connection_id, idempotency_key) WHERE idempotency_key IS NOT NULL`; `(operation_id, created_at)`.
- **No SELECT policy for anyone.** Only the RPCs in §7.2 touch this table.
- The plain token is returned **once** by `connector_issue_confirm_token` and never stored.
- Token format: `gtc_` + base64url(32 random bytes from `extensions.gen_random_bytes`). `token_hint` = the 8 characters after `gtc_`. `token_hash` = `encode(extensions.digest(token, 'sha256'), 'hex')`.

### 6.4 `connector_calls` (Cp=A, one row per tool call)

| Column | Type / constraint |
|---|---|
| `operation_id` | `uuid NOT NULL REFERENCES operations(id) ON DELETE CASCADE` |
| `connection_id` | `uuid NOT NULL REFERENCES connector_connections(id)` |
| `actor_user_id` | `uuid NOT NULL` |
| `client` | as above (copied from the connection) |
| `oauth_client_id` | `text NOT NULL` |
| `onboarding_session_id` | `uuid REFERENCES onboarding_sessions(id) ON DELETE SET NULL` |
| `tool`, `tool_version`, `connector_version` | `text NOT NULL` each, `tool` ≤ 64 chars |
| `schema_version` | `integer NOT NULL` (the farm stamp at call time) |
| `intent` | `text NOT NULL CHECK (char_length(intent) BETWEEN 1 AND 500)` (the bot's one-line "what the farmer asked") |
| `intent_redacted` | `text NOT NULL CHECK (char_length(intent_redacted) <= 500)` (the same note with values removed, made by `gtho-mcp`: digits become `#`, quoted strings and names of farm entities found in `args` become `[name]`) |
| `args` | `jsonb NOT NULL DEFAULT '{}'`, `CHECK (octet_length(args::text) <= 262144)` |
| `status` | `text NOT NULL DEFAULT 'started' CHECK (status IN ('started','ok','error','refused'))` |
| `result_summary` | `jsonb`, same size check |
| `row_count` | `integer CHECK (row_count >= 0)` |
| `error_code` | `text` (≤ 64) |
| `error_message` | `text` (≤ 1000) |
| `latency_ms` | `integer CHECK (latency_ms >= 0)` |
| `preview_call_id` | `uuid REFERENCES connector_calls(id) ON DELETE SET NULL` (set on a commit) |
| `workflow_key` | `text` (≤ 64; e.g. `move_close`, `feed_check`, `delivery`; set by `gtho-mcp` from the tool + table) |
| `partial_sequence` | `boolean NOT NULL DEFAULT false` (set by the sweep, §8.2) |
| `finished_at` | `timestamptz` |

- Indexes: `(connection_id, created_at)`, `(operation_id, created_at)`, `(onboarding_session_id) WHERE onboarding_session_id IS NOT NULL`.
- SELECT policy `connector_calls_select` TO authenticated USING `(public.is_operation_member(operation_id) AND NOT (SELECT public.is_bot()))`, so farm members read their farm's rows (brief §5.1).
- `GRANT SELECT TO authenticated`. No client writes.
- Note the FK order: create `onboarding_sessions` before `connector_calls`, and `connector_calls` before `connector_confirm_tokens`.

### 6.5 `connector_writes` (before/after per committed row; feeds undo)

| Column | Type / constraint |
|---|---|
| `call_id` | `uuid NOT NULL REFERENCES connector_calls(id) ON DELETE CASCADE` |
| `operation_id` | `uuid NOT NULL REFERENCES operations(id) ON DELETE CASCADE` |
| `connection_id` | `uuid NOT NULL REFERENCES connector_connections(id)` |
| `onboarding_session_id` | `uuid REFERENCES onboarding_sessions(id) ON DELETE SET NULL` |
| `source_document` | `text CHECK (char_length(source_document) <= 200)` |
| `entity` | `text NOT NULL` (the table name) |
| `row_id` | `uuid NOT NULL` (no FK) |
| `op` | `text NOT NULL CHECK (op IN ('create','update','archive','undo'))` |
| `before` | `jsonb` (NULL on create) |
| `after` | `jsonb` (NULL never; on archive it is the archived row) |

- Indexes: `(call_id)`, `(operation_id, entity, row_id)`, `(onboarding_session_id) WHERE onboarding_session_id IS NOT NULL`.
- SELECT and grants as for `connector_calls`.

### 6.6 `connector_gaps`

| Column | Type / constraint |
|---|---|
| `call_id` | `uuid REFERENCES connector_calls(id) ON DELETE CASCADE` |
| `operation_id` | `uuid NOT NULL REFERENCES operations(id) ON DELETE CASCADE` |
| `connection_id` | `uuid NOT NULL REFERENCES connector_connections(id)` |
| `asked`, `asked_redacted` | `text NOT NULL`, ≤ 1000 each |
| `reason` | `text NOT NULL`, ≤ 1000 |

Index `(operation_id, created_at)`. SELECT and grants as for `connector_calls`.

### 6.7 `connector_weekly_summaries` (kept indefinitely)

- Columns, with PK `(operation_id, week_start, tool, client)`:
  - `operation_id uuid NOT NULL REFERENCES operations(id) ON DELETE CASCADE`;
  - `week_start date NOT NULL` (ISO Monday, UTC);
  - `tool text NOT NULL`, `client text NOT NULL`;
  - `calls`, `ok`, `errors`, `refused`, `commits`, `rows_written`, `gaps`, `partial_sequences` (all `integer NOT NULL DEFAULT 0`);
  - `p50_latency_ms`, `p95_latency_ms` (`integer`);
  - `created_at`.
- SELECT and grants as for `connector_calls`. Written only by the sweep.

### 6.8 `connector_capture_optins` (Sf=A)

- Columns:
  - `operation_id uuid PRIMARY KEY REFERENCES operations(id) ON DELETE CASCADE`;
  - `opted_in boolean NOT NULL`;
  - `decided_at timestamptz NOT NULL DEFAULT now()`;
  - `decided_by uuid NOT NULL`;
  - `updated_at`.
- Withdrawing sets `opted_in = false` with new `decided_*` values. The history is not written to `connector_audit_events` (that table is for connections); it lives in `connector_capture_optin_log`, described next.
- `connector_capture_optin_log` (`id`, `operation_id` FK cascade, `opted_in`, `decided_by`, `created_at`), written by an AFTER INSERT OR UPDATE trigger on the opt-in table. Append-only via the same no-update/no-delete triggers as §6.2.
- RLS:
  - SELECT for `is_operation_member(operation_id) AND NOT is_bot()`;
  - INSERT and UPDATE for `is_operation_admin(operation_id) AND NOT is_bot()`, with WITH CHECK `decided_by = (SELECT auth.uid())`;
  - no DELETE.
- `GRANT SELECT, INSERT, UPDATE TO authenticated` on the opt-in table; `GRANT SELECT` on the log.
- A farm with no row is **not opted in**.
- **Owner assumption (Q-C).** The log's `ON DELETE CASCADE` from `operations` (and the same cascade on the other 060 tables that reference `operations`) runs as the **table owner**. On prod that is `postgres`, which is also the only role `connector_refuse_change` lets through, so a farm deletion can remove append-only rows. A non-`postgres` owner would block farm deletion. The 060 harness tests this assumption. A later hardening may let the trigger allow a cascade when the parent operation row is already gone; that is not required for 060.
- This makes **11 new public tables in total**. The counts in §11–§12 use 93 = 82 + 11.

### 6.9 `connector_reviewers` (who may use the reviewer view, Sf=A)

- Columns: `user_id uuid PRIMARY KEY`, `note text NOT NULL` (≤ 120), `created_at`.
- RLS on, **no policies**, no grants to `authenticated`. Rows are added only by `service_role` under a Tim card (go-live, #563/#561).

### 6.10 `onboarding_sessions` (L3/L4; used in PR D)

| Column | Type / constraint |
|---|---|
| `operation_id` | `uuid NOT NULL REFERENCES operations(id) ON DELETE CASCADE` |
| `connection_id` | `uuid NOT NULL UNIQUE REFERENCES connector_connections(id)` |
| `bot_user_id` | `uuid NOT NULL` |
| `client` | as above |
| `started_by` | `uuid NOT NULL` (the owner) |
| `started_at` | `timestamptz NOT NULL DEFAULT now()` |
| `expires_at` | `timestamptz NOT NULL`; `CHECK (expires_at > started_at AND expires_at <= started_at + interval '30 days')` (the exact default length is §14 Q-T4) |
| `ended_at`, `ended_by` | `timestamptz`, `uuid` |
| `status` | `text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','expired'))`; `CHECK ((status = 'active') = (ended_at IS NULL))` |
| `source_documents` | `jsonb NOT NULL DEFAULT '[]'` (array of `{label, kind, received_at}`; no file contents) |
| `audit_signed_off_at`, `audit_signed_off_by` | `timestamptz`, `uuid` |
| `full_log_consent` | `boolean NOT NULL DEFAULT false` |
| `full_log_consent_at` | `timestamptz`; `CHECK (full_log_consent = false OR full_log_consent_at IS NOT NULL)` |
| `updated_at` | `timestamptz NOT NULL DEFAULT now()` |

- Index `UNIQUE (operation_id) WHERE status = 'active'`.
- SELECT for `is_operation_member(operation_id) AND NOT is_bot()`. Writes go only through the service-role edge functions (P6a start/end, P6c sign-off).

## 7. Capture and token RPCs (insert-only for the bot; `SECURITY DEFINER SET search_path = public, pg_temp`; `REVOKE ALL FROM PUBLIC, anon`; `GRANT EXECUTE TO authenticated`)

### 7.0 The shared gate: `public.connector_caller()`

This is an internal helper, also `SECURITY DEFINER`. It has **no grant to authenticated**; only the RPCs below call it. It returns the caller's active `connector_connections` row or raises `42501` with one of these messages (`gtho-mcp` maps them to tool error codes):

| Check, in order | Message |
|---|---|
| `auth.uid()` is not NULL and `is_bot()` | `not-a-connected-assistant` |
| `connector_gate_open()` | `connector-gate-closed` |
| Exactly one accepted `bot` membership (the one-farm pin, re-checked on every call) | `one-farm-per-account` |
| An active connection (`revoked_at IS NULL`) for `auth.uid()` on that operation | `not-connected` |
| `auth.jwt() ->> 'client_id'` = `connection.oauth_client_id` | `wrong-client` |
| For `kind = 'onboarding'`: the session is `active` and `expires_at > now()` | `onboarding-session-ended` |

### 7.1 Call lifecycle

- **`connector_begin_call(p_tool text, p_tool_version text, p_connector_version text, p_intent text, p_intent_redacted text, p_args jsonb, p_preview_call_id uuid DEFAULT NULL) RETURNS jsonb`**
  1. Runs `connector_caller()`.
  2. Applies the rate limits:
     - 60 calls in the last 60 s per connection gives `rate_limited_minute`;
     - 5,000 in the last 24 h gives `rate_limited_day`.
     - A refused call is still inserted with `status = 'refused'` and `error_code` set.
  3. Inserts the `connector_calls` row, stamping `operation_id`, `connection_id`, `actor_user_id`, `client`, `oauth_client_id`, `onboarding_session_id` and `schema_version` from the database. **Never from arguments.**
  4. Sets `last_used_at = now()` on the connection when it is NULL or older than 60 s.
  5. Returns:
     `{call_id, allowed, refusal, farm: {operation_id, operation_name, farms: [{id, name}]}, connection: {id, kind, label, client, created_at}, onboarding_session: {id, expires_at} | null, schema_version}`.
  - This reply feeds the `context` tool and the farm envelope (§10).
- **`connector_finish_call(p_call_id uuid, p_status text, p_result_summary jsonb, p_row_count integer, p_error_code text, p_error_message text, p_latency_ms integer) RETURNS void`**
  - It may run once per call: the row must have `status = 'started'`, the same `actor_user_id`, and `created_at > now() - interval '5 minutes'`; otherwise it raises `42501`.
  - It sets the result columns and `finished_at`. No other column can change.

### 7.2 Confirm tokens (Wr=C)

- **`connector_issue_confirm_token(p_preview_call_id uuid, p_tool text, p_target_table text, p_payload_hash text, p_read_versions jsonb, p_row_count integer, p_label text) RETURNS jsonb`**
  - The preview call must belong to the caller and still be `started`.
  - It inserts the token row with `expires_at = now() + interval '10 minutes'`.
  - It returns `{token, token_id, token_hint, expires_at}`. That is the only time the plain token exists.
- **`connector_consume_confirm_token(p_commit_call_id uuid, p_token text, p_payload_hash text, p_idempotency_key text) RETURNS jsonb`**
  - It finds the row by `token_hash` under `SELECT … FOR UPDATE`, and requires `connection_id` = the caller's connection.
  - It returns `{status, token_id, read_versions, commit_result}`. `status` is one of:

| Condition | `status` |
|---|---|
| No row, or another connection's row | `not_found` |
| `now() >= expires_at` and not consumed | `expired` |
| `payload_hash` differs (tamper) | `mismatch` (the token is not consumed) |
| Not consumed | Sets `consumed_at`, `idempotency_key`, `commit_call_id`, `commit_status = 'pending'`. Returns `ok`. |
| Consumed, same `idempotency_key`, `commit_status = 'committed'` | `replay` with the stored `commit_result`. `gtho-mcp` returns it as the commit answer and writes nothing. |
| Consumed, same key, `commit_status` is `failed`, or `pending` and `consumed_at < now() - interval '60 seconds'` | `ok` again: a retry is allowed and `commit_call_id` moves to the new call. |
| Consumed, different key, or `pending` and younger than 60 s | `used` |

- **`connector_finish_commit(p_token_id uuid, p_status text, p_result jsonb) RETURNS void`**
  - Same caller, row in `pending`. Sets `commit_status` (`committed` or `failed`) and `commit_result`.
- **Payload hash** (computed by `gtho-mcp` at preview and at commit, and compared in the DB): lower-case hex SHA-256 of the canonical JSON (keys sorted at every depth, no whitespace, UTF-8) of `{operation_id, actor_user_id, tool, table, rows, read_versions}`. Server-set ids for inserted rows are chosen at preview and are part of `rows`, so a retried commit writes the same ids.

### 7.3 Writes and gaps

- **`connector_log_writes(p_call_id uuid, p_rows jsonb) RETURNS integer`**
  - `p_rows` is an array of `{entity, row_id, op, before, after, source_document}`, at most 200 entries.
  - The call must be the caller's, with `tool IN ('commit','undo','bulk_insert')`, and created in the last 5 minutes.
  - It stamps `operation_id`, `connection_id` and `onboarding_session_id` from the call row and returns the count.
- **`connector_log_gap(p_call_id uuid, p_asked text, p_asked_redacted text, p_reason text) RETURNS uuid`**
  - The call must be the caller's.
  - It stamps the operation and connection.

### 7.4 Reviewer read (Sf=A; used by #561)

**`connector_review_calls(p_operation_id uuid, p_from timestamptz, p_to timestamptz, p_limit integer DEFAULT 500) RETURNS SETOF jsonb`**
- The caller must be (an accepted non-bot member of `p_operation_id`) or (a row in `connector_reviewers`); otherwise `42501`. Bots are always refused.
- Full values are returned when the caller is a member, or the farm has `connector_capture_optins.opted_in = true`. Otherwise it is the **redacted shape**:
  - `intent` is replaced by `intent_redacted`;
  - `args`, `result_summary` and `error_message` are replaced by `public.connector_shape(x)`.
- `connector_shape(jsonb) RETURNS jsonb`, `IMMUTABLE`, plain SQL/plpgsql, no definer:
  - objects keep their keys with shaped values;
  - arrays become the shape of their first element plus `"__count": n`;
  - strings become `"<text>"`, numbers `"<number>"`, booleans `"<bool>"`; null stays null.
- `p_limit` is capped at 500. The order is `created_at DESC`.

## 8. Retention, summaries and the Auth revoke sweep

### 8.1 Schedule (P4b; decided here)

- **pg_cron** (available on prod, not installed). The extension install and the one `cron.schedule('connector-retention', '17 3 * * *', 'SELECT public.connector_retention_sweep()')` are a **go-live step (#563)**. They are not in 060, which keeps the 060 apply free of extension changes.
- Until then, Build's tests call the function directly.

### 8.2 `public.connector_retention_sweep(p_now timestamptz DEFAULT now()) RETURNS jsonb`

- `SECURITY DEFINER`; `REVOKE ALL FROM PUBLIC, anon, authenticated`; `GRANT EXECUTE TO service_role`.
- It is idempotent and runs in one transaction. In order:
  1. **Partial sequences.** For calls older than 10 minutes with `workflow_key IS NOT NULL` and `partial_sequence = false`: set `partial_sequence = true` when no later call of the same connection, inside 10 minutes, completes the workflow. The completion map is a constant table in the function: `move_close` needs both a closing window update and an opening window insert; `feed_check` needs a check plus ≥ 1 item; `delivery` needs an entry plus a batch adjustment.
  2. **Roll up** every complete ISO week (Monday 00:00 UTC to Monday) older than the current one into `connector_weekly_summaries`, using `INSERT … ON CONFLICT DO UPDATE`.
  3. **Delete** `connector_calls` (cascades to its writes and gaps) where `created_at < p_now - interval '90 days'`, **except** rows whose `onboarding_session_id` points to a session with `audit_signed_off_at IS NULL`, or `audit_signed_off_at > p_now - interval '90 days'`. Those stay until 90 days after sign-off (brief §5.1).
  4. **Delete** `connector_confirm_tokens` where `created_at < p_now - interval '90 days'`.
  5. **Expire onboarding sessions.** For each `active` session with `expires_at <= p_now`: set `status = 'expired'` and `ended_at = p_now`. Set the connection to `revoked_at = p_now`, `revoke_reason = 'onboarding_expired'`. Delete the bot member row and write an audit row.
- It returns counts per step.
- It never touches `connector_connections` (except step 5), `connector_audit_events`, the opt-ins or the summaries.

### 8.3 Auth revoke sweep (P2c builds; the rule is fixed here)

- The Disconnect edge function (owner/admin JWT; service role inside) does this in order:
  1. Sets `revoked_at`, `revoke_reason = 'disconnect'`, `revoked_by`.
  2. Deletes the bot member row.
  3. Calls Auth admin `PUT /admin/users/{bot_user_id}` with **`ban_duration: "876000h"`**, then a best-effort global sign-out.
  4. On success, sets `auth_revoked_at = now()`.
  5. Writes the audit rows `disconnect` and `auth_revoked`.
- If step 3 fails, the row keeps `auth_revoked_at IS NULL`.
- **Every connection with `revoked_at IS NOT NULL AND auth_revoked_at IS NULL`** (Disconnect retries, `owner_left`, `member_removed`, `onboarding_*`) is retried:
  - by the same function each time the Connected assistants list loads;
  - by a scheduled edge-function call registered at go-live.
- Bot auth users are **never deleted**: the ban keeps the audit labels meaningful and `is_bot()` stable. (`operation_members.user_id` has no ON DELETE action, so a delete would fail while a membership exists anyway.)

## 9. Held stamp, client pieces, CP-55/56

The file is `supabase/migrations/060_bot_connector.sql`. Write it in this order inside one `BEGIN … COMMIT`:
1. The private schema and gate.
2. The role CHECK, shape CHECK and unique index.
3. The tables, in FK order: connections, audit, onboarding_sessions, calls, tokens, writes, gaps, summaries, opt-ins, opt-in log, reviewers.
4. `is_bot` / `bot_operation_id` / `connector_shape` / `connector_gate_open` / `connector_caller`.
5. The RPCs.
6. The triggers.
7. The restrictive policies: `connector_gate` loop, then `operations`, `operation_members`, `assistant_no_bot`.
8. The §5.1 function replacements.
9. The grants.
10. `UPDATE public.operations SET schema_version = 60 WHERE schema_version < 60;`

Header comment in the 057 style: written only, not applied; the apply gate is Design PASS plus one verified backup, with no card (t1928u); the rollback is `tests/sql/060-bot-connector-rollback.sql`.

Client pieces (#552):
- `HELD_SCHEMA_VERSIONS = [60]`.
- `STAGED_COLUMNS[60] = {}`, an empty proof. The 060 tables are not in backups, so `STAGED_TABLES` gets no entry.
- `BACKUP_MIGRATIONS[59]`: a stamp-only 59 → 60 step ("060 bot connector: no backup shape change").
- `RELEASED_SCHEMA_VERSION` stays 59 until the apply is verified.
- `VALID_ROLES` gets `bot`.
- App refusal at sign-in and boot. If `session.user.app_metadata.gtho_bot === true`, or any pulled membership for the user has `role === 'bot'`:
  - sign out at once;
  - clear the local cache (the #478 scope wipe);
  - show i18n `auth.botLoginRefused` = "This login belongs to a connected assistant. It can't open the GTHO app."
- Manage members (`member-management.js`) leaves out `role = 'bot'` rows and never offers `bot` in a role picker.
- No other UI change in PR A.

**CP-55/56:** no change. `operation_members` is already outside backups (`backup-export.js` excludes it), and none of the 11 new tables is added to `BACKUP_TABLES`. A CP-56 restore neither writes nor reads them.

## 10. Tool contract (P2a / P3a / P3b / P4a / P6; fixed here so PR B–D invent nothing)

**Transport.** `gtho-mcp` is a Supabase Edge Function using MCP over Streamable HTTP, with OAuth protected-resource metadata pointing at the Supabase Auth OAuth server.
- Every request carries the bot JWT.
- The function never uses the service role for farm data.
- It sends `x-gtho-connector-key` on every PostgREST and RPC call.

**Every tool call:**
1. `connector_begin_call`.
2. If `allowed = false`, return the refusal.
3. Run the tool as the bot under RLS.
4. `connector_finish_call`.

**Envelope.** Every response is `{farm: {operation_id, operation_name, farms}, connection: {label, kind}, schema_version, connector_version, tool_version, call_id, result | error}`. "Every response names its farm" is this `farm` object. The template instructions (P5a) tell the assistant to say the farm name when it reports a save.

**Required argument on every tool:** `intent` (string, 1–500), the one-line note of what the farmer asked.

| Tool | Args (besides `intent`) | Result | PR |
|---|---|---|---|
| `context` | none | `{farm, connection, onboarding_session, limits: {per_minute: 60, per_day: 5000, bulk_rows: 200, page_rows: 500}, tables: [names the bot may use], schema_version, ceiling}` (the whoami tool) | B |
| `list_tables` | none | `[{table, writable, archivable, has_entity_module}]` | B |
| `describe` | `table` | Columns from entity `FIELDS` plus plain meanings and units. `schema_version` is hidden on `operations`. | B |
| `list` | `table`, `filters` (eq/in/gte/lte/is_null on listed columns), `order`, `page_size ≤ 500`, `cursor` | `{rows, next_cursor}` | B |
| `get` | `table`, `id` | `{row}` or `not_found` | B |
| `insert` / `update` / `archive` | `table`, `rows` (≤ 200) | **Preview:** `{label, rows: [{before, after, left_blank: [column], defaulted: [{column, value, source: 'entity.create' | 'db_default'}], validation: [{column, message}]}], token, token_hint, expires_at}`. Nothing is saved. | C |
| `commit` | `token`, `idempotency_key` (8–128 chars; one per farmer "yes") | `{status: 'committed', rows}`, or an error: `token_expired` / `token_used` / `token_mismatch` / `conflict` (a stale `updated_at`) / `schema_ahead` / `restore_in_progress` / `validation` | C |
| `report_gap` | `asked`, `reason` | `{gap_id}` | C |
| `file_feedback` | `area`, `text` | Writes `submissions` as the bot, through the normal preview/commit | C |
| Named reads | brief §4.3: the existing three plus `event_feed_outlook`, `paddock_readiness`, `feed_inventory` (later `dmi_target_vs_actual`, OI-0280) | Results from `src/calcs` only | C |
| `start_onboarding_session` / `end_onboarding_session`, `bulk_insert`, `onboarding_checklist` | per brief §5.3 | | D |

- **Tables offered:** every table in §2 marked as farm data, plus `operations` as read-only. Never offered: `operation_members`, the 11 connector/onboarding tables, `assistant_*`, `app_logs`, `user_preferences`, `release_notes`.
- **Writes:** the server sets `id`, `operation_id` and `farm_id`; the model never supplies them.
- **Commit sequence:**
  1. `connector_consume_confirm_token`.
  2. Re-read every target row and compare `updated_at` with `read_versions`. Any difference gives `conflict` and `connector_finish_commit(failed)`.
  3. Refuse if `operations.schema_version` is above the compiled ceiling (`schema_ahead`).
  4. Refuse while a restore fence exists (`restore_in_progress`). The bot must **not** SELECT `assistant_restore_fences` (Q-T2 / `assistant_no_bot` would make every commit look fenced). PR C calls `public.connector_restore_in_progress()`, a narrow `SECURITY DEFINER` helper that returns only a boolean for the caller's farm (`bot_operation_id()`), with no fence row contents. `REVOKE ALL FROM PUBLIC, anon`; `GRANT EXECUTE TO authenticated`. If the helper is missing, `gtho-mcp` fails the commit as an error, not as `restore_in_progress`. The helper is added in PR C (or as a small 060 follow-up before apply); it is not required to land 060.
  5. Write the rows.
  6. `connector_log_writes`.
  7. `connector_finish_commit(committed)`.
- **Error codes:** `not_connected`, `one_farm_per_account`, `wrong_client`, `connector_gate_closed`, `rate_limited`, `schema_ahead`, `conflict`, `token_expired`, `token_used`, `token_mismatch`, `not_found`, `validation`, `table_not_allowed`, `restore_in_progress`, `onboarding_session_ended`.

## 11. Tests

### 11.1 Harness

**`tests/sql/run-bot-connector-060.mjs`** (new; the PGlite 0.5.15 pattern of `run-insert-rls.mjs`):
- Apply migrations 001–059 as on main, then 060.
- Apply as a **NOSUPERUSER applier that owns the public tables**, the same realism as the 057 B1 fix. A superuser apply is not enough.
- Simulate `auth.uid()` and `auth.jwt()` through `request.jwt.claims`, and the gate header through `set_config('request.headers', …)`.
- Fixture:
  - Farms A and B, each with an owner, an admin, a team member and a pending invite.
  - Bot A and bot B (service-role-created member rows plus connection rows), each with the right `client_id` claim.
  - A revoked bot C: its connection is revoked and its membership removed.
  - A non-member user, and anon.
  - One gate key row; requests with no header, with a wrong header, and with the right one.
- Wire it into `.github/workflows/deploy.yml` next to `run-insert-rls.mjs`, PGlite only, opening no URL.
- **`run-member-rls.mjs` and `run-insert-rls.mjs` must still pass with 060 applied** (056/057 regression).

### 11.2 Matrix (each cell is a numbered assertion; counts are checked with a privileged `count(*)`, never through RETURNING; T1 from #388)

| # | Actor | Action | Expected |
|---|---|---|---|
| M1 | bot A, gate open | SELECT `events` / `animals` / `locations` / `batches` / `event_feed_checks` / `milk_pickups` | Farm A rows only |
| M2 | bot A, gate open | INSERT/UPDATE/DELETE on those, farm A | Allowed (existing member rules) |
| M3 | bot A, gate open | INSERT with `operation_id` = farm B (plain insert, no RETURNING) | `42501`; privileged count of farm B unchanged (the spike Q6(i) rerun, B5) |
| M4 | bot A, **no header** or a wrong header | SELECT farm A tables | 0 rows; INSERT `42501` |
| M5 | owner A, no header | SELECT/INSERT on farm A | Unchanged from today (people are not gated) |
| M6 | bot A | `operations` SELECT | Its farm only. INSERT a new operation: `42501`. UPDATE `schema_version` or `name`: 0 rows/`42501`. DELETE: denied |
| M7 | bot A | `operation_members` SELECT | Its own row only. INSERT bootstrap owner into its new operation: `42501`. UPDATE its display_name: `42501`. DELETE: denied |
| M8 | admin A | Change a team member to `bot` / change a bot row's name / insert a `bot` row | `42501` each |
| M9 | service role | Insert a second membership for bot A (any farm, any role) | `23514 bot-login-one-farm`. Insert a `team_member` row for bot A's user: `23514 bot-login-not-a-person` |
| M10 | bot A | `claim_invite_by_token` with farm B's token; `claim_pending_invite` with farm B's email | `42501`; the invite row is unchanged (the spike Q6(ii) rerun, B5) |
| M11 | bot A | `assistant_restore_prepare/finish/abort`, `assistant_discard_empty_start` | `42501` |
| M12 | bot A | any `assistant_*` table or `app_logs` | 0 rows / `42501` |
| M13 | bot A | SELECT on any of the 11 connector tables | 0 rows |
| M14 | owner A / admin A / team A | SELECT `connector_connections` | owner/admin: farm A rows; team: 0 |
| M15 | team A | SELECT `connector_calls` / `writes` / `gaps` / `summaries` / `onboarding_sessions` | Farm A rows; farm B 0 |
| M16 | owner/team/anon | any `connector_*` RPC | `42501 not-a-connected-assistant` (anon: permission denied) |
| M17 | bot C (revoked, no membership) with a valid JWT | `connector_begin_call`; bootstrap a new operation + owner row; claim RPCs | `42501` for every one |
| M18 | bot A, wrong `client_id` claim | `connector_begin_call` | `42501 wrong-client` |
| M19 | bot A | 61st call within 60 s | `allowed = false`, `rate_limited_minute`; the row is logged `refused` |
| M20 | bot A | Token lifecycle: issue, then consume with the wrong hash → `mismatch`; consume → `ok`; consume again with the same key after `committed` → `replay`; with another key → `used`; after expiry (`expires_at` set to the past by the privileged fixture) → `expired`; farm B's token → `not_found` | As written |
| M21 | bot A | `connector_finish_call` twice; on another actor's call; after 5 min | Second and other: `42501` |
| M22 | owner A | Delete owner A's member row (privileged, simulating owner removal) | A's connection gets `revoked_at` with `owner_left`; bot A's member row is gone; audit row written; bot A's next `begin_call` gives `42501` |
| M23 | owner A | Delete bot A's member row | Connection `member_removed` |
| M24 | anyone | DELETE on `connector_connections` / UPDATE or DELETE on `connector_audit_events` or the opt-in log (service role included) | `42501` |
| M25 | reviewer R (not a member of B) | `connector_review_calls(B)` | Redacted while B has no opt-in; full after B opts in; redacted again after withdraw |
| M26 | admin B | Opt in / withdraw | Allowed; log rows appended. Team B: `42501` |
| M27 | service role | `connector_retention_sweep()` on a fixture with 100-day-old calls, a signed-off and an unsigned onboarding session, a complete week, an incomplete `move_close` and an expired session | Deletes, keeps, rolls up, flags and expires exactly as §8.2; a second run changes nothing |

### 11.3 Catalog tests (same harness)

- **C1:** every public base table has the restrictive `connector_gate` policy (93 of 93).
- **C2:** every public `SECURITY DEFINER` function either has `anon` EXECUTE false, or is `rls_auto_enable`. Every one that `authenticated` can execute is in the allow-list:
  - the 056 helpers;
  - `is_bot`, `bot_operation_id`, `connector_gate_open`;
  - the §7 RPCs;
  - the 6 guarded functions of §5.1, whose bodies contain `is_bot()`.
  - The 7 service-role-only `assistant_*` functions from 040 (`lock_*`, `billing_*`, `cleanup_finished`, `assert_restore_unfenced`) stay without an `authenticated` grant.
- **C3:** `connector_caller` and `connector_retention_sweep` are not executable by `authenticated`.
- **C4:** the 11 new tables have RLS on and no `anon` privilege. `connector_reviewers` and `connector_confirm_tokens` have no policy.
- **C5:** 057's V2 (one open INSERT policy, `operations`) and V5 (0 anon-writable tables) still hold.
- **C6:** applying 060 twice is safe (`IF NOT EXISTS` / `CREATE OR REPLACE` / `DROP POLICY IF EXISTS` before each `CREATE POLICY`), and the catalog is unchanged on the second run.
- **C7:** the rollback script (§12.6) returns the catalog to the 059 snapshot, with the stamp back to 59.

### 11.4 Unit tests (Node; both versions)

- `tests/unit/bot-connector-060-held.test.js`: the held markers (60 held, ceiling 59, `STAGED_COLUMNS[60]` empty, `BACKUP_MIGRATIONS[59]` stamp-only).
- `operation-member` entity accepts `bot`.
- Boot and sign-in refusal for `app_metadata.gtho_bot` and for a `bot` membership.
- Manage members hides bot rows and never offers `bot`.
- The existing released-ceiling suites stay at 59 with held `[60]`.

### 11.5 Acceptance (PR A PASS needs all of these)

1. The 060 file matches §3–§9 exactly, and every name in this doc is used verbatim.
2. M1–M27 and C1–C7 pass on PGlite. The 056/057/059 harnesses stay green. `npm test`, hooks, lint and build are green on Node 26 and 20.
3. Nothing in `src/` changes beyond §9's client pieces. No edge function code yet (that is PR B).
4. The PR body:
   - docs link to this file;
   - "060 FILE ONLY, NOT APPLIED";
   - the 18 `assistant_no_bot` table names checked against the fixture;
   - the 6 replaced function md5s from the fixture, before and after;
   - the §14 defaults that were built.

## 12. Backup, precheck, apply, verify, smoke, rollback (Design runs it; no Tim card, t1928u)

Modeled on the batch-4 run (`gtho-v2-prod-2026-12-02-pre-057`; #388 comment 2709).

### 12.1 Preconditions

- PR A has Design PASS and is merged with a merge commit. Bridge reports the landed SHA.
- The applied SQL is `060_bot_connector.sql` at that SHA, byte for byte. Record its SHA-256.
- **No bot row and no OAuth server on prod.** The OAuth server stays disabled until #563.

### 12.2 Backup (once, verified)

1. A SELECT-only snapshot of all 82 public tables (`schema-catalog.sql` + `data-snapshot.sql`, the pre-057 scripts) into `box:/workspace/gtho-backups/<date>-pre-060/`, with `MANIFEST.json` and `SHA256SUMS`. Backup id `gtho-v2-prod-<date>-pre-060`.
2. Restore-test into PGlite (`restore-test.mjs`): every table created, row counts and content compare with 0 mismatches.
3. Recount just before apply: 0 tables changed.
4. Security snapshot `pre060-security-snapshot.json`:
   - `pg_policies` for public;
   - `operation_members` constraints and indexes;
   - `pg_get_functiondef` and the ACL of the 7 functions 060 replaces (the 6 in §5.1 plus `guard_operation_member_update`);
   - table ACLs.

### 12.3 Pre-apply SELECTs (read-only). Expected values; any difference means stop.

- Stamp `[59]`.
- 82 public tables, all owned by `postgres`.
- Ledger 49 rows, tail `20261202233747 additive_indexes`.
- `operation_members_role_check` = the three roles; 0 rows with `role = 'bot'`.
- 0 public tables named `connector_%` or `onboarding_sessions`; schema `connector_private` absent.
- 0 restrictive policies.
- 1 open INSERT policy (`operations`); 0 anon-writable tables.
- `pgcrypto` in schema `extensions`.
- `current_user = 'postgres'`.
- No idle-in-transaction sessions.
- The md5 of the 7 function definitions equals the PR A fixture values.

### 12.4 Apply

Supabase `apply_migration`, name `bot_connector`, one transaction.

### 12.5 Verify (V-checks, SELECT only) and smoke

- **V1:** stamp `[60]`. Ledger +1 row (`bot_connector`).
- **V2:** 93 public tables. The 11 new ones exist with RLS on.
- **V3:** `operation_members_role_check` includes `bot`; `operation_members_bot_shape` and `operation_members_bot_user_unique` exist.
- **V4:** `connector_gate` restrictive policy on 93 of 93 tables. `operations_no_bot_*` (3), `operation_members_no_bot_*` (3) and `assistant_no_bot` (18) exist.
- **V5:** the 057 invariants hold: exactly one open INSERT policy (`operations`), 0 anon-writable tables, and no anon privilege on the 11 new tables.
- **V6:** the definer function list matches §11.3 C2. `is_bot`, the RPCs and the guarded functions have `search_path=public, pg_temp` (the 040/041 ones keep `''`). `anon` EXECUTE is false on all; `connector_caller` / `connector_retention_sweep` are not executable by `authenticated`.
- **V7:** the 6 guarded functions' bodies contain `is_bot()`. `guard_operation_member_update` contains the bot block. Triggers `operation_members_bot_pin`, `operation_members_bot_insert_guard` and `operation_members_connector_follow` exist.
- **V8:** 0 bot rows, 0 connections, 0 gate keys (fail closed).
- **V9:** `operation_members` permissive policies are identical to the snapshot (056 untouched apart from the 3 new restrictive ones).
- **Smoke** (SQL in one transaction under simulated JWT claims, then ROLLBACK, as `smoke-057.sql`; 0 residue rows):
  - S1: owner of an operation inserts, reads back and updates a farm row with no gate header. All ok.
  - S2: a non-member insert gives `42501`.
  - S3: `is_bot()` is false for the owner.
  - S4: `connector_begin_call` as the owner gives `42501`.
  - S5: `claim_pending_invite` / `claim_invite_by_token` as the owner with their own id still work (no-op on 0 rows).
  - S6: anon claim gives `42501`.
  - S7: owner SELECT on `connector_connections` returns 0 rows with no error.
  - S8: a team member SELECT on `connector_connections` returns 0 rows.
  - Then Tim does one normal save and a reload in the app.
  - **The bot paths are smoke-tested at go-live (#563), not here**, because no bot may exist before then.
- **If any check fails:** stop, roll back (§12.6) and report.

### 12.6 Rollback (only if a check fails; lossless while no bot exists)

`tests/sql/060-bot-connector-rollback.sql`, as `postgres`, one transaction:
1. Refuse (`RAISE`) if any `operation_members.role = 'bot'` row or any `connector_connections` row exists.
2. Drop, in order:
   - the `connector_gate`, `operations_no_bot_*`, `operation_members_no_bot_*` and `assistant_no_bot` policies;
   - triggers `operation_members_bot_pin`, `operation_members_bot_insert_guard`, `operation_members_connector_follow` and the no-delete/no-update triggers;
   - the 11 tables, in reverse FK order;
   - the functions `connector_*`, `is_bot`, `bot_operation_id`, `guard_operation_member_bot_pin`, `guard_operation_member_bot_insert`, `connector_member_follow`;
   - schema `connector_private` CASCADE.
3. Recreate `operation_members_role_check` with the three roles. Drop `operation_members_bot_shape` and `operation_members_bot_user_unique`.
4. `CREATE OR REPLACE` the 7 replaced functions from the snapshot bodies, with their grants restored.
5. `UPDATE operations SET schema_version = 59`.

Verify against the snapshot (82 tables, 296 policies, 0 restrictive, function md5s, stamp 59). A rollback after go-live is **not** lossless. It would need a new Design plan, so it is not covered here.

### 12.7 Release and FYI

- Right after a verified apply: **one release PR** sets `RELEASED_SCHEMA_VERSION = 60`, empties the held set and keeps `STAGED_COLUMNS[60]` as a proof. This is the #553 piece. Design rules that it ships **on its own, immediately**, the rel59 pattern, not inside PR B, so the client never trails the prod stamp for days. PR B keeps #554–#556 + #562.
- Merge on Design PASS.
- Design sends Orchestrator an FYI (non-priority) with: the backup id, the 060 SHA-256, the ledger row, V1–V9 and the smoke result.

## 13. What 060 deliberately does not do

- It does not create any bot, client registration, gate key, reviewer row, cron job or OAuth setting. All of those are go-live (#563), each under that card.
- It does not rewrite the 057/056 permissive policies, or wrap the existing bare `auth.uid()` calls in `(SELECT …)` (a later performance item).
- No archive columns. Dl=A uses each table's existing archive column. Tables without one are not archivable (`archivable: false`; asking for it files a gap).
- No server-side block of bot password or magic-link sign-in. It isn't needed: no password, an `.invalid` email, and the app refusal (#550 Q4). An access-token hook stays optional.
- If PR B–D need a column that isn't here, that is a **new migration and a Design change**. Build does not widen 060 after it is applied.

## 14. Questions for Tim — **locked** t1966s7823 (8:05 AM ET, 2026-12-03)

Tim's exact answers, card t1966s7823:

| # | Locked as | Tim, verbatim | What 060 already has | Follow-up |
|---|---|---|---|---|
| **Gate** | **Yes.** Restrictive `connector_gate` on every public table. Bots reach farm data only with the GTHO connector key; otherwise they are blocked. | "Yes, add the connector gate on every table so bots only get in with the GTHO connector's key and are blocked otherwise" | The 5 fenced blocks in 060 and 2 in the rollback stay in. | None for 060. The key itself is still go-live (#563). |
| Q-T1 | **A, read-only.** The bot cannot edit the farm record. | "No, the bot can't edit the farm record" | `operations_no_bot_*` already built. | None. |
| Q-T2 | **A.** The bot gets none of the in-app assistant tables or `app_logs`. | "Yes, the bot gets none of the assistant tables or app logs" | The 18 `assistant_no_bot` policies and the restore/discard guards already built. | None. |
| Q-T3 | **B, with a per-farm switch that is off by default.** The assistant may see member names and ids (no email, no phone) only when the owner turns that on. | "Yes, the bot can see member names and ids, off by default" | 060 at `f67e5ce` has **no** column or setting for this. `connector_begin_call` is built as A (no members list). Q2 A still hides `operation_members` from the bot. | **PR B**, not a 060 amend. See below. |
| Q-T4 | **7 days**, extendable by the owner, 30-day database maximum. | "Yes, setup sessions switch off after 7 days, extendable to a 30-day max" | The 30-day CHECK is already in 060. | The 7-day default is passed by the P6a start function (PR D). No 060 change. |

**Q-T3 switch (locked recommendation).** "Off by default" is a per-farm owner switch. Do **not** fold it into 060 or amend #586 before apply: no bot exists until go-live, and the names are only needed once the `context` tool exists (PR B). The cheapest correct place is a boolean on `farm_settings`, `connector_share_member_names boolean NOT NULL DEFAULT false`, writable by the owner (or admin) from Connected assistants or Farm Settings. Existing farms stay off without a backfill. Do not put it on `operations` (that is the farm record; Q-T1 is read-only for the bot) and do not reuse `connector_capture_optins` (that is the reviewer-capture opt-in, a different yes). Keep Q2 A: no new `operation_members` policy for the bot. PR B (a later migration, not 060) adds the column with the usual `STAGED_COLUMNS` / backup proof, and `CREATE OR REPLACE`s `connector_begin_call` (and the `context` tool) so the reply includes `members: [{user_id, display_name, role}]` for accepted non-bot members only when the flag is true. Emails and phones stay hidden.

## 15. Related

- Updated brief: `session_briefs/FARM_CONNECTOR_2026-11-23.md` (see its 2026-12-03 note).
- PR B Connect brief: `session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md` (2026-12-04). P2a–c, P5a, and Q-T3 migration 061. P1c is already done.
- `SYNC_SERVER_GUARDS_2026-11-18.md` I.7 (057).
- `MEMBER_RLS_056_2026-12-01.md`.
- `INDEXES_487_2026-12-02.md`.
- Spike report (writer, not committed) `/home/tim/Work/gtho-437-spike/P0_REPORT.md`.
- Issues #437, #550–#568.

## 16. Design rulings from the #437 PR A review (2026-12-03)

Locked for Build. These settle the questions on PR #586 (review head `7fc9928a`; restack `f67e5ce`) and the deviations listed in the build report. **The connector gate was acked** by Tim on card t1966s7823 (8:05 AM ET, 2026-12-03).

| # | Ruling |
|---|---|
| Q-A | **Accept 23514** for M7/M17 (bot bootstrap-owner insert). The `BEFORE` pin trigger correctly fires before RLS `WITH CHECK`, so the error is `bot-login-not-a-person` / `bot-login-one-farm` rather than the no-bot policy's `42501`. The test may accept `23514` or `42501`. In either case there is no write. |
| Q-B | **Do not carve `assistant_restore_fences` out of `assistant_no_bot`** (that would undo Q-T2). Add a narrow `SECURITY DEFINER` function `public.connector_restore_in_progress() RETURNS boolean` that reports only whether the caller's farm (`bot_operation_id()`) has a restore fence, with no row contents. **Defer the function to PR C** (or a small 060 follow-up before apply). It is not required to merge or apply 060: no bot exists until go-live, which is after PR C. PR C must not treat a denied SELECT on the fences table as `restore_in_progress` once the helper exists. See the amended §10 step 4. |
| Q-C | **Accept the prod owner assumption** and keep the harness C-test. Append-only deletes on a farm deletion work because FK cascades run as the table owner, which on prod is `postgres` (the only role `connector_refuse_change` allows). Documented in §6.8. A later hardening that allows the cascade when the parent operation is gone is optional, not required for 060. |
| Q-D | **Accept** Build's provisional readings: array redaction `{__item,__count}` when the first element's shape is not an object; sweep completion map `move_close` = paddock-window update + create, `feed_check` = check + item, `delivery` = feed entry + batch adjustment; the 10-minute window includes the starting call; weekly recompute only for weeks starting on or after the 90-day cutoff (older summaries are kept, not overwritten with partial data); `commits` = `ok` calls with `tool = 'commit'`; a token retry keeps the original `consumed_at`; review range `from ≤ created_at < to`; a refused `begin_call` stores the refusal in `error_code`; `finish_call` with an unknown status → `22023`; preview and commit calls must belong to the caller; and the chosen object names (`connector_refuse_change`, `connector_capture_optin_log_write`, `connector_capture_optins_log`, `*_no_update` / `*_no_delete`, `connector_connections_revoked_pair_check`, `connector_confirm_tokens_commit_pair_check`, and the index names). |

Deviations 1–7 on PR #586 are all **accepted**: (1) covered by Q-A; (2) UPDATE/DELETE returning 0 rows is ordinary RLS; (3) the 040 service-only list is 8 functions, only `assistant_assert_restore_unfenced` is `SECURITY DEFINER`, and none are executable by `authenticated`; (4) §4's "92 tables" was a typo for **93**, corrected above; (5) the new tables' permissive policies correctly precede the listed restrictive ones (they need `is_bot()`); (6) the extra client touches (four refusal points in `main.js`, `invite-claim.js` returning `role`, the auth message, boot-test mock, staged-columns key list, not-null last-file check) are in scope and safe for human users; (7) Manage members excludes bot rows from the list and the count.

**Merge condition (updated t1966s7823).** The gate is acked, so #586 is cleared to merge after the final restack onto current `main`. Apply and the schema-60 release follow t1928u: one verified backup, then apply, then the release PR immediately (the solo-release card step was skipped). Then #582.
