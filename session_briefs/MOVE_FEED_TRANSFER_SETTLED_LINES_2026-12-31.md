# Move dialog Feed Transfer: settled lines still ask for a choice

**Headline root cause:** the Move time starts **blank** (`move-wizard.js:107`), and a blank time is read as **12:00 noon** (`date-utils.js:154-158`, `primitives/time.js:25`). Feed Transfer therefore showed the feed as of noon on Dec 31, before Tim's 3:40 PM check, so F-1 (0.15) and F-4 (2) still looked live. There is no 12:30 default anywhere in the code or in this event's data. 12:30 would give the same result as 12:00, because nothing happened on this event between noon and 3:40 PM.

**Status:** LOCKED (ready for build). GTHO Design, Thursday Dec 31, 2026.
**Source:** Tim, live app, Dec 31, 2026: 3:40 PM ET report, 3:45 PM second part, 3:46 PM correction (he meant F-4, not F-5), 3:47 PM screenshot, the 3:48 PM note on default choices, the 12:30 root-cause suggestion (`ask-g2oorb`), and Tim's 3:50 PM decision (`t2850u`, `ask-4f7zx6`) that the move date and time default to the moment Move is opened. Relayed by Orchestrator as `ask-4clza3`, `ask-pinnfs`, `ask-rcw2rw`, `ask-x2dmjk` and `ask-h5ep6i`.
**Base:** live main `3907a9dd97ebeb92993b835f8d03a356c3213860` (`3907a9dd`). Line numbers refer to this commit. Box tree: `/workspace/gtho-test/sha-3907a9dd97eb`. `RELEASED_SCHEMA_VERSION = 81`.
**Branch:** `fix/move-feed-transfer-settled-lines`, cut from `3907a9dd`. One PR, docs bundled.
**Scope:** no migration, no `supabase/` change, no production data write, no driver publish. Schema stays 81.
**Decisions for Tim:** none. The default move time is settled by Tim's 3:50 PM decision.

## 0. Withdrawn: F-5

The 3:40 PM report named F-5. At 3:46 PM Tim corrected it: he meant **F-4**. The F-5 hay belongs to the cattle event `117f1fb8` and is correct. Withdrawn; nothing to build.

## 1. What Tim saw (3:47 PM screenshot)

He reopened Move on the goats/sheep event `8ef44a4a` after his 3:40 PM feed check, with B-1 as the destination. Feed Transfer still showed two live lines asking for a choice:

| Line | Selected | Hint | Notes under the line |
|---|---|---|---|
| Round bale- Grass → F-1 | Move to new paddock | "Delivered: 0.15 Round bales" | 0.2 residual Dec 21, 0.1 Dec 26, **0.15 Dec 31** |
| Round bale- Grass → F-4 | Leave as residual | "Delivered: 2 Round bales" | 0.2 residual Dec 21, 0.1 Dec 29, **0.5 Dec 31** |

Both amount boxes were blank. Sidebar: "Synced · last refresh 3:36 PM".

Tim: "based on time it should capture the feed check as having been done and just indicate the residual that was left with no force to do something with the feed as there is none. Should actually be deactivated in this case."

## 2. Root cause

### 2.0 The 12:30 suggestion

- The Move time default is the empty string: `move-wizard.js:107` `timeOut: ''`. The time input shows that empty value (`:343-346`). Steps 1 and 2 do not set a time.
- No `12:30` literal exists anywhere in the repo at `3907a9dd`. The untimed clock is `12:00` (`primitives/time.js:25`).
- This event's stored times are 10:30 (paddocks and Sheep joined Nov 20) and 15:43 (Goats joined Nov 23). None is 12:30. Nothing rounds a time to 12:30.
- Replay of the prod rows on Dec 31 at 10:30, 12:00, 12:30 and 15:39 all give F-1 = 0.15 and F-4 = 2. At 15:40 both are 0. So "as of 12:30" and "as of 12:00" look identical here. The mechanism Tim described is right: the feed was read at a time before his check. The time used was noon, from the blank default.

Does a time before the check explain everything Tim saw?

