# Feed bars: label what the feed checks measured, not the calculated need (OI-0295 / #655)

**Date:** 2026-12-06 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**Issue:** #655. **OI:** OI-0295. Tim, 8:09 AM ET Dec 6 (**t2049u**, via Orchestrator), exact words: "If it is that, there is still a bug in the display bars show the calculated consumption above them and not the measured consumption based on feed checks".
**Status:** **Part 1 (bars, labels, zero-days line): SPEC LOCKED / READY FOR BUILD** 2026-12-06 (Design position under Tim's t2049u; no Tim card, see §0). **Part 2 (should the days-left projection use the measured rate?): PROPOSED, one Tim card in §9.** Build can start Part 1 now; Part 2 waits for the card.
**Base at writing:** `origin/main` `185c740`. Code read at that SHA. Prod read-only (no write).
**Package:** **D0.** Chart and card display plus one additive calc output (`measured`). No SQL, no migration, no schema-release change, no prod data write. Size S (Part 1), S (Part 2 option A).
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`.
**Related:** OI-0280 / #435 (Home DMI actual line, built; `computeEventDmiActual`), OI-0119 (DMI-8 chart status model), OI-0209 (pure confinement feed days), OI-0256 / #621 (no_pasture, Mx1, Mt1), OI-0258 / OI-0260 (Al1 allocation), OI-0238 (end-of-today days), implied-pasture rule (2026-11-18), DMI-9 (`IMPLIED_PASTURE_DMI_2026-11-17.md`), OI-0279 (per-class need). J3-3 follow-up: Design check 2026-12-06 8 AM ET (the 0 days is correct).

## 0. Authority

Tim asked for the bars to show measured consumption (t2049u). Which bars, which number, what shows before any check, and the wording are Design decisions under that request, so Part 1 needs no card. Part 2 changes what "days left" means (calculated model vs measured rate) on every surface that reads it, including the connector, so it is a real product choice and goes to Tim.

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

**Files (guidance, not a patch):** `src/ui/dmi-chart.js` (R1, R2, R3, R5); `src/calcs/feed-forage.js` (R4, one additive field in the DMI-8 `out` object and its `output.shape` text); `src/features/dashboard/index.js` (R6); `src/i18n/locales/en.json` (new strings: hay line, over target, two hover texts, projected-out line). Callers in `dashboard/index.js` and `events/detail.js` already pass the DMI-8 result through `computeDmi8Days`; no signature change expected.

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

## 6. Tests (Build writes)

- `tests/unit/ui/dmi-chart-measured-label.test.js` (new): R1 cases 1, 3, 4, 5, 6 (labels, `maxKg` scale, hover text), R2 no overflow, R3 estimates, R4 via a `measured: false` result with `status: 'actual'`.
- `tests/unit/calcs/dmi8-measured-flag.test.js` (new or inside the existing DMI-8 file): `measured` true on Al1-measured and bracketed days, true on pool observation, false on the legacy after-last-check path and on estimated days; every other field unchanged against current fixtures (golden compare).
- J3-3 regression fixture from §2 (rows trimmed to the event): Dec 2 / Dec 3 labels, Dec 6 R6 line.
- Dashboard card test: R6 present / absent (`tests/unit/dashboard/`).
- Existing DMI-8, `event-feed-days` and OI-0280 tests stay green unchanged.

## 7. Docs Build updates in the code PR

`V2_CALCULATION_SPEC.md` §4.2 DMI-8 (new `measured` output; chart labelling rule); `V2_UX_FLOWS.md` §17.7 #11 (chart label rule, hover, `hay` line, over target) and §17.15.1 DMI chart status model table; `PROJECT_CHANGELOG.md`. This is a docs-affecting change, so the PR body docs block links this brief and #655 (see §8).

## 8. Docs block (for the code PR body)

Docs: `session_briefs/FEED_BARS_MEASURED_CONSUMPTION_2026-12-06.md` (OI-0295, #655). Rulings it applies: Tim t2049u; implied-pasture rule 2026-11-18; OI-0280 Dp3 / Ec1 context rule; OI-0256 Mx1 / Mt1.

## 9. Part 2: open for Tim (one card; Part 1 does not wait on it)

**Plain words for the card.** On J3-3 your checks show the herd eating about 1,997 lb of hay a day, but the app plans on 1,089 lb a day. The bars will now show what the checks measured. The separate question is "days of feed left": it counts down at the calculated 1,089 lb a day, so it is too optimistic when the herd eats more. How should it work?

- **A (Design recommendation): keep the calculated days, and add one measured line when the checks disagree.** Only on stored-only events (dry lot or 100% stored feed), only when the last two checks run more than 10% off target (the same amber rule as OI-0280). The line says when the hay runs out at the rate your checks show: e.g. `At the rate your last checks show (1,997 lb/day, 83% over target) the hay runs out about Sun Dec 6`. Computed as latest check time + (stored feed on hand at that check, plus deliveries after it) ÷ the OI-0280 measured hay per day. The calculated days and the connector's numbers do not change. Why: the calculated days are the model you can tune (DMI %, weights); the extra line tells you when the model is wrong without silently replacing it; mixed pasture events are untouched because hay eaten there is not the herd's true intake.
- **B: switch days left to the measured rate** wherever a measured window exists (Home, Event Detail, connector `event_feed_outlook`). More accurate for a dry lot, but it changes every days number and the connector's answers, and on pasture events it would treat hay eaten as intake, which the implied-pasture rule says it is not.
- **C: leave days left as is.** Only the bars and the zero line change (Part 1).

**Build scope if A:** one extra line on the Home card for stored-only events (and under the existing Event Detail feed-remaining line on pure-confinement events, where that line already shows), reusing `computeEventDmiActual` (`hayKgPerDay`, `amber`, `windowEnd`) and the check anchor (on-hand at latest check plus later deliveries, DMI-8 pool or Al1 anchor). Wording as above; farm units; never shown on grazing or mixed events or with fewer than one measured day; if the run-out time is already past, `ran out about <date> at that rate · feed check needed`. Tests: J3-3 (run-out Dec 6), under-10% (hidden), mixed event (hidden), imperial / metric. If B, Design rewrites §9 first (the connector outlook fields, FOR-4 inputs and the DMI-8 walk rate all change). If C, nothing more.

Design's own decisions inside Part 1 (not asked of Tim): label = measured hay plus implied pasture; second `hay` line on grazing bars; `+N over target` neutral not red; deficit text unchanged; R6 shows 0 with the same caption as pure confinement.

## 10. Out of scope

- Event Detail feed-remaining line for no_pasture (non-confinement) events: stays pure-confinement only (OI-0209). Candidate follow-up: show the R6 line there too.
- Groups view card progress bar fixed at 0% under "DMI target (forecast)" (`dashboard/index.js` about line 979) and the "consumed" text near line 808: separate finding, own issue if Tim wants it.
- Changing DMI-8 `totalDmiKg` or any calc output other than the additive `measured` flag.
- OI-0280 line, DMI-9 / Feed screen panel, Locations and Period totals, connector reads.
- Per-day bars longer than 3 days or a new chart.
- Any prod data change (J3-3 needs only a new feed check from Tim, which re-anchors the leftover).
