# #437 PR C — Writes, calcs and audit: `gtho-mcp` save tools, named reads, capture wiring, retention and the second-farm opt-in

**Date:** 2026-12-04 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 (OI-0282) | **Children in this PR:** #557 (P3a), #558 (P3b), #559 (P4a), #560 (P4b), #561 (P4c), plus held migration **064** and the two-assistant isolation test moved from PR B
**Status:** **PROPOSED** (Design draft, 2026-12-04). Not locked, not handed to Build. Four product questions for Tim are open in §11. Once Design locks the brief, Build may start commits 1–4 in §2 straight away; commit 5 (the opt-in switch and the activity screen) waits for Q-C2 and Q-C3, and Q-C4 decides whether 064 carries one more column. Base at writing: `origin/main` `e7a5647f` (PR B #605 merged; schema **60** released and applied; **061** held).
**Does not write:** Design does not write `src/`, `tests/`, or `supabase/`. Build writes those from this brief. Design owns `bots/` (template bump, §9).

This is the self-contained brief for the batched **Writes, calcs, and audit** PR (comment [2621](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2621); #441 queue). Where this brief and an older child-issue body differ, **this brief wins**. The tool contract, envelope, error codes, provisioning shape and Disconnect sequence in [BOT_CONNECTOR_060_2026-12-03.md](BOT_CONNECTOR_060_2026-12-03.md) and the PR B rulings in [BOT_CONNECTOR_PR_B_2026-12-04.md](BOT_CONNECTOR_PR_B_2026-12-04.md) stay in force. §6 lists the **four places where PR C amends the 060 contract**, each with its reason; nothing else in 060 is re-opened.

## 0. What PR C is, in one paragraph

PR C turns the read-only connector into one that can save. It adds `insert`, `update`, `archive` (each returns a preview and a one-time token; nothing is saved) and `commit` (saves only that exact preview), the named calculated reads, `report_gap` and `file_feedback`, partial-sequence flagging, the Farm Settings switch that lets a farm share its assistant's full activity with the GTHO team (Sf=A), and a read-only activity view. It carries one held migration, **064**, which closes four gaps found in 060 (§6). It does **not** apply anything on prod, turn on OAuth, register the retention cron, deploy edge functions or create Tim's farm bot (those are the **#563 go-live card**). It does not ship onboarding sessions, bulk insert, the audit report or undo (**PR D**).

## 1. Already done — do not redo

From 060 (applied, ceiling 60), all of which PR C uses as is:

- **Tables:** `connector_connections`, `connector_audit_events`, `connector_confirm_tokens`, `connector_calls`, `connector_writes`, `connector_gaps`, `connector_weekly_summaries`, `connector_capture_optins` (+ `_log`), `connector_reviewers`, `onboarding_sessions`. Farm members read their own farm's call, write, gap and summary rows (060 §6). Bots read none of them.
- **RPCs:** `connector_begin_call` / `connector_finish_call`, `connector_issue_confirm_token`, `connector_consume_confirm_token`, `connector_finish_commit`, `connector_log_writes`, `connector_log_gap`, `connector_review_calls` (the reviewer read with the redacted shape), `connector_retention_sweep` (service role only; partial-sequence flag, weekly roll-up, 90-day purge, token purge, onboarding expiry).
- **Opt-in:** `connector_capture_optins` and its append-only log already exist. A farm with no row is **not** opted in. Owner and admin may insert or update; nobody deletes (060 §6.8).
- **Gate and guards:** the connector gate on all 93 public tables, `is_bot()`, the one-farm pin, rate limits (60 a minute, 5,000 a day), `operations` read-only for bots, no `assistant_*` or `app_logs`.

From PR B (merged, `e7a5647f`):

- `src/features/connector/server/tools.js` (`runToolCall`, the begin / finish wrapper, the envelope, `ToolError`, callers' error mapping), `catalog.js` (`tableInfo`, `describeTable`, stamp-hidden columns), `table-rules.js` (`NEVER_OFFERED`, `READ_ONLY_TABLES`, `ARCHIVE_COLUMNS`, `SERVER_SET_COLUMNS`, `OWNER_ONLY_COLUMNS` — already names `farm_settings.connector_share_member_names`), `rest.js` (the bot's PostgREST / RPC client with the gate key), `entity-fields.js` and `table-catalog.js` (generated; 61 offered tables at stamp 61), `config.js` (`LIMITS`, versions).
- `supabase/functions/gtho-mcp/index.js` (503 until configured), the approve page, `gtho-connector-provision`, `gtho-connector-connections`, the Connected assistants list and the share-member-names switch.
- Migration **061** is held and written: it already adds a **database guard** that refuses any change to `farm_settings.connector_share_member_names` by a bot (SQLSTATE `42501`). PR C's explicit refuse test (§8, T12) rests on that guard **and** on a tool-level refusal.

PR C must **not** amend 060 or 061 (their SHA-256s stay: 060 `a0208bcd…e448`, 061 `f6e347f0…a6a7`), and must **not** move `RELEASED` (60) except by adding **64** to the held set.

## 2. Scope (one PR, one commit per piece)

Per comment 2621: one code PR; each piece is its own commit so review can be piecewise; merge on Design PASS (docs block still required); no Tim merge card.

| Commit (suggested) | Child | What Build (or Design) does |
|---|---|---|
| 1 | Migration **064** (held) | The §6 objects plus the rollback and the PGlite harness. Written only, not applied. |
| 2 | #557 P3a | `insert`, `update`, `archive`, `commit`; `list_tables.writable` reconciled (§4.6); one table per preview. |
| 3 | #558 P3b | Six named reads (§5). Calcs from `src/calcs` only. |
| 4 | #559 P4a + #560 P4b | `report_gap`, `file_feedback`, preview-to-commit link, workflow flagging, retention tests (the schedule itself is #563). |
| 5 | #561 P4c | Farm Settings opt-in switch (Sf=A), read-only activity view, reviewer route (§7). Waits for Q-C2, Q-C3. |
| 6 | Isolation tests | The two-assistant isolation test moved from PR B, and the explicit `connector_share_member_names` refuse test (§8). |
| 7 | Docs | INFRA §8.5 gains the write tools and 064 (S7). Design lands `bots/templates/` 0.2.0 before PASS (§9). |

## 3. Locked inputs (do not re-decide)

| Ruling | Card | Tim, verbatim (or Design's exact reading where marked) |
|---|---|---|
| **Q1 B** (Ts=B) | t1400s5504 | The bot reads and writes every table while testing, events included. |
| **Q2 C** (Wr=C) | t1400s5504 | Preview and confirm every save, with a one-time token bound to the payload (10 minutes). |
| **Q3 A** (Cp=A) | t1400s5504 | Full call capture; raw rows 90 days, weekly summaries kept. |
| **Q4 A** (Sf=A) | t1400s5504 | A second farm's detail is visible only with that farm's withdrawable opt-in; otherwise a redacted view. |
| **Q6 A** (L1) | t1400s5504 | One bot login per farm (now **several assistants per farm**, t1979s7875 below). |
| **Dl=A** | Tim 👍, 12:52 PM ET, 2026-11-23 | Archive or soft-delete only, restorable. **No hard-delete tool.** A table with no archive column cannot be deleted through the connector; asking files a gap. Changeable later at Tim's call. |
| **Q2 A** | t1915s7631 | "The bot gets every table except the farm version, the members list and the usage logs." |
| **Q-T1 A** | t1966s7823 | "No, the bot can't edit the farm record" (`operations` is read-only). |
| **Q-T2 A** | t1966s7823 | "Yes, the bot gets none of the assistant tables or app logs". |
| **Q-T3 B** | t1966s7823, t1979s7875 | Member names and ids are visible only through the off-by-default per-farm switch; owner/admin flips it; **the bot never writes it**. |
| **Q-T4** | t1966s7823 | Setup sessions switch off after 7 days, extendable to 30 (implemented in **PR D**). |
| **Several assistants per farm** | t1979s7875 | "Yes, each connection gets an editable label defaulting to Farm Assistant, and a farm can have more than one" (061, held). |
| **Gate** | t1966s7823 | Bots reach farm data only with the GTHO connector key. |
| **Sg=A′**, client-neutral | t1405s5526, t1417s5582 | Claim-first provisioning; `gtho-mcp` holds no Grok Bot-specific logic. |
| **Batching and apply gates** | t1927u, t1928u | Code PRs merge on Design PASS plus docs block; docs-only lands have a blanket yes. **t1928u's no-card waiver covered only 060 and batch 4**: every apply in §6 needs a **Tim card plus a verified backup**. |

## 4. P3a — write tools (#557)

### 4.1 Common rules

- Registered tools after this PR: the five PR B reads, `insert`, `update`, `archive`, `commit`, `report_gap`, `file_feedback` and the six named reads (§5). Nothing else. No `delete`, no `bulk_insert`, no onboarding tools (PR D).
- Every tool takes `intent` (1–500) and runs the PR B sequence: `connector_begin_call` → refusal check → tool as the bot under RLS with the gate key → `connector_finish_call`. The envelope is unchanged.
- **One table per preview, one preview per token, one token per commit.** A job that spans tables (move and close, a feed check and its items, a delivery and its batch change) is several previews and several commits, parent row first. There is no multi-table token in PR C; **workflow tools (P1b)** remain the follow-up the usage logs will justify. The partial-sequence flag (§7.2) measures how often a job is left half done.
- **Writes are enabled only on a farm at stamp 64 or higher.** Below that `insert` / `update` / `archive` / `commit` return the new error `writes_not_enabled` (the database does not have 064 yet). This lets PR C merge before 064 is applied, exactly as PR B merged with 061 held.
- New error codes (the 060 §10 list is otherwise unchanged): `writes_not_enabled`, `not_writable` (table, column or tool not allowed for writes), `not_archivable`, `farm_required`, `too_large`. Build adds them to the template error table input (§9).

### 4.2 `insert`, `update`, `archive` (preview only; nothing is saved)

| Tool | Args (besides `intent`) | What it does at preview |
|---|---|---|
| `insert` | `table`, `rows` (1–200 plain objects of column names, the same names `describe` shows) | For each row: entity `create()` defaults → `validate()` → `toSupabaseShape()` where an entity module exists; otherwise type and required checks from the migration catalog (`table-catalog.js`). The server picks `id` now, sets `operation_id`, and sets `farm_id` as in §4.5. |
| `update` | `table`, `rows` (1–200 of `{id, changes: {column: value}}`) | Reads each row as the bot (`before`), applies `changes`, runs the same validation. Refuses ids not on this farm. |
| `archive` | `table`, `rows` (1–200 of `{id}`) | Allowed only on an archivable table (§4.6). Builds `after` by setting only that table's archive column (`archived` true, or `archived_at` / `deleted_at` now). Archiving an already archived row is a validation message, not an error. Un-archiving is an `update` of the same column. |

**Preview result:** `{label, table, tool, row_count, rows: [{id, before, after, changed: [column], left_blank: [column], defaulted: [{column, value, source: 'entity.create' | 'db_default' | 'farm'}], validation: [{column, message}]}], token, token_hint, expires_at}`. `before` is `null` on insert. Any row with a blocking validation message makes the **whole preview** refuse with `validation` and **no token** is issued (a batch is one preview and one yes).

**Refused at preview, with `not_writable`:** any table not offered; `operations`; `historical_animal_basis` and `historical_feedings` (server-made, pull-only); any column in `SERVER_SET_COLUMNS`; any column in `OWNER_ONLY_COLUMNS`, including a row that merely **names** `farm_settings.connector_share_member_names` with any value (§4.7); a column above the farm's stamp (hidden, 061 is held); a column that `describe` marks `read_only`.

**What gets stored (064, §6):** the token row now keeps the exact resolved payload (every row's `id`, `before`, `after`) so the commit does not depend on the model repeating it. `payload_hash` is the SHA-256 (lower-case hex) of the canonical JSON (keys sorted at every depth, no whitespace, UTF-8) of `{operation_id, actor_user_id, tool, table, rows: [{id, before, after}], read_versions}`. `read_versions` is `{id: updated_at}` for tables that have `updated_at`.

**Cross-row rules.** Entity `validate()` is per row. For `events`, `event_paddock_windows` and `event_group_windows`, the preview also runs the window-integrity checks the app uses (OI-0226, `WINDOW_INTEGRITY_2026-11-17.md`; a window never closes before it opened and never outlives its event) **where a pure checker already exists in `src/calcs/window-helpers.js` or the entity module**. If none is reusable, Build lists the missing rule in the PR body as a gap, and does **not** re-implement it inside the connector (workflow tools, P1b, are the fix). The DB guard (OI-0226 PR C) is not in this PR.

### 4.3 `commit`

Args: `token`, `idempotency_key` (8–128 characters, one per farmer "yes"). **No `rows`, no `table`**: the commit uses the payload stored with the token. Sequence (060 §10, amended):

1. `connector_begin_call` (tool `commit`). The database links this call to the preview call (§6, the new `consume`).
2. `connector_consume_confirm_token` → `status`: `ok` / `replay` (return the stored `commit_result` as `committed`, write nothing) / `not_found` / `expired` → `token_expired` / `used` → `token_used`. `mismatch` can no longer come from the model (it sends no payload); `gtho-mcp` recomputes the hash of the returned payload and, if it differs from the stored `payload_hash`, treats it as `token_mismatch`, calls `connector_finish_commit(failed)` and writes nothing.
3. Refuse if the farm's `schema_version` is above the compiled ceiling → `schema_ahead` (finish `failed`).
4. Refuse while a restore fence exists: `connector_restore_in_progress()` → `restore_in_progress`. A missing helper is an **error**, never `restore_in_progress` (Q-B).
5. **`connector_apply_rows`** (§6): one database transaction that checks the fence again, locks each row `FOR UPDATE`, compares what the bot read at preview with what is stored now (**any difference is `conflict`, nothing is written**), writes every row as the bot under RLS, and writes the `connector_writes` before/after rows. All of it commits together or not at all.
6. `connector_finish_commit(committed, result)` with `{table, tool, row_count, ids}`; then `connector_finish_call`.

A failure after step 2 calls `connector_finish_commit(failed)`, so the same token and the same `idempotency_key` may retry (060 §7.2). Result: `{status: 'committed', table, tool, row_count, rows: [{id}], label}` (add `replayed: true` on a replay).

### 4.4 `report_gap` and `file_feedback`

- `report_gap` (`asked`, `reason`): calls `connector_log_gap` with `asked_redacted` made by `redact.js`. Returns `{gap_id}`. Nothing in the farm changes, so no token.
- `file_feedback` (`area`, `text`): a convenience over `insert` into `submissions`: it returns the **same preview and token**, and the farmer's yes commits it (060 §10, "through the normal preview/commit"). Row shape is the one the app's feedback path writes (`src/entities/submission.js`, `writeFeedbackSubmission`); `submitter_id` is the bot login. Build lists the columns it sets in the PR body. Feedback never carries passwords, keys or other people's contact details (template rule).

### 4.5 Which farm a new row belongs to

`farm_id` exists on nine tables (`events`, `locations`, `farm_settings`, `stored_feed_plans`, `milk_pickups`, `calf_milk_feedings`, `npk_price_history`, and the two pull-only historical tables). The connection is pinned to an **operation**, which can hold more than one farm (`context.farm.farms`).

**Design default, pending Q-C1:** with exactly one farm the server fills `farm_id` and shows it under `defaulted` (`source: 'farm'`). With more than one, the model must pass `farm_id` from `context.farm.farms`; the preview refuses with `farm_required` if it is missing and with `validation` if it is not one of this operation's farms. The model never supplies `id` or `operation_id`.

### 4.6 What `list_tables.writable` and `archivable` mean now

Counted from `table-catalog.js` / `entity-fields.js` at stamp 61 (Build re-derives these in the PR body):

- 61 offered tables. `operations` is read-only (Q-T1). `historical_animal_basis` and `historical_feedings` are pull-only. **`writable` is therefore true for the other 58**, including tables with no `pushed` flag in `ENTITY_FIELDS`; PR B's rule (`pushed === true`) is replaced by this list so Tim's "every table" lock (Q1 B, Q2 A) holds. Today every other table already has an entity module.
- **`archivable` is true for 16 tables** (an `archived`, `archived_at` or `deleted_at` column): `ai_bulls`, `animal_classes`, `batches`, `dose_units`, `farms`, `feed_types`, `forage_types`, `groups`, `input_product_categories`, `input_product_units`, `input_products`, `locations`, `offline_voice_notes`, `spreaders`, `treatment_categories`, `treatment_types`. The other 42 writable tables, including `events`, `animals` and the window and feed tables, cannot be archived: `archive` returns `not_archivable` and the template tells the assistant to file a gap (Dl=A).
- Four tables have no `updated_at` (`batch_adjustments`, `batch_moves`, `event_feed_check_items`, `todo_assignments`). **The stale-write comparison does not depend on `updated_at`**: it compares every column the bot read (§6, `connector_apply_rows`), so these tables are updatable like the rest.

### 4.7 The Q-T3 rule (written before it can be broken)

A bot never changes `farm_settings.connector_share_member_names`. Three layers, all tested (§8, T12):

1. **Tool:** `describe` marks the column `read_only`; any `insert` / `update` row that names it is refused at preview with `not_writable` (even the same value), and the whole batch is refused.
2. **Apply:** `connector_apply_rows` cannot be used to reach it, because the 061 trigger refuses a bot's change at the row (`42501`).
3. **Direct PostgREST** with the gate key (the harness stands in for a leaked key): the same trigger refuses it.

Reading the column stays allowed.

## 5. P3b — named reads (#558)

Six tools, all read-only, all results from `src/calcs` or the existing read module, never computed in the connector, all carrying `intent`, the envelope and begin / finish capture. Tool names are snake_case.

| Tool | Args | Built from (Build confirms the mapping in the first PR comment) |
|---|---|---|
| `animal_reproductive_evidence` | `animal_id` | `FARM_READ_TOOLS` in `src/features/assistant/farm-reads.js` (`createFarmReadPort`) |
| `open_animal_set` | none | same module |
| `paddock_grazing_evidence` | `location_id` | same module |
| `paddock_readiness` | `location_id` (optional; default every active paddock), `as_of` (optional date; default the farm's local today) | `computeReadiness`, `selectReadinessAnchor`, `attachReadiness` in `src/features/events/rotation-calendar/readiness.js` (OI-0262; "Ready (est.)" wording is locked, t1375u) |
| `feed_inventory` | none | `liveBatches`, `batchRemaining`, `batchDmFacts`, `computeOnHandDm` in `src/calcs/stored-forage-forecast.js` (unknown weight or DM % stays **unknown**, never a stand-in) |
| `event_feed_outlook` | `event_id` (optional; default every open event) | `projectEventFeedDays` in `src/calcs/event-feed-days.js` (end-of-today estimate; hidden cases reported with their reason) and `computeFeedRunRate` in `src/calcs/feed-run-rate.js` |

Rules:

- **Pure calcs only.** `src/calcs/feed-state.js` imports the browser store (`getAll`); it must not be loaded by `gtho-mcp`. Build reads rows through the bot's PostgREST client, pages them (≤ 500 a page), maps them with each entity's `fromSupabaseShape`, and hands the calcs plain arrays. **Design default:** at most 10,000 rows per table per call, otherwise `too_large` and a logged gap.
- Every result names the farm, carries `as_of`, the calc ids used (for example `FED-6`), an `unknown: [reason]` list, the farm's `unit_system`, canonical metric values and pre-formatted `display` strings in the farm's units (OI-0278 helpers, as `farmReadDisplay` does). The assistant must not convert units.
- **Only the bot's farm.** Every row read is the bot's operation; a test per tool proves that farm B's rows never appear (two farms, two bots).
- The #558 "read-contract list" lands as the table above plus each tool's result shape in the PR body.

## 6. Migration **064** (held) — what PR C needs in the database

**Numbering.** 060 and 061 are the connector's. **062** is #600 slice 2 (held, `todos.assign_to_all`). **063** is reserved for #612 Part 2 (`animal_lactation_periods`, held). **PR C is 064.** File: `supabase/migrations/064_connector_writes.sql`, held stamp, header "written only, not applied". Rollback: `tests/sql/064-connector-writes-rollback.sql` (not a migration file).

**Why a migration at all.** The PR A contract (060 §10) cannot be built as written. Reading 060 against the PR B code found four gaps:

| # | Gap in 060 | Why it blocks PR C | 064 fix |
|---|---|---|---|
| G1 | `commit` takes only `token` and `idempotency_key`, and `gtho-mcp` is stateless, but the token table stores only `payload_hash`. The bot has no SELECT on tokens or calls. | `commit` has no way to know what the farmer saw. Asking the model to repeat up to 200 rows is fragile and weakens "bound to the preview". | Store the payload server-side with the token (below). |
| G2 | Nothing sets `connector_calls.workflow_key`. `connector_finish_call` changes no other column; `connector_begin_call` has no such argument. | The retention sweep flags partial sequences only for calls with a `workflow_key`, so the flag (#559 done-when) can never fire. | Derive it inside `connector_log_writes` (below). |
| G3 | `connector_begin_call` accepts `p_preview_call_id`, but the commit's own `begin` runs **before** the token is consumed, so `gtho-mcp` does not know the preview call yet. | "Preview and commit are linked" (#559 done-when) cannot be met. | The new `consume` stamps the link. |
| G4 | Writing rows through PostgREST and then logging them are separate requests. | A crash between them leaves saved rows with no before/after row; a multi-row update is not all-or-nothing; the stale check is a read then a write. | One atomic apply function (below). |

**Objects (exactly these; the file adds no table and no policy, so the connector gate stays 93 of 93 and no `CONNECTOR GATE` block is needed):**

1. `ALTER TABLE public.connector_confirm_tokens ADD COLUMN IF NOT EXISTS payload jsonb` with `CHECK (payload IS NULL OR octet_length(payload::text) <= 262144)` (same size rule as `connector_calls.args`). Still no SELECT policy for anyone; only the RPCs below touch it. The existing 90-day token purge removes the payload too.
2. `connector_issue_confirm_token` **replaced** with one more argument, `p_payload jsonb` (`DROP FUNCTION IF EXISTS` of the 060 seven-argument signature, then create the eight-argument one; same grants). It stores `payload`. Safe to change the signature because no bot, and so no token, can exist on prod before #563.
3. `connector_consume_confirm_token` **replaced**: new signature `(p_commit_call_id uuid, p_token text, p_idempotency_key text)` (the `p_payload_hash` argument goes away; the model never sends a payload). Same status table as 060 §7.2 minus `mismatch`. The `ok` / `replay` reply adds `tool`, `target_table`, `payload`, `payload_hash`, `read_versions`. On `ok` it also sets `connector_calls.preview_call_id` on the commit call to the token's `preview_call_id` (G3).
4. `public.connector_restore_in_progress() RETURNS boolean` (Q-B). `SECURITY DEFINER`, `search_path = public, pg_temp`. It runs `connector_caller()` (so it refuses a non-assistant, a closed gate, a revoked connection) and returns whether `assistant_restore_fences` has a row for that connection's farm. No row contents. `REVOKE ALL FROM PUBLIC, anon; GRANT EXECUTE TO authenticated`. It does not take the fence's advisory lock: a bot write cannot hold a lock across PostgREST requests, and `connector_apply_rows` re-checks inside its own transaction (residual window: a restore that starts after the second check; accepted, noted in S8).
5. `public.connector_apply_rows(p_commit_call_id uuid, p_op text, p_table text, p_rows jsonb) RETURNS jsonb`, **`SECURITY INVOKER`** (so every RLS policy, the connector gate and every table trigger apply to the bot exactly as for a direct write; it adds no power). In one transaction it:
   - requires `connector_restore_in_progress()` to be false (error `restore-in-progress`);
   - accepts only `p_op` in `insert`, `update`, `archive`; a table that exists in `public`, has `operation_id`, and is **not** in the in-function deny list (`operations`, `operation_members`, `user_preferences`, `release_notes`, the eleven connector / onboarding tables, the 17 `assistant_*` tables, `app_logs`); at most 200 rows;
   - forces every row's `operation_id` to `bot_operation_id()` and refuses any other value;
   - for `update` / `archive`: locks the row `FOR UPDATE`, requires `to_jsonb(row) @> before` (everything the bot read is still true; otherwise `connector-conflict`), writes only the changed columns, and for `archive` refuses any changed column other than `archived`, `archived_at`, `deleted_at`;
   - for `insert`: inserts the resolved `after` row (`jsonb_populate_record`);
   - has **no delete operation** (Dl=A);
   - calls `connector_log_writes` for the same rows inside the same transaction, then returns `{row_count, ids}`.
   Table and column names go through `format('%I')` only after the `to_regclass` / catalog checks. Grant `EXECUTE` to `authenticated` only.
6. `connector_log_writes` **replaced** (same signature and checks as 060) with one addition: when the call's `workflow_key` is NULL it sets it from the rows being logged, by this constant map: `event_paddock_windows` (create or update) → `move_close`; `event_feed_checks` (create) → `feed_check`; `event_feed_entries` (create) → `delivery`. The sweep's completion map (060 §8.2, Q-D) is unchanged. No new RPC and no caller-chosen key (G2).
7. **Stamp:** `UPDATE public.operations SET schema_version = 64 WHERE schema_version < 64;` as the last statement.

**Considered and not in 064:** a restrictive policy blocking bot `DELETE` on farm tables (Dl=A is enforced by the tool surface and the apply function; the gate already makes `gtho-mcp` the only door; revisit if Tim changes Dl); changing `connector_capture_optins` or the reviewer function (060 already has them); any change to retention (the sweep is correct; its schedule is #563); a change to 061's guard.

**Conditional (Q-C3, Q-C4):** if Tim chooses owner-only for the opt-in switch, 064 also replaces the two admin policies on `connector_capture_optins` with owner-only ones. If Tim chooses "look-only assistants" (Q-C4 B), 064 also adds `connector_connections.can_save boolean NOT NULL DEFAULT true` and `connector_apply_rows` / `connector_issue_confirm_token` refuse when it is false. Design recommends neither; the default 064 is items 1–7.

**Client and release markers (held, same pattern as 050 / 060 / 061):** `HELD_SCHEMA_VERSIONS` gains `64`; `RELEASED_SCHEMA_VERSION` stays at its current value; `STAGED_COLUMNS[64] = {}` (a proof; no farm column changes); `BACKUP_MIGRATIONS` gets a stamp-only step for 64; none of the connector tables joins `BACKUP_TABLES`. `gtho-mcp` compiles the new ceiling only in the solo release.

**Apply order and gate.** Apply is **strictly numeric**: 061 → 062 → 063 → 064. A farm stamp of 64 with 062 or 063 unapplied would break the held-marker model (the client would believe columns exist that do not). If PR C is ready before 062 / 063 are applied, **Design decides at that time**: apply them first (each its own card and backup), or re-slot 064. Nothing here is applied by a PR. **Every apply (061 and 064, and 062 / 063 for their own work) needs a Tim card plus a verified backup, then a solo schema release that raises `RELEASED` and clears that version from the held set.** t1928u's no-card waiver does not cover any of them. Because the stamp rises above the compiled ceiling the moment 064 is applied, every bot write would answer `schema_ahead` until the release lands, so the verified apply and the release go back to back (the rel59 / rel60 pattern). 064 is applied and released **before** go-live (#563) if farm saving is to work there.

## 7. P4a–P4c — capture, retention, second-farm opt-in (#559, #560, #561)

### 7.1 Capture wiring (#559)

PR B already begins and finishes every call. PR C adds:

- Preview and commit linked (`preview_call_id`, set by the new `consume`, G3).
- `connector_log_writes` for every commit, atomic with the rows (`connector_apply_rows`, G4), with `source_document` left null (PR D uses it).
- `report_gap` and `file_feedback` captured as ordinary calls.
- Every capture row has a non-null `client` (already enforced by 060).
- `args` stored for a preview are the model's arguments; `intent_redacted` comes from `redact.js` (unchanged).

### 7.2 Partial sequences and retention (#560)

- `workflow_key` is derived in the database (§6 item 6). The sweep flags a call `partial_sequence` when the other half of its workflow is not written within 10 minutes (060 §8.2, Q-D). The flag is a signal, never a block.
- **Schedule (decided in 060 §8.1, restated):** `pg_cron`, `17 3 * * *`, `SELECT public.connector_retention_sweep()`. Installing the extension and registering the job are **#563 go-live steps** under their own yes. PR C registers nothing on prod; its tests call the function directly, and the go-live checklist text (#563) gets the exact line.
- Retention is unchanged: raw calls 90 days (cascading to writes and gaps), tokens (and their payloads) 90 days, weekly summaries kept, onboarding rule is PR D.

### 7.3 Second-farm opt-in and review (#561)

- **Switch (Farm Settings, owner/admin by default, pending Q-C3):** "Share this farm's assistant activity, including the values, with the GTHO team." Default off. A farm with no row is off. Turning it on or off upserts `connector_capture_optins` as the signed-in person (`decided_by = auth.uid()`; the 060 policy requires it); the log table records every change. Withdrawing sets `opted_in = false`; reviewers see the redacted shape again at once. The switch shows who last changed it and when. It is a direct call by the signed-in owner/admin, like the member-names switch; the bot has no tool that can reach it (no `connector_*` table is offered).
- **Activity view (pending Q-C2):** a read-only list inside Settings, under Connected assistants: newest first, what the assistant did (looked, previewed, saved, couldn't do), which assistant (label), when, and for each save the before and after. It reads the farm's own `connector_calls` / `connector_writes` / `connector_gaps` / `connector_weekly_summaries` through the existing member SELECT policies (no new DB object). All farm members may read it (060 §6.4).
- **Reviewer path (Sf=A):** Tim and Design read another farm only through `connector_review_calls`. There is no discoverable menu entry: a hidden route (for example `#/assistant-activity/review`) takes a farm id and shows the result, and says "Not available" on `42501`. It shows a clear banner: **Redacted** (tools, errors, timings, request notes with values removed) or **Full (this farm opted in)**. Reviewer rows are added by the service role at go-live under Tim's card (#563); PR C adds none. Tim's own assistant never sees another farm's farm data (L1).
- **Redaction rule to test:** redacted output never contains a value that appears in `args` or `result_summary` of the call (`connector_shape` plus `intent_redacted`).

## 8. Acceptance tests (PR C PASS needs all of these)

PGlite harness `tests/sql/run-connector-writes-064.mjs` (same NOSUPERUSER-applier realism as 060 and 061; migrations 001–064, with 062 and 063 either applied or absent as on main), `tests/unit/connector/` for `gtho-mcp` (fake Supabase as in `gtho-mcp.test.js`), UI unit tests for the switch and the activity view. No prod bot, no prod edge deploy. The 056 / 057 / 059 / 060 / 061 harnesses stay green.

1. **T1 Preview writes nothing.** `insert` / `update` / `archive` previews leave every farm table unchanged (privileged `count(*)`, never RETURNING); the preview carries `before`, `after`, `left_blank`, `defaulted`, `validation`, token, hint, expiry.
2. **T2 Token binding.** Commit succeeds only with the token from that preview; **expired** (set to the past by the privileged fixture) → `token_expired`; **reused** with another key → `token_used`; same key after `committed` → `replayed: true` and nothing written twice; another connection's token → `not_found`; a stored payload altered by the privileged fixture → `token_mismatch` and nothing written.
3. **T3 Stale write.** A row changed after the preview (including one of the four tables with no `updated_at`) → `conflict`; **no row of the batch is written**; `connector_confirm_tokens.commit_status = 'failed'` and a retry after re-preview works.
4. **T4 All or nothing.** A 200-row batch where the last row fails RLS or a constraint writes nothing and logs no `connector_writes` rows.
5. **T5 Events writable.** Insert and update on `events`, `event_paddock_windows`, `event_group_windows`, `event_feed_checks`, `event_feed_check_items` and `event_feed_entries` through preview and commit, with entity validation; cross-row checks as in §4.2.
6. **T6 No hard delete.** No tool and no `connector_apply_rows` operation deletes; `archive` on each of the 16 archivable tables sets the right column and is reversible by `update`; `archive` on a non-archivable table (`events`, `animals`) → `not_archivable`.
7. **T7 Farm choice.** One-farm operation fills `farm_id` and shows it; two-farm operation without `farm_id` → `farm_required`; a `farm_id` of another operation is refused (default of Q-C1).
8. **T8 Writable list.** `list_tables.writable` is true for exactly the 58 tables in §4.6 and false for `operations` and the two historical tables; a write to any of those → `not_writable`.
9. **T9 Schema guards.** A farm above the compiled ceiling → `schema_ahead`; a farm below 64 → `writes_not_enabled`; a fence row for the farm → `restore_in_progress` from the helper and again from inside `connector_apply_rows`; a missing helper is an `internal` error, never `restore_in_progress`.
10. **T10 Capture and links.** Every write tool call has a `connector_calls` row closed by `finish_call`; the commit row's `preview_call_id` is the preview row; each commit has `connector_writes` before/after rows that match the stored rows; `report_gap` and `file_feedback` rows exist; `workflow_key` is set by `connector_log_writes` per the map, and an incomplete `move_close` is flagged by `connector_retention_sweep()` (called directly) while a complete one is not.
11. **T11 Calc reads.** Each of the six named reads returns only its farm (two farms, two bots), carries `as_of`, calc ids, `unknown`, units and `display`, and agrees with the calc called directly on the same rows; `feed_inventory` reports unknown weight or DM % as unknown; over-large inputs → `too_large`.
12. **T12 `connector_share_member_names` refuse test (explicit).** As a bot: `update` on `farm_settings` naming the column (true and false, one row of many) → `not_writable`, no token, nothing saved, the call row is captured; `insert` into `farm_settings` naming it → `not_writable`; `describe` marks it `read_only`; **direct PostgREST** `PATCH` with the gate key setting it → `42501`; a direct `INSERT` of a settings row with it true → `42501`; `connector_apply_rows` with `after` naming it → `42501` and the transaction rolls back (no sibling row written); an owner's own change still works; reading it still works.
13. **T13 Two-assistant isolation (moved from PR B).** Farm X with assistants A1 and A2 (061 allows it), farm Y with assistant B. A1 and A2 each see farm X only and never Y (`context`, `list`, `get`, every named read, every write); A1 writes a row and A2 sees it (shared farm data); A1's token is `not_found` for A2; call, write, token and gap rows are attributed to the right connection and not readable by either bot; each has its own rate limit; disconnecting A1 fails A1's next call closed and does not affect A2; labels stay unique on a farm; a cross-farm insert by A1 is refused with `42501` and farm Y's count is unchanged.
14. **T14 Opt-in and review.** Owner/admin switch writes `connector_capture_optins` and its log; a team member cannot; a reviewer sees the redacted shape with no opt-in, the full shape after opt-in, redacted again after withdraw (060 M25 / M26 re-run through the UI route); redacted output contains no value from `args` / `result_summary`; a bot cannot reach any `connector_*` table or the switch.
15. **T15 Activity view.** A member sees only their farm's rows; before/after shown for saves; a non-member and a bot see nothing.
16. **T16 064 held.** `RELEASED` unchanged, `HELD` includes 64, `STAGED_COLUMNS[64]` is `{}`, 060 and 061 files byte-identical, 064 applied twice leaves the catalog unchanged (`IF NOT EXISTS` / `CREATE OR REPLACE` / `DROP … IF EXISTS`), the rollback returns the catalog to the pre-064 snapshot (refusing while an unexpired unconsumed token exists), the catalog tests C1 (93 of 93), C2 (allow-list gains `connector_restore_in_progress`, the two replaced RPCs; `connector_apply_rows` is `SECURITY INVOKER`), C3 and C4 pass.
17. **T17 No leftovers.** No `delete` tool, no `bulk_insert`, no onboarding tool, no go-live settings, no cron registration. No credentials in code, tests, docs, logs or UI; no prod UUIDs or project ref.

## 9. Template (Design-owned, #562 follow-up)

`bots/templates/gtho-farm-assistant/` is at 0.1.0 and marks the save, gap and feedback skills "not live yet". Design bumps it to **0.2.0** before PASS (Build does not write `bots/`): remove the "not live" notes; add the new error codes (`writes_not_enabled`, `not_writable`, `not_archivable`, `farm_required`, `too_large`) to the error table; **correct the rule "never split one job into separate commits when the tools let you preview it as one batch"** to say a job that spans tables is previewed and committed table by table, parent first, each with its own token; add the six named reads to `using-gtho-tools`; keep "report the farm name from the reply" and "never commit without a yes". A change to tool names, arguments or error codes also owes this check (DOCS_MAP `bots/` row).

## 10. S1–S8 review criteria

Design will review the PR head against this rubric (same seriousness as #586 / #605). Build should pre-flight it.

| # | Gate | Pass means |
|---|---|---|
| **S1 Scope** | Only the pieces in §2. | No PR D tool, no #563 prod setting, no 060 / 061 amend, no apply, no cron, no template edit by Build. |
| **S2 Migration 064** | Held additive file with the §6 objects only, rollback, harness, markers. | No new table or policy; 060 and 061 SHAs unchanged; `RELEASED` stays; replaced RPCs keep every 060 check; `connector_apply_rows` is INVOKER with the deny list and no delete; the gaps G1–G4 are each closed by a test. |
| **S3 Security** | Wr=C, Dl=A, gate, Q-T1/T2/T3, one-farm pin. | Payload is bound and stored server-side; stale check is atomic; no service role for farm data; no path writes a column in `OWNER_ONLY_COLUMNS` or `SERVER_SET_COLUMNS`; every `connector_*` function grant is minimal; dynamic SQL uses `%I` only after checks; no credential anywhere. |
| **S4 Write tools** | §4. | Preview writes nothing; one table per token; batch is one preview and one yes; error codes as listed; farm named in every response; `farm_required` rule. |
| **S5 Named reads** | §5. | Calcs only, no browser-store import, units and unknowns reported, one farm only. |
| **S6 Capture / opt-in / UI** | §7. | Links, flags, redaction, opt-in default off and withdrawable, activity view read-only, reviewer route hidden and refusing; no way for a bot to touch the switch. |
| **S7 Tests and docs** | §8 matrix; Design can re-run. | No weakened existing suite; counts by privileged `count(*)`; docs block names INFRA §8.5 (write tools, 064), DOCS_MAP rows, this brief; no prod UUIDs or project ref. |
| **S8 Residual** | Nothing half in. | Listed and assigned: the restore-fence window after the second check; per-call row caps; window rules that had no reusable checker; the cron (#563); onboarding, bulk insert, audit report and undo (PR D); workflow tools (P1b). |

## 11. Open questions for Tim

None of these blocks Build from starting commits 1–4. Each has a Design recommendation. Design does not decide them.

1. **Q-C1 — Which farm does a new paddock or grazing event go on?** Some accounts hold more than one farm (for example a home place and a leased place). When the assistant adds a paddock or starts a grazing event, how should it know which farm?
   - **A.** If there is only one farm it uses it and says so. If there is more than one, it must ask you which farm by name before it can save. **(recommended)**
   - **B.** It always uses the first farm in the account.
   - **C.** It guesses from what you said and tells you which it picked.
   *Why A:* a paddock saved on the wrong farm is hard to spot later. A is already the default in §4.5.
2. **Q-C2 — Can you and the GTHO team see what the assistant did?** Everything the assistant does is already recorded. Is there a place to read it?
   - **A.** Yes: a read-only "Assistant activity" list in Settings under Connected assistants, showing what it looked at, what it saved (before and after) and what it couldn't do, for your own farm. A few GTHO reviewers can open another farm's list by its id from a hidden page, and see only the hidden-values version unless that farm opted in. **(recommended)**
   - **B.** Only the farm sees its own list; the GTHO team gets a report that Design runs for them.
   - **C.** No screen yet; the record is kept and read later.
   *Why A:* you can check an assistant's work yourself, and the review step for a second farm needs some way to read it. It is a small screen and needs no new database object.
3. **Q-C3 — Who can turn on sharing the assistant's full activity with the GTHO team?** It is off by default and can be turned off again at any time.
   - **A.** The farm owner and any farm manager (admin), the same as the member-names switch. **(recommended)**
   - **B.** The farm owner only.
   *Why A:* it matches the switch you already approved and needs no database change. B is stricter and needs one small change in 064.
4. **Q-C4 — Should you be able to connect a "look only" assistant?** Today every assistant may propose a save, and nothing saves without your yes.
   - **A.** No: every assistant works the same way, and every save needs your yes. **(recommended)**
   - **B.** Yes: when you connect an assistant you can choose "look only", and it can never save.
   *Why A:* your yes on every save already protects the farm, and B adds a choice and one more database column. It can be added later without undoing anything.

## 12. Related

- [BOT_CONNECTOR_PR_B_2026-12-04.md](BOT_CONNECTOR_PR_B_2026-12-04.md) — §4 read tools, §6 Q-T3 / 061, §8 out of scope (PR C list), §11 rulings.
- [BOT_CONNECTOR_060_2026-12-03.md](BOT_CONNECTOR_060_2026-12-03.md) — §6 tables, §7 RPCs, §8 retention, §10 tool contract, §16 Q-B.
- [FARM_CONNECTOR_2026-11-23.md](FARM_CONNECTOR_2026-11-23.md) — §4.3 tool surface, §4.4 write safety, §5.1 capture.
- OPEN_ITEMS OI-0282; `DRY_LACTATING_STATUS_612_2026-12-04.md` (063) and `TASKS_ALL_AND_MAP_POINT_2026-12-04.md` (062) for the migration numbers.
- #437 comments [2621](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2621) (batched plan), [2661](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2661) (GO-A′); child issues #557–#561; #563 go-live; #564–#568 PR D.
- #441 queue order; Tim cards t1400s5504, t1405s5526, t1417s5582, t1915s7631, t1927u, t1928u, t1966s7823, t1979s7875.