| What Tim saw | Explained by reading feed before the 3:40 check? |
|---|---|
| F-1 and F-4 still live, asking for a choice | **Yes.** At noon they still had 0.15 and 2. |
| Dec 31 residual notes shown beside those amounts | **Yes, together with §2.2.** The notes ignore the time cutoff. |
| F-1 defaulting to Move | **No, not by itself.** Every line starts on Move (`:620`, `:624-627`), whatever the time. It matters here only because the line was wrongly treated as open. |
| Blank amount boxes | **No.** The remaining box is never prefilled, by design (OI-0259, `:604-606`). |

### 2.1 The rows are read as of noon when the move time is blank

- Move defaults: `src/features/events/move-wizard.js:106` `dateOut: todayStr`, `:107` `timeOut: ''`. The time field is optional and starts empty (`:343-346`).
- Step 3 builds the rows at `:547`: `wizardPoolGroups(sourceEvent.id, state.dateOut, state.timeOut)`.
- `:146` `wizardPoolGroups` calls `liveFeedPools`, which is `replayFeedPools(..., { through: date ? rowInstant(date, time) : undefined })` (`src/features/feed/pool-ledger.js:19`).
- `rowInstant` (`src/utils/date-utils.js:154-158`) turns a missing time into the untimed clock, **12:00** (`src/calcs/primitives/time.js:25`, `:31-33`).
- So with the time left blank, Feed Transfer shows the pools **as of 12:00 noon on the move date**. Any check later that day, including one saved seconds before the move, is ignored.
- `:595` `if (group.total <= 0) continue;` hides zero pools, but it tests the noon value. At noon F-1 was 0.15 and F-4 was 2, so both lines render as live.

This is not a pool-key mismatch and not a stale cache. The Dec 31 check closed the same pools (`eventId|locationId|feedTypeId`) that the rows use.

### 2.2 Why the Dec 31 residual notes still appear

The notes come from `residualAlreadyLines` (`src/features/feed/residual-hint.js:9-26`, called at `move-wizard.js:646`). It lists every residual row for the event, location and feed type, with **no time cutoff**. So the dialog shows the Dec 31 residuals while the amounts come from noon. That is why the client clearly has the check and still asks what to do with the hay.

### 2.3 Changing the time does not rebuild the rows

The `dateOut`/`timeOut` input listeners (`:352-365`, `:522-524`) only update overlap warnings. If the farmer types a move time after 12:00, the rows stay as computed at render.

### 2.4 Save uses the same noon cutoff

Save reads `inputs.timeOut.value || null` (`:732`, `:792`) and computes the close-reading groups with `wizardPoolGroups(sourceEvent.id, dateOut, timeOut)` (`:737`, `:977`). With a blank time, the close reading is written at the untimed noon stamp. On this event that puts the move's close reading **before** the 3:40 PM check. The fix must use one instant for the rows and for the save.

### 2.5 "Delivered" is the wrong word for the number shown

`:640` prints `t('feed.feedCheckStarted')` + `groupAmountText(group)`. `feedCheckStarted` is "Delivered" (`src/i18n/locales/en.json:1904`). `groupAmountText` (`src/features/feed/pool-display.js:43-46`) prints `group.total`, which is the **pool amount at the evaluated instant**, not a delivery. The same label is used in `close.js:110` and `submove.js:309`.

The math itself is right for noon:
- **F-4:** Dec 29 11:06 check read 0 and marked 0.1 residual. Dec 29 11:07 delivered 1 + 1 bales (two batches, same feed type, one pool). Pool = 2. Dec 31 15:40 check read 0 and marked 0.5 residual.
- **F-1:** Dec 29 11:06 check read 0.15. Pool = 0.15 until the Dec 31 15:40 check read 0 and marked 0.15 residual.

F-1's residual notes (0.2 + 0.1 + 0.15 = 0.45) are more than 0.15 because each note is the leftover marked at a separate check, after later deliveries and eating. They are not parts of one delivery and are not meant to add up to the amount shown. The defect is the label and the noon cutoff, not the pool arithmetic.

### 2.6 Default choices

Every line is created with `choice: 'move'` (`:620`) and the Move radio checked (`:624-627`). No code picks Residual for one line. The 3:40 PM report said both rows had Move selected. At 3:47 PM F-4 showed Leave as residual, which fits a tap by Tim while he was deciding; nothing in the data records it. So the defaults do not differ in code. The real problem is that a line already settled as residual is still offered a choice at all.

### 2.7 The 3:36 PM sync refresh does not matter

