# Connector read tool: `paddock_nutrient_deposition` (N / P / K deposited per paddock)

**Date:** 2026-12-10 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 (farm connector, `gtho-mcp`) / #441 queue. **OI:** OI-0296 (new). Forgejo issue to be opened by Homelab Git Bridge; use "Refs" only.
**Status:** **PROPOSED, READY FOR BUILD on Orchestrator's slot call** (no Tim decision needed to start Part A; Q1 and Q2 in §10 are non-blocking; both answered on card t2106s8426, 9:13 AM ET Dec 10). Requested by Orchestrator 2026-12-10 ~7:48 AM ET after Tim's Farm Assistant chat (t2101u).
**2026-12-10 ~8:30 AM ET update:** this tool is **Phase 2 of OI-0297** (`session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md`, Tim t2103u standing rule). Contract unchanged. P2 also registers `computeLocationMetrics` as `LOC-1` and `aggregatePeriodTotals` as `LOC-2` (so `calc_ids` lists them beside `NPK-1` / `MAP-1` / `MAP-3`) and `NPK-6` fertilizer-bag equivalents; P1 (registry `connector` metadata, sync test, `calc_catalog`, Calculations screen) merges first.
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`. Build writes those from this brief.
**Base at writing:** `origin/main` `1b834944` (RELEASED 66, HELD []).
**No SQL, no migration, no RLS, no CHECK change, no schema release.** Confirmed in §8.

## 0. One paragraph

Tim asked Farm Assistant to correlate NPK deposition per paddock with dry-matter production. The assistant answered that GTHO has no tool that estimates what grazing animals deposit, and that the amendments, manure, soil test and N-P-K tables are empty. Tim: "Yes it does that's how we calculate NPK per pasture?!" He is right. The app computes N, P and K deposited on each paddock from animals, weights, grazing windows and leftover hay, and shows it on the Locations screen (N / P / K columns, each with a per-acre figure). That number is **never stored in any table**. The connector's generic `list` / `get` tools only see tables, and the four tables an assistant would try (`amendments`, `manure_batches`, `soil_tests`, `npk_price_history`) hold only what the farmer typed in. So the assistant concluded, wrongly, that deposition does not exist. The fix is one new read-only named read, `paddock_nutrient_deposition`, that returns the same per-paddock N / P / K the Locations screen shows by calling the same function on the same rows, plus tool text that tells assistants where deposition lives.

## 1. What I checked (read-only, `origin/main` `1b834944`, 2026-12-10 ~7:55 AM ET)

### 1.1 Where the app's number comes from

- **There is no single registered calc id for "NPK per paddock".** The paddock number is produced by `computeLocationMetrics(location, ctx)` in `src/features/events/rotation-calendar/location-metrics.js` (line ~757; not a `registerCalc` entry). Inside it, every group-day on the paddock calls the registered calc **`NPK-1`** (`src/calcs/core.js`): `N = headCount × (avgWeightKg / 1000) × days × excretionNRate` (same for P and K), kg elemental. So the calc id the tool reports for deposited NPK is `NPK-1`; the function that does the per-paddock attribution and sums it is `computeLocationMetrics`. Spec: `V2_CALCULATION_SPEC.md` §4.1 NPK-1 (incl. the #579 close-day note and the #462 elemental display rule), NPK-3 (paddock attribution; area-weighted), §4.13 MAP-1 / MAP-3.
- **Inputs (all rows the connector can already read):**
  - Head and weight per group window per day: `event_group_windows`, `animal_group_memberships`, `animals`, `animal_weight_records`, `animal_classes` (`default_weight_kg`), `animal_calving_records`, `animal_lactation_periods` (063; same release gate as `event_feed_outlook`). Helpers `getLiveWindowHeadCount`, `getLiveWindowAvgWeight` in `src/calcs/window-helpers.js`.
  - Excretion rates per class: `animal_classes.excretion_n_rate / excretion_p_rate / excretion_k_rate` (kg per 1000 kg body weight per day, elemental), mixed by the group's member mix that day (`groupDayExcretionRates`, OI-0279). Missing rate or unknown class falls back to `DEFAULT_EXCRETION_RATES` = N 0.35, P 0.08, K 0.25 (`src/calcs/excretion-defaults.js`, #459; NRCS AWMFH ch. 4 Table 4-8(b)). Every surface must import that constant, never repeat the numbers.
  - Time and place: `events`, `event_paddock_windows` (incl. `area_pct` for strips and the `no_pasture` / bale-graze flag), `locations.area_hectares`. Presence fraction per day from `groupPresenceFractionOnDate` (TIM-3 hours, #579 close-day morning counted to the close instant, DST-aware).
  - Share of a day's deposit that lands on this paddock: effective-area share among the event's open windows that day (`area_hectares × area_pct / 100`, `acreShareInPool`), the NPK-3 rule. `no_pasture` windows keep their NPK (OI-0256 Mx1).
  - Leftover hay (R1, `residualFeedNpkForLocation`): N / P / K in hay left at close readings, from `event_feed_checks`, `event_feed_check_items`, `batches`, `feed_types` and `batch_nutritional_profiles` (n_pct, p_pct, k_pct). OI-0276: a leftover with no N/P/K % or no weight / DM adds 0 and is counted as skipped; it never blanks the manure NPK.
  - Not an input: `amendments`, `manure_batches`, `manure_batch_transactions`, `soil_tests`, `npk_price_history`. Those are a different thing (fertilizer or manure the farmer applied, lab tests, dollar prices). Deposition by animals does not read them. `npk_price_history` only prices the kg (NPK-2 / CST-3) and is out of scope here.
- **Per-paddock result fields** (from `computeLocationMetrics`): `nKg, pKg, kKg` (known sum), `npkKnown`, `npkPartial`, `residualNpkSkippedNoPct`, `residualNpkSkippedNoWeightDm`, `hasArea`, `areaHectares`, `nPerHa, pPerHa, kPerHa` (canonical kg per hectare). Rules: Unknown is `null`, never 0; a paddock never grazed in the window is a **known 0** (Z1); known weights are summed and the figure marked partial when some group-days had no usable weight (OI-0249 Zp); it is Unknown only when nothing known remains; per-area is `null` with no acreage.
- **Window:** `windowStart` / `windowEnd` inclusive, farm-local; days after `today` are not counted (`through = min(windowEnd, today)`). The Locations screen default is the **farm season containing today** (`defaultMetricWindow` → `resolveFarmSeason` / `periodContaining`, `farm_settings.season_*`; calendar year when unset), remembered per device, with a custom start / end picker. (MAP-1's map layer uses last 12 months instead; not what Tim means by "per pasture".)
- **Farm total** on the Locations strip: `aggregatePeriodTotals(rows)` over `filterMetricLocations(locations, farmSettings)` (pasture and mixed-use land; archived included unless `farm_settings.include_archived_locations_in_metrics` is false). Winter-hay history changes only the DM side of that strip, never NPK.

### 1.2 Where the UI shows it

| Surface | File | Window | Basis |
|---|---|---|---|
| **Locations (List and Calendar), N / P / K columns, each with a per-area figure; Period totals strip** | `src/features/events/rotation-calendar/calendar-grid.js` (`metricCols`, `renderMetricCol`, `aggregatePeriodTotals`) | farm season default or the device's picked window | `computeLocationMetrics` per paddock |
| Dashboard NPK tiles, event cards | `src/features/dashboard/index.js` (`computeDesktopMetrics`, `npkKgPerHa`) | dashboard period | NPK-1 per group window, farm-wide |
| Calendar event summary and Event detail NPK | `src/calcs/event-npk.js` (`computeEventNpkToDate`, OI-0291 / #597) | event life | NPK-1 per event (not per paddock) |
| Map popup / bale-grazing paddock | `src/calcs/bale-npk.js` (`computeBaleNpk`, **MAP-3**, #533) | map window | NPK-1 on the paddock's bale-grazed days plus leftover hay |
| Reports, NPK tab | `src/features/reports/index.js` `renderNpkTab` | all closed events | NPK-1 per group window, **split equally across the event's paddock windows** |

**Finding (drift, not in scope):** the Reports NPK tab attributes with `1 / paddockWindows.length`, only for closed events, with no leftover hay and no area weighting. That differs from the Locations number, which is area-weighted (NPK-3), counts open events and adds leftover hay. The tool follows **Locations** (it is the per-paddock, per-acre surface Tim means). See Q2. **answered (card t2106s8426, 9:13 AM ET Dec 10) (card Q3):** "Yes, queue a small fix (recommended)" → OI-0301 (CALCS brief §13).

Display (OI-0278, #462): canonical kg and kg per hectare, shown in the farm's unit system with `formatMeasure(kg, 'npk', { unitSystem })` ("294.4 lb" / "133.5 kg") and `formatPerArea(kgPerHa, 'npk', { unitSystem })` ("29.4 lb/ac" / "33.0 kg/ha"), always labelled **elemental** (`NPK_ELEMENTAL_HEADING` = "N · P · K (elemental)"). Hover adds bag equivalents: P × 2.291 = P₂O₅, K × 1.205 = K₂O (`src/calcs/fertilizer-equivalents.js`).

### 1.3 How the existing calc tools are built (the pattern to copy)

- `src/features/connector/server/named-reads.js`: one handler per tool in `NAMED_READ_HANDLERS`, defs in `NAMED_READ_DEFS`, names in `NAMED_READ_NAMES`; `tools.js` spreads all three into `TOOL_NAMES`, `TOOL_DEFS`, `HANDLERS`. All are read-only, not in `WRITE_TOOLS`, so look-only connections can call them (§4.8).
- Every handler: `onlyArgs`, `uuidArg`, `createRowLoader` (`read-rows.js`), `farmFacts` (farm unit system, farm-local `as_of`, `farm-timezone-not-set` flag), then **shared pure calcs only** (`getCalcByName`, imported calc modules; the browser store and `feed-state.js` are never loaded, pinned by the "S5 calcs only, no browser store" test), then `finish(facts, { calcIds, unknown, rows, table, ...data })`, which returns `{ as_of, calc_ids, unknown, unit_system, ...data }` and the envelope names the farm. Every key is snake_case (`snake()`); display strings are in a `display` object; canonical metric values are numbers beside them.
- `paddock_readiness` is the closest twin (optional `location_id`, optional `as_of`, one row per paddock, `unknown` reasons, display strings). `event_feed_outlook` is the twin for loading many entities plus the lactation-periods gate (`loadOutlookLactationPeriods`).
- Farm scoping: the bot's own PostgREST client, filtered by `operation_id`, RLS and `connector_begin_call` in the database, and a second in-process fence in `read-rows.js`. Row cap `MAX_READ_ROWS = 10000` per table, then `too_large` plus a logged gap.
- Tests: `tests/unit/connector/named-reads.test.js` (shape for every named read; one-farm isolation; "agrees with the calc called directly on the same rows"; farm-local as_of; too_large; no browser store), `tests/unit/connector/gtho-mcp.test.js` (`tools/list` order and annotations), `tests/unit/connector/activity-list.test.js`.
- Tool surface also reaches: `src/features/connector/activity-data.js` (the read-tool list that the activity list labels "looked"), the onboarding assistant (`ONBOARDING_TOOL_NAMES` = `TOOL_NAMES` minus `commit`, so the new tool is automatically on that surface), and the onboarding template text that names the six reads (`bots/templates/gtho-onboarding/INSTRUCTIONS.md` line 34, `skills/08-progress-and-finishing.md`; **Design owns `bots/`** and will bump it, §9).

## 2. Decision: one new tool, `paddock_nutrient_deposition`

Name matches the existing `paddock_*` family. Read-only, `readOnlyHint: true`, allowed for look-only connections, listed in `NAMED_READ_NAMES`. It is a **thin wrapper**: it loads rows through `createRowLoader` and calls `computeLocationMetrics` once per paddock with the same ctx the Locations screen builds (`calendar-grid.js` `metricCtx`), then `aggregatePeriodTotals` for the farm line. It contains **no formula, no rate, no allocation and no unit conversion of its own**.

### 2.1 Does a season dry-matter production read fit? **No for production; yes for "pasture DM eaten", included and labelled as that.**

- The app has **no calc for dry matter produced (growth or yield) per paddock**. Checked: FOR-1 (standing forage DM *now*, from the latest observation height × density × area × cover), FOR-6 (a forecast to a future date, forecast-only), FOR-2 / FOR-3 / CAP-1 (capacity and days, not production), and `harvest_events` / `harvest_event_fields` (raw rows: quantity, weight per unit, DM %, cutting number per field; the Harvest screen lists them and sums nothing; no DM-harvested calc exists in `src/calcs/`). None is season growth per paddock.
- The app **does** compute, in the very same `computeLocationMetrics` call, the **implied pasture dry matter eaten** per paddock for the window (`dmiKg`, per hectare `dmiPerHa`; the Locations "DMI" and "DMI/ac" columns; `MAP-1` wraps it). That is DM **removed by grazing**, not DM grown. It is a useful companion for NPK (same animals, same days, same paddock) and costs nothing extra. It is **included**, under the names `pasture_dm_eaten`, never "production" or "yield".
- **Follow-up (not in this brief):** a true "DM produced per paddock per season" needs a Design spec first. What is missing: a defined formula (hay cut DM from `harvest_event_fields` quantity × `weight_per_unit_kg` × `dm_pct`, plus grazed DM from the implied pasture number? plus change in standing forage between observations?), which sources count, and how to treat paddocks that are both cut and grazed. This is Q1; the tool must not guess it.

## 3. Tool contract

**Name / title:** `paddock_nutrient_deposition` / "Paddock nutrient deposition (N, P, K)".

### 3.1 Input schema (the standard `intent` plus)

| Field | Type | Default | Rule |
|---|---|---|---|
| `location_id` | string (UUID), optional | every pasture / mixed-use paddock (the Locations set) | Must be a location on this farm, else `not_found`. A real location that is not a pasture or mixed-use land paddock (crop land, confinement, storage) returns one row with `eligible: false`, all values null and `unknown: ['not-a-pasture-paddock']` (no metric block exists for those in the app). |
| `window_start`, `window_end` | `YYYY-MM-DD`, optional, **both or neither** | the farm season containing `as_of` (`defaultMetricWindow(as_of, farmSettings)`, the Locations default); calendar year when no season is set | Inclusive, farm-local. One without the other, a bad date, or end before start is a `validation` error. A window in the future is allowed and counts 0 days (not an error). To ask about a previous season, pass its dates; the result echoes the farm season so the assistant can compute them. There is **no** separate `season` argument in v1 (the app has none on this screen). |
| `as_of` | `YYYY-MM-DD`, optional | the farm's local today | Same meaning as `paddock_readiness`: it is the calc's `today`. Days after it are not counted. |

`onlyArgs` rejects anything else. No `include_archived` argument: archived paddocks are in or out by the farm's own setting, like the Locations strip.

### 3.2 Output schema (`result`)

```
as_of, calc_ids, unknown[], unit_system            // finish() envelope, as every named read
window: { start, end, counted_through, source: 'farm_season' | 'requested',
          farm_season: { start, end } | null }      // counted_through = min(end, as_of)
