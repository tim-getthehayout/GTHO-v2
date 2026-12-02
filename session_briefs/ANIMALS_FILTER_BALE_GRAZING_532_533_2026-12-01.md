# #532 Animals group filter cue and #533 Bale-grazing tracking

**Status:** **LOCKED** by Tim, 2026-12-01 2:11 PM ET, on Orchestrator card **t1824s7244** (requests t1823u). Issues: https://git.sarnford.com/Homelab/GTHO-v2/issues/532 and https://git.sarnford.com/Homelab/GTHO-v2/issues/533.

Tim's picks, exact wording:
- Animals screen group filter: "Ck1+Sl1: checkbox plus a Showing line with Clear"
- Label: "Lb1: rename to 100% stored feed (bale grazing)"
- Tracking: "Tr3: both" (map layer + Locations column/filter)
- #526 candidates: "Mg0: leave as locked"
- Queue: "Both after #526, ahead of Batch 4"

**Amendment, 2026-12-02 (PROPOSED until Tim confirms; Tim card t1871s7479, 7:18 AM ET, verbatim):** "A, but also include NPK stats for all bale grazing events. That is the "why" behind bale grazing is to iprove a paddock." **A** = build #533 as locked (Lb1 + Tr3 + Mg0), with mixed-day hay left out of the per-acre figure. **New scope = Part D** (§3): NPK for bale-grazing events and paddocks, reusing the #459 / #462 rates and display. Parts A to C are unchanged: Build's tips (`feat/533-bale-grazing` bd68820, `feat/533c-bale-map` ffcce1f) stay valid; Part D is additive and goes in its own stacked PR after C.

**Queue.** After #526, ahead of Batch 4 (#388, #487, #437, #453). Order: **#526, then #532, then #533.** Orchestrator owns #441 and updates the queue. #526 (PR #534) landed on `main` at `0da73cb`, so #533's map layer (Part C) is unblocked once #532 and Parts A and B are done; Part C builds on the #526 picker, range and legend already on `main`.

**Docs:** #532 UX §15.0 (Group filter cue). #533 UX §19.10 (Bale days column and List filter), UX §23.8 (Map Bale-grazed layer, a subsection of the §23 Map Screen), CALC §4.13 (MAP-2, the second Map-domain formula; **MAP-3** the third, Part D NPK), UX §17.15 (event detail Bale-grazing NPK block, Part D), Design System §1.1 (purple usage). #526 is unchanged (MAP-1, `session_briefs/MAP_HEAT_526_2026-12-01.md`). **No schema, no migration, no RLS** (D0 standing) on either issue; both are compute-on-read or UI only. CP-55/CP-56: none.

