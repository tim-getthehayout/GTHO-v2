# Edit move time (OI-0288 / #582)

**Status:** **SPEC LOCKED / READY FOR BUILD** 2026-12-03 6:22 AM ET. **Review rulings** 2026-12-03 ~10:00 AM ET on PR #590 head `e1bd5f06` (Design, conditional PASS): R4 and R8 updated below. Do not merge `e1bd5f06` until the Keep-vs-transfer guard in §4.1 is built and re-reviewed.
**Authority:** Tim, card **t1964s7814** (6:22 AM ET, via Orchestrator). Step 1: "Go with B: an Edit move time action on either event that moves both ends together, with a confirm". Step 2: "Build it right after #437 PR A, before the rest of the connector." Origin: t1964s7814 answering Design's options on #582 (filed after the 2026-12-03 J3-3 dest-start typo, which needed a prod data write).
**Issue:** #582 (labels locked + build queue after this lock). **OI:** OI-0288.
**Package:** **B** — one **Edit move time** action on either event, with a confirm that lists every row. Dest start inputs open the same confirm when the start is tied to the source close. **D0**: no SQL, no migration (`events.source_event_id` already exists, OI-0122).
**Related:** #574 / OI-0286 (today's move used that path; this gap is older and applies to every move, not only into the event's own paddock), OI-0117 (`setEventStart`), OI-0122, OI-0137 / `splitWindowsForGroups`, OI-0185 (pre-flight, zero writes on failure), V2_UX_FLOWS §17.15.1, #583 (low-priority Feed Transfer copy; no queue jump), #579 / OI-0287 (separate calc follow-up; not this PR), #441 (queue).
**Queue:** after **#437 PR A** and that PR's 060 apply + schema-60 release (no card, t1928u), **before #437 PRs B, C and D**. #583 stays low priority.

---

## 1. Problem

Tim recorded a full-event move at the wrong date (entered 3 Dec 10:30 AM; the herd had moved 1 Dec 10:30 AM). He edited the **new** event's start in the header. `setEventStart()` (`src/features/events/event-start.js`) only updates the earliest child windows **on the event being edited**. It does not change:

- the source event's `date_out` / `time_out`
- the source paddock closes that ended at the move
- the source group leave times that left at the move
- the source close feed check / close-reading items

Those stayed on the old instant, so the same paddock and the same groups were on both events between the new start and the old close (double-counted animal-days).

He could not finish the correction in the app. Event close is not editable (V2_UX_FLOWS §17.15.1: only Move/Close set `date_out`, Reopen clears it). Reopen is the wrong tool: dest already holds the paddock and the groups, so the source would reopen empty. A recording-date group split (opened the calendar day a calf was entered, not the birth date) blocked "Leave date must be after join date." A mid-event hay check after the corrected close would have become the leftover if left in place.

A prod data write on a Tim card corrected that event. This brief is the product fix so the next typo does not need one.

## 2. Locked product: Edit move time (option B)

One shared write, many entry points, one confirm.

### 2.1 Entry points

On **both** event detail headers (`src/features/events/detail.js`):

1. **Source (prior) event.** The header today shows start as inputs and close as static `Out {date}` with no time. This PR shows Out as **date and time**. When a linked dest exists (section 2.2), editing Out, or tapping **Edit move time**, opens the Edit move time confirm. Out is not a standalone `date_out` editor: it is the source entry into this write. When there is no linked dest (a close with no move), Out stays read-only; Reopen is unchanged; "edit close time" for a close with no dest is out of scope.
2. **Dest (current) event.** An **Edit move time** control sits next to the start inputs. It always opens this confirm for the linked source.
3. **Dest start inputs, when tied.** If the dest's **current** start instant equals the source close instant, changing the dest start date or time opens the **same** confirm (new time T, set both ends). This is the edit Tim already tried; it must work. If the instants already differ (dest was opened later on purpose, or a start was edited alone), the start inputs stay dest-only (`setEventStart` as today, including reject-on-narrow and tied-earliest confirm). The farmer uses **Edit move time** to set both.

