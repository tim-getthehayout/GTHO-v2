# Feed delivery to an event: pick feed from several storage locations in one save

**Status:** LOCKED (ready for build; queued behind PR 2A and Forecast DMI by group). Design, Saturday Dec 26, 2026, 1:35 PM ET (Orchestrator `ask-32emyh` on Tim `t2711u`).
**Source:** Tim field feedback `t2711u` (Sat Dec 26, 2026, 1:29 PM ET), relayed by Orchestrator (`ask-45use3`): "Just delivered feed to an event and was not able to select feed from multiple locations simultaneously. That should be allowed."
**Inspected:** box clone `/workspace/gtho-test/sha-63df6656f040`, HEAD `63df6656f04006f90e9722a998cd038546a801da` (live `main`, schema ceiling 75, `src/data/schema-release.js:30`).
**Queue:** behind Phase 2 PR 2A (`feat/cert-standards-pr2a`) and `Forecast DMI by group` (`feat/reports-dmi-forecast-by-group`). Own branch: `feat/feed-delivery-multi-location`. PR 2A is not touched.

## 1. What happens today (verified by reproduction)

Every way to deliver feed to an event opens the same **Log feeding** sheet, `openDeliverFeedSheet` in `src/features/feed/delivery.js:38`:

| Surface | Entry point |
|---|---|
| Event detail, **+ Add feed** | `src/features/events/detail.js:812` |
| Events list, **Deliver feed** | `src/features/events/index.js:342` |
| Dashboard event card, **Deliver Feed** | `src/features/dashboard/index.js:1660` |
| Field Mode, **Feed animals** | `src/features/field-mode/index.js:212-213` (same sheet; Field Mode has no delivery flow of its own) |
| Farm Assistant review | `src/features/assistant/farm-ui.js:22` |

The sheet already lists **every storage location as its own section**, with feed-type sub-headings (`delivery.js:93-108`, `:136-147`). A batch stored in two places shows once under each place, with that place's quantity.

I reproduced this in a scratch copy of the clone (jsdom, the existing `delivery-by-location` fixture: B1 "Orchard grass 2026" in Barn 60 and Field pad 40, B2 "Round bales May" in Barn 18, B3 corn silage unplaced):

- **Different batches from different locations already works.** Picking B2 under Barn and B1 under Field pad keeps both rows selected (2 selected). Saving writes two `event_feed_entries` rows: B2 from Barn qty 2, B1 from Field pad qty 3.
- **The same batch from two locations does not.** Picking B1 under Barn, then B1 under Field pad, leaves **1** row selected: the Field pad row. The Barn row is deselected.

So the only thing the sheet blocks is drawing **one batch from two storage locations in one save**. That matches Tim's words if the feed he delivered was one batch (or one hay) stored in two places, which is common after a partial Move.

## 2. Root cause

`src/features/feed/delivery.js:117-122`, `toggleRow`:

```js
// One line per batch: picking the batch under another place moves the line there.
function toggleRow(batchId, locationId) {
  const idx = selectedLines.findIndex(l => l.batchId === batchId);
  if (idx >= 0 && lineSource(selectedLines[idx]) === locationId) selectedLines.splice(idx, 1);
  else if (idx >= 0) selectedLines[idx].sourceLocationId = locationId;
  else selectedLines.push({ batchId, qty: 0, sourceLocationId: locationId });
```

- Line 119 finds the existing line by **`batchId` only**, not by `(batchId, source location)`.
- Line 121: if that batch is already selected from another place, the tap **moves** the line to the new place instead of adding a second line. The quantity typed for the first place goes with it.

This was deliberate in OI-0311 Slice B (`session_briefs/OI0311_FEED_LOCATIONS_2026-12-13.md` §5.1): "One line per batch, one source per batch per save ... Selecting the same batch under a second place moves the line to that place ... To feed one batch from two places, save twice, as today." The unit test `tests/unit/features/feed/delivery-by-location.test.js:117` ("B2: ... picking the batch under another place moves the line") locks that behavior in. Tim's new feedback overrides it.

**Field Mode:** same root cause, same lines. `src/features/field-mode/index.js:212-213` calls `openDeliverFeedSheet`, so fixing `delivery.js` fixes Field Mode too.