**Base:** `origin/main` `0da73cb` (restacked from `70a5298`, after #526 landed; first tip `0b689fe`).

## 1. Conventions chosen (not new product behaviour)

Each is the existing convention; Tim can overrule any of them.

| Detail | Choice | Source |
|---|---|---|
| Clear in the Showing line | Same as tapping the All tile: empties groups and Culls, runs `pruneChildFilters()`, leaves search alone | `animals/index.js` All tile handler |
| Does Showing mention species, class, status, Missing weight? | No. Groups and Culls only; the other chips already show their active state | #532 is about the group tiles; `pruneChildFilters` only prunes children, it does not own them |
| Checkbox accent | App green, no new colour | existing checkbox accent pattern (`no-pasture.js` uses an accent token) |
| Bale-grazed day | Farm-local day with an open `no_pasture` paddock window; open inclusive, close exclusive | Tim's definition in the ask; `openPaddockWindowsOnDate` |
| Never present | 0, not "—", for an eligible paddock only | OI-0246 Z1 |
| Ineligible (crop, confinement, storage, archived) | MAP-2 `eligible: false`, `baleDays: null`; sort after eligible rows both directions; the pill excludes them; no new UI (the List shows those types as legacy cards with no metric block, so "—" exists only at the data and formatter level) | `isManagementLocation`; `sort-rows.js` unknown-last |
| Overlapping flagged events on one paddock-day | One paddock-day is in exactly one of `hayDays` or `hayLeftOutDays`; unknown wins; `baleDays = hayDays + hayLeftOutDays` | Unknown never 0 |
| Locations column window | The Locations metric window (W1 season, farm default, remembered per device) | every other Locations metric column |
| Map layer window | The shared map range from #526 (last 12 months, pickable) | MAP-1 / #526 W1 + pick |
| Hay attribution | The existing F1 / Al1 / Sp-f / Mx-a allocation; flagged-only days; mixed days and unknown left out, never 0; `baleDays` 0 gives `hayDmKg` 0 and `hayDmPerHa` null; `baleDays > 0` with no known hay day gives both null | `f1-close-allocation.js` (Mt1, Mx1, OI-0258, OI-0260) |
| Eligibility | X1: land with `land_use` pasture or `mixed_use`; unset counts as pasture | `isManagementLocation` |
| List filter state | Session memory, AND with type, farm and search; not persisted; ignored by the Period totals strip | `calendar-grid.js` `listLandUseFilter`; #465 Ls1 |
| Calendar toolbar | Unchanged (filters are List-only) | OI-0246 Cb / La |
| Sort | New `baleDays` key, high first on first tap, unknown/none last both ways | `sort-rows.js` |
| Map layer colour | Purple (`#534AB7` fill, `#3C3489` outline, 0.75 fill opacity like the other heat layers); every other paddock outline only | DS §1.1 palette; tan is stored feed and the MAP-1 top 10, green is pasture heat |
| Picker value | New stored layer value `bale_fed`; existing `bale` (top 10) is not renamed | #526 `heat-state.js` `MAP_LAYERS` |
| NPK basis (Part D) | Manure NPK-1 per group-day on the paddock's bale-grazed days (Locations area share incl. Mx1, class rates #459 / OI-0279) plus leftover-hay NPK (R1) from the bale events' close readings. Hay DM × hay % is not added (eaten hay is already manure, uneaten is already leftover) | `location-metrics.js` Ns+R1+Kc; CALC NPK-1 |
| NPK units and label (Part D) | Elemental, farm units (kg or lb; kg/ha or lb/ac), "(elemental)" label, P₂O₅ / K₂O hover | #462; OI-0278 `formatMeasure` / `formatPerArea` family `npk` |
| Mixed days (Part D) | Manure counts by area share (feed does not change manure); mixed-day hay stays out of MAP-2 per-acre | Mx1; Tim "A" |
| Unknown NPK (Part D) | Known slices sum, "(partial)" when some groups lack weights, "—" only when none known; skipped leftover hay adds 0 with hover note | OI-0249 Zp, OI-0276 |
| Dollar value (Part D) | Event view only, NPK-2 with the same latest-price lookup as `detail-npk-line` | `events/detail.js` |

**Nothing needs Tim.** One existing question stays open and is not decided here: whether hay on a *mixed* event day (flagged window open beside a grazing window) should be attributed to the flagged paddock. That is the `always` option from the OI-0260 event-chart work. Until Tim rules, MAP-2 leaves such days out of hay (the bale-grazed day still counts) and the popup says how many days the hay figure covers.

## 2. #532: Animals group filter cue (Ck1 + Sl1)

Goal: Tim finds it hard to tell which group tiles are on as filters. Add a visible checkbox on each tile and a "Showing" summary line. UI only.

**Today (main `70a5298`):** `src/features/animals/index.js` `buildLiveGroupFilterCard(g)` toggles `selectedGroupIds` on tile tap and sets `cullsSelected = false`. The All tile (`animals-filter-all`) clears both. The Culls tile (`animals-chip-culls`) toggles `cullsSelected` and clears the groups when turned on. The only cue is `groups-grid-tile--selected active`. Edit / Split / Weights / Cull buttons sit inside the live-group tile in a `stopPropagation` row. `pruneChildFilters()` runs after every parent change.

**Build:**
1. **Checkbox at the start of every tile** (live groups, Culls, All): a real `<input type="checkbox">` before the name.
   - Test ids: `group-tile-check-{groupId}`, `animals-chip-culls-check`, `animals-filter-all-check`.
   - `checked`: group = `selectedGroupIds.has(g.id)`; Culls = `cullsSelected`; All = `!cullsSelected && selectedGroupIds.size === 0`.
   - One toggle per tap, from either the checkbox or the tile body. Make the checkbox and the tile share one handler per tile, and avoid a double toggle from event bubbling. Tapping a ticked All leaves it ticked (call `preventDefault` on the checkbox click for All, or re-render so the state resyncs).
   - Edit / Split / Weights / Cull buttons still do not toggle.
   - Accessible names (i18n, `src/i18n/locales/en.json`, no hard-coded strings except the existing `|| 'fallback'` pattern): `animal.groupFilterCheck` = "Filter by {name}" for groups, "Filter by Culls" for Culls, "Show all animals" for All.
   - Focus: `renderAll()` rebuilds the tiles. After a toggle, restore focus to the checkbox with the same test id so keyboard users keep their place. Only do this when the toggle came from a keyboard or the checkbox had focus.
   - Style: `accentColor` = the app green token, 18px like the existing `no-pasture` checkbox, placed so the tile's 3px colour stripe, name, badge and stats read as before. Keep `theme-contrast` passing.
2. **"Showing" line** directly above the animals list (below the groups section), rendered by `renderAll()`.
   - Test id `animals-showing-line`, `role="status"`. Absent from the DOM when no group and no Culls filter is on.
   - Text: `Showing: {names}` with live group names in tile order joined by ", ", or `Showing: Culls`. i18n `animal.filterShowing` = "Showing:". Names are rendered as text nodes (no `innerHTML`).
   - **Clear** button, `animals-showing-clear`, i18n `animal.filterShowingClear` = "Clear". Clear = `selectedGroupIds = new Set(); cullsSelected = false; pruneChildFilters(); renderAll();`. Search is untouched.
   - At render time drop any id in `selectedGroupIds` that has no live (non-archived) group, so the checkboxes, the Showing line and the list always agree.
3. Reset, the search box, and the species / class / status / Missing weight rows are unchanged.

**Acceptance (#532):**
- Every live group tile, the Culls tile (when it exists) and the All tile shows a real checkbox. Group and Culls checkboxes are ticked iff that tile is in the filter; All is ticked iff nothing is filtered.
- Tap on the checkbox or the tile body toggles once. Culls and groups stay mutually exclusive as today. Edit / Split / Weights / Cull do not toggle.
- The Showing line appears only with a group or Culls filter, names them in tile order, and Clear returns to All (All ticks, line disappears), leaving search alone and dropping species / class / status children only as `pruneChildFilters()` already does.
- The checkbox has an accessible name, works with Space, and focus survives the re-render.
- No schema, migration, RLS, calc change. CP-55/CP-56 none.

**Tests (#532):** extend `tests/unit/animals/animals-multi-filters.test.js` or add `tests/unit/animals/animals-group-filter-cue-532.test.js`: checkbox present and `checked` state for all three tile kinds; one toggle on checkbox click and on tile click; button clicks do not toggle; Culls ↔ group exclusivity; Showing line absent on All, text for one group, two groups, Culls; Clear behaviour including that search and a still-valid species chip survive and an invalid child chip is pruned; archived or deleted selected group id is dropped; accessible name; focus restored. Existing tests that touch the tiles must keep passing: `animals-area-ui-rework`, `animals-multi-filters`, `animals-preg-check-filter`, `composite-card-place`, `missing-weight-indicator`, `manual-stillborn`, `theme-contrast`.

## 3. #533: Bale-grazing tracking (Lb1 + Tr3)

Goal: Tim uses the 100% stored feed flag to mark bale-grazing events and wants them tracked. The flag exists and is live (OI-0256, PR #138: `event_paddock_windows.no_pasture`, checkbox on Create event, Place wizard, Move wizard, Sub-move and Edit paddock window; calendar tan paint, Mt1 known Pasture 0, Mx1). Nothing lists or summarizes flagged windows today. #533 renames the label and adds a column, a filter, a map layer and (Part D, 2026-12-02) NPK for bale-grazing events and paddocks.

**Build order.** Four parts. A, B and C as below (already built, Build tips above, held for this re-lock); **Part D (NPK) is a stacked PR after C** that adds a calc module, a popup line, a hover, a List summary line and an event-detail block, and touches no Part A to C behaviour:
- **Part A, Lb1 label rename.** No dependency. Can ship with #532 or alone.
- **Part B, MAP-2 + Locations column + List filter.** No dependency on the map work. Registers MAP-2 and exposes `baleDays` for the Locations window.
- **Part C, map Bale-grazed layer.** Builds on the #526 picker, range, legend and heat-layer plumbing, which are now on `main` (`0da73cb`). It adds a fourth option to that picker. Build it after #532 and Parts A and B.

### Part A: label (Lb1)
Rename to exactly **`100% stored feed (bale grazing)`** (lowercase "stored feed").
- `src/i18n/locales/en.json` **`event.storedFeedOnly`** (currently "100% Stored Feed"; the only locale file). The real key is `event.storedFeedOnly`. The OI-0256 code looked up `observations.storedFeedOnly`, which does not exist, so the inline fallback string was what showed. Point the lookup at `event.storedFeedOnly` with the new text, and keep the fallback string in step.
- The inline fallback string in `src/features/events/no-pasture.js` `renderStoredFeedOnlyCheckbox` (`'100% Stored Feed'`), and the doc comments that name it.
- No other UI text carries the label: the calendar legend swatch "Hay / stored feed", the past-event detail sheet and the past-block paint have none and stay.
- **Test that asserts it:** `tests/unit/oi-0256-stored-feed-restore.test.js` line ~49, `expect(container.textContent).toMatch(/100% Stored Feed|storedFeedOnly/)`, will fail after the rename. Update it to the new label (for example `/100% stored feed \(bale grazing\)/`). No other test asserts the text.

### Part B: MAP-2, Locations column and List filter
- **Calc.** MAP-2 in `V2_CALCULATION_SPEC.md` §4.13: `eligible`, `baleDays`, `hayDays`, `hayLeftOutDays`, `hayDmKg`, `hayDmPerHa`, `areaHectares`, `feedCheckNeeded`. New module (suggested `src/calcs/bale-grazed.js`), `registerCalc('MAP-2', …)`, imported from `src/main.js`. It wraps the existing helpers named in MAP-2 (§4.13) and must not reimplement hay allocation. Add a `DOCS_MAP.md` row for the new module in the same PR.
- **Locations column "Bale days"** (UX §19.10): one more metric at the end of line 2, Calendar and List; value from `baleDays` for the Locations metric window; an eligible paddock with none shows "0". Ineligible locations (crop, confinement, storage, archived) have `eligible: false` and `baleDays: null`: they sort after every eligible row in both directions (as unknown already does in `sort-rows.js`) and the formatter returns "—" for them. **No new UI is added for this.** In today's List those types render as legacy cards with no metric block and archived rows are not shown, so the "—" exists only at the data and formatter level. Add `baleDays` to `metricCols`, `SORT_KEYS` and the collapsed-tab sort note. Keep the Metrics block uniform width (Wu / #464) and the phone layout.
- **List filter "Bale-grazed"** (UX §19.10): toggle pill `loc-mgmt-list-filter-bale` with `aria-pressed`; eligible rows with `baleDays > 0` in the current window (ineligible rows excluded); AND with the other List filters; session memory only; Period totals strip ignores it; List only. Empty result message "No bale-grazed locations in this window." for the pasture / mixed-use list.
- Do not change `computeLocationMetrics` results. If `baleDays` is surfaced through the metric row, add it as a new additive field and leave every existing field alone (Mg0).

### Part C: map Bale-grazed layer (after #526)
Spec: UX §23.8 (a subsection of the §23 Map Screen; §23.1 to §23.7 are #526 and unchanged).
- Fourth option **Bale-grazed** in the #526 L1 picker, stored value `bale_fed` (`gtho_v2_map_layer`). `bale` (top 10) keeps its meaning.
- Window = the #526 shared range. Compute MAP-2 over it for the eligible, non-archived paddocks the map draws, cached the way #526 caches MAP-1.
- Paddocks with `baleDays > 0`: fill `#534AB7`, outline `#3C3489`, fill opacity as the #526 heat layers (0.75). Everything else outline only (`#9C9A94`, no fill). Name labels as Normal. Legend: purple "Bale-grazed in this window", outline "None in this window", caption "Where bales were fed (100% stored feed windows)".
- Popup per UX §23.8: name, acres, "Bale-grazed: N days", "Hay fed: X lb DM/ac | kg DM/ha" ("—" when `hayDmPerHa` is null; "(counted on h of N days)" when partial; "Feed check needed"). Hay line omitted when `baleDays` is 0. Ineligible locations keep the Normal popup. (The NPK line under the hay line is Part D, not Part C.)
- The #526 acceptance "exactly three views" stays true for #526; Part C makes it four.

### Part D: NPK on bale-grazing events and paddocks (Tim t1871s7479; MAP-3)

Why: bale grazing is done to improve the paddock, so each bale-grazed paddock and event shows what N, P and K it received. Everything reuses #459 / #462 and the Locations N / P / K attribution; no new rate, allocation or price. Formula and rules: CALC §4.13 **MAP-3**. Display: UX §19.10 (Bale days hover, List summary line), §23.8 (map popup), §17.15 (event detail block). All compute-on-read: **no schema, migration or RLS** (D0).

- **Calc.** New `src/calcs/bale-npk.js`, `registerCalc('MAP-3', ...)`, imported from `src/main.js`; `computeBaleNpk(location, ctx, { eventId })` and `computeBaleNpkAll(locations, ctx)` like MAP-2. It wraps `baleGrazedDays`, `openPaddockWindowsOnDate`, `acreShareInPool`, `groupPresenceFractionOnDate`, `getLiveWindowHeadCount`, `getLiveWindowAvgWeight`, `groupDayExcretionRates`, `NPK-1` and `residualFeedNpkForLocation`; it must not use different arithmetic from `computeLocationMetrics`. Contracts are listed in CALC MAP-3 (`locationsById` is a `Map`; presence test is `groupPresenceFractionOnDate(...) > 0`). Export-only changes to existing helpers (for example `DEFAULT_EXC`) are allowed; any extraction of the shared per-day loop must leave `computeLocationMetrics` outputs identical (test below). Add the `DOCS_MAP.md` row for the new module in the same PR.
- **What counts.** Manure on the paddock's bale-grazed days plus leftover hay from the bale events' close readings. Hay DM and hay % are never a source. Mixed days count (area share). `baleDays` 0 means no NPK line anywhere.
- **Surfaces (exact text in the UX sections):**
  1. **Map popup** (Part C popup, Bale-grazed layer): one NPK line under the hay line, per-area, "(partial)" / "—" rules; computed on popup open, cached by store version + range + day.
  2. **Locations Bale days cell:** hover sentence only (Calendar and List), only for rows with `baleDays > 0`. No layout change.
  3. **List summary line** `loc-mgmt-bale-summary`: only with the Bale-grazed pill on and rows listed; sums the listed rows' bale days and N / P / K totals.
  4. **Event detail** (`events/detail.js`, in `renderDmiNpk` under `detail-npk-line`): `detail-bale-npk` block, one row per flagged paddock plus a total with the NPK-2 value when two or more paddocks; the event's life as the window.
- **i18n.** Keys named in UX §19.10, §23.8 and §17.15 (`locations.baleDays.npkHover`, `locations.baleSummary`, `locations.baleSummaryNoNpk`, `locations.partial`, `map.baleFed.popupNpk`, `map.baleFed.popupNpkPartial`, `event.baleNpk.*`); `en.json` only. Numbers go through `formatMeasure` / `formatPerArea` (family `npk`); never hand-converted.

**Acceptance (#533):**
- A: the checkbox on all five surfaces reads "100% stored feed (bale grazing)"; no "100% Stored Feed" text remains in `src/`; the oi-0256 test is updated.
- B: `baleDays` is the count of distinct farm-local days in the window with an open `no_pasture` window on the paddock (open inclusive, close exclusive, days after today not counted, two flagged windows the same day count once, a window opened and closed the same day counts none); 0 when none (eligible paddocks only; ineligible locations are `eligible: false` with `baleDays: null`). The Bale days column shows it in Calendar and List for the Locations metric window, sorts high first (ineligible rows after eligible rows in both directions), is URL-addressable as `sortKey=baleDays`, persists per device like the other sorts. The Bale-grazed pill filters to eligible rows with `baleDays > 0`, ANDs with the other List filters, does not persist, does not move the Period totals strip, and the Calendar toolbar is unchanged.
- B hay (MAP-2): each paddock-day is in exactly one of `hayDays` or `hayLeftOutDays`, and `baleDays = hayDays + hayLeftOutDays`. With overlapping flagged events on one paddock-day, unknown wins: if any contributing event's hay is unknown that day (unknown kind, no usable demand, or a mixed day), the whole day goes to `hayLeftOutDays` and none of its hay is added, even from the known contributors; `hayDays` only when every contributor is known (measured, or known none = 0). `hayDmKg` is 0 when `baleDays` is 0 (and `hayDmPerHa` null); null when `baleDays > 0` and `hayDays` is 0 (and `hayDmPerHa` null, shown "—"); otherwise the sum. `hayDmPerHa` is null (never 0) when there is no known hay day or no area. A known contributor's share of its event's day hay is the paddock's effective-area share among that event's open flagged windows.
- C: with #526 on `main`, the picker has Bale-grazed as a fourth option; the layer uses the shared range; purple fill only where `baleDays > 0`; popup as specified; imperial and metric both work; MAP-1, the green heat and the tan top 10 are visually and numerically unchanged.
- D (NPK): MAP-3 returns, for an eligible paddock with `baleDays > 0`, N / P / K = manure NPK on exactly the MAP-2 counted days plus leftover-hay NPK, elemental kg canonical, per-hectare null (never 0) with no area; `baleDays` 0 gives 0 / null and every surface omits the NPK line; a day not flagged adds nothing; the same paddock-day with an unflagged event adds nothing; mixed days count by area share; unknown-weight slices give "(partial)" and none-known gives null "—"; hay DM and hay % never enter the figures. The map popup, the Bale days hover, the List summary line and the event detail block show the figures in the farm's unit with "(elemental)" and the P₂O₅ / K₂O hover where specified. The summary line shows only with the pill on and rows listed and follows the other List filters; the Period totals strip does not move; the Metrics block width is unchanged. MAP-1, MAP-2 and `computeLocationMetrics` outputs are unchanged.
- No migration, no schema change, no RLS, no force-push, no `--no-verify`. CP-55/CP-56 none.

**Tests (#533):**
- Part A: update `oi-0256-stored-feed-restore.test.js`; add an assertion that `en.json` `event.storedFeedOnly` equals the new label and that all five checkbox hosts render it.
- Part B, `tests/unit/` for MAP-2: single flagged window; two flagged windows same day (one day); window clipped to the metric window and to today; open window (no `date_closed`) counts through today; same-day open/close counts none; never flagged = 0 on an eligible paddock; confinement, crop, storage and archived return `eligible: false` and `baleDays: null` (X1), unset `land_use` counted as pasture, `mixed_use` counted; hay measured on a flagged-only day split by effective-area share across two flagged paddocks; known none = 0; unknown span left out and not 0; mixed day left out with `hayLeftOutDays`; two overlapping flagged events on one paddock-day, one known and one unknown: the day is in `hayLeftOutDays` only, none of its hay is added, and `baleDays = hayDays + hayLeftOutDays`; `baleDays` 0 gives `hayDmKg` 0 and `hayDmPerHa` null; `baleDays > 0` with `hayDays` 0 gives both null; no area → `hayDmPerHa` null; `feedCheckNeeded`; MAP-1 / `computeLocationMetrics` outputs identical before and after on a fixture that has flagged windows. Sort: `baleDays` high first, ineligible (null) rows last in both directions. Filter: pill on/off (ineligible rows excluded), AND with type and search, strip unchanged.
- Part C: a thin render or style test (the way #526's map tests do): the fourth picker option and stored value; style function returns purple for `baleDays > 0` and outline-only otherwise; popup lines including partial hay and "—".
- Part D, `tests/unit/` for MAP-3 (fixture `tests/fixtures/bale-grazed-533.js` extended, not replaced):
  - Invariant 1: a paddock whose open days in the window are all flagged, no close readings: MAP-3 N / P / K equals `computeLocationMetrics` `nKg / pKg / kKg` (assert all three, imperial and metric display).
  - Invariant 2: a paddock with flagged and unflagged days: MAP-3 manure is below the Locations value and equals the sum of the flagged days' slices.
  - Invariant 3: two flagged events on one paddock: the `eventId` results sum to the unfiltered result; an unflagged event on the same paddock adds nothing.
  - Mixed day (flagged window beside a grazing window of the same event): counted by area share, and `hayLeftOutDays` still counts it for hay.
  - Class rates from the member mix (OI-0279) and the `DEFAULT_EXCRETION_RATES` fallback (#459); partial days (TIM-3 fraction) on the open and close day.
  - Zp: one known and one unknown-weight group gives known sum and `npkPartial`; none known and one unknown gives null; no group present gives 0.
  - Leftover hay: close reading on a flagged paddock adds R1 NPK; a reading with no % or no weight / DM adds 0 and sets the skip counter; a close reading on an event with no flagged window on this paddock adds nothing; `baleDays` 0 adds nothing; hay DM fed (with a feed test) changes no NPK number.
  - `baleDays` 0: 0 totals, null per-area, no popup line, no hover sentence, no summary contribution. No area: per-area null, popup shows totals. Ineligible: `eligible: false`, all null.
  - Display: popup line text and "(partial)" / "—"; Bale days title second sentence only when `baleDays > 0`; summary line shows only with the pill on, follows type / search filters, plural, "NPK —" when none known, absent on empty; event detail block absent without a flagged window, one row per flagged paddock, total row only with two or more, NPK-2 value, closed and open events; on a constant-group fixture with every window flagged the block's N / P / K equals `detail-npk-line` within display rounding.
  - Regression: `computeLocationMetrics`, MAP-1 and MAP-2 outputs byte-identical before and after on a fixture with flagged windows and close readings; `metrics-block-layout`, `map-bale-fed-533`, `map-2-*` tests keep passing.

## 4. Out of scope

Changing MAP-1, the green heat or the tan top 10 (Mg0, so the "leave out `no_pasture` days" follow-up Mg1 is not done). A colour ramp by days or hay. A separate "hay per acre" Locations column. An NPK column, colour ramp or map layer (NPK is in the popup, the hover, the summary line and the event block only). Counting hay DM × hay % as an NPK input, or a second "hay brought in" figure (option Np1, offered to Tim, not decided). NPK for non-bale-grazing events (the existing Locations and event figures already cover those). Attributing hay on mixed event days to the flagged paddock. Retro-flagging existing events. Any schema, migration or RLS change. Batch 4 work.

## 5. Tip instruction

**LOCKED / READY FOR BUILD.** Docs only on this tip. Do not land until Tim's land yes. Do not open a code PR from this tip; the docs PR goes to Homelab Git Bridge. Never force-push. Never use `--no-verify`. Never edit `src/`, `tests/` or `supabase/` on this branch. **2026-12-02 amendment:** Part D (NPK) is added on top of the r1 tip as docs only; it is PROPOSED until Tim's confirm, and Build holds #533 until Design re-locks. This tip was restacked onto `main` `0da73cb` after #526 landed: MAP-2 sits in CALC §4.13 beside MAP-1, and the Bale-grazed layer is UX §23.8 inside the §23 Map Screen (Milk stays §22).
