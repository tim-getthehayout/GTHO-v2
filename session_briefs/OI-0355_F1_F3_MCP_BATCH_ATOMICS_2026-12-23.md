# OI-0355 F1–F3: Farm Assistant stored-feed atomics and safety (build brief, rev 1, 2026-12-23)

**Status:** **READY FOR BUILD. 0 open questions.** Every behaviour below follows a web-app invariant that already exists (Move / Set location, Log feeding, manual feed entry edit, Adjust). The one related gap this brief does not close is listed as a follow-up (§9), not as a question.
**Authority:** Tim `t2592u`, Wednesday Dec 23, 2026, 6:57 AM ET, via Orchestrator `ask-45inoj`: "Let's do the young stock and the rest you listed afterwards except for 0221 as I need to work on that feature in general." Orchestrator lists **Farm Assistant follow-ups (OI-0355 F1–F3)** as queue item 2, after the youngstock bundle (OI-0356–0358).
**Base inspected (read-only):** `/workspace/forgejo-gtho-v2` at `main` `43fcb58ce109a6fbfa114bcf7fb2f79eeb5e4a94` (PR #773 docs tip on `ce63de46`). Working tree clean apart from one untracked scratch file (`heat-controls.pre762.js`), which was ignored. Forgejo was not reachable from the box (SOCKS error), so this is the latest local `main`.
**Size:** M–L. **Migration: YES.** `073_connector_batch_atomics.sql`, held. Two-PR pattern: held PR, then verified backup + apply (Tim card), then release PR. See §6.

---

## 1. Scope (OPEN_ITEMS.md lines 25–27 on `43fcb58c`)

- **F1:** `update` can change `batch_location_balances.quantity` directly, or edit a `batch_moves` row, with no move record, no check against what is left, and no remaining sync. The web app has no move edit.
- **F2:** A Farm Assistant insert of a first placement (`from_location_id` null) only records the move. It does not create the balance. Guided setup writes balances first, in a separate step.
- **F3:** The feed-delivery skill tells the assistant to lower the balance and remaining in the same preview as the feeding row, but one preview is one table, so a delivery through the assistant takes several commits and is not atomic (same family as OI-0213).

## 2. What was inspected

| Area | Files / objects | Finding |
|---|---|---|
| MCP write engine | `src/features/connector/server/writes.js` (1,494 lines): `previewInsert` 387, `resolveInsertRows` 430, `appendPlacementValidation` 542–679, `previewBulkInsert` 738 (`placementOnly: true` at 753), `previewUpdate` 1057–1140, `previewArchive` 1194, `commitPreview` 1252–1450, `finishPreview` 349–360 (`next_step` at 358) | `previewUpdate` has **no** rule for `batch_location_balances`, `batch_moves`, `batches` or `event_feed_entries` beyond entity `validate`. |
| Tool surface | `src/features/connector/server/tools.js:141` (`insert` description, transfer sentence), `ONBOARDING_TOOL_DEFS` 283–288; `assistant-guide.js` (`FARM_ASSISTANT_GUIDE_VERSION = '2'`); `config.js:21` `TOOL_VERSION = '11'` | Onboarding descriptions are derived from connector ones by string replace (OI-0359). |
| Table rules | `src/features/connector/table-rules.js:34,52,55`; `server/catalog.js:102–106,132` | Every offered table except `operations` and the two pull-only historical tables is writable. `quantity`, `remaining`, `batch_id`, locations are not `read_only`. |
| Catalog | `src/features/connector/table-catalog.js:212–221` (`batch_adjustments`), 223–231 (`batch_location_balances`), 232–241 (`batch_moves`), 266–283 (`batches`), 330+ (`event_feed_entries`) | `batch_moves` has **no `updated_at`**, so an update there has no optimistic-concurrency version. Neither `batch_moves` nor `batch_location_balances` nor `event_feed_entries` has an archive column, so `archive` already refuses them (`not_archivable`). |
| Entities | `src/entities/batch-location-balance.js` (quantity ≥ 0 only), `src/entities/batch-move.js:30–42` (quantity ≥ 0 only), `src/entities/batch.js:55–62` (remaining only must be a number; **no ≥ 0 check**), `src/entities/event-feed-entry.js:14–58,61–89` | Entity validation does not protect stock. |
| Schema | `supabase/migrations/037_batch_location_balances.sql` (tables, `UNIQUE (batch_id, location_id)`, `event_feed_entries.source_location_id`; header: trail is append-only, `remaining` = sum of balances kept by the app); `005_d5_events.sql:122–134`; `023_feed_removal_columns.sql`; `043_event_feed_pool_snapshots.sql`; `004_d4_feed_inventory.sql:94–104` (`batch_adjustments`) | No trigger on `batch_moves`, balances or feed entries. |
| Connector SQL | `064_connector_writes.sql` (apply_rows, look-only restrictive policies 619–640), `065_onboarding_pr_d.sql:309` (`connector_commit_token`), `:460` (`connector_apply_rows`, current), `072_connector_batch_transfer.sql` (`connector_batch_transfer_token` 14–35, `connector_apply_batch_moves` 40–308), `tests/sql/072-connector-batch-transfer-rollback.sql`, `tests/sql/run-connector-batch-transfer-072.mjs` | 072 is the pattern for 073: SECURITY INVOKER apply function, definer token helper that adds `kind`, locks, stale-preview conflict, `connector_log_writes`, stamp. |
| Release ceiling | `src/data/schema-release.js:25` `RELEASED_SCHEMA_VERSION = 72`, `:172` `HELD_SCHEMA_VERSIONS = []`, `:371` `isConnectorBatchTransferReleased` | Next number is **73**. |
| Guided setup | `supabase/functions/gtho-onboarding/index.js`; `src/features/onboarding/server/draft-import.js:16,165–200` (`placementRun`: `bulk_insert` of `batch_location_balances`, then `bulk_insert` of `batch_moves` with `from_location_id: null`); `upload-files.js:272`; `writes.js:601–603` (transfers off for onboarding and `placementOnly`) | Guided setup writes balances and placement moves **only through `bulk_insert`** on an onboarding connection. It relies on the placement rule "move must match the balance already at that place". |
| Web app parity | `src/features/feed/batch-balances.js` (`writeInitialPlacement` 75, `writeTransfer` 98, `applyRemainingDelta` 137, `availableDeliveryStock` 162, `deductDelivery` 184, `planBatchMove` 221, `writeBatchMove` 255, `planInitialPlacement` 304, `writeInitialPlacementCommit` 319, `restoreDelivery` 365); `batch-sheets.js:684–693,737` and `batch-detail.js:286` (placement quantity = `remaining`); `batch-sheets.js:905–940` (Adjust); `delivery.js:488–492,540,584–590`; `events/feed-entry-inline-form.js:225–310` | See §3. |
| Template | `bots/templates/gtho-farm-assistant/` `VERSION` `0.1.2`, `skills/feed-delivery.md`, `skills/saving-with-preview.md`, `INSTRUCTIONS.md`, `CHANGELOG.md` | `feed-delivery.md` step 4.2 tells the assistant to lower the balance and `remaining` itself. |
| Earlier briefs | `session_briefs/OI-0355_MCP_BALE_TRANSFER_2026-12-21.md`, `session_briefs/OI-0359_MCP_PREVIEW_BEFORE_COMMIT_2026-12-21.md` | Patterns reused: V-table messages, held gate, `next_step`. |

## 3. Web-app invariants (parity source)

| Invariant | Where |
|---|---|
| First placement writes **one balance row and one `batch_moves` row with `from_location_id` null**, in one durable write. Only allowed when the batch has **no** balance rows (`placed` error otherwise). `remaining` is rewritten only to repair drift > 1e-9. | `batch-balances.js:75–88, 304–344` |
| The placed quantity is the batch's **`remaining`** (Set location, create/edit batch). | `batch-detail.js:286`, `batch-sheets.js:685` |
| An unplaced batch moved in part is split: the moved part and the rest each get a placement, so nothing is left unplaced. | `planBatchMove` `place-split`, `writeBatchMove` 262–266 |
| Transfer: from − q, to + q, one move row; from row kept at 0; `remaining` unchanged. No move edit or delete. | `writeTransfer`, OI-0355 brief §2 |
| Delivery: deduct from the source balance (which must be > 0) and set `remaining` = sum; a batch with **no** balance rows lowers `remaining` only. Refuse when q > available (1e-9 slack). Never negative (`Math.max(0, …)` after the check). | `availableDeliveryStock` 162–177, `deductDelivery` 184–197 |
| Delivery source: if the batch has exactly **one** positive holding, that place is the source; if more than one, the source is required. | `delivery.js:488–492` |
| Editing a feeding that changes quantity, batch or source: put the old quantity back at the old source, then deduct the new one; all in one durable write. A date/time/paddock-only edit does not touch stock. | `feed-entry-inline-form.js:283–297` |
| Adjust: changes one balance (or `remaining` when unplaced) **and** writes a `batch_adjustments` row with a reason, in one durable write; never below 0. | `batch-sheets.js:905–940`, `applyRemainingDelta` |

## 4. Design

All new rules apply **only to farm-assistant connections** (`!isOnboardingConnection(begin)`). Onboarding connections and every `bulk_insert` keep today's behaviour byte-for-byte (§7).

### 4.1 F1: block direct stock edits (no SQL needed)

In `previewUpdate`, for a farm-assistant connection, refuse the whole preview with the existing `validation` error (per-row entries) when:

| Table | Refuse when | Message (plain farm words, no ids or column names) |
|---|---|---|
| `batch_location_balances` | any row is targeted (any change, including `quantity`, `batch_id`, `location_id`) | "The amount stored at a place is changed by moving, feeding or adjusting the batch, not by editing it directly. To move feed, record a move between places. To correct an amount or fix a wrong move, use Adjust on the batch in the GTHO app." |
| `batch_moves` | any row is targeted | "A recorded move can't be edited. To undo a wrong move, move the feed back, or use Adjust on the batch in the GTHO app." |
| `batches` | `changes` names `remaining` | "What's left of a batch changes when feed is fed, moved or adjusted, not by editing it directly. To correct an amount, use Adjust on the batch in the GTHO app." |

- Why `batches.remaining` is included: it is the same hole as F1 (a direct stock edit with no record and no balance sync), and `batch.js` validate has no ≥ 0 check, so it can even go negative. Without this, F1 is trivially bypassed. Other `batches` columns stay editable as today.
- Why no "adjustment move type": the app corrects amounts with **Adjust** (`batch_adjustments` + balance + `remaining`), not with a move. A connector `insert` on `batch_adjustments` today records the adjustment only and does not change stock, so the message points to the app rather than to an assistant adjustment. Making assistant adjustments atomic is **not** in F1–F3 (follow-up, §9).
- Commit-time guard: a preview token lives 10 minutes, so a token issued before the redeploy could still commit. In `commitPreview`, for a farm-assistant connection, if `consumed.tool === 'update'` and (`target_table` is `batch_location_balances` or `batch_moves`, or `target_table === 'batches'` and any stored row's `after.remaining` differs from `before.remaining`), fail with `validation` and the same message, before applying rows.
- `insert` on these tables is not part of F1 (balance inserts are placement-shaped and checked, §4.2 note). `archive` already refuses these tables.
- No migration. F1 is active as soon as the held PR's `gtho-mcp` is deployed.

### 4.2 F2: a first placement through the Farm Assistant creates the balance (SQL: 073)

Farm-assistant `insert` on `batch_moves` where `from_location_id` is null or omitted. Today (writes.js 607–618) it is refused unless a balance already exists at `to_location_id` with the same quantity, and commit only inserts the move.

New rule, per batch, when schema 73 is released and not held:

| Case | Behaviour |
|---|---|
| P-A. Batch has **no** balance rows, and the placement rows for that batch in this preview **sum to `batches.remaining`** (1e-9) | Accept. Commit writes, for each row: the balance row at `to_location_id` (quantity = row quantity; must not already exist, guaranteed by "no balance rows"), then the `batch_moves` row (`from_location_id` null). `remaining` unchanged except drift repair > 1e-9 (web parity). One preview may place one batch at one place, or split it across several places (web `place-split` parity); two rows for the same (batch, place) are refused: "That batch is placed at {place} twice in this preview." |
| P-B. Batch has no balance rows, sum ≠ `remaining` | Refuse: "Place all of what's left: {remaining} {unit} of {batch} isn't stored anywhere yet." If `remaining` ≤ 0: "{batch} has nothing left to place." |
| P-C. Batch already has balance rows, and a balance at `to_location_id` equals the row quantity | **Unchanged from today:** record the move only. (Keeps compatibility with a balance written earlier.) |
| P-D. Batch already has balance rows, otherwise | Unchanged refusal: "A placement move must match the quantity at that place." |
| Existing checks | batch exists / not archived, `to_location_id` on this farm / not archived, quantity > 0: unchanged messages. |

Preview rows for P-A carry `names` (batch, location), `unit`, a `placement` block `{ quantity, remaining, creates_balance: true }` and a `summary`: "Place {q} {unit} of {batch} at {place} on {date}. {place}: 0 → {q} {unit}." The stored payload keeps `after` plus, beside it, `place_mode: 'create'` and `remaining_before` (hashed), so commit can detect a stale preview.

Note: farm-assistant `insert` on `batch_location_balances` stays as today (placement-shaped: no existing row at that place, balances add up to `remaining`). It is not needed for F2 once the move creates the balance.

Date: a farm-assistant placement keeps the entity default for `moved_at` (today) as today; the purchase-date default stays `bulk_insert`-only (`defaultPlacementDates`, writes.js 682–707).

### 4.3 F3: a feed delivery through the Farm Assistant is one atomic save (SQL: 073)

Farm-assistant `insert` on `event_feed_entries`. A row is a **stock delivery** when `batch_id` is set, `source_event_id` is null, (`entry_type` is null or `'delivery'`), and (`kind` is null or `'inventory_feeding'`). Moved feed (`source_event_id` set), removals and pool rows are inserted exactly as today with no stock change.

Preview validation for stock deliveries, in row order against a running copy of balances and `remaining` (several deliveries from one pile cannot together exceed it), when 73 is released:

| # | Check | Message |
|---|---|---|
| D1 | batch on this farm, not archived | existing wording |
| D2 | quantity > 0 | existing entity message |
| D3 | batch has balance rows: resolve source. Exactly one positive holding → that place is the source, as the web sheet does (`delivery.js:489–490`); a different named `source_location_id` is replaced by it and shown in `defaulted`. More than one positive holding → `source_location_id` required: "{batch} is stored in more than one place. Say where the feed was taken from." Named source must be a positive holding of this batch on this farm: "{batch} has nothing stored at {place}." | |
| D4 | batch has **no** balance rows: unplaced. `source_location_id` must be null; stock is `remaining`. | "{batch} isn't stored at a place, so leave the place it came from blank." |
| D5 | quantity ≤ available (source holding, or `remaining` when unplaced), 1e-9 slack | "Only {available} {unit} of {batch} is left{ at {place}}." |

Preview rows carry `names` (batch, event, paddock, source place), `unit`, a `delivery` block `{ stock_before, stock_after, remaining_before, remaining_after, unit }` and a `summary`. The stored payload keeps `after` (with the resolved `source_location_id` written into it when defaulted, shown in `defaulted`) plus `stock_before` and `placed` (hashed).

Commit writes, per row, in one transaction: source balance − q (floored at 0 only within epsilon), or `remaining` − q when unplaced; `remaining` = sum of balances when placed; then insert the `event_feed_entries` row with the previewed id and columns.

**Editing a feeding (same family, included):** farm-assistant `update` on `event_feed_entries` of a stock delivery, when the change touches `quantity`, `batch_id` or `source_location_id`: preview computes the web edit (put old quantity back at old source, then deduct new), with the same checks D1–D5 on the restored state; commit does it atomically with the row update. Changes to date, time or delivery paddock only do not touch stock and keep today's plain update. Changing a row into or out of moved-feed / removal / pool kinds is refused: "That feeding can't be changed this way. Change it in the GTHO app."

Skill text is corrected so the assistant never edits balances or `remaining` for a delivery (§5.3).

## 5. Connector surface text

### 5.1 `insert` description (`tools.js:141`)
Append after the transfer sentence: ` To place a batch that is not stored anywhere yet, insert one batch_moves row with the batch, to_location_id and quantity, and no from_location_id; GTHO records where it is stored. To feed a batch to a group, insert the event_feed_entries row; GTHO lowers the amount stored and what is left.` Keep the exact sentence `Nothing is saved until you call commit with the returned token.` and `PREVIEW_STOP_RULE`. Extend `onboardingWording` to strip the two new sentences as well, so `ONBOARDING_TOOL_DEFS` stays byte-identical (OI-0359 constraint; `onboarding-no-commit` test).

### 5.2 Guide (`assistant-guide.js`)
No change needed. If Build adds a line, bump `FARM_ASSISTANT_GUIDE_VERSION` `'2'` → `'3'` and keep length ≤ 9,000.

### 5.3 Template `bots/templates/gtho-farm-assistant/` (`VERSION` `0.1.2` → `0.1.3`)
- `skills/feed-delivery.md` step 4: replace 4.1–4.2 with: "4. One preview: one `insert` on `event_feed_entries` with `event_id`, `batch_id`, `location_id` (the paddock that got it), `source_location_id` (where it came from, when the batch is stored in more than one place), `date`, `time`, `quantity`, `entry_type` delivery, plus the snapshot fields from the batch (use `describe`). GTHO lowers the amount stored at that place and what is left, in the same save. Do not change `batch_location_balances` or `remaining` yourself."
- `skills/feed-delivery.md` "Not this skill": add "Placing a batch that is not stored anywhere yet: one `insert` on `batch_moves` with the batch, `to_location_id` and quantity, and no `from_location_id`." and "Never edit the amount stored at a place, a recorded move, or a batch's remaining directly."
- `CHANGELOG.md` new top entry for 0.1.3 describing F1–F3 in one line each.
- `saving-with-preview.md` unchanged (its preview-stop rule stays).

### 5.4 Versions
`TOOL_VERSION` `'11'` → `'12'`. Template `0.1.3`. `CONNECTOR_VERSION` unchanged.

## 6. Migration `073_connector_batch_atomics.sql` and PR split

### 6.1 Why SQL
PostgREST gives the edge function no multi-statement transaction; F2 writes a balance and a move, F3 writes stock and a feeding. Same reasoning as OI-0355 §4.1. No triggers (the web app maintains balances itself).

### 6.2 Functions
- Reuse `public.connector_batch_transfer_token(uuid)` from 072 (returns the pending token plus `kind`). Do not replace it.
- `public.connector_apply_batch_placements(p_commit_call_id uuid, p_rows jsonb) RETURNS jsonb`: F2. Token must be `insert` / `batch_moves`, `kind = 'farm_assistant'`, every row `from_location_id` null and `place_mode = 'create'`. Lock batches in id order, then balances in (batch_id, location_id) order. Re-check: batch still has no balance rows, `remaining` equals `remaining_before`, per-batch sum equals `remaining`. Insert balances, insert moves, drift repair, log (`batch_location_balances` create, `batch_moves` create). Any failure rolls back all.
- `public.connector_apply_feed_deliveries(p_commit_call_id uuid, p_op text, p_rows jsonb) RETURNS jsonb`: F3, `p_op` in (`insert`, `update`). Token must match `p_op` / `event_feed_entries`, `kind = 'farm_assistant'`. Lock batches then balances in the same order. Re-check `stock_before` (conflict → `connector-conflict`), re-check availability, write stock then the feeding row (insert) or restore-then-deduct then update (update). Log each changed balance / batch and the feeding row.
- Posture for both: `SECURITY INVOKER`, `SET search_path = public, pg_temp`; same gates as 072 (`connector_can_save`, `connector_restore_in_progress`, `bot_operation_id`, 1–200 rows); `REVOKE ALL … FROM PUBLIC, anon`; `GRANT EXECUTE … TO authenticated`.
- Stamp `UPDATE public.operations SET schema_version = 73 WHERE schema_version < 73;`. No table or column change, so `STAGED_COLUMNS[73]` is an empty proof. `tests/sql/073-connector-batch-atomics-rollback.sql` drops the new functions and restores stamp 72. Harness `tests/sql/run-connector-batch-atomics-073.mjs` modelled on the 072 one.
- Header: FILE ONLY until Tim's apply card with a verified backup.

### 6.3 `writes.js` commit routing
Add branches beside the 072 transfer branch (writes.js 1376–1389), farm-assistant only:
- `insert` / `batch_moves`, every row `from_location_id == null`, every row `place_mode === 'create'` → `connector_apply_batch_placements`. Placement rows without `place_mode` (P-C, older tokens) keep `connector_apply_rows`.
- `insert` or `update` / `event_feed_entries`, payload marked as a stock delivery (insert) or stock-changing edit (update) → `connector_apply_feed_deliveries`.
- Missing function (404 / PGRST202) → `writes_not_enabled`: "Placing or feeding stored feed through this assistant is not enabled on this farm yet." `connector-conflict` → `conflict` as today.
- F1 commit-time guard (§4.1) runs before apply.

### 6.4 Release ceiling and PR split
**Decision: one held PR for F1+F2+F3, then one release PR.** They share `writes.js`, the template and the same stock invariants, and F1 closes the bypass that would otherwise undo F2/F3.

1. **Held PR:** F1 (preview + commit guard, active on deploy), `073` file + rollback + harness, F2/F3 preview and commit code behind `isConnectorBatchAtomicsReleased(ceiling, held)` (new, true when ceiling ≥ 73 and 73 not held), `HELD_SCHEMA_VERSIONS = [73]`, `RELEASED_SCHEMA_VERSION` stays 72. While held, F2 and F3 behave exactly as today. Template 0.1.3, `TOOL_VERSION` 12, docs.
2. Verified backup, then apply `073` (Tim card; migration gate).
3. **Release PR:** `RELEASED_SCHEMA_VERSION = 73`, `HELD_SCHEMA_VERSIONS = []`.
4. Redeploy **both** `gtho-mcp` and `gtho-onboarding` (schema-release rule: every `RELEASED_SCHEMA_VERSION` bump redeploys both), on a Tim go-live card.

If the held PR merges and `gtho-mcp` is redeployed before release, only F1 takes effect; that is safe.

## 7. Guided-setup parity (`gtho-onboarding` must not break)

- Guided setup writes placements through `bulk_insert` (`draft-import.js` `placementRun`), which calls `resolveInsertRows(..., { placementOnly: true })`, so `transfersOn` is false and the placement-only branch runs. F2 changes only the farm-assistant branch; `placementOnly` and onboarding connections keep lines 607–618 unchanged.
- Onboarding commit uses `connector_apply_rows`; the new commit branches require `!onboarding`, and the SQL functions refuse `kind <> 'farm_assistant'`.
- F1 refusals and the F3 edit rule are skipped on onboarding connections, so a guided-setup `update` card on balances, moves, batches or feed entries behaves as today.
- Onboarding tool descriptions must stay byte-identical (extend the `onboardingWording` strip). Onboarding previews keep no `next_step`.
- Tests: existing guided-setup placement tests (balance `bulk_insert` then move `bulk_insert`) pass unchanged; add one asserting an onboarding `insert` of a placement move with no balance is still refused with today's message.
- Even though onboarding behaviour is unchanged, the schema 73 release still redeploys `gtho-onboarding` with `gtho-mcp`.

## 8. OI-0359 preview-before-commit rule

Every new or changed write path (F1 refusal is an error, no token; F2 placement preview; F3 delivery preview; F3 edit preview) goes through `insert` / `update` → `finishPreview`, which adds `next_step` for farm assistants (writes.js 358). No new tool, no new commit path. `PREVIEW_NEXT_STEP`, the stop sentences in the tool descriptions, guide §4 and `saving-with-preview.md` stay unchanged. Tests assert `result.next_step === PREVIEW_NEXT_STEP` on a placement preview, a delivery preview and a feeding-edit preview, and that refusals carry no token.

## 9. Tests (required) and follow-ups

Unit (new `tests/unit/connector/oi-0355-f1-f3-batch-atomics.test.js`):
1. F1: farm-assistant `update` on `batch_location_balances`, on `batch_moves`, and on `batches` changing `remaining` → `validation` with the §4.1 message, no token. Other `batches` columns still preview. Onboarding `update` on those tables unchanged. Commit of a pre-existing farm-assistant update token on those tables → refused, nothing written.
2. F2 released: unplaced batch, one placement = `remaining` → preview accepted with `placement.creates_balance`, names, summary, `next_step`. Split across two places summing to `remaining` → accepted. Sum ≠ `remaining` → P-B message. Already placed, matching balance → record-only as today. Already placed, mismatch → today's message. Held (73 held) → exactly today's behaviour.
3. F3 released: delivery from single holding defaults source; multiple holdings without source → D3; too much → D5; unplaced batch lowers `remaining`; several rows from one pile checked cumulatively; moved feed (`source_event_id`) unchanged; feeding edit changing quantity restores then deducts; date-only edit unchanged. Held → today's behaviour.
4. `TOOL_VERSION` `'12'`, template `0.1.3`; move existing `'11'` pins. Onboarding descriptions byte-identical to `43fcb58c`.

SQL harness (PGlite):
5. Placement creates balance + move; split placement; stale `remaining_before` → conflict; atomic rollback on forced failure.
6. Delivery deducts balance and syncs `remaining`; unplaced lowers `remaining`; stale `stock_before` → conflict; concurrent deliveries cannot overdraw; edit path.
7. Onboarding kind refused by both functions; look-only, restore in progress, other farm refused; anon cannot execute; rollback restores stamp 72; direct web-app inserts of moves/feed entries do not change balances (no trigger added).

Full suite on the box (`/workspace/gtho-test/run-pr.sh`), UTC and America/New_York. No UI change, no Playwright.

Docs bundled in the held PR: this brief as `session_briefs/OI-0355_F1_F3_MCP_BATCH_ATOMICS_2026-12-23.md`; `OPEN_ITEMS.md` F1–F3 status; `PROJECT_STATUS.md`; `PROJECT_CHANGELOG.md`; template files. Release notes: none (connector-only / held migration). PR docs block: `Docs: session_briefs/OI-0355_F1_F3_MCP_BATCH_ATOMICS_2026-12-23.md`.

**Follow-ups (log, not blocking):**
- Assistant `insert` / `update` on `batch_adjustments` records the adjustment without changing stock (same family). Point farmers to the app for now; a later item could make it atomic.
- Farm-assistant `insert` on `batches` can set `remaining` (creating stock), fine; not changed.

## 10. Open questions

**0 open questions — READY FOR BUILD.**
- Balance / move / remaining corrections: blocked and pointed to Adjust in the app, matching the app, which has no direct edit.
- Not enough stock: refused with the amount left, never negative, matching `deductDelivery` and `moveBatchQuantity`.
- Placement quantity: must place all of `remaining` (one place or a split), matching Set location and `place-split`.

## 11. Out of scope

Web-app changes, OI-0213 (feeding-sheet atomicity in the app), assistant batch adjustments, OI-0221, guided-setup polish, and the youngstock bundle.