"Synced · last refresh {time}" is the last pull from the server (`src/ui/sync-indicator.js:169`). The Dec 31 residual rows are on screen, so the client has the 3:41 PM save. The rows are wrong because of the noon cutoff, not because data is missing.

## 3. Prod timeline (read only, event `8ef44a4a`, farm `85e05c99-aabd-481d-aea5-86079f1416b8`)

Times are farm-local ET. `created_at` converted from UTC.

| Dated | Saved | What | F-1 | F-4 |
|---|---|---|---|---|
| Dec 12 09:29 | Dec 13 | delivery 1 bale to F-4 | | +1 |
| Dec 21 10:52 | Dec 21 | check, residual | read 0, residual 0.2 | read 0, residual 0.2 |
| Dec 21 10:54 | Dec 21 (edited Dec 26) | delivery 1 to F-4 | | +1 |
| Dec 23 14:20 | Dec 23 (edited Dec 26) | delivery 1 to F-4 | | +1 |
| Dec 23 15:30 | Dec 26 | check | | read 2 |
| Dec 26 12:48 | Dec 26 | check, residual on F-1 | read 0, residual 0.1 | read 0.2 |
| Dec 26 12:49 | Dec 26 | delivery 1 to F-1 | +1 | |
| Dec 29 11:06 | Dec 29 | check | read 0.15 | read 0, residual 0.1 |
| Dec 29 11:07 | Dec 29 | deliveries 1 + 1 to F-4 | | +1 +1 → 2 |
| Dec 31 15:40 | Dec 31 15:41 | standalone check `399f0c43` | read 0, residual 0.15 | read 0, residual 0.5 |

All F-4 deliveries on this event: Dec 12 (1), Dec 21 (1), Dec 23 (1), Dec 29 (1 + 1). No B-1 paddock window exists after October, so the move was not saved.

Client-path reproduction (`/workspace/gtho-move-f5-triage/client-path.mjs`, same calls as `:146` and `:547`, prod rows dumped read-only):

| Move date / time | Evaluated at | Rows rendered |
|---|---|---|
| Dec 31, blank (default) | 12:00 | F-1 0.15, F-4 2 — matches both screenshots |
| Dec 31, 15:40 | 15:40 | none (both 0) |
| Dec 31, 15:45 | 15:45 | none (both 0) |

A check at time T counts for a move at time T: replay skips only records with `stamp > through` (`src/calcs/feed-pools.js:129`).

Order of opening: Tim says he reopened Move after the check, and the 3:47 PM screenshot shows the Dec 31 residual notes, so the dialog was opened after the 3:41 PM save. The noon cutoff explains it without any stale state.

## 4. Rulings

**R1. Move date and time default to now (Tim, 3:50 PM, `t2850u`, locked).**
- When Move opens, the move date and time are filled with the current farm-local date and time, the moment the farmer opens Move. The farmer can edit both to backdate.
- Feed Transfer, the Save preflight (`:737`) and the close reading (`:977`) all use the date and time shown in those fields. A check at exactly the move time counts.
- If the farmer clears the time, keep today's behavior for saving the move itself. For Feed Transfer only, a blank time on today counts as now; a blank time on a past day keeps the untimed noon rule.
- Because the time now defaults to now, Save writes a timed close reading. Check that existing Move tests that assumed a blank (untimed) close still describe the intended result, and update only those that assert the old blank default.

**R1b. Backdating to before a saved feed check: keep the as-of-time math and say so in plain text.** This is Design's ruling. An explicit earlier time is the farmer saying when the animals moved, and a check made after that moment describes feed after the move. So:
- Lines are judged at the entered move time, as the ledger does today.
- If a saved feed check on this event is later than the entered move time, show one plain-text note above the lines, with an icon, not color alone: "A feed check at 3:40 PM is later than this move time (12:30 PM), so it isn't counted here. Change the move time if the animals moved after that check."
- Do not clamp or change the farmer's time, and do not treat the later check as settled.
- Save keeps the existing protection against a close reading that conflicts with a later check (`pool-ledger.js:153-156`).

**R2. Re-read on reaching Feed Transfer and on time changes.** Build the rows from the store when Step 3 renders, and rebuild them when the move date or time changes (`:352-365`). This also covers a dialog opened before a check and left open, if Step 3 is rendered again after it.