**Not a cause:**
- No location filter, tab, or radio hides other locations. All sections render at once.
- The "Delivering to" paddock picker (`delivery.js:266-283`) picks the **destination** paddock and does not clear `selectedLines`.
- The inline feed form (`src/features/events/feed-entry-inline-form.js`) is used for **Edit** only in the UI (`openEditMode` from `detail.js:49`); `openAddMode` is reached only from tests. Edit works on one saved row, which has one `source_location_id`, so it is not a multi-select surface.
- Move feed out (`src/features/events/move-feed-out.js`) removes feed from an event; it is not a delivery.

## 3. Data model and persistence (schema 75)

- `event_feed_entries` (`supabase/migrations/005_d5_events.sql`): one row = one batch, one delivery paddock (`location_id`), one quantity. `source_location_id` (migration 037, lines 82-85) = the storage location the feed came from. **No unique constraint** on `(event, batch, source)`; only plain indexes (`059_additive_indexes.sql:77-85`).
- `batch_location_balances`: `UNIQUE (batch_id, location_id)` (`037_batch_location_balances.sql:16`), the stock at each place.
- The save loop already writes **one row per planned line** (`delivery.js:480-500`, `:580-586`), each with its own `sourceLocationId`, and deducts each from its own place with `deductDelivery(batchId, sourceLocationId, qty)`.
- Stock check is already **per `(batch, source location)`**: `availableDeliveryStock` returns `poolKey = batchId + source` (`src/features/feed/batch-balances.js:162-176`), and `delivery.js:533-551` sums requests per `poolKey` before comparing. Two lines of the same batch from two places are checked against their own balances. Two lines that resolve to the same place would be summed, which is correct.
- Source resolution at save (`delivery.js:483-488`): if the batch has exactly one positive holding, that holding is used; otherwise the line's `sourceLocationId`. A batch in two places keeps each line's own source. No change needed.
- Durable write: `delivery.js:598` wraps the whole save in `runDurableWrite` when pool writes are on (schema >= 43, so yes at 75), so all rows and deductions commit together or roll back together, including offline.

**Conclusion: zero migrations. No `src/calcs/` change.** Each saved row is an ordinary delivery row.

**Edit / delete:** per row, unchanged. Edit (`feed-entry-inline-form.js:284-300`) restores the row's old quantity to its old source and deducts the new quantity from the new source. Delete (`commitDelete`, `feed-entry-inline-form.js:302-308`) returns that row's quantity to its own `source_location_id`. Editing or deleting one of the two rows from the same batch leaves the other row alone.

**Reports and calcs:** stored-feed trace reads `sourceLocationId` per row and shows "Came from storage" (`src/calcs/stored-feed-trace-report.js:172-173`, `src/features/reports/stored-feed-trace-report.js:184`, `:252`), so the two rows show their own places. DMI, pools and consumption calcs sum delivery quantities by event / paddock / feed type and do not key on source location. Two rows instead of one saved twice give the same totals.

## 4. Design

### 4.1 Selection

- Key each selected line by **`(batchId, sourceLocationId)`**, where `sourceLocationId` is the section's place (`null` for "No location").
- Tapping a row toggles **that row only**:
  - not selected: add `{ batchId, qty: 0, sourceLocationId: section.locationId }`;
  - selected: remove only that line.
- Tapping the same batch under another place **adds a second line** with its own quantity. It no longer moves the first line, and the first line keeps its quantity.
- Different batches from different places keep working exactly as today.
- Replace the comment at `delivery.js:117` with the new rule.

### 4.2 Display (mobile 390x844 and desktop 1280x800, main app and Field Mode)

- Keep the current layout: sections by storage location A to Z, "No location" last, feed-type sub-headings, batch rows.
- Each selected row shows its own stepper and its own as-fed / DM / cost detail, capped by that place's holding (unchanged).
- Selected state keeps the existing **checkmark** in the circle plus the border (`delivery.js` row render, `.batch-sel.on .chk`), so selection is never shown by color alone.
- For a batch that is stored in more than one place (`alsoElsewhere`, already computed in `groupFeedByLocation`), add a short text hint on the row: "Also stored elsewhere". Plain text, no color dependence. This tells the farmer the same batch can be picked under the other place too.
- **Selection summary** above the existing totals card, test id `feed-delivery-selection-summary`: one text line per selected line with quantity > 0, "<Storage location> · <Batch name> · <qty> <unit>", e.g. "Barn · Orchard grass 2026 · 3 Round bales" and "Field pad · Orchard grass 2026 · 2 Round bales". "No location" is used for unplaced stock. Hidden when nothing with a quantity is selected. The existing Feed DMI and Feed cost totals stay and sum all lines.
- Update the hint under "Select feed" (`feed.selectFeedHint`) to: "Tap a batch to add it, then set the quantity. You can pick the same batch from more than one location."
- No search or filter is added. All locations are already listed; adding a filter would risk hiding selections.

