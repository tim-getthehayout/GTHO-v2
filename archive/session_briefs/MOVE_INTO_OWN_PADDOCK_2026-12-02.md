# Move into the paddock the event already holds (OI-0286)

**Status:** **LIVE** 2026-12-03, PR #580 at `06f027b4` (stamp `b2026-12-03.1026-06f027b`); move-day AUD/NPK and per-span pasture follow-up is #579 / OI-0287. Was **LOCKED / READY FOR BUILD** 2026-12-02 ~5:00 PM ET
**Authority:** Tim t1936u (4:56 PM ET, via Orchestrator): "Yes A makes the most sense." Origin t1933u, t1935u.
**Issue:** #574 (labels locked + build queue). **OI:** OI-0286.
**Base:** `origin/main` `31bf64d`. Read on that base: `move-wizard.js`, `wizard-shared.js`, `open-cohort.js`, `index.js` (`renderLocationPicker`), `store.js`, `pool-ledger.js`, `f1-close-allocation.js`, `stored-forage-cost.js`. Worked example: Tim's open 11-paddock event, started 11/23.
**Package:** **A**: Move may pick a paddock open only on the event being closed. **D0**: no SQL, no migration.
**Supersedes:** the OI-0102 "in-use paddocks are not selectable" rule, for this one case only.
**Related:** OI-0102, OI-0256 (Lv1/Sk1/Mx1), OI-0258 (Cv1), OI-0259 (`MOVE_CARRYOVER_GUARD_2026-11-22.md`), OI-0260, OI-0264, OI-0185, OI-0122, #453 / #569 (`LOCATIONS_FLAGGED_ONLY_453_2026-12-02.md`), #441 (queue).
**Queue:** behind batch 4 (057, 059) and #569. Not part of #437.

---

## 1. Problem

Tim runs one multi-paddock event (11 paddocks opened together on 11-23, one cohort) and moved every cow into J3-3 to bale graze it on full stored feed. He wants to close that event and consolidate into J3-3, a paddock that is **in use by the event being closed**. The Move wizard blocks this.

