# OI-0306: imported-fertility gradient on the map, beside the unchanged binary "Bale-grazed" view

**Date:** 2026-12-10 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**OIs:** OI-0306 (new). Related: OI-0300 phase A and OI-0304 (same branch, `session_briefs/OI-0300_LAGGED_NPK_PRODUCTION_2026-12-10.md`), #526 (map heat, MAP-1), #533 (Bale-grazed layer, MAP-2 / MAP-3), OI-0297 (calc registry, assistant exposure).
**Status:** **PROPOSED.** Tim asked for this on 2026-12-10 via Orchestrator (t2135u 11:25 AM ET, t2136u 11:27 AM ET, t2138u 11:29 AM ET; t2137u context). No Tim answer is needed to start (§9). Design does not write `src/`, `tests/` or `supabase/`; Build writes those once this is locked.
**Docs:** CALC `V2_CALCULATION_SPEC.md` §4.13 (MAP-1, MAP-2, MAP-3); UX `V2_UX_FLOWS.md` §23.1–§23.8 (map views, legend, Bale-grazed layer); briefs `MAP_HEAT_526_2026-12-01.md`, `ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md`.

---

## 1. What Tim asked (verbatim)

- **t2135u (11:25 AM ET):** "i am thinking we may have the bale grazing heat map to "binary". In reality the concept is that when cows are fed stored feed on a pasture (that can't support their full feed requirements) they are depositing "imported fertility". So the heat map for bale grazing should represent this across time. I think it is the ratio of stored feed to DMI intake is really the heat? When its 100% stored feed that is all imported nutrients and full bale grazing, versus 50% DMI from stored feed, Both are positive just one more of an impact. Does that make sense?"
- **t2136u (11:27 AM ET):** "we should still have the ability to show paddocks that were bale grazed but that just is an explicit act we want to track. Second we need a heat map that shows what i just detailed above which would be more of a gradient".
- **t2138u (11:29 AM ET):** "lets use teh stored feed color as teh gradient. (lighter shade or opacity is less stored feed fed)".
- **t2137u (context):** Tim expects paddocks that were bale grazed to also show high on the gradient.

**Result:** two views on the map.
1. **Bale-grazed** (existing, binary, MAP-2): unchanged. It tracks the explicit act: a `no_pasture` ("100% stored feed (bale grazing)") window was open on the paddock.
2. **Imported fertility** (new, gradient, proposed `MAP-4`): how much fertility came onto the paddock in stored feed over the selected period, shown in the stored-feed tan.

**Same flag on both views.** The binary view's "explicit act" is the paddock window flag `event_paddock_windows.no_pasture` (MAP-2, `isNoPasturePw`). The OI-0305 past-event spec (branch `docs/past-event-npk-paddock-share`, `a1f7ea45`, §5 D) adds the prefix **"Bale grazed · "** on calendar blocks for windows flagged `no_pasture`, and a "Bale grazed" chip on the past-event sheet. The map keeps its picker label **"Bale-grazed"** (i18n `map.heat.baleFed`); this OI does not rename it. All three read the same `no_pasture` flag, so a paddock marked "Bale grazed" on the calendar is a paddock the binary map view fills purple for a range covering that window. The gradient uses the same flag for `s = 1` on flagged-only days (§4.1).

---

## 2. What exists today (read-only walk, docs tip `7b17aa09`)

