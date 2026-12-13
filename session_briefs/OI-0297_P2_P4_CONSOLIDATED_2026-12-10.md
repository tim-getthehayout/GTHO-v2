# OI-0297 P2–P4 consolidated: every remaining app calculation readable by the assistant, one Build round, one `gtho-mcp` redeploy

**Date:** 2026-12-10 | **Author:** GTHO Design | **OI:** OI-0297 (folds OI-0296 = the NPK tool)
**Status:** **SPEC'D — READY FOR BUILD** as one consolidated round (two code PRs, one `gtho-mcp` redeploy card at the end). No SQL, no migration, no schema release, no prod write.
**Why:** Tim t2154u (12:06 PM ET Dec 10, via Orchestrator): "should we consolidate the phases to be more effieicent?" Orchestrator told him yes and asked Design to replan P2–P4 as one Build round with one redeploy card, splitting in two only if one PR would be too big to review well. Tim t2148u: it is not worth testing until the assistant can calculate from his data.
**Checked against:** Forgejo `origin/main` `2424e9ce` (docs on code `50278cb6`; OI-0297 P1 = PR #699 merged). Registry dumped in Node: 66 registered calcs, **56 still `connector.planned`** (P2: 6, P3: 39, P4: 11), plus the 11 shown-but-unregistered calcs in spec §4.U. Import walks from each calc module to `src/data/store.js` / `src/utils/preferences.js` were run read-only (results in §4).
**Parent briefs (unchanged, still the detail source):** [CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md](CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md) §6, §8, §10, §11; [CONNECTOR_PADDOCK_NUTRIENT_DEPOSITION_2026-12-10.md](CONNECTOR_PADDOCK_NUTRIENT_DEPOSITION_2026-12-10.md) §3–§7 (the NPK tool contract).

## 0. The new shape in one paragraph

P2 (NPK), P3 (feed) and P4 (animals, cost, milk) become **one Build round of two code PRs**:
- **PR-1 "NPK + feed"** (former P2 + P3): new `paddock_nutrient_deposition`; `event_feed_outlook` extended with event NPK to date; new `herd_intake`; new `stored_feed_budget`; `paddock_readiness` extended with standing forage, capacity and forecast; the FOR-6 equation-text fix.
- **PR-2 "animals + cost + milk"** (former P4): new `group_metrics`; new `farm_costs`; new `milk_summary`.

Both merge before **one** `gtho-mcp` redeploy card (Tim go-live card). Four new tools plus two extended ones expose all 56 planned calcs and all 11 unregistered calcs. After PR-2 merges, no `connector.planned` remains and OI-0297 can close. Design recommends two PRs rather than one because one PR would be roughly 5,000–7,000 changed lines across about 25–35 files (§5); two keep each review inside what Design can check thoroughly as the merge gate.

## 1. Inventory: every calc in P2–P4 and where it becomes readable

Registry `connector.planned` on `2424e9ce`, plus §4.U. "Tool" = the consolidated tool that reports the calc in `calc_ids`.

| Former phase | Calc | Title | Tool (consolidated) | Notes |
|---|---|---|---|---|
| P2 | `NPK-1` | Excretion | `paddock_nutrient_deposition` | inside `computeLocationMetrics` |
| P2 | `NPK-3` | Paddock Attribution (area share) | `paddock_nutrient_deposition` | method inside LOC-1 |
| P2 | `NPK-4` | Amendment NPK | `paddock_nutrient_deposition` (`amendments_applied` block, §3.1) | only the dev audit calls it today; labelled **applied**, never added to deposited |
| P2 | `MAP-1` | Pasture DM per Acre by Paddock | `paddock_nutrient_deposition` (`pasture_dm_eaten`) | |
| P2 | `MAP-2` | Bale-Grazed Days and Hay per Acre | `paddock_nutrient_deposition` (`bale_grazed`) | |
| P2 | `MAP-3` | Bale-Grazing NPK by Paddock | `paddock_nutrient_deposition` (`bale_grazed`) | |
| P2 §4.U | `LOC-1`, `LOC-2` | Locations per-paddock metrics; period totals | `paddock_nutrient_deposition` | register |
| P2 §4.U | `NPK-5` | Event NPK to date (`computeEventNpkToDate`) | `event_feed_outlook` (extend) | store-bound: pure split (§4) |
| P2 §4.U | `NPK-6` | Fertilizer-bag equivalents | `paddock_nutrient_deposition` (`as_fertilizer`) | imports `utils/units.js`: switch to `units-core` |
| P3 | `DMI-1`, `DMI-1a`, `DMI-2`, `DMI-3`, `DMI-4`, `DMI-5`, `DMI-6`, `DMI-7`, `DMI-9` | stored-feed DM consumed, started units, daily target, event daily DMI, pasture vs stored split, daily stored DMI, confinement variance, grass DMI by paddock, implied pasture DMI | `herd_intake` | |
| P3 | `FOR-5`, `FED-7` | Stocking efficiency; feed-check plausibility | `herd_intake` | |
| P3 §4.U | `DMI-10`, `FED-25`, `FED-27` | event DMI actual / measured run-out; event feed days left; hay prorated at close | `herd_intake` (event scope); `FED-25` also stays on `event_feed_outlook` | register |
| P3 | `FED-1`…`FED-5`, `FED-9`…`FED-24` | residuals, delivered, manure remaining, stored-forage cost / fed / pace / last winter / scorecard, fill, plan preview, lock, receipts, budgeted series, variance, batch flag | `stored_feed_budget` | `FED-8` already on `feed_inventory` (keep) |
| P3 §4.U | `FED-26`, `WHT-1` | stored-feed plan summary; winter hay history | `stored_feed_budget` | register |
| P3 | `FOR-1`, `FOR-2`, `FOR-3`, `FOR-6`, `CAP-1`, `SUR-1`, `BRC-1` | standing DM, available AUDs, graze days, forecast standing DM, capacity coverage, quality rating, bale-ring cover | `paddock_readiness` (extend) | FOR-6 text fix (§6) |
| P4 | `ANI-1`, `ANI-2`, `ANI-3`, `ANI-AU`, `ANI-AUD`, `ANI-ADA`, `ANI-LAC` | group totals, animal-days, weaning date, AU, AUD, AUD/ac, dry / lactating | `group_metrics` | ANI-3 DST bug = OI-0302 (separate) |
| P4 §4.U | `REP-1` | bull exposure / preg-check protocol, due windows | `group_metrics` (`reproduction` block) | register |
| P4 | `CST-1`, `CST-2`, `CST-3`, `NPK-2` | feed entry cost, batch unit cost, NPK value per event, fertilizer value | `farm_costs` | |
| P4 §4.U | `MLK-1` | milk per pickup, daily spread, grazing blocks | `milk_summary` | register; dairy gate |

Count: 6 + 39 + 11 = 56 registered planned, plus 11 §4.U = **67 calc entries** become readable in this round (the 5 `UNT-*` / `TIM-*` are already `folded`).

## 2. Tool set (few general tools with a `scope`, not dozens)

All are read-only named reads in `src/features/connector/server/named-reads.js` (or sibling files it imports), same envelope as today: `as_of`, `calc_ids`, `unknown[]`, `unit_system`, canonical metric values plus `display` strings in the farm's units. Every tool takes the standard `intent`.

| Tool | New / extend | `scope` values | Answers |
|---|---|---|---|
| `paddock_nutrient_deposition` | new (OI-0296 contract, unchanged) | — (`location_id` optional) | N / P / K deposited per paddock and per acre, pasture DM eaten, bale-grazed block, fertilizer-bag line, applied amendments block |
| `event_feed_outlook` | extend | — (`event_id` optional) | + `npk_to_date` (NPK-5) per event, labelled "event total" |
| `herd_intake` | new | `event` (default), `group`, `paddock` | Pasture DM eaten and stored feed fed, demand (DMI target), pasture vs stored split, actual vs target, plausibility; per event / group / paddock over a window |
| `stored_feed_budget` | new | `summary` (default), `plan`, `lock`, `scorecard`, `last_winter`, `on_hand` | Feed budget vs plan, lock snapshot, budgeted vs actual on-hand, pace, cost, scorecard, last winter by month, winter hay history; `on_hand` repeats the `feed_inventory` (FED-8) figures by calling the same function, so one budget question needs one call |
| `paddock_readiness` | extend | — (`location_id` optional) + `include: ['forage']`, `forecast_date` | + standing forage DM now, available AUDs, estimated graze days, forecast standing DM at a date with confidence, period capacity coverage, quality rating, bale-ring cover |
| `group_metrics` | new | `group` (default), `animal` | Head, live weight, AU, AUD, AUD/ac, animal-days, daily DMI target, dry / lactating, weaning target dates, reproduction (exposure, preg-check due windows) |
| `farm_costs` | new | `feed` (default), `npk_value`, `batches` | Feed delivery cost, batch unit cost, fertilizer value of deposited NPK |
| `milk_summary` | new | `pickups` (default), `daily`, `grazing` | Per-pickup totals, daily spread, milking-group grazing blocks; only when dairy is visible |

Why not one mega-tool: the scopes differ (paddock-window, event, plan period, animal), and a single tool with every block would return very large results and a description no assistant reads fully. Why not more tools: each new name is another line in `tools/list`, `activity-data.js` and the `context` notes. Thirteen named reads after the round (§2.1) is the balance.

### 2.1 `tools/list` after the round

Today (7 named reads): `animal_reproductive_evidence`, `open_animal_set`, `paddock_grazing_evidence`, `paddock_readiness`, `feed_inventory`, `event_feed_outlook`, `calc_catalog`.
Added (6): `paddock_nutrient_deposition`, `herd_intake`, `stored_feed_budget`, `group_metrics`, `farm_costs`, `milk_summary` → **6 added, 13 named reads**. Extended: `event_feed_outlook`, `paddock_readiness`.

**Onboarding surface (Design decision):** add all 6 new names to `CONNECTOR_ONLY_TOOL_NAMES` (`tools.js` ~49), exactly as P1 did for `calc_catalog`. Reason: the bundled onboarding prompt names exactly the onboarding tools and is Design's template; adding tools there needs a prompt change and a `gtho-onboarding` redeploy. This keeps the round to **one** redeploy (`gtho-mcp`). Adding them to guided setup later is a separate Design follow-up.

## 3. Scope per tool

### 3.1 `paddock_nutrient_deposition` (PR-1) — OI-0296 contract as written

Inputs, output, unknown codes, parity tests and build gate: **CONNECTOR_PADDOCK_NUTRIENT_DEPOSITION brief §3, §5, §6, §7, §11**, unchanged. Summary: `location_id?`, `window_start?` + `window_end?` (both or neither; default = farm season containing `as_of`), `as_of?`. Output per paddock: `npk` (elemental N / P / K, per ha, leftover-hay skip counts, display incl. `as_fertilizer`), `pasture_dm_eaten` (labelled eaten, never production), `bale_grazed`, `unknown_reasons`; `farm_totals`.

**Addition for NPK-4 (Design decision):** block `amendments_applied` per paddock, returned only when `include_amendments: true` (default false): N / P / K from `amendments` / `manure_batch_transactions` applied to that paddock in the window (NPK-4), labelled "Applied by the farmer (fertilizer or manure)". It is **never added** to `npk` (deposited by animals). The block is required (it is how NPK-4 stops being `planned`).

### 3.2 `event_feed_outlook` extension (PR-1)

Add per event `npk_to_date: { n_kg, p_kg, k_kg, value, display }` (for the events the tool already returns: every open event, or the one `event_id`, which may be closed) from a **pure core** of `computeEventNpkToDate` (NPK-5). Today `event-npk.js` reads the store (`getAll`) and `features/events/event-start.js` (also store-bound) and imports `utils/units.js`. Split: pure `computeEventNpkToDateCore(event, rows, { today })` taking `groupWindows, memberships, animals, animalClasses, animalWeightRecords, paddockWindows, npkPriceHistory`; event start via the pure `deriveEventStartDate` (`location-metrics.js`, already imported by `named-reads.js`). The browser `computeEventNpkToDate` becomes a thin wrapper that reads the store and calls the core (parity by construction). Label the block "Event total (all paddocks of this event)"; it can differ from the Locations paddock figure by the untimed-close-day and DST rules (OI-0305 §3.3, §6 follow-up: Design decision pending, not in this round).

### 3.3 `herd_intake` (PR-1)

| Input | Default | Rule |
|---|---|---|
| `scope` | `event` | `event` / `group` / `paddock` |
| `event_id` / `group_id` / `location_id` | all in scope | must be on this farm, else `not_found` |
| `window_start`, `window_end` | farm season containing `as_of` | both or neither |
| `as_of` | farm-local today | days after it are not counted |

Output per row: `demand_dm` (DMI-2 / DMI-3 target), `stored_dm_fed` (DMI-1 / DMI-5, FED-27 close allocation), `pasture_dm_eaten` (DMI-4 / DMI-7 / DMI-9; Locations DMI for paddock scope, via `buildLocationMetricRows`), `split_pct` (DMI-4), `actual_vs_target` (DMI-6, DMI-10 measured run-out on stored-only events), `feed_days_left` (FED-25), `plausibility` (FED-7), `stocking_efficiency` (FOR-5), `started_units` (DMI-1a) where the feed-check sheet shows it. `CALC_IDS.herd_intake` declares every id the tool can compute (sync check 4 compares the declared list with the registry both ways); the result may report that full declared list.

The words "pasture DM eaten" are used everywhere; never "production", "growth" or "yield" (Tim card t2106s8426 Q2: DM production is new work, OI-0300).

### 3.4 `stored_feed_budget` (PR-1)

| Input | Default | Rule |
|---|---|---|
| `section` | `summary` | `summary` / `plan` / `lock` / `scorecard` / `last_winter` / `on_hand` |
| `farm_id` | the operation's farm when there is one | required when the operation has several farms (same rule as the Feed budget screen's farm picker) |
| `as_of` | farm-local today | |