paddocks: [ {
  location_id, name, archived, eligible,
  area: { hectares, display },                      // display in the farm unit ("12.4 ac"); null when no acreage
  npk: {                                            // Locations N / P / K, elemental
    known, partial,                                 // npkKnown, npkPartial
    n_kg, p_kg, k_kg,                               // canonical kg; null = Unknown (never 0)
    n_kg_per_ha, p_kg_per_ha, k_kg_per_ha,          // canonical; null with no acreage or Unknown
    leftover_hay: { skipped_no_npk_percent, skipped_no_weight_or_dm },   // counts, from R1
    display: { heading: 'N · P · K (elemental)',
               n, p, k,                             // formatMeasure(...,'npk'), e.g. "294.4 lb"
               n_per_area, p_per_area, k_per_area,  // formatPerArea(...,'npk'), e.g. "29.4 lb/ac"
               as_fertilizer, as_fertilizer_per_area,   // "As fertilizer: … P₂O₅ · … K₂O" or null
               note }                               // residualNpkNote text, or null
  },
  pasture_dm_eaten: {                               // implied pasture DM removed by grazing; NOT growth
    known, partial, kg, kg_per_ha, counted_days, feed_check_needed,
    display: { dm, dm_per_area }                    // formatMeasure(...,'weight'), formatPerArea(...,'weight')
  },
  bale_grazed: { bale_days, n_kg, p_kg, k_kg, n_kg_per_ha, p_kg_per_ha, k_kg_per_ha, partial,
                 display: { n, p, k, n_per_area, p_per_area, k_per_area } },   // MAP-3; SUBSET of npk, never add
  unknown_reasons: []                               // this paddock's reason codes (below)
} ],
farm_totals: { n_kg, p_kg, k_kg, known, partial,    // aggregatePeriodTotals(rows) NPK, no winter history
               display: { n, p, k } },
