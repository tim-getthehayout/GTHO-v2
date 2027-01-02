# GTHO v2 — Calculation Specification

**Status:** APPROVED
**Source:** Prior CALCULATION_REGISTRY.md + interactive design sessions
**Purpose:** Catalog every formula in the app (the code registry is the count: **66 registered calcs** on 2026-12-10, listed in the generated §4.0 index; see the Change Log and OI-0297), MAP-1, MAP-2 and MAP-3; see the Change Log), document the registerCalc() pattern, specify the reference console, and flag v1 bugs to fix. Claude Code implements calculations from this spec.


**Standing rule (Tim t2103u, 2026-12-10, via Orchestrator):** "All calculations done in the app should be available to the assistant. By feed I also mean dm from pasture and stored feed for livestock". Every calculated value the app shows a farmer is readable through a `gtho-mcp` read tool (its own tool or a block in an existing one) computed by the same registered calc, and every registered calc declares how the connector exposes it (`connector` metadata, §1). The registry is the single source of truth for this catalog, the in-app Calculations screen (§2) and the connector's `calc_catalog` tool; a sync test keeps the three in step (brief `session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md` §5).
---

## 1. The registerCalc() Pattern

Every formula in the app is registered via `registerCalc()` before use. This serves three purposes:

1. **Metadata for humans** — agronomists, nutritionists, and Tim can review formulas without reading JS
2. **Test generation** — example values in metadata become the first unit test
3. **Auditability** — every calculation is traceable, versionable, and citable

### 1.1 Registration Interface

```js
// src/utils/calc-registry.js
registerCalc({
  name: 'npkExcretion',
  category: 'npk',
  description: 'Total NPK deposited by animals on a pasture',
  formula: 'N = headCount × avgWeight/1000 × days × nExcRate',
  inputs: [
    { name: 'headCount', type: 'integer', unit: 'head' },
    { name: 'avgWeightKg', type: 'number', unit: 'kg' },
    { name: 'days', type: 'number', unit: 'days' },
    { name: 'excretionNRate', type: 'number', unit: 'kg/1000kg BW/day', configKey: 'npk.nExcRate' },
  ],
  output: { type: 'object', shape: '{ nKg, pKg, kKg }', unit: 'kg' },
  example: {
    inputs: { headCount: 30, avgWeightKg: 545, days: 14, excretionNRate: 0.145 },
    output: { nKg: 33.2, pKg: 9.4, kKg: 31.2 }
  },
  source: 'USDA NRCS Nutrient Management Standard',
  notes: 'v2: per-class rates from animal_classes table. v1 used global rates.'
});
```

### 1.2 Registry API

```js
getAllCalcs()                    // → Calc[] (all registered)
getCalcsByCategory(category)    // → Calc[] (filtered)
getCalcByName(name)             // → Calc | undefined
```

### 1.3 v2 Enhancements (over prior implementation)

- **Type safety:** Input/output type annotations (number, integer, object, date)
- **Unit metadata:** Track units on every input/output for the display conversion layer
- **Precision rules:** Specify rounding per output (e.g., `.toFixed(1)` for feed display)
- **Config keys:** Inputs that are configurable reference their config path for the 3-tier fallback
- **Change history:** Link formula versions to deploy stamps for audit trail

---

## 2. Reference Console (Admin) — the Calculations screen

A non-technical screen in Settings where all registered calculations are displayed. Purpose: allow Tim and advisors to audit formulas without reading code.

**2026-12-10 (Tim t2105u; OI-0297, folds OI-0020):** built as **Settings → Tools → Calculations** (`#/settings/calculations`, deep link `?id=<calc>`), next to the Dev tools row that leads to the dev event audit. It reads only registry metadata and shows id, title, description, equation, inputs with units, output unit, source and ruling, example, screens and whether the assistant can read it. It replaces the Reports "Calc reference" tab. Visibility: every member, not dev-gated (Tim Q1 on card t2106s8426, 9:13 AM ET Dec 10: "Every farm member, like the Reports calc tab today (recommended)"). PDF export below stays later.

### 2.1 Features

- **Grouped by category** — NPK, DMI, Forage, Animal Metrics, Cost, Feed Residual, Time, Recovery, Survey, Unit Conversions
- **Each formula shows:** name, plain-English description, formula, example with inputs/outputs, source citation, notes
- **Searchable** — filter by name or keyword
- **Shareable** — URL links directly to a specific formula for advisor review
- **PDF export** — generate printable document of all formulas, one page per category

### 2.2 Expert Review Workflow

Agronomists and nutritionists can review all formulas by visiting the reference console. All sources are cited. They don't need to see JS — the metadata tells the full story. When a formula needs updating, the change goes through: update registerCalc() metadata → update implementation → update example → tests run automatically.

---

## 3. Configuration System — 3-Tier Fallback

Many formula inputs are configurable. The system uses a 3-tier fallback:

```
Field-level (most specific)  →  Type-level  →  Global (least specific)
```

**Example:** Residual graze height
1. If the location has a forage_type with `min_residual_height_cm` set → use it
2. Else if the operation has a `default_residual_height_cm` → use it
3. Else use the farm_settings global default (10 cm / ~4 in)

### 3.1 Configurable Parameters