Output by section: plan lines and planned stored DM (FED-26, FED-15–FED-18), lock snapshot, starting on-hand and budget price (FED-19, FED-20), post-lock receipts (FED-21), budgeted on-hand series and variance (FED-22, FED-23), batch budget flag (FED-24), stored-forage cost, fed, pace (FED-9–FED-11), last winter by month (FED-12), scorecard (FED-13, FED-14), winter hay history (WHT-1), residuals (FED-1–FED-3), manure remaining and its NPK (FED-4, FED-5). No plan → `plan: null` with the screen's "no plan" meaning, not an error.

**Composition is store-bound today:** `computeFarmPlanSummary` and `farmCtx` live in `src/features/feed/stored-feed-plan-card.js`, and `currentLockFor`, `demandOptsFromCtx`, `computeFarmForecast` live in store-bound Feed UI files. Build extracts a pure composer (e.g. `src/calcs/stored-feed-summary.js`) that takes rows; the Feed screen calls it with store rows, the tool calls it with loaded rows. No formula is copied.

### 3.5 `paddock_readiness` extension (PR-1)

Add `include: ['forage']` (default off, so existing results are byte-identical) and optional `forecast_date`. Forage block per paddock: standing DM now (FOR-1, from the latest observation), available AUDs (FOR-2), estimated graze days (FOR-3), forecast standing DM at `forecast_date` with `confidence` (FOR-6), period capacity coverage (CAP-1), forage quality rating (SUR-1), bale-ring cover (BRC-1). Loader already has `paddockObservations`, `forageTypes`.