| Piece | Where | What it does |
|---|---|---|
| Map view picker | `src/features/map/heat-state.js` `MAP_LAYERS = ['normal', 'heat', 'bale', 'bale_fed']`; `heat-controls.js` | Four buttons: **Normal**, **Pasture heat**, **Bale-grazing top 10**, **Bale-grazed** (i18n `map.heat.normal` / `pasture` / `bale` / `baleFed`). Stored per device (`gtho_v2_map_layer`). |
| Map date range | `heat-state.js`, `src/calcs/map-heat.js` `defaultMapWindow` | One shared From / To for every heat layer; default last 12 months ending today; "Last 12 months" reset (UX §23.2). |
| Pasture heat | MAP-1, `computeMapHeat`, `quintileBins` / `quintileCuts` | Five green quintile bins over known eligible paddocks (`HEAT_BIN_COLORS`); fewer than five known paddocks → one bin per paddock; grey `NO_DATA_FILL #EEEDE9` = "No data". Legend shows bin ranges in the user's unit. |
| Bale-grazing top 10 | MAP-1 ranking | Ten-stop tan ramp `TOP10_COLORS` = `#8C7444, #9B8150, #AB8E5D, #BA9B69, #C9A875, #D1B588, #D9C29A, #E2CEAD, #EADBBF, #F2E8D2` (rank 1 darkest), numbered. |
| **Bale-grazed** (binary) | MAP-2 `computeBaleGrazed`, `src/features/map/bale-fed-layer.js`; UX §23.8 | Flat purple fill `#534AB7` (`--color-purple-base`) with `#3C3489` outline where `baleDays > 0`, outline only otherwise. Popup: bale-grazed days, hay fed per acre, MAP-3 NPK. UX §23.8 picked purple because "tan already means stored feed and the top 10". |
| Stored-feed colour | `V2_DESIGN_SYSTEM.md` line 27 and token line 576: `--color-tan-base #C9A875` "stored feed bar segment"; `src/styles/main.css` `.past-block--stored-feed` (OI-0256 Pn1 "100% stored feed (bale grazing) / no_pasture -> tan (matches legend hay swatch)", `#D4A76A`, same tan family) | Tan is the app's stored-feed colour on every data-viz surface. |
| Locations split | `computeLocationMetrics` (`src/features/events/rotation-calendar/location-metrics.js`) | Per paddock and window: manure N / P / K (NPK-1 per group-day × the paddock's area share of all open windows), pasture DM eaten (`dmiKg` / `stripPastureDmiKg`), stored-feed DM (`storedFeedDmiKg`), from the one event-wide F1 allocation (`eventDmiAllocation`, `baseEventAllocationForMetrics`) with its per-day records `alloc.byDate.get(date)` = `{ need, hay, pasture, noPastureOnly, kind, pendingCheck, grazing, flagged, shareByPw }`. |
| Leftover hay | R1 `residualFeedNpkForLocation` | Close-reading leftover DM × N / P / K % (batch profile → feed type → OI-0304 hay-kind default); added to Locations NPK and MAP-3. |

---

## 3. The two views

| | **Bale-grazed** (existing) | **Imported fertility** (new) |
|---|---|---|
| Question it answers | Did we deliberately bale graze this paddock in this period? | How much fertility did stored feed bring onto this paddock over this period? |
| Calc | MAP-2 `baleDays` (unchanged) | Proposed `MAP-4` (§4) |
| Look | Flat purple yes / outline no (unchanged) | Tan gradient, darker = more imported fertility |
| Picker label | "Bale-grazed" (unchanged) | **"Imported fertility"** (short on phone: "Imported") |
| Stored layer value | `bale_fed` (unchanged) | `imported` (new; added to `MAP_LAYERS` after `bale_fed`) |

Picker order: Normal, Pasture heat, Bale-grazing top 10, Bale-grazed, **Imported fertility**. The Bale-grazing top 10 keeps its name and look (Tim Mg0).

---

## 4. Gradient metric: proposed `MAP-4: Imported Fertility by Paddock`

### 4.1 Definition (Design default; Orchestrator's suggestion, not locked by Tim)

For each paddock `L` and each farm-local day `d` in the map range `[windowStart, min(windowEnd, today)]`, and each event `E` open on `L` that day:

- `M(L, E, d)` = manure N + P + K (elemental kg) deposited on `L` that day by `E`'s groups: the **same slice `computeLocationMetrics` already takes** (live head, live average weight, TIM-3 presence fraction, OI-0279 class rates, NPK-1) × the paddock's effective-area share of all of `E`'s open windows (Mx1, as MAP-3 Source 1).
- `s(E, L, d)` = **stored-feed share of intake** that day:
  - **Flagged-only day** for `E` (`day.noPastureOnly`, every open window of `E` is `no_pasture`) and `L` is one of those flagged windows: `s = 1`. This holds even when the hay amount is unknown or not yet checked: the flag itself says 100% stored feed.
  - **Grazing or mixed day**, `L` in the grazing pool: `s = min(1, day.hay ÷ (day.hay + day.pasture))`, from the event-wide F1 allocation day record. When hay covers the need, pasture is 0 and `s = 1`.
  - **Mixed day, `L` is a flagged window beside a grazing window of the same `E`:** `s` = the event-day stored share above (hay ÷ (hay + pasture) over the event day). The existing Mx-a rule keeps the hay DM with the grazing windows, but the herd's manure on the flagged paddock comes from the same diet, so the diet share applies. (Mx-a itself is unchanged; this is only the share `s`.)
  - **Open event with hay out and no feed check yet** (OI-0285 B, `pendingCheck`): hay counts 0, `s = 0` on grazing days; flagged-only days stay `s = 1`. Hover "Feed check needed".
  - **Unknown hay** (closed span never measured, missing unit / DM) on a grazing or mixed day: the day is unknown. It adds nothing and marks the paddock **partial** (Zp). Never treated as 0 in the stored share.
  - **Missing weight** (OI-0249): that group's slice is unknown; the paddock is partial, or Unknown if no slice is known.

Then:

```
imported_npk(L) = Σ_d Σ_E  M(L, E, d) × s(E, L, d)            (elemental kg, N + P + K)
MAP-4 value     = imported_npk(L) ÷ area_hectares(L)            (kg/ha canonical; lb/ac imperial display)
stored % of DMI = Σ (stored DM on L) ÷ Σ (stored DM + pasture DM on L) × 100
```

The stored % of DMI uses the same paddock shares as Locations: on flagged-only days the stored DM counts as that day's need on `L` (100% stored), on other days `day.hay × share` and `day.pasture × share`. It is a display figure (popup, hover, assistant); it does not drive the colour.

**Why day by day, not one period ratio.** Multiplying the period's manure total by the period's stored-feed share gives nearly the same answer when herds and weights are steady, but it mis-weights days where the herd or the diet changed. The day-level sum is the honest "across time" (t2135u) and still reuses the existing per-day records; it adds no new allocation.

**Properties Tim asked for:**
- 100% stored feed every day → `s = 1` every day → the whole manure deposit counts as imported.
- 50% stored feed → half of each day's manure counts.
- **30 days at 50% outranks 1 day at 100%:** 30 × 0.5 = 15 herd-days against 1 × 1 = 1 herd-day (§7 T3).
- "Both are positive just one more of an impact": every paddock with any stored feed gets some tan; only true 0 is the lightest end.

### 4.2 Leftover hay at close readings: **not added to the gradient**

- **Design default: the gradient is manure only** (manure NPK × stored-feed share). Leftover hay left on the paddock at a close reading (R1) is **not** added to the MAP-4 value.
- **No double counting either way, but different meanings.** Eaten hay leaves as manure, so the manure × share already carries the nutrients in the hay the animals ate. Leftover hay is the uneaten part, so adding it would not double count; it would just answer a different question (all stored-feed nutrients left behind, eaten or not).
- **Why leave it out (★):**
  1. Tim's words are about what the **cows deposit** while fed stored feed on pasture (t2135u).
  2. Leftover is already shown by MAP-3 in the Bale-grazed popup ("NPK deposited … plus leftover-hay NPK from those events' close readings").
  3. Until OI-0304 lands, leftover hay on Down East adds 0 anyway (17 skipped readings, no N / P / K % on any feed type). After OI-0304 it adds about 277 lb N+P+K across 11 paddocks, about 2.6% of farm paddock NPK, so leaving it out barely moves the picture.
- **Popup:** the Imported fertility popup shows a separate line **"Leftover hay NPK: {value} {lb/ac}"** (R1, with the OI-0304 defaults once built; "—" when skipped), labelled as not included in the shading. If Tim later wants leftover in the gradient, it is one additive term on known leftover readings; no other change.

### 4.3 Reuse, no new formula

- Manure slices: the `computeLocationMetrics` per-day NPK-1 loop (Mx1 share). If sharing it needs an extraction, extract a pure helper and prove Locations NPK unchanged (same rule as MAP-3 invariant 4).
- Stored share: `eventDmiAllocation` / `baseEventAllocationForMetrics` day records (`need`, `hay`, `pasture`, `noPastureOnly`, `kind`, `pendingCheck`, `shareByPw`). No new hay allocation.
- Bale days for the popup: MAP-2 `baleDays`.
- Eligibility, window, area basis, units: MAP-1 / MAP-2 (`isManagementLocation`, shared map range, per-area, OI-0278).
- Bins: `quintileBins` / `quintileCuts` from `map-heat.js`, unchanged.

### 4.4 Output (per eligible paddock, for the map range)

`{ eligible, importedNKg, importedPKg, importedKKg, importedNpkKg, importedNpkPerHa, storedPctOfDmi, storedFeedDmKg, pastureDmKg, baleDays, leftoverNpkKg, leftoverSkipped, partial, unknown, hasArea, areaHectares }`

Ineligible locations (crop, confinement, storage, archived): `eligible: false`, every value null. Compute-on-read; no schema, migration or RLS change.

---

## 5. Colour scale and normalisation

### 5.1 Colour (Tim t2138u)

- The gradient is the **stored-feed tan**: the ten-stop tan ramp `TOP10_COLORS` (`#8C7444` darkest → `#F2E8D2` lightest), whose middle stop `#C9A875` is `--color-tan-base`, the stored-feed token in `V2_DESIGN_SYSTEM.md`.
- **Darker tan = more imported fertility; lighter tan = less** (Tim: "lighter shade or opacity is less stored feed fed").
- **Shade, not opacity (★):** keep the existing heat fill opacity 0.75 on every bin and vary only the shade. Changing opacity would let the satellite or street basemap show through unevenly, so the same value would look different over a dark field and a light one. Tim offered either ("lighter shade or opacity"), so this is not a question for him.
- Five bins, using ramp stops 1, 3, 5, 7, 9 (darkest → lightest): **`#8C7444`, `#AB8E5D`, `#C9A875`, `#D9C29A`, `#EADBBF`**.
- Purple stays the binary Bale-grazed colour; green stays Pasture heat.

### 5.2 Normalisation: ★ relative quintiles (same as Pasture heat)

| Option | How | For | Against |
|---|---|---|---|
| **A. Relative quintiles ★** | Five equal-count bins of the known eligible paddocks in the range, by MAP-4 value; `quintileBins` unchanged. Bin ranges shown in the legend in lb/ac. | Same method and legend as Pasture heat, so the two maps read alike. Always uses the full tan range, so differences between paddocks show even when all values are small. No thresholds to agree on. A single very high paddock does not wash out the rest. | Bin ranges change with the period, so a shade in one period is not the same lb/ac in another. Read the legend numbers to compare periods. |
| B. Relative to the farm max (linear) | Shade = value ÷ highest paddock value in the range. | Simple to explain. | One outlier paddock pushes everyone else pale. |
| C. Absolute lb/ac breakpoints | Fixed cut-offs, e.g. 0 / 10 / 50 / 100 / 200 lb/ac. | Comparable across periods and farms. | No agronomic basis for the cut-offs; they would be arbitrary, and a short period or a small farm would sit in the light bins. |

**Pick ★ A.** The purpose is to see **which paddocks got more imported fertility in this period**, and the legend gives the lb/ac numbers for anyone who wants the absolute size. Fewer than five known paddocks → one bin per paddock, as Pasture heat.

**Down East check (2026 YTD, snapshot 2026-12-10):** 32 eligible paddocks, quintile cuts at **2.9, 6.2, 41.5, 101.5 lb/ac**; farm max **223.7 lb/ac** (G-2).

---

## 6. Legend, popup, period, empty and zero states

**Legend** (one horizontal bar on the phone, as UX §23.6):
- Unit line: "Imported fertility (N + P + K, elemental) per acre (lb/ac)".
- Five tan swatches darkest → lightest with their bin ranges, e.g. "over 101.5", "41.5 – 101.5", "6.2 – 41.5", "2.9 – 6.2", "under 2.9", with "Most" at the dark end and "Least" at the light end.
- Grey swatch "No data".
- Caption: "Fertility brought in with stored feed: manure NPK × stored-feed share of intake, added up over the range."

**Popup** (eligible paddock), in this order:
1. Paddock name, acres (user's area unit).
2. **"Imported fertility: {value} {lb/ac | kg/ha}"**; " (partial)" when partial; "No acreage" when no area; "No data" when unknown.
3. **"Stored feed: {p}% of intake"** (the stored % of DMI).
4. **"Bale-grazed: {n} days"** (MAP-2, so the explicit act is visible from this view too).
5. **"Leftover hay NPK: {value}"**, "(not in the shading)" (§4.2).
6. Hover on line 2: N / P / K separately; P₂O₅ = P × 2.291 and K₂O = K × 1.205, as elsewhere.

**Period selector:** the existing shared map From / To with "Last 12 months" reset. Switching between Bale-grazed and Imported fertility keeps the dates. A start after the end shows the existing empty-range message.

**States:**

| State | Fill | Popup |
|---|---|---|
| Known value > 0 | Tan bin | Value |
| Known 0 (animals present, no stored feed; or never occupied) | Lightest tan `#EADBBF` (a real 0, like 0 on Pasture heat) | "Imported fertility: 0" |
| Unknown (no known slice: hay unknown or weights missing on every day) | Grey `NO_DATA_FILL` | "No data" |
| Partial (some days unknown) | Tan bin of the known sum, "(partial)" in popup | Known sum + "(partial)" |
| No acreage (area missing or 0) | Grey `NO_DATA_FILL` | Total imported lb (not per acre) + "No acreage" |
| Ineligible (crop, confinement, storage) | Outline only | "Not a pasture or mixed-use paddock" |
| Empty range (start after end) | No heat | Existing empty-range message |
| No paddock has a known value | All grey | Legend caption "No paddock has imported-fertility data in this range." |

---

## 7. Acceptance tests (example numbers)

Down East Beef and Lamb, prod snapshot 2026-12-10, window 2026-01-01 → 2026-12-10, day-level MAP-4 as §4.1. Elemental N + P + K, lb and lb/ac. Read-only reproduction on the Grok Bot box.

| Paddock | Acres | Bale days (MAP-2) | Manure NPK lb | Imported NPK lb | **Imported lb/ac** | Stored % of DMI | Tan bin (cuts 2.9 / 6.2 / 41.5 / 101.5) |
|---|---|---|---|---|---|---|---|
| **G-2** | 1.95 | **17** | 569 | 436 | **223.7** | 79% | 5 (darkest) |
| J1-2 | 1.13 | 0 | 268 | 177 | 156.2 | 69% | 5 |
| J1-1 | 1.59 | 0 | 366 | 238 | 149.6 | 69% | 5 |
| **J3-3** | 1.02 | **5** | 216 | 148 | **145.2** | 69% | 5 |
| **G-3** | 1.73 | **5** | 300 | 209 | **120.8** | 55% | 5 |
| E-1 | 2.18 | 0 | 701 | 232 | 106.6 | 42% | 5 |
| G-1 | 2.05 | 0 | 477 | 208 | 101.5 | 51% | 4 |
| **G-4** | 1.39 | **5** | 168 | 129 | **93.0** | 77% | 4 |
| J2 | 5.68 | 0 | 793 | 115 | 20.3 | 15% | 3 |
| F-1 | 2.72 | 0 | 462 | 17 | 6.2 | 4% | 2 |
| B-3 | 1.90 | 0 | 363 | 0 | 0 | 0% | 1 (lightest) |

- **T1 Binary unchanged.** The Bale-grazed layer, MAP-2 and MAP-3 outputs are byte-identical before and after. The purple fill, legend and popup are unchanged.
- **T2 Bale-grazed paddocks rank high (t2137u).** The four paddocks with bale days are G-2, J3-3, G-3 and G-4. Three (G-2, J3-3, G-3) are in the darkest tan bin and G-4 is in the second-darkest, and G-2 is the farm's darkest.
- **T3 Why a short bale stay can rank below a long partial-stored stay.** G-4 has 5 bale days (Dec 6–10, 2026, an open event with hay out and no check yet; flagged-only, so `s = 1`), about 129 lb imported on 1.39 ac = 93 lb/ac. J1-2 has **no** bale days but got stored feed on grazing days for months (69% of intake), 177 lb imported on 1.13 ac = 156 lb/ac. Over time, many days at part stored feed add up to more imported fertility than a few days at 100%. The binary Bale-grazed view still marks G-4 as bale grazed. This is expected, and it is why the two views are separate (t2136u).
- **T3b Synthetic.** A 1-acre paddock receiving 10 lb manure NPK per day: 1 day at 100% stored = 10 lb/ac; 30 days at 50% stored = 150 lb/ac. The 30-day paddock is darker.
- **T4 Flagged-only day with unknown hay.** G-4 Dec 6–10 is `kind = unknown`, `noPastureOnly = true`: `s = 1`, so its manure counts in full (about 129 lb), and the stored % counts those days as 100% stored (G-4 stored % 77%). If the share were taken from the measured hay amount, G-4 would read 1% stored and fall to the light bins, contradicting t2137u.
- **T5 Invariants.** For a paddock whose every open day in the range is flagged-only, MAP-4 imported NPK = MAP-3 manure (Source 1) = the Locations manure NPK. For any paddock, MAP-4 imported NPK ≤ Locations manure NPK (leftover excluded on both sides). A paddock with no stored feed on any day = 0.
- **T6 Partial and unknown.** A grazing day with unknown hay adds nothing and sets "(partial)". A paddock with no known slice is grey "No data". Missing weights follow OI-0249 (skip only that group).
- **T7 No acreage.** Grey fill; popup shows total imported lb and "No acreage".
- **T8 Leftover hay.** Leftover at close readings does not change the shading. The popup leftover line shows R1 (0 today on Down East; the OI-0304 defaults later).
- **T9 Colour.** Bins use the five tan stops in §5.1; fill opacity 0.75 on all; darkest = highest value.
- **T10 Assistant.** `calc_catalog` lists `MAP-4`; the connector returns the same `importedNpkPerHa` as the map for the same paddock and range (parity test).

---

## 8. Assistant exposure (Tim t2103u)

- Proposed calc id **`MAP-4: Imported Fertility by Paddock`**, registered with `registerCalc` beside MAP-1 / MAP-2 / MAP-3, `connector.tools: ['paddock_imported_fertility']`.
- New connector read **`paddock_imported_fertility`** (or added fields on `paddock_nutrient_deposition`, OI-0296 / OI-0297 P2, if that ships first; one read is enough): per paddock for a date range, `imported_n_kg`, `imported_p_kg`, `imported_k_kg`, `imported_npk_per_ha`, `stored_pct_of_dmi`, `bale_days`, `leftover_npk_kg`, `partial`. Read-only.
- **§4 calc entry: deferred.** No heading is added to `V2_CALCULATION_SPEC.md` §4.13 in this commit, so the OI-0297 calc-catalog sync test (`gen-calc-index --check`, `tests/unit/calc-catalog-sync.test.js`) cannot see a spec heading without a registered calc. Same handling as `FOR-7` / `FOR-8` in the OI-0300 brief: the heading is added in the Build PR that registers `MAP-4`. (§4.P "planned, not built" would also be sync-safe, but it is the parked section, and this work is not parked.)

---

## 9. Decisions for Tim

**None open.** Design defaults used:
- Metric: imported NPK lb/ac = Σ manure NPK × stored-feed share of intake (Orchestrator's suggestion). The plain stored-feed ratio is shown beside it in the popup.
- Leftover hay: not in the gradient; separate popup line.
- Normalisation: relative quintiles (★), same as Pasture heat.
- Shade, not opacity.
- Colour: tan ramp; the existing purple Bale-grazed view is untouched.

Optional Tim card only if Orchestrator wants Tim to confirm the metric (not needed to start):
> **Card (optional):** For the new Imported fertility map, Design shades each paddock by the fertility its animals brought in with stored feed: manure NPK × the stored-feed share of intake, added up day by day over the dates you pick, per acre. The plain stored-feed % shows in the popup. ★ Keep this (30 days at 50% shows darker than 1 day at 100%). Alternative: shade by the plain stored-feed % of intake (then a 1-day 100% stay and a 30-day 100% stay look the same).

---

## 10. Out of scope

Changing the Bale-grazed (binary) layer, MAP-1, MAP-2, MAP-3, the Bale-grazing top 10, or the Locations columns. Adding leftover hay to the gradient. Any schema, migration or RLS change. The OI-0300 lagged production view.