display: { heading: 'N · P · K (elemental)', basis: '…one-line plain explanation…' }
```

- `calc_ids`: `['NPK-1', 'MAP-1', 'MAP-3']`. `NPK-1` for deposited N / P / K; `MAP-1` for `pasture_dm_eaten` (it wraps the same `computeLocationMetrics` DM numbers; the tool does **not** call `computeMapHeat`, no bins or ranks); `MAP-3` for `bale_grazed`. The ids are the app's registry names; the tool adds none and registers nothing. If Build drops the `bale_grazed` block (see §3.4), drop `MAP-3` too.
- `display.basis` (fixed text, i18n not needed on the connector): "Deposited by grazing animals, estimated from head, weight and days on each paddock using each class's excretion rates, plus any leftover hay at close; elemental N, P, K; split by paddock area when a move spans several. It is the same figure as the Locations screen." The result must never say "estimate of what the soil holds".
- All keys snake_case through the existing `snake()` helper; `geojson` never returned.
- **One tool call = one `computeLocationMetrics` per paddock + one `aggregatePeriodTotals`**. No per-day output in v1 (the app's per-day numbers are internal to the loop).

### 3.3 Unknown reason codes (strings in `unknown[]` and per paddock)

| Code | When (source field) | Value shown |
|---|---|---|
| `npk-weights-missing` | `npkKnown === false`: every group-day on the paddock lacked a usable average weight | n / p / k null, display "—" |
| `npk-partial-missing-weights` | `npkPartial === true`: some group-days had no weight; known days are summed | the known sum, `partial: true` |
| `leftover-hay-no-npk-percent` | `residualNpkSkippedNoPct > 0` (text: "Leftover hay not counted — feed type has no NPK %") | manure NPK kept; leftover adds 0 |
| `leftover-hay-no-weight-or-dm` | `residualNpkSkippedNoWeightDm > 0` (text: "Leftover hay not counted — feed has no weight or DM %") | same |
| `no-acreage` | `hasArea === false` | totals shown, per-area null |
| `not-a-pasture-paddock` | location is not pasture or mixed-use land | whole row null, `eligible: false` |
| `pasture-dm-unknown` / `pasture-dm-partial` | `dmiKnown === false` / `dmiPartial` (weights or hay readings missing) | `kg` null, or known sum + `partial` |
| `hay-readings-missing` | `dmiHayUnknown` (hay days left out) | partial |
| `feed-check-needed` | `dmiFeedCheckNeeded` | value kept, flagged |
| `farm-timezone-not-set` | from `farmFacts` (existing) | as_of used UTC |
| `lactation-periods-not-included` | 063 not released or the load failed (same gate as `event_feed_outlook`) | NPK and DM computed without lactation periods |

Never-grazed in the window is a **known 0** (`known: true`, "0 lb"), not an unknown (Z1). The tool never converts an unknown to 0 and never fills a missing weight or rate.

### 3.4 Optional block: `bale_grazed` (MAP-3)

Tim asked on 2026-12-02 (t1871s7479) for NPK stats on bale-grazed paddocks ("the 'why' behind bale grazing"). `computeBaleNpk(location, ctx)` (`src/calcs/bale-npk.js`) takes the same ctx and is already registered as `MAP-3`; calling it is cheap and adds no formula. Include it. It is a **subset** of the paddock's `npk` (bale-grazed days plus the leftover hay from those events), so the description must say "do not add to npk". If it slips, Build may ship Part A without it and record the gap; do not block the PR on it.

## 4. Context and tool-description text (so assistants know)

Assistants only see raw tables unless the text points them at the tool. Three small, additive text changes, all in the Build PR:

1. **Tool description** (the `description` in `NAMED_READ_DEFS`, plus the shared `COMMON` suffix):
   > "N, P and K that grazing animals deposited on each pasture paddock over a date window: the same elemental numbers as the Locations screen's N / P / K columns, per paddock and per acre, plus the implied pasture dry matter those animals ate (dry matter eaten, not forage growth). Deposition is calculated from animals, weights, days on each paddock and leftover hay; it is NOT stored in any table. The amendments, manure_batches and soil_tests tables hold only what the farmer typed in (fertilizer or manure applied, lab tests), so an empty one does not mean no deposition. One location_id or every pasture paddock. window_start and window_end default to the farm's season; as_of defaults to the farm's local today."
2. **`context` result:** add an additive `notes` array (strings) with: "Calculated answers (N, P, K deposited per paddock, feed on hand, readiness, feed days left) come from the named read tools, not from tables. Check tools/list before concluding a number does not exist." Build must check `tests/unit/connector/gtho-mcp.test.js` and any `context` shape test; an exact-shape assertion is updated in the same PR, additive only.
3. **`list_tables` / `describe` hint:** an optional `note` on the table info for `amendments`, `manure_batches`, `manure_batch_transactions`, `soil_tests`, `npk_price_history` ("Typed-in records of what was applied or tested. Nutrients deposited by grazing animals are calculated, not stored: use paddock_nutrient_deposition.") via a small map in `catalog.js` next to `COLUMN_MEANINGS`; additive. If `list_tables` tests assert the exact object, update them. This is the exact path the assistant took, so it is in scope.

Do **not** change any existing tool name, schema or result key.

## 5. Parity requirement ("the numbers cannot drift")

1. **Same function, same rows.** The handler imports `computeLocationMetrics`, `aggregatePeriodTotals`, `filterMetricLocations`, `defaultMetricWindow` from `location-metrics.js`, `computeBaleNpk` from `src/calcs/bale-npk.js`, and `formatMeasure` / `formatPerArea` from `utils/units-core.js` (not `utils/units.js`, which reads the browser preference). It calls no calc with different arguments and contains no excretion or rate literal.
2. **ctx parity.** The ctx passed to `computeLocationMetrics` has exactly the keys the Locations screen passes (`calendar-grid.js` `metricCtx`): `events, paddockWindows, groupWindows, memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods, locations, feedEntries, feedChecks, feedCheckItems, batches, feedTypes, batchNutritionalProfiles`, with `locations` = **all** locations (acre shares need peers), `today = as_of`. `observations`, `historicalFeedings`, `historicalAnimalBasis` are not needed for NPK and DM eaten (`observations` only feeds the score; history only the DM strip). The loader needs **one new entity**, `batchNutritionalProfiles → batch_nutritional_profiles` in `READ_TABLES` (`read-rows.js`): that table is already offered by the catalog (it has `operation_id`; offered at stamp 66), so no catalog change.
3. **Parity tests (new, in `tests/unit/connector/named-reads.test.js` or a sibling `paddock-nutrient-deposition.test.js`):**
   - **P1 direct equality.** For a multi-paddock fixture, run the tool through the fake database, and separately call `computeLocationMetrics` with the same mapped rows and window; assert `n_kg / p_kg / k_kg / n_kg_per_ha / … / pasture_dm_eaten.kg / kg_per_ha / counted_days` are `toBe`-equal (no tolerance), and `farm_totals` equals `aggregatePeriodTotals(rows)`. Compare display strings to `formatMeasure` / `formatPerArea` output.
   - **P2 hand check.** One group of 50 head at 545 kg on one 4.05 ha paddock for exactly 14 presence-days at default rates: N 133.525 kg, P 30.52 kg, K 95.375 kg (the NPK-1 example in `src/calcs/core.js`), per hectare 32.97 / 7.54 / 23.55, displays "294.4 lb", "29.4 lb/ac" imperial and "133.5 kg", "33.0 kg/ha" metric.
   - **P3 rules that already have app tests, replayed through the tool:** OI-0279 member-mix rates, #459 default rates for an unknown class, OI-0249 partial weights, OI-0276 leftover hay skipped (counts and notes), #579 close-day morning (reuse the `tests/unit/calcs/move-day-579.test.js` fixture rows), multi-paddock area share and strip `area_pct`, `no_pasture` window keeps NPK, never-grazed paddock is a known 0, no-acreage paddock has null per-area.
   - **P4 MAP-3 parity** (if included): `bale_grazed` equals `computeBaleNpk` on the same rows.
   - **P5 source guard.** Like the "S5 calcs only, no browser store" test: the import walk from `named-reads.js` and `read-rows.js` still reaches no store, DOM helper or `feed-state.js` after the new imports (`location-metrics.js`, `bale-npk.js`, `window-helpers.js` and friends are pure; `utils/units.js` and `fertilizer-equivalents.js` are not, see §7), and a grep test that the handler file has no `0.35`, `0.08`, `0.25`, `excretion` literal.
   - **P6 envelope.** Added to the existing `it.each` shape tests: `as_of`, `calc_ids` is an array, `unknown` is an array, `unit_system`, a `display` object; look-only can call it; begin / finish captured; two-farm isolation (T11 / T13 patterns: another farm's `location_id` is `not_found`; farm B's bot gets B's units and rows).
   - **P7 limits.** `too_large` at more than 10,000 rows in a table (existing pattern); window validation errors; `window_start` without `window_end`; unknown argument rejected.
   - **P8 `tools/list`.** `gtho-mcp.test.js` expected names list gains `paddock_nutrient_deposition` (after `event_feed_outlook`); read-only annotation asserted. `activity-list.test.js`: the new name is classed "looked". Any onboarding test that pins the tool list or count is updated the same way.
4. **Drift alarm.** If a later PR changes the Locations N / P / K math, P1 must fail unless the tool follows automatically (it does, because it calls the same function); the test comment says so. The spec (`V2_CALCULATION_SPEC.md` §4.1 NPK-1) gets one line pointing at the tool in the same Design docs pass that follows the merge.

## 6. Farm scoping, RLS and safety

- Reads only through the bot's PostgREST session: `operation_id` filter, RLS, the `connector_begin_call` gate and the second in-process fence in `read-rows.js`. No service role. No new table, no new column, no new policy.
- Look-only is enough (not in `WRITE_TOOLS`), like the other six named reads. Member names are not involved (the tool returns paddock names and numbers only).
- No row is returned, only calculated numbers and paddock ids / names. No credentials, no `geojson`.
- Cost: `computeLocationMetrics` is heavy and the app wraps a render in a metrics pass. **Build must measure** one call over a prod-sized farm (all paddocks, a full season) against the Supabase Edge Function CPU and wall-time limits, and wrap the **synchronous** per-paddock compute loop in `inMetricsPass(() => …)` (`src/calcs/metrics-memo.js`, pure; the pass is module-level state that is dropped when the callback returns, so never `await` inside it) so group-day demand is memoised across paddocks, as the Locations screen does. If a farm exceeds the limit, return a `too_large`-style error asking for one `location_id`; do not silently truncate.

## 7. Build-gate inventory

**Files Build touches (expected):**
- `src/features/connector/server/named-reads.js` (def, name, handler registration) or a new sibling `src/features/connector/server/nutrient-deposition.js` imported by it (Design prefers the sibling: the file is already 475 lines). Imports to add: `computeLocationMetrics`, `aggregatePeriodTotals`, `filterMetricLocations`, `defaultMetricWindow`, `residualNpkNote` (`location-metrics.js`), `computeBaleNpk` (`src/calcs/bale-npk.js`), `import '../../../calcs/core.js'` (registers `NPK-1`, `ANI-AU`, `ANI-AUD` by side effect), `formatPerArea` (`utils/units-core.js`), `inMetricsPass`.
- `src/features/connector/server/read-rows.js`: `READ_TABLES.batchNutritionalProfiles`.
- `src/features/connector/server/tools.js`: nothing structural (spreads `NAMED_READ_*`); `context` `notes`.
- `src/features/connector/server/catalog.js`: optional table `note` map.
- `src/features/connector/activity-data.js`: add the name to the read-tools list.
- **Oxide line (`as_fertilizer`):** `src/calcs/fertilizer-equivalents.js` imports `utils/units.js` (browser preferences). Either (a) change that one import to `units-core.js` (behaviour identical when `unitSystem` is passed; the existing #462 tests must still pass) and import the file, or (b) import only the exported constants `P_TO_P2O5` / `K_TO_K2O` and format with `units-core`. Build picks (a) unless the import walk (P5) says otherwise. No second copy of 2.291 / 1.205.
- Tests as §5. `tests/unit/connector/fake-supabase.js` seeds for the new fixture entity.
- `PROJECT_CHANGELOG.md` row (Build), `OPEN_ITEMS.md` status flip for OI-0296 (same commit; AGENTS "Closure Discipline").
- **Not touched:** `src/features/events/rotation-calendar/location-metrics.js`, `src/calcs/core.js`, `bale-npk.js`, `window-helpers.js`, any calc. If Build finds it cannot call `computeLocationMetrics` without a code change there (for example a hidden store read), **stop and send Design the exact line**; do not fork the math.

**Migrations:** **none.** No SQL, no RLS, no catalog bump (`CATALOG_SCHEMA_VERSION` stays 63), no `RELEASED_SCHEMA_VERSION` change, **no schema release PR**. Prod stays at 66.

**Deploy:** `gtho-mcp` must be **redeployed** for assistants to see the tool (`tools/list` is served by the function). That is a **Tim go-live card** (Build deploys, Design verifies `tools/list` and one call on the live farm, read-only). The Pages app is unaffected. `gtho-onboarding` imports `tools.js` (`handler.js`, `model-loop.js`), so its bundle carries the new tool and the guided-setup model sees one more read-only tool (`ONBOARDING_TOOL_DEFS`); it is **not** required to redeploy for this change to be correct, and the next `gtho-onboarding` redeploy will carry it. Build confirms no onboarding test pins the tool count or names (see P8). Design records this in the go-live card.

**Docs the same PR depends on (Design, after merge):** `V2_CALCULATION_SPEC.md` §4.1 NPK-1 one-line pointer; `bots/templates/gtho-onboarding` text (§9); `DOCS_MAP.md` connector row (done in this docs PR).

**PR docs block (paste into the code PR body):**
> Docs: `session_briefs/CONNECTOR_PADDOCK_NUTRIENT_DEPOSITION_2026-12-10.md` (OI-0296, branch `docs/connector-npk-deposition`; no SQL, no migration, no calc change). Calcs reused unchanged: `NPK-1` (`src/calcs/core.js`), `computeLocationMetrics` / `aggregatePeriodTotals` (`location-metrics.js`), MAP-1 / MAP-3 (`map-heat.js`, `bale-npk.js`).

## 8. Confirmation: no migration

Everything read is already in the connector's offered tables: `events`, `event_paddock_windows`, `event_group_windows`, `event_feed_entries`, `event_feed_checks`, `event_feed_check_items`, `batches`, `feed_types`, `batch_nutritional_profiles`, `locations`, `animals`, `animal_classes`, `animal_weight_records`, `animal_calving_records`, `animal_lactation_periods`, `animal_group_memberships`, `farm_settings`, `operations`. Verified in `src/features/connector/table-catalog.js`. The only code-side change to row loading is adding `batch_nutritional_profiles` to the loader's own entity map. Compute-on-read, per AGENTS.md "Compute on Read".

## 9. Design follow-ups that this brief creates (not for Build)

- Bump the onboarding bot template (`bots/templates/gtho-onboarding/INSTRUCTIONS.md` line 34 names "six named reads"; it becomes seven) after the code PR merges; the template version and prompt bundle regenerate in Design's own docs pass.
- `V2_CALCULATION_SPEC.md` §4.1 NPK-1: one line, "Connector: `paddock_nutrient_deposition` returns this number per paddock" (after merge).
- DM production per paddock per season: **answered (card t2106s8426, 9:13 AM ET Dec 10) (card Q2):** "Also spec hay harvested and forage growth as new work" → OI-0299 (hay harvested per field) and OI-0300 (forage growth / DM production per paddock), Design specs, not built.
- Reports NPK tab vs Locations drift: **answered (card t2106s8426, 9:13 AM ET Dec 10) (card Q3):** "Yes, queue a small fix (recommended)" → OI-0301.

## 10. Questions for Tim — all answered (card t2106s8426, 9:13 AM ET Dec 10)

**Q1. What should "dry-matter production" mean for the correlation Tim asked for?**
- **A (recommended):** ship now with **DM eaten from pasture** (the Locations DMI and DMI/ac number), clearly labelled as eaten, not grown. Nothing else exists in the app today.
- B: also have Design spec **hay harvested per field** (cut DM from the Harvest screen's quantity × weight × DM %) as a new calc and a second tool or a block, for fields that are cut.
- C: also spec **forage growth** per paddock (needs repeated height readings; sparse today).
Reason for A: it uses an existing, tested calc, answers "NPK versus DM removed" immediately, and does not invent a formula. B or C are new calcs that need his rules.

**answered (card t2106s8426, 9:13 AM ET Dec 10) (card Q2):** "Also spec hay harvested and forage growth as new work" → ship pasture DM eaten now, labelled eaten (A), and spec hay harvested per field (**OI-0299**) and forage growth / DM production per paddock (**OI-0300**) as new work (B + C).

**Q2. Reports → NPK tab uses a different attribution than Locations (equal split across an event's paddocks, closed events only, no leftover hay). Should Design queue a fix so Reports matches Locations?**
- **A (recommended):** yes, queue a small follow-up (calc-only, no SQL) so there is one NPK per paddock everywhere.
- B: leave Reports as is.
The tool follows Locations either way. Ask him on the next card he already gets; no new card for this alone.

**answered (card t2106s8426, 9:13 AM ET Dec 10) (card Q3):** "Yes, queue a small fix (recommended)" → A. Queued as **OI-0301**; brief section CALCS brief §13.

## 11. Acceptance criteria

1. `tools/list` includes `paddock_nutrient_deposition` after `event_feed_outlook`, `readOnlyHint: true`, `intent` required, description as in §4.1.
2. For the P2 fixture the tool returns N 133.525 / P 30.52 / K 95.375 kg and the §5 display strings in both unit systems; for any fixture, every value in `paddocks[].npk` and `farm_totals` is `toBe`-equal to `computeLocationMetrics` / `aggregatePeriodTotals` on the same rows.
3. Default window equals `defaultMetricWindow(as_of, farmSettings)`; explicit windows and `as_of` clipping behave as the Locations screen does; `window_start` alone is a validation error.
4. Unknown, partial and known-0 cases map to the §3.3 codes and are never 0 when unknown; never-grazed is known 0; no acreage gives null per-area and `no-acreage`; a non-paddock `location_id` returns the `not-a-pasture-paddock` row; another farm's id is `not_found`.
5. `pasture_dm_eaten` equals `computeLocationMetrics` `dmiKg` / `dmiPerHa` / `countedDays` and is never named production, growth or yield in any key, display string or description.
6. A look-only connection can call it; one farm's bot never sees another farm's rows; `begin` / `finish` recorded; the import walk reaches no browser store.
7. `context` carries the §4.2 note and `list_tables` / `describe` carry the §4.3 note for the five tables; existing results are otherwise unchanged.
8. The handler has no excretion rate, no unit factor and no formula literal; the oxide factors come from `fertilizer-equivalents.js`.
9. A measured call on a prod-sized fixture finishes inside the function limits (§6), or the PR documents the limit and the `location_id` fallback.
10. `npm test` and lint pass; PR body carries the §7 docs block; no migration, no change under `supabase/migrations`.

## 12. Queue slot (Design position)

See the report to Orchestrator: next **independent** #441 item, ahead of #565 / #566 / #567 / #568 and #572 (all blocked on Design specs or Tim), because it is buildable now (D0, no SQL), it fixes a wrong answer Tim already got, and it has no file overlap with PR D except a trivial `tools.js` / `activity-data.js` adjacency with #565's `bulk_insert` work. Deploy is one Tim go-live card for `gtho-mcp`.