### 3.6 `group_metrics` (PR-2)

Inputs: `scope` (`group` default / `animal`), `group_id?`, `animal_id?`, `window_start?`, `window_end?`, `as_of?`. Output: head, total and average live weight, daily DMI target (ANI-1), membership-weighted animal-days (ANI-2), AU / AUD / AUD per acre (ANI-AU, ANI-AUD, ANI-ADA), dry / lactating status (ANI-LAC), weaning target dates for calves (ANI-3, current behaviour; the DST off-by-one is OI-0302, fixed separately), `reproduction` block (REP-1: bull exposure intervals, preg-check protocol, due windows) reusing the store-free `bull-exposure.js`.

### 3.7 `farm_costs` (PR-2)

Inputs: `section` (`feed` default / `npk_value` / `batches`), `event_id?`, window, `as_of?`. Output: feed entry cost (CST-1), batch unit cost (CST-2), NPK dollar value (NPK-2) and per event (CST-3), using `npk_price_history` (loader entity to add). Prices missing → `unknown: ['npk-price-missing']`, value null.

### 3.8 `milk_summary` (PR-2)

Inputs: `section` (`pickups` default / `daily` / `grazing`), window. Dairy gate: `isDairyVisible` (`src/features/milk/milk-calcs.js`, store-free) false → `unknown: ['dairy_off']`, empty rows. Output from `perPickupTotals`, `spreadDailyTotals`, `milkingGrazingOn`, `summarizeGrazingBlocks` (MLK-1). Loader entities to add: `milkPickups`, `calfMilkFeedings` (staged at 51; released, prod 66).

