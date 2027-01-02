# Event observations take their time from the paddock window (OI-0369)

**Headline root cause:** every app path that creates an event `paddock_observations` row sets `observed_at` to `new Date().toISOString()`, although the farmer entered an opening or closing date and time for the paddock window. On Jan 1, 2027, 206 observations across 55 events on Tim's farm were outside their event or paddock window. The same behavior occurred as recently as Dec 31, 2026.

**Status:** ready for build, forward fix only. GTHO Design, Friday Jan 1, 2027.
**Source:** Tim, Jan 1, 2027, 7:33 PM ET, verified in Orchestrator's transcript at position 11425: "Ok that definitely needs to be fixed so that events and their observations are in sync. That needs to be fixed going forward for sure. Can they be fixed in an orderly fashion retroactively?"
**Base:** live main `2721555cf49da7ff9b415ecf83b7bf2cba89e051`. Line numbers refer to this commit. Its application code is identical to box tree `/workspace/gtho-test/sha-4d2de255344f`; only docs differ.
**Branch:** `fix/observation-timestamp-from-window`, cut from current `main`. One PR, docs bundled. Copy this brief into `session_briefs/`.
**Scope:** no migration, no `supabase/` schema change, no production data write, no driver publish. Schema stays 81. `gtho-mcp` and `gtho-onboarding` need a redeploy card after merge (see §8).
**Decisions for Tim:** none pending for the forward fix. Retroactive correction is a separate card.

## 1. Goal

When a farmer opens or closes a paddock, including a backdated stay, the observation carries the time of that opening or closing. When the farmer later corrects the stay's time, observations that were aligned with it stay aligned. The time the farmer actually saved the record remains in `created_at`.

`V2_SCHEMA_DESIGN.md:1290` already defines `observed_at` as "When the observation was taken". The timestamp affects Farm Assistant forage forecasts (`src/features/connector/server/named-reads.js:446-489`), latest-condition displays (`src/features/locations/index.js:66`, `src/features/reports/index.js:796-818`) and average pasture scores (`src/features/events/rotation-calendar/location-metrics.js:986-1000`). No calculation formula changes in this task.

## 2. Rule

1. **Opening:** for `source='event'`, `type='open'`, linked by `source_id` to an `event_paddock_windows` row: `observed_at` = that window's `date_opened` + `time_opened`.
2. **Closing:** for `source='event'`, `type='close'`: `observed_at` = that window's `date_closed` + `time_closed`. Use each paddock window's own boundary, including strips with different dates.
3. Convert the farm-local date and time (`operations.timezone`) to a UTC ISO timestamp. A blank time counts as **12:00 noon**. Use `localInstantMs` (`src/calcs/primitives/time.js:291-301`, `resolveInstant` at `:303-305`), which handles DST. Do not use the device zone when the farm zone is known. The client initializes the farm zone through `setDefaultZone` (`time.js:112`); the connector reads `operations.timezone` as `farmFacts` does (`src/features/connector/server/named-reads.js:289-301`).
4. `created_at` stays the save time. Derive the timestamp in the shared creators and do not let card values override it: `src/features/events/index.js:66-78` and `edit-paddock-window.js:65-73` currently spread `fields` or `values` after `observedAt`.
5. **Editing a window:** when its opening or closing date or time changes, any linked opening or closing observation whose `observed_at` equalled the old boundary moves to the corresponding new boundary. Only move the side that changed. Compare actual instants, so `Z` and `+00:00` forms of the same instant match, and a blank time matches explicit noon. Capture the old window before writing the new one. Write the window and observations in the same local batch and sync queue entries; include moved observations in existing stale-write guards.
6. Observations that don't match the old boundary stay put. Changing only forage values, area, or notes does not change `observed_at`. This forward rule is not a backfill.
7. **Match links strictly:** `source='event'`, same operation, same location, and `source_id` = the paddock window id. Do not search by location for observations on another stay.
8. **Reopening:** clearing a window's close (`src/features/events/reopen-event.js:178-184`, `src/features/events/edit-paddock-window.js:489`) leaves no new close time. Keep existing reopen behavior and don't delete observations. A newly created closing observation after reclosing uses the new close time.
9. **Surveys:** unchanged. Keep the chosen survey date, defaulting to today.
10. **Backup restore:** unchanged. Preserve every stored `observed_at`, `created_at` and `updated_at` from the backup. Pulling remote rows during sync must not rewrite them either.

## 3. Farm Assistant / MCP

The connector requires `observed_at` today and does not default it (`src/features/connector/server/writes.js:464-490`, `src/entities/paddock-observation.js:35,58`).

