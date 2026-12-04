# Feed batch: Move all / Move part to a new location (OI-0290 / #594)

**Status:** **SLICE 1a READY FOR BUILD** 2026-12-04. Slice 1b (separate batch row) is fully specced below but **waits on one Tim answer (Q1)**. No migration in either slice.
**Authority:** Tim, t1977u (7:20 AM ET, via Orchestrator): "I would like the ability to move feed from a batch to a new location as that is what typically happens. it is unloaded from the truck and in one pile an dthen it is moved to different spots.  So we would add a move button to the batch listing and then move all, or move partial. On move all its just a location change, on move partial its moving some number of feed, to a new location and adding a new batch entry to represent that feed. it should inherit the properties of teh original record on move."
Priority, t1978u (7:21 AM ET): "if we could slip this in somehwer quickly that would be helpful as it will help me get teh on hand right for testing the feed budget".
**Issue:** #594 (labels `build queue`; Build's parallel item, ahead of #583, beside #437 PR B). **OI:** OI-0290 (OI-0289 is #583's).
**Size:** S–M, one PR (1a). **No SQL. No migration.** Schema stays at 60.
**Related:** migration 037 (`batch_location_balances`, `batch_moves`), FA-26 feed pools / returned-feed batches, #377 stored-feed budget (FED-8/9/19–23), OI-0221, #516.

---

## 1. What already exists (read this first)

Moving feed between locations is **already built**, one tap too deep, and it already keeps one batch that holds quantity in several places:

- `batch_location_balances` (one row per batch + location, `quantity`) and `batch_moves` (append-only trail: `from_location_id`, `to_location_id`, `quantity`, `moved_at` **date**, `notes`). Migration 037. `batches.remaining` = sum of the balances (kept by `syncRemaining`).
- `moveBatchQuantity()` in `src/features/feed/batch-balances.js` and `openBatchMoveSheet()` in `batch-sheets.js` (From holding, Quantity, To location, Date, Notes). The Move button lives **only inside the batch detail sheet** (`feed-batch-move-<id>`, `batch-detail.js:~238`) and only when the batch already has a positive balance. The listing card (`feed/index.js renderBatchList`) has Details / Edit / Adjust / Archive / Delete but **no Move**.
- The card already shows the pile split: `locationSummaryText` ("Pile A (40) · Pile B (60)").
- Deliveries already draw from one location of a batch (`availableDeliveryStock(batchId, sourceLocationId)`), so a batch spread over piles feeds correctly.
- Gaps: (1) no Move on the listing; (2) the sheet has no "Move all" shortcut, and a batch with **no balance rows** (never placed) cannot be moved at all; (3) `moveBatchQuantity` writes with bare `update`/`add`, **not** `runDurableWrite` (breaks the queue-first rule); (4) the sheet rounds nothing and shows the raw quantity, no `step`.

So Tim's "move partial" for on-hand purposes needs **no new batch row**: the on-hand total, cost, DM, lot, received date and budget flags stay on the one batch by construction, and the per-pile quantities are exact. His literal wording asks for a **new batch entry** for the moved part. That is slice 1b; it adds real budget risk (section 5), so it is gated on Q1 and defaults OFF.

## 2. Slice 1a (build now): Move on the listing, Move all / Move part, durable

### 2.1 Behaviour

