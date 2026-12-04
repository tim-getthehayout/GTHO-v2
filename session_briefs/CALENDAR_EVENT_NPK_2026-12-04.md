# Calendar event NPK in event totals (OI-0291 / #597)

**Status:** **SPEC LOCKED / READY FOR BUILD** 2026-12-04 7:33 AM ET.
**Authority:** Tim **t1980u** (7:26 AM ET), exact words: "in the calendar view of event the summary that opens when you click on it should also include the NPK value for the event in the event totals. Past events would be the final totals, and current events should simply list the amount to current time teh way teh dashboard cards do". Orchestrator: reuse the dashboard card's NPK-to-date calculation. No further Tim decision is required.
**Issue:** #597 (labels locked + build queue). **OI:** OI-0291.
**Package:** **D0** — no SQL, no migration. Size S (well under one session).
**Related:** OI-0255 / OI-0283 / #541 Sx2 (past / current event detail sheet and event-total block), OI-0278 (units), OI-0279 (member-mix excretion rates), #462 (elemental label + P₂O₅ / K₂O hover), #459 (NPK rates), OI-0287 / #579 (move-day AUD/NPK in `computeLocationMetrics` — **out of scope**), #437 PR B / #594 / #583 (no file overlap; may proceed in parallel after those items).
**Queue:** Independent parallel item after #594 and #583, beside #437 PR B. Does not jump a Tim-card item. #579 stays a separate calc follow-up.

---

## 1. Problem

