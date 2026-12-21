# Feed bars: label what the feed checks measured, not the calculated need (OI-0295 / #655)

**Date:** 2026-12-06 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**Issue:** #655. **OI:** OI-0295. Tim, 8:09 AM ET Dec 6 (**t2049u**, via Orchestrator), exact words: "If it is that, there is still a bug in the display bars show the calculated consumption above them and not the measured consumption based on feed checks".
**Status:** **SPEC LOCKED / READY FOR BUILD** 2026-12-06 8:42 AM ET. **Part 1** locked 2026-12-06 (Design position under Tim **t2049u**). **Part 2 locked A** (Tim **t2052s8194**, 8:38 AM ET, via Orchestrator; exact words: "A: keep calculated days, add a measured-rate runout line on hay-only events"; card outcome "Keep calculated days, add when hay runs out at the measured rate on hay-only paddocks (recommended)"). **B and C rejected.** Parts 1 and 2 ship together in one PR. See §9. **R6 amended 2026-12-06 (Design ruling 4, PR #660 comments 3859 / 3880 / 3906): mixed events and the no-check rule; see R6 and acceptance 11.**
**Base at writing:** Part 1 written against `origin/main` `185c740` (code read at that SHA). This lock is on `origin/main` `6f279c44` (the Part 1 brief is already on main at `5f1b7ec`). Prod read-only (no write).
**Package:** **D0.** Chart and card display, one additive DMI-8 output (`measured`), and one measured run-out line. No SQL, no migration, no schema-release change, no prod data write. Size S–M (Parts 1 and 2 in one PR).
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`.
**Related:** OI-0280 / #435 (Home DMI actual line, built; `computeEventDmiActual`), OI-0119 (DMI-8 chart status model), OI-0209 (pure confinement feed days), OI-0256 / #621 (no_pasture, Mx1, Mt1), OI-0258 / OI-0260 (Al1 allocation), OI-0238 (end-of-today days), implied-pasture rule (2026-11-18), DMI-9 (`IMPLIED_PASTURE_DMI_2026-11-17.md`), OI-0279 (per-class need). J3-3 follow-up: Design check 2026-12-06 8 AM ET (the 0 days is correct).

## 0. Authority

Tim asked for the bars to show measured consumption (t2049u). Which bars, which number, what shows before any check, and the wording are Design decisions under that request, so Part 1 needed no card. Part 2 (should days-left use the measured rate?) was a product choice and went to Tim. He locked **A** on card **t2052s8194** (8:38 AM ET Dec 6): keep the calculated days, and add a measured-rate run-out line on hay-only events. **B** (switch days-left and the connector to the measured rate) and **C** (leave days-left alone) are rejected.

## 1. What shows today (all at `185c740`)

Only one bar widget shows consumption with a number above it: the **`DMI — LAST 3 DAYS` stacked bar chart**, `renderDmiChart` in `src/ui/dmi-chart.js`. It is mounted in three places (one component, no copies):

| Screen | File + function | Notes |
|---|---|---|
| Home event card (mobile and desktop) | `src/features/dashboard/index.js` `buildLocationCard`, section "§12 DMI 3-day chart" (`computeDmi8Days` then `renderDmiChartComponent(..., { compact: true })`) | |
| Field mode event card | `src/features/field-mode/index.js` calls `buildLocationCard` | inherits, no own chart |
| Event Detail sheet | `src/features/events/detail.js` `renderDmiChart` (not compact) | |

Per bar (`dmi-chart.js` lines about 103–154):
- **Number above the bar** = `toDisplay(r.totalDmiKg)`.
- **Bar fill** = `pastureDmiKg`, `storedDmiKg`, `deficitKg` stacked; height scale `maxKg` = largest `totalDmiKg + deficitKg` over the three days.
- **Right-hand big number** "N lb DMI today" = today's `totalDmiKg`, with "Actual" / "Forecast" under it.

DMI-8 (`src/calcs/feed-forage.js`, fn at about line 690) on a **measured** day (`actualBars` set: Al1 span `kind: 'measured'`, pool observation, or bracketing checks) returns `totalDmiKg` = the day's **need** (`dailyDemand`) and `storedDmiKg` = hay eaten from the checks, `pastureDmiKg` = `max(0, need − hay)` (grazing days; 0 on no_pasture-only days), `deficitKg` for pure confinement. So on a measured day:
- Hay eaten **below** need: label = need, bar = hay (+ implied pasture on grazing days). On a stored-only day the bar is shorter than its label.
- Hay eaten **above** need: label = need, bar = hay, taller than the label and taller than the scale the label implies. This is Tim's case.

**Estimated** days (after the latest check, or no check): label = fractioned need, tagged `(est.) · Forecast`, striped. That is already honest and stays.

Other places checked, no bar with a calculated consumption number: Feed screen run-rate panel (`features/feed/run-rate-panel.js`: text only, DMI-9 already uses measured intake); Home DMI actual line (`renderDmiActualLine`, OI-0280: measured hay eaten vs target, built); Locations and Period totals (text); connector `event_feed_outlook` (no bar). One dead bar: the Groups view card (`dashboard/index.js` around line 979) draws a progress bar fixed at 0% under "DMI target (forecast)". Not a mislabel; out of scope (§10).

## 2. J3-3 concretely (prod read-only, 2026-12-06 8:20 AM ET; current code run on prod rows)

Event `68bc35e1…` (Down East Beef and Lamb, opened Dec 1 10:30, 50 head, one no_pasture window on J3 - 3). Deliveries: 16 bales Dec 1 10:45; 1 bale Dec 4 3:00 PM. Checks: Dec 3 3:52 PM = 8.1 bales left; Dec 4 2:19 PM = 4.64 left. One bale = 272.16 kg × 90% = 244.94 kg DM = **540 lb DM**. Calculated need (DMI-8 `dailyDemand`) = 494 kg = **1,089 lb DM/day** (the J3-3 follow-up run got 1,121 lb with a slightly different row set; same conclusion).

| Day | DMI-8 status | Number above the bar today | Bar drawn from | Number Part 1 shows |
|---|---|---|---|---|
| Dec 1 (from 10:45) | actual | 1,089 | hay 1,064 lb | 1,064 |
| Dec 2 | actual | **1,089** | hay **1,928** lb | **1,928** |
| Dec 3 | actual | **1,089** | hay **1,951** lb | **1,951** |
| Dec 4 | estimated | 1,089 | calculated | 1,089 (est.) |
| Dec 5 | estimated | 1,089 | calculated | 1,089 (est.) |
| Dec 6 (today) | estimated | 1,089, "+223 deficit" | stored 867 + deficit 223 | unchanged (est.) |

So when Tim looked on Dec 4 (bars Dec 2, 3, 4) the two "Actual" bars were about 1.8× taller than the 1,089 printed above them. Measured intake between the two checks: 3.46 bales in 22.5 h = about 1,868 lb (matches the J3-3 check). The 0 days today is right under the end-of-today model: 3,046 lb on hand at 3:00 PM Dec 4 minus full-day need on Dec 4, 5 and 6. The Home card OI-0280 line already reads "hay eaten 1,997 lb/day vs target 1,089 (183%)" in amber for this event, so the line and the bars disagree on the same screen (the line is measured, the bars are not).

## 3. Reuse, no new formulas

- Measured hay per day: DMI-8 `storedDmiKg` on `actual` days (Al1 / pool split, OI-0258 / OI-0260). Same value OI-0280 sums. Nothing recomputed in the chart.
- Implied pasture on grazing days: DMI-8 `pastureDmiKg` (`max(0, need − hay)`, implied-pasture rule). Hay above need stays separate, never netted.
- Stored-only day test: `isStoredOnlyEventDay` (`src/calcs/event-dmi-actual.js`, confinement or `no_pasture`).
- Units: `formatMeasure` / `toDisplay` already in the chart (OI-0278).

## 4. Part 1: what Build does (LOCKED)

**R1. Measured day: the number above the bar is what the checks measured.**
- Label = `storedDmiKg + pastureDmiKg` of that day (hay eaten, plus implied pasture on grazing days). Not `totalDmiKg`. The red deficit segment is **not** in the label: it is a shortfall against need, not consumption, and keeps its own "+N deficit" text.
- Stored-only day (confinement or `no_pasture`): `pastureDmiKg` is 0, so label = hay eaten. Hay eaten below need shows a shorter bar and a lower number, never "need".
- Grazing day, hay below need: label = hay + implied pasture = need (that is how implied pasture is defined; pasture cannot be measured). To keep the measured part visible, add a second small tan line under the number: `hay N` (number only, farm unit, same style as the deficit text colour rules; no new colours).
- Hay above need (any day kind): label = hay; add the neutral line `+N over target` (N = hay − need, farm unit). Brown/tan text, not red.
- Today's big right-hand number: same rule when today is a measured day; unchanged when today is an estimate.

**R2. Bar and label always agree.** Scale `maxKg` = largest `storedDmiKg + pastureDmiKg + deficitKg` over the three days (was `totalDmiKg + deficitKg`), so no bar overflows or outgrows its own number. Estimated days keep `totalDmiKg` (their stack is calculated need, equal to the label).

**R3. Estimated days stay labelled as estimates.** After the latest check, or with no feed check at all, the label is the calculated need, the bar stays striped, and the line under it reads `(est.) · Forecast` (unchanged strings `dmi.forecast`, `dmi.actual`). **No feed check yet: nothing changes** (all three days estimated, calculated, labelled). The first check turns the days it measures into measured bars; days after it stay estimates.

**R4. "Actual" only when something was measured.** DMI-8 returns `status: 'actual'` today for days after the last check on old-style feed history (entries without `kind`, check items without a feed type), because `status = actualBars?.status || (!poolMode && prevCheck ? 'actual' : 'estimated')`. Those numbers are calculated. Add an **additive** DMI-8 output `measured: true` when `actualBars` is set, else `false`; leave `status` and every other field as is (feed-days, OI-0280 and the connector read them). The chart treats a day as measured only when `measured === true` (and `status === 'actual'`); anything else draws as an estimate (striped, `(est.) · Forecast`). Callers or fixtures that omit the field behave as `measured = (status === 'actual')`.

**R5. Hover text (title) on each bar column**, farm units:
- Measured: `Measured from feed checks: hay X · target Y` (plus `implied pasture Z` on grazing days).
- Estimate: `Calculated estimate: Y (no feed check covers this day yet)`.
Existing `dmi-chart-basis-note` tooltip stays.

**R6. Zero days on the Home card.** Today, when the projection reaches 0 with no grazable pasture left, the Home capacity line is hidden (`buildLocationCard`: the `availableDmKg > 0 || daysIncludeStored` gate), so J3-3 (no_pasture, not confinement) shows nothing about feed left while the connector says 0 days, and pure confinement already shows "Est. feed remaining: ~0.00 days". Show it: when `dailyDmiKg > 0`, the event has stored feed, the DMI-8 projection exists, and `daysRemaining === 0` (`reason depleted`, nothing left in hay or pasture), render one amber line `Stored feed projected out · ~0.00 days after today` with the existing caption `end-of-today daily-model estimate`, test id `dashboard-feed-depleted-<eventId>`. Not shown when the event has no stored feed. Event Detail is unchanged (its feed-remaining line stays pure-confinement only; see §10).

**R6 amendment (Design ruling 4, 2026-12-06; code review of PR #660).** The zero line has two wordings, chosen by whether the event has an open grazing paddock window (`landOpenPws.length`, the same list the capacity blockers use):
- **No open grazing window (stored-only / `no_pasture`):** unchanged. Requires the DMI-8 projection and `daysRemaining === 0`; text `Stored feed projected out · ~0.00 days after today`.
- **Mixed event (open grazing window) with forage data missing (no forage type or no pre-graze height):** text `Stored feed projected out · pasture not measured`, with the same caption and test id, and **no days figure** (pasture may still carry the herd). Shown only when stored feed is known out, where "out" means: the DMI-8 projection exists and `projected.remainingStoredDmKg === 0`; or, with no projection (DMI-8 returns `no_pasture_data` without remaining fields when forage is missing), the latest feed check gives a known zero: `eventStoredFeedDm(...).remainingKnown === true` and `remainingStoredDmKg === 0`.
- **`remainingKnown` rule (no-check rule).** `eventStoredFeedDm` returns `remainingStoredDmKg: 0` when it cannot know (no feed check at all: "do not invent a residual"; or a batch with no weight per unit). That zero means **unknown, not out**, and must never produce the stored-out line. `remainingKnown` is additive and true only when a latest check exists and every batch on that check and on every later delivery or removal has a finite weight per unit above 0. Removals count like deliveries for this test. Pool-mode rows (no `batchId`, conversion in row snapshots) are not readable by this helper, so they make `remainingKnown` false and the line is simply not shown; that is the safe side. Anything else (no check, unknown conversion, a check that still shows hay, a mixed event with forage data present) shows no mixed-wording line; a mixed event with forage data already has the capacity line, which carries the projected days.

**Files (guidance, not a patch):** `src/ui/dmi-chart.js` (R1, R2, R3, R5); `src/calcs/feed-forage.js` (R4, one additive field in the DMI-8 `out` object and its `output.shape` text); `src/features/dashboard/index.js` (R6, R7); `src/features/events/detail.js` (R7); `src/calcs/event-dmi-actual.js` (R7 helper `projectMeasuredRunout`, name is guidance); `src/i18n/locales/en.json` (new strings: hay line, over target, two hover texts, projected-out line, run-out future / past lines). Callers in `dashboard/index.js` and `events/detail.js` already pass the DMI-8 result through `computeDmi8Days`; no signature change expected.

## 5. Acceptance checks

1. J3-3 fixture (§2) viewed on Dec 4: bars for Dec 2 and Dec 3 read 1,928 and 1,951 (not 1,089), heights match their numbers, Dec 4 reads 1,089 `(est.)`; no bar is taller than its number.
2. Same fixture viewed on Dec 6: three estimate bars, calculated, `(est.) · Forecast`; today still shows "+223 deficit" as today; Home card shows the R6 zero line.
3. Stored-only day with hay below need: label = hay eaten (shorter than need), no pasture segment, no "need" number anywhere on the bar.
4. Grazing day with hay below need: label = hay + implied pasture; `hay N` line shows N = hay; green segment = implied pasture.
5. Hay above need on a grazing day: label = hay, pasture 0, `+N over target` shown, hay over need not netted into pasture.
6. Pure confinement, hay below need: label = hay, red segment unchanged with its "+N deficit" text, label does not include the deficit.
7. No feed check on the event: all days estimates, nothing labelled Actual.
8. Old-style feed history (no `kind`) with one check: days after the check are estimates (`measured: false`), days before it that DMI-8 brackets stay measured.
9. Imperial and metric: all new numbers go through the farm unit helper.
10. Event Detail and Home (mobile and desktop widths) show identical labels for the same event and date.
11. R6 line absent when the event has no stored feed and when days > 0; present with test id when `daysRemaining` is 0 on a no_pasture event.
    - 11a. Mixed event (open grazing window), forage data missing, DMI-8 projection or a measured zero at the latest check says stored feed is out: line reads exactly `Stored feed projected out · pasture not measured`, same test id, no `~0.00 days` text.
    - 11b. Same mixed event with hay delivered and **no feed check at all**: no `dashboard-feed-depleted-<eventId>` element (unknown is not out).
    - 11c. Same mixed event whose latest check has a batch with no weight per unit (or a later delivery or removal on such a batch): no line.
    - 11d. No_pasture stored-only event keeps `~0.00 days after today` and never shows `pasture not measured`.
12. J3-3 fixture on the morning of Dec 6: Home card (and Event Detail) shows the R7 line; run-out date is about Sun Dec 6; wording uses the measured rate (~1,997 lb/day) and over-target %; the line is already-past (`Ran out about Sun Dec 6 at that rate · feed check needed`); calculated days stay 0; connector outlook is unchanged.
13. Same stored-only event with hay within 10% of target: R7 hidden; calculated days unchanged.
14. Grazing or mixed event, even if hay is far from target: R7 hidden.
15. One check only, opening-delivery-to-check window, more than 10% off: R7 shows.
16. A delivery hours after the latest check shifts the run-out later than treating that delivery as already on hand at the check (timed walk).
17. Imperial and metric: R7 numbers go through the farm unit helper.

## 6. Tests (Build writes)

- `tests/unit/ui/dmi-chart-measured-label.test.js` (new): R1 cases 1, 3, 4, 5, 6 (labels, `maxKg` scale, hover text), R2 no overflow, R3 estimates, R4 via a `measured: false` result with `status: 'actual'`.
- `tests/unit/calcs/dmi8-measured-flag.test.js` (new or inside the existing DMI-8 file): `measured` true on Al1-measured and bracketed days, true on pool observation, false on the legacy after-last-check path and on estimated days; every other field unchanged against current fixtures (golden compare).
- J3-3 regression fixture from §2 (rows trimmed to the event): Dec 2 / Dec 3 labels, Dec 6 R6 line.
- Dashboard card test: R6 present / absent (`tests/unit/dashboard/`). Include the mixed-event cases 11a to 11d (no check, unknown-weight check, empty later check).
- Existing DMI-8, `event-feed-days` and OI-0280 tests stay green unchanged.
- `tests/unit/calcs/measured-runout.test.js` (new, or beside the OI-0280 tests): R7 show/hide (J3-3 shows and is already past on Dec 6 morning; ≤10% hidden; mixed/grazing hidden; one-check window shows when >10%); timed walk vs all-on-hand-at-check; imperial / metric display strings.
- Dashboard and Event Detail tests: R7 present / absent with the test ids below (`tests/unit/dashboard/`, `tests/unit/events/`).

## 7. Docs Build updates in the code PR

`V2_CALCULATION_SPEC.md` §4.2 DMI-8 (new `measured` output; chart labelling rule); `V2_UX_FLOWS.md` §17.7 #11 (chart label rule, hover, `hay` line, over target, R7 run-out line) and §17.15.1 (DMI chart status model table; R7 on Event Detail for stored-only events); `PROJECT_CHANGELOG.md`. This is a docs-affecting change, so the PR body docs block links this brief and #655 (see §8).

## 8. Docs block (for the code PR body)

Docs: `session_briefs/FEED_BARS_MEASURED_CONSUMPTION_2026-12-06.md` (OI-0295, #655, **LOCKED** Part 1 + Part 2 A). Rulings it applies: Tim t2049u; Tim t2052s8194 (Part 2 A); implied-pasture rule 2026-11-18; OI-0280 Dp3 / Ec1 context rule and amber threshold; OI-0256 Mx1 / Mt1.

## 9. Part 2: LOCKED A (Tim t2052s8194) — ship with Part 1

**Locked 2026-12-06 8:38 AM ET, card t2052s8194, via Orchestrator.** Tim's exact words: "A: keep calculated days, add a measured-rate runout line on hay-only events". Card outcome: "Keep calculated days, add when hay runs out at the measured rate on hay-only paddocks (recommended)".

- **A (LOCKED):** keep the calculated days everywhere they already appear (`projectEventFeedDays`, FOR-4, Home capacity / confinement feed-remaining, connector `event_feed_outlook`). On hay-only (stored-only) events, when the last measured checks run more than 10% off target, add one line saying when the hay runs out at the measured rate.
- **B rejected.** Do not switch days-left, FOR-4, the DMI-8 walk, or the connector to the measured rate.
- **C rejected.** Do not ship Part 1 without the run-out line.

No remaining Tim card for this item.

### R7. Measured run-out line (Build scope)

**When it shows.** All of the following:
- The event is stored-only over the OI-0280 window: `computeEventDmiActual` returns `kind: 'stored'` (every counted day is a confinement location or flagged 100% stored feed / `no_pasture`). Same day-kind rule as OI-0280.
- That helper returns `show: true` with at least one measured day (one check uses the opening-delivery → check window; two or more checks use the last-two-checks window).
- Amber: `|hayKgPerDay − targetKgPerDay| / targetKgPerDay > 0.10` (reuse `DMI_ACTUAL_AMBER_RATIO`; exactly 10% is not shown).
- `hayKgPerDay` is finite and greater than 0.

**Hidden** when the event is grazing or mixed, there is no measured day, a check is missing its unit, hay is within 10% of target, or the rate is 0. The calculated days line is unaffected.

**Where.**
- Home card and Field mode (`buildLocationCard`): immediately after the capacity / R6 / confinement feed-remaining lines.
- Event Detail: a new line near the DMI chart. If the confinement "Est. feed remaining" line is present, the run-out line sits under it. On a no_pasture (hay-only, not confinement) event such as J3-3, show this new line even though the calculated feed-remaining line stays hidden (OI-0209, §10). This is the measured run-out line only; do not extend the calculated days line to no_pasture events.

**Math (reuse, do not invent a rate).**
- Rate = `computeEventDmiActual().hayKgPerDay` (OI-0280 measured hay eaten per day).
- Residual at the latest feed check = that check's remaining DM, using the same snapshots DMI-8 / Al1 already use.
- Walk forward from the latest check's date and time: consume residual at `hayKgPerDay` continuously (elapsed hours × rate / 24), and add each later same-event delivery at its date and time (`isAfterCheck`). Run-out is the instant residual reaches 0. Do not treat a later delivery as already on hand at the check.
- J3-3 (50 head, no_pasture; checks Dec 3 3:52 PM = 8.1 bales and Dec 4 2:19 PM = 4.64 bales; 1 bale delivered Dec 4 3:00 PM; rate ≈ 1,997 lb DM/day / 906 kg/day): residual 4.64 bales at 2:19 PM plus the 3:00 PM bale runs out about Sun Dec 6.

**Wording**, farm units, amber text (same 10% band as the OI-0280 line):
- Future: `At the rate your last checks show (1,997 lb/day, 83% over target) the hay runs out about Sun Dec 6`.
- Already past (run-out instant is before now): `Ran out about Sun Dec 6 at that rate · feed check needed`.
- Under target: `N% under target` in place of over.
- Date is weekday + short date in the farm's local zone. No clock time on the line ("about" is enough).
- Do not reuse the calculated-days caption (`end-of-today daily-model estimate`); this line is measured.
- Test ids: `dashboard-feed-runout-<eventId>`, `detail-feed-runout-<eventId>`.

**Shared helper.** Add a pure function next to `computeEventDmiActual` in `src/calcs/event-dmi-actual.js` (name is guidance: `projectMeasuredRunout`) so Home and Event Detail share the walk. Inputs: the OI-0280 result, the latest check, later deliveries (and the snapshots already on those rows), and `now`. Returns `{ show: true, runOutAt, alreadyPast, hayKgPerDay, targetKgPerDay, overPct }` or `{ show: false, reason }`.

**Does not change:** `projectEventFeedDays`, FOR-4 inputs, the DMI-8 remaining walk, or connector `event_feed_outlook` (`days`, `remaining_stored_dm`, `demand_per_day`).

**Ship together.** One code PR for Part 1 (R1–R6) and Part 2 (R7). If a Part 1-only PR is already open and not yet merged, fold R7 into it. Open a second PR only if Part 1 has already merged.

## 10. Out of scope

- Event Detail feed-remaining line for no_pasture (non-confinement) events: stays pure-confinement only (OI-0209). Candidate follow-up: show the R6 line there too.
- Groups view card progress bar fixed at 0% under "DMI target (forecast)" (`dashboard/index.js` about line 979) and the "consumed" text near line 808: separate finding, own issue if Tim wants it.
- Changing DMI-8 `totalDmiKg` or any calc output other than the additive `measured` flag.
- OI-0280 line, DMI-9 / Feed screen panel, Locations and Period totals, connector reads.
- Per-day bars longer than 3 days or a new chart.
- Any prod data change (J3-3 needs only a new feed check from Tim, which re-anchors the leftover).