| Case | Result |
|---|---|
| Move button on every non-archived batch card (`feed-batch-move-<id>`, `t('feed.move')`), before Adjust. Archived cards: no Move. | Opens the existing move sheet (same sheet instance, `batch-move-sheet-wrap`). The detail-sheet Move stays. |
| Sheet mode control: **Move all** / **Move part** (default **Move all**). | Move all hides Quantity and moves the whole selected holding. Move part shows Quantity (blank, `step="any"`, `min` > 0). |
| Batch has 1 positive holding | From is fixed (shown, not a choice). |
| Batch has several holdings | From select lists "Name (qty unit)"; Move all moves **that** holding only. |
| **Move all** | Whole holding goes to To. If To already holds this batch, quantities add (existing `moveBatchQuantity` rule). The From balance row stays at 0 (existing behaviour; `positiveBalances` ignores it; card summary shows only positive rows). One `batch_moves` row (from, to, qty = whole holding). |
| **Move part** | `0 < q < holding` moves q. **q == holding** is treated as Move all. `q > holding`, `q <= 0`, blank, NaN: blocked with `feed.moveTooMuch` / `feed.moveQuantityRequired` (new). Fractions are allowed (hay in bales, tons, kg are all fractional); use `STOCK_EPSILON` (1e-9) for the equal-to-holding test; no rounding. |
| To == From | Blocked, `feed.moveSameLocation` (existing). To is required. To may be a storage or pasture location (`mountLocationChoice` as today); same farm only. |
| **Batch with no balance rows (never placed)** | Move all = "Set location": `placeInitialBalance` for `remaining` at To (what the detail sheet's Set location does). Move part = the sheet also shows **"Where is the rest?"** (required, a location choice); writes two placements, quantity `remaining - q` at the rest location and `q` at To. Never leave an unplaced remainder (the forecast flags `located != remaining` batches, and `syncRemaining` would otherwise shrink `remaining` to q). |
| Batch with `remaining <= 0` | Move button is shown but the sheet says `feed.moveNothingToMove` (new) and cannot save. |
| Date | `moved_at` is a **date** column. Default today (local), editable; back-dating is allowed and no check against `purchaseDate`. No time of day (no column, no migration). |
| Notes | Optional free text into `batch_moves.notes`. |

### 2.2 What does not change

- `batches` row: quantity (received), remaining total, unit, weight, DM%, cost, purchase date, supplier/lot, notes, `includeInBudget`, `source`, `archived` are **untouched** by a move. Totals across the farm do not change, so **on-hand, FED-8 / FED-9 cost / FED-19–23 budget and OI-0221 / #516 do not move**. Receipts (`receiptsByDate`) are untouched (no new row).
- Feed history: `event_feed_entries` keep their `batchId` and `sourceLocationId`; a move rewrites nothing. After a move, the history reads exactly as before and later deliveries pick the pile through `sourceLocationId`.
- Lineage / audit: the batch detail "Location history" (`movesFor`) already lists every move (date, from → to, qty, note). That is the audit trail. No new column.
- Partial feedings already out of the batch: Move acts on **current balances** (remaining), never on `quantity` (received). The `remaining / quantity` bar is unchanged by a move.

### 2.3 Durable write (required)

Wrap the save in `runDurableWrite(JSON.stringify([operationId, 'batch-move', crypto.randomUUID(), 1]), write)`. The callback is synchronous, **throws** on validation failure (so the whole write rolls back) and **returns the saved `batch_moves` id** (a falsy return is `no-confirmed-write`). Keep `moveBatchQuantity`'s pure validation, but add a throwing/ID-returning commit wrapper (`commitBatchMove`) so existing callers and tests of the error-string function keep working. Balance upserts, the `batch_moves` insert and `syncRemaining` all happen inside the one durable write (never nested). Offline: queue-first; two devices moving the same pile are resolved by the existing sync (last write wins on the balance rows); a 0-row update is a failure, surfaced to the sheet status, not swallowed. Same-farm: every id (batch, locations) must have `operationId === operationId`; the existing RLS on both tables (037 / 057 / 060 gate) is unchanged.

### 2.4 i18n (en.json under `feed.*`, other locales follow the repo's rule)

`feed.moveAll` "Move all", `feed.movePart` "Move part", `feed.moveRest` "Where is the rest?", `feed.moveQuantityRequired` "Enter how much to move.", `feed.moveNothingToMove` "Nothing left in this batch to move." Reuse `feed.move`, `feed.moveFrom`, `feed.moveTo`, `feed.moveDate`, `feed.moveNotes`, `feed.moveTooMuch`, `feed.moveSameLocation`.

### 2.5 Files likely touched

`src/features/feed/index.js` (card Move button, test id), `src/features/feed/batch-sheets.js` (mode control, rest-location, durable save, step), `src/features/feed/batch-balances.js` (`commitBatchMove`, unplaced path), `src/i18n/locales/en.json` (+ locale parity), `tests/unit/features/feed/batch-locations.test.js` and a new `tests/unit/features/feed/batch-move-listing-<issue>.test.js`. **Not** touched: `supabase/`, entities, `sync-registry`, `schema-release`, any calc.

### 2.6 Tests (acceptance)

1. Listing card shows Move for a non-archived batch; archived none; click opens the sheet with Move all selected.
2. Move all on a single-holding batch: balance From = 0, To = qty, `remaining` unchanged, one `batch_moves` row, qty = whole holding.
3. Move part q < holding: From = holding - q, To = prior + q, `remaining` unchanged, move row qty = q, fractional q (0.5) accepted.
4. q == holding behaves as Move all; q > holding, 0, negative, blank, NaN blocked with the right key and **no writes**.
5. Several holdings: From select; Move all moves only the selected holding.
6. To == From blocked; To required.
7. Unplaced batch, Move all: one balance at To for `remaining`; Move part: two balances (rest, To) summing to `remaining`, two `batch_moves` rows; rest location required.
8. `remaining` after any move equals the sum of balances; `batches.quantity`, cost, DM, weight, `includeInBudget` unchanged.
9. FED-8 on-hand DM and FED-9 price are identical before and after a move (golden numbers on a fixture).
10. A later delivery with `sourceLocationId` = the new pile deducts from it; from the emptied pile is refused (`availableDeliveryStock`).
11. Durable: forced throw mid-write leaves balances, moves and `remaining` untouched (rollback); the write id is a `batch_moves` id; offline queue replays once (same key returns the receipt).
12. Detail-sheet Move still works and shares the same commit path.

### 2.7 Out of scope for 1a

A new batch row for the moved part (slice 1b), editing or deleting a move, time of day, moving between farms, bulk move of several batches, a map picker for To beyond what `mountLocationChoice` already offers, any change to the Adjust sheet or deliveries.

## 3. Slice 1b (only if Tim answers Q1 = "yes, separate batch"): Move part creates a new batch

**Default OFF.** Build does not start 1b until Design records Tim's answer here. Shown as a checkbox "Make this its own batch" in Move part only (never in Move all), default unchecked, name field (default "<original name> — <To location name>"), editable.

### 3.1 Fields on the new batch

| Field | New batch |
|---|---|
| `id`, `createdAt`, `updatedAt` | new |
| `operationId`, `feedTypeId`, `unit`, `weightPerUnitKg`, `dmPct`, `costPerUnit`, `purchaseDate`, `batchNumber` (lot), `notes` (original notes + "Split from <original name> on <date>"), `includeInBudget` | **copied** from the original |
| `name` | as entered (default above) |
| `quantity` and `remaining` | both = q (the moved amount) |
| `source` | `'split'` (free text; no DB check on `batches.source`). Not selectable in the Batch sheet; displayed with a "Split from another batch" label. |
| `archived` | false |

The original keeps `quantity` (what was received) and its `remaining` drops by q, via a From-balance decrement plus a `batch_moves` row (from, to = the new pile's location, qty q, note "Split into <new name>"). The new batch gets `placeInitialBalance` at To (move row from null, note "Split from <original name>"). One `runDurableWrite`, both batches' rows inside it. Validation as 2.1 (`0 < q < whole remaining`; q == whole `remaining` = Move all, no new batch).

### 3.2 Why this is gated (budget risk, no migration way around it)

- **Receipts double count:** `receiptsByDate` (`stored-forage-lock.js`) counts a budgeted batch's full `quantity` as received when `purchaseDate >= lockDate` and `createdAt >= lockedAt`. A split child is created after the lock but is not a receipt. 1b must add `if (b.source === 'split') continue;` beside the existing `'returned-feed'` skip (calc change + test + CALC doc line) and keep the original's `quantity` unchanged.
- **Parent bar:** with the original's `quantity` unchanged, "40/100" reads like 60 were eaten. Mitigate in the card: show "(60 moved to <name>)" from the move rows; do not write a `batch_adjustments` row (that would book shrink in the variance block).
- **Costs/DM/price:** copying `costPerUnit`, `dmPct`, `weightPerUnitKg` keeps FED-9 on-hand $/kg DM unchanged, but the batch count goes up, so FED-9's "unpriced batch" list and the forecast's `located != remaining` check must be re-tested on a fixture (tests 9 and a split fixture).
- Lineage is carried only by notes and move rows (no `parent_batch_id`); a column would be an optional migration **061+**, a separate decision and Tim card, not part of this slice.

### 3.3 1b acceptance additions

Child copy table matches; farm on-hand DM and FED-9 price unchanged after a split; `receiptsByDate` does not count the child; the original's remaining drops by q; both detail sheets list the linking moves; rollback test as in test 11; archived or `includeInBudget=false` original produces a child with the same flags.

## 4. Migration call

**No migration for 1a. No migration for 1b.** Everything uses existing columns: `batch_location_balances.quantity`, `batch_moves.moved_at` (date) and `notes`, and for 1b `batches.source` (free text) plus `notes`. A real lineage column (`batches.split_from_batch_id`) or a move time of day would each need a migration plus a verified backup and Tim's card; both are optional and deliberately left out so this ships without one.

## 5. Tim-only question (one)

**Q1.** When you move part of a pile, do you want it to stay **one batch that shows where each part is** ("Pile A 40 · Pile B 60"), or do you want the moved part to become **its own separate batch** in the list? Design recommendation: **one batch with pile locations** (already how the app works, so the on-hand counts, cost and budget stay exactly right and you can have it today). A separate batch is possible but is riskier for the feed budget and adds clutter; we would only add it if you want to name or track each pile on its own.

Everything else is decided here: unit = the batch's own unit (bales stay bales; fractions allowed; weight is derived from the batch's weight per unit), the move **date** is recorded (date only, defaults to today, can be back-dated), and a move never changes on-hand totals.

## 6. Review (Design S1–S8) and PR block

Design reviews S1–S8 strictly. Pay particular attention to: 2.1 unplaced-batch path (no unplaced remainder), 2.2 (no change to `batches` totals, so FED-8/9/19–23 golden numbers), 2.3 (single durable write, sync callback, throws, returns the move id, no nesting), and tests 3, 7, 9, 11. Code PRs merge on Design PASS (Tim t1927u). PR body: `Closes #594` (1a; if 1b is not built, leave the issue open with 1b noted, or split 1b to its own issue), link this brief (`session_briefs/FEED_BATCH_MOVE_2026-12-04.md`), and the docs block line: **"No SQL, no migration; no schema change; `runDurableWrite`; FED totals unchanged (test 9)."**
