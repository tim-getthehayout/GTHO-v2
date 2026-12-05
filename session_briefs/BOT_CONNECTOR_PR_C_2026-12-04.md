# #437 PR C — Writes, calcs and audit: `gtho-mcp` save tools, named reads, capture wiring, retention and the second-farm opt-in

**Date:** 2026-12-04 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 (OI-0282) | **Children:** **PR C1** (merged: #635 / #636, plus #639 hardening) — #557 (P3a), #559 (P4a), #560 (P4b), held migration **064**, access levels and the member link, isolation tests T18–T22, and the Design-owned template look-only skill. **PR C2** (#638) — #558 (P3b named reads), #561 (P4c opt-in switch and hidden reviewer route). **PR C3** — the read-only Assistant activity list (Q-C2 A, visibility Q-C2-vis A).
**Status:** **LOCKED by Design** for Build. Original lock 2026-12-04 8:18 PM ET (America/New_York): Tim's answers on card **t2004s7992** (8:07 PM ET) Q-C2 A, Q-C3 A, Q-C4 B; note **t2006u** (8:08 PM ET) per-user access; card **t2009s8024** (8:18 PM ET) "C1 A: ask me which farm by name", "C5 A: start as Look-only", "C6 A: yes, tie each assistant to a member", "C7 A: owner connects, owner and admins change access". **2026-12-05 4:17 AM ET** Design split ruling: C2 ships named reads, the opt-in switch and the reviewer route; the activity list moves to **PR C3**, because 060's `connector_connections` SELECT is admin-only and not readable by members (no new migration). **2026-12-05 6:42 AM ET**, card **t2024s8088**, Q-C2-vis **A**: "C2 A: owners and admins see the assistant's name, level and member; other members see the actions without which assistant did them". **PR C1** has merged (#635, #636, #639). **PR C2** is #638. **PR C3** is the activity list (no migration). **064 apply** still needs a Tim card plus a verified backup (appendix, §13). Base at original writing: `origin/main` `d5d040a5`. 061 and 062 were applied under Tim card t2003s7975; this brief assumes **061 is in** (several assistants per farm).
**Does not write:** Design does not write `src/`, `tests/`, or `supabase/`. Build writes those from this brief. Design owns `bots/` (template bump, §9).

This is the self-contained brief for the batched **Writes, calcs, and audit** PR (comment [2621](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2621); #441 queue). Where this brief and an older child-issue body differ, **this brief wins**. The tool contract, envelope, error codes, provisioning shape and Disconnect sequence in [BOT_CONNECTOR_060_2026-12-03.md](BOT_CONNECTOR_060_2026-12-03.md) and the PR B rulings in [BOT_CONNECTOR_PR_B_2026-12-04.md](BOT_CONNECTOR_PR_B_2026-12-04.md) stay in force. §6 lists the **four places where PR C amends the 060 contract**, each with its reason, plus the new access level (§4.8); nothing else in 060 is re-opened.

## 0. What PR C is, in one paragraph

PR C turns the read-only connector into one that can save. It adds `insert`, `update`, `archive` (each returns a preview and a one-time token; nothing is saved) and `commit` (saves only that exact preview), the named calculated reads, `report_gap` and `file_feedback`, partial-sequence flagging, the Farm Settings switch that lets a farm share its assistant's full activity with the GTHO team (Sf=A), and a read-only activity view. Tim's answer C4 B adds a per-connection **access level**, look-only or can-save (§4.8). It carries one held migration, **064**, which closes four gaps found in 060 and adds the access level (§6). It does **not** apply anything on prod, turn on OAuth, register the retention cron, deploy edge functions or create Tim's farm bot (those are the **#563 go-live card**). It does not ship onboarding sessions, bulk insert, the audit report or undo (**PR D**).

## 1. Already done — do not redo

From 060 (applied, ceiling 60), all of which PR C uses as is:

- **Tables:** `connector_connections`, `connector_audit_events`, `connector_confirm_tokens`, `connector_calls`, `connector_writes`, `connector_gaps`, `connector_weekly_summaries`, `connector_capture_optins` (+ `_log`), `connector_reviewers`, `onboarding_sessions`. Farm members read their own farm's call, write, gap and summary rows (060 §6). Bots read none of them.
- **RPCs:** `connector_begin_call` / `connector_finish_call`, `connector_issue_confirm_token`, `connector_consume_confirm_token`, `connector_finish_commit`, `connector_log_writes`, `connector_log_gap`, `connector_review_calls` (the reviewer read with the redacted shape), `connector_retention_sweep` (service role only; partial-sequence flag, weekly roll-up, 90-day purge, token purge, onboarding expiry).
- **Opt-in:** `connector_capture_optins` and its append-only log already exist. A farm with no row is **not** opted in. Owner and admin may insert or update; nobody deletes (060 §6.8).
- **Gate and guards:** the connector gate on all 93 public tables, `is_bot()`, the one-farm pin, rate limits (60 a minute, 5,000 a day), `operations` read-only for bots, no `assistant_*` or `app_logs`.

From PR B (merged, `e7a5647f`):

- `src/features/connector/server/tools.js` (`runToolCall`, the begin / finish wrapper, the envelope, `ToolError`, callers' error mapping), `catalog.js` (`tableInfo`, `describeTable`, stamp-hidden columns), `table-rules.js` (`NEVER_OFFERED`, `READ_ONLY_TABLES`, `ARCHIVE_COLUMNS`, `SERVER_SET_COLUMNS`, `OWNER_ONLY_COLUMNS` — already names `farm_settings.connector_share_member_names`), `rest.js` (the bot's PostgREST / RPC client with the gate key), `entity-fields.js` and `table-catalog.js` (generated; 61 offered tables at stamp 61), `config.js` (`LIMITS`, versions).
- `supabase/functions/gtho-mcp/index.js` (503 until configured), the approve page, `gtho-connector-provision`, `gtho-connector-connections`, the Connected assistants list and the share-member-names switch.
- Migration **061** is written (assumed in on prod under Tim card t2003s7975): it already adds a **database guard** that refuses any change to `farm_settings.connector_share_member_names` by a bot (SQLSTATE `42501`). PR C's explicit refuse test (§8, T12) rests on that guard **and** on a tool-level refusal.

PR C must **not** amend 060 or 061 (their SHA-256s stay: 060 `a0208bcd…e448`, 061 `f6e347f0…a6a7`), and must **not** move `RELEASED` (60) except by adding **64** to the held set.

## 2. Scope (three code PRs; the split is locked)

Comment 2621 planned one PR C. Tim's access-level answer (C4 B, t2006u, and C5–C7) grew it from about **13.5 to about 18 Build days** (about +4.5 days, +33%), so the work was first split into **two** code PRs. The risk split still holds: C1 holds everything that can change farm data and is the only part #563 go-live depends on (#563 depends on P3a and P4a). Each PR keeps one commit per piece, merges on Design PASS (docs block still required) and needs no Tim merge card.

**2026-12-05 4:17 AM ET Design split ruling:** 060's `connector_connections` SELECT is admin-only (`is_operation_admin AND NOT is_bot`) and is not readable by ordinary members, so the activity list cannot show each assistant's label, level and member to every farm member without a new migration. C2 therefore ships the named reads, the Farm Settings opt-in switch and the hidden reviewer route (#638). The read-only Assistant activity list moves to **PR C3**. Tim locked the visibility rule as **Q-C2-vis A** (t2024s8088, 6:42 AM ET): owners and admins see the assistant's name, level and member; other members see the actions without which assistant did them. No new migration is needed.

**PR C1 has merged** as #635 and #636, plus **#639** (Design review 3606 notes 2 and 4): `finish_commit('committed')` after a successful `apply_rows` waits 100ms (linear) between the three attempts, and tests cover the all-attempts-fail path (still returns committed; never `finish_commit('failed')` after commit). Preview also applies the same same-paddock overlap rule, and the non-blocking group-overlap warning, to other rows in the same insert or update batch. Note 5 needed no work.

**PR C2 is not parallel-safe with an unmerged C1; C1 is now on `main`.** C2 (#638) has no migration and adds no database object. It registers named reads in the tool router C1 rewrote, and adds the opt-in switch and the reviewer route. It does **not** include the activity list.

**PR C3** has no migration and adds no database object. It may follow #638, or be stacked on it. It mounts the activity list under Connected assistants. Owners and admins resolve label, level and member through the existing `gtho-connector-connections` list. Members make no connections call and never see `connection_id`. `access_level` and `member_user_id` are shown only to owners and admins, and stay hidden until the farm is at stamp 64.

**PR C1 — writes, access levels, member link and capture** (merged: #635, #636, #639)

| Commit | Child | What Build (or Design) does |
|---|---|---|
| 1 | Migration **064** (held) | The §6 objects, the rollback and the PGlite harness. Written only, not applied. |
| 2 | #557 P3a | `insert`, `update`, `archive`, `commit`; `list_tables.writable` reconciled (§4.6); one table per preview; look-only refusal (§4.8); farm choice Q-C1 A (§4.5). |
| 3 | Access levels and member link (C4 B, C5 A, C6 A, C7 A) | Level chooser (look-only pre-selected) and required member picker on the approve page and in `gtho-connector-provision` (owner-only connect stays); `set_access` in `gtho-connector-connections` (owner and admins); Connected assistants shows each assistant's level and member and lets owner/admin change the level or disconnect (§4.8). |
| 4 | #559 P4a + #560 P4b | `report_gap`, `file_feedback`, preview-to-commit link, workflow flagging, retention tests (the schedule itself is #563). |
| 5 | Isolation tests | The two-assistant isolation test moved from PR B (now with mixed levels), the look-only matrix, the member-link lifecycle, and the explicit `connector_share_member_names` refuse test (§8, T1–T10, T12, T13, T16–T22). |
| 6 | Docs | INFRA §8.5 gains the write tools, access levels, the member link and 064 (S7). Design lands `bots/templates/` **0.2.0** (look-only skill and write-tool updates) before C1 PASS (§9). |

**PR C1 owns these files** (C2 and C3 must not change them, except that C2 may register named reads in `tools.js`): `supabase/migrations/064_connector_writes.sql` and its rollback; `tests/sql/run-connector-writes-064.mjs`; `src/features/connector/server/tools.js` (write tools, look-only refusal, `report_gap`, `file_feedback`, `context` reports `access_level`); `src/features/connector/server/catalog.js` and `src/features/connector/table-rules.js` (and regenerated `table-catalog.js` / `entity-fields.js` if the writable list requires it); `src/features/connector/approve-page.js`; `src/features/connector/server/provision.js` and `supabase/functions/gtho-connector-provision/`; `src/features/connector/server/connections.js` and `supabase/functions/gtho-connector-connections/`; `src/features/connector/connected-assistants.js`; the C1 unit, edge and PGlite tests listed above; INFRA §8.5 as touched for writes and 064. Design owns `bots/templates/gtho-farm-assistant/` (0.2.0); Build does not write `bots/`.

**PR C1 064 database objects** (all of §6, no longer conditional): the four 060-gap closures (payload on the token, `connector_apply_rows`, consume/log replacements, `connector_restore_in_progress`); `connector_connections.access_level` (default `look_only`); `connector_connections.member_user_id`; `revoke_reason` and audit `action` CHECKs widened with `assignee_left` and `access_changed`; `connector_member_follow()` replaced so a linked member leaving revokes that connection; `connector_can_save()`; `connector_begin_call` replaced (returns `access_level`); issue and apply refuse look-only; the `CONNECTOR LOOK-ONLY` policy trio on every public base table; stamp 64. No new table. The 060 gate count is unchanged.

**PR C2 — named reads, opt-in and reviewer route** (#638; no activity list)

| Commit | Child | What Build (or Design) does |
|---|---|---|
| 7 | #558 P3b | Six named reads (§5). Calcs from `src/calcs` only. Registered after C1's `tools.js` is on `main`. |
| 8 | #561 P4c (switch and reviewer route) | Farm Settings opt-in switch (Sf=A, owner and admins, Q-C3 A) and the hidden reviewer route (§7.3). |
| 9 | Docs | Design lands a template bump adding the six named reads before C2 PASS (§9). |

**PR C2 owns these files** (C1 must not add them; C3 must not change them): a new named-reads module (for example `src/features/connector/server/named-reads.js`); a new opt-in switch module; the reviewer route; C2 unit tests (T11, T14). After C1 is on `main`, C2 may register the named reads in `tools.js` and mount the opt-in switch in Farm Settings. C2 has **no migration** and adds **no database object**. The activity list is **C3**, not C2.

**PR C3 — read-only Assistant activity list** (Q-C2 A, visibility Q-C2-vis A; no migration)

| Commit | Child | What Build (or Design) does |
|---|---|---|
| 10 | Activity list | Read-only Assistant activity list under Connected assistants, per §7.3 (Q-C2-vis A). |
| 11 | Tests | C3 tests in §8 (T15). |

**PR C3 owns these files:** a new activity-list module (for example `src/features/connector/activity-list.js`); C3 unit tests (T15). After C1 is on `main`, C3 may mount the list under Connected assistants / `src/features/settings/index.js`. C3 has **no migration** and adds **no database object**. Owners and admins resolve label, level and member through the existing `gtho-connector-connections` list. Members make no connections call and never see `connection_id`. `access_level` and `member_user_id` are shown only to owners and admins, and stay hidden until the farm is at stamp 64.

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
| **Q-C2 A** | t2004s7992 | "C2 A: read-only Assistant activity list in Settings" (§7.3). |
| **Q-C2-vis A** | t2024s8088 | "C2 A: owners and admins see the assistant's name, level and member; other members see the actions without which assistant did them" (Dec 5, 6:42 AM ET). |
| **Q-C3 A** | t2004s7992 | "C3 A: owner and admins" (who may turn on sharing the assistant's full activity with the GTHO team; §7.3). |
| **Q-C4 B** | t2004s7992 | "C4 B: yes, add a look-only assistant" (not Design's recommendation; built as §4.8). |
| **Per-user access** | t2006u, 8:08 PM ET | "On teh assitants this needs to be configurable by user which ones they get access to. Some may only get read only to ask questions, versus other users can add records etc". Locked as one connection per person, each with its own level (§4.8). |
| **Q-C1 A** | t2009s8024 | "C1 A: ask me which farm by name" (after Tim asked back on t2004s7992; §4.5). |
| **Q-C5 A** | t2009s8024 | "C5 A: start as Look-only" (database default `look_only`, pre-selected on the approve page; §4.8). |
| **Q-C6 A** | t2009s8024 | "C6 A: yes, tie each assistant to a member" (`member_user_id`, `assignee_left`, `connector_member_follow` change; in 064, §6 item 8). |
| **Q-C7 A** | t2009s8024 | "C7 A: owner connects, owner and admins change access" (owner-only connect stays; owner and admins `set_access` and disconnect; §4.8). |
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
- New error codes (the 060 §10 list is otherwise unchanged): `writes_not_enabled`, `not_writable` (table, column or tool not allowed for writes), `not_archivable`, `farm_required`, `too_large`, `look_only` (a look-only assistant tried to save, §4.8). Build adds them to the template error table input (§9).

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
- `file_feedback` (`area`, `text`): a convenience over `insert` into `submissions`: it returns the **same preview and token**, and the farmer's yes commits it (060 §10, "through the normal preview/commit"). Row shape is the one the app's feedback path writes (`src/entities/submission.js`, `writeFeedbackSubmission`); `submitter_id` is the bot login. Build lists the columns it sets in the PR body. Feedback never carries passwords, keys or other people's contact details (template rule). A **look-only** assistant (§4.8) cannot file feedback (`look_only`); `report_gap` stays open to it, because it changes nothing on the farm.

### 4.5 Which farm a new row belongs to

`farm_id` exists on nine tables (`events`, `locations`, `farm_settings`, `stored_feed_plans`, `milk_pickups`, `calf_milk_feedings`, `npk_price_history`, and the two pull-only historical tables). The connection is pinned to an **operation**, which can hold more than one farm (`context.farm.farms`).

**Locked, Q-C1 A, t2009s8024 ("C1 A: ask me which farm by name"):** with exactly one farm the server fills `farm_id` and shows it under `defaulted` (`source: 'farm'`). With more than one, the model must pass `farm_id` from `context.farm.farms`; the preview refuses with `farm_required` if it is missing and with `validation` if it is not one of this operation's farms. The assistant asks the farmer which farm, by name, before saving. The model never supplies `id` or `operation_id`.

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

### 4.8 Access levels: look-only and can-save (LOCKED: C4 B, t2004s7992; per-user note t2006u; C5 A, C6 A, C7 A, t2009s8024)

**What Tim asked for.** "C4 B: yes, add a look-only assistant", and "On teh assitants this needs to be configurable by user which ones they get access to. Some may only get read only to ask questions, versus other users can add records etc".

**What GTHO can and cannot tell apart.** GTHO sees which **assistant connection** is calling (one bot login each, 060 §3.4). It does not see which person is typing to it. So a single connection cannot give two people two different levels. "Configurable by user" is therefore built as **one connection per person, each with its own level** (several assistants per farm is already locked, t1979s7875). If Tim meant one shared assistant that behaves differently depending on who is chatting, that needs GTHO to identify the person inside the assistant, which the locked design (one bot login per assistant, claim-first approve, Q6 A) rules out; it is not built. Q-C6 A is how "which person gets which access" is built.

**The two levels (stored on the connection, `connector_connections.access_level`):**

| Level | Allowed | Refused |
|---|---|---|
| `look_only` | `context`, `list_tables`, `describe`, `list`, `get`, the six named reads, `report_gap` | `insert`, `update`, `archive`, `commit`, `file_feedback`: error `look_only`, no token is issued |
| `can_save` | everything above, plus `insert` / `update` / `archive` / `file_feedback` previews and `commit` (every save still previewed and confirmed, Wr=C) | as in §4 |

**Defaults (locked, Q-C5 A, t2009s8024: "C5 A: start as Look-only"):** the database default is `look_only`, so a code path that forgets to set it fails safe. The approve page makes the owner choose a level, with `look_only` pre-selected. Onboarding connections (PR D) are created as `can_save` by the start function.

**Who sets it (locked, Q-C7 A, t2009s8024: "C7 A: owner connects, owner and admins change access").** The level is chosen on the approve page by the **owner** who connects the assistant (owner-only connect stays, GO-A′, PR B S3). After that, **owner and admins** change it from Connected assistants, and may disconnect it. A level change is one audited call to the existing owner/admin `gtho-connector-connections` function (service role inside, audit action `access_changed`); there is no direct database write path for it. Ordinary members, bots and other farms cannot change it. A member cannot change their own assistant's level.

**It takes effect on the very next call**, and a token already issued is not honoured after a level is lowered: `commit` reads the level from the `begin_call` reply and returns `look_only` before it consumes the token, and `connector_apply_rows` checks the live level again inside its transaction. Raising the level again within the token's 10 minutes lets the same token commit.

**Three layers, all tested (§8, T19):**

1. **Tool:** write tools return `look_only` for a look-only connection (the connection's level comes back from `connector_begin_call`; `context` reports it).
2. **RPC:** `connector_issue_confirm_token` and `connector_apply_rows` refuse a look-only caller (`42501 look-only`).
3. **Database policy:** a restrictive `connector_look_only` policy on INSERT, UPDATE and DELETE of every public base table (§6 item 11), so even a direct PostgREST write with the connector key (a leaked key) is refused for a look-only bot. Reads are untouched. Capture still works, because the capture RPCs are definer functions.

**Whose assistant (locked, Q-C6 A, t2009s8024: "C6 A: yes, tie each assistant to a member").** The connection stores `member_user_id`, the team member it is for. The approve page requires the owner to pick the member; provision refuses a farm-assistant connection with no member. The column is nullable in the database so an onboarding connection (PR D) is not blocked. The activity list and gap and feedback rows show the name. When that member leaves the farm the connection ends by itself (reason `assignee_left`, same machinery as `owner_left`, 060 §5.2).

**No per-member grant table.** A table of "member M may use assistant X at level L" would record something GTHO cannot enforce, because it cannot tell who is using X. It is not built.

**Connecting a new assistant stays an owner step (locked, Q-C7 A).** The approve page requires the **owner** to be signed in (GO-A′, PR B S3). When an assistant is meant for a team member, the owner is the one who approves it on the connect screen, and the 10-minute window on the sign-in request applies. A "member asks, owner approves later from their own phone" flow is **not** in PR C; it would need a pending-request table and a new security review, and is listed in S8. Admins do not connect new assistants.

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

**Objects (exactly these; the file adds no table. It adds one restrictive policy trio per public base table, item 11, in a fenced `CONNECTOR LOOK-ONLY` block with a matching block in the rollback (the 060 gate pattern). The 060 gate stays at its count and gets no change):**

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
7. `connector_connections.access_level text NOT NULL DEFAULT 'look_only'` with `CHECK (access_level IN ('look_only','can_save'))` (Tim C4 B, §4.8). No connection can exist before go-live, so no backfill; if one did, it would be look-only until an owner/admin raises it (the apply card says so).
8. `connector_connections.member_user_id uuid` (nullable so a PR D onboarding connection is not blocked; no FK like the other ids; indexed). The approve / provision path for a farm assistant requires it (Q-C6 A). The `connector_connections.revoke_reason` CHECK is widened with `assignee_left`; `connector_member_follow()` is replaced (060 body unchanged plus one branch: when a non-bot member row is deleted, loses its accepted state or changes user, each active connection with that `member_user_id` is revoked with `assignee_left`, its bot member row is deleted and an audit row is written; the Auth revoke sweep then bans the login). The `connector_audit_events.action` CHECK is widened with `access_changed` and `assignee_left`. Build drops and recreates the two CHECKs by their 060 names (taken from the fixture).
9. `public.connector_can_save() RETURNS boolean`: `STABLE SECURITY DEFINER`, `search_path = public, pg_temp`; true when the caller has an active (not revoked) connection for its pinned farm with `access_level = 'can_save'`; never raises. `REVOKE ALL FROM PUBLIC, anon; GRANT EXECUTE TO authenticated`.
10. `connector_begin_call` **replaced** (the 061 body unchanged, plus `access_level` inside the `connection` object of the reply). `connector_issue_confirm_token` (item 2) and `connector_apply_rows` (item 5) refuse a caller for whom `connector_can_save()` is false (`42501 look-only`). `connector_log_gap` and the other capture RPCs stay open to look-only callers.
11. **`CONNECTOR LOOK-ONLY` block:** for every public base table (a `DO` loop over `pg_tables`, like the 060 gate), three restrictive policies `TO authenticated`: `connector_look_only_insert` (FOR INSERT WITH CHECK), `connector_look_only_update` (FOR UPDATE USING and WITH CHECK) and `connector_look_only_delete` (FOR DELETE USING), each with `(NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))`. People are unaffected (`is_bot()` is false for them); reads are untouched. A table added by a later migration (for example 063's `animal_lactation_periods` if it lands after 064) must add the trio; the catalog test fails if any public base table lacks one (the same rule as the gate). This is the biggest part of the access-level cost (§2) and the one piece Design would keep even if the rest were trimmed, because "look-only" would otherwise rest on one shared secret.
12. There is **no database function that changes `access_level`**: only the service-role `gtho-connector-connections` function writes it (owner/admin JWT, audited), and `authenticated` has no UPDATE on `connector_connections` (060 §6.1).
13. **Stamp:** `UPDATE public.operations SET schema_version = 64 WHERE schema_version < 64;` as the last statement.

**Considered and not in 064:** a restrictive policy blocking `DELETE` for **can-save** bots (Dl=A is enforced by the tool surface and the apply function for them; look-only bots are blocked from DELETE by item 11; the gate already makes `gtho-mcp` the only door; revisit if Tim changes Dl); a per-member grant table (§4.8); changing `connector_capture_optins` or the reviewer function (060 already has them); any change to retention (the sweep is correct; its schedule is #563); a change to 061's guard.

**Locked into 064, no longer conditional:** item 8 (member link) is in, with C6 A. Q-C3 is A (owner and admins), so the 060 opt-in policies stay as they are and 064 does not touch `connector_capture_optins`. Q-C4 B is items 7, 9, 10, 11 and 12. Q-C7 is A, so `gtho-connector-provision` stays owner-only (no change to who may call it) and owner and admins already may call `gtho-connector-connections` for `set_access` and Disconnect.

**Client and release markers (held, same pattern as 050 / 060 / 061):** `HELD_SCHEMA_VERSIONS` gains `64`; `RELEASED_SCHEMA_VERSION` stays at its current value; `STAGED_COLUMNS[64] = {}` (a proof; no farm column changes); `BACKUP_MIGRATIONS` gets a stamp-only step for 64; none of the connector tables joins `BACKUP_TABLES`. `gtho-mcp` compiles the new ceiling only in the solo release.

**Apply order and gate.** Apply is **strictly numeric**: 061 → 062 → 063 → 064. A farm stamp of 64 with 062 or 063 unapplied would break the held-marker model (the client would believe columns exist that do not). If PR C is ready before 062 / 063 are applied, **Design decides at that time**: apply them first (each its own card and backup), or re-slot 064. Nothing here is applied by a PR. **Every apply still outstanding (064, and 062 / 063 if not yet applied) needs a Tim card plus a verified backup, then a solo schema release that raises `RELEASED` and clears that version from the held set.** t1928u's no-card waiver does not cover any of them. Because the stamp rises above the compiled ceiling the moment 064 is applied, every bot write would answer `schema_ahead` until the release lands, so the verified apply and the release go back to back (the rel59 / rel60 pattern). 064 is applied and released **before** go-live (#563) if farm saving is to work there.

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

- **Switch (Farm Settings, owner and admins; locked, Q-C3 A, t2004s7992):** "Share this farm's assistant activity, including the values, with the GTHO team." Default off. A farm with no row is off. Turning it on or off upserts `connector_capture_optins` as the signed-in person (`decided_by = auth.uid()`; the 060 policy requires it); the log table records every change. Withdrawing sets `opted_in = false`; reviewers see the redacted shape again at once. The switch shows who last changed it and when. It is a direct call by the signed-in owner/admin, like the member-names switch; the bot has no tool that can reach it (no `connector_*` table is offered).
- **Activity view (C3; locked, Q-C2 A, t2004s7992, and Q-C2-vis A, t2024s8088):** a read-only list inside Settings, under Connected assistants. Heading **Assistant activity**. Newest first, 50 rows with **Show more**. Empty state: **No assistant activity yet.** Filtered empty state: **No activity for this assistant.** All farm members see the list. Only owners and admins see the assistant column (label, level, and the member it is for, Q-C6 A) and the filter, resolved through the existing `gtho-connector-connections` list. Members get no assistant column or filter, make no connections call, and see no `connection_id`. It reads the farm's own `connector_calls` / `connector_writes` / `connector_gaps` / `connector_weekly_summaries` through the existing member SELECT policies (no new DB object). Weekly summaries are per assistant for owners and admins, and summed across assistants for members. Mapping: **looked** = a successful read tool; **previewed** = `insert` / `update` / `archive` that returned a preview; **saved** = a successful `commit` with before and after; **couldn't do** = any errored or refused call (an errored read counts), a failed or stale commit, `token_used`, and `connector_gaps` rows.
- **Reviewer path (Sf=A; C2):** Tim and Design read another farm only through `connector_review_calls`. There is no discoverable menu entry: a hidden route (for example `#/assistant-activity/review`) takes a farm id and shows the result, and says "Not available" on `42501`. It shows a clear banner: **Redacted** (tools, errors, timings, request notes with values removed) or **Full (this farm opted in)**. Defaults: local-midnight bounds, `from` = today minus 30 days, `to` = today (`p_to` is exclusive, so the bound sent is the start of the next local day), limit 200, cap 500. Reviewer rows are added by the service role at go-live under Tim's card (#563); PR C adds none. Tim's own assistant never sees another farm's farm data (L1).
- **Redaction rule to test:** redacted output never contains a value that appears in `args` or `result_summary` of the call (`connector_shape` plus `intent_redacted`).

## 8. Acceptance tests

PGlite harness `tests/sql/run-connector-writes-064.mjs` (fixture connections are created with `access_level` set explicitly; the 060 and 061 harnesses are unchanged) (same NOSUPERUSER-applier realism as 060 and 061; migrations 001–064, with 062 and 063 either applied or absent as on main), `tests/unit/connector/` for `gtho-mcp` (fake Supabase as in `gtho-mcp.test.js`), UI unit tests for the switch and the reviewer route (C2) and the activity view (C3). No prod bot, no prod edge deploy. The 056 / 057 / 059 / 060 / 061 harnesses stay green. **PR C1 PASS needs T1–T10, T12, T13 and T16–T22** (T13 and T19 use the five existing read tools; named reads are added in C2). **PR C2 PASS needs T11, T14**, and a re-run of T13 / T19 that includes the six named reads. **PR C3 PASS needs T15**.

1. **T1 Preview writes nothing.** `insert` / `update` / `archive` previews leave every farm table unchanged (privileged `count(*)`, never RETURNING); the preview carries `before`, `after`, `left_blank`, `defaulted`, `validation`, token, hint, expiry.
2. **T2 Token binding.** Commit succeeds only with the token from that preview; **expired** (set to the past by the privileged fixture) → `token_expired`; **reused** with another key → `token_used`; same key after `committed` → `replayed: true` and nothing written twice; another connection's token → `not_found`; a stored payload altered by the privileged fixture → `token_mismatch` and nothing written.
3. **T3 Stale write.** A row changed after the preview (including one of the four tables with no `updated_at`) → `conflict`; **no row of the batch is written**; `connector_confirm_tokens.commit_status = 'failed'` and a retry after re-preview works.
4. **T4 All or nothing.** A 200-row batch where the last row fails RLS or a constraint writes nothing and logs no `connector_writes` rows.
5. **T5 Events writable.** Insert and update on `events`, `event_paddock_windows`, `event_group_windows`, `event_feed_checks`, `event_feed_check_items` and `event_feed_entries` through preview and commit, with entity validation; cross-row checks as in §4.2.
6. **T6 No hard delete.** No tool and no `connector_apply_rows` operation deletes; `archive` on each of the 16 archivable tables sets the right column and is reversible by `update`; `archive` on a non-archivable table (`events`, `animals`) → `not_archivable`.
7. **T7 Farm choice.** One-farm operation fills `farm_id` and shows it; two-farm operation without `farm_id` → `farm_required`; a `farm_id` of another operation is refused (locked, Q-C1 A).
8. **T8 Writable list.** `list_tables.writable` is true for exactly the 58 tables in §4.6 and false for `operations` and the two historical tables; a write to any of those → `not_writable`.
9. **T9 Schema guards.** A farm above the compiled ceiling → `schema_ahead`; a farm below 64 → `writes_not_enabled`; a fence row for the farm → `restore_in_progress` from the helper and again from inside `connector_apply_rows`; a missing helper is an `internal` error, never `restore_in_progress`.
10. **T10 Capture and links.** Every write tool call has a `connector_calls` row closed by `finish_call`; the commit row's `preview_call_id` is the preview row; each commit has `connector_writes` before/after rows that match the stored rows; `report_gap` and `file_feedback` rows exist; `workflow_key` is set by `connector_log_writes` per the map, and an incomplete `move_close` is flagged by `connector_retention_sweep()` (called directly) while a complete one is not.
11. **T11 Calc reads.** Each of the six named reads returns only its farm (two farms, two bots), carries `as_of`, calc ids, `unknown`, units and `display`, and agrees with the calc called directly on the same rows; `feed_inventory` reports unknown weight or DM % as unknown; over-large inputs → `too_large`.
12. **T12 `connector_share_member_names` refuse test (explicit).** As a bot: `update` on `farm_settings` naming the column (true and false, one row of many) → `not_writable`, no token, nothing saved, the call row is captured; `insert` into `farm_settings` naming it → `not_writable`; `describe` marks it `read_only`; **direct PostgREST** `PATCH` with the gate key setting it → `42501`; a direct `INSERT` of a settings row with it true → `42501`; `connector_apply_rows` with `after` naming it → `42501` and the transaction rolls back (no sibling row written); an owner's own change still works; reading it still works.
13. **T13 Two-assistant isolation (moved from PR B).** Farm X with assistants A1 and A2 (061 allows it), farm Y with assistant B. A1 and A2 each see farm X only and never Y (`context`, `list`, `get`, every write; every named read in the C2 re-run); A1 writes a row and A2 sees it (shared farm data); A1's token is `not_found` for A2; call, write, token and gap rows are attributed to the right connection and not readable by either bot; each has its own rate limit; disconnecting A1 fails A1's next call closed and does not affect A2; labels stay unique on a farm; a cross-farm insert by A1 is refused with `42501` and farm Y's count is unchanged.
14. **T14 Opt-in and review.** Owner/admin switch writes `connector_capture_optins` and its log; a team member cannot; a reviewer sees the redacted shape with no opt-in, the full shape after opt-in, redacted again after withdraw (060 M25 / M26 re-run through the UI route); redacted output contains no value from `args` / `result_summary`; a bot cannot reach any `connector_*` table or the switch.
15. **T15 Activity view (C3, Q-C2-vis A).** A member sees only their farm's rows, with no assistant column, no filter and no `connection_id`, and the render makes no `gtho-connector-connections` call. An owner or admin sees the assistant column (label, level, member) and the filter, resolved through that list. Weekly summaries are per assistant for owners/admins and summed across assistants for members. Mapping: looked = successful read; previewed = insert/update/archive that returned a preview; saved = successful commit with before/after; couldn't do = any errored or refused call (an errored read counts), failed or stale commit, `token_used`, and `connector_gaps` rows. Before/after shown for saves. A non-member and a bot see nothing. Empty: "No assistant activity yet." Filtered empty: "No activity for this assistant."
16. **T16 064 held.** `RELEASED` unchanged, `HELD` includes 64, `STAGED_COLUMNS[64]` is `{}`, 060 and 061 files byte-identical, 064 applied twice leaves the catalog unchanged (`IF NOT EXISTS` / `CREATE OR REPLACE` / `DROP … IF EXISTS`), the rollback returns the catalog to the pre-064 snapshot (refusing while an unexpired unconsumed token exists), the catalog tests C1 (the 060 gate count unchanged) and C1b (every public base table has the three `connector_look_only_*` policies), C2 (allow-list gains `connector_restore_in_progress`, `connector_can_save`, the replaced RPCs; `connector_apply_rows` is `SECURITY INVOKER`), C3 and C4 pass.
17. **T17 No leftovers.** No `delete` tool, no `bulk_insert`, no onboarding tool, no go-live settings, no cron registration, no per-member grant table. No credentials in code, tests, docs, logs or UI; no prod UUIDs or project ref.
18. **T18 Access level set and changed.** A new connection is `look_only` unless the approve step set `can_save`; the approve page pre-selects look-only (C5 A); the owner's approve sets the chosen level and requires a member (C6 A; a farm-assistant provision with no member is refused); owner and admins change the level through `gtho-connector-connections` and each change is audited `access_changed`; a team member, a bot, an admin of another farm and a signed-out caller are refused for `set_access`; an admin cannot provision a new assistant (C7 A); the next call after a change uses the new level.
19. **T19 Look-only matrix.** As a look-only bot with the gate key: `context`, `list_tables`, `describe`, `list` and `get` work (C1); the six named reads work once they exist (C2); `insert` / `update` / `archive` / `file_feedback` previews → `look_only` and **no token row exists**; `report_gap` works; `connector_issue_confirm_token` and `connector_apply_rows` called directly → `42501`; a **direct PostgREST** INSERT, UPDATE and DELETE with the gate key is refused on every offered table (a catalog test proves all three `connector_look_only_*` policies exist on every public base table; real writes are tried on at least ten tables across farm, event, feed and settings data); the calls are still captured; the same bot raised to `can_save` can then save.
20. **T20 Lowering voids a token.** A `can_save` preview, then the level is lowered, then `commit` → `look_only`, nothing written, the token is not consumed; after the level is raised again the same token (inside 10 minutes) commits.
21. **T21 Mixed levels (extends T13).** On farm X, A1 is look-only and A2 is can-save: A1 cannot write, A2 can, A1 reads what A2 saved; changing A1's level does not change A2's; farm Y's assistant is unaffected.
22. **T22 Member link (locked, Q-C6 A).** A connection made for member M shows M's name in the list and in gap rows (and in the activity view once C3 lands); M leaving the farm revokes that connection (`assignee_left`), deletes its bot member row and writes the audit row; other connections on the farm are untouched; removing a different member does nothing; a farm-assistant provision with no member is refused.

## 9. Template (Design-owned, #562 follow-up)

`bots/templates/gtho-farm-assistant/` is at 0.1.0 and marks the save, gap and feedback skills "not live yet". Build does not write `bots/`. **Before C1 PASS**, Design bumps it to **0.2.0**: remove the "not live" notes on save, gap and feedback; add the new error codes (`writes_not_enabled`, `not_writable`, `not_archivable`, `farm_required`, `too_large`, `look_only`) to the error table; **correct the rule "never split one job into separate commits when the tools let you preview it as one batch"** to say a job that spans tables is previewed and committed table by table, parent first, each with its own token; add the look-only rule (a look-only assistant says so, offers the steps to enter in the app, files a gap with `report_gap`, and never tries another route to save); keep "report the farm name from the reply" and "never commit without a yes". **Before C2 PASS**, Design lands a follow-up bump that adds the six named reads to `using-gtho-tools`. A change to tool names, arguments or error codes also owes this check (DOCS_MAP `bots/` row).

## 10. S1–S8 review criteria

Design will review the PR head against this rubric (same seriousness as #586 / #605). Build should pre-flight it.

| # | Gate | Pass means |
|---|---|---|
| **S1 Scope** | Only the pieces in §2 for the PR being reviewed (C1, C2 or C3). | On C1: `approve-page.js`, `gtho-connector-provision` and `gtho-connector-connections` change only for the level, the required member picker (C6 A) and `set_access` (owner/admin, C7 A); provision stays owner-only; no C2 named reads, opt-in switch or reviewer route, no C3 activity list, no PR D tool, no #563 prod setting, no 060 / 061 amend, no 064 apply, no cron, no template edit by Build. On C2: only named reads, the opt-in switch and the reviewer route; no activity list, no 064 change. On C3: only the read-only Assistant activity list (Q-C2-vis A); no named-read, opt-in, reviewer-route or 064 change. |
| **S2 Migration 064** | Held additive file with the §6 objects only, rollback, harness, markers. | No new table; the only new policies are the `connector_look_only_*` trio on every public base table; 060 and 061 SHAs unchanged; `RELEASED` stays; replaced RPCs keep every 060 check; `connector_apply_rows` is INVOKER with the deny list and no delete; the gaps G1–G4 are each closed by a test. |
| **S3 Security** | Wr=C, Dl=A, gate, Q-T1/T2/T3, one-farm pin. | Payload is bound and stored server-side; stale check is atomic; no service role for farm data; no path writes a column in `OWNER_ONLY_COLUMNS` or `SERVER_SET_COLUMNS`; every `connector_*` function grant is minimal; look-only is refused at the tool, the RPCs and the table policies, and a lowered level voids an outstanding token; dynamic SQL uses `%I` only after checks; no credential anywhere. |
| **S4 Write tools** | §4 (C1). | Preview writes nothing; one table per token; batch is one preview and one yes; error codes as listed; farm named in every response; `farm_required` rule (C1 A); look-only refused at all three layers. |
| **S5 Named reads** | §5 (C2). | Calcs only, no browser-store import, units and unknowns reported, one farm only. Reviewed on the C2 PR. |
| **S6 Capture / opt-in / UI** | §7. | C1: preview-to-commit links, flags, `report_gap` / `file_feedback`. C2: redaction, opt-in default off and withdrawable, reviewer route hidden and refusing with local-midnight defaults (from = today−30d, to = today, limit 200, cap 500); no way for a bot to touch the switch. C3: activity view read-only; all members see the list; only owners and admins see the assistant column and filter; members make no connections call and see no `connection_id`; weekly summaries summed for members; mapping as in §7.3. |
| **S7 Tests and docs** | §8 matrix; Design can re-run. | No weakened existing suite; counts by privileged `count(*)`; docs block names INFRA §8.5 (write tools, 064), DOCS_MAP rows, this brief; no prod UUIDs or project ref. |
| **S8 Residual** | Nothing half in. | Listed and assigned: the restore-fence window after the second check; per-call row caps; window rules that had no reusable checker; the cron (#563); onboarding, bulk insert, audit report and undo (PR D); workflow tools (P1b); a "member asks, owner approves later" connect flow; a member lowering their own assistant's level. |

## 11. Open questions — none remaining for PR C product scope

Every PR C product question is locked, including Q-C2-vis A. **PR C1** has merged. **PR C2** is #638. **PR C3** (the activity list) may follow #638, or be stacked on it (§2). The 064 apply card (§13) is used only after C1 has merged, and is not needed to start the held migration file.

**Answered on card t2004s7992 (8:07 PM ET, 2026-12-04):** Q-C2 **A** ("C2 A: read-only Assistant activity list in Settings"), Q-C3 **A** ("C3 A: owner and admins"), Q-C4 **B** ("C4 B: yes, add a look-only assistant"). Note **t2006u** (8:08 PM ET): "On teh assitants this needs to be configurable by user which ones they get access to. Some may only get read only to ask questions, versus other users can add records etc".

**Answered on card t2009s8024 (8:18 PM ET, 2026-12-04):**

1. **Q-C1 A** — "C1 A: ask me which farm by name" (§4.5).
2. **Q-C5 A** — "C5 A: start as Look-only" (§4.8).
3. **Q-C6 A** — "C6 A: yes, tie each assistant to a member" (§4.8, §6 item 8).
4. **Q-C7 A** — "C7 A: owner connects, owner and admins change access" (§4.8).

**Answered on card t2024s8088 (6:42 AM ET, 2026-12-05):** Q-C2-vis **A** — "C2 A: owners and admins see the assistant's name, level and member; other members see the actions without which assistant did them" (§7.3). No new migration. The Design split ruling of 4:17 AM ET (activity list moves to PR C3) stays.

No other Tim product questions are opened. The earlier locks (Q1 B, Q2 C, Q3 A, Q4 A, Q6 A, Dl=A, Q2 A, Q-T1–Q-T4, GO-A′, t1979s7875) stay in force.

## 12. Related

- [BOT_CONNECTOR_PR_B_2026-12-04.md](BOT_CONNECTOR_PR_B_2026-12-04.md) — §4 read tools, §6 Q-T3 / 061, §8 out of scope (PR C list), §11 rulings.
- [BOT_CONNECTOR_060_2026-12-03.md](BOT_CONNECTOR_060_2026-12-03.md) — §6 tables, §7 RPCs, §8 retention, §10 tool contract, §16 Q-B.
- [FARM_CONNECTOR_2026-11-23.md](FARM_CONNECTOR_2026-11-23.md) — §4.3 tool surface, §4.4 write safety, §5.1 capture.
- OPEN_ITEMS OI-0282; `DRY_LACTATING_STATUS_612_2026-12-04.md` (063) and `TASKS_ALL_AND_MAP_POINT_2026-12-04.md` (062) for the migration numbers.
- #437 comments [2621](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2621) (batched plan), [2661](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2661) (GO-A′); child issues #557–#561; #563 go-live; #564–#568 PR D.
- #441 queue order; Tim cards t1400s5504, t1405s5526, t1417s5582, t1915s7631, t1927u, t1928u, t1966s7823, t1979s7875, t2003s7975 (061 and 062 apply), t2004s7992 (Q-C2 A, Q-C3 A, Q-C4 B), t2006u (per-user access), t2009s8024 (Q-C1 A, Q-C5 A, Q-C6 A, Q-C7 A), t2024s8088 (Q-C2-vis A).

## 13. Appendix — 064 apply card (after PR C1 merges; not needed to start C1)

Plain language for Orchestrator to send Tim, only after PR C1 has merged and only when 064 is next in numeric order (061, then 062, then 063 if that file has landed, then 064). Each apply still needs its own verified backup. Design runs the apply; Build does not.

**Title.** Apply the Farm Assistant database update (064) on the live farm?

**Body.** This is the database part of the Farm Assistant work that lets an assistant save records, but only after you say yes to a preview. It also adds two settings for each assistant:

- New assistants start as *Look only*. They can answer questions from your farm records, but they cannot add or change anything until you (or an admin) switch them to *Can save*.
- Each assistant is tied to a team member. If that person leaves the farm, their assistant is disconnected automatically.

No Farm Assistant is connected on the live farm today, so applying this changes nothing for anyone using the app right now. Assistants only start working after a later, separate go-live step, which is not this card.

As with every database update, we take a backup first and check that it can be restored.

- **A.** Yes, back up and apply now. **(recommended)**
- **B.** Wait. Ask me again later.
- **C.** No, do not apply this.

