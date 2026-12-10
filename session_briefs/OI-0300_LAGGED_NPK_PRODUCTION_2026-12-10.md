# OI-0300 phase A: lagged NPK → pasture production view, and OI-0304: default NPK % for feed types without a forage test

**Date:** 2026-12-10 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**OIs:** OI-0300 (forage growth / DM production, now phased), OI-0304 (recast 2026-12-10: default NPK % for feed types without a forage test, §5; the earlier intake-based hay-nutrient credit is deferred). Related: OI-0296 / OI-0297 P2 (`paddock_nutrient_deposition`), OI-0297 P3 (feed), OI-0299 (hay harvested per field), OI-0301 (Reports NPK fix).
**Status:** **PROPOSED.** Tim answered on 2026-12-10 (t2133u, 11:21 AM ET, in chat via Orchestrator): "ok we should use default numbers in teh absence of forage tests and i am not sure its worth trying to correlate better hay with higher excretion numbers." Result: the intake-based hay-nutrient credit is **deferred (Tim declined)**; OI-0304 is recast as default NPK % (§5); the anchor question is a Design default (§4, §9). No Tim answer is needed to start phase A. Design does not write `src/`, `tests/` or `supabase/`; Build writes those from this brief once locked.
**No SQL, no migration, no RLS, no schema release** for phase A or B (confirmed in §8). Compute on read, nothing stored (AGENTS.md Compute on Read).
**Base at writing:** docs tip `3541f889` (main `9e0da441` + the guided-setup docs). Code facts below were read from that tree on 2026-12-10, ~11:30 AM ET.

## 0. One paragraph

Tim is bale grazing G-4 this winter and expects it to grow more grass next year. His words (t2125u, via Orchestrator): to tease that out "we would actually have to look at NPK from a prior period (The prior 12 months) as it relates to the DM produced from pasture during a given season". And (t2126u, verbatim): "the time cows are on a given pasture correlates with how long it can support them from grass which would imply higher grass production." This brief specs a read-only **lagged view**: for each paddock and each grazing season, the N / P / K deposited in the 12 months **before** the paddock's first grazing day of that season, next to the pasture dry matter its animals **ate** in the season (stored feed already subtracted), per acre and per animal-unit-day. It runs on data the app already has. It is a **proxy for growth, not a measurement of growth**; §3 says when the proxy is trustworthy and how the view flags the paddock-seasons where it is not. Separately, Tim asked for **default NPK %** where a feed type or batch has no forage test (t2133u). Today leftover hay at a close reading adds 0 to NPK when its feed has no N / P / K % (OI-0276). §5 specs a default by hay kind (grass, peanut, alfalfa and so on), used only when no tested value exists, cited to a published table, and shown on the Calculations screen with a "default" or "tested" label. The earlier idea of crediting hay nutrients through the animals' excretion (the intake-based hay-nutrient credit, `NPK-7`) is **deferred, Tim declined 2026-12-10 (t2133u)**; §5.6 keeps the analysis as background. Per Tim's standing rule (t2103u) the lagged view is exposed to the assistant through a connector read tool (§6).

## 1. What I checked (read-only, 2026-12-10)

| Fact | Where | Why it matters here |
|---|---|---|
| Paddock NPK is `NPK-1` per group-day: head × (avg weight ÷ 1000) × presence days × class rate (kg per 1000 kg body weight per day; defaults N 0.35, P 0.08, K 0.25, elemental). **The rate does not depend on what the animals ate.** | `src/calcs/core.js`, `src/calcs/excretion-defaults.js`; spec §4.1 | A day on 100% hay deposits the same NPK as a day on grass. Hay nutrient content never enters. |
| The only hay nutrient the app counts is **leftover hay at a close reading** (R1, `residualFeedNpkForLocation`): `remaining qty × weight × DM% × N/P/K %`, closed events only, in-window close readings only. No % or no weight/DM → adds 0 and counts a skip (OI-0276). **On Down East Beef and Lamb (prod snapshot 2026-12-10) all 3 feed types (Alfalfa, Round bale- Grass, Round Bale- Peanut) have null N / P / K % and there are no batch nutritional profiles, so every leftover-hay reading is skipped today.** | `location-metrics.js` ~409–468; spec §4.13 MAP-3 Source 2 | Hay eaten is never credited as hay. Hay fed beyond need (`hayOverNeedKg`) is reported but, as far as I read the code, not counted for NPK unless a close reading records it as remaining (Build confirms in phase B). |
| `MAP-3` (bale-grazing NPK) = manure on bale-grazed days + R1, same helpers as Locations; MAP-2 `baleGrazedDays` = days with an open **flagged** window (`event_paddock_windows.no_pasture`, label "100% stored feed (bale grazing)"). | `src/calcs/bale-npk.js`, `bale-grazed.js` | The lagged view reuses these; nothing is reimplemented. |
| Pasture DM **eaten** per paddock is `computeLocationMetrics` `dmiKg` / `dmiPerHa` (MAP-1 wraps it): per day, `max(0, need − hay eaten)`, area-weighted among open pasture windows, flagged-only days excluded from pasture, unknown hay or weight days dropped (Unknown, never 0). `storedFeedDmiKg` is the hay eaten on the paddock. | `location-metrics.js` ~1040–1100; spec §4.13 MAP-1 | This is the production proxy, with stored feed already subtracted. |
| `computeLocationMetrics` `auds` counts a **solo** `no_pasture` window's own AU-days too. | `location-metrics.js` ~950–986 | The view needs a **pasture-only** AU-day figure (days counted for pasture). Build adds `pastureAuds` to the shared loop or derives it from the same day set as `countedDays`; Locations numbers must not change. |
| Season window: `farm_settings.season_start_month/day`, `season_end_month/day`, `resolveFarmSeason`, `periodContaining`, `defaultMetricWindow` (calendar year when unset; start after end wraps the year). | `src/calcs/farm-season.js` | Existing setting, reused. No new setting. |
| Hay nutrients: `batch_nutritional_profiles` (`n_pct`, `p_pct`, `k_pct`, `protein_pct`, newest `tested_at`), `feed_types` (`n_pct`, `p_pct`, `k_pct`). Feed entries carry `batch_id`, `location_id`, `date`, `quantity`, weight and DM snapshots. | `src/entities/*` | Inputs for §5. Existing resolver `resolveResidualNpkPercents` is batch profile, then feed type; no protein fallback. Feed-type `category` is a coarse app list (`hay`, `silage`, `grain`, `supplement`, `other` in the Feed types sheet; schema text also lists `haylage`, `balage`); all three Down East feed types are `hay`. `feed_types.forage_type_id` links a feed type to a `forage_types` row, which has `n_per_tonne_dm` / `p_per_tonne_dm` / `k_per_tonne_dm`, but no hay-NPK code reads those columns (only Settings → Forage types shows them), and only Alfalfa is linked. |
| Forage readings: `paddock_observations` (`forage_height_cm`, `forage_cover_pct`, `residual_height_cm`, open / close `type`, `bale_ring_residue_count`); FOR-1 turns height into standing DM; EST-1 (parked, OI-0070) compares estimated and actual per event. | `paddock-observation.js`; spec §4.3, §4.P | Optional validation only (§3.4). |