### 4.3 Save

- `linesToSave = selectedLines.filter(l => l.qty > 0)` (`delivery.js:427`) already drops zero-quantity lines. A line picked but left at 0 is not saved, as today.
- One `event_feed_entries` row per saved line, with that line's `sourceLocationId`, the same delivery paddock, date and time. Same durable write.
- Stock: unchanged per-`(batch, source)` check. If one place is short, the whole save is refused with the existing `feed.moveTooMuch` message and nothing is written.
- Saved rows appear in the event's feed list as separate rows, one per place, as two separate saves would today.

### 4.4 Assistant binding

- `lines` setter (`delivery.js:637-639`) keeps accepting `[{ batchId, qty, sourceLocationId, allocations? }]`. It must now accept two entries with the same `batchId` and **different** `sourceLocationId`. Two entries with the same `batchId` and the same source are rejected with `invalid-feeding-lines`.
- `lines` getter returns every selected line, including both places of one batch.
- Multi-paddock allocation (`reconcileAllocatedLines`, `src/features/assistant/feeding-clarification.js:98`, `:112`) matches allocated parts by `batchId` only. That path is used only when the assistant sets several destination paddocks (`allocatedLines` / several `locationIds`). Rule: if the lines contain the same `batchId` from two sources **and** there is more than one destination paddock, refuse the save with a plain message: "Split this batch by location in separate feedings when feeding several paddocks." Do not silently merge. With one destination paddock (the normal manual case), no allocation matching happens and both lines save.

### 4.5 Edit, delete, offline

- No change to edit or delete. Each saved row is edited or deleted on its own and returns stock to its own source.
- Offline and sync: unchanged. Rows are normal `event_feed_entries` inserts inside the existing durable write.

## 5. Tests and evidence

**Unit (vitest):**
1. Same batch under Barn and Field pad: both rows selected (`.batch-sel.on` count 2), each with its own stepper and quantity.
2. Save writes two rows, same batch, sources Barn and Field pad, with the typed quantities; Barn and Field pad balances drop by their own quantities; `batches.remaining` drops by the sum.
3. Deselecting one place removes only that line; the other keeps its quantity.
4. Quantity typed on the first place is kept after picking the second place (regression for the old "move").
5. One place over its holding: save refused with `feed.moveTooMuch`, no rows written, balances unchanged.
6. Different batches from different places, and a placed batch plus unplaced "No location" stock: unchanged (still both saved).
7. A line left at quantity 0 is not saved.
8. Edit and delete of one of the two same-batch rows changes only that row's source balance.
9. Assistant `lines` setter accepts same batch with two different sources; rejects same batch with the same source; multi-destination plus same batch from two sources is refused with the message in §4.4.
10. Update `delivery-by-location.test.js:117` B2 to the new rule (it currently asserts the move).
11. Selection summary lists "<location> · <batch> · <qty> <unit>" per line; "Also stored elsewhere" shows only on batches held in more than one place.

**Playwright (evidence in the PR):** at **390x844** and **1280x800**, in the main app (event detail + Add feed) and in **Field Mode** (Feed animals): pick one batch under two storage locations, set different quantities, show both checkmarks and the selection summary, save, and show both rows in the event feed list. Screenshots before save and after save. Also one screenshot of a forced throw / refused over-stock save showing nothing written is not required; unit test 5 covers rollback.

**Docs block for the PR:** this brief, plus a note that OI-0311 §5.1 "one line per batch, one source per batch per save" is superseded for Log feeding.

## 6. Decisions

- **Scope reading.** Tim said "feed from multiple locations". Different batches from different locations already work in one save (reproduced). The only blocked case is the same batch stored in two locations. This brief fixes that case, which is the only way the sheet refuses feed from several locations at once.
- **Prior rule.** This reverses the OI-0311 §5.1 choice "one source per batch per save; save twice". Tim's new feedback is the later word, so no card is needed unless Orchestrator wants Tim to confirm the reading above.
- No migration, no calc change, no data write.

**Zero blockers to locking.** Ready to queue behind PR 2A.