Self-owned destinations (#574) stay tied and still require a time (cannot clear time).

### 2.2 What "one move" / linked means

The dest already stores `events.source_event_id` (OI-0122; same-farm and cross-farm). There is no move table and no migration.

A dest is **linked** to a source when `dest.source_event_id === source.id`. The move is **tied** when the dest start instant equals the source close instant (date and time; dates only when a time is missing on either side — same rule as the Reopen classifiers).

- Dest start edit **cascades** (opens this confirm) only when they are currently tied, or when the farmer is already in Edit move time and chooses "set both."
- Ordinary new-event moves may have dest start later than source close (transit or a delayed open). Cascading every dest-start edit would be wrong. Dest-only remains the default when they differ.
- **Recovery:** if the instants already differ because a dest start was edited alone, Edit move time still works. The dialog shows both times and offers **Set both to T** / **This event only** / **Cancel**.
- **Old move instant (PR #590 ruling 4):** the source leave that matches the dest join. If there is no exact match (the dest start was edited alone), use the leave of a group that went to this dest that is nearest to the dest start. Do not rewrite another dest's leave times.
- **"This event only" (ruling 6)** is dest-side only, and is hidden for a self-owned (#574) move, which must stay tied. It is never a standalone `date_out` write on the source.

A source may have several dests (scoped moves over time, then a final close). The write targets **one** move: the dest the farmer opened it from, or, from the source, the dest whose start (or whose joining group windows) matches the source close, or a picker if more than one could apply. It must not rewrite an earlier scoped move's leave times when editing a later one.

**Existing-event dest** (`destType === 'existing'`): the dest event's start already existed and is **not** moved. Only the joining group windows of this move, and the source-side close of this move, change. Source `date_out` changes only if this move was the last group leaving (`full-event` or `scoped-last`). **PR #590 ruling 5:** the write supports this; there is no UI entry today, because only a new destination stores `source_event_id` (OI-0122). A later issue can link those moves. Do not block this PR on a UI for a link that does not exist.

**Close without a dest** (Close sequence, no `source_event_id` child): out of scope.

### 2.3 Confirm

Cancel writes nothing. The confirm lists every row that will change, in plain language, for example:

> Change this move from {oldDate} {oldTime} to {newDate} {newTime}? This will update:
> - {source label}: close date and time
> - {n} paddock windows on the prior event ({names})
> - {n} group leave times ({names})
> - Closing hay reading{at location, if known}
> - {dest label}: start date and time, and {n} opening windows
>
> Plus any split re-cuts and feed rows after the new time that need a choice (sections 4.2–4.3).

Copy lives in i18n (section 8). Do not invent a second confirm for the dest-start entry point.

### 2.4 Rows the write changes

One atomic write (`runDurableWrite` wrapping `beginBatch`). These rows, and only for the move being edited:

| Row | What changes |
|---|---|
| Source `events` | `dateOut` / `timeOut` → T (only if this move closed the source: full-event or scoped-last) |
| Source `event_paddock_windows` | Windows whose close instant equals the **old** source close (or this move's leave instant) get `dateClosed` / `timeClosed` → T |
| Source `event_group_windows` | Windows that left at that same old instant, for groups that joined this dest, get `dateLeft` / `timeLeft` → T |
| Source close feed check + items | The close reading (`isCloseReading`) at the old close instant is redated to T; item `remainingQuantity` is unchanged |
| Dest start + earliest windows | For a new-event dest: dest earliest child windows (same set `setEventStart` would update: every window tied at the current dest start) get open date/time → T. The dest `events` row has no start column (dropped in migration 028). |
| Recording-date split residual (section 4.2) | Merged / re-cut as specified; not a silent leftover window |
| Move-owned feed transfer rows (PR #590 ruling 1) | The Move wizard's own source `pool_removal` (at the old close + 1 ms) and dest `pool_carry` (same transfer id) are shifted with the move to T + 1 ms, same order as the wizard writes them. They are **not** offered as keep/redate choices. Without this, moving later double-counts the pools. |

Unchanged on purpose: dest deliveries or checks that remain valid after T; close forage observations (`observed_at` is wall-clock, not the event close); birth dates and memberships; groups that left the source earlier; other dests of the same source; Dairy / other operations; Reopen.

Head and weight snapshots on closing group windows stay as recorded; this PR does not re-stamp live values.

## 3. Guards

Pre-flight **before any write**. Failure or cancel → zero writes (same bar as OI-0185 / OI-0286). Simulate the **final** state, not an intermediate one (a mid-write source-still-open-at-old-close vs dest-already-at-T check would false-positive, the same lesson as #574 close-then-open).

The new instant T must be:

1. **After the source event's start** (derived `getEventStart`).
2. **After any source activity that is staying on the source** and is not part of this move (earlier group leaves, earlier paddock closes, earlier non-close checks or deliveries the farmer is not also moving).
3. **Before the dest event's next activity that is not this move** (a later paddock open, a later group join, or a dest delivery or check that would fall before the new dest start). That dest-feed case is a **hard block** (PR #590 ruling 2): keep is not valid (the row would sit before the dest opens), and this dialog does not shift it. The farmer picks an earlier T or edits the row first. See §4.1.
4. **Before any later move from the dest** (another event with `source_event_id` pointing at this dest, or this dest's own `date_out` if it has since closed). Block: "The next move from this event is at {later}. Pick an earlier time."
5. **No same-event and no cross-event paddock overlap** after the write. Today's paddock-edit overlap check is same-event only and is not enough. Touching at T (source closes at T, dest opens at T) is allowed and required, including for moves that are not into the event's own paddock.
6. **No leave-before-join** on any group window after split re-cuts (section 4.2).
7. **No third-event group overlap** after the write. Today's group-window overlap is a warning in the edit dialog; this write **blocks** if a third event would overlap. Leave-at-T and join-at-T on the dest is a touch, not an overlap.
8. **Self-owned:** time is required. T is one instant on both ends.

**Direction.**

- **Earlier** (today's typo): risk of checks, deliveries, recording-date splits, and births sitting after T on the source. Handle with sections 4.2–4.4; do not silently drop them.
- **Later:** dest start must not skip a non-earliest dest sibling (reuse `setEventStart` reject-on-narrow). Source close moving later must not land after a later dest start that is being left independent, and must not claim a paddock another event has since taken in the gap. When both ends move together there is no gap on a self-owned paddock.

**Moves that are not into the event's own paddock.** Same feature, same guards. Cross-farm rotations already set `source_event_id`. Dest start may differ from source close; cascade only when tied, or when the farmer chooses "set both."

## 4. Edge cases (including today's)

### 4.1 Earlier vs later, feed in the moved span

**Close reading.** Always redate to T. Remaining is unchanged.

**Other source checks and deliveries whose instant is after T** (when moving earlier). List them on the confirm. Save is **blocked until the farmer picks**, per row: (a) keep (it will sit after the new close; if it is a check, say explicitly if it would become the leftover), (b) redate to T, or (c) change T. No silent keep, and no auto-delete. Today's 1:59 PM hay check after a 10:30 AM close would have changed leftover from 0 to 0.1 if kept without a warning; that is why a choice is required.

**Keep is not offered when the move also shifts transfer rows** (PR #590 ruling 7, required before merge). Pool replay ignores `date_out`. A kept source check after the shifted `pool_removal` (T + 1 ms) becomes the residual and can put hay back on the closed source after it was carried to the dest — the same leftover bug as the 1:59 PM check, but after a carry. If move-owned transfer rows are in the plan, those later source checks and deliveries may only be redated to T (before the removal) or the farmer must change T. Keep plus the leftover warning remains correct when there is no transfer (leave-as-residual, today's J3 case).

**Dest deliveries and checks.** If they stay on or after the new dest start, keep them (today: a delivery 15 minutes after dest open stays). If new T would pass them (move dest start later than the delivery), **block** (ruling 2). Do not offer keep or shift in this dialog.

Tighten the feed-check date guard used by this write (and, in this PR, the standalone feed-check editor) from **date-only** to **instant**, so a same-day check after time-out is visible. A confirmed leftover check (Keep, no transfer) is allowed to sit after close and may be re-saved at the same date and time; a new check after close, or moving a check after close, is refused.

### 4.2 Recording-date split windows — re-cut to the move time

`splitWindowsForGroups` (`src/features/animals/split-heads.js`) pins to **local today**, not the animal's birth date. Entering a calf the day after the real move can leave a residual source group window that **opens after T**. The group-window dialog then blocks leave-before-join, which is why this typo could not be finished in the app.

**Rule (PR #590 ruling 3):** when moving earlier, a residual slice is merged when it has **no join time**, is contiguous with a predecessor that can keep the group, ends at the old move instant (or is followed by another residual), and joins after T. Re-cut to T by deleting the residual window and setting leave = T on the earlier keeper window. Unique mid-event activity is not reliably detectable, so it is not used. Any other window that opens after T **blocks** with the split message until the farmer cancels and edits by hand.

When moving later, do not invent a new split.

### 4.3 Birth dates

Do not rewrite `birth_date`, `date_joined` on memberships, or membership rows. Membership is not event-scoped. A calf born on the move day with no birth time counts with the group on the **source until T**, then on the dest (Tim t1957s7786, on the data-fix card). Tests may use that rule; they must not write animal rows.

### 4.4 Observations

Close forage observations stay. `observed_at` is wall-clock, not the event close stamp.

## 5. Offline, sync, stale writes

The UI write runs inside `runDurableWrite` (which snapshots state and restores it on failure) wrapping one `beginBatch`. Notifications are deferred until the durable write succeeds, so metrics see a consistent state.

**Stale-write guard:** the pre-flight pins `updated_at` (or the store's equivalent) of every row in the plan, and a signature of the source and dest child ids. If sync or another device has landed a newer write, or a new window/check/entry has appeared, abort, reload, and tell the farmer to try again. Offline queues the same batch as one unit — no partial apply.

**`durable: false` (PR #590 ruling 8)** is only for a caller already inside an outer `runDurableWrite` (the assistant / review path). It has no snapshot of its own. Do not use it from the event-header UI.

Writes go through the store and sync queue. Other devices pick the rows up on a normal pull. This is not a direct SQL write; there is no "clear local data" step.

## 6. Shared write path and the assistant

Implement one function, for example `editMoveTime({ sourceEventId, destEventId, newDate, newTime, feedChoices })`, plus a pure pre-flight that returns the plan (rows, splits, feed rows needing a choice) or a block reason.

The event-header entry points and the dest start inputs (when tied) all call it. The assistant / review path, if it can reach this write, **must use the same pre-flight and confirm** (same rule as #574: the review path uses the wizard pre-flight). Do not add a raw `setEventStart` or `date_out` tool. Until a review binding exists, these edits stay in the event detail UI, but the write function must be callable without `window.confirm` (injectable confirm, like `setEventStart`).

## 7. DMI, hay, NPK

No calc change in this PR. Window and check dates are inputs to existing compute-on-read (DMI-8, hay leftover, Locations, NPK). After the batch notifies, surfaces refresh as they do after any window edit.

Move-day AUD/NPK morning and per-span pasture remain #579 / OI-0287. Do not "fix" them here. If a test fixture shares numbers with #574 test 15, keep that pin.

## 8. i18n (`src/i18n/locales/en.json`)

All farmer-visible copy is i18n. Suggested keys (English):

| Key | English |
|---|---|
| `event.editMoveTime.action` | Edit move time |
| `event.editMoveTime.title` | Edit move time? |
| `event.editMoveTime.body` | Change this move from {old} to {new}? This will update: |
| `event.editMoveTime.listSourceClose` | {name}: close date and time |
| `event.editMoveTime.listPaddocks` | {count} paddock windows on the prior event ({names}) |
| `event.editMoveTime.listGroups` | {count} group leave times ({names}) |
| `event.editMoveTime.listCloseReading` | Closing hay reading{where} |
| `event.editMoveTime.listDestStart` | {name}: start date and time, and {count} opening windows |
| `event.editMoveTime.listSplitMerge` | {name}: merge the extra group window that opened after the new time |
| `event.editMoveTime.differTitle` | The prior event closed at {sourceClose} and this event starts at {destStart}. Set both to {new}? |
| `event.editMoveTime.differBoth` | Set both |
| `event.editMoveTime.differThisOnly` | This event only |
| `event.editMoveTime.confirm` | Change move time |
| `event.editMoveTime.cancel` | Cancel |
| `event.editMoveTime.blockedBeforeSourceStart` | The move can't be earlier than the prior event's start ({start}). |
| `event.editMoveTime.blockedAfterDestActivity` | {name} on the new event is already recorded at {when}, which is before the new start. Pick an earlier move time, or change that record first. |
| `event.editMoveTime.blockedLaterMove` | The next move from this event is at {when}. Pick an earlier time. |
| `event.editMoveTime.blockedOverlap` | {name} would overlap another event after this change. |
| `event.editMoveTime.blockedStale` | This event changed on another device. Reload and try again. |
| `event.editMoveTime.blockedSplit` | {name} has a group window that opens after the new time and can't be merged automatically. Cancel and edit that window first. |
| `event.editMoveTime.feedNeedsChoice` | {description} is after the new move time. Choose keep, move it to the new time, or pick a different move time. |
| `event.editMoveTime.feedLeftoverWarning` | Keeping this check would set leftover hay to {qty}, not the close-reading amount. |
| `event.editMoveTime.feedKeep` | Keep |
| `event.editMoveTime.feedRedate` | Move to the new time |
| `event.editMoveTime.timeRequired` | A time is required to edit this move. |

Build may add plural / one-window variants if the count grammar needs them. Do not reuse `pool.unavailable` for any of this.

## 9. Tests (unit, jsdom or harness, no SQL)

New file, for example `tests/unit/events/edit-move-time-582.test.js`. Minimum:

1. **Tied dest start edit:** confirm lists source close, paddock closes, group leaves, close reading, and dest start / opening windows; accept writes them all to T; cancel writes nothing.
2. **Dest start already later on purpose:** start inputs stay dest-only; Edit move time offers Set both / This event only.
3. **Recovery:** dest start already differs because it was edited alone; Set both puts both ends on T; no overlap after the write.
4. **Source-side Edit move time** is equivalent to the dest-side write (same rows).
5. **T before source start** → block, zero writes.
6. **T after dest's next activity**, or after a later move from the dest → block, zero writes.
7. **Recording-date split after T** is merged (residual window gone, earlier window leaves at T). A real mid-event split is not auto-merged (block).
8. **Today's J3-style scenario (no prod ids):** source with several paddocks and several groups, one Cow-Calf recording-date split opening the calendar day after T, a mid-event hay check after T, a close reading of 0, dest opening on one of those paddocks at the old close, a dest delivery shortly after dest open. After accept (check = keep or redate, per the test): no paddock or group overlap after T (touch at T is OK); split merged; close reading at T remaining 0; dest delivery unchanged if it is still after T; dest start at T.
9. **Mid-event check after T:** listed; Save blocked until a choice; leftover warning when keep would change leftover; close reading still redates. When transfer rows are in the plan, Keep is not offered; redate leaves leftover equal to the close reading (not the later check).
10. **Several dests:** editing one move does not rewrite another.
11. **Existing-event dest:** dest start unchanged; joining group windows move; source `date_out` only if last group leaving.
12. **Not-own-paddock and self-owned** both work; self-owned stays tied and still requires a time.
13. **Stale `updated_at`** aborts. Offline / `beginBatch` is all-or-nothing (a thrown write mid-batch leaves no partial rows).
14. **Injectable confirm** so the assistant / review path can call the same function. If a review binding is added, it uses the same pre-flight.
15. **Reopen** is unchanged and is still the wrong tool for this typo (no test needs to change its contract).
16. Feed-check editor instant guard: a same-day check after time-out is visible.

## 10. Build size, files, PR rules

**Size: M–L. One PR, about two Build sessions.** No schema, no SQL, no migration.

Likely files: new `src/features/events/edit-move-time.js` (pure pre-flight + write), `src/features/events/detail.js` (Out date/time, both entry points, hook tied dest start into the same confirm), possibly a small hook in `src/features/events/event-start.js` (do not silently teach `setEventStart` to cascade — keep the joint write in `editMoveTime`), `src/features/events/edit-feed-check.js` (instant guard), `src/i18n/locales/en.json`, new tests under `tests/unit/events/`. Assistant review binding only if a start/close edit surface already exists; otherwise hook-ready is enough.

PR body: docs link to this brief (`session_briefs/EDIT_MOVE_TIME_582_2026-12-03.md`) plus a note that no SQL or migration is involved (docs block). Code PRs merge on Design PASS (Tim t1927u). Design reviews S1–S8 and pays particular attention to sections 2.4, 3, 4.2, 5 and tests 1, 7, 8, 9, 13.

## 11. Design rulings made in this spec

- **R1 (entry):** Edit move time on either event; dest start inputs open the same confirm only when currently tied; Out date/time on a linked source is this write, not a standalone `date_out` editor; Reopen is unchanged.
- **R2 (tie):** cascade dest start only when dest start equals source close, or the farmer chooses Set both. Instants compare like the Reopen classifiers.
- **R3 (splits):** recording-date residual slices that open after T are re-cut by merge to leave = T; real composition-change splits block.
- **R4 (feed):** close reading always redates, remaining unchanged. Source checks/deliveries after T require keep / redate / change-T, with a leftover warning when keep would change residual. **Keep is not offered when move-owned transfer rows are shifted** (ruling 7) — only redate to T or change T — because pool replay ignores `date_out` and a kept check after the removal would become the residual. Dest feed that would fall before the new start is a hard block (ruling 2). Instant-based close guard; a confirmed leftover check may be re-saved at the same instant.
- **R5 (births):** no membership or birth-date writes; count on source until T, then dest.
- **R6 (atomic):** one `editMoveTime` path, injectable confirm, `runDurableWrite` + `beginBatch`, pinned `updated_at`, zero writes on failure or stale pins; `durable: false` only inside an outer durable write; assistant / review must use the same path.
- **R7 (scope):** existing-event dest start is not moved (write supported, no UI until a `source_event_id` exists — ruling 5); several dests are edited one at a time; close-without-dest is out of scope; no calc change; #579 stays separate; #583 stays low priority.
- **R8 (detection):** old move instant is the source leave that matches the dest join, else the nearest such leave (ruling 4). Recording-date residuals are detected by shape (no join time, contiguous, ends at the old move); anything else that crosses T blocks (ruling 3). "This event only" is dest-side and not offered on a self-owned move (ruling 6). Overlap checks only pairs that involve a changed window; a pre-existing overlap among those windows still blocks (ruling 9). Extra `event.editMoveTime.*` keys (transfers, source-activity block, dest-join, picker) are accepted (ruling 10).

## 12. Queue

After **#437 PR A** and the 060 apply + schema-60 release (no card), **before #437 PRs B, C and D** (Tim t1964s7814). Labels: locked + build queue. #583 does not jump the queue.

## 13. Open questions

None that only Tim can answer. The lock, today's data-fix rulings (t1957s7786, t1960s7800), and the options already in #582 cover the product. Build uses the rulings in section 11; do not wait on another card.

**PR #590 (head `e1bd5f06`) is a conditional PASS.** Accept rulings 1–6 and 8–10 as built. Required before merge: implement the R4 / §4.1 Keep-vs-transfer guard and add a test that a carry move does not offer Keep for a source check after T, and that leftover after redate is the close-reading remaining (not the later check). Then Design re-reviews that commit.

Design defaults (already locked above, listed here so they are easy to find):

- Dest start later than source close on purpose → dest-only unless the farmer opens Edit move time and picks Set both.
- Mid-event check after T → no silent default; the farmer must pick keep, redate, or a new T.
- Close without a dest → no Edit move time in this PR.
- Close observations → left alone.
