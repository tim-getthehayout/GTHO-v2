# Event feed history: newest first, latest 3 by default

**Status:** LOCKED (ready for build). Design, Monday Dec 28, 2026 (Orchestrator `ask-i3eg2w` on Tim `t2751u`).
**Source:** Tim `t2751u` (Mon Dec 28, 2026, 4:32 PM ET), relayed by Orchestrator (`ask-i3eg2w`): "Feed checks and feed entries in an event dont have matching chronological displays. They shoul both show most recent on top. I think that we should also just show the latest 3 entried and allow teh user to unroll the total history if they wish."
**Inspected:** read-only checkout `/workspace/gtho-test/sha-411f5f3aa85a`, `git rev-parse HEAD` = `411f5f3aa85ab7b6581c4accea1e7e09d2212415` (`main` after PR #831). `RELEASED_SCHEMA_VERSION = 79` (`src/data/schema-release.js:35`), `HELD_SCHEMA_VERSIONS = []` (`:266`). Last migration file: `079_weight_refresh_runs.sql`.
**Branch:** `fix/event-feed-history-newest-first`, cut from `main` @ `411f5f3aa85a`.
**Scope:** 100% client-only. No SQL, no migration, no `supabase/` change, no `src/calcs/` change, no MCP/connector change, no edge redeploy. `RELEASED_SCHEMA_VERSION` stays 79, `HELD_SCHEMA_VERSIONS` stays `[]`.
**Decisions for Tim:** none (see "Open product questions").

## 1. Problem

Tim saw that on an event the **Feed Entries** list and the **Feed Checks** list are not in the same order, and both lists show the whole history, which gets long. He wants both newest-first, and only the latest 3 shown until the user unrolls the full history.

## 2. Current behavior (verified in code)

### 2.1 Where feed entries and feed checks are listed for an event

| # | Surface | File:line | What it shows | Current order | Decision |
|---|---|---|---|---|---|
| 1 | **Event Detail sheet, Feed Entries card** (`detail-feed-entries`) | `src/features/events/detail.js:793-795` (render loop `:826`) | One row per feed entry for the event (deliveries, pool carry/removal, residual rows; plain `removal` rows hidden) | **Oldest first**: `${date}T${time \|\| '00:00'}` ascending. No tie-breaker (store order). Missing time = 00:00 | **Change**: newest first with the shared comparator; latest 3 + toggle |
| 2 | **Event Detail sheet, Feed Checks card** (`detail-feed-checks`) | `src/features/events/detail.js:943-949` (render loop `:953`) | One row per (check x item), i.e. per feed line read in a check | **Newest first**: `date \|\| checkDate \|\| createdAt` descending, then `time \|\| ''` descending. No further tie-breaker. Missing time = '' (sorts last when descending) | **Change**: keep newest first but use the shared comparator (untimed = noon, tie-breakers); latest 3 checks + toggle |
| 3 | Field Mode | `src/features/field-mode/index.js:213`, `:230` | Opens the Deliver feed sheet / Feed check sheet for a picked event; lists no history | n/a | **No change** (no list) |
| 4 | Home (Dashboard) event card | `src/features/dashboard/index.js:1424` (Edit opens Event Detail); summary at `:341-347` | Summary values only; "latest check" picked by `feedInstant` desc then `createdAt` desc | Summary only | **No change** (compact summary, no history list) |
| 5 | Events list cards | `src/features/events/index.js` | No feed entry/check list | n/a | **No change** |
| 6 | Past event detail sheet (rotation calendar) | `src/features/events/rotation-calendar/past-event-detail-sheet.js:70-72` | Uses entries/checks only as calc inputs for DMI figures; lists neither | n/a | **No change** |
| 7 | Map / bale-fed layer | `src/features/map/bale-fed-layer.js:95` | "Feed check needed" note only | n/a | **No change** |
| 8 | Deliver feed / Feed check / Move feed out / close / move wizard sheets | `src/features/feed/delivery.js`, `src/features/feed/check.js:72`, `src/features/events/move-feed-out.js` | Forms; `check.js:72` sorts checks newest-first only to find the last check for prefill | n/a | **No change** |
| 9 | Reports (Feed & DMI, Season, DMI by group/animal, Locations, trace, certifier packet) | `src/features/reports/*.js` | Totals and tables, not per-event history lists; trace table is user-sortable | n/a | **No change** |
| 10 | Batch detail activity list | `src/features/feed/batch-detail.js:131` | Per-batch activity across events | Newest first already (`b.sort.localeCompare(a.sort)`) | **No change** (not an event list) |
| 11 | Dev Mode audit | `src/features/dev-mode/audit.js:319` (timeline dots), `:686`, `:724`, `:783` (parent checks index) | Dev-only diagnostic tables and a timeline | Oldest first | **No change** (developer diagnostic, reads as a timeline; not farmer-facing) |

**Result:** the mismatch Tim saw is entirely inside the Event Detail sheet (rows 1 and 2). It is opened from the Home event card **Edit** button (`dashboard-edit-btn-<eventId>`). Entries and checks do **not** share a helper today; each has its own inline sort.

### 2.2 Row and data facts

- `event_feed_entries`: `date` (required), `time` (optional text), `createdAt`, `id` (`src/entities/event-feed-entry.js`).
- `event_feed_checks`: `date` (required), `time` (optional text), `createdAt`, `id` (`src/entities/event-feed-check.js`). `event_feed_check_items` have no date/time; they inherit the parent check's.
- Missing clock: the app's one rule is `DEFAULT_UNTIMED_TIME = '12:00'` (noon, "S2 one default", `src/calcs/primitives/time.js:25`), applied by `rowInstant(date, time)` (`src/utils/date-utils.js:154-158`). The two lists today each use a different missing-time rule (00:00 vs '').
- Time zone: `date` and `time` are farm-local calendar values stored as text, so comparing them as strings needs no zone conversion. `createdAt` is a UTC ISO timestamp used only as a tie-breaker.
- Entry rows display `{short date} {time || '00:00'}` (`detail.js:872`); check rows display the time only when present (`detail.js:956`). Display text is not changed by this brief.
- Neither list shows a running total or cumulative column. Each row shows its own quantity, DM and cost (entries) or remaining quantity (check items). The DMI chart, DMI/NPK block, summary and feed cost read the store directly, not the rendered order.

## 3. Target behavior

### 3.1 One shared comparator, newest first

Add a small pure helper, e.g. `compareFeedHistoryNewestFirst(a, b)` in `src/features/events/feed-history-order.js` (name is Build's choice), used by both lists:

1. `rowInstant(b.date, b.time)` vs `rowInstant(a.date, a.time)` (descending). A missing/blank time counts as noon (`untimedClock()`), the same rule the feed calcs use.
2. Tie: `(b.createdAt || '')` vs `(a.createdAt || '')` descending.
3. Tie: `String(b.id)` vs `String(a.id)` descending.

For check rows, `a`/`b` are the parent checks. Rows of the same check (same parent id) compare equal on all three keys and keep their existing relative order (stable sort), so a check's item rows stay together.

Legacy fallback: keep `date || checkDate || createdAt` only if `date` can be absent on old local rows; otherwise use `date`.

### 3.2 Latest 3 by default, with a toggle

- **Feed Entries:** collapsed shows the first 3 rows of the newest-first list. N = number of displayed entry rows.
- **Feed Checks:** collapsed shows every row belonging to the **3 newest checks** (a check with several feed lines stays whole). N = number of distinct checks that have at least one displayed row.
- Toggle sits directly **below the list**, before the inline feed form / "Move feed out" (entries) and before the "Feed check" button (checks).
- Collapsed label: **"▾ Show all N feed entries"** / **"▾ Show all N feed checks"** (N = total). Expanded label: **"▴ Show latest 3"**. The chevron is a separate `aria-hidden="true"` span next to the text; state is carried by text + chevron direction, never color alone.
- `<button type="button">`, `aria-expanded="false|true"`, `aria-controls` = id of that list container (give each list container a stable id, e.g. `detail-feed-entries-list`, `detail-feed-checks-list`). Min height 44px touch target, visible `:focus-visible` outline (reuse the `.milk-paddock__more:focus-visible` style idea, `main.css:5675`). Style `btn btn-outline btn-sm` or a text button; must not rely on color.
- Toggle hidden when N ≤ 3 (including 0 and 1). With 0 entries the existing "No feed delivered." hint stays; with 0 checks the existing "No feed checks recorded." hint stays.
- Each list toggles independently.
- **Expanded state:** held in module state on the detail sheet, keyed by event id and list, **not persisted** (no localStorage). It survives the section re-renders triggered by store subscriptions (`detail.js:155-167`) and resets to collapsed when the Event Detail sheet is opened again. No existing pattern persists disclosure state.
- After adding, editing or deleting an entry or check, the list re-renders with the same expanded/collapsed state, and the record appears at its chronological place (a new record dated now appears on top). If a delete drops N to 3 or fewer, the toggle disappears and all rows show.
- Keyboard focus stays on the toggle after it is pressed (re-render must restore focus to the toggle button).
- Closed events: the same rules apply if Event Detail is ever shown for a closed event.

### 3.3 Calculations untouched

No change to `src/calcs/`, pool replay (`compareFeedRecords`, `src/calcs/feed-pools.js`), DMI, cost or "latest check" selection (`dashboard/index.js:341-347`). Display order only. Neither list computes anything from row position, so reversing the display cannot change a number.

## 4. Files to touch

- `src/features/events/detail.js`: `renderFeedEntries` (`:793-795`, list `:821-903`), `renderFeedChecks` (`:943-949`, rows `:953-975`), sheet open/close to reset toggle state.
- New `src/features/events/feed-history-order.js` (shared comparator).
- `src/i18n/locales/en.json`, under `event`:
  - `feedEntriesShowAll`: "Show all {n} feed entries"
  - `feedChecksShowAll`: "Show all {n} feed checks"
  - `feedHistoryShowLatest`: "Show latest 3"
- `src/styles/main.css`: `.feed-history-toggle` (min-height 44px, focus outline).
- Tests (below). Docs (below).

## 5. Tests and evidence

**Unit (comparator):**
- Different days, newest first.
- Same day, different times, newest first.
- Same day: untimed record sorts as 12:00 (after 13:00, before 11:00).
- Same date+time: newer `createdAt` first; same `createdAt`: higher `id` first.
- Check item rows of one check stay adjacent and keep their order.
- Input array not mutated.

**UI (mounted Event Detail, jsdom):**
- Entries: 0 (hint, no toggle), 1, 3 (no toggle), 4 and 6 (3 shown, toggle "Show all 4/6 feed entries", `aria-expanded="false"`); click expands all, label "Show latest 3", `aria-expanded="true"`; click again collapses. `aria-controls` points at the list id; `type="button"`.
- Checks: same for 0/1/3/4+ checks, including a check with 2+ items counted as one check and shown whole.
- Entries render newest first; checks render newest first.
- Toggling entries does not change checks state and vice versa.
- Add an entry while expanded: still expanded, new entry on top. Delete down to 3: toggle gone.
- Reopen the sheet: collapsed again.
- Existing tests that read `detail-feed-entries` rows (`tests/unit/features/feed/feed-entries-row-display.test.js`, `tests/unit/oi-0228-no-internal-ids.test.js`, `tests/unit/manual-feed-pools.test.js`) still pass; update only if they depend on oldest-first order.
- Run full suite in **UTC** and **America/New_York**.
- Fixtures use placeholder emails only (`@example.com`).

**Playwright evidence (desktop 1280x800 and mobile 390x844, light and dark):** an active event with ≥5 feed entries and ≥5 feed checks: both lists collapsed (latest 3, newest on top), entries expanded, checks expanded, and both collapsed again. `maxHorizontalOverflowPx: 0`, no console errors. Toggle measured ≥44px tall.

## 6. Docs

Bundle in the same PR:
- `PROJECT_CHANGELOG.md`: entry for this change.
- `PROJECT_STATUS.md`: note the change.
- `src/data/release-notes.js`: add a farmer-facing "What's new" highlight (repo pattern applies), e.g. "On an event, Feed Entries and Feed Checks now both show the newest first, and show only the latest 3 until you tap Show all."
- This brief lands at `session_briefs/EVENT_FEED_HISTORY_NEWEST_FIRST_2026-12-28.md`.

PR body `## Docs` line: `Docs: session_briefs/EVENT_FEED_HISTORY_NEWEST_FIRST_2026-12-28.md (bundled PROJECT_CHANGELOG.md, PROJECT_STATUS.md, What's new)`.

## 7. Design defaults taken

1. Only the Event Detail sheet's two lists change; every other surface either has no history list or is a summary/diagnostic (table in §2.1).
2. Missing time sorts as noon, matching the calc rule `DEFAULT_UNTIMED_TIME`, instead of the lists' current 00:00 / '' rules.
3. Tie-breakers: `createdAt` desc, then `id` desc.
4. "Latest 3" for Feed Checks counts checks, not item rows, so one check's feed lines are never split.
5. Toggle labels use the exact wording given, with a chevron glyph in an `aria-hidden` span.
6. Expanded state is per sheet opening, in memory only, not persisted.
7. Toggle goes directly below each list, above the add/check buttons.
8. Displayed time text on rows is unchanged (entries still show 00:00 when no time was recorded).
9. Dev Mode audit tables stay oldest-first.

## 8. Open product questions

None.
