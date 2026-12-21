# OI-0355 — Farm Assistant: move stored feed from one place to another (`batch_moves` location-to-location transfer) (build brief, rev 1, 2026-12-21)

**Status:** **READY FOR BUILD.** 0 open product questions: every behaviour follows the web app's Move all / Move part rules (OI-0290 / #594, `FEED_BATCH_MOVE_2026-12-04.md` §2.1–2.3) and the database invariants from migration 037.
**Authority:** Tim `t2578u`, Monday Dec 21, 2026, 12:11 PM ET, via Orchestrator `ask-zcjevt`: "Let's unpause and fix this issue". Only this fix is unpaused. Everything else in the backlog stays paused until Tim reviews what is open.
**Reported from:** Tim's Farm Assistant write test `t2577u`. A preview of a 16-bale transfer on `batch_moves` (`J3 - 1` → `K - 5`) was refused.
**Size:** M. **Migration: YES** — `072_connector_batch_transfer.sql`, held (two-step: held PR, then apply, then release PR). See §4.
**Base:** Forgejo `main` `014fc1f2` (docs PR #770 on top of `3a792632`). Code read from `/workspace/gtho-step3-docs` at `52ecbec4`, whose patch sha256 `762ff48e…ba3d` is the patch Bridge landed as #770, and whose `src/`, `supabase/` and `tests/` are identical to `3a792632`.

---

## 1. Problem and root cause

- `appendPlacementValidation` (`src/features/connector/server/writes.js:569–578`) checks every `batch_moves` insert row as a **guided-setup first placement**:
  - line 572: `if (a.from_location_id != null) add(p, 'from_location_id', 'A first placement comes from nowhere (from_location_id is null).');`
  - lines 576–577: the quantity must equal the balance already stored at `to_location_id` (`'A placement move must match the quantity at that place.'`).
  - `resolveInsertRows` (line 496) runs this for **both** `insert` (Farm Assistant) and `bulk_insert` (guided setup). It was written for the guided-setup placement import (feed-locations brief §7.2 point 2, draft import `placementRun`), which always sends `from_location_id: null` after writing the balance rows.
- So a Farm Assistant transfer, which names a `from_location_id`, is always refused. Those are the two errors Tim saw.
- **Second root cause, behind the first:** even if the preview passed, `commit` applies the stored payload with `connector_apply_rows` (`writes.js:1280`), which does a plain `INSERT` into `batch_moves` (065 lines 664–678). **Nothing in the database updates `batch_location_balances` when a `batch_moves` row is inserted**: migration 037 has no trigger, and no `move_batch` / `transfer_batch` RPC exists (checked every `CREATE FUNCTION` in `supabase/migrations/`). The web app keeps balances in step itself, in `writeTransfer` (`src/features/feed/batch-balances.js:98–115`). A connector transfer that only inserted the move row would record the move and leave the stock where it was. **The fix must move the balances too, atomically.**
- The Farm Assistant skill already promises this: `bots/templates/gtho-farm-assistant/skills/feed-delivery.md:21` says a move between sheds or yards "is a batch move (`batch_moves` plus the two balance rows). Preview it as one save." But `insert` takes **one table per preview**, so the assistant cannot put the move and both balance rows in one preview today. The fix makes **one `insert` on `batch_moves` the whole job**, with the server moving the balances.

## 2. How the web app moves feed (parity source)

`src/features/feed/batch-balances.js`:

| Rule | Web app |
|---|---|
| Transfer | `writeTransfer` (98–115): from balance −= q, to balance += q (creates the to row if missing), one `batch_moves` row with `from_location_id`, `to_location_id`, `quantity`, `moved_at` (date), `notes`. |
| Validation | `moveBatchQuantity` (121–130) and `planBatchMove` (221–248): from and to required and on this farm; from ≠ to; q finite and > 0; q ≤ the from holding; a batch with no positive holding → "nothing". |
| Full vs part | Move all moves the whole holding. Move part with q equal to the holding is treated as Move all (`STOCK_EPSILON` 1e-9). Fractions allowed, no rounding. |
| Zero row | A full move leaves the **from balance row at 0** (not deleted). `positiveBalances` and the card summary ignore 0 rows. |
| Totals | `batches.remaining` and every batch total stay the same. `remaining` is rewritten only to repair real drift (> 1e-9 from the sum of balances). |
| Unplaced batch | A batch with **no** balance rows: Move = first placement (from null). Not a transfer. |
| Date / notes | `moved_at` is a date, default today, back-dating allowed, no time of day. Notes optional. |
| Atomicity | `commitBatchMove` (291–293) wraps balances, move and remaining in one `runDurableWrite`. |
| Undo | No editing or deleting of a move (FEED_BATCH_MOVE §2.7). |

## 3. Spec — `batch_moves` through the Farm Assistant `insert`

Two kinds of `batch_moves` row on a **non-onboarding** connection:

- **A. First placement** (`from_location_id` null or omitted): **unchanged**. Today's rules stay exactly as they are (lines 569–578), including the onboarding date default in `bulk_insert`.
- **B. Transfer** (`from_location_id` not null): new, specified below.

On an **onboarding** connection, and in every `bulk_insert`, `batch_moves` stays placement-only (same message as today). Guided setup never moves stock between places.

### 3.1 Preview validation (transfer rows), in plain farm words

Refuse the whole preview (existing `validation` error, per-row `validation` entries) when:

| # | Check | Message (farmer-facing, no ids, no column names) |
|---|---|---|
| V1 | `batch_id` names a batch on this farm | "No such batch on this farm." (existing) |
| V2 | batch not archived | "That batch is archived." (existing) |
| V3 | `from_location_id` names a location on this farm, not archived | "No such location on this farm." / "That location is archived." (existing wording, on `from_location_id`) |
| V4 | `to_location_id` present, on this farm, not archived | existing `checkLoc` |
| V5 | from ≠ to | "The feed is already at that place. Choose a different place to move it to." |
| V6 | `quantity` finite and > 0 | "Quantity must be more than 0." (existing) |
| V7 | the batch has balance rows, and a balance row at from with quantity > 0 | "That batch has nothing stored at {from name}." If the batch has **no** balance rows at all: "That batch has no storage place yet. Set where it is stored first." |
| V8 | quantity ≤ the from holding, with 1e-9 slack (`PLACEMENT_EPSILON`) | "Only {available} {unit} of {batch name} is stored at {from name}." |
| V9 | several rows in one preview | Validate in row order against a running copy of the balances, so two moves out of the same pile cannot together exceed it. Mixed previews (some rows with from, some without) are refused: "Preview first placements and moves between places separately." |
| V10 | `moved_at` | Optional. If omitted, the entity default (today) stays, as for any Farm Assistant insert. A date; back-dating allowed; no other check (web parity). |
| V11 | `notes` | Optional free text (existing). |
| V12 | Farm, ownership | Existing scoping: every lookup already filters `operation_id = begin.farm.operation_id`; RLS applies on commit. |

Fractions are allowed (bales, tonnes, kg). No rounding.

### 3.2 What a committed transfer writes (same as `writeTransfer`)

For each transfer row, in order:
1. from balance row: `quantity = quantity − q` (row kept, may become 0; never deleted).
2. to balance row: `quantity = quantity + q`; insert the row if the batch has none at to.
3. insert the `batch_moves` row with the previewed `id`, `batch_id`, `from_location_id`, `to_location_id`, `quantity`, `moved_at`, `notes`.
4. `batches.remaining`: unchanged, unless the sum of the batch's balances differs from `remaining` by more than 1e-9, in which case set it to the sum (web parity, drift repair only).

`batches.quantity`, cost, DM, weight, budget flags and feed history are untouched.

### 3.3 Preview and commit replies (Farm Assistant)

- Each transfer preview row carries `names`: `batch`, `from_location`, `to_location` (today only `batch` and the to `location` are set, lines 542–547), plus `unit` (the batch's `batches.unit`).
- Each transfer preview row carries a `transfer` block (beside `names`, outside the stored `after`):
  `{ from_before, from_after, to_before, to_after, unit }`, computed from current balances in row order (running copy, as V9). Example: from 16 → 0, to 0 → 16.
- Add a plain `summary` string per transfer row, e.g. "Move 16 bales of {batch} from {from} to {to} on December 21, 2026. {from}: 16 → 0 bales. {to}: 0 → 16 bales." Names only, no UUIDs. The Farm Assistant guide already says to show previews in plain farm words.
- The stored token payload keeps `after` as today, plus per row the expected `from_before` / `to_before` (sibling of `after`, hashed with the payload) so commit can detect a stale preview (§4.3).
- Commit reply stays the existing shape (`status: 'committed'`, ids = the `batch_moves` ids). Idempotent replay unchanged.
- Placement preview rows keep today's `names` (`batch`, `location`).

### 3.4 Tool description

`insert` description gets one sentence: "To move stored feed from one place to another, insert one batch_moves row with from_location_id, to_location_id and quantity; GTHO updates the amounts at both places." No new tool, no argument change.

## 4. Atomicity and concurrency — migration `072` required

### 4.1 Why a migration
No trigger or RPC keeps `batch_location_balances` in step with `batch_moves` (§1). PostgREST gives the edge function no multi-statement transaction, so separate REST updates from `writes.js` could not be atomic. A trigger on `batch_moves` is **not** acceptable: the web app inserts its own move rows **and** updates balances itself, so a trigger would move stock twice. Therefore add one database function.

### 4.2 `public.connector_apply_batch_moves(p_commit_call_id uuid, p_rows jsonb) RETURNS jsonb`
- Same posture as `connector_apply_rows` (065 lines 457–458): `SECURITY INVOKER`, `SET search_path = public, pg_temp`, so RLS, the connector gate and table triggers apply as for a direct write. `REVOKE ALL … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated`.
- Same gates: `connector_can_save()` (look-only → `look-only`), `connector_restore_in_progress()` (→ `restore-in-progress`), `bot_operation_id()` (→ `one-farm-per-account`), 1–200 rows.
- Refuse unless the pending token (`connector_commit_token(p_commit_call_id)`) is `tool = 'insert'`, `target_table = 'batch_moves'`, and the connection is not onboarding. Every row must have `from_location_id` not null.
- Lock the batch rows `FOR UPDATE` in id order, then the balance rows `FOR UPDATE` in (batch_id, location_id) order, so concurrent transfers and web-app syncs serialise and cannot deadlock.
- Re-run V1–V9 against the locked rows. If a balance differs from the previewed expected `from_before` / `to_before`, or stock is now short, raise `connector-conflict` (commit already maps it to `conflict`: "This row changed since the preview. Preview the save again.").
- Write §3.2 for every row. Any failure raises, and the whole function rolls back: no move row, no balance change.
- Log to `connector_writes` through `connector_log_writes`: the move as `create`, each changed balance as `update` (or `create` for a new to row), and `batches` as `update` only if drift was repaired.
- Return `{ row_count, ids }` with the `batch_moves` ids, like `connector_apply_rows`.
- Stamp: `UPDATE public.operations SET schema_version = 72 WHERE schema_version < 72;` Header: file only until Tim's apply card with a verified backup. No data write, no table or column change, so `STAGED_TABLES` gets no entry and `STAGED_COLUMNS[72]` is an empty proof (as 056/057/060).
- Ship `tests/sql/072-connector-batch-transfer-rollback.sql` and a precheck if the repo pattern for 071 has one; add a `run-…-072.mjs` SQL harness like the others.

### 4.3 `writes.js` commit
- In `commitPreview`, when `consumed.tool === 'insert'`, `consumed.target_table === 'batch_moves'`, the connection is not onboarding, and every stored row has `after.from_location_id != null`: call `connector_apply_batch_moves` instead of `connector_apply_rows`. Everything else (placement rows, other tables, onboarding, bulk_insert) keeps `connector_apply_rows` unchanged.
- Map `look-only`, `restore-in-progress`, `connector-conflict` as today. Map a missing function (404 / PGRST202) to `writes_not_enabled`: "Moving feed between places through this assistant is not enabled on this farm yet."

### 4.4 Release ceiling (two-step discipline)
- **Held PR (this fix):** add `072`, set `HELD_SCHEMA_VERSIONS = [72]`, keep `RELEASED_SCHEMA_VERSION = 71`. Add `isConnectorBatchTransferReleased(ceiling, held)` (true when ceiling ≥ 72 and 72 not held). While not released, transfer rows keep today's placement-only refusal, so a `gtho-mcp` deployed before 072 is applied behaves exactly as today.
- **Release PR (after verified backup and apply of 072):** `RELEASED_SCHEMA_VERSION = 72`, `HELD_SCHEMA_VERSIONS = []`.
- Never let the transfer path run while 072 is not applied.

## 5. Audit of every other MCP write path

| Tool / path | Rule today | Onboarding-only or too narrow? |
|---|---|---|
| `insert` (any offered writable table) | Entity `validate`, catalog type checks, server-set and owner-only columns refused; window rules for `events` / `event_group_windows` / `event_paddock_windows`; lactation rules for `animal_lactation_periods`. | No. |
| `insert` `batch_moves` | Placement-only (lines 569–578). | **Yes — this bug.** Fixed here for non-onboarding connections. |
| `insert` `batch_location_balances` | Placement rules (548–567): quantity ≥ 0, no existing row at that (batch, place), balances add up to `remaining`. | Placement-shaped, but a Farm Assistant never needs to insert balances for a transfer once the server does it. Not changed. See follow-up F2. |
| `update` | Entity validate, optimistic `updated_at` check, same window/lactation rules. No placement check. | No onboarding-only guard. See follow-ups F1. |
| `archive` | Only tables with `archived` / `archived_at` / `deleted_at`. `batch_moves` and `batch_location_balances` have none → `not_archivable`. | No. Matches "no delete of a move". |
| `bulk_insert` | Onboarding only, Q-D6 tables, 400 rows. | Onboarding-only **by design** (PR D). Unchanged. |
| `preview_page` | Onboarding only. | By design. Unchanged. |
| `set_farm_settings` | Onboarding only; generic writes to `farm_settings` refused on onboarding. | By design (§15 ruling 5). Unchanged. |
| `commit` | Token / preview-id rules, hash check, ceiling, restore fence, `connector_apply_rows`. | No. Gains the §4.3 branch only. |
| `file_feedback`, `report_gap` | Feedback preview / gap log. | No. |

**Result: no other onboarding-only guard blocks a Farm Assistant job.** Related gaps found, **not fixed here**, logged as paused follow-ups (scope stays this fix):

- **F1 (paused):** `update` can change `batch_location_balances.quantity` directly, or edit a `batch_moves` row, with no move record, no check against `remaining`, and no `remaining` sync. Can drift stock. Web app has no move edit.
- **F2 (paused):** a Farm Assistant `insert` of a first-placement `batch_moves` row (from null) only records the move; it does not create the balance. Guided setup writes balances first, in a separate step. Decide later whether the Farm Assistant should be able to place a never-placed batch in one save.
- **F3 (paused):** the feed-delivery skill tells the assistant to lower the balance and `remaining` in the same preview as the `event_feed_entries` row, but one preview is one table, so a delivery through the assistant takes several commits and is not atomic (same family as OI-0213).

## 6. `TOOL_VERSION` and templates

- `TOOL_VERSION` is `src/features/connector/server/config.js:21` (`'9'`). Earlier bumps came with additive connector reply fields (for example the calc catalog rule, and Nutrient Flow 7 → 8 → 9).
- **Ruling: bump `TOOL_VERSION` to `'10'`** in the held PR. Transfer previews add reply fields (`names.from_location`, `names.to_location`, `unit`, `transfer`, `summary`), and `insert` accepts rows it refused before. Update every test that pins `'9'`: `oi-0343-forage-auds`, `oi-0354-assistant-link-guide`, `oi-0344c-connector`, `nutrient-flow-popup-auds`, `oi-0349-net-nutrient-flow-map-polish`, `oi-0351-net-nutrient-flow-shading`, `oi-0344b-connector`, `connector/named-reads`.
- `bots/templates/gtho-farm-assistant/skills/feed-delivery.md:21`: replace with: moving stored feed between sheds or yards is one `insert` on `batch_moves` with the batch, the place it comes from, the place it goes to, and the quantity; GTHO updates the amounts at both places; do **not** also change `batch_location_balances` or `remaining`. If the batch is stored in more than one place, ask which place it comes from. Show the preview summary and save only after the farmer's yes. Bump the template `VERSION` (patch) and add a `CHANGELOG.md` line. Template text is pasted into bots by hand, so the live bot may keep the old line until Orchestrator re-shares it; the tool description (§3.4) reaches every connected assistant on redeploy.
- `bots/templates/gtho-onboarding/`: no mention of a placement-only limit that needs changing; onboarding stays placement-only. No change.
- Server guide `assistant-guide.js`: no change needed (it does not mention placements). `FARM_ASSISTANT_GUIDE_VERSION` stays `'1'`.

## 7. Tests (required)

Unit (`tests/unit/connector/…`):
1. Tim's case: Farm Assistant `insert` `batch_moves`, 16 from `J3 - 1` to `K - 5`, from holding 16 → preview succeeds; row `names` has batch, from and to names and unit; `transfer` = from 16→0, to 0→16; `summary` has names and no UUID.
2. Partial: 6 of 16 → from 16→10, to (+6). Fractional 0.5 accepted. q equal to holding treated as full.
3. Refusals with the §3.1 messages and no token: same place (V5), q 0 / negative / NaN (V6), q > holding (V8), nothing at from / unplaced batch (V7), archived batch or location, other-farm batch or location, to missing, mixed preview (V9), two rows that together overdraw one pile (V9).
4. Placement regression: from null keeps today's rules and messages on Farm Assistant insert and on onboarding `bulk_insert` (including the purchase-date default). Onboarding `insert` with from set is still refused with today's message.
5. Held gate: with 72 held, transfer rows are refused as today.
6. Commit routing: transfer preview commits call `connector_apply_batch_moves`; placement and other tables still call `connector_apply_rows`; missing function → `writes_not_enabled`; `connector-conflict` → `conflict`; idempotent replay unchanged.
7. `TOOL_VERSION` is `'10'`.

SQL harness (PGlite or the repo's SQL runner):
8. Transfer full and partial: balances, kept 0 row at from, new to row created, one move row, `remaining` unchanged, `connector_writes` logged.
9. Atomic: force a failure on the second row of a two-row transfer → no move rows and no balance change.
10. Stale preview: change the from balance after preview → commit raises conflict, nothing written.
11. Concurrency: two transfers out of the same pile cannot overdraw it (lock order).
12. Look-only connection, restore in progress, onboarding connection, other farm: refused.
13. Grants: anon cannot execute; rollback script removes the function and restores the stamp.
14. Web-app parity: inserting a `batch_moves` row directly (as the web app sync does) does **not** change balances (no trigger added).

Full suite on Orchestrator's box (`/workspace/gtho-test/run-pr.sh`). No UI change, so no Playwright capture.

## 8. Docs bundled in the code PR (Step 1 Rule 5)

- `OPEN_ITEMS.md`: add **OI-0355** (this fix) with status and brief path; add follow-ups **F1–F3** as paused; add the three paused items from Tim `t2573u` (Dec 21, 11:37 AM ET) and `t2575u`–`t2576u`, each marked **PAUSED — pending Tim's backlog review**:
  - **OI-0356** — Make "Assign unassigned youngstock" a configurable Field Mode option (not hard-coded).
  - **OI-0357** — Add "Record a birth" in Field Mode, supporting either immediate dam assignment or an unassigned newborn (to attach later via the Assign flow).
  - **OI-0358** — Make the same functionality (assign unassigned youngstock, record a birth) available from buttons on the desktop detail mode in the Animal screen.
  - Update the checkpoint line: Tim unpaused only the MCP bale transfer fix (`t2578u`, 12:11 PM ET); the rest stays paused.
- `PROJECT_STATUS.md`: Active lists OI-0355 (held, waiting for apply/release/redeploy as it progresses); note the paused backlog review; `main` line updated to `014fc1f2` if still stale.
- `PROJECT_CHANGELOG.md`: one row for the Build PR.
- `bots/templates/gtho-farm-assistant/` skill, `VERSION`, `CHANGELOG.md` (§6).
- Release notes: none (connector-only, AGENTS.md release-notes rule).
- PR docs block: link this brief (`/workspace/gtho-briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md`, to land as `session_briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md`).

## 9. Go-live after merge (Tim cards via Orchestrator)

1. Held PR merges (Design PASS). `gtho-mcp` is **not** redeployed yet, or if redeployed, transfers stay refused as today (§4.4 gate).
2. Verified backup, then apply `072` (Tim card; migration gate).
3. Release PR: `RELEASED_SCHEMA_VERSION = 72`, `HELD_SCHEMA_VERSIONS = []` (Design PASS).
4. Redeploy **`gtho-mcp`** (`TOOL_VERSION` 10) **and `gtho-onboarding`** (schema-release rule: every schema release redeploys both), with the RUNBOOK ceiling check (Tim go-live card).
5. Check: Farm Assistant preview of Tim's 16-bale `J3 - 1` → `K - 5` move shows names and before/after amounts; after yes and commit, balances moved, one move row, `remaining` unchanged; guided-setup placement still works.

## 10. Out of scope
Editing or deleting a move, moving between farms, unplaced-batch placement through the Farm Assistant (F2), direct balance edits (F1), feed delivery atomicity (F3), web app changes, and every paused backlog item.