**Relayed from Orchestrator's read-only analysis, not re-verified by Design:** Down East Beef and Lamb has 32 bale-grazed paddock-days in 2026 and none from winter 2025–26. The analysis CSV is on another machine; nothing here depends on it.

**Two corrections to the "understated" framing (so Tim is not misled):**
1. Bale-day NPK is not zero today. Animals on hay deposit by the class-rate formula, and leftover hay with a close reading is added. What is missing is **hay-based accounting**: how much N / P / K came **in** with the bales and how much of it reaches the ground. Against a measured hay test the class rate can be too low for one nutrient and too high for another (worked in §8 T6: N +10%, P −37%, K +36% on the example hay). So the credit is a cross-check and a better number where a hay test exists, not simply "add more".
2. On grazing days the NPK deposited is mostly **recycled** forage nutrient; on hay days it is mostly **imported**. The first draft showed hay import separately; with the hay credit deferred (t2133u) the view shows the current animal-based NPK only, and the bale-day part of it (`npk_prior_bale`) is marked as such.
3. What does change for untested hay is **leftover hay**: §5 gives it a default % so it stops adding 0.

## 2. The lagged-response view (deliverable a)

**One row per eligible paddock per production season.** Eligible = `isManagementLocation` (land, pasture or mixed use, not archived unless the farm setting includes them). Crop, confinement and storage are `eligible: false`, not zero.

**Columns / fields (names are the connector's; the screen uses the same numbers in the farm's unit system, OI-0278):**

| Group | Field | Source |
|---|---|---|
| Identity | `location_id`, `name`, `area_hectares`, `season_start`, `season_end`, `anchor_date` | §4 |
| Prior-window fertility (**animal-based, current method**) | `npk_prior.n_kg / p_kg / k_kg`, `…_per_ha`; split `manure` vs `leftover_hay` (R1) | `computeLocationMetrics` over the lag window; leftover = `residualFeedNpkForLocation`, which uses the default NPK % of §5 when the hay has no test |
| Of which on bale-grazed days | `npk_prior_bale.n_kg…` and `bale_days` | `MAP-3` / `baleGrazedDays` over the lag window |
| Production proxy | `pasture_dm_eaten_kg`, `…_per_ha`, `pasture_auds`, `pasture_auds_per_ha`, `dm_per_aud_kg` | `FOR-7` (§3) |
| Context | `grazing_visits` (events with pasture days in the season), `pasture_days`, `rest_days_mean`, `stored_feed_share_pct`, `first_visit_dm_per_ha` | §3 |
| Relative | `production_index` = this paddock's `pasture_dm_eaten_per_ha` ÷ median of the **valid** paddocks that season | §3.3 |
| Validity | `flags[]` (codes in §3.2), `status: 'ok' \| 'caution' \| 'excluded'` | §3.2 |
| Optional validation | `readings_check` (pre/post forage readings vs DM eaten) | §3.4 |

**Rules.** Unknown is `null`, never 0 (same Z1 / Zp rules as Locations; known sums marked partial). A paddock never grazed in the lag window is a **known 0** for NPK (Z1). A paddock with no pasture days in the season has `status: 'excluded'`, flag `no_pasture_days`, and no production figures.

**What the view compares, in plain terms.** Within one season, across paddocks: do the paddocks that received more NPK in their prior 12 months show more pasture DM eaten per acre (and more AU-days supported per acre)? Because every paddock shares that season's weather, the `production_index` (relative to the farm median) is the figure to rank on. Year-over-year for the same paddock is shown but is confounded by weather and must be labelled as such.

**Composes, does not reimplement.** The view calls `computeLocationMetrics` twice per paddock (lag window for NPK; season window for DM), `baleGrazedDays`, `residualFeedNpkForLocation`, and the farm season helpers. Locations, MAP-1, MAP-3 and `paddock_nutrient_deposition` numbers do not change **from phase A**. They do change for untested leftover hay once OI-0304 (§5) lands, and the lagged view simply reads the same numbers, so the two never disagree.

## 3. The production proxy (deliverable b)

