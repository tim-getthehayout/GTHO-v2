# Event Feed Checks collapse: show the latest 3 rows

**Status:** LOCKED (ready for build). Design, Monday Dec 28, 2026 (Orchestrator `ask-epyk3b` on Tim `t2767u`). Queued ahead of the preg-check print fix.
**Source:** Tim `t2767u` (Mon Dec 28, 2026, 5:24 PM ET), relayed by Orchestrator (`ask-epyk3b`): "for some reason feed checks is showing 7 entries, when you unroll them it says 'only show latest 3' to roll it back up, but then shows 7 when rolled up". Tim at 5:26 PM ET: "feed entries is fine. seems to be only feed checks".
**Inspected:** read-only checkout `/workspace/gtho-test/sha-db0f7e8741f1`, `git rev-parse HEAD` = `db0f7e8741f1e9b492515240453fd6595129c45d` (PR #832, live stamp `b2026-12-28.2221-db0f7e8`). `RELEASED_SCHEMA_VERSION = 79`.
**Original brief:** `session_briefs/EVENT_FEED_HISTORY_NEWEST_FIRST_2026-12-28.md` (sha256 `f1a3e50b…9b2cda`). This brief changes one of its Design defaults (see §4).
**Branch:** `fix/event-feed-checks-collapse-rows`, cut from `main` @ `db0f7e87`.
**Scope:** 100% client-only, Event Detail sheet, **Feed Checks card only**. No SQL, no migration, no `supabase/` change, no `src/calcs/` change, no connector change, no edge redeploy. Schema stays 79. Feed Entries is not changed.
**Decisions for Tim:** none (see §8).

## 1. Symptom

On an event whose feed checks have several feed lines each, the Feed Checks card shows more than 3 rows while collapsed. The toggle works: it flips between "▾ Show all N feed checks" and "▴ Show latest 3", and `aria-expanded` follows. But collapsing again still leaves more than 3 rows on screen. Feed Entries collapses to 3 correctly.

## 2. Cause (verified in code and reproduced)

Feed Checks renders **one row per (check × item)**, i.e. one row per feed line read in a check (`src/features/events/detail.js:1023-1024`). The collapsed limit, however, is applied to **checks**, not to rows:

- `detail.js:1028-1034` builds `orderedCheckIds`, the distinct parent checks, newest first.
- `detail.js:1036-1038` keeps only `orderedCheckIds.slice(0, FEED_HISTORY_PREVIEW)` (3) while collapsed.
- `detail.js:1039` keeps **every** item row of those 3 checks.
- `detail.js:1073` passes `orderedCheckIds.length` (checks) as the toggle's `total`, and `detail.js:107` hides the toggle when that total is 3 or fewer.

So when the 3 newest checks together have more than 3 item rows, the collapsed list shows all of those rows. The toggle state and label are correct; the slice is just counted in the wrong unit for what the user sees. This is exactly what the original brief asked for: §3.2 said "collapsed shows every row belonging to the **3 newest checks** (a check with several feed lines stays whole)", and §7 default 4 said "'Latest 3' for Feed Checks counts checks, not item rows". Tim counts the rows he sees.

Not the cause: stale state, a different container, or CSS. The toggle re-renders `ctx.sections.feedChecks` through `renderFeedChecks` (`detail.js:94-99`), the rows are created from `visiblePairs` only, and the visible DOM count equals the DOM count.

### 2.1 Reproduction evidence

Fixture A: 7 checks, 1 item each (7 rows). Fixture B: 7 checks, 11 item rows; the 3 newest checks have 3, 2 and 2 items (7 rows). Both fixtures also have 7 feed entries.

jsdom, mounted Event Detail (`tests/unit/events/feed-history-detail.test.js` helpers, scratch copy, removed afterwards):

| Fixture | Initial (collapsed) | Expanded | Collapsed again |
|---|---|---|---|
| A checks | 3 rows, 3 checks, "▾ Show all 7 feed checks" | 7 rows, 7 checks | 3 rows, 3 checks |
| B checks | **7 rows**, 3 checks, "▾ Show all 7 feed checks" | 11 rows, 7 checks | **7 rows**, 3 checks |
| Entries (7) | 3 rows | 7 rows | 3 rows |

Browser (Playwright + Chrome, Vite dev server from `db0f7e87` with the mock Supabase URL, seeded local farm, desktop 1280×800), counting **visible** rows:

| Fixture | Initial (collapsed) | Expanded | Collapsed again |
|---|---|---|---|
| A checks | 3 visible rows | 7 | 3 |
| B checks | **7 visible rows** (3 distinct checks), "▾ Show all 7 feed checks [false]" | 11 visible rows (7 checks), "▴ Show latest 3 [true]" | **7 visible rows**, "▾ Show all 7 feed checks [false]" |
| Entries (7) | 3 visible | 7 | 3 |

Screenshots: `/workspace/gd217-feed-collapse/multi-1-collapsed.png`, `multi-2-checks-expanded.png`, `multi-3-checks-collapsed-again.png`. The collapsed screenshots show 7 Feed Checks rows (May 7 ×3, May 6 ×2, May 5 ×2) above "▾ Show all 7 feed checks", which matches Tim's description. No page errors.

**Feed Entries is not affected.** It renders one row per entry and slices rows (`detail.js:865`, loop `:896`). Both fixtures show 3 / 7 / 3, and Tim confirmed it at 5:26 PM ET.

## 3. Why the #832 tests and the Design review missed it

1. **The tests encoded the check-count rule.** `tests/unit/events/feed-history-detail.test.js:277` "counts a multi-item check once, shows it whole, and toggles the rest" asserts the collapsed rows at `:290-295` as 4 rows for the 3 newest checks (the newest multi-item check's 2 rows plus 2 more checks), and after collapsing again asserts `expect(checkRows()).toHaveLength(4)` at `:308`. A collapsed list with more than 3 rows was asserted as correct.
2. **The Playwright evidence counted checks, not rows.** `/workspace/gtho-evidence/event-feed-newest-first/event-feed-newest-first-evidence/report.json` records "collapsed checks show 3 distinct checks (got 3)" and "newest check with 2 items shown whole (rows 4)" for desktop and mobile, light and dark. Its measurements show `checkRows` 4 with 3 distinct checks in the collapsed and reopened states. The screenshot `02-collapsed-checks-desktop-light.png` shows those 4 rows. The "both collapsed again" assertion checked the labels, not the row count.
3. **The Design review checked against the brief, and the brief had the wrong unit.** `/workspace/gtho-reviews/pr-832-db0f7e87.md` says "The latest 3 counts distinct checks, and a multi-line check stays whole." The review confirmed the code matched the brief; it did not check the collapsed **visible row count** against Tim's words "show the latest 3".
4. Fixtures with one item per check (the common case in tests) hide the difference, because there checks and rows are the same count.

## 4. Fix behavior (Feed Checks only)

This replaces original brief §3.2's checks rule and §7 default 4.

1. **Collapsed shows the latest 3 displayed rows** of the Feed Checks list, in the existing newest-first order (`compareFeedHistoryNewestFirst` on the parent check, rows of one check keeping their current relative order). Take the first 3 rows of the sorted row list.
2. **A check may be split at the fold.** If the 3rd visible row is part of a check with more lines, the rest of that check's lines appear after "Show all", directly below, in their normal order. Nothing is reordered or dropped when expanded.
3. **Expanded** shows every displayed row, as today.
4. **Toggle visibility:** show the Feed Checks toggle when the list has **more than 3 displayed rows**. Hide it when there are 3 or fewer displayed rows. (Rows ≤ 3 always means checks ≤ 3, so the existing "3 or fewer checks: no toggle" cases are unchanged.) A list with 3 or fewer checks but more than 3 rows now gets the toggle.
5. **Toggle label N is unchanged:** N = number of distinct checks that have at least one displayed row ("▾ Show all N feed checks"). Expanded label stays "▴ Show latest 3". Chevron, `aria-expanded`, `aria-controls`, 44px target, focus behavior, placement, independent toggles, in-memory state and reset on reopening the sheet are all unchanged.
6. Newest-first order, displayed time text, edit buttons, empty hint, and closed-event behavior are unchanged.
7. **Feed Entries:** no change.

## 5. Files to touch

- `src/features/events/detail.js`: `renderFeedChecks` (`:1028-1039`) collapsed slice by rows; toggle `total` for visibility (`:1071-1078`, `:107`) based on displayed row count, while the label N stays the distinct check count.
- `tests/unit/events/feed-history-detail.test.js`: update the multi-item test (`:277-310`) to the row rule and add the regression tests in §6.
- Docs in §7.

## 6. Tests and evidence

**Required regression tests (mounted Event Detail, jsdom), asserting visible DOM row counts, not labels:**

1. **Feed Checks, 7 checks with 1 item each (7 rows):** collapsed `detail-feed-check-row` count is exactly 3; click toggle, count is 7; click again, count is exactly 3.
2. **Feed Checks, 7 checks with multi-line checks (Tim's case):** 7 checks, 11 item rows, the 3 newest checks having 3, 2 and 2 items. Collapsed row count is exactly 3 (all from the newest rows, newest first); expanded row count is 11; collapsed again is exactly 3.
3. **Feed Checks, split at the fold:** newest check has 2 items, second newest has 2 items. Collapsed shows 3 rows: both rows of the newest check and the first row of the second newest check. Expanded shows all rows in the original order.
4. **Feed Checks, 3 or fewer checks but more than 3 rows:** e.g. 2 checks with 2 items each. The toggle is shown, collapsed shows 3 rows, expanded shows 4, collapsed again shows 3. Label reads "▾ Show all 2 feed checks".
5. **Feed Checks, 3 or fewer rows:** no toggle, all rows shown (existing behavior).
6. **Feed Entries guard (unchanged behavior, confirmed working):** 7 entries: collapsed `detail-feed-entry-row` count is exactly 3; expanded is 7; collapsed again is exactly 3.
7. Existing checks tests that assert collapsed multi-item rows (`:290-295`, `:308`) are updated to the row rule. Order, independence, reopen, focus and closed-event tests still pass.
8. Count rows with `document.querySelectorAll('[data-testid="detail-feed-check-row"]')` / `'detail-feed-entry-row'`. Label and `aria-expanded` assertions may be added but do not replace the row counts.
9. Full suite in **UTC** and **America/New_York**. Placeholder emails only.

**Rule 6 (turn repeat catches into CI):** tests 1, 2 and 6 live in the unit suite that CI runs, so a collapsed Feed Checks or Feed Entries list with more than 3 visible rows fails the build. Review rule going forward: for any "latest N" list, assert the visible row count in the collapsed state, including after collapsing again, and use a fixture where the counted unit (checks) and the displayed unit (rows) differ.

**Playwright evidence (desktop 1280×800 and mobile 390×844, light and dark):** fixture B (7 checks, 11 rows, newest 3 checks = 7 rows) plus 7 entries. Record visible Feed Checks row counts collapsed / expanded / collapsed again = 3 / 11 / 3, and Feed Entries 3 / 7 / 3. `maxHorizontalOverflowPx: 0`, no console errors.

## 7. Docs

Bundle in the same PR:
- `PROJECT_CHANGELOG.md`: entry for this fix (collapsed Feed Checks now shows the latest 3 rows).
- `PROJECT_STATUS.md`: note the fix.
- `src/data/release-notes.js`: only if the repo pattern calls for a What's new line for a fix.
- This brief lands at `session_briefs/EVENT_FEED_COLLAPSE_FIX_2026-12-28.md`.

PR body `## Docs` line: `Docs: session_briefs/EVENT_FEED_COLLAPSE_FIX_2026-12-28.md (bundled PROJECT_CHANGELOG.md, PROJECT_STATUS.md)`.

## 8. Open product questions

None. Tim asked for the latest 3 and counts the rows on screen ("showing 7 entries"), so the collapsed Feed Checks list is capped at 3 rows. The earlier "keep a multi-line check whole" rule was a Design default, not Tim's request, and it is what produced the 7 rows.