### 3.9 Registry rule for calcs no farmer screen shows

Some registered calcs have no farmer-screen caller in `src/features/` outside the dev event audit (e.g. `NPK-3`, `NPK-4`, `DMI-3`), and some have none at all (e.g. `FED-4`, `FED-5`, `FOR-5`, `SUR-1`, `DMI-6`, `DMI-7`). They are still registered app calcs, so t2103u covers them: each is reported by the tool in the table in §1 through `getCalcByName(id).fn(...)`, with the same inputs the registry example uses, built from farm rows. After PR-2 the sync test check 3c must find **no** `planned` entry; a new `folded` reason for "catalog only" is **not** introduced.

## 4. Shared plumbing (built once in PR-1, reused in PR-2)

1. **Farm scoping:** rows only through the bot's PostgREST session (`createRowLoader`), `operation_id` filter, RLS, `connector_begin_call` gate, second in-process fence. No service role. Look-only connections may call every new tool (none is in `WRITE_TOOLS`).
2. **Date window helper:** one shared `resolveWindow(args, farmSettings, asOf)` for `window_start` / `window_end` / `as_of`, default `defaultMetricWindow(as_of, farmSettings)`; both-or-neither validation; future windows allowed (0 days). Used by every tool that takes a window.
3. **Units:** canonical metric values plus `display` via `utils/units-core.js` (`formatMeasure`, `formatPerArea`). Never `utils/units.js` (reads browser preferences).
4. **Unknown:** null + reason code, never 0; known-0 stays 0 (Z1).
5. **Store-free server:** import walk from `named-reads.js` and new siblings reaches no `src/data/store.js`, `utils/preferences.js` or DOM helper (existing "S5 calcs only" test). Store-bound compositions to split into pure cores: `event-npk.js` (NPK-5), `fertilizer-equivalents.js` (NPK-6: change its `units.js` import to `units-core.js`), stored-feed plan summary (§3.4). Checked store-free already: `location-metrics.js`, `feed-forage.js`, `feed-run-rate.js`, `event-dmi-actual.js`, `event-feed-days.js`, `stored-feed-plan.js`, `f1-close-allocation.js`, `winter-history.js`, `stored-forage-*.js`, `map-heat.js`, `bale-*.js`, `bull-exposure.js`, `milk-calcs.js`, `register-all.js`.
6. **Loader entities to add** to `READ_TABLES` (`read-rows.js`); all are offered tables with entity modules, so no catalog change: PR-1 `batchNutritionalProfiles` → `batch_nutritional_profiles`, `storedFeedPlans`, `storedFeedPlanRows`, `storedFeedPlanLocks`, `historicalFeedings`, `historicalAnimalBasis`, `batchAdjustments`, `batchLocationBalances`, `amendments`, `amendmentLocations` → `amendment_locations`, `manureBatches`, `manureBatchTransactions`; PR-2 `npkPriceHistory`, `milkPickups`, `calfMilkFeedings`. Staged tables (`STAGED_TABLES`: 45 history, 51 milk, 52 plans, 55 locks, 63 lactation) return `[]` below their stamp: report the matching `*-not-included` unknown code, as `loadOutlookLactationPeriods` does.
7. **Runtime time zone (parity risk):** several day-fraction helpers build local midnights with `new Date(y, m - 1, d)` (`partial-day-demand.js` `localDayStartMs` / `localDayEndMs`, `feed-pools.js` `localInstantMs`), i.e. in the **runtime's** zone. The app runs in the farmer's browser zone; the Edge Function runtime zone is not pinned in the repo (Build confirms it; Supabase Edge runtime is normally UTC). Build must (a) add a parity test that runs the tool path with `TZ=UTC` and the screen path with `TZ=America/New_York` across the 2026-11-01 fall-back day, and (b) if they differ, stop and send Design the exact lines. Do not patch the day math inside a tool.
8. **Performance:** wrap synchronous per-paddock / per-event loops in `inMetricsPass(() => …)` (never `await` inside). Measure one all-paddocks, full-season call on a prod-sized fixture against Edge Function limits; over the limit → `too_large`-style error asking for one id, never silent truncation.
9. **Text for assistants:** each new tool description says the values are calculated, not stored; extend the `context` notes list (additive) with the new tool names; `calc_catalog` `connector.tools` updated so the Calculations screen chip shows the tool.

