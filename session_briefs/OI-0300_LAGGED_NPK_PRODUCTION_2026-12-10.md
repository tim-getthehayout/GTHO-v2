# OI-0300 phase A: lagged NPK → pasture production view, and the hay-nutrient credit

**Date:** 2026-12-10 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build (after Tim's answers in §9)
**OIs:** OI-0300 (forage growth / DM production, now phased), OI-0304 (new: hay-nutrient credit, §5). Related: OI-0296 / OI-0297 P2 (`paddock_nutrient_deposition`), OI-0297 P3 (feed), OI-0299 (hay harvested per field), OI-0301 (Reports NPK fix).
**Status:** **PROPOSED, NOT LOCKED.** Needs Tim's three answers in §9 before Build starts. Design does not write `src/`, `tests/` or `supabase/`; Build writes those from this brief once locked.
**No SQL, no migration, no RLS, no schema release** for phase A or B (confirmed in §8). Compute on read, nothing stored (AGENTS.md Compute on Read).
**Base at writing:** docs tip `3541f889` (main `9e0da441` + the guided-setup docs). Code facts below were read from that tree on 2026-12-10, ~11:30 AM ET.

## 0. One paragraph

Tim is bale grazing G-4 this winter and expects it to grow more grass next year. His words (t2125u, via Orchestrator): to tease that out "we would actually have to look at NPK from a prior period (The prior 12 months) as it relates to the DM produced from pasture during a given season". And (t2126u, verbatim): "the time cows are on a given pasture correlates with how long it can support them from grass which would imply higher grass production." This brief specs a read-only **lagged view**: for each paddock and each grazing season, the N / P / K deposited in the 12 months **before** the paddock's first grazing day of that season, next to the pasture dry matter its animals **ate** in the season (stored feed already subtracted), per acre and per animal-unit-day. It runs on data the app already has. It is a **proxy for growth, not a measurement of growth**; §3 says when the proxy is trustworthy and how the view flags the paddock-seasons where it is not. The view also adds a **hay-nutrient credit** (§5) so bale-grazing fertility is not understated, as a **separate figure that is never added to the current NPK**, to avoid double counting. Per Tim's standing rule (t2103u) both are exposed to the assistant through a connector read tool (§6).

## 1. What I checked (read-only, 2026-12-10)

| Fact | Where | Why it matters here |
|---|---|---|
| Paddock NPK is `NPK-1` per group-day: head × (avg weight ÷ 1000) × presence days × class rate (kg per 1000 kg body weight per day; defaults N 0.35, P 0.08, K 0.25, elemental). **The rate does not depend on what the animals ate.** | `src/calcs/core.js`, `src/calcs/excretion-defaults.js`; spec §4.1 | A day on 100% hay deposits the same NPK as a day on grass. Hay nutrient content never enters. |
| The only hay nutrient the app counts is **leftover hay at a close reading** (R1, `residualFeedNpkForLocation`): `remaining qty × weight × DM% × N/P/K %`, closed events only, in-window close readings only. No % or no weight/DM → adds 0 and counts a skip (OI-0276). | `location-metrics.js` ~409–468; spec §4.13 MAP-3 Source 2 | Hay eaten is never credited as hay. Hay fed beyond need (`hayOverNeedKg`) is reported but, as far as I read the code, not counted for NPK unless a close reading records it as remaining (Build confirms in phase B). |
| `MAP-3` (bale-grazing NPK) = manure on bale-grazed days + R1, same helpers as Locations; MAP-2 `baleGrazedDays` = days with an open **flagged** window (`event_paddock_windows.no_pasture`, label "100% stored feed (bale grazing)"). | `src/calcs/bale-npk.js`, `bale-grazed.js` | The lagged view reuses these; nothing is reimplemented. |
| Pasture DM **eaten** per paddock is `computeLocationMetrics` `dmiKg` / `dmiPerHa` (MAP-1 wraps it): per day, `max(0, need − hay eaten)`, area-weighted among open pasture windows, flagged-only days excluded from pasture, unknown hay or weight days dropped (Unknown, never 0). `storedFeedDmiKg` is the hay eaten on the paddock. | `location-metrics.js` ~1040–1100; spec §4.13 MAP-1 | This is the production proxy, with stored feed already subtracted. |
| `computeLocationMetrics` `auds` counts a **solo** `no_pasture` window's own AU-days too. | `location-metrics.js` ~950–986 | The view needs a **pasture-only** AU-day figure (days counted for pasture). Build adds `pastureAuds` to the shared loop or derives it from the same day set as `countedDays`; Locations numbers must not change. |
| Season window: `farm_settings.season_start_month/day`, `season_end_month/day`, `resolveFarmSeason`, `periodContaining`, `defaultMetricWindow` (calendar year when unset; start after end wraps the year). | `src/calcs/farm-season.js` | Existing setting, reused. No new setting. |
| Hay nutrients: `batch_nutritional_profiles` (`n_pct`, `p_pct`, `k_pct`, `protein_pct`, newest `tested_at`), `feed_types` (`n_pct`, `p_pct`, `k_pct`). Feed entries carry `batch_id`, `location_id`, `date`, `quantity`, weight and DM snapshots. | `src/entities/*` | Inputs for §5. Existing resolver `resolveResidualNpkPercents` is batch profile, then feed type; no protein fallback. |
| Forage readings: `paddock_observations` (`forage_height_cm`, `forage_cover_pct`, `residual_height_cm`, open / close `type`, `bale_ring_residue_count`); FOR-1 turns height into standing DM; EST-1 (parked, OI-0070) compares estimated and actual per event. | `paddock-observation.js`; spec §4.3, §4.P | Optional validation only (§3.4). |

**Relayed from Orchestrator's read-only analysis, not re-verified by Design:** Down East Beef and Lamb has 32 bale-grazed paddock-days in 2026 and none from winter 2025–26. The analysis CSV is on another machine; nothing here depends on it.

**Two corrections to the "understated" framing (so Tim is not misled):**
1. Bale-day NPK is not zero today. Animals on hay deposit by the class-rate formula, and leftover hay with a close reading is added. What is missing is **hay-based accounting**: how much N / P / K came **in** with the bales and how much of it reaches the ground. Against a measured hay test the class rate can be too low for one nutrient and too high for another (worked in §8 T6: N +10%, P −37%, K +36% on the example hay). So the credit is a cross-check and a better number where a hay test exists, not simply "add more".
2. On grazing days the NPK deposited is mostly **recycled** forage nutrient; on hay days it is mostly **imported**. The lagged view therefore shows import (hay) separately from total deposition, so the assistant can say which is which.

## 2. The lagged-response view (deliverable a)

**One row per eligible paddock per production season.** Eligible = `isManagementLocation` (land, pasture or mixed use, not archived unless the farm setting includes them). Crop, confinement and storage are `eligible: false`, not zero.

**Columns / fields (names are the connector's; the screen uses the same numbers in the farm's unit system, OI-0278):**

| Group | Field | Source |
|---|---|---|
| Identity | `location_id`, `name`, `area_hectares`, `season_start`, `season_end`, `anchor_date` | §4 |
| Prior-window fertility, **animal-based (current method, unchanged)** | `npk_prior.n_kg / p_kg / k_kg`, `…_per_ha`; split `manure` vs `leftover_hay` (R1) | `computeLocationMetrics` over the lag window; leftover = `residualFeedNpkForLocation` |
| Of which on bale-grazed days | `npk_prior_bale.n_kg…` and `bale_days` | `MAP-3` / `baleGrazedDays` over the lag window |
| Prior-window fertility, **hay-based (new, phase B)** | `hay_npk_prior.imported_*`, `.returned_*`, `.basis` | `NPK-7` (§5) |
| Production proxy | `pasture_dm_eaten_kg`, `…_per_ha`, `pasture_auds`, `pasture_auds_per_ha`, `dm_per_aud_kg` | `FOR-7` (§3) |
| Context | `grazing_visits` (events with pasture days in the season), `pasture_days`, `rest_days_mean`, `stored_feed_share_pct`, `first_visit_dm_per_ha` | §3 |
| Relative | `production_index` = this paddock's `pasture_dm_eaten_per_ha` ÷ median of the **valid** paddocks that season | §3.3 |
| Validity | `flags[]` (codes in §3.2), `status: 'ok' \| 'caution' \| 'excluded'` | §3.2 |
| Optional validation | `readings_check` (pre/post forage readings vs DM eaten) | §3.4 |

**Rules.** Unknown is `null`, never 0 (same Z1 / Zp rules as Locations; known sums marked partial). A paddock never grazed in the lag window is a **known 0** for NPK (Z1). A paddock with no pasture days in the season has `status: 'excluded'`, flag `no_pasture_days`, and no production figures.

**What the view compares, in plain terms.** Within one season, across paddocks: do the paddocks that received more NPK in their prior 12 months show more pasture DM eaten per acre (and more AU-days supported per acre)? Because every paddock shares that season's weather, the `production_index` (relative to the farm median) is the figure to rank on. Year-over-year for the same paddock is shown but is confounded by weather and must be labelled as such.

**Composes, does not reimplement.** The view calls `computeLocationMetrics` twice per paddock (lag window for NPK; season window for DM), `baleGrazedDays`, `residualFeedNpkForLocation`, and the farm season helpers. Locations, MAP-1, MAP-3 and `paddock_nutrient_deposition` numbers do not change (invariant, test T7).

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
- **Anchor for "prior 12 months" (Tim card, §9 Q3):**
  - **A (recommended): per paddock, the first day in the season with pasture grazing** (a counted pasture day, not a flagged-only day). Lag window = `[anchor − 12 months, anchor − 1 day]`. This catches bale grazing in January to March that falls inside a calendar-year season but still before that paddock's first spring graze.
  - **B: the farm season start date** for every paddock, lag window the 12 months before it. Simpler, but with the default calendar-year season, winter bale grazing in January to March lands **inside** the season and is missed.
  - Tool parameter `anchor: 'first_graze' | 'season_start'`, default per Tim's answer. Lag length `lag_months` default 12 (allowed 6 to 24).
- **Fertility deposited after the anchor** (during the season) is returned separately as `npk_in_season` for context; it is not in the lagged figure.
- **Today's G-4 and this winter:** with a calendar-year season, winter 2026–27 bale grazing falls in the lag window of the **2027** season (first graze about May 2027). The first usable G-4 readout is therefore after the 2027 grazing season; a partial read (`season_in_progress`) can appear after the first visit.

## 5. Hay-nutrient credit (deliverable d) → new OI-0304

### 5.1 Why a separate OI

Different calc, different module, own tests, and it can land after or alongside the view. OI-0300's phase A needs none of it (bale-day animal NPK and leftover hay are already in the figure). OI-0304 carries it so a delay or a Tim "later" on §9 Q1 does not block the view.

### 5.2 `NPK-7: Hay Nutrient Credit` (proposed id; Build confirms the next free id with `gen-calc-index`)

- **Computes:** N, P, K brought onto a paddock in hay, and the part estimated to reach the ground, for a window.
- **Inputs:** the F1 / Al1 / Sp-f hay allocation per paddock-day (`storedFeedDmiKg`, the same machinery MAP-2 and Locations use; hay is never re-spread); the hay's N / P / K %; leftover hay at close readings (R1 quantities); `animal_keep_pct` (§9 Q2).
- **Nutrient % resolution (new resolver, does not change OI-0276's):** for each feed entry's batch, in order: latest `batch_nutritional_profiles` `n_pct` / `p_pct` / `k_pct`; for N only, latest profile `protein_pct ÷ 6.25` (labelled `n_source: 'protein'`); `feed_types` `n_pct` / `p_pct` / `k_pct`; else `null`. The event's % for a day is the **DM-weighted** mean over the batches fed to that event. A missing nutrient is **null for that nutrient** with flag `hay_pct_missing`; it is never 0 (Unknown, never 0). Defaults from outside the app are not invented.
- **Per paddock-day (grazing or flagged), with area share as in MAP-2 / MAP-1:**
  - `imported_kg` = hay DM eaten on the paddock × %, plus leftover-hay DM × %. (Everything fed, eaten or left.)
  - `returned_kg` = hay eaten × % × (1 − `animal_keep_pct`) + leftover × %. Eaten hay is excreted except what animals keep (gain, milk, calf); uneaten hay stays on the ground in full.
  - Hay over need (`hayOverNeedKg`, fed but not eaten by the day's arithmetic) is treated as left on the paddock and counted in `leftover` at its share; if a close reading also records it as remaining, count it once (the close reading wins; test T9).
- **Output:** `{ imported: {n,p,k}, returned: {n,p,k}, eaten_dm_kg, leftover_dm_kg, known, partial, flags[], basis }`.

### 5.3 Avoiding double counting (the rule)

1. `NPK-7` **never adds to `NPK-1`.** The current figure (`NPK-1` manure + R1 leftover) is **animal-based**: an intake-blind estimate of what comes out. `NPK-7 returned` is **hay-based**: a mass balance of what went in. They estimate the same physical flow (nutrients leaving the animals on hay days) two ways. Adding them would count it twice.
2. They are shown **side by side** and compared on **flagged-only bale days** (clean days with all feed from hay): `hay_vs_animal_ratio` per nutrient. Mixed days are not compared (pasture nutrients are also excreted there); hay import still counts on them.
3. No output field, display string or assistant description sums the two. A static test asserts the view and tool have no key that equals their sum (T9).
4. On grazing days the animal-based figure stays the only one (the app cannot see pasture nutrient content).
5. Leftover hay (R1) appears in both lists but is one set of kilograms: in hay-based `returned` it is the `leftover` component and the animal-based figure's `leftover_hay` component is the same number; the comparison subtracts it from both sides.

### 5.4 Existing calcs that change

**None change.** `NPK-1`, `NPK-3`, `MAP-1`, `MAP-2`, `MAP-3`, `computeLocationMetrics`, R1 (`residualFeedNpkForLocation`) and `paddock_nutrient_deposition` keep their numbers (parity tests). Only additions: `pastureAuds` in the shared per-day loop (Locations output unchanged), and the composite calcs below.

### 5.5 New calc ids (spec conventions: domain-number, registered with `registerCalc`, `connector` metadata per OI-0297 P1, spec §4 heading before build)

| Proposed id | Name | Module (suggested) | Phase |
|---|---|---|---|
| `FOR-7` | Pasture DM Utilised (production proxy) with validity flags | `src/calcs/pasture-production-proxy.js` | A |
| `FOR-8` | Lagged Fertility Response (per paddock-season row, production index) | `src/calcs/fertility-response.js` | A |
| `NPK-7` | Hay Nutrient Credit | `src/calcs/hay-nutrient-credit.js` | B (OI-0304) |

`FOR-9` is held for OI-0300 phase C (measured growth) and is not assigned now. Design adds the §4 spec headings when Tim locks; this brief does not edit `V2_CALCULATION_SPEC.md` (a heading for an unregistered calc would trip the sync test).

## 6. Phases and OI-0297 fit (deliverable e)

| Phase | What | Needs | Where |
|---|---|---|---|
| **A: lagged view** (OI-0300 phase A) | `FOR-7`, `FOR-8`; connector read `paddock_fertility_response`; a Reports "Response" view; flags, index, per-visit, validation | Existing data only. Tim's Q3 (anchor). Builds on the OI-0297 P1 registry and P2 shared helpers | After OI-0297 P2 (same composition helpers) and after OI-0301 (both touch `src/features/reports/index.js`). Connector redeploy = Tim go-live card |
| **B: hay-nutrient credit** (OI-0304) | `NPK-7`; adds the hay-based block and `hay_vs_animal_ratio` to the same tool and view | Tim's Q1 and Q2; hay % on batches or feed types | Own PR after A, or inside A if Tim answers "now" and Build finds it small |
| **C: true growth** (rest of OI-0300) | Growth between a post-graze residual and the next pre-graze reading, FOR-1 conversions, harvest as removed DM (OI-0299), a stored growth model | Tim's open questions in OI-0300 (growth definition, height → DM source, behaviour with few readings) and enough readings | Not scheduled; this brief changes none of those questions |

**Assistant exposure (t2103u):** `FOR-7`, `FOR-8`, `NPK-7` are registered with `connector.tools: ['paddock_fertility_response']` and appear in `calc_catalog` and the Settings → Calculations screen. The tool is a read-only named read in `gtho-mcp` like OI-0296: inputs `season` (year or start / end, default last completed), `anchor`, `lag_months`, `location_ids?`; output rows as §2 plus `farm_summary` (valid paddocks, median, correlation `r` between `npk_prior_per_ha` and `pasture_dm_eaten_per_ha` over valid paddocks, shown only with 5 or more valid paddocks and labelled "one season, not proof"), `calc_ids`, the assumption banner text, and the flag legend. It never names the proxy production. Display strings follow `formatMeasure` / `formatPerArea`. Tool description tells the assistant to state the forage-driven-moves assumption and the "do not add animal-based and hay-based" rule.

## 7. Data sufficiency and what to record this winter (deliverable f)

**What the data can and cannot say.**
- G-4 is one paddock, one winter, one next season. Even a clear bump is **one comparison**, not proof. The view's value this year is a **baseline and a method**; it gets better each winter.
- Comparisons that mean something are within one season, against 3 or more similar paddocks that were **not** bale grazed (same forage, similar stocking and rest). Other differences (soil, forage mix, rest days, rainfall by paddock, grazing intensity the year before) are not controlled; the view says so.
- Bale grazing concentrates nutrients where bales sit; a paddock-wide per-acre average can hide the effect. Per-acre figures are paddock averages.
- Hay is a net **import**; the field it was cut from lost those nutrients (OI-0299 would show that side). Not in scope here.
- No bale grazing was recorded in winter 2025–26, so the 2026 production season has nothing to show from it; G-4's winter 2026–27 is the first baseline.

**What Tim records for G-4 (now, while it is being fed):**
1. **Each feeding as a feed entry on G-4 with its batch**, so the hay's N / P / K % is known. Check the entry's location is G-4 (the paddock), not the barn.
2. **The hay test on the batch** (Feed → batch → nutritional profile): crude protein at minimum (N is then protein ÷ 6.25); N, P, K % if the lab report has them. Without any of these the hay credit is "unknown", not 0.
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

**T6 Hay credit (NPK-7).** 50 head, 545 kg, 14 flagged-only bale days (the `NPK-1` registry example). Hay example: N 2.0%, P 0.25%, K 1.8% of DM (batch profile). Fed 9,450 kg DM; close reading leaves 700 kg DM; eaten (F1) 8,750 kg DM (= need, so hay over need 0). `animal_keep_pct` 15%.
- Imported: fed 9,450 → N **189.0**, P **23.625**, K **170.1** kg. Eaten 8,750 → N 175.0, P 21.875, K 157.5. Left 700 → N 14.0, P 1.75, K 12.6.
- Returned = eaten × 0.85 + left → N 148.75 + 14.0 = **162.75**, P 18.594 + 1.75 = **20.344**, K 133.875 + 12.6 = **146.475** kg.
- Animal-based over the same days (MAP-3): `NPK-1` N 133.525, P 30.52, K 95.375 plus R1 14.0 / 1.75 / 12.6 → N **147.525**, P **32.27**, K **107.975** kg.
- `hay_vs_animal_ratio`: N 162.75 ÷ 147.525 = **1.10**; P 20.344 ÷ 32.27 = **0.63**; K 146.475 ÷ 107.975 = **1.36**. The three numbers are shown side by side and not summed. Per hectare on A (4.0 ha): hay-based N 40.69 kg/ha.
- With the hay test missing N: N returned is `null` (flag `hay_pct_missing`), P and K still computed; animal-based unaffected; the ratio for N is `null`, never 0. With only `protein_pct` 12.5% on the batch: N % = 12.5 ÷ 6.25 = 2.0, `n_source: 'protein'`, N figures as above.

**T7 Parity and no-regression.** For the same fixtures, `npk_prior` equals `computeLocationMetrics` `nKg / pKg / kKg / nPerHa…` over the lag window (`toBe`); bale-day block equals `MAP-3`; `pasture_dm_eaten` equals `dmiKg`; `paddock_nutrient_deposition` and Locations output are byte-for-byte unchanged by adding `pastureAuds` (snapshot of the existing metrics fixtures). The connector tool output equals the app calcs for the same inputs.

**T8 Lagged example.** A prior-12-month NPK (animal-based, includes the 147.525 / 32.27 / 107.975 bale part): N 210.0, P 45.0, K 140.0 kg → per ha **52.5 / 11.25 / 35.0**. B: N 60.0, P 12.0, K 40.0 → **15.0 / 3.0 / 10.0**. Production: A index 1.31, B 0.85 (T5). The row pair shows A with higher prior NPK and higher production proxy; `farm_summary.r` appears only with 5 or more valid paddocks and carries "one season, not proof".

**T9 No double count.** (i) No key in the view or tool output equals `animal_based + hay_based`; a static test greps the builder for a sum. (ii) Leftover 700 kg DM with a close reading counts once in `returned` and once in animal-based `leftover_hay`, and the comparison subtracts it from both. (iii) Hay over need with no close reading counts as leftover; the same kilograms with a close reading are not counted twice.

**T10 Pre/post validation.** First visit on A: pre-graze standing 3,900 kg DM, post 1,150 → 2,750 kg; DM eaten that visit 2,600 → ratio 1.06 → `agrees`. Another visit: pre 3,000, post 2,400 → 600 ÷ 2,600 = 0.23 → `disagrees`. No readings → `readings_check: null`, status unchanged.

**T11 Eligibility and unknowns.** A crop or confinement location → `eligible: false`, not 0. A paddock never grazed in the lag window → NPK known 0; with unknown weights only → Unknown (`null`) with partial marking per Zp. Missing area → `no_area`, per-ha `null`.

**T12 Catalog sync.** `gen-calc-index --check` and `tests/unit/calc-catalog-sync.test.js` pass with `FOR-7`, `FOR-8` (and `NPK-7` in phase B) registered with `connector.tools` and a spec §4 heading; `calc_catalog` lists them.

**Files Build touches (phase A):** `src/calcs/pasture-production-proxy.js`, `src/calcs/fertility-response.js` (new), `src/features/events/rotation-calendar/location-metrics.js` (`pastureAuds` only, plus export of window helpers if needed), `src/features/connector/server/` (named read), `src/features/reports/index.js` (view, after OI-0301), `src/main.js` (imports), i18n, tests. **No `supabase/`.**

## 9. Decisions for Tim (plain wording for a card; ★ = Design recommendation)

**Q1. Hay-nutrient credit: when?**
- ★ **Right after the first view, as its own item (OI-0304).** The view ships first with the animal figures the app already has (bale-day NPK and leftover hay are in it); the hay credit follows in its own PR.
- In the first release, together with the view.
- Not now.

**Q2. How much of the nutrients in hay do the animals keep (so it never reaches the ground)?** Eaten hay is treated as mostly coming back out as manure; uneaten hay stays fully. Leftover hay with no close reading is counted from the day's arithmetic.
- ★ **15% kept, 85% returned** (a design default for mature cows: gain, milk and calf keep a little). One fixed number, shown in the view, easy to change later.
- 0% kept (everything returns).
- 25% kept.

**Q3. Which date does "the prior 12 months" count back from?**
- ★ **Each paddock's first grazing day of the season.** Catches winter bale grazing even when it falls inside the same calendar year.
- The farm season start date for every paddock (simpler; misses January to March bale grazing if the season is the calendar year).

Not asked (Design defaults, tunable): the 25% / 50% hay-share thresholds, 7-day minimum, the 12-month lag length, reading Settings → season as it is, who sees it (every farm member, as Calculations does).

## 10. Open items touched

- **OI-0300:** phased (A lagged view specced here, B = OI-0304, C true growth still needs Tim's questions).
- **OI-0304 (new):** hay-nutrient credit.
- OI-0297: P2 and the Reports fix (OI-0301) precede phase A in order; this brief adds `FOR-7`, `FOR-8`, `NPK-7` to the planned set.
- OI-0299: hay harvested per field is the export side of the nutrient ledger; stays separate.