- **Insert:** for a paddock-window-linked opening or closing observation, if `observed_at` is omitted or null, the server fills it from the window and shows it in the preview as a default. If supplied, accept an equivalent instant and store the window's timestamp; reject any other value with a preview validation error that states the expected time. Recheck at commit if the underlying window changed after preview.
- **Update of an observation:** an explicit change to `observed_at`, or a change of the link or type, must result in the current linked boundary. Editing only forage values or notes on an old observation leaves its existing timestamp and is allowed.
- **Closed window required for close observations:** if a caller adds a closing observation to a window that is still open, reject it and tell the caller to close or save the window first. No close time exists yet.
- **Window edits:** `gtho-mcp` writes one table per preview and one table per commit (`src/features/connector/server/writes.js:5`). Do not add a migration just to make cross-table writes. When a connector window update changes a boundary, include in the preview and commit result the linked observations that matched the old boundary and their required new timestamps. The guide tells the assistant to submit those observation updates immediately afterward, through the normal approval flow. Do not silently write a second table.
- **Scope:** read windows only within the caller's operation, with existing access checks. Keep existing validation for other tables. Survey observations and legacy observations linked directly to an event keep their current connector behavior.
- Update `bots/guides/farm-assistant/GUIDE.md:82,86` and regenerate `src/features/connector/server/assistant-guide-bundle.js` with `scripts/bundle-farm-assistant-guide.mjs`. Add a column meaning for `paddock_observations.observed_at` in `COLUMN_MEANINGS` (`src/features/connector/server/catalog.js:53`) so `describe` says the same thing.

## 4. Affected paths

### Create

| Path | File and line | New value |
|---|---|---|
| Shared event observation creator | `src/features/events/index.js:66-78` | Use the timestamp passed by callers; don't allow `fields` to override the derived value |
| Move and Place destination opening | `src/features/events/wizard-shared.js:351-412`, now at `:407-410`; callers `move-wizard.js:1430`, `place-wizard.js:353` | Each destination window's open |
| Create-event dialog | `src/features/events/index.js:1088-1101`, now at `:1098` | Each new window's open |
| Move, close source | `src/features/events/move-wizard.js:1390-1397`, especially `:1397` | Each source window's close |
| Standalone event close | `src/features/events/close.js:314-318`, especially `:317` | Each closed window's close |
| Automatic close of a prior stay | `src/features/events/prior-window-offer.js:175-179`, especially `:179` | Close date and time used for that window |
| Sub-move open | `src/features/events/submove.js:158-173`, now at `:168` | New window's open |
| Sub-move close | `src/features/events/submove.js:385-392`, now at `:385` | Closed window's close |
| Advance strip | `src/features/events/submove.js:544-552` (`:551`), `:558-571` (`:571`) | Previous strip's close; next strip's open |
| End strip early | `src/features/events/submove.js:586-593`, especially `:593` | Strip's close |
| Edit paddock window, add missing observation | `src/features/events/edit-paddock-window.js:54-76`, now at `:68`; callers `:210`, `:282`, `:427`, `:436` | The saved window's open or close, including dates saved in the same dialog action |

### Edit existing windows