## 5. One PR or two: **two**, split NPK + feed / animals + cost + milk

Rough diff estimate (changed lines, code + tests), scaled from P1 (#699: 45 files, +2,845 / −203, mostly metadata, one screen, one tool):

| Part | PR-1 NPK + feed | PR-2 animals + cost + milk |
|---|---|---|
| New / extended tool handlers (sibling files) | 3 new + 2 extended ≈ 1,000–1,400 | 3 tools ≈ 700–1,000 |
| Pure-core splits (NPK-5, NPK-6, stored-feed summary) | 300–500 | — |
| Register §4.U calcs (LOC-1/2, NPK-5/6, DMI-10, FED-25–27, WHT-1 / MLK-1, REP-1) + `connector` flips | ~9 registrations ≈ 250 | ~2 registrations ≈ 80 |
| Loader entities, tool lists, activity labels, context notes | ~80 | ~40 |
| Parity + envelope + sync tests | 1,500–2,200 | 800–1,200 |
| **Total** | **≈ 3,100–4,400** | **≈ 1,600–2,300** |

One PR would be ≈ 5,000–7,000 lines over 25–35 files, with five domains' parity tests. That is too big for one thorough Design review as the merge gate, so **two PRs**. The seam is clean: PR-1 owns paddock / event / feed compositions; PR-2 owns animal, cost and milk compositions; they share only the §4 plumbing (window helper, loader entities, text), which PR-1 lands. PR-2 starts after PR-1 merges (or stacks on it with a merge commit, no rebase). Merges one at a time, as always. **No redeploy between them**; one `gtho-mcp` redeploy card after PR-2 merges (§8).

## 6. FOR-6 fix (registry equation text vs code), in PR-1

Flagged in the P1 review (PR #699; PROJECT_CHANGELOG 2026-12-10 row): the FOR-6 `formula` text reads
`forecast_dm_kg = (growth_cm_per_day × days_since_close × effective_area × cover_pct/100 × dm_kg_per_cm_per_ha) + residual_dm_kg`,
while the function (`src/calcs/feed-forage.js` `FOR-6`) computes `(residualHeightCm + growthCmPerDay × daysSinceClose) × effectiveArea × coverPct/100 × dmKgPerCmPerHa`. The residual is a **height added before** the area, cover and density factors, not a DM amount added after. The example was already corrected in P1 (1848 → 2728).

**Design ruling:** the code is right (residual forage left at close is part of standing DM). Build changes only the registry `formula` string to:

`forecast_dm_kg = (residual_height_cm + growth_cm_per_day × days_since_close) × effective_area_ha × cover_pct/100 × dm_kg_per_cm_per_ha`, where `effective_area_ha = area_hectares × area_pct/100` and `days_since_close = round((target_date − observed_at) in days)`; `target_date < observed_at` → `forecast_dm_kg = 0`, `confidence = 'min'`.

Check: example inputs (residual 5 cm, 0.5 cm/day, 21 days, 2 ha, 80 %, 110 kg/cm/ha) → (5 + 10.5) × 2 × 0.8 × 110 = **2728**. Design adds the same equation line to spec §4.3 FOR-6 in the docs pass after PR-1 merges (the spec entry has no equation today). No function change, no number change.

## 7. Order relative to OI-0301, OI-0305, OI-0306 (and OI-0300 A, OI-0304)

| Item | Decision | Why |
|---|---|---|
| **OI-0305** (past-event sheet A + B dedupe + D) | **Before PR-1.** Unchanged. | B changes the Locations NPK loop (shared dedupe). `paddock_nutrient_deposition` calls that loop, so landing OI-0305 first means the tool's Down East acceptance numbers are the deduped ones (G-3 Locations 97.9 lb, not 195.8; after overlap fix 2026-12-10 the Down East data already reads 97.9 because the duplicate row was deleted, OI-0308). Both touch `location-metrics.js` only if Build needs a change there; the OI-0296 brief says stop and ask Design if so. |
| **OI-0301** (Reports NPK → Locations method) | **Stays its own small PR, after OI-0305, beside the round. Not folded in.** | The NPK tool does **not** need OI-0301: `buildLocationMetricRows` already exists (`location-metrics.js` ~1211) and the tool calls it / `computeLocationMetrics` directly. OI-0301 is a user-visible Reports change in `src/features/reports/index.js`; folding it into a connector PR widens review and mixes a screen change with tools. Its parity test (Reports = Locations = connector) can run once PR-1 exists. |
| **OI-0306** (Imported fertility map, `MAP-4`, connector `paddock_imported_fertility`) | **Stays with OI-0306, after the guided-setup / onboarding improvements (Tim t2139u).** Not in this round. | MAP-4 is not built or registered yet; exposing it before the map exists would give the assistant a number no screen shows. The OI-0306 brief already allows it as fields on `paddock_nutrient_deposition` later. Cost: OI-0306 will need its **own** later `gtho-mcp` redeploy card. |
| OI-0300 phase A (`paddock_fertility_response`) | After PR-1 and OI-0301. Unchanged. | Uses the same composition helpers. |
| OI-0304 (default NPK % for untested feed types) | Independent small PR. Unchanged. | Changes leftover-hay NPK on Locations and so on the tool automatically (same function). Down East today: 17 skipped leftover readings; after OI-0304 ≈ +277 lb farm N+P+K. |
| Guided-setup PRs A, B, C | Unaffected. | New tools are connector-only (§2.1), so no onboarding prompt change. |

Net order for #441: OI-0305 → (OI-0301 ∥ PR-1) → PR-2 → **one `gtho-mcp` redeploy card** → OI-0300 A; OI-0306 after onboarding, with its own redeploy.

## 8. The single redeploy card

After **both** PR-1 and PR-2 are merged on Forgejo (and published with the next code publish), Orchestrator brings Tim one card:

> **Card: redeploy `gtho-mcp` for OI-0297 P2–P4 (assistant calc reads).** Both PRs are merged: PR-1 (NPK + feed tools) and PR-2 (animals, cost, milk tools). Redeploying `gtho-mcp` makes 6 new read-only tools live for Farm Assistant: `paddock_nutrient_deposition`, `herd_intake`, `stored_feed_budget`, `group_metrics`, `farm_costs`, `milk_summary`, plus NPK on `event_feed_outlook` and forage on `paddock_readiness`. No SQL, no migration, no data change. Build deploys; Design verifies `tools/list` and the §9 assistant-answer checks on Down East, read-only. `gtho-onboarding` is not redeployed (new tools are connector-only).

If Orchestrator wants Tim to test earlier, PR-1 alone can be redeployed, but that is a second card; Design recommends one.

## 9. Acceptance tests

### 9.1 Parity (every tool)
- For each tool and scope, the tool result run through the fake database is `toBe`-equal (no tolerance) to the same app function on the same mapped rows: Locations rows (`buildLocationMetricRows` / `aggregatePeriodTotals`), event card (`computeEventNpkToDate`), dashboard event card, Feed budget card (`computeFarmPlanSummary` outputs), Animals, Reports cost, Milk.
- Display strings equal `formatMeasure` / `formatPerArea` output in imperial and metric.
- Envelope: `as_of`, `calc_ids` array, `unknown` array, `unit_system`, `display`; look-only allowed; `begin` / `finish` recorded; two-farm isolation; other farm's id → `not_found`; `too_large` at the row cap; unknown argument rejected.
- Import walk reaches no store (S5 test); no rate / factor literal in handlers.
- Sync test: every registered calc has `connector.tools` or `folded`; after PR-2 **no `planned`**; `CALC_IDS` ⇄ registry both ways; spec §4.0 generated block regenerated in the same PR; §4.U entries moved to §4.x when registered (Design prose, docs tip in PR docs block).
- `tools/list` on `gtho-mcp` gains the new names; onboarding tool list unchanged (§2.1).
- Time-zone parity test (§4.7).
- `npm test`, lint, e2e smoke green. No migration, nothing under `supabase/migrations`.

### 9.2 Assistant-answer checks on Down East data (known numbers from the briefs)

Run after the redeploy, read-only, through Farm Assistant on Down East Beef and Lamb, and compare with the screen named.

| # | Ask the assistant | Expected | Source |
|---|---|---|---|
| A1 | "How much N, P and K did my animals deposit on G-1 and G-2 during the Oct 21 – Nov 2 event (56e907d1)?" (paddock scope) | G-1 **193.2 lb** N+P+K; G-2 **183.7 lb**; the two sum to **376.9 lb** (Locations). If it also gives the event total, that is **378.2 lb**, labelled event total (DST Nov 1 / close-day basis) | OI-0305 §2.4 |
| A2 | "What NPK did G-3 get in event 2fc46038 (Mar 4–9)?" | **97.9 lb** (195.8 before; after overlap fix 2026-12-10 the duplicated Cow-Calf group window is deleted in prod, so the live value is 97.9 with or without OI-0305 B). Event-level NPK-5: **116.7 lb** (233.4 before; 116.7 by code with the single row, not re-run on the sheet) | OI-0305 §3.2 |
| A3 | Hand-check fixture (not Down East): 50 head × 545 kg × 14 days, 4.05 ha, default rates | N 133.525 / P 30.52 / K 95.375 kg; "294.4 lb", "29.4 lb/ac" imperial | OI-0296 §5 P2 |
| A4 | "How much hay was fed on G-2, Mar 19–26?" | Say the scope: this event window (a2350cd7) **1,649.9 lb** DM; paddock over those dates **1,649.9 lb** after overlap fix 2026-12-10 (it was 3,474.7 lb incl. the overlapping e00165ae; that event now ends Mar 19). The scopes now agree on Down East; the answer must still name which scope it gives | OI-0305 §4 C. After OI-0308 code (#729, `4d65973a`, 2026-12-13) the fixed data still reads **1,649.9 lb** in both scopes; pre-fix data reads 2,685.6 lb paddock-over-dates |
| A5 | "Which paddocks got the most bale-grazed days in 2026?" | G-2 17; J3-3, G-3, G-4 5 each; 32 bale-grazed paddock-days farm-wide | OI-0306 §7; OI-0300 |
| A6 | "Does leftover hay add NPK on Down East?" | Today: no, 17 leftover readings skipped (no N / P / K % on any feed type). After OI-0304: adds ≈ 277 lb farm-wide | OI-0300 §5.9 |
| A7 | "How much NPK did grazing animals deposit on G-2 in 2026?" | Manure NPK **549 lb** after OI-0308 code (#729, `4d65973a`, 2026-12-13; 549.1); after overlap fix 2026-12-10 it was **550 lb** (549.8; was 569 before the fix; Locations, 2026-01-01 → 2026-12-10 snapshot); J2 793; E-1 701 | OI-0306 §7 "Manure NPK lb" column |
| A8 | Feed / animals / cost / milk | Parity only: no Down East figures are recorded in the briefs. Compare each answer with the Feed budget card, Animals, Reports cost and Milk screens on the same day | — |

Numbers are from read-only prod snapshots on 2026-12-10 and can move if data changes or the GD-41 duplicate-window cleanup is applied; re-read the screen on the test day.

## 10. Ready-for-build checklist

- [x] Tool list and `scope` values fixed (§2, §3).
- [x] Every P2–P4 calc mapped to one tool (§1), including §4.U registrations.
- [x] NPK tool contract exists (OI-0296 brief §3).
- [x] Shared plumbing listed: farm scoping, window helper, units, unknown, store-free splits, loader entities, time zone, performance (§4).
- [x] PR split and seam decided (§5).
- [x] FOR-6 equation text fixed by Design ruling (§6).
- [x] Order vs OI-0301 / OI-0305 / OI-0306 decided (§7).
- [x] One redeploy card wording (§8).
- [x] Acceptance tests incl. Down East answer checks (§9).
- [x] Onboarding surface: new tools connector-only (§2.1).
- [x] Spec headings for the 11 §4.U ids: Design supplies heading + one-line entry text in §12 of this brief; **Build adds those headings in the registering PR** (sync check 1 needs a `**ID:` heading for every registered id) and removes the row from §4.U. Longer prose: later Design docs pass.
- [x] No Tim product question open for this round (§11).

**PR docs block (paste into each code PR body):**
> Docs: `session_briefs/OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md` (OI-0297 P2–P4 consolidated round; branch `docs/oi-0297-p2-p4-consolidated`), `session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md` §6/§8, `session_briefs/CONNECTOR_PADDOCK_NUTRIENT_DEPOSITION_2026-12-10.md` (NPK tool). No SQL, no migration.

## 11. Questions for Tim

**None open for this round.** Design decisions taken here (not product choices): two PRs in one round with one redeploy; new tools connector-only; NPK-4 as a separate "applied" block; FOR-6 text follows the code. Optional, only if Orchestrator wants it: whether Tim wants the new calc reads in guided setup too (would need an onboarding prompt change and a `gtho-onboarding` redeploy).

---

## 12. Spec headings for the §4.U calcs (Build pastes in the registering PR)

Each becomes a `**ID: Title**` heading in the named spec section, with the one-line "Computes" text. Build changes nothing else in the spec except the §4.0 generated block (script) and the §4.U row removal.

| Id | Spec section | Heading | Computes |
|---|---|---|---|
| `LOC-1` | §4.1 NPK | `**LOC-1: Locations Paddock Metrics**` | Per paddock over the Locations window: pasture DM eaten, stored feed, AUD, N / P / K (elemental), bale-grazed days; area-weighted share among open paddock windows each day; open and closed events; leftover hay per OI-0276 (`computeLocationMetrics`). |
| `LOC-2` | §4.1 NPK | `**LOC-2: Locations Period Totals**` | Farm totals row over the Locations paddock set (`aggregatePeriodTotals`); winter hay history adds to the DM side only. |
| `NPK-5` | §4.1 NPK | `**NPK-5: Event NPK to Date**` | Event-level N / P / K to date over every group window of the event (`computeEventNpkToDate`); close-day and DST basis can differ from Locations (OI-0305 §3.3). |
| `NPK-6` | §4.1 NPK | `**NPK-6: Fertilizer-Bag Equivalents**` | Elemental P → P₂O₅ (× 2.291) and K → K₂O (× 1.205) for the "As fertilizer" hover. |
| `DMI-10` | §4.2 DMI | `**DMI-10: Event DMI Actual and Measured Run-out**` | Measured consumption on stored-only event days and the measured-rate run-out line (OI-0280, #655 Part 2). |
| `FED-25` | §4.6 Feed | `**FED-25: Event Feed Days Left**` | End-of-today estimate of feed days remaining for an event (`projectEventFeedDays`). |
| `FED-26` | §4.6 Feed | `**FED-26: Stored-Feed Plan Summary**` | Planned stored DM by date and plan summary (`plannedStoredDmKg`, `summarizeStoredFeedPlan`). |
| `FED-27` | §4.6 Feed | `**FED-27: Hay Prorated by Demand at Close**` | Hay allocated across paddocks / days by demand at event close (`f1-close-allocation.js`). |
| `WHT-1` | §4.6 Feed | `**WHT-1: Winter Hay History**` | Winter hay history from historical basis and feeding rows (#451). |
| `MLK-1` | §4.4 Animal Metrics | `**MLK-1: Milk Totals**` | Per-pickup totals, daily spread and milking-group grazing blocks (#449). |
| `REP-1` | §4.4 Animal Metrics | `**REP-1: Bull Exposure and Pregnancy-Check Windows**` | Bull exposure intervals, preg-check protocol and due windows (OI-0243–0245). |