**R3. Settled lines are read-only.** A line is settled when its pool is 0 at the move instant and its latest record at or before that instant is a feed check (or that check's residual row). Show it read-only, with no radios and no amount box, as text, for example:
"Settled by feed check Dec 31, 3:40 PM — left as residual: 0.15 round bales"
or, if the check read 0 with no residual: "Settled by feed check Dec 31, 3:40 PM — nothing left".
A settled line is never offered as a Move choice. A settled line writes nothing new on Save; the earlier check already recorded it. It is not subject to the blank-amount gate (`:841-845`).

**R4. Zero lines settled on an earlier day stay hidden,** as today (OI-0162-A). On this event that keeps the old F-3 and F-5 pools out of the list.

**R5. All lines settled: the step is deactivated.** Show the settled lines read-only and one note: "All feed settled by today's feed check — nothing to transfer." No choice is required and Save proceeds.

**R6. Open lines still require a choice** and a remaining amount, as today. Every open line starts on **Move to new paddock**, the current default, the same for every line.

**R7. Label.** Replace "Delivered" on this hint with "In the paddock at the move time", followed by the amount. The number is the pool amount at the move instant (R1).

## 5. Files likely touched

- `src/features/events/move-wizard.js` (row instant, settled rendering, rebuild on date/time change, Save instant, gates)
- `src/features/feed/residual-hint.js` only if needed for settled text
- `src/i18n/locales/en.json` (new strings)
- Tests under `tests/`
- `close.js` and `submove.js` share the "Delivered" label. Leave them unchanged in this PR unless the label key is shared in a way that forces it; if so, note it in the PR.

## 6. Acceptance tests (must fail on `3907a9dd`)

Run in UTC, America/New_York and Pacific/Kiritimati.

1. **Check seconds before the move, blank time, today.** Delivery earlier; standalone check at 15:40 reads 0 and marks residual; Move opened at 15:41 with time blank. Fails on base: the line renders live. Fixed: line is read-only with its residual.
2. **Dialog opened before the check.** Open Move, save a check from the feed-check sheet, then go to Step 3. Rows reflect the check.
3. **All lines settled.** Both lines settled: no radios, no required amounts, note shown, Save works without entering amounts, and no new residual or transfer rows are written for settled lines.
4. **Mixed.** One settled line and one with feed left: settled line read-only; open line requires a choice and amount, defaulting to Move.
5. **Check at exactly the move time** counts as settled.
6. **Entered move time before the check** (for example 15:00 against a 15:40 check): the line is open, because the check is after the move.
7. **Blank time on a past date** keeps the noon rule.
7a. **Defaults to now.** Opening Move fills the date and time with the current farm-local date and time. Fails on base, where the time is blank.
7b. **Backdated before a saved check.** Move time set to 12:30 after a 15:40 check: lines judged at 12:30, and the plain-text note names the later check. The time is not changed.
8. **Changing the move time** on Step 3 rebuilds the rows.
9. **Save with blank time today** writes the close reading at the same instant the rows used, not at noon before the check.
10. Hint text no longer says "Delivered".
11. Fixture from prod event `8ef44a4a` as of Dec 31 15:45: F-1 and F-4 settled (residual 0.15 and 0.5), F-3 and F-5 not shown.

Playwright: Move dialog Step 3 at desktop (1280×800) and phone (390×844), light and dark. Capture all settled, mixed, and open cases. Status is shown by text, not color alone.

## 7. Docs (bundled in the same PR)

- `OPEN_ITEMS.md`: add and close **OI-0365** (check the next free number on `main` when branching): "Move Feed Transfer ignores a feed check later than noon on the move day when the move time is blank, and asks for a choice on settled lines."
- `PROJECT_CHANGELOG.md`: new row at the top.
- `PROJECT_STATUS.md`: dated Last updated entry with this brief's path.
- PR body `## Docs` block naming this brief.

## 8. Edge functions, release, optional wording

- `src/features/events/move-wizard.js` is not bundled into any edge function (import scan of `supabase/functions/*` at `3907a9dd`). **No redeploy.**
- Merge needs no Tim card after Design's pinned PASS. No migration, data write or driver publish.
- Optional, not blocking: if Tim prefers a different settled-line sentence or hint label, the wording can change in a follow-up. The behavior above stands.

## Open product questions

None blocking.

## 9. Addendum: end time and new-event start time must be one move instant

**Added:** Thursday Dec 31, 2026, after the first handoff. R1–R7 above are unchanged. This addendum adds R8–R12. Include it in the same PR as R1–R7.
**Source:** Tim, Dec 31, 2026, 3:52 PM ET (`t2852u`): "once i changed the end time of teh open event the open time of teh new event did not change to match which would have left a gap in time which is not possible. Animals are always somehwere".

### 9.1 Current wiring at `3907a9dd`

- Step 3 shows **four** fields for a new location: **Date Out** and **Time Out** under Close Current Event (`src/features/events/move-wizard.js:335-346`), and **Start Date** and **Start Time** under Open New Event (`:400-423`). Joining an existing event shows only Date Out and Time Out.
- OI-0101 one-way mirror (`:111-114`, `:349-365`): editing Date Out or Time Out copies to Start Date or Start Time only while the matching start field is untouched.
- Any `input` event on Start Date (`:407-410`) or Start Time (`:419-422`) sets `dateInTouched` or `timeInTouched`, even if the farmer leaves the value as it was. After that, later edits to Date Out or Time Out no longer copy over. Editing a start field never updates the closing field.
- The only exception is a self-owned destination (OI-0286): the start fields are read-only and tied to the close instant (`:306-311`, `:182-185`, `:1122-1123`).
- Feed Transfer refreshes only on the Date Out/Time Out changes covered by R2.

### 9.2 Can Save create a gap or an overlap?

**Yes.** Nothing rejects a gap. Save for a new location reads Start Date and Start Time separately (`:1122-1123`) and opens the destination paddock windows and group windows at that time (`src/features/events/wizard-shared.js:351-385`, group windows `:378-397`). The source group windows close at Date Out/Time Out (`move-wizard.js:1077`, `src/features/events/window-integrity.js:121-163`); when the last group leaves, the source paddock windows and event close at the same time (`:1093-1111`).

- Start **after** end: the animals have no location in between. Not warned.
- Start **before** end: overlap. The dialog shows only a warning (`:215-222`). Save blocks this only in one case: pool writes are on and a feed line is being moved, where `:869` shows "Feed cannot arrive before the source observation." With no feed to move, the overlap saves.
- Blank on only one side has the same effect, because a blank time counts as noon (`src/utils/date-utils.js:154-158`).
- Clearing only Start Time saves a blank start time while the end keeps its time.
- Feed carried to a different arrival time reaches the destination at that different time (`:173-177`). With equal times, the existing 1 ms-after offset (`src/features/feed/pool-ledger.js:198`) keeps the arrival after the close reading. That internal feed ordering is not a gap in where the animals are.

**Joining an existing event:** already consistent. `joinExistingEvent` gets `dateJoined: dateOut` and `timeJoined: timeOut` (`:1182-1187`). It adds group windows to the existing event (`wizard-shared.js:445-463`) and does not change the destination event's own start or paddock windows.

**Partial move:** when some groups stay, the source event and its paddocks stay open (`:1084-1113`). Only the moving groups end, and they must start at the destination at that same instant.

### 9.3 Downstream calculations

- **DMI:** each group's demand is counted from its own window presence on farm-local days (`src/calcs/partial-day-demand.js:1-8`, DMI-8 in `src/calcs/feed-forage.js:736-745`). A gap drops the animals' demand for those hours; an overlap counts it twice. The source-event bridge only links the events (`:1126-1128`).
- **NPK:** MAP-3 deposits N, P and K by paddock window days and hours (`src/calcs/bale-npk.js:1-12`), so a gap or overlap changes which paddock receives those nutrients.
- **Feed:** carried feed arrives at the destination start, as above.
- Window selection treats one window per group as the rule (`src/calcs/primitives/windows.js:1-5`). These calculations work on whatever windows exist; they do not repair a gap or overlap.

### 9.4 New rulings

**R8. One move instant.** Every Move has a single date and time, by default the moment Move opens (R1). Keep the existing fields, but make them two-way linked: editing Date Out updates Start Date, editing Time Out updates Start Time, and editing Start Date or Start Time updates the matching closing field. The link never breaks after an edit, and it survives going Back and Next. Remove the one-way `dateInTouched`/`timeInTouched` behavior from Move. Copy the entered farm-local values exactly; do not convert time zones. Self-owned destinations may keep their read-only start fields. This replaces OI-0101 for Move only; the Place wizard is unchanged.

**R9. Rebuild feed rows from either side.** Editing either the closing pair or the start pair changes the same move instant and rebuilds Feed Transfer rows under R2. Preserve entered amounts and choices for lines that are still open, as R2 does.

**R10. Save rejects a mismatch before any write.** In `executeMoveWizard`, before the first write (`move-wizard.js:800-836`), reject a new-location move if Date Out/Time Out differ from Start Date/Start Time. Error text: "The end time and the new event's start time must be the same. Animals are always somewhere." Include the assistant review path. Compare dates and times as entered (normalize `15:40` and `15:40:00` as equal). Both times blank remains allowed under R1's fallback for a cleared time; one blank and one filled is a mismatch. On success, write the single instant to the source event, the closing source paddock and group windows, the destination paddock and group windows, and the close reading.

**R11. No exceptions.** Animals are always somewhere. This applies to full moves, partial moves, cross-farm moves, self-owned destinations and backdated moves. A partial move still leaves the source event and its paddocks open for the groups that stay.

**R12. Joining an existing event.** Keep current behavior: the moving groups join at the move instant. Do not change the existing destination event's start time, because other animals may already be there.

No product question for Tim.

### 9.5 Additional acceptance tests

Run in UTC, America/New_York and Pacific/Kiritimati (UTC and Kiritimati are DST-free). Tests 1–6 must fail on `3907a9dd`; 7–8 are regression checks.

1. Start Time edited, then Time Out edited: Start Time matches Time Out. Start Date and Date Out behave the same way.
2. Editing Start Date or Start Time updates Date Out or Time Out, and rebuilding Feed Transfer uses the new instant.
3. Save with mismatched fields injected directly (a later start, an earlier start, and one blank time): Save shows the R10 error and writes nothing, with and without feed to transfer.
4. **Midnight:** move at Dec 30, 2026, 23:59; change either pair to Dec 31, 2026, 00:00; change either pair across New Year from Dec 31, 2026 to Jan 1, 2027. The other pair follows, and saved source end equals destination start.
5. **DST:** America/New_York, edit to Mar 8, 2026 03:30 and Nov 1, 2026 01:30 and 02:30 from either side. Values copy exactly and save equal. Repeat in the DST-free zones.
6. Go Back from Step 3 to Step 2 and Next again after editing the start: both pairs still match.
7. Full move, partial move and cross-farm move: saved source group end = destination group start; full move also matches source paddock and event end to destination paddock start. A partial move leaves the source open.
8. Join existing event: the moving groups join at the move time, and the destination event's existing start and paddocks are unchanged.

Update `tests/unit/move-wizard-mirror.test.js`, which currently encodes the OI-0101 one-way mirror, to test the rendered wizard and two-way linking.

**Playwright:** desktop 1280×800 and phone 390×844, light and dark. On Step 3, edit Start Time, then Time Out, then Start Date across midnight, and confirm all four values stay matched and are saved as the same instant.

**Docs:** update `V2_UX_FLOWS.md` §1.5 (Date in / Time in, around lines 106–107) to describe two-way linking, and mention R8–R12 in the OI-0365 entry, changelog and status.

### 9.6 Existing prod data (read only)

Tim's farm `85e05c99-aabd-481d-aea5-86079f1416b8`: 66 events created with a `source_event_id`. Comparing the source group windows with the destination event's initially created group windows:

- **59 moves:** matching for every matched group (one of these also had one unmatched group).
- **3 moves, 9 group windows: gap.** Mar 27 (`5d6b52bd`, 3 groups), Apr 20 (`fa16a58d`, 2 groups), Nov 23 (`d4a043d8`, 4 groups).
- **4 moves, 14 group windows: overlap.** Apr 4 (`ea6b504d`, 2 groups), May 19 (`2e12db59`, 4 groups), May 20 (`9b8c0a31`, 4 groups), Aug 24 (`6b3c860b`, 4 groups).

All seven mismatched moves are on a single day and have a blank time on one side, which counts as noon. None of these initial moves has two different explicit times. Later groups added to a destination event were not counted. Other historical group transitions not linked by `source_event_id` (manual placement, joins, separate closes) were not classified as Move mismatches.

**Data fix:** not part of this PR, and not blocking. Record a separate follow-up to review those 7 moves. Any correction needs a verified backup and a Tim card. No prod data was changed.