| Parameter | Default (metric) | Config Path | Tier 1 (field) | Tier 2 (type) | Tier 3 (global) |
|-----------|-----------------|-------------|-----------------|----------------|------------------|
| N excretion rate | 0.35 kg/1000kg BW/day | npk.nExcRate | — | animal_classes.excretion_n_rate | `DEFAULT_EXCRETION_RATES` in `src/calcs/excretion-defaults.js` (#459) |
| P excretion rate | 0.08 kg/1000kg BW/day | npk.pExcRate | — | animal_classes.excretion_p_rate | Same constant; P and K are elemental |
| K excretion rate | 0.25 kg/1000kg BW/day | npk.kExcRate | — | animal_classes.excretion_k_rate | Same constant; P and K are elemental |
| N price | $/kg (user-set) | npk.nPrice | — | — | farm_settings.n_price_per_kg |
| P price | $/kg (user-set) | npk.pPrice | — | — | farm_settings.p_price_per_kg |
| K price | $/kg (user-set) | npk.kPrice | — | — | farm_settings.k_price_per_kg |
| DM per AUD | derived | forage.dmPerAud | — | — | Derived: farm_settings.default_au_weight_kg × animal_classes.dmi_pct / 100 |
| AU reference weight | 454 kg | animal.auWeight | — | — | farm_settings.default_au_weight_kg |
| Residual graze height | 10 cm | forage.residualHeight | — | forage_types.min_residual_height_cm | farm_settings.default_residual_height_cm |
| Forage utilization % | 65% | forage.utilizationPct | — | forage_types.utilization_pct | farm_settings.default_utilization_pct |
| Recovery min days | 21 | recovery.minDays | paddock_observations.recovery_min_days | — | farm_settings.default_recovery_min_days |
| Recovery max days | 60 | recovery.maxDays | paddock_observations.recovery_max_days | — | farm_settings.default_recovery_max_days |
| DMI % of body weight | 2.5% | animal.dmiPct | — | animal_classes.dmi_pct | NRCS code constant (seeded at onboarding, editable per class) |
| DMI % lactating | 3.0% | animal.dmiPctLactating | — | animal_classes.dmi_pct_lactating | NRCS code constant (seeded at onboarding, editable per class) |
| Weaning age | 180 days | animal.weaningAge | — | animal_classes.weaning_age_days | — |

Unknown-class and missing-rate fallback (#459): `DEFAULT_EXCRETION_RATES = { n: 0.35, p: 0.08, k: 0.25 }` from NRCS AWMFH ch. 4 Table 4-8(b), beef cow in confinement, kg per 1000 kg body weight per day (numerically identical to lb / 1000 lb AU / day); P and K are elemental. Seeded class rates at onboarding are editable per class; goat classes seed at 0.45 / 0.11 / 0.31 (ASAE D384.1 Table 1). The pre-#459 fallback figures 0.145 / 0.041 / 0.136 are retired.

---

## 4. Formula Catalog

### 4.0 Registry index (generated)

Generated from the calc registry by `scripts/gen-calc-index.mjs` (OI-0297 Phase 1). Build regenerates this block, by script only, in the same PR that changes the registry; the sync test fails if it is stale or if the ids below differ from the `**ID:` entries in §4.1–§4.13. Prose entries below stay hand-written by Design. Until the script lands, Design wrote this block from a registry dump of `origin/main` `1b834944` (2026-12-10).

<!-- calc-index:start -->
| Calc | Category | Output unit | Assistant (connector) |
|---|---|---|---|
| `ANI-1` | animal | mixed | `group_metrics` |
| `ANI-2` | animal | animal-days | `group_metrics` |
| `ANI-3` | animal | ISO date | `group_metrics` |
| `ANI-ADA` | animal | AU-days/ac | `group_metrics` |
| `ANI-AU` | animal | AU | `group_metrics`, `paddock_fertility_response` |
| `ANI-AUD` | animal | AU-days | `group_metrics`, `paddock_fertility_response` |
| `ANI-LAC` | animal | status | `group_metrics` |
| `MLK-1` | animal | kg + grazing blocks | `milk_summary` |
| `REP-1` | animal | reproduction windows | `group_metrics` |
| `CAP-1` | capacity | kg / fraction / hours / kg | `paddock_readiness` |
| `CST-1` | cost | $ | `farm_costs` |
| `CST-2` | cost | $/unit | `farm_costs` |
| `CST-3` | cost | $ | `farm_costs` |
| `DMI-1` | dmi | kg | `herd_intake` |
| `DMI-1a` | dmi | units (display .toFixed(1)) | `herd_intake` |
| `DMI-2` | dmi | kg/day | `herd_intake` |
| `DMI-3` | dmi | kg/day | `herd_intake` |
| `DMI-4` | dmi | kg / % | `herd_intake` |
| `DMI-5` | dmi | kg/day | `herd_intake` |
| `DMI-6` | dmi | kg / % | `herd_intake` |
| `DMI-7` | dmi | kg | `herd_intake` |
| `DMI-8` | dmi | kg | `event_feed_outlook` |
| `DMI-9` | dmi | kg DM | `herd_intake` |
| `DMI-10` | dmi | kg DM/day + days | `herd_intake` |
| `REP-2` | dmi | kg DM | folded |
| `REP-3` | dmi | kg DM | folded |
| `FED-1` | feed | % | `stored_feed_budget` |
| `FED-2` | feed | kg | `stored_feed_budget` |
| `FED-3` | feed | kg | `stored_feed_budget` |
| `FED-4` | feed | kg | `stored_feed_budget` |
| `FED-5` | feed | kg | `stored_feed_budget` |
| `FED-6` | feed | kg DM / units / $ | `event_feed_outlook` |
| `FED-7` | feed | kg DM/day | `herd_intake` |
| `FED-8` | feed | kg DM | `feed_inventory` |
| `FED-9` | feed | $ | `stored_feed_budget` |
| `FED-10` | feed | kg DM / $ | `stored_feed_budget` |
| `FED-11` | feed | kg DM/day, % | `stored_feed_budget` |
| `FED-12` | feed | kg DM / $ | `stored_feed_budget` |
| `FED-13` | feed | count / $ / % | `stored_feed_budget` |
| `FED-14` | feed | % | `stored_feed_budget` |
| `FED-15` | feed | kg DM/day | `stored_feed_budget` |
| `FED-16` | feed | kg DM / days | `stored_feed_budget` |
| `FED-17` | feed | batch unit | `stored_feed_budget` |
| `FED-18` | feed | kg DM/day | `stored_feed_budget` |
| `FED-19` | feed | kg DM/day, % | `stored_feed_budget` |
| `FED-20` | feed | kg DM | `stored_feed_budget` |
| `FED-21` | feed | kg DM | `stored_feed_budget` |
| `FED-22` | feed | kg DM | `stored_feed_budget` |
| `FED-23` | feed | kg DM, $ | `stored_feed_budget` |
| `FED-24` | feed | flag | `stored_feed_budget` |
| `FED-25` | feed | days | `herd_intake` |
| `FED-26` | feed | kg DM summary | `stored_feed_budget` |
| `FED-27` | feed | kg DM by day/paddock | `herd_intake` |
| `FED-28` | feed | kg DM | folded |
| `FED-29` | feed | rows | folded |
| `WHT-1` | feed | kg DM by date | `stored_feed_budget` |
| `FOR-1` | forage | kg | `paddock_readiness`, `paddock_fertility_response` |
| `FOR-2` | forage | AUDs | `paddock_readiness` |
| `FOR-3` | forage | days | `paddock_readiness` |
| `FOR-4` | forage | days | `event_feed_outlook` |
| `FOR-5` | forage | % | `herd_intake` |
| `FOR-6` | forage | kg / enum | `paddock_readiness` |
| `FOR-7` | forage | kg DM/ha | `paddock_fertility_response` |
| `FOR-8` | forage | ratio | `paddock_fertility_response` |
| `FOR-9` | forage | kg DM | `hay_harvested_by_field` |
| `MAP-1` | map | kg DM/ha (canonical) | `paddock_nutrient_deposition`, `paddock_fertility_response` |
| `MAP-2` | map | days; kg DM; kg DM/ha (canonical) | `paddock_nutrient_deposition`, `paddock_fertility_response` |
| `MAP-3` | map | days; kg elemental; kg/ha (canonical) | `paddock_nutrient_deposition`, `paddock_fertility_response` |
| `MAP-4` | map | kg elemental; kg/ha (canonical); %; kg DM; days | `paddock_imported_fertility` |
| `MAP-5` | map | kg elemental; animal-days | folded |
| `MAP-6` | map | kg elemental | folded |
| `MAP-7` | map | rows | folded |
| `REP-4` | map | rows | folded |
| `LOC-1` | npk | paddock metrics | `paddock_nutrient_deposition`, `paddock_fertility_response` |
| `LOC-2` | npk | farm period totals | `paddock_nutrient_deposition` |
| `NPK-1` | npk | kg | `paddock_nutrient_deposition`, `paddock_fertility_response` |
| `NPK-2` | npk | $ | `farm_costs` |
| `NPK-3` | npk | kg | `paddock_nutrient_deposition` |
| `NPK-4` | npk | kg | `paddock_nutrient_deposition` |
| `NPK-5` | npk | kg N/P/K + USD | `event_feed_outlook` |
| `NPK-6` | npk | kg (or kg/ha) oxide | `paddock_nutrient_deposition` |
| `NPK-T` | npk | kg N/P/K + skipped counts | `paddock_imported_fertility`, `paddock_nutrient_deposition` |
| `REC-1` | recovery | ISO date | `paddock_readiness` |
| `BRC-1` | survey | sq ft / % | `paddock_readiness` |
| `SUR-1` | survey | classification | `paddock_readiness` |
| `TIM-1` | time | days | folded |
| `TIM-2` | time | days | folded |
| `TIM-3` | time | hours | folded |
| `UNT-1` | unit | converted | folded |
| `UNT-2` | unit | display unit | folded |
<!-- calc-index:end -->

77 registered (the generated §4.0 index, excluding folded rows). Not in this index: §4.P (planned, not built) and §4.U (shown in the app, not yet registered).

### 4.1 NPK Domain (4 formulas)

**NPK-1: Excretion**
- Computes: Total N, P, K deposited by animals on a location
- Inputs: head_count, avg_weight_kg, days, excretion rates (per-class)
- Output: { n_kg, p_kg, k_kg }
- v1 bug: Global rates only. **v2 fix:** Per-class rates from animal_classes table.
- Source: USDA NRCS Nutrient Management Standard
- **Duration input (OI-0238):** callers must derive `days` from **TIM-3 presence** (open/close times → hours ÷ 24), not from TIM-1 inclusive whole calendar days and not from the days-remaining delivery clock. Presence and delivery clocks are intentionally different.
- **Locations close day (#579 / OI-0287, locked 2026-12-04; live when the #579 PR merges):** the `computeLocationMetrics` AUD / NPK loop counts an event's close date from midnight to the #541 Ch1 close instant (`deriveEventCloseTime`; an untimed close counts 0 h) for every group window present at the close or leaving that day, over the Ch1 paddock pool (`eventWindowsOnDate`), with the fraction rounded to 4 dp like other days. Before this, that loop dropped the close-day morning (00:00 → time out). Mid-event sub-moves stay day-granular (#541 R6). Brief `archive/session_briefs/MOVE_DAY_CALC_579_2026-12-04.md`. **Superseded 2026-12-10 (Tim card t2166s8658, OI-0305 E):** a missing start or stop time resolves to 12:00 noon farm-local (`DEFAULT_UNTIMED_TIME`), so an untimed close or open day counts half; "untimed = 0 h" no longer applies.
- **Display (#462):** deposited N, P and K are labelled elemental (`N · P · K (elemental)`). Hover (and equivalent copy) shows fertilizer-bag oxides from `src/calcs/fertilizer-equivalents.js`: elemental P × 2.291 = P₂O₅, elemental K × 1.205 = K₂O. Storage and the NPK-1 numbers stay elemental; this is a label only.

**NPK-2: Fertilizer Value**
- Computes: Dollar value of deposited NPK
- Inputs: NPK quantities (from NPK-1), prices per kg (from npk_price_history)
- Output: value in $
- v1 bug: Uses current prices for all events. **v2 fix:** Price history table per farm (A16 resolved). Query: latest `npk_price_history.effective_date ≤ event date` for the event's farm. Falls back to earliest available row if no history exists before event date.

**NPK-3: Paddock Attribution**
- Computes: Splits event NPK across paddocks proportional to time × effective area
- Inputs: event_paddock_windows (dates + location areas + area_pct), total NPK
- Output: { location_id, n_kg, p_kg, k_kg, duration_hours } per paddock window
- v1 bug: Equal split if acres unknown. **v2 fix:** area_hectares is on locations table; require it for land locations.
- **`duration_hours` (OI-0238):** from **TIM-3** presence (paddock `dateOpened`/`timeOpened` → `dateClosed`/`timeClosed`), never from the estimated days-remaining delivery clock and never from TIM-1×24 whole-day proxies.
- **Strip grazing:** When `is_strip_graze = true`, effective area = `location.area_hectares × area_pct / 100`. Each strip window gets its own NPK attribution based on its duration and effective area. Multiple strip windows on the same location are treated as separate attribution targets.

**NPK-4: Amendment NPK**
- Computes: NPK from fertilizer or manure application
- Inputs: quantity, product NPK%, or manure volume & composition
- Output: { n_kg, p_kg, k_kg }
- v1 bugs: Bag weight hardcoded (make configurable per product); manure density hardcoded as water 8.34 lbs/gal (should be ~8.7 for slurry, make configurable).

**LOC-1: Locations Paddock Metrics**
- Computes: Per paddock over the Locations window: pasture DM eaten, stored feed, AUD, N / P / K (elemental), bale-grazed days; area-weighted share among open paddock windows each day; open and closed events; leftover hay per OI-0276 (`computeLocationMetrics`).

**LOC-2: Locations Period Totals**
- Computes: Farm totals row over the Locations paddock set (`aggregatePeriodTotals`); winter hay history adds to the DM side only.

**NPK-5: Event NPK to Date**
- Computes: Event-level N / P / K to date over every group window of the event (`computeEventNpkToDate`); close-day and DST basis can differ from Locations (OI-0305 §3.3).

**NPK-6: Fertilizer-Bag Equivalents**
- Computes: Elemental P → P₂O₅ (× 2.291) and K → K₂O (× 1.205) for the "As fertilizer" hover.

**NPK-T: Trampled Forage NPK**
- Computes: Elemental N, P, and K returned to the soil from trampled standing pasture on closed grazing paddock windows with a close-out `trample_pct > 0`, using the window's own pre-graze height (`standingDm = preHeight × effectiveArea × (cover ?? 80)% × dmKgPerCmPerHa`, `trampledDm = standingDm × trample_pct ÷ 100`) and per-nutrient `forage_types` N/P/K ÷ 10 with `HAY_NPK_DEFAULTS` fallback by forage-type name (else `mixed`). Skipped stays (no own pre-graze height, no forage density, no area) add 0 and are reported. Does not change pasture DM eaten (Tim card t2823s11154; `TRAMPLE_PERCENT_CLOSEOUT_SCOPE_2026-12-29.md` §3, §7).

### 4.2 DMI Domain (10 formulas)

**DMI-1: Consumed DM from Feed**
- Computes: Total DM consumed from stored feed, adjusted for residual
- Inputs: event_feed_entries (qty, batch DM%), event_feed_check_items (remaining)
- Output: total_dm_consumed_kg
- **CRITICAL v1 bug (fixed by v2 schema):** Residual was applied by array index, not by measurement date. v2 schema fix: event_feed_check_items with absolute remaining per batch per paddock, time-filtered.

**DMI-1a: startedUnits Display**
- Computes: "Started: X units" shown on feed check sheet
- Inputs: last check's remaining + new feed entries since check (time-filtered by check date)
- Output: started_units for display
- **CRITICAL v1 bug (fixed by v2 schema):** Was all-time cumulative. v2 fix: last_remaining + new_since_check. Both main sheet AND move wizard must implement. Display `.toFixed(1)`.

**DMI-2: Daily DMI Target**
- Computes: Total daily DM demand for a group, lactation-aware
- Inputs: head_count, avg_weight_kg, class dmi_pct, class dmi_pct_lactating, lactation status (derived)
- Output: group_dmi_kg_per_day
- v1 bug: No lactation adjustment. **v2 fix:** Per-class `dmi_pct_lactating` on animal_classes, applied when animal is determined to be lactating.
- **#612 / OI-0293 (Part 1 live; Part 2 as built):** the lactation rules below follow `session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md` §2 and §3. Lactation starts at the dam's latest calving; beef, sheep and goat end only when the offspring is weaned (a sold or dead calf does not end it), dairy only at `dried_off_date` (the Dry off button writes it for any breeding female); no forecast from expected calving; blank `dmi_pct_lactating` = the dry `dmi_pct`. One seam (`groupDayMembers` / `groupDayDmi`) carries it to DMI-8, DMI-9, FED-6 and the forecast. Female bulk lots: dated `animal_lactation_periods` (held migration 063, file only) split the lot into lactating and dry members on each day; overlapping periods add; the lactating total is capped at today's lot head count (dated head-count history is OI-0294). Past DMI for female lots changes on read once periods exist.
- **Lactation determination (compute on read, A2; built #612 Part 1 — `lactationStatusOn` — and Part 2 — `splitLotDayMembers`):**
  - Starts at the dam's latest `calved_at` on or before the day. Males are always dry. Individual females use `lactationStatusOn`. Female bulk lots use dated `animal_lactation_periods` (`lactatingHeadsOnLot` / `splitLotDayMembers`); male lots and lots with no covering period stay dry.
  - Beef, sheep and goat stay lactating until all same-day offspring are weaned (`weaned_date`, else `updated_at`). A sold or dead calf does not end it (`DEPARTED_OFFSPRING_COUNTS_AS_WEANED = false`; Q-A1 A).
  - Stillbirth starts dairy only, not beef, sheep or goat.
  - Dairy ends only at `dried_off_date` (the date itself is the first dry day). Dry off is available on any breeding female and writes that field on the latest calving record.
  - If lactating and `dmi_pct_lactating` > 0, use it; otherwise the dry `dmi_pct` (and count the head in `noLactRateHeads`).

**DMI-3: Event Daily DMI**
- Computes: Combined daily DMI for all active groups on an event
- Inputs: Sum of group daily DMI (from DMI-2) per active event_group_window
- Output: total_event_dmi_kg_per_day

**DMI-4: Pasture vs Stored Feed Split**
- Computes: How much DMI came from pasture vs stored feed
- Inputs: total DMI demand (DMI-3), stored feed consumed (DMI-1), optional available pasture DM (FOR-1)
- Output: { pasture_dmi_kg, stored_dmi_kg, pasture_pct }
- Formula (registry, OI-0297 R6): `pasture_dmi_kg = min(available_pasture, max(0, total_dmi − stored_consumed))`; `pasture_pct = pasture_dmi / total_dmi × 100`. Pasture never goes negative and never exceeds the FOR-1 estimate when one is passed; demand beyond it stays with stored feed.
- Note: Mass balance approach — assumes full daily intake met. Reasonable approximation.

**DMI-5: Daily Stored DMI by Date** (registry in `src/calcs/feed-forage.js`; shared split `elapsedDayShares` / `localInstantMs` in `src/calcs/feed-pools.js`; OI-0227 D, PR #79)
- Computes: stored feed consumed on a local calendar date, with each interval between consecutive feed checks (pool readings) spread over local days by real elapsed hours
- Inputs: the pool's feed checks in instant order with remaining quantities; stored DM delivered in each interval (from the earlier check's stamp, up to but not including the later check)
- Output: daily_stored_consumption_kg
- Formula: `intake_i = max(0, DM at check i + DM delivered [i, i+1) − DM at check i+1)`; a delivery at check i's stamp is added after that check and counted in interval i. `stored(d) = Σ_i intake_i × hours(d ∩ interval_i) ÷ hours(interval_i)`
- Rules:
  - **Local days, real hours.** Days are the device's local calendar dates. Instants are built in the local zone from `date` + `time` (`localInstantMs`). Hours are real elapsed hours, so a fall-back day counts 25 h and a spring-forward day 23 h; there is no per-day normalisation to 24 h.
  - **Untimed checks.** A check with no time sits at local midnight (`rowInstant`). Two time-less checks therefore split by whole days and give the old calendar-day values, except across a DST change: untimed Oct 31 → Nov 2 2026 spans 49 h, so Oct 31 takes 24/49 and Nov 1 25/49 of the intake.
  - **Measured days (unchanged).** d is measured only when a check dated ≤ d and a check dated > d exist. The last check's own date is not measured; the part of the last interval that falls on it shows once the next check arrives (DMI-8 keeps the cascade estimate there).
  - **First check's date.** The hours of that day before the first check lie in no interval and take the first interval's hourly rate. When two checks share the first instant, the first positive-length interval supplies that rate.
  - **Same-day pairs count.** Two checks on one date (e.g. 08:00 and 17:00) put that interval's intake on that date. A zero-length interval contributes nothing.
  - **Nulls.** If any interval overlapping d has a null DM, d is null for that pool (`needs_check`). Count units for d are null unless every overlapping interval is counted in the same unit.
  - **One split, both paths.** `poolDailyObservation` uses it (so `poolDailyActual`, DMI-8 pool mode and FED-6 inherit it), and so does the older non-pool bracketed DMI-8 path.
  - Example (two readings only): Oct 31 2026 12:00 → Nov 2 12:00, 49 kg DM eaten over 49 h → Oct 31 = 24 kg (12 h in the interval + 12 h before the first check at the same rate), Nov 1 = 25 kg, Nov 2 not measured.

**DMI-6: DMI Variance (Confinement)**
- Computes: Actual vs expected DMI for confinement events
- Inputs: head_count, avg_weight_kg, days, actual consumed (DMI-1)
- Output: { variance_kg, variance_pct }

**DMI-7: Grass DMI by Paddock**
- Computes: Per-paddock grass consumption using mass balance per paddock window
- Inputs: event_paddock_windows (dates + location), daily DMI (DMI-3), event_feed_entries + event_feed_check_items (stored feed delivered and consumed per paddock, time-filtered)
- Output: grass_dmi_kg per paddock (total DMI for window minus stored feed consumed in that window)
- **Implementation (F1 / OI-0258 / #541):** paddock implied-pasture DMI is computed on read by one memoised event-wide allocation in `f1-close-allocation.js`, and read by `computeLocationMetrics`. The same allocation feeds Locations, the calendar past block and past event sheet, Home Pasture DMI, MAP-1, DMI-8 Actual bars and the Home event card (OI-0280). It is a sweep-line: each hay pool's hay is spread by need inside its own span (Sp-f), then summed per day so demand is counted once. `pasture(d) = max(0, need(d) − hay(d))`; hay over need is reported per day and is not netted across days or groups (11-18 / #515). A pool with known-zero opening carryover starts at its first delivery. Callers with a narrower window or date range take a slice of that event-wide allocation; they never re-spread span hay over their own dates. **#453 / #569 (Mt1 on Locations, 2026-12-02):** Locations uses the same span-fallback as the event chart and MAP-2 on no_pasture-only (flagged-only) days, and takes this location's share among the flagged windows (`acreShareAmong`). Pasture stays 0; stored DMI is the hay eaten. Need stays the herd's computed need, so hay-over-need stays visible (11-18 / #515). An unknown-hay flagged day adds nothing to stored or pasture and marks the row partial; it does not add the full need as strip pasture. Mixed days stay Mx-a. An empty close check is no reading, never remaining 0. Brief: `archive/session_briefs/LOCATIONS_FLAGGED_ONLY_453_2026-12-02.md`. **Ch1 (Tim t1864s7438):** the close day counts up to the close time (event `timeOut`, else last group `timeLeft` / paddock `timeClosed`; untimed close = 0 hours) on every path, the same way the open day counts from the open time. Mid-event sub-move days stay day-granular. FED-6 / DMI-9 still exclude the close day. No migration. **Superseded 2026-12-10 (Tim card t2166s8658, OI-0305 E):** a missing start or stop time resolves to 12:00 noon farm-local (`DEFAULT_UNTIMED_TIME`), so an untimed close or open day counts half; "untimed = 0 h" no longer applies.
- **Move-day link (#579 / OI-0287, locked 2026-12-04; live when the #579 PR merges):** Tim's 11-18 rule is per day and per group, so a group that leaves event A at its close on day D and joins event B on D is one group-day. From the base allocations: `carry = min(hayOver_A(D) × share of the group in A's need on D, pasture_B(D) × share of the group in B's need on D)`; B's pasture on D drops by the carry and A's hay over need on D drops by the same amount. Hay eaten, need and days never move. The carry is 0 when A's day is hay-unknown, B's day is not counted (voided unknown) or is no_pasture-only, or the close is untimed. Applied in `eventAllocationForMetrics` (Locations, Period totals, past blocks and sheet, Home Pasture DMI, MAP-1). The per-event DMI-8 chart and OI-0280 keep per-span values. Existing moves' numbers change on read; nothing is stored. Brief `archive/session_briefs/MOVE_DAY_CALC_579_2026-12-04.md`.

**DMI-8: Daily DMI Breakdown by Date (3-Day Chart)**
- Computes: For a given event and date, the daily DMI allocation across pasture, stored feed, and deficit via a cascade bucket walk, or a status indicating the data isn't available yet. Powers the 3-day DMI chart on both the dashboard card (SP-3) and event detail sheet (SP-2).
- **Inputs:**
  - `event` — the target event
  - `date` — the date to compute for
  - `groupWindows[]` — active group windows on this event (from store)
  - `feedEntries[]` — event_feed_entries for this event (**required**, not optional — drives the stored bucket)
  - `feedChecks[]` — event_feed_checks + event_feed_check_items for this event
  - `paddockWindows[]` — event_paddock_windows for this event (only non-confinement open windows on `date` can contribute to the pasture pool)
  - `locations` — location rows including `type`; `type = confinement` is authoritative even without acreage or with stale forage data / either `noPasture` value
  - `observations[]` — paddock_observations with `type = 'open'` AND `source = 'event'`, preferring `sourceId === pw.id` with fall-through to most-recent (same pattern as capacity line). **NOT `event_observations`** — that table was dropped in migration 029 (OI-0113, 2026-04-20); all event-time observations live in `paddock_observations` with `source = 'event'`.
  - `forageTypes[]` — forage_types (for `dm_kg_per_cm_per_ha`, `utilization_pct`, `residual_height_cm`)

- **Output:** One of five statuses per date:
  - `{ status: 'actual', measured, totalDmiKg, storedDmiKg, pastureDmiKg, deficitKg }` — feed check anchors the stored leg for this date
  - **`measured` (additive, #655 / OI-0295 R4):** `true` when the day's bar values come from something measured — an Al1 `measured` span, a pool observation, or bracketing checks (`actualBars` is set); `false` otherwise. It is also returned on `estimated` days (always `false`). The legacy after-last-check path on old-style feed history (entries without `kind`, check items without a feed type) still returns `status: 'actual'` for days after the last check, but those numbers are calculated, so `measured` is `false`. `status` and every other field are unchanged (feed-days, OI-0280 and the connector keep reading them). `totalDmiKg` on a measured day stays the day's calculated need.
  - **Chart labelling rule (#655):** `renderDmiChart` treats a day as measured only when `status === 'actual'` and `measured !== false` (a caller or fixture that omits the field behaves as `measured = status === 'actual'`). A measured day's label is `storedDmiKg + pastureDmiKg` (hay eaten from the checks plus implied pasture on grazing days; the deficit is not consumption and keeps its own `+N deficit` text), the bar scale is the largest drawn stack, and hay above `totalDmiKg` shows `+N over target`. The `hay N` line on a grazing day with hay below need appears only when stored feed is in play that day (delivered on or before the day and measured by a check); `hay 0` is correct then, and the line is omitted on a pure-pasture day. Any other day draws as a striped estimate labelled with `totalDmiKg` and `(est.) · Forecast`. Nothing is recomputed in the chart.
  - **Measured run-out (#655 / OI-0295 R7, Tim t2052s8194; `projectMeasuredRunout` in `src/calcs/event-dmi-actual.js`, display-only).** On a stored-only event (`computeEventDmiActual` returns `kind: 'stored'`, at least one measured day) whose measured hay-eaten rate is more than 10% off target (`DMI_ACTUAL_AMBER_RATIO`, exactly 10% hidden, rate finite and > 0): residual = the latest check's remaining DM (same snapshots DMI-8 / Al1 use), walked forward from that check's date and time at the OI-0280 `hayKgPerDay` over real elapsed time, adding each later same-event delivery at its own date and time (never counted as on hand at the check; if the hay empties before a late delivery the herd waits and the delivery restocks it, so run-out is the last instant it reaches 0). Returns `{ show, runOutAt, alreadyPast, hayKgPerDay, targetKgPerDay, overPct }` or `{ show: false, reason }`. Hidden for grazing / mixed events, no measured day, a check missing its unit conversion, hay within 10% of target or a zero rate. It does not change `projectEventFeedDays`, FOR-4 inputs, the DMI-8 remaining walk or connector `event_feed_outlook`; the calculated days stay as they are.
  - `{ status: 'estimated', totalDmiKg, storedDmiKg, pastureDmiKg, deficitKg }` — no check, cascade walk from FOR-1-seeded pasture bucket + deliveries-seeded stored bucket
  - `{ status: 'needs_check' }` — the cascade can't run (e.g. required non-confinement pre-graze inputs are incomplete). Null confinement forage alone never causes this status (OI-0209).
  - `{ status: 'no_animals' }` — `totalDmiKg <= 0` on this date (zero active groups). Distinct from `needs_check`: no data is missing, there are just no animals to feed.
  - `{ status: 'no_pasture_data', reason: 'missing_observation' | 'missing_forage_type' }` — required pre-graze observation missing on a non-confinement owning paddock window, OR that land location's `forageTypeId` is null. Distinct from `needs_check`: this is a user-fixable land-data gap with an inline CTA, never a confinement forage prompt (OI-0209).

- **State determination logic (cascade bucket model):**

  **Step 0 — Compute daily demand.** `totalDmiKg` = DMI-3(event, date) — sum of DMI-2 for each group window active on this date. If `totalDmiKg <= 0` → status = `no_animals`, return (no further computation).

  **Step 0b — Partial-day demand fraction (OI-0238, estimated path only).** On the **estimated** cascade path, multiply that day's `totalDmiKg` by a demand fraction before allocating pasture/stored/deficit. Measured DMI-5 path is unchanged.

  - **Middle calendar days** (strictly after `dateIn` and before today / `dateOut`): fraction = **1.0**.
  - **First calendar day (`dateIn`):** fraction = hours from the **first-day clock** to local midnight ÷ hours in that local day (DST-aware; same `localInstantMs` / elapsed-hours family as DMI-5 / OI-0227 D).
    - **First-day clock (Tim lock):** earliest stored-feed **delivery** instant on `dateIn` when at least one delivery exists that day.
    - **Fallback (Tim confirmed 2026-11-20 ~6:16 AM ET — "When animals arrived is fine"):** if no delivery on `dateIn`, use earliest **presence** open — paddock `timeOpened`, else group `timeJoined`; missing time → local midnight (DMI-5 convention).
    - Multiple deliveries on `dateIn`: earliest wins. Delivery before presence open still uses delivery for this estimated first-day fraction.
  - **Today (open event, projection through end of today):** fraction = hours from local midnight through **end of local today** ÷ hours in that day — i.e. still **1.0 for a whole remaining today** when evaluating "through end of today". **No live clock** (OI-0209). The first-day rule and the today rule compose when `dateIn === today`: hours from first-day clock → end of today.
  - **Last calendar day (`dateOut` / close):** fraction = midnight → close instant (event `timeOut`, else paddock `timeClosed` / group `timeLeft` via TIM-3 family); missing time → local midnight convention where TIM-3 / DMI-5 already do. **#541 Ch1:** F1 / location metrics / MAP-1 `countedDays` / DMI-8 Actual bars use this same close-day fraction on every path, not only the estimated cascade. **DST note (2026-12-03):** the fraction is hours ÷ the real local length of that day from `localHoursInDay(date)` (`src/calcs/partial-day-demand.js`), which is 23 or 25 on DST change days, so a full day is always exactly 1 and the hours of a split day sum to 1. Never divide by a fixed 24. **#579 / OI-0287 (locked 2026-12-04, live when its PR merges):** the Locations AUD / NPK loop uses this same close-day fraction (§4.1 NPK-1 note), and a moved group's move day is one pasture day across the closing and new events (DMI-7 move-day link below).
  - Chart bars on estimated days use these same fractions. FOR-4 formula is unchanged; remaining buckets change because first/last demand changes.

  **Step 1 — Gate on pre-graze observation + forage type for non-confinement windows only (OI-0209).**
  - Classify each open window from its `location.type`. Confinement forage data is null by design: confinement contributes **zero pasture** and skips forage type, height, pre/post-graze, recovery and acreage gates, even with stale forage values or either `noPasture` value. Continue stored-feed allocation, checks and removals; never prompt the user to supply confinement forage. Keep displayed confinement forage information visible, greyed out and inactive rather than hidden/suppressed; no editable forage/graze controls or Set-forage CTA. This display treatment must not block the real fed-feed DMI bars or feed calculations.
  - For each **non-confinement** paddock window open on `date`: look up the pre-graze observation on the window's location from `paddock_observations` (filter `type = 'open'`, `source = 'event'`, prefer `sourceId === pw.id`, fall back to most recent).
  - If ANY such non-confinement open window lacks a pre-graze observation with `forageHeightCm > 0` → status = `no_pasture_data`, reason = `'missing_observation'`.
  - If ANY such non-confinement open window's location lacks `forageTypeId` → status = `no_pasture_data`, reason = `'missing_forage_type'`.
  - If a non-confinement observation has `forageHeightCm` but `forageCoverPct` is null → **default cover to 100%** and proceed. Caller surfaces a subtle "(assuming 100% cover — Fix)" hint in the UI. Land-window validation still applies in a mixed event; the confinement exception is per window, not an event-wide bypass.

  **Step 2 — Check for feed check on this date.**
  - If a feed check exists on or bracketing this date, compute `storedDmiKg` via DMI-5 (bracketed: each check-to-check interval's intake spread over local days by real elapsed hours, 23 h / 25 h on DST days; OI-0227 D) or single-check projection (deliveries since check minus current remaining, linearly distributed across days since check).
  - `pastureDmiKg = max(totalDmiKg - storedDmiKg, 0)`; `deficitKg = max(storedDmiKg + pastureDmiKg - totalDmiKg, 0)` handled by clamping — in practice, if `storedDmiKg >= totalDmiKg`, `pastureDmiKg = 0` and any excess is counted as surplus stored (not deficit). **Confinement exception (OI-0209):** never fill a shortfall with invented pasture. For a pure confinement event `pastureDmiKg = 0`; preserve measured stored consumption and report any unmet demand as deficit. In mixed events, only the non-confinement windows can supply pasture.
  - Status = `actual`. Return.
  - **Measured Al1 days (OI-0260, #541):** when the event-wide allocation's kind for `date` is `measured`, the Actual bar uses that day's `storedDmiKg` and `pastureDmiKg` from the allocation (`pasture(d) = max(0, need(d) − hay(d))`, counted once), not a second walk of overlapping `eventSpans` and not unfractioned daily demand minus hay. The cascade remaining buckets on those days consume the same amounts (existing OI-0260 Ch1). Days after the last known span stay on the estimated cascade (Fw0).
  - **Retroactive actual-conversion rule:** when a feed check is added, the PRIOR interval's `storedDmiKg` bars flip from `estimated` → `actual` (the interval between this check and the previous check, or the event start if no previous check). The stored leg is re-derived from deliveries within the interval minus the new check's residual. **Pasture bars in that interval stay `estimated`** — pre-graze observations are too subjective to retroactively promote. This is handled naturally by re-running DMI-8 after a check insertion; the calc itself is pure-functional.

  **Step 3 — Estimated path (cascade walk).** Walk forward from the earliest relevant day (event start OR source event end — see bridge below) through `date`, maintaining two buckets:

  - **Pasture bucket (`remainingPastureDm`):** seeded from `sum(FOR-1(pw))` across non-confinement paddock windows open at walk start. Confinement windows always seed/add zero pasture, even if historical forage values are present. FOR-1 = `(forageHeightCm - residualHeightCm) × dmKgPerCmPerHa × areaHectares × (forageCoverPct / 100) × (utilizationPct / 100)`. Pooled across parallel open sub-paddocks — multiple windows can be open simultaneously.
    - **Sub-move open** during the walk: add `FOR-1(newWindow)` to the bucket on the sub-move's open date (new pasture becomes available).
    - **Sub-move close** during the walk: drop the closed window's remaining pasture from the bucket on the close date (animals lose access). Remaining pasture in the closed window is not carried over.
    - **Per day:** subtract that day's `pastureDmiKg` (computed in step 3c below).
  - **Stored bucket (`remainingStoredDm`):** seeded from `sum(event_feed_entries.quantity × batch.weightPerUnitKg × batch.dmPct / 100)` up to and including walk start. Subtract residuals recorded by the latest feed check before walk start if any.
    - **Per delivery** during the walk: add the delivery's DM to the bucket on delivery date.
    - **Per day:** subtract that day's `storedDmiKg` (computed in step 3c below).

  **Step 3c — Allocate today's `totalDmiKg` via cascade (preference: pasture → stored → deficit):**

  | Pasture remaining | Stored remaining | `pastureDmiKg` | `storedDmiKg` | `deficitKg` |
  |---|---|---|---|---|
  | ≥ demand | any | `totalDmiKg` | `0` | `0` |
  | `0 < p < demand`, stored ≥ shortfall | `≥ (demand - p)` | `p` | `demand - p` | `0` |
  | `0 < p < demand`, stored < shortfall | `< (demand - p)` | `p` | stored | `demand - p - stored` |
  | `≤ 0` | `≥ demand` | `0` | `demand` | `0` |
  | `≤ 0` | `< demand` | `0` | stored | `demand - stored` |

  Decrement buckets by the allocated amounts. Status = `estimated`.

  **Step 4 — Cascade can't run:** If step 3 is unreachable (e.g. event day 1 with observation present but no prior actual days needed to seed a trailing walk — this is rare; the cascade seeds from FOR-1 and runs forward on day 1 with no prior day required) → status = `needs_check`. This fallback exists for legacy data with partial inputs that don't cleanly fit the cascade (e.g. a mid-event observation was edited after the window opened and the walk's starting state is ambiguous).

- **Source event bridge (date-routing, no state carryover):**
  - When the chart's 3-day window extends into a date before `event.dateIn` AND `event.sourceEventId` is set, the chart renders that day by running DMI-8 against the **source event's self-contained cascade** — not by handing state across the boundary.
  - For each date in the 3-day window: `ownerEvent = (date < event.dateIn) ? getById('events', event.sourceEventId) : event`. Run DMI-8 with `ownerEvent` as the target event.
  - **No stored bucket carryover across events.** If the farmer physically moved bales from the source paddock to the new paddock without logging a delivery on the new event, the new event's cascade starts with `remainingStoredDm = 0` on day 1. This matches existing v2 + v1 semantics (deliveries are event-scoped). If a carried delivery matters, the farmer logs it as a delivery on the new event.
  - Chained events (event B sources from event A sources from event Z): routing walks the chain per-date (date-range tests for A and Z independently). Uncommon; tested but not optimized.

- **Sub-move interactions with the cascade:**
  - **Sub-move open** at `openDate`: on the walk, add `FOR-1(newWindow)` to the pasture bucket on `openDate`. If a pre-graze observation exists for the new window, use it; if not, the new window's contribution is 0 (pasture bucket does not grow from an unobserved new window; the `no_pasture_data` gate in step 1 checks all open non-confinement windows, because missing required land observations invalidate the pooled pasture estimate; a confinement window adds zero pasture and does not trigger that gate).
  - **Sub-move close** at `closeDate`: on the walk, drop the closing window's remaining pasture share from the pasture bucket. Remaining pasture is estimated as `initialPastureDm(closingWindow) - sum(pastureDmiKg attributed to closing window during its open period)`. Since the cascade pools pasture, the attribution uses the window's open-day share of the pool (`initialPastureDm_window / sum(initialPastureDm_open_windows)`). Close drops the attributable remainder.
  - **New flow rule — forced feed check on sub-move close when stored feed present.** If `event.hasStoredFeed` is true (any `event_feed_entries` row exists on the event), the Sub-move Close sheet renders a required feed-check card inline and blocks Save until the farmer records remaining stored feed. This strikes a clean actual/estimated boundary at the close date — the prior interval's `storedDmiKg` retroactively converts to `actual`. Pasture bars in that interval stay `estimated` per the retroactive rule in step 2. No pasture observation is forced at close (pasture observations are too subjective to usefully mark a boundary). No stored-feed close prompt (existing Close Event behavior unchanged).

- **Render statuses (presentation layer — `src/ui/dmi-chart.js`):**

  | Status | Bar | Label | CTA |
  |---|---|---|---|
  | `actual` | solid two-stack (green pasture / amber stored) | total, day label | none |
  | `estimated` | striped two-stack (green diagonal / amber diagonal) | total `(est.)`, day label | none |
  | `estimated` with `deficitKg > 0` | striped two-stack + **red segment** atop the stored stack for deficit portion | total `(est.)` with `+X deficit` sub-label, day label | none |
  | `needs_check` | grey short bar, `—` value | "Feed check needed" | none |
  | `no_pasture_data`, `missing_observation` | grey short bar, `—` value | "Add pre-graze" | inline link → Edit Paddock Window dialog (OI-0118) |
  | `no_pasture_data`, `missing_forage_type` | grey short bar, `—` value | "Set forage type" | inline link → Location edit sheet |
  | `no_animals` | blank space at bar height, `—` value | day label only | none |

  Legend: `■ grazing (green)` · `■ stored (amber)` · add `■ deficit (red)` **only when at least one bar in the 3-day window has `deficitKg > 0`**.

- **Display precision:** All kg values display as whole numbers. When a tooltip shows estimated days remaining (e.g., "~1.25 days pasture remaining"), use 2 decimal places per FOR-3 display rule.

- **Composites:** DMI-2 (per-group demand), DMI-3 (event demand), DMI-5 (stored feed spread over local days by elapsed hours), FOR-1 (standing forage DM).

- **v2-only:** No v1 equivalent. V1's chart was purely visual with no source split and no deficit representation.

**DMI-9: Implied Pasture DMI over a Window or Period** (OI-0225, **APPROVED** Tim 2026-11-17 9:18 AM ET via Orchestrator — **registered** in `src/calcs/feed-run-rate.js` (window lane); lanes not yet built are marked below (OI-0297 R4); spec in `session_briefs/IMPLIED_PASTURE_DMI_2026-11-17.md`)
- Computes: farm-wide pasture intake implied by mass balance — predicted herd DMI minus stored feed over the same days — in lb DM/day (herd), lb DM/head/day (per species) and % of demand, split cattle / sheep / total. The farm-wide, multi-day sibling of DMI-4 (event) and DMI-7 (paddock). Headline of the shared run-rate panel (OI-0224) and of the OI-0221 budget view.
- Inputs: the FED-6 inputs (window lane) or the OI-0221 period inputs (period lane); `historical_animal_basis` and `historical_feedings` (045, OI-0222) once applied and written.
- Lanes:
  - **Window lane** (run-rate panel pills 7/14/30/60, `periodStart` clip as FED-6): stored = FED-6 consumed from checks; counted days = FED-6 farm-measured days (earlier check ≤ d < later check; event days dateIn ≤ d < dateOut) **plus no-hay days** (no pool active on any open event, stored = 0 known; not counted if any open event's paddock windows are all confinement, OI-0209).
  - **Period lane** (budget/scorecard months and season): stored = fed (left the stack: deliveries less returns, carries ignored, OI-0221 B) plus `historical_feedings`; counted days = every day with a demand source. Like-for-like with budget and prior year (OI-0221 N).
- Demand(d): `groupWindowsDailyDmiKg(d)` (shared with FED-6 forecast and DMI-8: head × weight × class DMI% — DMI-2 lactation-aware, 2.5 default) plus `historical_animal_basis` rows covering d (head × avg weight × `dmi_pct_snapshot`) only where the linked group (or, with no group, the species) has no open window on d.
- Formula: `signed = Σ demand − Σ stored` over counted days D (netted over the whole window before any floor); `pastureDmPerDay = max(0, signed) ÷ |D|`; `pasturePerHead = pastureDmPerDay ÷ (Σ head ÷ |D|)` per species only; `pasturePct = max(0, signed) ÷ Σ demand × 100`; when `signed < 0`, `overDemandDmPerDay = −signed ÷ |D|` and `overDemandPct = −signed ÷ Σ demand × 100`. Output keeps `signedDmPerDay` / `signedPct`.
- Species: demand by window class/member species or basis species; stored by `historical_feedings.species`, or a pool's daily consumption split across the event's species by demand share.
- Residual: window lane subtracts nothing more (consumed already excludes the close reading; waste between checks stays in, so the figure is a floor); period lane uses fed, which includes waste and leftovers, for every year.
- **Rule:** Unknown, never 0 — no counted day; a counted day with an open window (head > 0) and no usable weight is dropped (reported as counted N of D days); stored feed for a species with no demand source makes that species Unknown and the total "excludes" it; zero demand on all counted days = no animals. Compute-on-read; no stored columns.
- Display: both lanes labelled ("eaten" / "fed"); pasture figure and % in green (pasture identity colour, not a threshold) when above 0, muted at 0; the over-demand line uses no red.
- **Species rows and day basis (#515 Sp1 + Dd1, Tim t1783s7050, 2026-11-28):** each species row reads `<Species> · T DM/head/day · H hay + P pasture · N% from pasture`. avgHead = Σ head ÷ |D|; H = species stored DM/day (after the demand-share split) ÷ avgHead; P = `pasturePerHead`; T = H + P (H and P rounded to 1 decimal first so the row adds up on screen). When species stored > species demand, P = 0, T = H and the row adds "hay over need" (reported, not netted). N% = species pasture ÷ species own demand (not a share of the herd total, so rows do not sum to 100). Unknown when avgHead is 0. A line under stored eaten reads "Averaged over |D| counted days: M with hay measured, K with no hay" (zero clauses dropped), and the run-rate line carries "over M measured hay days", because the run rate averages over measured days only while DMI-9 averages over all counted days. Output adds per species `avgHead, hayPerHeadKg, totalPerHeadKg, hayOverNeed` (derived; the math is unchanged).
- **Zero-demand no-hay days dropped (#518 Zd1, Tim t1789s7081, 2026-11-28; ruling https://git.sarnford.com/Homelab/GTHO-v2/issues/518#issuecomment-2109):** a day leaves a species' counted days |D| when that species' DM demand is 0 **and** no stored feed was eaten or measured for it that day. The herd total uses the same rule at herd level (zero total demand and no hay). A zero-demand day with hay still counts and reports as hay over need. avgHead, H, P, T, N% and the Dd1 counts (K = no-hay days with demand) use the reduced set. The run-rate "over M measured hay days" caption is unchanged.
- Example (illustrative, 17c, period lane, cattle): Dec 2025 demand 47,548 lb DM, fed 67,094 → signed −19,546 → pasture 0 lb/day, 0%; stored over demand 630.5 lb/day (41.1%). Oct 2025: 47,548 − 31,897 = 15,651 → 504.9 lb DM/day, 6.39 lb/head/day (79 head), 32.9%.

**DMI-10: Event DMI Actual and Measured Run-out**
- Computes: Measured consumption on stored-only event days and the measured-rate run-out line (OI-0280, #655 Part 2).
- **Short interval (OI-0368):** the latest interval is measured in real elapsed time. When it is shorter than the FED-7 minimum of 12 hours, DMI-10 uses the event-level average from the event opening through the latest reading, capped at the close when the event is closed. If that event window is also shorter than 12 hours, there is no estimate (`interval_too_short`). Event-scope `herd_intake` reports `actual_vs_target.basis` as `latest_interval`, `event_average`, or null when there is no estimate.

**REP-2: DMI by Group**
- Computes: pasture DM eaten and stored DM fed per group over a date range, the same allocation herd intake uses for a group. Head is the live head count on the last counted day. Historical winter rows are not included.
- Output: one row per group `{ groupId, name, headCount, pastureKg, storedKg, totalKg, countedDays, known, partial, hayUnknown, feedCheckNeeded }`.

**REP-3: DMI by Animal**
- Computes: pasture DM eaten and stored DM fed per animal over a date range by splitting each event-day F1 allocation across live groups by `groupDayDmi` demand, then across live group members by member demand (`weightKg × classDmiPctFor(cls, lactating) / 100`), with head-weighted fallback (`estimatedWeight`) when weight is missing. Composite lots report lot total and per-head average; 045 historical rows stay group-only; unallocated intake is reported separately.
- Output: `{ rows, unallocated, historicalGroups, groupAllocated }`.

### 4.3 Forage Domain (9 formulas)

**FOR-1: Standing Forage DM**
- Computes: Harvestable dry matter available for grazing
- Inputs: forage_height_cm (from paddock_observations), residual_height_cm, area_hectares, forage_cover_pct, dm_kg_per_cm_per_ha (from forage_types)
- Output: available_dm_kg
- v1 bug: Utilization % was global. **v2 fix:** Per-forage-type utilization_pct.
- **Strip grazing:** When computing for a strip window (`is_strip_graze = true`), use effective area = `area_hectares × area_pct / 100`. Each strip's standing forage and estimated graze days are scoped to its portion of the paddock.

**FOR-2: Available AUDs**
- Computes: Animal unit days a location can support
- Inputs: available_dm_kg (FOR-1), dm_per_aud_kg
- Output: available_auds

**FOR-3: Estimated Graze Days**
- Computes: How many days a group can graze a location
- Inputs: available_dm_kg, group_dmi_kg_per_day (DMI-2)
- Output: days (number, 2 decimal places) = `Math.round((available_dm / group_dmi) * 100) / 100`
- **Display rule:** Always show 2 decimal places (e.g., `1.25`, `3.00`). Applies everywhere this value is rendered — dashboard card, event detail, move wizard capacity line.
- v1 bug: Used `Math.floor()` returning integers — lost precision on fractional days. **v2 fix:** 2 decimal places.
- Rounding (OI-0297 R5): `days = round2(available_dm_kg / group_dmi_kg_per_day)` (two decimals, as built and shown, e.g. 8.8). The registry formula string `floor(...)` and `output.type: integer` are wrong and Build corrects them; behaviour does not change.

**FOR-4: Days Remaining (Active Event)**
- Computes: How many more days animals can stay on current location
- Inputs: Consumed to date, remaining stored DM, current forage estimate
- Output: days_remaining (number, 2 decimal places) — same precision rule as FOR-3
- **Pure confinement (OI-0209):** pasture is zero. Dashboard and Event Detail use one shared event-scoped projection: run the existing DMI-8 cascade through the end of today, including this event's feed deliveries/removals, check re-anchors and changing group demand, then use FOR-4 on the projected remaining feed with zero pasture. Do not substitute farm-wide Feed-screen inventory/days or the dashboard's non-daily feed-mass fallback. No implicit cross-event feed carryover.
- **Display / validity:** replace the active confinement pasture-capacity/AUDs/ADA claim with **"Est. feed remaining: ~N days"** while retaining forage information greyed out and inactive, without invented pasture values; the feed line is labelled **end-of-today daily-model estimate**. Retain the existing 2-decimal precision rule. Show a number only with valid required feed/DM/weight inputs and finite positive demand; hide it for missing/invalid inputs or zero demand. Valid empty/depleted feed shows **0**, not an input prompt. Only this feed-days estimate line is hidden for invalid inputs; confinement forage information stays visible, greyed out and inactive. No live clock countdown, fabricated pasture or persisted estimate. Pure-pasture behavior and land-window validation in mixed events remain unchanged.
- **Partial-day estimated demand (OI-0238):** when the shared DMI-8 → FOR-4 projection walks estimated days, apply DMI-8 Step 0b fractions (delivery clock on dateIn when a delivery exists; presence fallback otherwise; last-day close; today through end of today). Acceptance for the motivating E event with delivery at 15:00: remaining after end of today ≈ **3.61** (2 decimals), not the prior whole-day **2.98**. Measured DMI-5 unchanged.
- **Pasture / mixed capacity line (OI-0238 option A):** the green `Est. capacity: … · ~N days remaining` line must carry the same end-of-today / **"~N days after today"** meaning as the confinement feed-remaining label (see UX §17.7).

**FOR-5: Stocking Efficiency**
- Computes: Actual AUDs used vs estimated AUDs available
- Inputs: Actual (head × weight × days), estimated AUDs (FOR-2)
- Output: efficiency_pct

**FOR-6: Forecast Standing DM at Date**
- Computes: Projected standing dry matter for a paddock at a future date, used by the rotation calendar's future forecast blocks
- Inputs: most_recent_close_observation (`observed_at` — dated at the linked paddock window close in the farm time zone, blank = 12:00 noon — residual height, forecast growth model from forage_types), recovery_min_days, recovery_max_days (REC-1 inputs), target_date, area_hectares, forage_cover_pct
- Output: `{ forecast_dm_kg, confidence: 'min' | 'mid' | 'max' | 'past_max' }` — `confidence = 'min'` when `target_date ≤ earliest_return`, `'mid'` when between min and max recovery, `'max'` when at window_closes, `'past_max'` when beyond
- **Rule:** `target_date < observed_at` is invalid — this formula is forecast-only. For present DM use FOR-1.
- **Strip grazing:** Same rule as FOR-1 — each strip has its own close observation and its own forecast curve. The whole-paddock forecast = sum of strip forecasts at `target_date`.
- **Used by:** rotation calendar Estimated Status View (gradient rendering) and CAP-1 (demand-side coverage).

**FOR-7: Pasture DM Utilised (production proxy)**
- Computes: Season pasture dry matter eaten per eligible paddock (stored feed already subtracted), normalised by area and pasture AU-days (OI-0300 phase A; Tim t2125u / t2126u Dec 10, 2026; anchor Design default A).
- Inputs: pasture_dm_eaten_kg (from computeLocationMetrics over the season window), area_hectares, pasture_auds (presence AU-days on pasture days only, not reduced by 1 − s; flagged-only bale days excluded), hay_on_grazing_days_kg (flagged-only bale days excluded from both hay and denominator).
- Output: `{ pasture_dm_eaten_kg, pasture_dm_eaten_per_ha, pasture_auds, pasture_auds_per_ha, dm_per_aud_kg, first_visit_dm_per_ha, grazing_visits, pasture_days, rest_days_mean, stored_feed_share_pct }`.
- **Label rule:** Always called pasture DM eaten / utilised (a proxy), never true forage harvest.

**OI-0366:** fertility residual credit for a close reading excludes feed carried out right after the close. A close-reading item credits remaining minus later pool_removal rows on the same event, location and feed type that are paired with a pool_carry, not below 0. Standalone residual rows are unchanged. Read-time only.

**FOR-8: Lagged NPK vs Pasture DM Eaten (fertility response)**
- Computes: One row per eligible paddock per season pairing prior-window animal-deposited NPK (manure + leftover hay via `residualCredit`, plus bale-grazed subset `MAP-3` / `baleDays`) against season `FOR-7` pasture DM eaten per area, relative `production_index` against the median of valid paddocks (needs ≥3 valid), validity flags/status, optional pre/post `FOR-1` readings check, and `farm_summary` with within-season Pearson correlations `r` (N/ha), `r_p`, `r_k` (shown only when ≥5 valid paddocks, labelled "One season, not proof.").
- Lag window: `[anchor − lag_months, anchor − 1 day]` (month subtraction clamped to month end); anchor defaults to `first_graze` (first counted pasture day in season) or `season_start`; `lag_months` 6–24 (default 12).
- **Used by:** Reports → Response tab and connector read `paddock_fertility_response`.

**FOR-9: Hay harvested per field**
- Computes: Hay harvested per field per farm season (farm season default, calendar year Jan 1 – Dec 31 when unset), with cuttings listed in order (numbered ascending, unrecorded last): as harvested (count by unit and weight when known) with dry matter beside it, and DM per area when the field has an area (`OI-0299`, Tim card t2641s10410 Dec 23, 2026).
- Valuation: Reuses `valueHarvestRow` unchanged (weight = row, else batch; DM % = row, else batch, else feed type; feed type `defaultWeightKg` never used). Missing weight or DM % stays unknown (`null` + reason, never `0`); mixed units are never combined; partial totals are flagged.
- **Label & pairing rule:** Stands on its own as hay harvested and DM. Never added to pasture DM eaten, never combined into a "DM removed" total, and never labelled "production", "growth" or "yield".
- **Used by:** Reports → Hay harvested tab and connector read `hay_harvested_by_field`.
- **Season gaps and unnamed fields:** A dated harvest in the gap between two farm seasons stays out of every season total. It is counted in `outsideSeasonRows` / `outside_season_rows` on the season just before the gap, and `harvest_outside_season` is added to `unknown`. Undated rows stay in `undatedRows` / `undated_rows`. The Hay harvested tab shows a text note for each non-zero count, including when the season is empty. Fields with no name sort after named fields. `dm_pct_source` is unchanged when the weight is missing (F6, works as intended).

### 4.4 Animal Metrics Domain (7 formulas)

**ANI-1: Group Totals**
- Computes: Aggregated head count, total live weight, daily DMI target
- Inputs: Individual animals or class entries with weights, class dmi_pct
- Output: { total_head, total_weight_kg, total_dmi_kg_per_day, avg_weight_kg }

**ANI-2: Membership-Weighted Animal Days**
- Computes: Precise animal-days accounting for mid-event joins/leaves
- Inputs: event_group_windows (join/leave dates), event date range
- Output: animal_days per group window
- Note: Most accurate AUD basis — should be default in v2.

**ANI-3: Weaning Target Date**
- Computes: Expected weaning date for calf
- Inputs: birth_date, weaning_age_days (from animal_classes)
- Output: target_date
- v1 bug: Hardcoded by species. **v2 fix:** Configurable per class.

**ANI-AU: Animal Units** (registry `src/calcs/core.js`; added to the spec 2026-12-10, OI-0297 R8/R9)
- Computes: Convert head count + average live weight to Animal Units
- Inputs: headCount (head), avgWeightKg (kg)
- Output: AU
- Formula: `au = (headCount × avgWeightKg) / 453.6`
- Source: 1 AU = 1000 lb base cow = 453.6 kg (USDA NRCS standard)

**ANI-AUD: Animal-Unit-Days** (registry `src/calcs/core.js`; added to the spec 2026-12-10, OI-0297 R8/R9)
- Computes: Animal-Unit-Days for a window — AU multiplied by duration in days
- Inputs: au (AU), days (days)
- Output: AU-days
- Formula: `auds = au × days`
- Source: Standard livestock accounting

**ANI-ADA: AU-Days per Acre (stocking density)** (registry `src/calcs/core.js`; added to the spec 2026-12-10, OI-0297 R8/R9)
- Computes: Stocking density expressed as AU-days per acre
- Inputs: auds (AU-days), areaAcres (acres)
- Output: AU-days/ac
- Formula: `adaPerAc = auds / areaAcres`
- Source: Standard pasture accounting

**ANI-LAC: Dry / Lactating Status** (registry `src/calcs/lactation.js`; added to the spec 2026-12-10, OI-0297 R8/R9; renamed from `Lactation status` in OI-0297 P1, PR #699 — the registry still resolves `Lactation status` as an alias for one release)
- Computes: Derived dry or lactating status of one animal on a day, from calving and weaning records
- Inputs: animal (animals row), dateStr (YYYY-MM-DD), ctx ({ calvingRecords, animals, animalClasses })
- Output: status
- Formula: `lactating from latest calved_at ≤ day until dried_off_date, or (non-dairy) until all same-day offspring are weaned; stillbirth starts dairy only; a departed calf does not end it (Q-A1 A)`
- **Calving day (OI-0360):** a `calvedAt` stored at exactly noon UTC is a date-only value and reads as its UTC calendar date in every zone, including UTC+14. Any other `calvedAt` instant keeps the farm-local calendar day.
- Source: V2_CALCULATION_SPEC.md §4.2 DMI-2; session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md
- **MCP animal reads (OI-0367):** `list` and `get` on `animals` return derived `lactating` and `lactating_heads` for today in the farm's time zone, through `lactationStatusOn` and `lactatingHeadsOnLot`. `describe` lists both in `derived_fields`. Nothing is stored.

**MLK-1: Milk Totals**
- Computes: Per-pickup totals, daily spread and milking-group grazing blocks (#449).

**REP-1: Bull Exposure and Pregnancy-Check Windows**
- Computes: Bull exposure intervals, preg-check protocol and due windows (OI-0243–0245).

### 4.5 Cost Domain (3 formulas)

**CST-1: Feed Entry Cost**
- Computes: Cost of feed deliveries
- Inputs: event_feed_entries quantities, batch cost_per_unit
- Output: cost in $

**CST-2: Batch Unit Cost**
- Computes: Unit cost of a batch (bidirectional)
- Inputs: cost_total, quantity_original
- Output: cost_per_unit

**CST-3: NPK Value per Event**
- Computes: Dollar value of NPK deposited during an event
- Inputs: NPK quantities (NPK-1), prices (NPK-2)
- Output: value in $
- Same price history lookup as NPK-2.

### 4.6 Feed Residual Domain (24 formulas)

**FED-1: Effective Feed Residual**
- Computes: Current remaining feed from latest check
- Inputs: event_feed_check_items (remaining_quantity), total delivered
- Output: remaining_pct per batch per paddock
- Same-instant rule: at an identical timestamp the check comes first and a delivery at that timestamp is added after it. Sites S1–S8 are listed under `getLiveRemainingForMove` below.

**FED-2: Feed DM Delivered to Date**
- Computes: Total DM delivered to a paddock by a cutoff date
- Inputs: event_feed_entries filtered by date ≤ cutoff, batch dm_pct, weight_per_unit_kg
- Output: total_dm_kg
- **Rule:** Time-filtering is critical. Do not count future deliveries when computing past checks.

**FED-3: Organic Matter Residual**
- Computes: OM remaining from feed
- Inputs: remaining DM, ash correction factor (OM ≈ DM × 0.93)
- Output: om_kg

**FED-4: Manure Batch Remaining**
- Computes: Volume of manure left to apply
- Inputs: Total volume, applied volumes from transactions
- Output: remaining_kg (min 0)

**FED-5: Manure Batch Remaining NPK**
- Computes: NPK composition of remaining manure
- Inputs: Total NPK, remaining volume ratio
- Output: { n_kg, p_kg, k_kg }

**FED-6: Feed Run Rate from Feed Checks** (`src/calcs/feed-run-rate.js`, OI-0224)
- Computes: farm-wide run rate over a trailing window from feed checks: consumed and residual (left at close) in count units, kg DM and $, plus stored DMI actual vs forecast. Pure (no store or clock reads); one shared calc for the Feed Day Goal card and the OI-0221 scorecard (shared panel `src/features/feed/run-rate-panel.js`).
- Inputs: `today` (YYYY-MM-DD); `days` (7, 14, 30 or 60; default 30); `periodStart` (optional, clips the window start); `events` (`{ id, dateIn` (derived start), `dateOut }`); `entries`, `checks`, `items`, `batches`, `feedTypes` (FA-26 pool replay rows); `groupWindows`, `memberships`, `animals`, `animalWeightRecords`, `animalClasses` (forecast rows).
- Output: `{ days, windowDays, start, end, measuredDays, lastMeasuredDate, hasChecks, rate: { dmKgPerDay, unitsPerDay, forecastDmKgPerDay, pctOfForecast }, consumed: { dmKg, units, cost, unpricedDmKg, includesPartialDays }, residual: { dmKg, units, cost, unpricedDmKg, eventsClosed, closesWithoutReading, knownPools, unknown }, byEvent: [{ eventId, closed, consumed, residual, closeWithoutReading }] }`
- Formula:
  - Measured pool-day d: the pool's checks bracket d with earlier check date ≤ d < later check date (`poolDailyObservation(input, d)`, the `poolDailyActual` / DMI-8 convention); daily DM = DMI-5 for that pool on d: each check-to-check interval's intake (DM at earlier check + DM delivered between − DM at later check, floored at 0) spread over local days by real elapsed hours (OI-0227 D, PR #79; previously ÷ calendar days). Event days run `dateIn ≤ d < dateOut` (close day excluded, as group windows' `dateLeft`). A pool is active on d when measured or still holding feed after replay through the end of d.
  - Farm-measured day: at least one active pool and every active pool measured. `rate` = Σ DM (and count units) on farm-measured days ÷ measured days; `consumed` = Σ over every measured pool-day (`includesPartialDays` when that exceeds the farm-measured sum).
  - Count units only for bale, sq bale and bag, when the interval is verified in one count unit; ton, kg, lb and mass-based pools add to DM only.
  - Residual: for events whose `dateOut` falls in the window, each pool's amount after full replay (close reading less later removals) where a close reading covers it. A pool holding feed with no close reading, or without a DM conversion, is unknown and counted in `closesWithoutReading`; with no known pool the residual is `unknown` (DM and $ null), never 0.
  - $: a pool's DM × the delivery-weighted $/kg DM of the batches delivered into it (`poolDmPrices`; recorded `cost_per_unit`, $56/bale fallback for round-bale batches with no cost); unpriced DM is reported, never $0.
  - Forecast: `groupWindowsDailyDmiKg` (shared with DMI-8: head × weight × class DMI% — DMI-2 lactation-aware, 2.5 default) averaged over the same measured days; `pctOfForecast` = actual ÷ forecast × 100.
  - **Inherited hours-based split (PR #79).** FED-6 has no split of its own; it sums DMI-5 day values. So `consumed` is no longer the exact sum of check-to-check intakes: a window containing a pool's first check adds the hours of that date before the check at the first interval's rate (up to one day of feed), and the hours of the latest check's own date wait for the next check. The measured-day set is unchanged. Test fixture: 11 → 11.4 bales.
- **Rule:** no estimates fill unmeasured days. Compute-on-read; no stored columns.

**FED-7: Feed-Check Plausibility** (`src/calcs/feed-check-plausibility.js`, OI-0227 B, PR #77; spec: `archive/session_briefs/FEED_CHECK_PLAUSIBILITY_2026-11-17.md` §3.1)
- Computes: a non-blocking warning when a proposed pool reading implies an implausible stored-feed intake on either neighbouring interval, compared with the event's expected daily DMI. Pure (no DOM, writes or clock); it does not change daily bar allocation.
- Inputs: `poolInput` (`eventId`, `entries`, `checks`, `items`, `batches`, `feedTypes`, with the proposed check already in it); `proposedCheck` (`{ id, date, time }`); `event`, `paddockWindows`, `locations` (pasture vs confinement); `groupWindows`, `memberships`, `animals`, `animalClasses`, `animalWeightRecords` (expected demand).
- Output: `[{ poolKey, interval: { from, to }, impliedDmKgPerDay, expectedDmKgPerDay, pct, kind: 'low' | 'high' | 'negative' }]` in kg DM/day; empty when nothing warns.
- Formula:
  - For each pool on the proposed check, evaluate both neighbouring intervals in instant order, prev → this and this → next, so edits and inserts check both sides.
  - `impliedDm = prevRemainingDm + Σ stored DM fed into the pool in (prev, new] − newRemainingDm` (replay up to and including the later instant, without the later reading, minus the later reading).
  - `impliedDmKgPerDay = impliedDm ÷ (elapsedHours ÷ 24)`; elapsed hours are real hours between the two local instants (DST-aware).
  - `expectedDmKgPerDay` = `groupWindowsDailyDmiKg(d)` averaged over the interval's local days, weighted by the hours of each day inside the interval. `pct = impliedDmKgPerDay ÷ expectedDmKgPerDay × 100`.
  - **Thresholds:** `high` when pct > 400. `low` when pct < 50, only if no non-confinement paddock window is open on any day of the interval and no other stored-feed pool on the event is active (measured, or still holding feed) on any day of it; otherwise upper bound only.
  - **Negative:** `negative` when impliedDm < 0, returned before the other skips. This is defensive: UI paths already refuse it (`poolReading` "Pool quantity exceeds available feed.", and the pool-ledger edit check).
  - **Skips (no warning):** no previous reading on that side (first check); interval under 12 h; null DM; no live group window in the interval, unknown live window weights (`hasUnknownLiveWindowWeights`), or expected ≤ 0. A no-op edit shows nothing (`previewPoolCheck` returns `[]` when `unchangedPoolCheck` is true).
- Callers: `previewPoolCheck` (`src/features/feed/pool-ledger.js`) builds the same proposed state as the pool-check write and calls FED-7 before commit. The warning shows inline above the buttons with Fix or Save anyway (both figures labelled lb DM/day, kg DM/day in metric; nothing is written until the user picks). Wired on the pool check form (new and edit), the pool-transfer Confirm current remaining field, the feeding-sheet carryover (also the assistant-filled path), close-event, sub-move close, and the move wizard's typed Residual readings.
- Compute-on-read; no stored columns.

**FED-8: Stored-Forage Season Forecast** (`src/calcs/stored-forage-forecast.js`, #377 slice 1, PR #500; spec: `archive/session_briefs/STORED_FORAGE_REST_377_2026-11-28.md`, LOCKED t1752s6901, Fh1 + Hc1 + J1)
- Computes: for the farm's saved stored-feed plan (#436), the season surplus or deficit, the last day on-hand hay covers, carry-over days past the period end, and whether the forecast may be shown at all. Pure (no DOM or writes; `today` is an input).
- Inputs: `plan` (`{ periodStart, periodEnd }`, `stored_feed_plans`), `rows` (`stored_feed_plan_rows`), `today`, `batches`, `feedTypes`, `adjustments` (`batch_adjustments`), `balances` (`batch_location_balances`), `needForDate` (`{ today, demandOpts }`, the #436 `needOnDate` inputs).
- Output: `{ status: 'no_plan' | 'period_over' | 'hidden' | 'ok', forecastKg, tone, onHandDmKg, remainingPlannedKg, coversThrough, reachesPeriodEnd, carryOverDays, mainBatch, count, blockers }`, in kg DM.
- Formula:
  - **On-hand DM today** = Σ live (not archived) batches with `remaining` > 0 of `remaining × weight/unit × DM% ÷ 100`. Weight comes from the batch, else the feed type's `defaultWeightKg`. DM% comes from the batch, else the feed type. A missing weight or DM% is **unknown**, never 1 kg or 100% as the Feed screen banner assumes.
  - **Remaining planned** = Σ `plannedStoredDmKg(d)` for d = tomorrow … period end. On a % line that is pct × need(today), with **today's herd held flat** for every future day. On an amount line it's the entered kg DM/day. A day no line covers counts as 0.
  - **Forecast** = on-hand DM − remaining planned. It's a surplus (green) when ≥ 0 and a deficit (red) otherwise. Red is allowed here only, per O. ≈ units = |forecast| ÷ DM per unit of the **main batch**, the live batch with the most known DM. The bales line is left out for kg or lb units.
  - **Covers through:** walk on-hand forward from tomorrow, subtracting each day's planned DM. The date is the last day fully covered (a day planned at 0 is trivially covered). If the walk reaches the period end, **carry-over days** = floor(leftover ÷ divisor). The divisor is the planned DM on the period's last day when a line covers it and it is > 0, else today's herd need. A divisor of 0 means carry-over is unknown, and nothing is shown.
  - **Gating (J1):**
    - The last count is the latest `batch_adjustments.adjustment_date` on any live batch, or the latest `purchase_date` of a live batch with `remaining` > 0 when that is later.
    - Up to 30 days old is normal, and 31–60 days adds an amber "last counted N days ago".
    - The forecast is **hidden** (`status: 'hidden'`, no number) when any of these is true: no live stock; never counted; over 60 days since the count; any live batch with `remaining` > 0 has an unknown weight or DM%; or a live batch with `remaining` > 0 has location-balance rows that don't add up to `remaining`. A batch with no balance rows is not a mismatch.
    - When hidden, a "Count your hay" button opens the batch Adjust sheet with reason Reconcile. It targets the mismatched batch first, then the unknown batch, then the main batch. No live stock gives a "no hay on hand" note and no button.
  - No plan saved returns `no_plan`, and the card shows its create-plan prompt. A plan whose period has ended (today ≥ period end) returns `period_over`, and no forecast block is shown.
- Callers: the stored-feed plan card on the Feed screen (`stored-forage-forecast-block.js`), which refreshes on batch adjustments and location balances as well as the #436 keys. The days-on-hand banner and goal are unchanged (Hc1). There is no $ in slice 1; cost comes in slice 2.
- Compute-on-read; no stored columns. CP-55/CP-56 impact: none.

**FED-9: Stored-Forage Cost** (`src/calcs/stored-forage-cost.js`, #377 slice 2a, PR #502; spec: `archive/session_briefs/STORED_FORAGE_REST_377_2026-11-28.md`, LOCKED t1752s6901, D5)
- Computes: $ beside stored-forage DM for the forecast, eaten, fed and savings. Pure.
- Cost per unit: the batch's recorded `costPerUnit` first (0 counts as recorded). With no cost, a round-bale batch uses the fallback: $56/bale this season, $45/bale last season (the same scope as FED-6 `poolDmPrices`). Square bales, tons, bags and other units with no cost are **unpriced**.
- $/kg DM = cost per unit ÷ (kg per unit × DM% ÷ 100). Weight and DM come from the batch, else the feed-type default, as in FED-8. Unknown or ≤ 0 weight or DM gives null (no $, never a stand-in).
- **On-hand price** = DM-weighted $/kg DM over live batches with `remaining` > 0. It is null if any stocked batch is unpriced or unknown, and then the forecast shows no $.
- **Eaten and savings $** = kg × the season price. Eaten rows carry no batch, so one price serves every month: the season fed price (fed $ ÷ fed DM, period start to today), else the on-hand price, else no $. A price note names the source and flags the $56 fallback.
- **Forecast $** = |forecast kg| × on-hand price, shown under the bales line as "≈ $X of hay to spare" or "short".
- Fed $ is per row from its own batch. Partly unpriced fed shows the priced $ plus "N DM has no cost", as in the run-rate panel.
- Display: whole dollars with a true minus sign. The unit price uses 3 decimals under $1, in $/lb DM (imperial) or $/kg DM (metric). Planned carries no $.
- Compute-on-read; no stored columns. CP-55/CP-56 impact: none.

**FED-10: Stored Forage Fed** (`src/calcs/stored-forage-cost.js`, #377 slice 2a, PR #502; Bu3)
- Computes: hay that left the stack over a date range, by feeding date. It is shown beside eaten (Al1 `storedDmiKg`) wherever this season's "used" appears. The #436 savings number stays on eaten.
- Fed = deliveries − returns.
  - Deliveries are `inventory_feeding` rows, plus legacy rows with no kind that have a `batchId` and no `sourceEventId`.
  - Returns are `pool_removal` rows with a `returnBatchId` or a batch destination, plus legacy removals to a batch.
  - Ignored: `pool_carry`, legacy deliveries with a `sourceEventId`, and removals to another event.
- Covers every calendar day through today, not only measured days.
- Any row in a range with unknown weight or DM makes that range's fed read "unknown (N feedings missing weight or DM%)". It is never a partial sum.
- Last winter (helper `lastWinterFed`, not a registered calc): 045 `historical_feedings`, round bales at $45/bale, eaten always unknown and shown as "no feed checks", never 0. It lands with the slice 2b scorecard.

**FED-11: Stored-Forage Pace** (`src/calcs/stored-forage-cost.js`, #377 slice 2a, PR #502; O, Bu3 Design default)
- Window: the last N days (pills 7/14/30/60) clipped to the plan period. It shares the run-rate panel's device-remembered window (same key, default 30), and a pill re-renders only the pace block.
- pct = (eaten on measured days ÷ measured days) ÷ (planned `plannedStoredDmKg` on those same days ÷ measured days) × 100.
- Tone goes by the rounded whole % so the colour matches the number shown: ≤ 95 green, 96–105 neutral, > 105 amber.
- Fed/day = window fed DM ÷ calendar days in the window, shown beside the badge with no colour.
- States:
  - `no_checks`: "No feed checks in the last N days", no colour.
  - `nothing_planned`: "Nothing planned on the measured days".
  - `not_started`: the period hasn't begun, so it's hidden.
- Compute-on-read; no stored columns.

**FED-12: Stored Forage Last Winter by Month** (`src/calcs/stored-forage-scorecard.js`, #377 slice 2b; spec: `archive/session_briefs/STORED_FORAGE_REST_377_2026-11-28.md`, LOCKED t1752s6901, Bu3 + Pf1)
- Window: each plan month maps to the same calendar month one year earlier. Feb 29 becomes Feb 28. Attribution is by feeding date (C).
- **Fed** = Σ 045 `historical_feedings` qty × kg/unit snapshot × DM% snapshot, plus FED-10 app fed in that window. Unknown weight or DM makes fed unknown.
- **$** = FED-9 at $45/bale for round bales. App rows use the batch's recorded cost first. $ is null when nothing is priced, and unpriced DM is shown beside it.
- **Eaten** = Σ Al1 `storedDmiKg` on measured days. With none it is null, shown as "no feed checks", never 0.
- **Need** (Pf1 only) = winter-history basis need (event windows win, #451) + event-window DMI need.
- History rows are matched to the active farm. As of 2026-11-28 prod history runs Oct 1, 2025 – Feb 27, 2026 and app feedings start Mar 4, 2026, so the two sources don't overlap.

**FED-13: Stored Forage Scorecard** (`src/calcs/stored-forage-scorecard.js`, #377 slice 2b; N–S, D8)
- **Months under plan:** closed months with ≥ 1 measured day where eaten ≤ planned (ties count as under). The open month is never judged. Closed months with no measured days are counted separately as "no feed checks", never under or over.
- **$ saved** = FED-9 season-to-date savings $ (eaten basis). It's green when ≥ 0 and amber "$ over plan" when negative. Last winter has no $ saved.
- **Waste %** = FED-6 residual at close (events closed, period start to today) ÷ FED-10 fed over the same dates × 100. Lower is better, with no colour. It's unknown, not 0%, when no event has closed or fed is unknown or ≤ 0.
- **Prior year:** season-to-date fed and eaten against FED-12 over the same dates a year earlier, plus the fed difference (no colour). There's no eaten-vs-fed comparison.
- Run-rate panel (D8):
  - With a plan, it sits inside the scorecard and the Feed Day Goal banner leaves it out. With no plan it stays in the banner.
  - It is one component, not forked.
  - Pace (FED-11) follows the panel's pills, titled "Pace · last N days".
- No streaks; the Home tile is unchanged.

**FED-14: Fill From Last Season (Pf1)** (`src/calcs/stored-forage-scorecard.js`, #377 slice 2b; Pf1)
- For each month of the draft's current period: pct = clamp(round(max(0, last-winter fed) ÷ last-winter need × 100), 0, 100).
- There's no line when need ≤ 0 or fed is unknown, and those months are listed. Where there's need but nothing was fed, the line is 0%. Capped months are listed too.
- It replaces the draft's lines and says so. Cancel discards it, and nothing saves until Save. With no history and no herd it says there's nothing to fill.

Report: one shared "Stored feed by month" renderer: Month | Planned | Eaten | Fed | Savings | Last winter eaten | Last winter fed, with $ under the cells and a season-to-date total row. It's desktop-only on the Feed card with "Open in Reports", plus a Reports "Stored feed" tab. All are compute-on-read with no stored columns. CP-55/CP-56 impact: none.


**FED-15: Fill From Full Feed (FF1)** (`src/calcs/stored-forage-fill.js`, #506; FF1)
- For each month of the draft's current period (clipped to the period): one line { start, end, planned_pct = 100 }. The line is a % of herd need, so the amount follows the herd.
- After #516 (Rc1), the fill writes amount lines instead: { start, end, planned_kg_dm_per_day = FED-18 herd need for the span, amount_source = 'herd' }, and the line follows the herd through Recast (FED-18), not live.
- An invalid or backwards period gives no lines. It replaces the draft's lines and says so. Cancel discards it, and nothing saves until Save (same as FED-14).

**FED-16: Plan Line Preview and Grazing Gap (GT1)** (`src/calcs/stored-forage-fill.js`, #506; GT1)
- Over the line's own span: planned/day = Σ plannedStoredDmKg(d) ÷ days; need/day = Σ needOnDate(d) ÷ days (#436 need, today's herd held flat for future days, as FED-8).
- share = clamp(1 − Σ planned ÷ Σ need, 0, 1), day-weighted. Grazing time = share × 24 h shown as decimal days: day/day = round(share, 2). Grazing days = round(share × days in the span, 1). Pasture DM/day = need/day − planned/day.
- No gap line when planned ≥ need, need is 0 or unknown, the amount is blank, or round(share × 100) < 1.
- Display under the row: "Grazing 30% · 0.30 day/day · 9.0 grazing days · 1,240 lb DM/day from pasture". Checks: 70% in January gives 9.3 grazing days; 800 of 1,000 lb DM/day gives 20% · 0.20 · 200 lb.

**FED-17: Main Included Batch and Units** (`src/calcs/stored-forage-fill.js`, #506; FF1, Bf1 hook)
- Main batch = the stocked live batch (remaining > 0, included in budgeting) with the most known DM on hand. A batch with unknown weight or DM% is never main. No main batch means no units line.
- Counted units: units = DM kg ÷ (kg per unit × DM%). Weighed feed (kg, lb): as-fed = DM kg ÷ DM%, shown in the batch's own unit ("as fed").
- Row text: "lb DM/day · ≈ X <units>/day · ≈ N <units> this month" for a calendar month, "… over these dates" for any other span; 1 decimal per day, whole totals, "<1" for tiny totals. A hint names the batch.
- Until the slice 3 batch flag (055) is applied, "included" means every live batch.

**FED-18: Plan Line Herd Need and Recast (Rc1)** (`src/calcs/stored-forage-fill.js`, #516; Tim t1786s7064 Rc1; ruling https://git.sarnford.com/Homelab/GTHO-v2/issues/516#issuecomment-2082)
- One amount per line: lb DM/day in the UI, stored as `planned_kg_dm_per_day`. The % / "Fixed amount / day" toggle is removed.
- Herd need for a line = Σ needOnDate(d) ÷ days over the line's own span (same need as FED-16: #436 need, today's herd and weights held flat for future days). New lines, including the FED-15 fill, are prefilled with it and saved with `amount_source = 'herd'`. A user edit to the amount saves `amount_source = 'edited'`.
- Recast from current herd: for every unlocked line, compute the herd need again. By default only `'herd'` lines take the new value, and `'edited'` lines are kept. With "Replace my edits too" ticked, `'edited'` lines also take it and reset to `'herd'`. Lines in months locked under slice 3 (Le1 + Os1) are never changed and show as locked.
- Preview before save: per line, old lb DM/day, new lb DM/day, herd or edited, and kept, replaced or locked. Nothing writes until confirm, and Cancel writes nothing.
- Legacy `planned_pct` lines still read as pct × live need until they're edited or recast, then convert to an amount line. They count as `'herd'` for Recast. No backfill write.
- Unknown need (no weights) leaves the line's amount blank with an unknown hint. Recast does not overwrite a line with unknown.
- Schema: `stored_feed_plan_rows.amount_source text not null default 'herd' check (amount_source in ('herd','edited'))`. It goes in 055 with slice 3, as a file only. Applying it needs a verified backup plus Tim's separate yes. CP-55/CP-56: the column round-trips with plan rows (default 'herd' on restore of older backups).

**FED-19: Plan Lock, Snapshot, and Edit Guard (Le1)** (`src/calcs/stored-forage-lock.js`, #377 slice 3; Tim t1766s6967 Le1; `archive/session_briefs/STORED_FORAGE_LOCK_377_SLICE3_2026-11-28.md`)
- Current lock = newest `stored_feed_plan_locks` row for the plan (`lockedAt`, then `createdAt`, then `id`) with `superseded_at IS NULL`.
- `buildPlanSnapshot` stores `{ period_start, period_end, notes, excluded_batch_ids, rows[{ id, start_date, end_date, planned_kg_dm_per_day, amount_source }] }` (no `planned_pct`). Locking is blocked while any row lacks a finite `plannedKgDmPerDay` (`unconvertedPlanLines`; legacy `%` lines must be converted first).
- Locked plans read from `snapshotRows(lock)`; unlocked plans read live rows. Re-locking supersedes the old lock (never deletes it) and inserts a new row.
- Edit / Recast guard (`isLineLocked`): with a current lock, all lines are locked outside Change plan; inside Change plan, lines with `endDate < today` stay locked.

**FED-20: Starting On-Hand at Lock (Os1) and Budget Price (M)** (`src/calcs/stored-forage-lock.js`, `src/calcs/stored-forage-forecast.js`, #377 slice 3; Tim t1766s6967 Os1)
- Computed starting on-hand = FED-8 on-hand DM over budgeted live batches (`onHandGate`), or `null` when FED-8 is hidden (blockers: `no_batches`, `never_counted`, stale `> 60` days, `unknown_weight_dm`, `location_mismatch`).
- Opening on-hand = typed override when provided (`≥ 0`), else computed (required when computed is `null`). Both `computed_on_hand_kg_dm` and `opening_on_hand_kg_dm` are stored on the lock.
- Budget price at lock = FED-9 `onHandDmPrice` over budgeted stocked batches (DM-weighted recorded $/kg DM, $56/bale round-bale fallback, `null` if any stocked batch is unpriced; editable at lock and stored as `budget_price_per_kg_dm`).

**FED-21: Post-Lock Receipts** (`src/calcs/stored-forage-lock.js`, #377 slice 3)
- `receipt(d) = Σ quantity × kg/unit × DM%` over budgeted live batches with `purchaseDate = d` (`lockDate ≤ d ≤ through`), `createdAt ≥ lock.lockedAt`, and `source ≠ 'returned-feed'` (FA-26). Batches with unknown weight or DM% are listed, not guessed.

**FED-22: Budgeted On-Hand Series** (`src/calcs/stored-forage-lock.js`, #377 slice 3)
- Runs from `lockDate` through `min(today, period_end)`: `budgeted(lockDate) = opening + received(lockDate)`; for `d > lockDate`, `budgeted(d) = budgeted(d − 1) + received(d) − plannedStoredDmKg(d)` using the current lock's snapshot rows and #436 `needOnDate(d)`.

**FED-23: Budgeted vs. Actual On-Hand Variance** (`src/calcs/stored-forage-lock.js`, #377 slice 3)
- `variance = actual (FED-8 on-hand DM today) − budgeted(today)`; hidden when FED-8 is hidden; `period_over` / `not_started` outside the active window.
- Split over `(lockDate, today]`: `feeding = Σ planned − fed (FED-10)`; `shrink = Σ batch_adjustments.delta × kg DM/unit` on budgeted live batches; `other = variance − feeding − shrink` (feeding and other are `null` when fed is unknown).
- Dollar variance = `variance × budget_price_per_kg_dm` (hidden when price is `null`). Receipts raise budgeted and actual alike, so they never create variance.

**FED-24: Batch Budget Flag (Bf1)** (`src/calcs/budget-batch-flag.js`, `src/calcs/budget-pool-flag.js`, #377 slice 3; Tim t1767s6975 Bf1)
- `batches.include_in_budget boolean NOT NULL DEFAULT true` (in held migration 055). While 055 is held (`RELEASED_SCHEMA_VERSION < 55`), every batch counts as budgeted.
- Excluded batches (`include_in_budget = false`) leave FED-8 on-hand/units/gating, FED-9 price, FED-10 fed, FED-12 last-winter app fed, FED-17 main batch, FED-20 starting hay, FED-21 receipts, and FED-23 shrink. Herd need is unchanged.
- Eaten (Al1) pool rule (`classifyEventPools` / `dropExcludedPools`): an event × location × feed type pool drops out only when every batch delivery into it came from excluded batches. A mixed pool counts in full with a "includes some not-budgeted feed" note.
- Schema (055, file only; held at ceiling 52 until verified backup + Tim's separate yes): appends `stored_feed_plan_locks` (RLS, parent-op & write-once trigger, partial unique current-lock index) and `batches.include_in_budget` to `supabase/migrations/055_stored_feed_plan_amount_source.sql`. CP-55/CP-56: `stored_feed_plan_locks` is staged in `STAGED_TABLES[55]`; `BACKUP_MIGRATIONS[54]` defaults `stored_feed_plan_locks: []` and `batches.include_in_budget: true`.

The sheet uses one farm: the caller's farm, else the plan's farm, else `resolvePlanFarmId()` (#511 Sf1). Previews are compute-on-read with no writes. CP-55/CP-56 impact: none.

**FED-25: Event Feed Days Left**
- Computes: End-of-today estimate of feed days remaining for an event (`projectEventFeedDays`).

**FED-26: Stored-Feed Plan Summary**
- Computes: Planned stored DM by date and plan summary (`plannedStoredDmKg`, `summarizeStoredFeedPlan`).

**FED-27: Hay Prorated by Demand at Close**
- Computes: Hay allocated across paddocks / days by demand at event close (`f1-close-allocation.js`).

**WHT-1: Winter Hay History**
- Computes: Winter hay history from historical basis and feeding rows (#451).

**FED-28: Stored Feed Inventory**
- Computes: one row per batch and storage location. On-hand dry matter is quantity times weight per unit times DM percent. A batch with no location balance still shows its remaining amount. Supplier is omitted unless the caller asks for it.
- Output: `{ supplierReleased, emptyRange, mode, groups }` with groups Harvested, Purchased and Other.

**FED-29: Stored feed trace**
- Computes: each stored batch and the exact deliveries of that batch (date, time, event, delivery location, the storage place it came from, amount, and the groups there). Removals, pool carry and pool removal are not given to a batch. A picked range filters deliveries by date. Supplier is omitted unless the caller asks for it.
- Output: `{ supplierReleased, emptyRange, mode, poolNote, batches }`.

#### `getLiveRemainingForMove(eventId)` — canonical helper for live remaining feed per (batchId, locationId)

**Lives in:** `src/calcs/feed-state.js`. **Consumed by:** the feed-check sheet (`src/features/feed/check.js`), move-wizard Step 3 (`src/features/events/move-wizard.js`), and the sub-move close hint (`src/features/events/submove.js`).

**Why it's a helper, not a stored column.** Live remaining is derivable from prior `event_feed_checks` plus the deliveries that landed after the most recent check. Storing it on a parent record would silently drift the moment one mutation path forgot to update both — a class of bug we already burned on with `events.date_in/time_in` (OI-0117) and `groups.farm_id` (OI-0133). Per V2_APP_ARCHITECTURE.md §4.6 (Derive on Read, Don't Store), live remaining derives at read time from the rows that are individually authoritative.

**Formula:**

```
For each pool (event, location, feed type), and on the legacy pre-43 path
for each (batchId, locationId):
  latestCheck = the most recent feed check on that line
                ordered by (date, time) descending

  if latestCheck exists:
    remaining = latestCheck.remainingQuantity
              + Σ deliveries on that line with
                  (delivery.date, delivery.time) at or after the check
  else:
    remaining = Σ all deliveries on that line
```

**Same-instant rule (Tim t2511u #4).** At an identical timestamp the check comes first and the delivery is added after it. "Identical" means equal `rowInstant(date, time)`: date, hour, minute, second and milliseconds. An untimed row keeps the existing untimed default (noon). Rows in the same minute with different seconds keep time order. A check is the count *before* a delivery logged at the same minute, so that delivery stays in the pool and in the interval that starts at the check. This replaces the older strict-`>` / "delivery first" reading of the same minute.

**Sites S1–S8**

| Site | Where |
|------|--------|
| S1 | `src/calcs/feed-pools.js` `poolHistory` sorts with `compareFeedRecords` (checks, then residual rows, then other entries) |
| S2 | `poolDailyObservation`: an entry counts when `stamp >=` the opening check and `stamp <` the next check |
| S3 | `src/calcs/f1-close-allocation.js` `intervalIntake`: start inclusive; end exclusive when the next anchor is a check; end inclusive on a synthetic close that has no closing count |
| S4 | `src/calcs/feed-forage.js` pool-mode stored walk: entries at or after the day's last check (`stamp >= anchor`) |
| S5 | `src/features/dashboard/index.js` `eventStoredFeedDm`: skip `stamp < checkStamp`, add `stamp >= checkStamp` (existing `feedInstant`; a missing time is `00:00`) |
| S6 | `src/calcs/event-dmi-actual.js` `projectMeasuredRunout`: `rowInstant(...) >= checkStamp` |
| S7 | `src/calcs/feed-state.js` legacy `getLiveRemainingForMove`: `rowInstant(...) >= fcStamp` |
| S8 | `src/features/feed/delivery.js` remaining-feed preview inherits S1; it does not sort on its own |

**Fallback when no prior check exists.** A line that's never been checked falls back to summing all deliveries — there's no consumption signal yet, so net delivered is the best estimate of what's on the paddock. The first feed check the farmer logs will replace this fallback with a measured value.

**Three current consumers — all must import the helper, never re-derive the formula:**

1. **Feed-check sheet (`src/features/feed/check.js`).** Pre-fills the "what's currently there?" input for each line based on the helper's output. A delivery at or after the latest check, including one logged at the check's own timestamp, is added to that check's remaining when the sheet pre-fills.
2. **Move-wizard Step 3 (`src/features/events/move-wizard.js`).** When the farmer transfers feed between events as part of a Move/Close, Step 3 shows the source event's per-line live remaining via the helper. This is what the user is actually transferring — not what was delivered, but what's left.
3. **Sub-move close hint (`src/features/events/submove.js`).** When a sub-move closes a paddock window, the close prompt surfaces the live remaining per line on that paddock via the helper. The hint helps the farmer decide whether to record a forced feed check at the close (per the SP-12 / OI-0119 rule documented in V2_UX_FLOWS.md §17.15.1).

**Adding a fourth consumer.** Any new surface that needs "live remaining per (batchId, locationId)" — a future dashboard feed widget, a report card, a voice-input flow — must `import { getLiveRemainingForMove } from 'src/calcs/feed-state.js'` rather than re-deriving the formula in feature code. Drift between consumers is exactly the failure mode OI-0139 caught (Pasture D's 0-remaining check followed by a fresh bale silently disappeared from the next prefill because two consumers had drifted from each other).

**Grep contract — pre-commit:**

```bash
grep -nE "lastCheckUnits != null \?" src/features/feed/check.js
# must return 0 matches — the pre-OI-0139 per-line formula is gone

grep -nE ">= fcStamp" src/calcs/feed-state.js
# the legacy helper adds a delivery at the check stamp (>=), matching S1

grep -rn "getLiveRemainingForMove" src/
# every consumer surface that needs live-remaining must show up here
```

These three contracts also live in CLAUDE.md "Architecture Audit — Before Every Commit" (point 6, OI-0139 block); they are the implementation invariant for the design statement above.

**Origin:** OI-0139 (filed 2026-04-30, shipped same day). The bug it caught: Pasture D had a 0-remaining check, then a fresh bale was delivered, and the next feed check's prefill showed `0` instead of the new bale's amount because the feed-check sheet's local formula and the move-wizard's local formula had drifted from each other across an earlier refactor. Canonicalizing the helper eliminates that class of drift. The same-instant half of that rule was reversed on 2026-12-20 (Tim t2511u #4): a delivery at the check's timestamp is added after the check.

#### Feed-check residual

A feed check can mark a pool's entered remaining as hay left on that paddock. The check item for that pool is stored with remaining 0. One `event_feed_entries` row keeps the counted quantity:

- `kind` `pool_removal`, `entry_type` `removal`
- event, location and feed type of the pool; `batch_id` null
- quantity and the unit, weight and DM snapshots from the pool as the check read it, before the 0 replacement
- `date` and `time` exactly the check's
- `destination_type` `event`, `destination_event_id` the same event
- `transfer_id` the feed check id
- return batch, return storage, source event and source location null

`isResidualRow` (`src/calcs/feed-residual.js`) is true when `kind` is `pool_removal`, destination type is `event` and the destination event is the same event, `transfer_id` equals a feed check of that event, and no `pool_carry` shares that transfer id. A real move always writes the carry with the removal, so this shape is not a move.

Order at one timestamp: checks, then residual rows, then deliveries, carries and other removals (`feedRecordRank`). The residual row subtracts after the 0 reading, so the pool stays 0, and a same-timestamp delivery stays in the pool. The next check prefills 0 plus later deliveries. Mark as residual is not offered on a close reading.

DMI and F1 count the residual row as a removal in the interval that starts at its check, so that quantity is not eaten.

`residualCredit` (`src/calcs/primitives/hay-credit.js`) also takes `feedEntries`. A residual row is credited from its own date with no `dateOut` requirement, including while the event is open, when its location matches and its event is in the caller's event list. An empty event list credits nothing. DM, N/P/K and the skip counts match close-reading items (`batchId` null, `checkId` the owning check, plus `residualEntryId`). Close-reading items are unchanged and still require a closed event.

`splitResidual` uses `ledger.compositionBeforeResidual(eventId, residualEntryId)` for a residual-row reading: the mix just before that row. Close-reading pool items still use the composition after the check.

FED-8 adds residual-row DM, and count units when the row's unit is a count unit, to `residual` and the event residual for events closed in the window.

Reports total DM delivered skips residual rows (the hay was delivered to the paddock). The pool-movement list labels them "Left as residual".

A later close or move-out does not credit that hay again. The close and move-out residual inputs show a non-blocking hint when an earlier residual row exists for that pool.



### 4.7 Time Domain (3 formulas)

**TIM-1: Days Between (Inclusive)**
- Computes: Calendar days an event touches, both ends counted (same-day = 1 day). Labels only, such as "6 days" for Mar 4–9 (Tim ruling t2169s8669: labels keep calendar days; calculations use elapsed time)
- Inputs: date_a, date_b
- Output: days (integer, +1 for inclusivity)
- Since OI-0309 A (#735, `c3ebe545`): TIM-1 = `calendarDaysTouched` (`src/calcs/primitives/time.js`)

**TIM-2: Days Between (Exact)**
- Computes: Presence in days for pro-rata calculations: elapsed time split per farm-local day, each day divided by its own length (a DST day counts 1.0)
- Inputs: open date and time, close date and time
- Output: `presence(...).days` (fractional days)
- Since OI-0309 A (#735, `c3ebe545`): TIM-2 takes the open and close date and time and returns `presence(...).days` (`src/calcs/primitives/time.js`). An untimed open or close counts as 12:00 noon (`DEFAULT_UNTIMED_TIME`)
- Same-day feed delivered before the open is clamped to the open for stored-feed allocation only (`feedAllocationStamp`, `src/calcs/primitives/windows.js`); presence is not changed
- The device time zone is cached per `TZ`: `deviceZone()` reads it once and re-reads it only when `process.env.TZ` changes; in a browser, which has no `process`, it is read once per session

**TIM-3: Paddock Window Duration**
- Computes: Time spent in a location
- Inputs: date_opened, time_opened, date_closed, time_closed
- Output: hours (0.25h precision, handles midnight crossing)

### 4.8 Recovery Domain (1 formula)

**REC-1: Recovery Window**
- Computes: When location is safe to re-graze
- Inputs: Latest closed `event_paddock_windows` row's `date_closed` (anchor date), `recovery_min_days` and `recovery_max_days` from that window's close observation (falling back to farm defaults), plus any pasture survey observation dated strictly after `date_closed`
- Output: `{ earliest_return, window_closes }`
- **Anchor rule:** The anchor is the latest closed paddock window's `date_closed`, with recovery min/max taken from that window's close observation or farm defaults. If a pasture survey is dated strictly after that close, recovery anchors on the survey date using the survey's recovery days (falling back to the close values).
- **Strip grazing:** Each strip has its own closed paddock window and close observation with its own recovery estimates; the rotation calendar shows per-strip recovery states, and the whole paddock waits until every strip is past its minimum recovery window.

### 4.9 Survey/Forage Quality Domain (2 formulas)

**SUR-1: Forage Quality Rating**
- Computes: Color/label classification for a quality score
- Inputs: forage_quality (1-100)
- Output: { label, color } — poor ≤30 red, fair 31-50 amber, good 51-70 green, excellent >70 teal
- **v2 enhancement (post-launch):** Make thresholds configurable per farm on farm_settings if farmers request customization. Hardcoded for initial release — breakpoints are standard in pasture assessment.

**BRC-1: Bale-Ring Cover** (formerly listed here as SUR-2 / `survey.baleRingCover`; the code registers `BRC-1`, OI-0297 R3)
- Computes: forage cover % for a paddock, derived from a count of bale-ring residue footprints. Used as an auto-fill helper inside the survey paddock card (V2_UX_FLOWS.md §7.4) — the user types a ring count, the calc fills `forageCoverPct`, the user can still override.
- Registered via `registerCalc({ name: 'BRC-1', … })` in `src/calcs/survey-bale-ring.js`.
- Inputs:
  - `ringCount` — integer ≥ 0, the user-entered count of bale-ring footprints visible across the paddock
  - `ringDiameterFt` — numeric, default 12.0 (per `farm_settings.bale_ring_residue_diameter_cm` converted to feet at read-time; see V2_INFRASTRUCTURE.md §1.4 for the unit pattern, and note that `_cm` is the metric-internal storage column post-OI-0111 / migration 027)
  - `paddockAcres` — numeric, the paddock's area
- Output: `{ ringAreaSqFt, totalAreaSqFt, coverReducedPct, computedForageCoverPct }`
  - `ringAreaSqFt = π × (ringDiameterFt / 2)²` — the per-ring footprint (≈ 113.1 sq ft at 12 ft diameter)
  - `totalAreaSqFt = ringCount × ringAreaSqFt`
  - `paddockSqFt = paddockAcres × 43560` — only used when `paddockAcres > 0`
  - `coverReducedPct = min(100, (totalAreaSqFt / paddockSqFt) × 100)` — the share of the paddock the ring footprints cover
  - `computedForageCoverPct = max(0, round(100 − coverReducedPct))` — the auto-fill value written into the cover field
- **Model:** the calc treats bale-ring residues as the *bare* portion of the paddock — `100 − ringArea/paddockArea × 100` is the share that's forage. If field-testing reveals farmers think of rings as "where the forage *is*" instead of "where it *isn't*," only the `computedForageCoverPct` line flips; the stored `ringCount` doesn't change.
- **Paddock-area fallback:** when `paddockAcres` is null or zero, return `coverReducedPct = null` and `computedForageCoverPct = null`. The survey card surfaces this as *"↳ Set paddock acreage to estimate cover."* — the count is still saved on the observation, but no auto-fill happens.
- **Storage:** the *count* (`paddock_observations.bale_ring_residue_count` / `event_observations.bale_ring_residue_count`) is stored on the observation row, not the derived cover. The derived cover only flows into the cover field via the auto-fill — once written, it's persisted as `forage_cover_pct` exactly like a hand-entered value. Re-running the calc later (e.g. when the paddock's `acres` changes) does not retro-update prior observations; the historical observation reflects what the farmer saw on the day.
- **v2-only:** no v1 equivalent. The bale-ring helper is the one deliberate v2 addition to the otherwise v1-parity survey UX (V2_UX_FLOWS.md §7).
- **Origin:** SP-9 (Survey Sheet v1 parity, retired sprint spec). Closed during reconciliation Session D (2026-05-04).

### 4.10 Unit Conversion Domain (2 formulas)

**UNT-1: Metric ↔ Imperial Display**
- Computes: Display conversion for all measurement types
- Conversions: weight (kg↔lbs ×2.20462), area (ha↔acres ×2.47105), height (cm↔inches ×0.393701), volume (L↔gal ×0.264172), temp (°C↔°F), yield (kg/ha↔lbs/acre ×0.892179)

**UNT-2: Manure Volume Display**
- Computes: Manure weight to display units
- Inputs: weight_kg, unit preference (tonnes/gallons/cubic yards/loads)
- v1 bug: Water density used instead of slurry density. **v2 fix:** Configurable density (default 8.7 lbs/gal for slurry).

### 4.11 Capacity Forecast Domain (1 formula)

**CAP-1: Period Capacity Coverage**
- Computes: Fraction of a selected period that a paddock can feed a set of groups, given forecast standing DM — the engine behind the rotation calendar's DM Forecast View (§4.3, §19 in V2_UX_FLOWS.md)
- Inputs:
  - `paddock` (area, forage_cover, forage_type linkage — feeds FOR-6)
  - `groups[]` — one or more animal groups (from ANI-1)
  - `period_days` — 1, 3, or custom number of days selected in the Dry Matter Forecaster
  - `start_date` — typically the paddock's `earliest_return` (from REC-1) when we first consider it available
- Output:
  - `{ dm_available_kg, dm_demand_kg, coverage_fraction, covers_hours, shortfall_lbs_hay, surplus_hours }`
  - `coverage_fraction = min(1, dm_available_kg / dm_demand_kg)` where `dm_available_kg = FOR-6(paddock, start_date + period_days).forecast_dm_kg` and `dm_demand_kg = Σ(group.total_dmi_kg_per_day from ANI-1) × period_days`
  - `covers_hours = coverage_fraction × period_days × 24`
  - `shortfall_lbs_hay = max(0, (dm_demand_kg − dm_available_kg)) × 2.20462` (rendered in tan segment label)
  - `surplus_hours = max(0, (dm_available_kg − dm_demand_kg) / (Σ(group.total_dmi_kg_per_day) / 24))` (rendered in `+ Xd Yh` surplus chip when coverage_fraction = 1)
- **Never-grazed paddock rule:** when no close observation exists, FOR-6 returns `forecast_dm_kg = 0` and `confidence = 'min'`; CAP-1 treats the paddock as 100% shortfall and the calendar labels it "Est. <lbs> hay needed — survey to confirm". A post-graze survey unblocks a real forecast.
- **Multi-group rule:** `dm_demand_kg` sums DMI across all selected groups. The calendar's mode indicator and past-event block labels collapse to "Multiple Groups (N)" (V2_UX_FLOWS.md §19.2) — no calc-side change, only presentation.
- **Strip grazing:** `dm_available_kg` sums across strips via the FOR-6 strip-grazing rule.
- **v2-only:** No v1 equivalent. New for CP-54.

### 4.12 Accuracy Domain (0 built)

EST-1 is parked in §4.P (OI-0297 R12; OI-0070 stays open).

---

### 4.13 Map Domain (6 formulas)

**MAP-1: Pasture DM per Acre by Paddock** (#526; Tim t1803u request, locked t1806s7168, 2026-12-01 6:28 AM ET; brief `archive/session_briefs/MAP_HEAT_526_2026-12-01.md`)
- Computes: implied pasture dry matter eaten on one paddock over a date window, per acre. This is the map-layer number for the Pasture heat and Bale-grazing top 10 views on `#/map`. It is the same implied-pasture-per-area math as the Locations list **DMI/ac** column (`computeLocationMetrics` / `dmiPerHa` in `location-metrics.js`) for the same window; the map's default window is the last 12 months, while the list defaults to the farm season (or the calendar year). Canonical unit is kg DM/ha; the screen shows lb DM/acre in imperial and kg DM/ha in metric (OI-0278).
- Inputs: the location; inclusive `windowStart` / `windowEnd` (YYYY-MM-DD, farm-local); `today` (farm-local, `getLocalTodayStr`); paddock windows, group windows, memberships, animals, classes, weights; feed entries, checks and check items, batches and feed types. Days after `today` are clipped and not counted (same clip as location metrics).
- Formula (per paddock, per day, then roll up):
  - For each farm-local day `d` in `[windowStart, min(windowEnd, today)]` on which the paddock has an open land grazing window: take each group on an event that is open on that paddock that day. Implied pasture for the group = `max(0, need(d) − hay eaten(d))`. A group on pasture with no hay counts 100% of its need as pasture. Hay over need is reported separately and is not netted across days or groups (the 11-18 / #515 floor). **#541:** those daily amounts come from the one event-wide F1 allocation, sliced to this paddock and this window; hay is never re-spread over the map's date range. **Ch1:** a paddock open at the event close includes that day's hours up to the close time, and that day counts in `countedDays`.
  - Need is the same group-window DMI as DMI-2 / DMI-9 / location metrics (`groupWindowsDailyDmiKg`: head × weight × class DMI%). A paddock-day with an open window but no usable weight is dropped (Unknown, never 0), same F1 / OI-0249 / OI-0285 rules as location metrics, including: an open event with hay out and no feed check yet counts as hay eaten 0 (pasture = full need) and is flagged "Feed check needed"; a closed event never measured, or missing unit / DM, stays Unknown and does not count as 0.
  - Multi-paddock (and strip) days split that day's implied pasture by effective-area share (`area_hectares × area_pct / 100`), the same share `computeLocationMetrics` already uses for DMI-7-style paddock attribution (OI-0256 Mx1: `no_pasture` windows stay out of the pasture pool).
  - `pastureDmKg` = the sum of those daily paddock shares over counted days. `pastureDmPerHa` = `pastureDmKg ÷ area_hectares` when area is finite and > 0; otherwise Unknown. Display converts per OI-0278.
- **Default window (W1 + pick, Tim t1806s7168):** start = the farm-local date 12 calendar months before today; end = today; both inclusive. Example: today 2026-12-01 → 2025-12-01 through 2026-12-01. The user can pick another start and end. A start after the end yields no values (empty window), not a crash. "Reset" returns to the last-12-months default.
- **Eligibility for the bale-grazing ranking (Tim: "pasture or mixed use"):** the existing X1 set, `isManagementLocation`: `type = 'land'` and `land_use` is `'pasture'` or `'mixed_use'`. Unset `land_use` on land defaults to pasture (same as `landUseLabel` / OI-0271). Crop land, confinement, and storage are excluded. Archived locations are not drawn on the map (today's `#/map` filter) and are left out of the heat and the top 10. Stored value is `mixed_use`, never `mixed-use`.
- **Rule:** Unknown, never 0. A known 0 (counted days, hay covered the need) is a real value: lightest green on the pasture heat, and a top bale-grazing candidate. Grey "no data" is only for eligible paddocks with no counted days, or with no usable acres. Compute-on-read. No schema change, no migration, no RLS.
- **Output (per location, for the window):** `{ status: 'known' | 'unknown', pastureDmKg, pastureDmPerHa, areaHectares, countedDays, hayOverNeedKg, feedCheckNeeded, rank }` — `rank` is 1–10 or null (see bale-grazing). `countedDays` must be on the output so the popup can show it (expose it from `computeLocationMetrics` if it is not already).
- **Display — Pasture heat (5 quintile bins):** among eligible paddocks with `status = 'known'`, sort by `pastureDmPerHa` ascending, split that sorted list into 5 equal-count groups (remainder on the high end) and take the last value of each of the first four groups as the cut values, and assign each paddock by value against the cuts, so equal values always share a bin and ties fall in the lower bin. Bins may be uneven or empty (#526 ruling, 2026-12-01). Colour, least → most: `#EAF3DE` (`--color-green-light`), `#C1DC9C` (midpoint of light and light-2; Design default, the family has four tokens for five bins), `#97C459` (`--color-green-light-2`), `#639922` (`--color-green-base`), `#3B6D11` (`--color-green-dark`). Legend shows each bin's range in the user's per-area unit. Fewer than 5 known paddocks: the paddock at sorted position i (0-based) takes the i-th lightest colour, and tied values take the lowest position of their tie group, with no dense re-ranking (e.g. values [0, 0, 5] → bins 0, 0, 2). Eligible unknown / no-acreage paddocks fill grey `#EEEDE9` (`--bg3`) with stroke `#9C9A94` (`--text3`) and are labelled "No data" or "No acreage" in the popup; they are not in the quintiles. Ineligible locations that have a boundary are outline only (stroke `#9C9A94`, no fill) on this layer.
- **Display — Bale-grazing top 10:** rank eligible known paddocks by MAP-1 ascending (lowest pasture DM/acre = #1, the top candidate). Ties: larger acres first, then name (locale-default, case-insensitive); still tied → stable by location id. Fill the top 10 with a tan gradient, #1 darkest to #10 lightest, and label 1 through 10 at the centroid. Colours (linear RGB, dark → base for #1–#5, base → light for #5–#10): `#8C7444`, `#9B8150`, `#AB8E5D`, `#BA9B69`, `#C9A875`, `#D1B588`, `#D9C29A`, `#E2CEAD`, `#EADBBF`, `#F2E8D2` (`--color-tan-dark` / `--color-tan-base` / `--color-tan-light`). Fewer than 10 known eligible paddocks: show however many there are, numbered 1..n. All other paddocks on this layer are outline only (no fill, no number). Eligible unknown / no-acreage paddocks are grey "no data" and are excluded from the ranking (N1). A known paddock without a drawable boundary still holds its rank in the calc output but has no fill or number on the map.
- **Popup (heat layers):** value (or "No data" / "No acreage"), acres, counted days, and — on the bale-grazing layer — the rank (1–10 or "—"). The Normal layer keeps today's popup (name, acres, last grazed).
- Composites: the implied-pasture daily floor already implemented in `computeLocationMetrics` (F1 / OI-0258 / OI-0285 / #541 event-wide sweep-line allocation, per-day floor, Ch1 close-day hours; **DST:** Ch1 hours are divided by `localHoursInDay` (23/25 h on DST change days), so a full day counts 1, see §4.2 DMI-5 note), which is the paddock-level form of DMI-7 + Tim's implied-pasture rule. Do not reimplement a second formula; wrap or call that function for the map window. No DB / migration / RLS.

**MAP-2: Bale-Grazed Days and Hay per Acre by Paddock** (#533; Tim t1823u request; locked on Orchestrator card t1824s7244, 2026-12-01 2:11 PM ET, Tr3 + Lb1; brief `archive/session_briefs/ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md`). Depends on MAP-1 only for the shared map window and eligibility; nothing in MAP-1 changes (Tim Mg0).
- Computes: where and how long bales were actually fed on a paddock over a date window, using the existing 100% stored feed flag `event_paddock_windows.no_pasture` (OI-0256 Lv1; `isNoPasturePw`; checkbox label "100% stored feed (bale grazing)", i18n `event.storedFeedOnly`). Feeds two surfaces: the map **Bale-grazed** layer (`V2_UX_FLOWS.md` §23.8) and the Locations **Bale days** column and filter (`V2_UX_FLOWS.md` §19.10). It is a record of what was fed. It is separate from the MAP-1 Bale-grazing top 10, which ranks where bales could go next.
- Inputs: the location; inclusive `windowStart` / `windowEnd` (YYYY-MM-DD, farm-local); `today` (farm-local, `getLocalTodayStr`); paddock windows (with `no_pasture`), events, group windows, memberships, animals, classes, weights; feed entries, checks and check items, batches and feed types (the same context MAP-1 and `computeLocationMetrics` take). Days after `today` are clipped and not counted.
- **Eligibility.** The existing X1 set, `isManagementLocation`: `type = 'land'` and `land_use` `'pasture'` or `'mixed_use'` (unset `land_use` on land counts as pasture). Crop, confinement, storage and archived locations are **ineligible**: the output is `eligible: false` with `baleDays: null` and every hay field null. They are not a zero.
- **Bale-grazed days (`baleDays`).** For an eligible location, the number of distinct farm-local days `d` in `[windowStart, min(windowEnd, today)]` on which it has at least one **open flagged window**. A window is open on `d` by the existing rule in `openPaddockWindowsOnDate`: `date_opened <= d` and (`date_closed` is null or `date_closed > d`), so a window opened and closed the same day adds none. Two flagged windows open the same day (the same or different events) count that day once. For an eligible paddock `baleDays` is always known: 0 when there are none (Z1: never present in the window shows 0, not "—"). The 0 applies to eligible paddocks only.
- **Hay fed on bale-grazed days.** The stored-feed attribution that already exists, not a new allocation. For each counted flagged day `d`, take every event that has a flagged window open on this location that day (the **contributors**; two overlapping flagged events give two). For each contributor:
  1. Take the event's hay for `d` from the F1 / Al1 / Sp-f machinery: `f1MeasuredHayOnEventDay` for the kind, and `prorateSpanHayByDemand` (default Mx-a with the `span-fallback` option for no_pasture-only days; Build does not pass the `always` option) for the event's per-day hay in its measured span. **#453 / #569:** `computeLocationMetrics` uses this same span-fallback and the same flagged-window share, so for a paddock whose every day in the window is flagged-only and known, Locations `storedFeedDmiKg` equals MAP-2 `hayDmKg`.
  2. The contributor is **known** when the day is a **flagged-only day** for that event (every window of that event open that day is flagged) and either the event's per-day hay has a value for `d` (measured) or the kind is `none` (no hay fed on the event, a known 0). It is **unknown** for an `unknown` kind (closed span never measured, missing unit or DM), a day with no usable demand, or a **mixed day** (a flagged window open beside a grazing window of the same event). On mixed days the existing Mx-a rule keeps hay with the grazing windows; attributing it to the flagged window (the `always` option) is a separate open question from OI-0260, not decided here.
  3. A known contributor's share of the event's day hay is this paddock's effective-area share among that event's open flagged windows that day (`acreShareAmong`, `area_hectares × area_pct / 100`; the same share as MAP-1 and `prorateSpanHayByDemand`).
  - **Each paddock-day is in exactly one set, and unknown wins.** If every contributor is known, the day is a `hayDays` day and the sum of the contributors' shares is added to `hayDmKg`. If **any** contributor is unknown, the day goes to `hayLeftOutDays` and **none** of that day's hay is added, not even from the known contributors. So `baleDays = hayDays + hayLeftOutDays`, always, and the hay figure never reads low from a half-known day.
  - `hayDmKg`: 0 when `baleDays` is 0; null (Unknown, "—") when `baleDays > 0` and `hayDays` is 0; otherwise the sum above. `hayDmPerHa = hayDmKg ÷ area_hectares` when `hayDays > 0` and area is finite and > 0; otherwise null, never 0 (so it is null when `baleDays` is 0 and null when `hayDays` is 0). Display converts per OI-0278 (lb DM/acre in imperial, kg DM/ha in metric; canonical kg DM/ha).
  - `feedCheckNeeded` = true when a left-out day has an unknown contributor that is an open event with hay out and no feed check since (the OI-0285 B condition, shown as "Feed check needed", same wording as MAP-1).
- **Window.** The calc takes any window. The map layer uses the same window as MAP-1 (the shared map date range: default last 12 months ending today, pickable; one control for all heat layers). The Locations column and filter use the **Locations metric window** (W1 season window, farm default season, remembered per device, Pb), the same window as every other Locations metric column. The defaults differ for the same reason MAP-1's and DMI/ac's do.
- **Output (per location, for the window):** `{ eligible, baleDays, hayDays, hayLeftOutDays, hayDmKg, hayDmPerHa, areaHectares, feedCheckNeeded }`. Compute-on-read. No schema change, no migration, no RLS. Sorting and filtering treat an ineligible row as having no value: it sorts after every eligible row in both directions, and the Bale-grazed filter excludes it. (In today's List, crop, confinement and storage render as legacy cards with no metric block, and archived rows are not shown, so "—" for these exists only at the data and formatter level. No new UI is added.)
- Composites: wraps existing helpers only (`isNoPasturePw`, `openPaddockWindowsOnDate`, the #541 event-wide F1 allocation — or `f1MeasuredHayOnEventDay` for day kind — `acreShareAmong`, `groupWindowsDailyDemand`, `isManagementLocation`). Do not reimplement hay allocation and do not loop overlapping `eventSpans` / `prorateSpanHayByDemand` per span. #533 rebases onto #541 once this lands. Registered with `registerCalc` as `MAP-2`, in a new module (suggested `src/calcs/bale-grazed.js`) imported from `src/main.js`.

**MAP-3: Bale-Grazing NPK by Paddock** (#533 amendment; Tim card t1871s7479, 2026-12-02 7:18 AM ET: "A, but also include NPK stats for all bale grazing events. That is the 'why' behind bale grazing is to improve a paddock."; brief `archive/session_briefs/ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md` Part D). Reuses the #459 / #462 NPK numbers and the Locations N / P / K attribution; **no new rates, no new allocation, no new price.**
- Computes: the N, P and K deposited on one paddock **on its bale-grazed days** (the MAP-2 `baleDays` set) over a date window, plus the leftover-hay NPK on that paddock from the bale-grazing events' close readings. Elemental kg is canonical; P and K are elemental (#462), so the P₂O₅ / K₂O hover applies unchanged.
- Inputs: the location; `windowStart` / `windowEnd`; `today`; an optional `eventId` (event view, below); every input MAP-2 takes, plus `batchNutritionalProfiles` (for leftover-hay percents, as `computeLocationMetrics` already takes them).
- **Which days.** Exactly the MAP-2 counted days (`baleGrazedDays`: farm-local days in `[windowStart, min(windowEnd, today)]` with an open `no_pasture` window on the paddock; open inclusive, close exclusive). With `eventId`, only days on which **that** event has an open flagged window on the paddock. `baleDays` is the MAP-2 value (or that event's days) and is repeated in the output.
- **Source 1, manure (NPK-1, per group-day).** For each counted day `d` and each event `E` that has a flagged window open on the paddock that day: for every group window of `E` present on `d` with live head > 0, take the same slice `computeLocationMetrics` takes: live head, live average weight, the TIM-3 presence fraction of that day (`groupPresenceFractionOnDate`), and the group-day class rates from the member mix (`groupDayExcretionRates`, OI-0279; unknown class falls back to `DEFAULT_EXCRETION_RATES`, #459). Run `NPK-1` and multiply by the paddock's effective-area share of **all** windows of `E` open that day (`acreShareInPool` over `openPaddockWindowsOnDate(paddockWindows, { eventId, date })`, flagged and grazing windows alike, OI-0256 Mx1: NPK keeps every open window). A slice with head but no known average weight is an **unknown slice** (OI-0249 Gg / Zp), not 0. Only flagged windows' events count: another event on the same paddock that day with an unflagged window adds nothing here.
  - **Mixed days** (a flagged window open beside a grazing window of the same event) count by the same area share. Manure does not depend on which feed was eaten, so unlike hay (MAP-2: mixed days are left out) there is nothing to leave out. This keeps MAP-3 a strict subset of the Locations N / P / K for the same window and paddock.
  - **Hay itself is not an NPK source.** Eaten bales leave as manure (Source 1) and uneaten bales leave as leftover hay (Source 2); adding hay DM × hay % on top would count the same nutrient twice. Hay DM and hay NPK % never enter MAP-3.
- **Source 2, leftover hay (R1, `residualFeedNpkForLocation`).** Unchanged helper, called with `events` limited to events that have at least one flagged window on this paddock (any date) (or to `eventId`). Close readings dated inside `[windowStart, min(windowEnd, today)]`, positive remaining, DM and weight snapshots, and N / P / K % from the batch profile else the feed type, exactly as for the Locations N / P / K. A residual with no % or no weight / DM adds 0 and sets `residualNpkSkippedNoPct` / `residualNpkSkippedNoWeightDm` (OI-0276 hover note, never partial). Leftover hay counts **only when `baleDays > 0`** in the window (no bale days in the window, no leftover figure).
- **Totals and Unknown.** `nKg`, `pKg`, `kKg` = Source 1 + Source 2. Zp partial rule exactly as the Locations NPK: known slices sum and `npkPartial = true` when some slices are unknown; the three values are null (Unknown, "—") only when `baleDays > 0` and no slice was known and at least one was unknown. Known none (no group present on the counted days) is 0, not null. `baleDays` 0 gives `nKg = pKg = kKg = 0`, `nPerHa = pPerHa = kPerHa = null`, `npkPartial = false` (nothing to show; the surfaces omit the line).
- **Per area.** `nPerHa = nKg ÷ area_hectares` (same for P, K) when area is finite and > 0, else null, never 0: the same area basis as `computeLocationMetrics` `nPerHa`. Display converts per OI-0278 (`formatMeasure` / `formatPerArea`, family `npk`: kg and kg/ha metric, lb and lb/ac imperial).
- **Dollar value.** Where a surface shows one (event view only), it is NPK-2 on the MAP-3 kg with the same price lookup as the existing `detail-npk-line`. No new price source.
- **Event view.** `computeBaleNpk(location, ctx, { eventId })` with window = the event's life (event start date through `dateOut` or today). One call per flagged paddock of the event; the event total is the sum of the paddocks (null if any paddock is null and none known; partial if any is partial). Because the existing event NPK line uses end-of-period head and class rates and MAP-3 uses each day's, the two can differ slightly. On a fixture with constant groups and every window flagged they agree within display rounding.
- **Invariants (tests).** (1) For a paddock whose every open day in the window is a flagged day, with no close readings, MAP-3 N / P / K equals `computeLocationMetrics` `nKg / pKg / kKg`. (2) Over any window, MAP-3 manure ≤ the Locations value (a subset). (3) With `eventId` omitted, MAP-3 = the sum over the paddock's flagged events of the `eventId` results. (4) `computeLocationMetrics`, MAP-1 and MAP-2 outputs are byte-identical before and after on a fixture with flagged windows.
- **Eligibility, window, output.** Eligibility is MAP-2's: ineligible locations return `eligible: false` with every field null. The popup uses the map range (MAP-1 window); the Locations hover and the List summary use the Locations metric window. **Output:** `{ eligible, baleDays, nKg, pKg, kKg, nPerHa, pPerHa, kPerHa, npkPartial, residualNpkSkippedNoPct, residualNpkSkippedNoWeightDm, areaHectares }`. Compute-on-read; no schema change, no migration, no RLS.
- Composites: wraps only `baleGrazedDays`, `openPaddockWindowsOnDate`, `acreShareInPool`, `groupPresenceFractionOnDate`, `getLiveWindowHeadCount`, `getLiveWindowAvgWeight`, `groupDayExcretionRates`, `NPK-1`, `residualFeedNpkForLocation`, `isManagementLocation`, and NPK-2 for the event view. If the per-day slice loop in `computeLocationMetrics` is shared, extract it as a pure helper and prove the Locations numbers unchanged (invariant 4); otherwise call the same primitives. Contracts (walked 2026-12-02): `locationsById` is a `Map` (`acreShareInPool`, as MAP-2 already passes); the presence test is `groupPresenceFractionOnDate(gw, d, { eventDateOut, eventTimeOut, throughDate: today }) > 0` (no need to export `groupPresentOnDate`); `baleGrazedDays` takes the paddock windows (pass only the event's windows when `eventId` is set); `residualFeedNpkForLocation` takes `windowEnd` already clipped to today. Export-only changes to existing helpers (for example `DEFAULT_EXC`) are allowed. **Unaffected by #541:** MAP-3 reads no hay and no pasture DMI, so the #541 one memoised event-wide F1 allocation and per-day floor do not enter it (that allocation matters to MAP-1 and MAP-2 only); its manure slice is the same per-day NPK loop `computeLocationMetrics` runs, and invariant (1) pins it to that loop on the post-#541 code. Registered with `registerCalc` as `MAP-3`, in a new module (suggested `src/calcs/bale-npk.js`) imported from `src/main.js`.

**MAP-4: Imported Fertility by Paddock** (OI-0306; Tim t2135u, t2136u, t2138u, 2026-12-10; brief `archive/session_briefs/OI-0306_IMPORTED_FERTILITY_MAP_2026-12-10.md` §4–§8, docs commit 8dc8133e). The gradient view beside the unchanged binary Bale-grazed view (MAP-2); MAP-1, MAP-2 and MAP-3 are unchanged.
- Computes: per eligible paddock L over the map range `[windowStart, min(windowEnd, today)]`, `imported_npk(L) = Σ_d Σ_E M(L, E, d) × s(E, L, d)` (elemental kg N + P + K) and `imported_npk ÷ area_hectares` (kg/ha canonical). `M` is the manure slice the Locations NPK loop takes (NPK-1 per present group slice × the strip share of E's windows with hours that day). `s` is `npk.storedShare` on E's F1 allocation day record: 1 on a flagged-only day when L is flagged (even with hay unknown); otherwise `min(1, hay ÷ (hay + pasture))`; 0 on an open event's "no feed check yet" day; an unknown-hay day is unknown (adds nothing, partial). Missing weights follow OI-0249.
- Display figures: stored % of DMI (flagged-only days count the need as stored), MAP-2 bale days, leftover-hay NPK (R1, not in the value).
- Output: `{ eligible, importedNKg, importedPKg, importedKKg, importedNpkKg, importedNpkPerHa, storedPctOfDmi, storedFeedDmKg, pastureDmKg, baleDays, leftoverNpkKg, leftoverSkipped, partial, unknown, hasArea, areaHectares }`. Ineligible: `eligible: false`, values null. Map shading is the signed Net per area on a diverging red/green scale (see OI-0344b below). Connector read `paddock_imported_fertility`. Compute-on-read; no schema change.

**OI-0344b (Nutrient Flow net balance).** MAP-4 now returns, per eligible paddock and window: Livestock and Residual Feed (Est.) split into the bought/untracked share and the own-hay share; Fertilizer (stamped product `amendment_locations` N/P/K, `applied_at` in window); Transferred in (own-hay share of Livestock and Residual); Transferred out (harvest rows of the field, DM through `feed.dmKg`, percents through the OI-0304 chain, on the harvest date); Net = Livestock + Residual + Fertilizer + Transferred in − Transferred out. Own share comes from a per-pool composition replay (deliveries by batch; `pool_carry` inherits the source pool; checks scale or add bought feed). Shading = Net N+P+K per area on a diverging red/green scale, 95th-percentile symmetric, opacity 0.05 at zero and 0.15–0.85 otherwise. Crop land is eligible when it has a harvest or fertilizer row in the window. Connector `paddock_imported_fertility` adds bought, fertilizer, transferred and net fields; `TOOL_VERSION` '7'. Manure transfers and the farm report: OI-0344c.

**OI-0344c (manure transfers and farm nutrient balance).** Transferred in also adds manure spread from a confinement (stamped `amendment_locations` N/P/K of manure amendments whose batch is the confinement's capture batch or a typed batch sourced from a confinement). Hauled-in manure (typed batch with no confinement source, or legacy manure amendment) is Fertilizer. Confinement capture = manure deposited on the confinement (NPK-1 slices × confinement share) × Capture % ÷ 100; stockpile = captured − spreads to date, not clamped. Record amendment → Manure estimates the spread from the stockpile (all or a percent) or uses a typed/lab batch × quantity ÷ estimated volume. Reports → Farm nutrient balance shows own hay harvested, in storage at start, fed, adjusted, in storage at end, received by paddocks and not returned, paddock rows, confinement stockpiles and unlinked harvest batches. Connector adds manure and storage fields and a `farm_balance` block; `TOOL_VERSION` '8'.

**OI-0349 (Net Nutrient Flow map polish).** The map view is named Net Nutrient Flow (user-visible labels only; ids unchanged). Shading uses six discrete tiers of Net N+P+K per area: S is the second-largest |Net per area| over known eligible paddocks (the largest when n = 1, or when the second largest is 0); tier 1 |v| ≤ S/3, tier 2 ≤ 2S/3, tier 3 above, clamped. Gain tiers are green "/" hatching, loss tiers red backslash-shaped hatching, with white casing over a tint (spacing 12/8/5 px, tint 0.22/0.32/0.42). Zero, No data, ineligible and empty-range styles are unchanged. `scaleS` and `shadeT` on the MAP-4 map result are unchanged and no longer drive the map shading.

**OI-0351 (Net Nutrient Flow straight fill shading).** The hatching and tiers from OI-0349 are removed. Known non-zero paddocks are flat fills at opacity 0.75 (the pasture heat map fill opacity). The fill colour runs continuously from a light tint (#C8E6C9 gain, #FFCDD2 loss) near zero to the full sign colour (#2E7D32 gain, #C62828 loss) at or beyond S, where S is the OI-0349 robust scale (second-largest |Net per area|); borders are #1B5E20 (gain) and #B71C1C (loss), weight 2. The legend is the continuous diverging bar from −S through 0 to +S, with a zero chip, the No data chip, and the note "Paddocks beyond ±S use the end colour." when a paddock is beyond ±S. The Net Nutrient Flow name and the legend wrapping from OI-0349 stay. Zero, No data, ineligible and empty-range styles are unchanged.

**MAP-5: Confinement Capture and Stockpile**
- Computes: manure deposited on one confinement through a date (NPK-1 slices × that confinement's share of the event-day) × Capture % ÷ 100, and the unspread stockpile after stamped spreads. Capture % blank, 0 or negative is not estimated. Stockpile is not clamped.
- Share: only confinements open → equal split; every confinement window has area beside land → strip share; an area-less confinement beside land → each confinement window gets 1 ÷ the pool. A capture batch label starts with "Captured manure: ".
- Output: `{ estimated, partial, capturePercent, animalDays, deposited, captured, notCaptured, spread, stockpile, exceedsCapture }`. Caller passes today. No schema change.

**MAP-6: Farm Nutrient Balance**
- Computes: own hay harvested in the window (H), in storage the day before the window (S0), fed (F), adjusted (A), in storage at the clipped end (S1), received by paddocks from own hay (R) and not returned (F − R, signed). Check is H + S0 against F + A + S1. Unlinked harvest batches are listed and are not in H. Returned feed keeps the own parts frozen at the return.
- **Unknown DM %:** `valueBatchQuantity` treats a batch with no DM % on the batch or its feed type as unknown. It returns null nutrients with `ok: false`, so the farm nutrient balance skips that quantity, counts it in `skipped`, and marks itself partial. It is never booked as 0.
- Output: `{ empty, partial, skipped, harvested, storageStart, fed, adjusted, storageEnd, checkLeft, checkRight, receivedFromOwnHay, notReturned, storageByField, sourceUnknown, confinements }`. No schema change.

**MAP-7: Map Data Table**
- Computes: the map's five layers as a table (normal, pasture heat, bale-grazing top 10, bale-grazed days, net nutrient flow) over the report's own date range. Archived locations are left out. The caller passes today. The window end is clipped to today.
- Output: `{ layer, emptyRange, rows }`.

**REP-4: Location report**
- Computes: one row per location for a date window. Pasture dry matter is the map figure. Hay harvested keeps mixed units apart. Manure and product applications are split by the product's category. Grazing nitrogen, phosphorus and potassium come from the location metrics, leftover hay included. Archived locations appear only when they had activity. Amendment dates use the UTC date part. Unknown nutrients stay unknown. The caller passes today.
- Output: `{ emptyRange, categories, rows }`.

---

### 4.P Planned, not built (excluded from the sync test)

Parked 2026-12-10 (OI-0297 R12, Design ruling): designed and kept intact, not registered, not on the #441 queue. Building it needs Tim to schedule it (OI-0070).

**EST-1: Event Pasture Accuracy**
- Computes: Estimated vs actual pasture performance for a closed event. Surfaces as a summary card at event close and as data points in an accuracy trend report. Orchestrates existing calcs — no new formulas, just comparison logic.
- **Requires:** Event must be closed (`dateOut` exists). Pre-graze AND post-graze observations must exist (forage height at minimum). Paddock must have a forage type set (for `dmPerUnit`, `residual`, `utilization`).
- **Inputs:**
  - `event` — closed event with `dateIn`, `dateOut`
  - `preGrazeObs` — event_observation with `observation_phase = 'pre_graze'` (forage_height_cm, forage_cover_pct)
  - `postGrazeObs` — event_observation with `observation_phase = 'post_graze'` (post_graze_height_cm)
  - `forageType` — from paddock location (dm_kg_per_cm_per_ha, utilization_pct, residual_height_cm)
  - `paddockArea` — hectares (from location)
  - `groupWindows[]` — for DMI-3 demand
  - `feedEntries[]` + `feedChecks[]` — for DMI-1 stored feed consumed
- **Output:**
  ```
  {
    // Estimated (from pre-graze observation + FOR calcs)
    estimatedStandingDmKg,        // FOR-1(pre-graze height, cover, area, forage type)
    estimatedUsableDmKg,          // standing × utilization%
    estimatedDaysGrazing,         // FOR-3(usable DM, daily demand)
    configuredUtilizationPct,     // from forage type

    // Actual (from event outcome + post-graze observation)
    actualDaysGrazed,             // dateOut - dateIn
    actualRemainingDmKg,          // FOR-1(post-graze height, cover, area, forage type)
    actualPastureDmConsumedKg,    // standing - remaining (forage measurement method)
    actualStoredFeedConsumedKg,   // DMI-1(entries, checks)
    actualTotalDmiKg,             // DMI-3 × actual days
    actualPastureDmiKg,           // total - stored (mass balance method)
    actualUtilizationPct,         // pasture consumed ÷ standing × 100

    // Variance
    daysVariance,                 // estimated - actual (positive = overestimated)
    daysVariancePct,              // variance ÷ estimated × 100
    utilizationVariance,          // actual - configured (positive = grazed harder than expected)

    // Sanity check: two methods of computing pasture consumed
    forageMeasurementDmKg,        // standing - remaining (from height observations)
    massBalanceDmKg,              // total DMI - stored feed (from demand - feed records)
    methodDivergenceKg,           // forageMeasurement - massBalance
    methodDivergencePct,          // divergence ÷ forageMeasurement × 100
  }
  ```
- **Interpretation guide (for UX):**
  - `daysVariance > 0` → overestimated ("thought it would last longer than it did"). Forage type params may need downward adjustment.
  - `daysVariance < 0` → underestimated ("pasture lasted longer than expected"). Params are conservative.
  - `daysVariance ≈ 0` → estimate was accurate.
  - `methodDivergencePct > 15%` → the two methods disagree significantly. Possible causes: forage observation inaccuracy, unrecorded feed, or forage type `dmPerUnit` calibration is off. Worth flagging to the user.
  - `utilizationVariance > 10%` → animals grazed harder (or lighter) than the configured utilization %. Over time, this variance tells the user whether to tune their forage type utilization setting.

- **Composites:** FOR-1 (×2: pre-graze + post-graze), FOR-3 (estimated days), DMI-1 (stored feed consumed), DMI-3 (daily demand)
- **v2-only:** No v1 equivalent. V1 had no estimated vs actual comparison.

- **Surface 1 — Event Close Summary Card:**
  - Appears on the event detail sheet after an event is closed and both pre-graze + post-graze observations exist.
  - Headline: `Estimated {N} days → Actual {M} days ({±X%})` — estimated days display with 2 decimal places (e.g., `1.25`); actual days are always integers.
  - Sub-metrics (2×2 grid):
    - Est. pasture DM: `{lbs}` | Actual consumed: `{lbs}`
    - Utilization: `{config}% → {actual}%` | Stored feed: `{lbs}`
  - If method divergence > 15%, show a muted hint: "Forage measurement and mass balance differ by {N}% — observations or feed records may need review."
  - If no post-graze observation, show: "Add post-graze observation to see accuracy comparison."
  - Card is read-only. No actions.

- **Surface 2 — Accuracy Trend Report:**
  - Lives in Reports as a tab or section (exact placement TBD when Reports are built).
  - Each closed event with EST-1 data is a row/point.
  - Columns: location, event dates, estimated days, actual days, days variance %, utilization est/actual, method divergence %.
  - Over time, the user can see if their estimates are consistently high or low, and which forage types or locations are most inaccurate.
  - Optional chart: scatter plot of estimated vs actual days (ideal = 45° line).

---


### 4.U Shown in the app, not yet registered (OI-0297 §4; excluded from the sync test until registered)

| Proposed id | Module / function | Shown on | Phase |
|---|---|---|---|

Each gets a §4.x prose entry from Design and a registry entry from Build in its phase, then leaves this table.

## 5. Critical v1 Bugs — Must Fix in v2

| # | Bug | Impact | Fix |
|---|-----|--------|-----|
| 1 | Residual check by array index, not date (DMI-1) | New feed after check inflates DMI | v2 schema: absolute remaining per batch per paddock, time-filtered |
| 2 | startedUnits all-time cumulative (DMI-1a) | Feed check shows wrong starting point | last_remaining + new_since_check. .toFixed(1). Both codepaths. |
| 3 | NPK prices not date-stamped (NPK-2) | Historical values wrong if prices changed | npk_price_history table per farm (A16 resolved) |
| 4 | Global excretion rates (NPK-1) | Beef/dairy/sheep rates differ significantly | Per-class rates on animal_classes |
| 5 | Bag weight hardcoded 50 lbs (NPK-4) | Wrong DM for different bag sizes | Configurable per product |
| 6 | Manure density = water (UNT-2) | Conversion off by ~5% | Configurable (default 8.7 for slurry) |
| 7 | Equal NPK split across locations (NPK-3) | Multi-paddock events allocate wrong | Split by area × time, not equal |
| 8 | Utilization % is global (FOR-1) | Legume 60%, grass 40% — can't differentiate | Per-forage-type on forage_types table |
| 9 | No event price snapshots (CST-3) | Reports use wrong prices | Same fix as #3 — npk_price_history lookup |
| 10 | Weaning age hardcoded by species (ANI-3) | Dairy 60 days, beef 180 — can't differentiate | Per-class on animal_classes. beef_cattle/dairy_cattle species split provides distinct defaults. |

---

## Change Log

| Date | Session | Changes |
|------|---------|---------|
| 2026-12-10 | GTHO Design — OI-0297 calc catalog repair + Tim t2103u / t2105u | Standing rule recorded verbatim in the header. Purpose line: registry is the count (66). New §4.0 generated registry index (connector column). §2: Calculations screen in Settings → Tools (folds OI-0020). §4.4 adds ANI-AU, ANI-AUD, ANI-ADA, Lactation status (to be `ANI-LAC`); §4.6 heading 24; SUR-2 → BRC-1 (`src/calcs/`); DMI-9 heading says registered; DMI-4 floor + FOR-1 cap; FOR-3 round2 note; EST-1 parked to §4.P; new §4.U lists 11 shown-but-unregistered calcs. Brief `session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md`. |
| 2026-12-06 | GTHO Build — #655 / OI-0295 Design rulings on hay N | §4.2 DMI-8 chart labelling: `hay N` only when stored feed is in play that day; omitted on a pure-pasture day. |
| 2026-12-06 | GTHO Build — #655 / OI-0295 Part 1 (feed bars label measured consumption) | §4.2 DMI-8: new additive output `measured` (true when `actualBars` is set, else false; `status` and every other field unchanged) and the chart labelling rule (measured day label = hay eaten + implied pasture, `+N over target`, estimates stay `(est.) · Forecast`). Brief `archive/session_briefs/FEED_BARS_MEASURED_CONSUMPTION_2026-12-06.md`. Part 2 (R7, Tim t2052s8194 A): `projectMeasuredRunout` measured run-out helper; calculated days and the connector unchanged. No SQL. |
| 2026-12-04 | #612 / OI-0293 Part 2 as built | DMI-2: female bulk lots split into lactating and dry members from dated `animal_lactation_periods` (held 063, file only; RELEASED stays 62, HELD gains 63). Total head stays at today's lot count (OI-0294 is dated head-count history). Past DMI, DMI-9 and forecast numbers change on read once periods exist. Lambing / kidding and Wean / Dry off write periods in one durable write. Brief `session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md`. Owner: GTHO Build. |
| 2026-12-04 | #612 / OI-0293 Part 1 as built | DMI-2 lactation determination as built in `lactationStatusOn`; leftover "no lactation" wording removed from DMI-9 and FED-6; old calf-role-class rule dropped. New registerCalc 'Lactation status' (test count 48 → 49). Past DMI, DMI-9 and forecast numbers change on read for lactating females. Part 1 no schema change; RELEASED stays 60. Brief `session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md`. Owner: GTHO Build. |
| 2026-12-04 | GTHO Design — #612 / OI-0293 dry / lactating status | DMI-2 lactation determination replaced (note under DMI-2): derived per animal and day from calving and weaning records, dairy only by dry-off, a sold or dead calf does not end lactation, blank lactating % = dry %, no forecast from expected calving; `groupDayMembers` carries `lactating` into DMI-8, DMI-9, FED-6 and the forecast; past numbers change on read. Formula unchanged; count stays 46. Part 1 no schema change; Part 2 held migration 063. Owner: GTHO Design. |
| 2026-12-04 | GTHO Design — #579 / OI-0287 move-day calc (spec locked) | §4.1 NPK-1 Locations close-day note; §4.2 Ch1 close-day line and DMI-7 move-day link. Locations AUD / NPK count the close-day morning to the Ch1 close instant; a moved group's move day is one pasture day (carry from the closing event's hay over need to the new event's pasture, per moved-group share). Calc-only, no SQL; existing timed-close and move-day numbers shift on read. Live when the #579 PR merges. Brief `archive/session_briefs/MOVE_DAY_CALC_579_2026-12-04.md`. |
| 2026-12-03 | GTHO Design — Ch1 DST note (docs backlog) | §4.13 MAP-1 composites and §4.2 close-day Ch1: fraction uses `localHoursInDay` (23/25 h on DST days), never 24; pointer to OI-0287 / #579. No formula change. |
| 2026-12-02 | #453 / #569: Locations counts hay on 100%-stored paddocks | §4.2 DMI-7 implementation and §4.13 MAP-2: Locations uses span-fallback and a flagged-only-day share (MAP-2 `acreShareAmong`); pasture 0, stored = hay eaten; unknown-hay flagged day adds nothing and is partial; empty close = no reading, never 0. Need unchanged (11-18 / #515). Brief `LOCATIONS_FLAGGED_ONLY_453_2026-12-02.md`. Calc-only; no schema change. |
| 2026-12-02 | #533 amendment: MAP-3 bale-grazing NPK | MAP-3 added to §4.13 (now 3 formulas) beside MAP-1 and MAP-2; Purpose line 46 formulas. NPK deposited on a paddock's bale-grazed days (the MAP-2 day set): NPK-1 manure per group-day with the Locations area share (Mx1) and class rates (#459, OI-0279), plus leftover-hay NPK (R1, OI-0276). Hay DM and hay % are not a source (no double count). Mixed days count (manure does not depend on feed). Per-event variant for the event view. No new rates, allocation or price; MAP-1, MAP-2 and `computeLocationMetrics` unchanged. Tim card t1871s7479. No schema change. |
| 2026-12-02 | #541: pasture DMI double-count — one event-wide allocation, Ch1 close day | §4.2 DMI-7 implementation and DMI-8 Step 0b / Actual bars, and §4.13 MAP-1 formula + composites and MAP-2 composites, now use one memoised event-wide sweep-line allocation (demand counted once; per-day floor; event-wide then slice; pool starts at first delivery when carryover is 0). **Ch1** (Tim t1864s7438): the close day counts up to the close time on every F1 path, matching DMI-8 Step 0b. No new formula. Compute-on-read; CP-55/CP-56 impact: none; schema change: none. Owner: GTHO Design. |
| 2026-12-01 | #533: MAP-2 bale-grazed days and hay per acre | MAP-2 added to §4.13 (now 2 formulas) beside MAP-1. Counts farm-local days with an open `no_pasture` (100% stored feed, label "100% stored feed (bale grazing)", Tim Lb1) paddock window, and hay fed on those days using the existing F1 / Al1 / Sp-f / Mx-a attribution: flagged-only days; overlapping flagged events resolve each paddock-day into exactly one of `hayDays` or `hayLeftOutDays` (unknown wins), so `baleDays = hayDays + hayLeftOutDays`; mixed and unknown days are left out, never 0. Ineligible locations (crop, confinement, storage, archived) return `eligible: false` and `baleDays: null`. Map layer window follows the MAP-1 range; Locations column and filter follow the Locations metric window (Tr3). MAP-1 unchanged (Mg0). Tim t1824s7244. CP-55/CP-56 impact: none; schema change: none. Formulas +1 (45). Owner: GTHO Design. |
| 2026-12-01 | #526: MAP-1 pasture DM per acre and map heat layers | New §4.13 Map domain with MAP-1 (Pasture DM per Acre by Paddock). Same implied-pasture-per-area math as the Locations DMI/ac column (`computeLocationMetrics`), default window last 12 months ending today with a pickable range (Tim t1806s7168 W1 + pick). Daily per-group floor at 0, hay over need reported not netted, multi-paddock split by area share, Unknown never 0. Eligibility is X1 pasture + mixed_use (`mixed_use` is the stored value, OI-0271). Five green quintile bins and a tan bale-grazing top 10 (N1 grey no-data excluded from the rank). Compute-on-read. CP-55/CP-56 impact: none; schema change: none. Formulas +1, domains 12 → 13. Owner: GTHO Design. |
| 2026-12-01 | GTHO Design — OI-0231 follow-up (#459 / #462) | §3.1 excretion defaults updated to `DEFAULT_EXCRETION_RATES` 0.35 / 0.08 / 0.25 (NRCS AWMFH ch. 4 Table 4-8(b) beef cow; elemental P and K). Goat seed 0.45 / 0.11 / 0.31 noted. NPK-1 display: elemental labels with P₂O₅ / K₂O hover (#462). |
| 2026-11-29 | #377 slice 3: FED-19..24 plan lock, starting on-hand, variance, batch budget flag | New FED-19 through FED-24 in §4.6 from PR #524 (`85f8d4f`; locked spec `archive/session_briefs/STORED_FORAGE_LOCK_377_SLICE3_2026-11-28.md`, Tim t1766s6967 Le1 + Os1, t1767s6975 Bf1). Plan lock with full amount-only snapshot (blocks unconverted `%` lines), starting on-hand at lock (confirm/override, no reconstruction), post-lock receipts, budgeted on-hand series, actual-vs-budgeted variance split (feeding, shrink, other, $), and `batches.include_in_budget` with pool-level eaten rule. Schema: appends `stored_feed_plan_locks` + `batches.include_in_budget` to held migration 055 (file only, ceiling stays 52; apply needs verified backup + Tim yes). CP-55/CP-56: staged table/columns at 55, `BACKUP_MIGRATIONS[54]` defaults. Formulas +6. Owner: GTHO Design. |
| 2026-11-28 | #518: DMI-9 drops zero-demand no-hay days | DMI-9 Display: a species day (and herd day) with zero demand and no hay leaves the counted-day set. Zero-demand days with hay still count as hay over need, and the Dd1 counts follow (Tim t1789s7081 Zd1; ruling https://git.sarnford.com/Homelab/GTHO-v2/issues/518#issuecomment-2109). Calc and display only. CP-55/CP-56 impact: none; schema change: none. Owner: GTHO Design. |
| 2026-11-28 | #516: FED-18 plan line herd need and Recast | New FED-18 in §4.6 and a FED-15 note (Tim t1786s7064 Rc1; ruling https://git.sarnford.com/Homelab/GTHO-v2/issues/516#issuecomment-2082). One editable lb DM/day per line prefilled from herd need on the FED-16 basis; Recast keeps edited lines unless "Replace my edits too" is ticked; locked months never recast; preview, then confirm. Schema: `amount_source` on `stored_feed_plan_rows` in 055 (file only; apply needs backup + Tim yes). CP-55/CP-56 impact: the column round-trips, default 'herd'. Formulas +1. Owner: GTHO Design. |
| 2026-11-28 | #515: DMI-9 species rows and day basis | DMI-9 Display: species rows show total DM/head/day split into hay + pasture plus % from pasture (own demand), a "hay over need" flag, and a counted-day line (measured vs no-hay) with a run-rate "over M measured hay days" caption (Tim t1783s7050 Sp1 + Dd1; ruling https://git.sarnford.com/Homelab/GTHO-v2/issues/515#issuecomment-2072; PR #517 02ed01b). Presentation and output shape only; formula unchanged; CP-55/CP-56 impact: none; schema change: none. Owner: GTHO Design. |
| 2026-11-28 | #506: FED-15 full-feed fill, FED-16 grazing gap, FED-17 main batch units | New FED-15/16/17 in §4.6, from the #506 PR (`feat/506-full-feed-fill` 262c24e; Design review; locked spec `archive/session_briefs/FULL_FEED_FILL_GRAZING_GAP_506_2026-11-28.md`, t1767s6975 FF1 + GT1). 100% % lines per month; day-weighted grazing share in decimal days with grazing days and pasture DM, hidden under 1%; units of the main included batch (counted or as-fed). Compute-on-read; CP-55/CP-56 impact: none; schema change: none. Formulas +3; the header total was not re-audited here. Owner: GTHO Design. |
| 2026-11-28 | #377 slice 2b: FED-12 last winter by month, FED-13 scorecard, FED-14 Pf1 | New FED-12/13/14 in §4.6, from the slice 2b PR (`feat/377-scorecard` 074de39; Design review; locked spec `archive/session_briefs/STORED_FORAGE_REST_377_2026-11-28.md`, t1752s6901 Bu3 + Pf1 + D8 + N–S). Same-month-a-year-back history plus app fed at $45; months under plan on eaten for closed months only; $ saved from FED-9; waste % = FED-6 residual ÷ FED-10 fed; Pf1 whole % capped 0–100. Compute-on-read; CP-55/CP-56 impact: none; schema change: none. Formulas +3; the header total was not re-audited here. Owner: GTHO Design. |
| 2026-11-28 | #377 slice 2a: FED-9 cost, FED-10 fed, FED-11 pace | New FED-9/10/11 in §4.6, from PR #502 (Design review; locked spec `archive/session_briefs/STORED_FORAGE_REST_377_2026-11-28.md`, t1752s6901 D5 + Bu3 + O). Round-bale-only $56/$45 fallback; DM-weighted on-hand price, null if any stocked batch is unpriced; one season price for eaten and savings; fed by feeding date, all days, unknown if any row is unknown; pace on measured days, rounded-% tone, shared run-rate window. Compute-on-read; CP-55/CP-56 impact: none; schema change: none. Formulas +3; the header total was not re-audited here. Owner: GTHO Design. |
| 2026-11-28 | #377 slice 1: FED-8 stored-forage season forecast | New FED-8 in §4.6, from PR #500 (Design review; locked spec `archive/session_briefs/STORED_FORAGE_REST_377_2026-11-28.md`, t1752s6901 Fh1 + Hc1 + J1). On-hand DM keeps an unknown weight or DM unknown; remaining planned runs from tomorrow to the period end with today's herd held flat; surplus is green and deficit red; covers-through walk and carry-over divisor; J1 gating (30/60 days, unknown weight or DM, location mismatch; empty live batches ignored; no balance rows is not a mismatch); `no_plan` / `period_over` states. Compute-on-read; CP-55/CP-56 impact: none; schema change: none. Formulas +1 (FED-8); the header total was not re-audited here. Owner: GTHO Design. |
| 2026-11-20 | OI-0238 — Partial-day estimated demand | DMI-8 Step 0b: hour-prorate estimated demand on first/last days; first-day clock = earliest delivery on dateIn (else presence open — Tim confirmed); today still through end of today (OI-0209, no live clock). FOR-4 projection inherits fractions; acceptance ~3.61 on E event. NPK-1/3 callers → TIM-3 presence (not delivery clock, not TIM-1×24). Pasture capacity line gets end-of-today / after-today label (option A). DMI-5 unchanged. No migration. |
| 2026-11-18 | OI-0227 — FED-7 and the DMI-5 elapsed-hours split, as built | Documented from the code on main `718ad0dc` (PR #77 at `321fab28`, PR #79 at `718ad0dc`; both passed Design review). New FED-7 feed-check plausibility in §4.6 (implied DM/day per neighbouring interval vs hour-weighted `groupWindowsDailyDmiKg`; warn < 50% or > 400% on a pure-confinement single-pool event, > 400% only with pasture or another active pool; skip first reading, < 12 h, unknown or zero demand; defensive `negative`). §4.2 DMI-5 rewritten from "linear interpolation" to the hours-based split (local days, real 23 h / 25 h DST hours, untimed = local midnight, first-check-date hours at the first positive-length interval's rate, last check's date not measured, same-day pairs count); DMI-8 step 2 and the composites line follow; FED-6 notes that it inherits the split (consumed 11 → 11.4 bales on the test fixture). Compute-on-read; CP-55/CP-56 impact: none; schema change: none. Total formulas: 42 → 43. Owner: GTHO Design. |
| 2026-11-17 | OI-0225 — DMI-9 approved | Tim, 2026-11-17 9:18 AM ET, via Orchestrator: Q1 both bases labelled; Q2 floor at 0 + over-demand line; Q3 "Pasture should be green" (green above 0, muted at 0, no red; identity colour, not a threshold); Q6 sheep basis Jun–Oct 2026 = Sheep group at entry + 30 offspring at 60 lb (a basis row, no formula change). Formula unchanged; count stays 42. |
| 2026-11-17 | OI-0225 — DMI-9 implied pasture DMI (PROPOSED) | New DMI-9 in §4.2 (not built; Tim's request 9:04 AM ET via Orchestrator: "Implied DMI from pasture. This is the most important number."): predicted herd DMI (group windows as FED-6/DMI-8, plus `historical_animal_basis` where no window) minus stored feed over the same days; window lane uses FED-6 consumed on farm-measured days plus no-hay days (earlier check ≤ d < later check; dateIn ≤ d < dateOut), period lane uses fed (OI-0221 B) plus `historical_feedings`; netted then floored at 0 with a separate "stored over demand" figure and the raw signed value kept; lb DM/day, lb DM/head/day per species, % of demand; Unknown never 0. Header count corrected from the stale 37/11 to 42/12. Compute-on-read; CP-55/CP-56 impact: none; schema change: none. Total formulas: 41 → 42. Owner: GTHO Design. |
| 2026-11-17 | OI-0224 — FED-6 feed run rate | New FED-6 (`src/calcs/feed-run-rate.js`) in §4.6, documented from the code at `f353c72c` (PR #65, passed Design review): measured pool-day earlier check ≤ d < later check (the `poolDailyActual` / DMI-8 convention), close day excluded, farm-measured days, count units only for bale / sq bale / bag, residual at close with "unknown" never 0, delivery-weighted batch cost with the $56/bale fallback, forecast shared with DMI-8 (no lactation), optional `periodStart` and per-event `byEvent` for the OI-0221 scorecard. Compute-on-read; CP-55/CP-56 impact: none; schema change: none. Total formulas: 40 → 41. Owner: GTHO Design. |
| 2026-05-04 | Reconciliation Session D — SUR-2 bale-ring cover helper | New SUR-2 (`survey.baleRingCover`) added to §4.9 Survey/Forage Quality Domain. Documents the inputs (`ringCount`, `ringDiameterFt` defaulting to 12.0 from `farm_settings.bale_ring_residue_diameter_cm`, `paddockAcres`), the four-output shape (`ringAreaSqFt` / `totalAreaSqFt` / `coverReducedPct` / `computedForageCoverPct`), the model rationale (rings as bare ground; only the final cover-derivation line flips if domain intent inverts), the paddock-area fallback (null when `paddockAcres` is null/zero — the count is still saved on the observation, no auto-fill happens), and the storage rule (the count goes on `paddock_observations.bale_ring_residue_count` / `event_observations.bale_ring_residue_count`; the derived cover only flows in via auto-fill and is then persisted as a normal `forage_cover_pct` value — re-running the calc later does NOT retro-update prior observations). v2-only formula (no v1 equivalent). Total formulas: 39 → 40. Pairs with V2_UX_FLOWS.md §7.4 (the user-facing surface) and the retired `archive/github/issues/GH-12_survey-sheet-v1-parity.md` (now a thin pointer). Origin: SP-9 (retired sprint spec). No code changes — documentation catch-up only. Owner: Cowork. |
| 2026-05-04 | Reconciliation Session C — calc helper catch-up (RECONCILIATION_PLAN_2026-05-03 CALC-1) | New `getLiveRemainingForMove(eventId)` helper documented in §4.6 Feed Residual Domain. Lifts the OI-0139 implementation invariant out of CLAUDE.md grep contracts into the calc spec as the design statement of why the helper exists, what the formula is, the load-bearing strict-`>` rule on `(date, time)` comparisons, the same-instant edge case, and the no-prior-check fallback. Documents the three current consumers (feed-check sheet, move-wizard Step 3, sub-move close hint) and the rule that any fourth consumer must import the helper rather than re-derive the formula. Repeats the three CLAUDE.md grep contracts (no `lastCheckUnits != null ?` per-line formula, strict-`>` only in the helper, every consumer surfaces in `grep -rn "getLiveRemainingForMove"`). Cross-references V2_APP_ARCHITECTURE.md §4.6 (Derive on Read, Don't Store) — this helper is one of the four canonical applications of that doctrine. Section header updated from "(5 formulas)" to "(5 formulas + 1 helper)" so the table-of-contents reflects the addition without inflating the formula count. No code changes — documentation catch-up only. Owner: Cowork. |
| 2026-04-20 | OI-0119 — DMI-8 cascade rewrite | Full rewrite of §4.2 DMI-8. Corrective per CLAUDE.md §"Corrections to Already-Built Code" — original spec (2026-04-16) shipped with three latent bugs surfaced in 2026-04-20 field testing: (1) chart-data builders read the dead `event_observations` collection post-OI-0112 (four call sites), (2) actual path required BOTH bracketing feed checks (silent fallthrough on the common single-check case), (3) estimated path destructured `feedEntries: _feedEntries` and ignored deliveries, deriving `storedDmiKg` as the residual of pasture balance rather than from actual stored feed. New model: **cascade bucket walk** — pasture-first → stored-second → deficit-third allocation per day, with separate buckets for pasture DM (FOR-1-seeded, pooled across parallel open sub-paddocks) and stored DM (deliveries-seeded, re-anchored by feed checks). **Five statuses** (was three): adds `no_animals` (zero demand — legitimately nothing to feed, distinct from missing data) and `no_pasture_data` (missing observation or forage type — distinct from `needs_check`, carries inline CTA link). **Retroactive actual-conversion rule** — feed checks flip the prior interval's `storedDmiKg` bars from `estimated` → `actual`; pasture bars in that interval stay `estimated` (pre-graze observations are too subjective to true up retroactively). **Observation source** — `paddock_observations` (OI-0112 canonical), NOT `event_observations`. **Source-event bridge simplified to date-routing only** — for each chart day, find the event that owned that date and run DMI-8 against THAT event's self-contained cascade; no state handoff between events. Trade-off accepted: stored feed physically carried across event boundaries does not appear on the new event's chart unless logged as a delivery on the new event. **New sub-move close flow rule** — when the event has any stored-feed deliveries, sub-move close requires a feed check inline in the Close sheet (strikes a clean actual/estimated boundary). **Pre-graze partial default** — missing cover defaults to 100% with a "(Fix)" hint. **Parallel sub-paddocks** — pasture pooled across all currently-open paddock windows; sub-move open adds to the pool, sub-move close drops the closing window's attributable remainder. **Deficit render** — new red segment atop the stored stack with `+X deficit` sub-label; legend gains red swatch only when at least one bar has deficit. Sprint reconciliation impact: V2_UX_FLOWS.md §12 (forced feed check on sub-move close), §17.7 + §17.15 (5-status enumeration), UI_SPRINT_SPEC.md SP-3. CP-55/CP-56 impact: **NONE** (compute-on-read; no new columns). Schema change: **NONE**. Formula count unchanged (still 39). Related: OI-0119 (this OI), OI-0069 (closed — original spec), OI-0076 (closed — superseded deferral), OI-0075 Bug 3 (precedent fix pattern for silent field-name drift), OI-0112 (upstream migration that orphaned the read sites), OI-0113 (unblocked once this ships — last `event_observations` reader removed), OI-0118 (Edit Paddock Window dialog target for `no_pasture_data` CTA), OI-0070 (EST-1 unblocked for field testing). |
| 2026-04-16 | UI sprint — decimal precision | FOR-3 and FOR-4 output changed from integer (`Math.floor`) to 2 decimal places (`Math.round(x * 100) / 100`). Display rule: all estimated/forecasted day values render with 2 decimal places (e.g., `1.25`). Precision notes added to DMI-8 and EST-1 specs. |
| 2026-04-16 | UI sprint — EST-1 accuracy comparison | Added §4.12 Accuracy Domain with EST-1 (Event Pasture Accuracy). Compares estimated (pre-graze FOR-1 + FOR-3) vs actual (post-graze FOR-1 + mass balance) for closed events. Two surfaces: event close summary card (days accuracy headline) and accuracy trend report. Two-method sanity check (forage measurement vs mass balance). No new data stored — all compute-on-read from existing observations and feed records. Total formulas: 38 → 39. Domains: 11 → 12. |
| 2026-04-16 | UI sprint — DMI-8 daily breakdown | Added DMI-8 (Daily DMI Breakdown by Date) to the DMI domain. Three-state output (actual/estimated/needs_check) powers the 3-day chart on dashboard card and event detail sheet. Composes DMI-2/DMI-3 (demand), DMI-5 (stored feed interpolation), FOR-1 (standing DM). Declining pasture mass balance for estimates. Source event bridge for continuity across moves. Forage type required with inline prompt fallback. Total formulas: 37 → 38. |
| 2026-04-13 | Rotation calendar design (CP-54) | Added FOR-6 (Forecast Standing DM at Date) to the Forage domain and new §4.11 Capacity Forecast domain with CAP-1 (Period Capacity Coverage). Both formulas are required by CP-54 — FOR-6 drives the Estimated Status View DM gradient, and CAP-1 drives the DM Forecast View capacity split and surplus chip. Total formulas: 35 → 37. Domains: 10 → 11. |

---

*End of document. For data schemas see V2_SCHEMA_DESIGN.md. For code patterns see V2_APP_ARCHITECTURE.md. For UX flows see V2_UX_FLOWS.md.*