### 3.1 Definition: `FOR-7: Pasture DM Utilised (production proxy)` (proposed id)

- **Primary:** `pasture_dm_eaten_kg` and `pasture_dm_eaten_per_ha` = `computeLocationMetrics` `dmiKg` / `dmiPerHa` over the season window. Stored feed is already subtracted day by day. Display lb DM per acre in imperial (OI-0278).
- **Normalised by animal-days:** `pasture_auds` = AU-days (`ANI-AU` × `ANI-AUD`) on days counted for pasture only (excludes flagged-only days), area-share weighted exactly like `dmiKg`; `pasture_auds_per_ha` is Tim's t2126u idea in numbers ("how long it can support them"). `dm_per_aud_kg` = `pasture_dm_eaten_kg ÷ pasture_auds` is a **sanity figure**: a normal full-pasture day is about 11 to 14 kg DM per AU-day; a much lower value means animals were also on hay or the day counts are off (it feeds the supplementation flag).
- **Per visit:** `first_visit_dm_per_ha` is DM eaten per hectare in the first grazing visit of the season (the cleanest read of spring growth, because rest before it is the longest and most similar across paddocks). `rest_days_mean` is the mean days between a visit's close and the next open, from `event_paddock_windows`.
- **Label rule (same as OI-0296):** the figure is called **pasture DM eaten** / **utilised**, never "production", "growth" or "yield", in any key, display string or assistant description. The view's title and the assistant's explanation say "production proxy". Phase C (true growth) earns the word.

### 3.2 When the proxy is valid, and how the view flags the rest

The proxy equals growth only when animals are moved **because the forage is used up**, and when hay is recorded accurately on days it is fed. If the farmer moves on a calendar or a fixed stay, DM eaten tracks the schedule, not the grass.

| Condition | How the view tests it | Flag code | Status |
|---|---|---|---|
| Moves are forage-driven | The app has no per-move reason. **The view states the assumption in a banner and in the assistant's answer; it cannot verify it.** Indirect check: if every visit to the paddock in the season has the same stay length (±1 day) across at least 3 visits, flag. | `fixed_stay_suspected` | caution |
| Hay is recorded on supplemented days | Any hay-unknown day (`dmiHayUnknown`), any "Feed check needed" day (`dmiFeedCheckNeeded`), or an open event with feed out and no check | `hay_record_gap` | caution; **excluded** if more than 25% of the season's pasture days are affected |
| Little supplementation | `stored_feed_share_pct` = hay eaten on grazing days ÷ (pasture DM + hay eaten on those days). More than 25% | `supplemented` | caution; excluded above 50% |
| Enough days | `pasture_days` below 7 | `too_few_days` | excluded |
| Weights present | `dmiWeightUnknown` days (OI-0249) | `weights_missing` | caution; excluded if no known slice (Unknown) |
| Season complete | `today` before `season_end` | `season_in_progress` | caution (not comparable across paddocks until the season ends) |
| Area known | `hasArea` false | `no_area` | excluded |
| One paddock sampled | fewer than 5 valid paddocks in the season | `small_sample` (view-level) | caution; index shown but labelled |

The 25 / 50 / 7 / 5 thresholds are **design defaults to tune on real data**, constants in one module, not settings. Nothing is hidden: caution rows still show their numbers beside the flag; excluded rows show the reason and no production figure.

### 3.3 `production_index`

`index = pasture_dm_eaten_per_ha ÷ median(pasture_dm_eaten_per_ha of paddocks with status ok or caution that season)`. Median needs at least 3 valid paddocks, else `null` with `small_sample`. This removes the season's weather from the comparison. It is a ratio, so it has no unit.

### 3.4 Optional validation with pre/post readings (never a prerequisite)

When a visit has an open reading (`forage_height_cm`, cover) and a close reading (`residual_height_cm`) on the paddock, FOR-1 gives standing DM before and after. `readings_check` = (pre − post) ÷ DM eaten that visit. A ratio between 0.65 and 1.35 means the animal-demand figure and the readings agree (`agrees`); outside that, `disagrees` with the numbers shown. It adds confidence to a visit; a missing reading changes nothing. EST-1 (parked, OI-0070) is the larger per-event version and stays parked.

## 4. Windows (deliverable c)

- **Season definition = the existing farm season** (`farm_settings.season_*`, `resolveFarmSeason`, `periodContaining`; calendar year when unset; wrapped seasons work). No new setting. Tim can narrow it to the real grazing season (for example Apr 15 – Nov 15) under Settings; the view works with either. The tool also accepts an explicit `season_start` / `season_end` or a `year`.
- **Default season shown:** the most recent **completed** season; the current one is shown with `season_in_progress`.
- **Anchor for "prior 12 months": Design default A (not a Tim decision; Tim did not answer Q3, and Orchestrator asked Design to use A).** Per paddock, the anchor is the **first day in the season with pasture grazing** (a counted pasture day, not a flagged-only day). Lag window = `[anchor − 12 months, anchor − 1 day]`. This catches bale grazing in January to March that falls inside a calendar-year season but still before that paddock's first spring graze. The alternative, the farm season start date for every paddock, is simpler but misses January to March bale grazing when the season is the calendar year. Tool parameter `anchor: 'first_graze' | 'season_start'`, default `first_graze`. Lag length `lag_months` default 12 (allowed 6 to 24).
- **Fertility deposited after the anchor** (during the season) is returned separately as `npk_in_season` for context; it is not in the lagged figure.
- **Today's G-4 and this winter:** with a calendar-year season, winter 2026–27 bale grazing falls in the lag window of the **2027** season (first graze about May 2027). The first usable G-4 readout is therefore after the 2027 grazing season; a partial read (`season_in_progress`) can appear after the first visit.