Tim, t1933u (4:01 PM ET): "i would like to be able to close an event with multiple paddocks and coonsolidate them in to a paddock that is currently in use by the event being closed. That is currently blocked. what would teh ramifications of allowing this be? I have moved all teh cows in to J3-3 to bale graze that paddock on full stored feed."
Tim, t1935u: asked whether the original event closes and the new one opens at the exact same time, so there is no overlap. Answer: yes, that is the rule below.
Tim, t1936u (4:56 PM ET): "Yes A makes the most sense" (Option A of Design's analysis).

**Why it is blocked today (as built on `31bf64d`):**
- `renderLocationPicker` (`src/features/events/index.js` ~735-737, 841, 857, 883) puts every location with any open window in the "In Use" section and ignores taps. The map picker gets the same ids as `blockedIds` (~805).
- `assertLocationsFree` / `locationIdsInUse` (`src/features/events/open-cohort.js` 35-46), called by `openPaddockWindows` (line 60), throws "That paddock already has an open window."
- OPEN_ITEMS **OI-0102** (Tim, 2026-10-04): "In-use paddocks are visible and not selectable." The reason is sound: two open windows on one paddock double-count its area, DMI, AUDs and NPK. Nothing in the database prevents it (verified: `event_paddock_windows` has only the primary key, foreign keys, an `area_pct` check and the `(event_id, open_cohort_id)` index), so the app check must stay strict everywhere else.

**This spec supersedes the OI-0102 restriction for exactly one case** (section 2). Everything else stays blocked.

## 2. Rule: when the Move wizard may pick a paddock that is open on the source event

A location is **self-owned eligible** (selectable as a Move destination) only when ALL of these hold:

1. **The whole source event is closing.** Wizard mode is `full-event` or `scoped-last` (`deriveMoveWizardMode` in `move-wizard.js`): every open group window on the source event leaves in this Save. In `scoped-remaining` mode (any group stays) it stays blocked.
2. **Exactly one open window on that location across all events, and it belongs to the source event.** Any open window on another event blocks it. Two open windows on the source event for the same location (the #453 J3-1 duplicate shape) also block it; the user must fix the duplicate first.
3. **Same farm.** The destination farm chip equals the source event's farm.
4. **Land paddock only.** Not confinement, not storage, not archived. Confinement keeps its manure/NPK routing on close (`close.js`), so it stays blocked here (Design ruling R4).

Unchanged: "Join existing event" never lists the source event. Sub-move open, the new-event dialog (`index.js` ~1057) and the place wizard keep the strict `assertLocationsFree`. The assistant/voice paths are unchanged and stay blocked.

**Picker UI.** Eligible paddocks are selectable, tagged "On this event, closes when you move", and listed in their own section above Ready. All other in-use paddocks stay greyed with "Open on <event>". The map picker's `blockedIds` excludes eligible ids. Eligibility is computed from live store state when Step 2 renders, and **re-checked at Save** (see 3.2).

## 3. Save order: close first, then open, at the same timestamp

### 3.1 Same timestamp
- Source paddock window closes at T (`date_closed/time_closed = dateOut/timeOut`). The new event's window on the same paddock opens at T (`date_opened/time_opened = T`). Windows are half-open intervals, so there is **never an overlap** and never two open windows on one paddock. **No window moves between events**: J3-3's history splits across two rows on two events (old event window ends at T, new event window starts at T).
- When any selected destination is self-owned, the wizard locks `dateIn/timeIn` to `dateOut/timeOut` (the OI-0101 mirror becomes a hard tie for that Save; the in-fields are hidden or read-only). At Save, `executeMoveWizard` uses `dateIn = dateOut` and `timeIn = timeOut` (it currently reads `inputs.dateIn.value || dateOut` and `inputs.timeIn.value || null`, which could differ).
- **Design ruling R2: time is required** in this case. An untimed close counts 0 hours on its day (Ch1, #453) and an untimed open is ambiguous, so a date-only split would mis-assign the move day. Save blocks with "Enter the time the cows moved" when a self-owned paddock is picked and Time out is blank.

### 3.2 Verified: the close is visible to the open check (previously flagged unverified)
Read from `src/data/store.js` on `31bf64d`:
- `update()` replaces `state[entityType]` synchronously (lines 328-331); `closePaddockWindow` calls `update` (1024-1036).
- `getAll()` reads `state` directly (211-213), so `locationIdsInUse()` sees the closed window immediately.
- `beginBatch()/endBatch()` (586-602) only defer subscriber notifications (`notify` marks types dirty); they do not defer state writes.
- `executeMoveWizard` closes source windows (step 2, `closePaddockWindow`) before `createDestinationEvent` (`openPaddockWindows` -> `assertLocationsFree`). So the existing order already satisfies close-then-open. **Keep `assertLocationsFree` strict and do not add an allow-list to it.** The order is the safety.
- Under `poolWritesEnabled()` (live: `RELEASED_SCHEMA_VERSION = 56`) the whole move runs inside `runDurableWrite`, which snapshots `state` and restores it on any throw (store.js 86-103), so a failed Save leaves both windows untouched.
- Add an explicit **pre-flight before the first write** (same place as the OI-0185 pre-flight): for each destination location, it must be free, or self-owned eligible per section 2 using live state. Otherwise abort with zero writes and a plain message ("<paddock> is open on another event" or "Other groups are still on this event"). This also covers a stale picker (another device synced a window) and the `opts.review` path, which calls the same `executeMoveWizard`.
- Sync order: the client queue is FIFO, so the close update precedes the new window insert. There is no database constraint to trip on either order.

Save sequence (unchanged order, new pre-flight, locked times): pre-flight -> feed close check at T (OI-0259 Step 3) -> close group windows at T -> close all source paddock windows at T + `events.date_out = T` -> `createDestinationEvent` (new event, `source_event_id` = source, window(s) open at T) -> pool transfer of the "Move" lines.

### 3.3 Cohort handling (OI-0102 `open_cohort_id`)
- Source windows stay closed with their old cohort id. Nothing is relabeled.
- New windows: one destination paddock gets `open_cohort_id = null`; two or more (self-owned and free mixed) share **one new** cohort id, different from the source's cohort.
- The 100%-stored flag applies to every window in that Save (see 5).

## 4. Hay carryover (OI-0259, OI-0258 Cv1, FA-26 pools)

Pools are keyed `event | location | feed type` (FA-26). The source event's J3-3 pool and the new event's J3-3 pool are **different pools** even though the paddock is the same. The move transfers between them.

1. **Forced remaining count** (OI-0259, `MOVE_CARRYOVER_GUARD_2026-11-22.md`): Step 3 shows one line per source pool that has leftover hay, at **every** closing location (J3-1, J3-3, and any other). The user enters the actual remaining (required, no prefill, blank/negative blocks Save), then picks Move or Residual. Unchanged.
2. **Move** writes the close reading at T with the entered quantity, then `writePoolTransfer`: a `pool_removal` on the source and a `pool_carry` on the new event, linked by `transfer_id`, carry at T+1 ms (`afterObservation`, because arrival equals removal). Bales go to the destination paddock chosen in the wizard (one paddock of the set, OI-0102). **Residual** leaves the hay on the source reading (fertility stub, OI-0092) and the new event's pool starts empty.
3. **Why `writePoolTransfer` works unchanged.** Its guards (`pool-ledger.js` 129-131) are: destination event exists and is not closed, the destination location has an open window **on the destination event**, and the destination is not the same event + same location. For Option A the destination is the **new** event, created earlier in the same Save, with its window open, so all three pass. The source side already passes with `allowClosed: true` and `requirePoolScope` has no open-window test. A transfer attempted **before** `createDestinationEvent` would fail ("Choose an open destination paddock"), so the existing order must be kept. **No change to `writePoolTransfer`, `replayFeedPools` or the pool entities.**
4. **Counted once (Cv1).** The carry is `kind = 'pool_carry'`: `f1-close-allocation.js` treats it as opening carryover, not new intake, and `stored-forage-cost.js` (123-124) ignores `pool_carry` and non-return `pool_removal`. Hay fed on the source = opening carryover + deliveries - close remaining (entered). The new event starts with the carry as carryover. Total hay fed across both events = deliveries - final remaining. In the legacy non-pool path (`poolWritesEnabled()` false) the existing synthetic `sourceEventId` delivery is used; it must not be combined with a `pool_carry` for the same line.
5. **Same-paddock default.** When the destination set contains a self-owned paddock and a leftover line exists at that paddock, the bale destination defaults to that paddock (the hay is physically still there). If the leftover is at another closing paddock (for example J3-1), it moves to the chosen destination paddock, which is how hay consolidates. Otherwise the existing default (first selected) stays (Design ruling R5).
6. **Scoped-remaining** never reaches here (blocked), so the OI-0240 "feed stays" rule is untouched.

## 5. 100% stored feed (OI-0256 `no_pasture`): Design ruling R3
Use the **existing** wizard checkbox ("100% stored feed (bale grazing)", `move-wizard-no-pasture`, `state.noPasture`) on the destination section. Conservative rules:
- **Default unchecked. The new window does not inherit the old window's flag.** Silently flipping a pasture paddock to stored-only (or back) would change Pasture DMI attribution (Mt1) without the user saying so.
- If the closing window on a self-owned paddock **was** flagged, show a one-line hint "J3-3 was 100% stored feed on the old event. Tick to keep it." so the user does not forget. No auto-tick.
- The flag applies to all destination windows in that Save (existing behavior). Per-paddock flags in a mixed Save are out of scope (`openPaddockWindows` already accepts `noPastureByLocationId`; a later issue can expose it).
- Checked: skip the open pre-graze card and observation (Sk1), as today. Unchecked: pre-graze card shows and writes an `open` observation for each new window.

## 6. Downstream surfaces (existing per-window logic; edge cases)
- **Calendar (OI-0264):** one bar per window. The old event's J3-3 bar ends at T and the new event's J3-3 bar starts at T, so bars abut with no gap or overlap. No connector line across events (Cn1 is within one event). Past block for the source shows the other paddocks ending at T.
- **DMI (DMI-8/9, OI-0258/0260, #453):** the close check at T is a clean span boundary; the carry opens the new event's span. `source_event_id` bridges the two events for the chart (OI-0122). A flagged-only new window counts hay eaten as stored DMI with pasture 0 (Mt1, #453 ruling). Locations needs **#569** for that on flagged-only days, which is queued ahead of this issue.
- **Locations (OI-0246):** J3-3 shows as in use by the new event. The old window's close observation (residual) and the new window's open observation (pre-graze) are both written at T when unflagged.
- **NPK:** deposits are per window by head-days, so splitting at T conserves the total. Flagged windows still deposit NPK (Mx1).
- **Edge: source J3-3 window opened the same day it closes** is a zero-length window; the existing zero-length dialog (`acceptZeroLength`) applies.
- **Edge: close residual card gating** uses the first open paddock window (`move-wizard.js` ~231). That is existing multi-paddock behavior, not changed here.
- **Edge: the other 10 paddocks** close at T with the one shared close residual (OI-0102 bulk close). Blank residual writes a null-height reading, which is "no reading", not 0 (#453 L2).
- **Edge: the event's other paddock windows already closed earlier** (for example Tim closed 10 by hand today) are ignored; only open windows count.

## 7. Not changing
`assertLocationsFree`, sub-move open, new-event dialog, place wizard, assistant paths, `writePoolTransfer`, pool replay, entity validators, any calc. Join-existing still excludes the source event. Mixed partial moves (any group stays) stay blocked.

## 8. Database
**No database change.** No migration, no schema, no RLS. Confirmed by: no new column is read or written; `open_cohort_id` and `no_pasture` already exist (035, OI-0256); `event_feed_entries` already carries `kind`, `transfer_id`, `source_event_id`, `destination_event_id`. A DB exclusion constraint on open windows was considered and rejected for this issue: existing duplicates (#453 D-B, the March–April J3-1 duplicate windows) would violate it and need a data cleanup first.

## 9. Acceptance tests (unit, jsdom or harness, no SQL)
1. **Same-timestamp close/open:** full-event Move into a self-owned paddock. Source window `date_closed/time_closed` equals new window `date_opened/time_opened` equals T, and `events.date_out = T`.
2. **No overlap, no duplicates:** after Save, for every location at most one window is open, and for J3-3 the two windows' intervals intersect in zero length. `locationIdsInUse()` shows J3-3 held by the new event only.
3. **Save order:** the close lands before `openPaddockWindows`. A spy shows `assertLocationsFree` was not bypassed and is unchanged. A direct `openPaddockWindows` on an in-use location still throws (sub-move open, new-event dialog).
4. **Partial-event move still blocked:** `scoped-remaining` (one group stays): the paddock is not selectable and a forced Save aborts with zero writes.
5. **Scoped-last allowed:** the last group leaving a one-group event can pick its own paddock.
6. **Another event's open window still blocked:** a location open on a different event is not selectable and a forced Save aborts with zero writes, even if the source also holds it.
7. **Duplicate open windows on the source for that location:** blocked, zero writes.
8. **Confinement, storage, archived and cross-farm destinations stay blocked.**
9. **Time required and locked:** blank Time out with a self-owned destination blocks Save; `dateIn/timeIn` equal `dateOut/timeOut` regardless of touched state.
10. **Hay counted once (pool path):** source J3-3 pool with deliveries and leftover r. Move: source fed = deliveries - r, new event carry = r (`pool_carry`), total fed across both = deliveries - final remaining, `stored-forage-cost` fed unchanged by the move, F1 allocation does not count the carry as intake. Residual: new pool starts at 0 and nothing is carried.
11. **Hay from another closing paddock** (J3-1 leftover) moves into J3-3's new pool and is counted once.
12. **Transfer guard:** `writePoolTransfer` into the new event's same-location window succeeds; the same call before the destination event exists still fails; a transfer to the same event + same location still fails.
13. **Cohort:** destination {J3-3 self-owned} gives `open_cohort_id = null`. Destination {J3-3 self-owned, J3-4 free} gives both new windows one shared new cohort id different from the source cohort, and source windows keep their old id.
14. **100% stored:** unchecked by default even when the old window was flagged, with the hint shown; checked writes `no_pasture = true` on all new windows and skips the pre-graze observation.
15. **Event close totals:** fixture event with groups, hay and NPK. Source event totals (days, AUDs, DMI, NPK, hay cost) plus the new event's J3-3 totals equal the continuous single-window totals within rounding, and the move day is not double-counted or dropped.
16. **Atomic failure:** force an error after the source close (for example an invalid feed row). With `poolWritesEnabled()` the store is restored: both windows, group windows and `events.date_out` are exactly as before.
17. **Stale picker:** a window for the destination appears on another event between Step 2 and Save. The pre-flight aborts with zero writes.

## 10. Build size, files, PR rules
**Size: S to M. One PR, one session (about a day).** No schema. Likely files: `src/features/events/open-cohort.js` (a pure helper, for example `selfOwnedMoveLocationIds({ sourceEventId, mode, destFarmId })`), `src/features/events/index.js` (`renderLocationPicker` option and section), `src/features/map/picker.js`, `src/features/events/wizard-shared.js` (`renderStep2` passes the option), `src/features/events/move-wizard.js` (pre-flight, locked/required times, hay default, flag hint), `src/i18n/locales/en.json`, new tests under `tests/unit/events/`.
PR body: docs link to this brief (`session_briefs/MOVE_INTO_OWN_PADDOCK_2026-12-02.md`) plus a note that no SQL or migration is involved. Code PRs merge on Design PASS (Tim t1927u). Design reviews S1-S8 and pays particular attention to sections 3.2, 4 and tests 3, 10, 16.

## 11. Design rulings made in this spec
- **R1:** eligibility requires full-event or scoped-last mode, exactly one open window on the location across all events (the source's), same farm.
- **R2:** time is required and `dateIn/timeIn` are locked to `dateOut/timeOut` for a self-owned destination.
- **R3:** 100% stored flag uses the existing checkbox, default unchecked, no inheritance, hint when the old window was flagged.
- **R4:** confinement, storage and archived locations are excluded.
- **R5:** bale destination defaults to the self-owned paddock when hay is already there.
- **R6:** `assertLocationsFree` and `writePoolTransfer` stay strict and unchanged; a pre-flight (not an allow-list) provides the new behavior.

## 12. Queue
Behind batch 4 (#388 PR1 done, 057, 059) and **#569**. Not a #437 piece. Labels: locked + build queue.