Clicking a past or current (open) event block on the Rotation calendar opens the past / current event detail sheet (`src/features/events/rotation-calendar/past-event-detail-sheet.js`). That sheet already shows DMI & Grazing for the clicked paddock window, and on 2+ paddock events an **Event total · N paddocks** block (#541 Sx2). It does not show NPK.

Home dashboard location cards (`buildLocationCard` in `src/features/dashboard/index.js`, NPK block at approximately lines 1366–1399) already show event NPK to now for **current** events. Tim wants that value in the calendar summary: to-date for current events, final totals for past events.

Future calendar blocks (readiness / forecast / never-grazed) do not open this sheet. Out of scope.

---

## 2. Calc to reuse

There is no existing exported helper. The logic to reuse is the dashboard location-card NPK loop, made safe for closed events.

### 2.1 Registry and helpers (already on main)

| Piece | Where | Role |
|---|---|---|
| **NPK-1** | `src/calcs/core.js` (`getCalcByName('NPK-1')`) | `nKg/pKg/kKg = headCount × avgWeightKg/1000 × days × excretion rate` (NRCS elemental P and K). |
| **`groupWindowPresenceDays`** | `src/calcs/partial-day-demand.js` | TIM-3 presence days (hours/24, 0.25 h, DST-aware). Open window: through end of `throughDate` (today). Closed window or event: through `dateLeft`/`timeLeft` or `dateOut`/`timeOut`. Missing close time → 23:59. **This already counts the close-day morning** (00:00 → time-out). |
| **`npkRateArgs` / `groupDayExcretionRates`** | `src/features/dashboard/index.js` (local `npkRateArgs`); `groupDayExcretionRates` with `DEFAULT_EXCRETION_RATES` | OI-0279 member-mix class rates at `now`. |
| **`getLiveWindowHeadCount` / `getLiveWindowAvgWeight`** | `src/calcs/window-helpers.js` | For an open window, live membership at `now`. For a window with `dateLeft`, the stamped `headCount` / `avgWeightKg` (set by `closeGroupWindow`). |
| **NPK-2** | `src/calcs/advanced.js` | Dollar fertilizer value from the latest `npkPriceHistory` row. |
| **Format** | `formatMeasure(kg, 'npk', { unitSystem, unitInHeader: true })` + `shortUnit('npk', unitSys)` + `ELEMENTAL_SUFFIX` (`'(elemental)'`) + `fertilizerHover(pKg, kKg, { unitSystem })` | Farm unit: **lb** imperial, **kg** metric. Family default is 1 decimal. Canonical inputs are kg. |

Card display string (match exactly, including no space after `N`/`P`/`K`):

```
NPK (elemental): N{n} / P{p} / K{k} {unit}
```

optional suffix when a price row exists: ` · ${value.toFixed(2)} value`. Hover is the existing P₂O₅ / K₂O note. Event detail today uses a spaced `N {n}` variant; the sheet and the detail NPK line in this PR both adopt the **card** spacing.

### 2.2 Closed events: do not copy the card's `!dateLeft` filter

`buildLocationCard` (and event detail `renderDmiNpk` today) filters `eventGroupWindows` with `!gw.dateLeft`. That is fine for a typical **open** event on the dashboard (current groups only). It is **wrong for past events**: `applyGroupWindowClosePlan` / `closeGroupWindow` stamps `dateLeft` on close, so that filter would yield no groups and hide NPK.

The Home period-tile loop `computeDesktopMetrics` (approximately lines 437–465) already does the closed-event-safe version:

- All group windows for the event (no `!dateLeft` filter).
- `now = gw.dateLeft || event.dateOut || today` for head, weight, and rates.
- `days = groupWindowPresenceDays(gw, { eventStartDate, eventDateOut, eventTimeOut, throughDate: today })`.

**Lock:** `computeEventNpkToDate` uses that all-windows rule. Past events then get final totals through the close. Current events with no early leavers match the dashboard location card exactly. If a group already left a still-open event, the calendar (and event detail) total includes that group's deposit; the dashboard card currently does not. That card-filter discrepancy is **out of scope** for this PR (follow-up only).

### 2.3 Shared helper

Add `src/calcs/event-npk.js` exporting `computeEventNpkToDate(event, { today } = {})`.

Returns, at least:

```
{ nKg, pKg, kKg, value, hasGroups }
```

`value` is the NPK-2 dollar amount or `null` when NPK-2 or a price row is missing. `hasGroups` is false when the event has no group windows (callers hide the row). Sum NPK-1 per group window as in §2.2. Do not use `computeLocationMetrics` or NPK-3 acre-share (those are paddock-column figures, not event totals).

Call the helper only from:

1. `buildPastEventDetailModel` / the sheet render (on sheet open).
2. Event detail `renderDmiNpk`, so a closed event's DMI/NPK card shows the same final totals.

Do **not** import the helper from `calendar-grid.js` or `past-block.js`. Do not precompute NPK for every visible block.

---

## 3. Behaviour

### 3.1 Where it sits

| Event | Placement |
|---|---|
| 2+ paddock windows | In the existing **Event total · N paddocks** block, after the last DMI / AUD / days row. Not in the paddock-only DMI section (this is event-level NPK, not a paddock share). |
| Single paddock | At the end of the **DMI & Grazing** section (that section is the event total; there is no separate event-total heading). |
| Open event | The existing `event.throughToday` cue already on the DMI heading also covers NPK. Add the same `· through today` suffix to the event-total heading when the event is open (event-total DMI is already through today; the cue was missing). |
| Future blocks | Sheet does not open. No NPK on future / readiness / forecast blocks. |

Label on the left, like the other rows: `event.detailNpk`. Value on the right. Hover (`title`) is `fertilizerHover`. Test ids: `past-event-detail-event-total-npk` when in the event-total block; `past-event-detail-dmi-npk` when on a single-paddock event (the DMI section *is* the event total).

### 3.2 Behaviour table

| Event state | What the farmer sees |
|---|---|
| **Current (open)** | NPK to now (`throughDate` = today), same numbers as the dashboard location card when no group has left early. Heading cue: through today. |
| **Past (closed)** | Final totals through the close (`groupWindowPresenceDays` caps at `dateLeft` / `dateOut`). A later "today" does not add more. |
| **Future block** | This sheet does not open. |
| **No group windows** | Hide the NPK row (do not show 0). Same gate as the card's `gws.length` check, after including left groups. |
| **Groups present, head or weight 0** | Show the formatted zeros (card behaviour). Do not adopt the calendar bar's unknown-weight "—" / Zp rule. |
| **NPK-2 price available** | Append ` · $X.XX value` (two decimals), same as the card. |
| **No price row** | N/P/K only; no dollar suffix. |

Multi-paddock: one event-level figure, not split across paddocks. Opening the sheet from paddock A or paddock B shows the same event NPK in the event-total block.

### 3.3 i18n (`src/i18n/locales/en.json` only)

| Key | Copy |
|---|---|
| `event.detailNpk` | NPK (elemental) |
| `event.detailNpkValue` | N{n} / P{p} / K{k} {unit} |
| `event.detailNpkDollar` |  · ${value} value |

`{n}`, `{p}`, `{k}` are already-formatted `formatMeasure` strings (unit in the header, 1 decimal default). `{unit}` is `shortUnit('npk')` (`lb` or `kg`). `{value}` is `toFixed(2)` with no extra `$` in the interpolations (the copy supplies ` · $` + ` value`). The visible line is `event.detailNpkValue` plus the dollar suffix when present; the left-hand label is `event.detailNpk`. Do not hard-code the card string in the sheet.

### 3.4 Performance

Calendar rows already lazy-load DMI metrics (#445). NPK for this feature is computed **only when the sheet opens** (`openPastEventDetailSheet` → `buildPastEventDetailModel`). No new work in the grid render, placeholders, or hover lines.

---

## 4. Files

| File | Change |
|---|---|
| `src/calcs/event-npk.js` | **New.** `computeEventNpkToDate` as in §2.3. |
| `src/features/events/rotation-calendar/past-event-detail-sheet.js` | Add NPK to the model and render as in §3. On open events, add `event.throughToday` to the event-total heading. |
| `src/features/events/detail.js` | `renderDmiNpk` calls the helper (drop the `!dateLeft` filter for this NPK line) and uses the card's no-space format / i18n. |
| `src/i18n/locales/en.json` | Keys in §3.3. |
| `tests/unit/oi-0291-calendar-event-npk.test.js` (new) and/or extend `tests/unit/past-event-detail-sheet.test.js` | Tests in §5. |

Do not touch `supabase/`. Do not change `computeLocationMetrics`, calendar bar AUD/NPK, or #574 test 15. Do not change the dashboard location card's `!dateLeft` filter in this PR.

---

## 5. Tests to add

1. **Parity, current event, no early leavers:** sheet NPK (`nKg`/`pKg`/`kKg` and formatted text) equals the dashboard location-card totals for the same event and `today`. This is the acceptance test Orchestrator asked for.
2. **Past (closed) event:** sheet shows final totals through the close (presence days cap at `dateLeft` / `dateOut`). Advancing `today` past the close does not increase NPK. Equals `computeEventNpkToDate` (and the event-detail line after the helper switch).
3. **Early leaver on a still-open event:** the left group's deposit is included. (The dashboard card may be lower; do not assert equality in this case.)
4. **Placement:** 2+ paddocks → NPK only under the event-total heading (`past-event-detail-event-total-npk`), not in the paddock DMI rows. Single paddock → NPK at the end of the DMI section (`past-event-detail-dmi-npk`). Same event NPK whichever paddock window opened the sheet.
5. **No group windows:** no NPK row. Groups present with zero head/weight: formatted zeros, row visible.
6. **Units:** imperial `lb` and metric `kg`, 1 decimal, `ELEMENTAL_SUFFIX`, dollar suffix only when a price row exists, hover present when P or K is non-zero.
7. **Performance:** opening/rendering the calendar grid does not call `computeEventNpkToDate`. Opening the sheet does, once per open.
8. **i18n:** keys in §3.3 exist and match the locked copy.
9. **Do not** flip #574 test 15 `it.fails` pins (#579). If a fixture shares numbers with that test, leave the pins alone.

---

## 6. Out of scope

- #579 / OI-0287 move-day AUD/NPK morning gap and per-span pasture in `computeLocationMetrics`. Do not "fix" them here and do not flip test 15.
- Changing the dashboard location card's `!dateLeft` filter (optional follow-up).
- Per-paddock NPK in the paddock DMI section (NPK-3 / acre share).
- Bale-grazing NPK on this sheet (already on event detail).
- List view, calendar block face, or hover lines.
- Future / readiness / forecast blocks.
- SQL or a migration. NPK stays a display-time calc (event close already does not store NPK).

---

## 7. S1–S8 review criteria

Design will review the PR head against this rubric. Build should pre-flight it.

| # | Gate | Pass means |
|---|---|---|
| **S1 Scope** | Sheet NPK + shared helper + event-detail switch only. | No `computeLocationMetrics` change; no dashboard card filter change; no calendar-grid precompute; no SQL; no #579 / connector / #594 / #583 files. |
| **S2 Data / schema** | D0. | No migration, no schema-release marker change, no prod write. |
| **S3 Messages / calc** | Helper uses all group windows; format matches the card; placement in §3. | Closed events show final totals (not a blank row). Open events with no early leavers match the card. `!dateLeft` is not used in the helper. |
| **S4 Writes** | Display only. | Opening the sheet and viewing event detail write nothing. |
| **S5 i18n** | Keys in §3.3. | Copy matches exactly. Card spacing (no space after N/P/K). Dollar suffix only with a price row. |
| **S6 Tests** | §5 matrix, Design can re-run. | Tests 1, 2, 4, 5, and 7 are present. Test 15 `it.fails` pins are untouched. Existing sheet tests still pass. |
| **S7 Docs** | Docs block in the PR body. | This brief followed; no prod UUIDs or project ref. Update mapped docs (UX §19.2.1, DOCS_MAP `events/`) unless a listed file truly did not change. |
| **S8 Residual** | Nothing left half-in. | Event detail uses the helper (closed events no longer go blank). Dashboard card filter left as a documented follow-up, not silently "fixed." #579 untouched. |

---

## 8. Docs block (for the code PR body)

Use this block (adjust only if a listed file truly did not change):

```
Docs:
- session_briefs/CALENDAR_EVENT_NPK_2026-12-04.md (followed; OI-0291 / #597)
- OPEN_ITEMS.md (OI-0291 already locked on the docs tip)
- V2_UX_FLOWS.md §19.2.1 (event NPK in the sheet totals; already on the docs tip — rebase or note if this tip is not yet on main)
- DOCS_MAP.md (`events/` pointer; already on the docs tip)
- No SQL. No migration.
```

Code PRs merge on Design PASS plus this docs block (Tim t1927u). Design reviews S1–S8 and pays particular attention to S3 (closed-event totals and card parity), S6 tests 1–2 and 7, and S8.

---

## 9. Open questions

None that only Tim can answer. Build should follow this brief; do not wait on another card.

Design locks already made: event-level totals (not a paddock share); include the dollar value when the card would; all group windows; hide the row only when there are no group windows; event detail switches to the same helper; #579 stays out of scope.