## 5. OI-0304: default NPK % for feed types without a forage test (deliverable d, revised for Tim t2133u)

**Tim (t2133u, 11:21 AM ET Dec 10, verbatim):** "ok we should use default numbers in teh absence of forage tests and i am not sure its worth trying to correlate better hay with higher excretion numbers."

Reading (Orchestrator's, accepted here): the intake-based hay-nutrient credit is **not built now** (Q1 = C); the retention share (Q2) is **moot**. Instead, feed types or batches without a forage test fall back to a **default NPK % by hay kind**. §5.6 keeps the old analysis as background.

### 5.1 What is wrong today

- The only place hay nutrients enter paddock NPK is **leftover hay at a close reading** (R1, `residualFeedNpkForLocation` in `location-metrics.js`, used by Locations and by `MAP-3`). It multiplies the leftover DM by the hay's N / P / K %.
- The % comes from `resolveResidualNpkPercents`: latest `batch_nutritional_profiles` row for the batch, else the `feed_types` `n_pct` / `p_pct` / `k_pct`. If any of the three is missing, the leftover adds **0** and is counted as skipped (OI-0276, Tim t1347u: "that would be no NPK from hay, but if there were animals there that is the main source of NPK anyway and should always be counted"). The hover says "Leftover hay not counted — feed type has no NPK %".
- On Down East Beef and Lamb (prod snapshot 2026-12-10) all 3 feed types have null N / P / K % and there are no batch profiles. The Locations rows for 2026-01-01 to 2026-12-10 show **17 skipped leftover readings on 12 locations** (11 eligible paddocks plus the Corral, which is confinement). The 11 eligible paddocks hold about **2,815 kg DM (6,206 lb)** of leftover hay that adds 0 NPK.

### 5.2 Hay kinds (the app has no fine category)

- `feed_types.category` is coarse: `hay`, `silage`, `grain`, `supplement`, `other` in the Feed types sheet (`src/features/feed/feed-types-sheet.js`; the schema text also lists `haylage`, `balage`). All three Down East feed types are `hay`, so the category alone cannot tell grass from peanut from alfalfa.
- `feed_types.forage_type_id` can point to a `forage_types` row (species), but it is optional and only Alfalfa uses it on Down East. The `forage_types` N / P / K per tonne columns are shown in Settings → Forage types and are not read by any hay-NPK code.
- **Design: a "hay kind" is derived, not stored (no SQL).** Order:
  1. The linked forage type's name, if it names a kind (e.g. "Alfalfa").
  2. Else the feed type's name, matched case-insensitively on whole words: `alfalfa`, `clover`, `legume` → **legume / alfalfa hay**; `peanut` → **peanut hay**; `mixed` → **mixed hay**; `grass`, `bermuda`, `bahia`, `fescue`, `orchard`, `ryegrass`, `timothy` → **grass hay**; `baleage`, `haylage`, `silage` → **baleage / haylage / silage**.
  3. Else the feed-type `category`: `silage`, `haylage`, `balage` → **baleage / haylage / silage**; `hay` → **grass hay** (the fallback hay kind, flagged `kind_assumed`).
  4. `grain`, `supplement`, `other` with no name match → **no default**. Leftover stays 0 with today's skip note.
- Down East mapping: "Alfalfa" → legume / alfalfa hay (linked forage type); "Round bale- Grass" → grass hay; "Round Bale- Peanut" → peanut hay. **Data note:** the batch named "Peanut Hay" (30 bales, bought 2026-10-31) is linked to the feed type "Round bale- Grass", so it would get the grass default. Build does not guess from batch names; Tim can relink the batch or set the feed-type N / P / K if it matters. Flag for Orchestrator, not a card.

### 5.3 Precedence (one value per nutrient, with its source)

For each leftover item and each nutrient (N, P, K) separately:

| Order | Source | Label `source` |
|---|---|---|
| 1 | Latest `batch_nutritional_profiles` row for the item's batch (newest `tested_at`) with that nutrient's % | `tested_batch` |
| 2 | The item's feed type `n_pct` / `p_pct` / `k_pct` (entered by the farm on the Feed types sheet) | `tested_feed_type` |
| 3 | **New:** the hay-kind default (§5.4) | `default` |
| — | Nothing above, and no default for the kind | none: adds 0, counted as skipped (today's OI-0276 behaviour) |

- "Tested" means a value the farm entered or a lab result recorded in the app. A test always overrides the default. If the batch profile has a value for N but not P, N is `tested_batch` and P falls through to the next level. The three nutrients can have different sources; the output lists them per nutrient.
- **Crude protein is not used as a shortcut for N** (N = CP ÷ 6.25). The defaults are derived that way from published CP, but a farm's own CP on a batch profile is not read. This keeps the resolver simple; it can be added later.
- The resolver returns `{ n, p, k, sources: { n, p, k }, hayKind, kindAssumed }`. It extends `resolveResidualNpkPercents`; the existing two levels keep their order and values.
- **Units:** all % are **percent of dry matter, elemental** (N, elemental P, elemental K), the basis the app already uses for `NPK-1` and leftover hay (#462 labels elemental; the hover shows P₂O₅ = P × 2.291 and K₂O = K × 1.205). The leftover DM is already DM (`qty × weight × DM%`), so no moisture conversion.

### 5.4 Default values and citations

Source for all rows: **University of Arkansas Division of Agriculture, Cooperative Extension Service, FSA3043 "Composition of Selected Livestock Feeds"** (Gadberry; document code FSA3043-PD-6-2015RV), table "Composition of Selected Livestock Feeds", columns CP %DM, P %DM, K %DM. The table gives no N column; **N % of DM = CP % of DM ÷ 6.25** (standard crude-protein factor; Design conversion, shown as such). All values are % of dry matter and elemental. URL: https://www.uaex.uada.edu/publications/pdf/FSA-3043.pdf (read 2026-12-10).

| Hay kind | Table row used | CP % DM | **N % DM** (CP ÷ 6.25) | **P % DM** | **K % DM** | Status |
|---|---|---|---|---|---|---|
| Grass hay | "Bermudagrass Hay, Arkansas" | 13.10 | **2.10** | **0.38** | **1.98** | cited |
| Mixed hay | "Mixed Grass Hay, Arkansas" | 11.50 | **1.84** | **0.29** | **1.74** | cited |
| Legume / alfalfa hay | "Alfalfa Hay, Arkansas" | 19.50 | **3.12** | **0.31** | **2.18** | cited |
| Peanut hay | "Peanut Hay, Dairy One" | 11.40 | **1.82** | **0.16** | **1.63** | cited; see cross-check |
| Baleage / haylage / silage | "Bermudagrass Silage, Dairy One" | 13.50 | **2.16** | **0.29** | **2.19** | cited; grass-based only |
| Grain, supplement, other | none | — | none | none | none | no default |

Cross-checks and caveats:
- **Peanut.** UGA Extension (Glen Harris, Farm Progress 2008, "How valuable is peanut hay?") gives peanut vines averaging 1.7% N, 0.35% P₂O₅ and 2.1% K₂O, which converts to about **N 1.7, P 0.15, K 1.74** elemental (P₂O₅ ÷ 2.291, K₂O ÷ 1.205). That agrees with the Dairy One row. The basis (DM or as-fed) is not stated in the article.
- **Grass.** The same table's "Bermudagrass Hay, Dairy One" row is CP 10.90, P 0.20, K 1.68 (N 1.74). Hay composition varies by field, year and maturity (the publication says so). The Arkansas average is used because it is the regional value; it is a default, not a measurement.
- **Baleage / silage** default is a grass silage. Alfalfa silage is higher (CP 19.0). A legume baleage with no test would be understated; rare.
- **Rounding:** store to 2 decimals. N values are Design's division of the published CP.
- The publication itself warns that book values are estimates and forage testing is the accurate way. The screen says the same (§5.5).

### 5.5 Where the defaults show, and "default" vs "tested"

- **Settings → Tools → Calculations** (OI-0297 P1 screen; not on main yet, #699): a reference block **"Default hay NPK % (used when there is no forage test)"** listing §5.4 with units ("elemental, % of DM"), the citation, and the line "A forage test on the batch or feed type overrides the default." It is a reference table, not a registered calc, so it needs no §4 calc heading.
- **Locations NPK hover / note and the MAP-3 bale NPK display:** when a leftover used a default, the existing OI-0276 skip note ("Leftover hay not counted — feed type has no NPK %") is replaced by **"Leftover hay uses default NPK % (grass hay) — no forage test"** (kind name filled in). When a test was used, no note. When no default exists (grain etc.), today's skip note stays.
- **Assistant (t2103u):** the connector read `paddock_nutrient_deposition` (OI-0296) and `calc_catalog` return, per leftover, `leftover_npk_source: 'tested_batch' | 'tested_feed_type' | 'default' | 'none'` and `hay_kind`, so the assistant can say "default" or "tested". No new tool.
- **Feed types sheet:** no change required. Optional later: show the default that would apply as placeholder text in the empty N / P / K boxes.

### 5.6 Background only: the intake-based hay-nutrient credit (deferred)

**Deferred, Tim declined 2026-12-10 (t2133u).** The first draft proposed `NPK-7`: N / P / K brought in with fed hay and the part returned to the ground (eaten × % × (1 − animal-keep share) + leftover × %), shown beside the animal-based `NPK-1` and never added to it. It is kept here only as background. It is **not** registered, not exposed to the assistant, and not planned. If Tim reopens it, the old text is in commit `f2fac7d6` of this branch. Its id `NPK-7` is not reserved.

### 5.7 Constants or farm-editable?

**★ App-wide constants** in one module (suggested `src/calcs/hay-npk-defaults.js`), shown on the Calculations screen. Reasons: no SQL or migration; one cited source; a farm that has a test, or disagrees with a default, already overrides it by entering N / P / K % on the feed type or batch. Farm-editable defaults would add a settings table and a migration for little gain. Not worth a Tim question.

### 5.8 Affected calcs and screens

| Where | Change |
|---|---|
| `resolveResidualNpkPercents` (`location-metrics.js`) | add level 3 (hay-kind default) and the source labels |
| `residualFeedNpkForLocation` (R1) | leftover with no test now uses the default; skip counters only for "no default" and missing weight/DM |
| Locations N / P / K (rows, totals, hover note) via `computeLocationMetrics`, `buildLocationMetricRows`, `aggregatePeriodTotals` | **numbers rise** where untested leftover hay exists |
| `MAP-3` bale-grazing NPK (`src/calcs/bale-npk.js`) and its display | same, for leftover hay on bale-grazed days |
| Reports → NPK | today its own split (OI-0301 fixes it to Locations); after OI-0301 it inherits the change |
| Connector `paddock_nutrient_deposition` (OI-0296) | same numbers as Locations, plus the source label |
| Calendar past-event detail sheet, event detail, dashboard card | **no change**: they use event-level `computeEventNpkToDate` (`NPK-1` only), which reads no hay |
| Settings → Tools → Calculations | new reference block (§5.5) |
| Lagged view (phase A) | reads the same Locations numbers; no separate logic |

**OI-0276 relationship.** OI-0276 locked "residual hay without N / P / K % contributes 0 and never blanks the pasture". This item keeps the second half (never blanks) and replaces the first for hay kinds that have a default: the residual now contributes the default. Residuals with no weight or DM still add 0. Record the amendment in OI-0276 when this lands.

### 5.9 Visible number change (Down East, 2026 data, read-only prod snapshot)

Leftover hay on the 11 eligible paddocks, 2026-01-01 to 2026-12-10: about 2,815 kg DM. All of it is feed type "Round bale- Grass" → grass-hay default N 2.10, P 0.38, K 1.98 % of DM.

| | N | P | K | N + P + K |
|---|---|---|---|---|
| Added to paddock NPK, kg | 59.0 | 10.7 | 55.7 | 125.4 |
| Added, lb | 130.1 | 23.6 | 122.9 | 276.6 |

Per paddock (lb, N / P / K): E-3 39.9 / 7.2 / 37.7 (largest; 1,905 lb DM leftover); J1-2 15.8 / 2.9 / 15.0; K-5 11.5 / 2.1 / 10.9; J1-1 11.5 / 2.1 / 10.8; G-2 11.3 / 2.1 / 10.7; J3-3 11.3 / 2.1 / 10.7; J3-1 10.4 / 1.9 / 9.8; F-3 5.8 / 1.0 / 5.4; E-5 5.7 / 1.0 / 5.3; E-2 3.5 / 0.6 / 3.3; E-4 2.3 / 0.4 / 2.2; E-1 1.2 / 0.2 / 1.1. Against the farm's 2026 paddock NPK total of about 10,800 lb this is about 2.6%, but on E-3 it is about 23% of that paddock's NPK (362 lb). Locations, Reports (after OI-0301) and the connector will all show the higher numbers. **Feed types that already have N / P / K % do not change.**

### 5.10 Acceptance tests (OI-0304). Example data unless marked Down East

**D1 Precedence.** Item with batch profile N 1.5, feed type N 1.8 → N = 1.5 `tested_batch`. Item with no batch profile, feed type P 0.30 → P 0.30 `tested_feed_type`. Item with neither, feed type "Round bale- Grass" → grass default N 2.10, P 0.38, K 1.98, `default`. Item with batch profile N only and no feed-type P / K → N `tested_batch`, P and K `default`.

**D2 Hay kind.** "Alfalfa" (linked forage type Alfalfa) → legume. "Round Bale- Peanut" → peanut. "Mixed grass hay" → mixed. Category `silage`, name "Corn silage" → baleage / silage default. Category `hay`, name "Bale 7" → grass hay, `kind_assumed: true`. Category `grain`, name "Corn" → no default, adds 0, skip counted.

**D3 Worked leftover (example).** One close reading, 1 bale left, 272.1557 kg per bale, DM 90% → 244.94 kg DM. Grass default: N 244.94 × 0.0210 = **5.14 kg (11.3 lb)**; P 0.93 kg (2.05 lb); K 4.85 kg (10.7 lb). Peanut default: N 4.47 kg, P 0.39 kg, K 3.99 kg. With a tested feed-type N 1.5%: N 3.67 kg, source `tested_feed_type`.

**D4 No change for tested feed.** A fixture where every feed type has N / P / K % gives byte-identical Locations, MAP-3 and connector NPK before and after.

**D5 Visible change (Down East snapshot).** 2026-01-01 to 2026-12-10: 17 skipped leftovers before; after, 0 skipped for `no_pct` on eligible paddocks; farm total added N + P + K ≈ 276.6 lb; E-3 added ≈ 84.9 lb. Missing weight/DM skips unchanged.

**D6 Never blanks.** A leftover with no weight or DM still adds 0 and never nulls manure NPK (OI-0276 kept).

**D7 Labels.** Hover shows "default" wording only when a default was used; the Calculations block lists the five hay kinds with citation; connector output has `leftover_npk_source` and `hay_kind`.

**D8 Units.** Defaults are elemental % of DM; hover P₂O₅ / K₂O use × 2.291 / × 1.205; imperial display lb.

**D9 Deferred credit absent.** No `NPK-7` registration, no hay-based block in any tool or view, `gen-calc-index --check` clean.

**No SQL, no migration** for OI-0304: defaults are code constants; no new column.

## 6. Phases and OI-0297 fit (deliverable e)

| Phase | What | Needs | Where |
|---|---|---|---|
| **A: lagged view** (OI-0300 phase A) | `FOR-7`, `FOR-8`; connector read `paddock_fertility_response`; a Reports "Response" view; flags, index, per-visit, validation | Existing data only. Anchor = Design default A (§4). Builds on the OI-0297 P1 registry and P2 shared helpers | After OI-0297 P2 (same composition helpers) and after OI-0301 (both touch `src/features/reports/index.js`). Connector redeploy = Tim go-live card |
| **B: default NPK % for untested feed types** (OI-0304, recast) | Resolver level 3 (hay-kind default) in `resolveResidualNpkPercents`; source labels; Calculations reference block; hover note | Tim t2133u (defaults in the absence of forage tests). No Tim answer needed | Own small PR, independent of A; can go before or after A. Changes Locations / MAP-3 / connector NPK where untested leftover hay exists (§5.9) |
| ~~B: hay-nutrient credit~~ | intake-based credit `NPK-7` | — | **Deferred, Tim declined 2026-12-10 (t2133u)** (§5.6) |
| **C: true growth** (rest of OI-0300) | Growth between a post-graze residual and the next pre-graze reading, FOR-1 conversions, harvest as removed DM (OI-0299), a stored growth model | Tim's open questions in OI-0300 (growth definition, height → DM source, behaviour with few readings) and enough readings | Not scheduled; this brief changes none of those questions |

**Assistant exposure (t2103u):** `FOR-7` and `FOR-8` are registered with `connector.tools: ['paddock_fertility_response']` and appear in `calc_catalog` and the Settings → Calculations screen. (`NPK-7`, the deferred hay credit, is **not** registered or exposed.) The OI-0304 default table is a reference block on the same screen, not a registered calc. The tool is a read-only named read in `gtho-mcp` like OI-0296: inputs `season` (year or start / end, default last completed), `anchor`, `lag_months`, `location_ids?`; output rows as §2 plus `farm_summary` (valid paddocks, median, correlation `r` between `npk_prior_per_ha` and `pasture_dm_eaten_per_ha` over valid paddocks, shown only with 5 or more valid paddocks and labelled "one season, not proof"), `calc_ids`, the assumption banner text, and the flag legend. It never names the proxy production. Display strings follow `formatMeasure` / `formatPerArea`. Tool description tells the assistant to state the forage-driven-moves assumption. Where leftover hay used a default NPK %, the tool reports `leftover_npk_source: 'default'` (§5.5).

## 7. Data sufficiency and what to record this winter (deliverable f)

**What the data can and cannot say.**
- G-4 is one paddock, one winter, one next season. Even a clear bump is **one comparison**, not proof. The view's value this year is a **baseline and a method**; it gets better each winter.
- Comparisons that mean something are within one season, against 3 or more similar paddocks that were **not** bale grazed (same forage, similar stocking and rest). Other differences (soil, forage mix, rest days, rainfall by paddock, grazing intensity the year before) are not controlled; the view says so.
- Bale grazing concentrates nutrients where bales sit; a paddock-wide per-acre average can hide the effect. Per-acre figures are paddock averages.
- Hay is a net **import**; the field it was cut from lost those nutrients (OI-0299 would show that side). Not in scope here.
- No bale grazing was recorded in winter 2025–26, so the 2026 production season has nothing to show from it; G-4's winter 2026–27 is the first baseline.

**What Tim records for G-4 (now, while it is being fed):**
1. **Each feeding as a feed entry on G-4 with its batch**, so the hay's N / P / K % is known. Check the entry's location is G-4 (the paddock), not the barn.
2. **A forage test on the batch if he has one** (Feed → batch → nutritional profile): N, P, K % if the lab report has them. Without a test the app now uses the default NPK % for the hay kind (grass hay for "Round bale- Grass"; §5), labelled "default". Recording the batch with its feed type still matters so the right kind is picked.
3. **Keep G-4's windows flagged "100% stored feed (bale grazing)"** on bale days only, and unflagged on days the animals also graze.
4. **A close feed check when leaving G-4**, with what is left (bales or hay remaining, by quantity). That is the only way leftover hay is counted (R1) and how waste is told apart from eaten. If leftovers are not weighed, record the count of bales left.
5. **A close survey on leaving** (and a spring survey): forage height, cover, and the bale-ring count (`bale_ring_residue_count`) feed the optional validation (§3.4).
6. **In spring, pre and post graze readings on G-4 and on 2 or 3 neighbouring paddocks** that were not bale grazed (the controls), same forage.
7. **Keep head counts and weights current** (weigh-ins), because NPK-1 and AU-days both use them, and **do not change G-4's area or boundary** mid-year.
8. **Move because the grass is used up**, not on a calendar, in the grazing season. If a move is made for another reason, the existing event notes are enough; a future "move reason" field is not asked for here.

## 8. Acceptance tests (deliverable g). All numbers are EXAMPLE DATA, not Tim's farm

Common example inputs: paddocks A and B are 4.0 ha (9.884 ac) each; example season 2027-05-01 to 2027-10-31; 1 kg DM/ha = 0.8922 lb DM/ac; 1 AU = 453.6 kg.

**T1 Windows.** Paddock A first pasture-grazing day in the season = 2027-05-10. `anchor: first_graze`, `lag_months: 12` → lag window 2026-05-10 to 2027-05-09 (365 days). `anchor: season_start` → 2026-05-01 to 2027-04-30. A paddock first grazed 2027-05-10 whose Feb 2027 bale days exist: included under both. Season Oct 1 → Apr 30 (wrapped) resolves through `periodContaining`.

**T2 Production proxy equals Locations.** A: pasture DM eaten 6,800 kg → **1,700 kg DM/ha** (≈ 1,517 lb DM/ac), equals `computeLocationMetrics(...).dmiKg` / `dmiPerHa` for the season window with `toBe`. B: 4,400 kg → 1,100 kg/ha. Not labelled production anywhere.

**T3 Pasture AU-days.** A: 50 head × 545 kg → 60.075 AU; pasture AU-days over the season = 567.0 → 141.75 AU-d/ha (57.37 AU-d/ac); `dm_per_aud_kg` = 6,800 ÷ 567.0 = 11.99. B: 367.0 AU-d → 91.75 AU-d/ha (37.13 AU-d/ac); 4,400 ÷ 367.0 = 11.99. A flagged-only bale day adds nothing to `pasture_auds` (it may add to Locations `auds`; both asserted).

**T4 Flags.** (i) Paddock C: pasture DM 2,000 kg, hay eaten on grazing days 1,500 kg → `stored_feed_share_pct` = 1,500 ÷ 3,500 = **42.9%** → `supplemented`, caution. (ii) Hay eaten 4,000 kg vs pasture 2,000 → 66.7% → excluded. (iii) 5 pasture days → `too_few_days`, excluded, no production figure. (iv) An open event with feed out and no feed check → `hay_record_gap`. (v) Three visits each exactly 4 days → `fixed_stay_suspected`. (vi) Season not over → `season_in_progress`. (vii) No hay and no gaps, 45 days → `status: ok`, `flags: []`.

**T5 Production index.** Five valid paddocks, DM/ha 1,100 / 1,250 / 1,300 / 1,500 / 1,700 → median 1,300. A index = 1,700 ÷ 1,300 = **1.31**; B = 1,100 ÷ 1,300 = **0.85**. With 2 valid paddocks, index is `null` and `small_sample`. An excluded paddock is not in the median.

**T6 Default NPK % for leftover hay (OI-0304).** See §5.10 D1–D9 for the full set. Summary example: a close reading leaves 1 bale, 272.1557 kg per bale, DM 90% → 244.94 kg DM, feed type "Round bale- Grass", no test → grass-hay default N 2.10 / P 0.38 / K 1.98 % of DM → leftover NPK **N 5.14, P 0.93, K 4.85 kg** (11.3 / 2.05 / 10.7 lb), source `default`. The same item with a tested feed-type N of 1.5% → N 3.67 kg, source `tested_feed_type`. Before this change the item added 0 and was a skip.

**T7 Parity and no-regression.** For the same fixtures, `npk_prior` equals `computeLocationMetrics` `nKg / pKg / kKg / nPerHa…` over the lag window (`toBe`); bale-day block equals `MAP-3`; `pasture_dm_eaten` equals `dmiKg`; `paddock_nutrient_deposition` and Locations output are byte-for-byte unchanged by adding `pastureAuds` (snapshot of the existing metrics fixtures). The connector tool output equals the app calcs for the same inputs.

**T8 Lagged example.** A prior-12-month NPK (animal-based; includes the bale-day part): N 210.0, P 45.0, K 140.0 kg → per ha **52.5 / 11.25 / 35.0**. B: N 60.0, P 12.0, K 40.0 → **15.0 / 3.0 / 10.0**. Production: A index 1.31, B 0.85 (T5). The row pair shows A with higher prior NPK and higher production proxy; `farm_summary.r` appears only with 5 or more valid paddocks and carries "one season, not proof".

**T9 Default does not double count or leak.** (i) A leftover that has a default is counted once, in R1, and appears in the same `leftover_hay` split as a tested leftover. (ii) Manure `NPK-1` is unchanged by the default. (iii) No output adds a hay-based figure to the animal-based figure (the deferred credit, §5.6, is absent).

**T10 Pre/post validation.** First visit on A: pre-graze standing 3,900 kg DM, post 1,150 → 2,750 kg; DM eaten that visit 2,600 → ratio 1.06 → `agrees`. Another visit: pre 3,000, post 2,400 → 600 ÷ 2,600 = 0.23 → `disagrees`. No readings → `readings_check: null`, status unchanged.

**T11 Eligibility and unknowns.** A crop or confinement location → `eligible: false`, not 0. A paddock never grazed in the lag window → NPK known 0; with unknown weights only → Unknown (`null`) with partial marking per Zp. Missing area → `no_area`, per-ha `null`.

**T12 Catalog sync.** `gen-calc-index --check` and `tests/unit/calc-catalog-sync.test.js` pass with `FOR-7` and `FOR-8` registered with `connector.tools` and a spec §4 heading; `calc_catalog` lists them.

**Files Build touches (phase A):** `src/calcs/pasture-production-proxy.js`, `src/calcs/fertility-response.js` (new), `src/features/events/rotation-calendar/location-metrics.js` (`pastureAuds` only, plus export of window helpers if needed), `src/features/connector/server/` (named read), `src/features/reports/index.js` (view, after OI-0301), `src/main.js` (imports), i18n, tests. **No `supabase/`.**

## 9. Decisions for Tim

**None open.** Tim answered in chat (t2133u, 11:21 AM ET Dec 10): "ok we should use default numbers in teh absence of forage tests and i am not sure its worth trying to correlate better hay with higher excretion numbers."

| Earlier question | Outcome |
|---|---|
| Q1 hay-nutrient credit, when | **C, not now.** Deferred, Tim declined 2026-12-10 (t2133u). Background in §5.6 |
| Q2 share of hay nutrients the animals keep | **Moot** (depends on Q1) |
| Q3 anchor for "prior 12 months" | **Design default A**: count back 12 months from each paddock's first grazing day (§4). Tim did not answer; Orchestrator asked Design to use A. Not a Tim decision |

Design defaults, tunable, no card: app-wide constant defaults (§5.7), the hay-kind keyword rules (§5.2), the 25% / 50% hay-share thresholds, 7-day minimum, 12-month lag, the Settings season as it is, who sees the view (every farm member).

**One data note for Orchestrator (not a card):** the Down East batch named "Peanut Hay" (bought 2026-10-31) is linked to the feed type "Round bale- Grass", so without a test it would get the grass-hay default, not the peanut default (§5.2).

## 10. Open items touched

- **OI-0300:** phased. A lagged view specced here (anchor = Design default A); B = OI-0304 recast as default NPK %; C true growth still needs Tim's questions. The intake-based hay credit is deferred (t2133u).
- **OI-0304 (recast):** default NPK % for feed types without a forage test (§5).
- **OI-0276:** amended for hay kinds with a default (residual no longer adds 0 there; still never blanks manure).
- OI-0297: P2 and the Reports fix (OI-0301) precede phase A in order; this brief adds `FOR-7`, `FOR-8` to the planned set.
- OI-0299: hay harvested per field is the export side of the nutrient ledger; stays separate.