| Path | File and line |
|---|---|
| Edit paddock window | `src/features/events/edit-paddock-window.js:399`, `:406`, `:420`; existing observation values preserved at `:61-63`; split at `:386` (`src/data/store.js:1173-1212`, which creates no observation itself) |
| Edit move time, both ends | `src/features/events/edit-move-time.js:265-278`, writes at `:568-589`, especially `:575`; include observations in existing pins |
| Edit event start | `src/features/events/event-start.js:249-251` |
| Close or Move clamping already closed paddock windows | `src/features/events/window-integrity.js:121-160`, especially `:152-155`, called by Move and close |
| Prior-window trim | `src/features/events/prior-window-offer.js:182-184` |
| Date-conflict correction | `src/features/events/date-conflict-dialog.js:46-52` |
| Close helper | `src/data/store.js:1144-1156`; distinguishes a previously open window from an existing closed window |
| Move linked times (#863, `b18d9a37`, `47b32231`) | `src/features/events/move-wizard.js`; destination close-to-start linkage ends in the Move writes at `:1390-1397` and `wizard-shared.js:407-410`. Save the final linked values, including after Back. |
| Connector writes | `src/features/connector/server/writes.js`: insert `:438-521`, update `:1441-1539`, commit `:1658`, scoped lookup `:1248-1260` |

A central helper is acceptable, but it must not rewrite rows during sync pulls, backup restore, or startup.

### Tie-break

`src/calcs/primitives/trample-credit.js:17-24`: when two observations have the same `observed_at`, choose the later `created_at`, matching `src/features/events/rotation-calendar/readiness.js:54-59`. Compare real instants. This applies to both opening and closing selections (`trample-credit.js:121-129`). Keep the existing deterministic behavior if both timestamps are equal. Trample still assigns credit by the window's `date_closed` (`:115-119`).

### Unchanged

- Surveys: `src/features/surveys/index.js:403-428`, `src/features/locations/index.js:754-779`.
- Backup restore: `src/data/backup-import.js:72,461` and onward.
- Legacy v1 migration keeps its imported values: `src/data/v1-migration.js:1042`.
- Onboarding has no separate observation writer; it uses connector writes.

## 5. Acceptance tests

New timestamp tests should fail on the base commit. Pin the clock and use synthetic IDs.

1. **Backdated Move:** on Dec 31 at 6:26 PM ET, move a herd at Dec 31 11:00 AM ET. Source close observation and destination open observation are both `2026-12-31T16:00:00.000Z`; `created_at` is the save time. Change the linked Move time, go Back and forward, and save: both observations use the final linked time. A scoped Move that leaves some herds behind creates no source close observation.
2. **Create-event dialog and Place:** backdated single and multiple paddocks; each observation gets its own window's opening time. Existing skipped observations for no-pasture and confinement stay skipped.
3. **Standalone close:** a backdated close uses the entered close time; an earlier sub-move window keeps its own close.
4. **Prior-window offer:** automatically closing a prior stay stamps its close observation with that close time; clamping an earlier closed window moves a matching close observation.
5. **Sub-moves and strips:** open a sub-move, close a sub-move, advance a strip to a different open date, and end a strip early. Each observation uses its own boundary.
6. **Edit paddock window, add new:** adding a missing opening observation and a missing closing observation uses the window's boundaries. Changing dates and adding the observation in one Save uses the newly saved dates.
7. **Edit paddock window, change dates:** move an aligned opening observation and an aligned closing observation; leave a mismatched observation unchanged. Changing only the opening doesn't change the closing observation. A values-only edit keeps the timestamp. Repeat through Edit move time (both ends) and Edit event start. Cancelling writes nothing.
8. **Blank = noon:** blank opening and closing times store 12:00 farm time. Changing a blank time to explicit 12:00 on the same day is the same instant.
9. **DST:** Nov 1, 2026 at 9:00 AM America/New_York = `2026-11-01T14:00:00.000Z`; Oct 31, 2026 at 9:00 AM = `2026-10-31T13:00:00.000Z`; Nov 1 at 9:30 PM = `2026-11-02T02:30:00.000Z`. Move a window across Mar 8, 2026 and verify the linked observation. Results are identical regardless of process time zone when the farm zone is set.
10. **MCP:** insert with omitted `observed_at` fills it; matching instant with another offset is accepted; a different value is rejected without saving; a window in another operation is not revealed. Same checks for onboarding connector inserts. Connector window update reports the observations needing follow-up, and the follow-up update succeeds. Editing notes on a legacy mismatched observation remains possible. A commit after the window changed fails rather than saving a stale time.
11. **Trample tie-break:** two closing observations on one window with equal `observed_at` and different `trample_pct`: the later `created_at` wins in either array order. Repeat for two opening observations with different forage heights.
12. **Survey unchanged:** both survey screens save the chosen date at 12:00 UTC as today, and default to today when no date is given.
13. **Restore and sync unchanged:** restoring a backup and pulling remote rows preserve old mismatched timestamps exactly.

**Existing tests:** update fixtures that expect save-time stamping, including `tests/unit/edit-paddock-window-observations.test.js`, `tests/unit/oi-0308-prior-window-offer.test.js`, sub-move tests and `tests/unit/trample-pct-calc-pr3*.test.js`.

**Time zones:** this change is zone-sensitive. Run affected tests in **UTC, America/New_York and Pacific/Kiritimati** with in-test zone coverage where the existing runner supports it. Tests run on the test box through `/workspace/gtho-test/run-pr.sh`, not on OmarchyHomelab.

**UI:** provide a Playwright screenshot or trace on the built app showing a backdated Move and the resulting opening and closing observations, plus an edit of the paddock window dates showing the linked observation moved. Include the recorded timestamps in the trace or test output if the screen itself doesn't display them.

## 6. Docs (bundled in the same PR)

- `OPEN_ITEMS.md`: add **OI-0369** with the exact text below and an index row alongside OI-0367 and OI-0368. Confirm the number is still free on `main` when branching.
- `V2_SCHEMA_DESIGN.md` §5.7, `:1290` and the design decisions at `:1307-1312`: define `observed_at` as when the observation was taken; event opening and closing observations use the linked paddock window's boundary in the farm time zone, blank = noon; surveys use the survey date; `created_at` is when the row was saved. Document which observations move when a window is edited.
- `V2_CALCULATION_SPEC.md`: update **FOR-6** (`:506-512`) to say event close observations are dated at the paddock window close. Rewrite **REC-1** (`:935-940`), which is stale: the anchor is the latest closed paddock window's `date_closed`, with recovery min/max from that window's close observation or farm defaults; a survey dated strictly after that close uses the survey date and the survey's recovery days, falling back to the close values. For strips, the whole paddock waits until every strip is past its minimum (`src/features/events/rotation-calendar/readiness.js:1-6,97-146,172-200,280-300`). Keep generated calculation indexes and FOR-6/REC-1 registry descriptions in sync.
- `V2_UX_FLOWS.md`: Move and Place `:127-132`, `:180`; sub-moves and strips `:201-231`; edit paddock window; observation history `:1103` and `:1800`. Add the timestamp rule and the edit behavior. Leave survey rules unchanged.
- `bots/guides/farm-assistant/GUIDE.md:82,86`: state the rule from §3, including the two-step handling when changing a window, and regenerate the bundle.
- `PROJECT_CHANGELOG.md`: new row at the top. Also add a dated `PROJECT_STATUS.md` entry pointing to this brief.

**Exact OPEN_ITEMS.md entry:**

```markdown
### OI-0369 — Event observations are stamped with save time instead of paddock window time

**Added:** 2027-01-01 | **Area:** Events / paddock observations / Farm Assistant | **Priority:** approved forward fix

**Status:** **CLOSED for the forward fix — fixed in this PR, awaiting merge.** Retroactive correction remains open as a separate item for Tim after go-live.

**Origin:** Tim, Jan 1, 2027, 7:33 PM ET: "Ok that definitely needs to be fixed so that events and their observations are in sync. That needs to be fixed going forward for sure. Can they be fixed in an orderly fashion retroactively?"

**Problem:** Move, Place, create-event, close, sub-move, strip and Edit Paddock Window saved new event observations with `observed_at` equal to save time. On Jan 1, 2027, 206 observations across 55 events on Tim's farm were outside their event or paddock window. This changes Farm Assistant forage forecasts, historical latest-observation reads and period pasture scores.

**Fix:** New opening observations use the linked paddock window's opening date and time; new closing observations use its closing date and time, in the farm time zone, with blank times treated as 12:00 noon. `created_at` remains the save time. Editing a window moves linked observations that matched its old boundary and leaves nonmatching ones unchanged. Connector writes follow the same rule. Trample breaks equal `observed_at` ties by latest `created_at`, as readiness does. Surveys and backup restore are unchanged.

**Follow-up:** Do not backfill old data in this PR. After the client and connector fixes are live and devices have reloaded, re-scan and present Tim a separate card.
```

**Index row:**

```markdown
| OI-0369 | Event observations are stamped with save time instead of paddock window time | **CLOSED for forward fix — fixed in this PR, awaiting merge** 2027-01-01; retroactive correction separate. See [OI-0369](#oi-0369--event-observations-are-stamped-with-save-time-instead-of-paddock-window-time). |
```

**PR body must include:**

```markdown
## Docs
- session_briefs/OBSERVATION_TIMESTAMP_FROM_WINDOW_2027-01-01.md
- V2_SCHEMA_DESIGN.md §5.7, V2_CALCULATION_SPEC.md FOR-6 and REC-1, V2_UX_FLOWS.md, bots/guides/farm-assistant/GUIDE.md
- OPEN_ITEMS.md OI-0369, PROJECT_CHANGELOG.md
```

## 7. Out of scope

- Backfilling old observations. Design will present a separate card after go-live.
- The other farm's historical observations.
- Changing survey date conventions, manure, residual hay or DMI calculations.
- Parked items: branded `https://mcp.getthehayout.com`, `OI-0359`, `OI-0221` / `stored-feed-budget.js`.

## 8. Release notes

- **This PR does not backfill old data.** Existing mismatched observations stay as stored until Tim approves a separate card after go-live, with a fresh verified backup.
- **No migration expected.** Existing columns already store both timestamps. Schema stays 81.
- After merge, request a Tim card to redeploy **`gtho-mcp` (`--no-verify-jwt`)** and **`gtho-onboarding` (`verify_jwt` true)**, which share connector writes.
- Redeploy `gtho-assistant`, `gtho-assistant-apply`, `gtho-assistant-audio` or `gtho-assistant-transcribe` only if shared code they bundle changes. **Build must list in the PR which edge-function bundles change**, based on a bundle diff.
- Any later backfill waits until the client is live, the edge functions are redeployed, and phones have reloaded onto the new build.
- Merge needs no Tim card after Design's pinned PASS.

## Open product questions

None for the forward fix.
