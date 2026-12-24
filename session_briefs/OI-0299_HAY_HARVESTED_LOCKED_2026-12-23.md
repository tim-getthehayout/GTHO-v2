# OI-0299 — Hay harvested per field: LOCKED brief

**Locked:** 2026-12-23 (ET) | **Author:** GTHO Design | **OI:** OI-0299 (new work; origin Tim card t2106s8426 Q2, 9:13 AM ET Dec 10: "Also spec hay harvested and forage growth as new work")
**Pinned baseline:** canonical `main` `47353236153026169510d9a35184f4be727921b3` (PR #784 mobile polish, live `b2026-12-23.2343-4735323`). Every `file:line` below was read from the `47353236` tree (`git archive 47353236` extracted read-only to `/workspace/oi-0299/tree`; `/workspace/forgejo-gtho-v2` itself was not modified, and its working tree stays on `43fcb58c`).
**Parent audit:** `/workspace/gtho-briefs/ITEM6_AUDIT_AND_DRAFTS_2026-12-23.md` §1.
**Status:** **LOCKED — READY FOR BUILD, queued.** Build order: OI-0297 6a PR-1 → 6a PR-2 → OI-0300 phase A → **OI-0299**. Do not start OI-0299 before OI-0300 phase A merges (both add a Reports tab and touch `src/features/reports/index.js`, `named-reads.js` and `config.js`).

## 0. Verified Tim decision record

Orchestrator card `t2641s10410`, Dec 23, 2026, 7:02 PM ET, `[Sent from: Phone]`, relayed by Orchestrator:

| Question | Tim's answer (exact) |
|---|---|
| Grouping | `"OI-0299 grouping A: Per field per season with cuttings listed."` |
| Units | `"OI-0299 units B: As harvested with DM beside it."` |
| Pairing | `"OI-0299 pairing A: On its own."` |

Design rulings already settled in the Item #6 audit (not Tim questions):
- **Fallback:** reuse `valueHarvestRow` (`src/calcs/nutrient-flow.js:155-171`): weight = row, else batch; DM % = row, else batch, else feed type; unknown when weight or DM % is still missing.
- **Assistant read:** yes, read-only, under Tim's standing rule t2103u ("All calculations done in the app should be available to the assistant").
- **Unit wording:** Tim's OI-0223 answer (Orchestrator card `t2640s10404`, Dec 23, 2026, 7:01 PM ET): `"When there is more than one of a unit use the plural. Bale/bales, lb./lbs. etc"`. The new OI-0299 strings follow it (§3.4). OI-0299 does not do the OI-0223 sweep of existing screens.

## 1. Scope

- **Zero SQL, zero migration, zero RLS change. Verified:** every column the figure needs exists: `harvest_events.date` (`supabase/migrations/007_d7_harvest.sql:8`); `harvest_event_fields` `location_id` (`:41`), `feed_type_id` (`:42`), `quantity` (`:43`), `weight_per_unit_kg` (`:44`), `dm_pct` (`:45`), `cutting_number` (`:46`), `batch_id` (`:47`); `locations.area_hectares` (`src/entities/location.js:10`); farm season columns on `farm_settings` (migration `049_farm_settings_season_default.sql:14`). Later migrations only change RLS/indexes (`018`, `019` adds `operation_id`, `057`, `059_additive_indexes.sql:100-105`).
- `RELEASED_SCHEMA_VERSION` stays **74** (`src/data/schema-release.js:29`); `HELD_SCHEMA_VERSIONS = []` (`:205`).
- **One code PR:** a pure helper, one new Reports tab, one new read-only `gtho-mcp` named read, registry entry, docs bundled in the PR.
- Computed on read, nothing stored.

### 1.1 `gtho-mcp` redeploy and bundling (clear rule)

- The assistant read lives in `src/features/connector/server/*`, which is bundled into `gtho-mcp`. The new read reaches Farm Assistant only after a `gtho-mcp` redeploy, which is a **Tim go-live card**.
- `gtho-onboarding` is **not** redeployed: the tool is connector-only (`CONNECTOR_ONLY_TOOL_NAMES`, `src/features/connector/server/tools.js:51`, same handling as `calc_catalog` and `paddock_imported_fertility`). Exception: if a schema release happens in between, the **Dec 21 rule** applies and `gtho-mcp` **and** `gtho-onboarding` are redeployed together.
- **Recommendation: bundle.** OI-0300 phase A adds `paddock_fertility_response` and needs its own later `gtho-mcp` redeploy card (Item #6 audit §0). OI-0299 is queued right after phase A. Merge OI-0299, then bring Tim **one** `gtho-mcp` redeploy card that ships phase A and OI-0299 together. That saves Tim one go-live card.
- **Keep them separate PRs.** Bundling is only about the redeploy. Each PR gets its own Design PASS and merges one at a time.
- **Fallback:** if phase A's redeploy has already gone live before OI-0299 merges, OI-0299 needs its own `gtho-mcp` redeploy card. Do not hold phase A's redeploy waiting for OI-0299 if OI-0299 slips.
- The OI-0297 6a redeploy (after PR-2, `TOOL_VERSION` `'14'`) is a separate, earlier card and is not affected.
- The Reports tab is client code and goes live with the normal Pages publish of the merge. Only the assistant read waits for the redeploy.

### 1.2 `TOOL_VERSION`

`TOOL_VERSION` is `'12'` at `47353236` (`src/features/connector/server/config.js:21`), pinned in 9 test files (`tests/unit/connector/named-reads.test.js:602`, `tests/unit/connector/oi-0359-preview-before-commit.test.js`, `tests/unit/connector/oi-0355-batch-transfer.test.js`, `tests/unit/connector/oi-0355-f1-f3-batch-atomics.test.js`, `tests/unit/oi-0343-forage-auds.test.js:333`, `tests/unit/oi-0354-assistant-link-guide.test.js:330,340,341`, `tests/unit/oi-0344c-connector.test.js:119`, `tests/unit/nutrient-flow-popup-auds.test.js:307`, `tests/unit/oi-0344b-connector.test.js:155`). After 6a it will be `'14'`, and phase A will bump it again. **OI-0299 bumps `TOOL_VERSION` by one from whatever value is on `main` when its branch starts**, and updates every pin.

---

## 2. Data model and calculation contract

### 2.1 Source rows

| Fact | Where |
|---|---|
| Harvest event: `date` (SQL `date`, farm calendar day, no clock) | `supabase/migrations/007_d7_harvest.sql:5-12` |
| Harvest field row: `location_id`, `feed_type_id`, `quantity`, `weight_per_unit_kg`, `dm_pct`, `cutting_number`, `batch_id` | `007_d7_harvest.sql:38-51`; entity `src/entities/harvest-event-field.js:3-16`, camelCase mapping `:69-83` |
| Harvest sheet saves `dmPct: null` on the row, and `cuttingNumber: ft?.cuttingNumber ?? null` (copied from the feed type) | `src/features/harvest/index.js:467-471` |
| Batch-sheet "Source field" path also writes `dmPct: null` and copies the feed type's cutting number; it can re-point `locationId` | `src/features/feed/batch-sheets.js:782-787`, `:789-792` |
| Unit of the count: the feed type's `unit` (the row stores no unit); the linked batch stores `unit: canonicalOrOriginal(ft.unit)` | `src/entities/feed-type.js:8`; `src/features/harvest/index.js:462`; `src/entities/batch.js:15` |
| Harvest list today shows `${quantity} ${ft.unit}` stored text, no DM | `src/features/harvest/index.js:70-75` |
| A harvest can come from any non-archived land, including pasture | `src/features/harvest/harvest-land.js:8` |

**Consequence:** because both write paths save `dm_pct: null` on the row, DM % in practice comes from the batch, else the feed type. That is exactly `valueHarvestRow`'s chain.

### 2.2 Per-row valuation (reuse, do not re-implement)

`valueHarvestRow(row, { batch, feedType, batchNutritionalProfiles, feedTypes, forageTypes })` (`src/calcs/nutrient-flow.js:155-171`):
- `:157` quantity not finite or ≤ 0 → `qtyKnown: false`, everything null.
- `:158` weight = `positive(row.weightPerUnitKg)` ?? `positive(batch?.weightPerUnitKg)` (`positive` at `:47-51`: null, '', non-finite or ≤ 0 → null).
- `:159` DM % = row ?? batch ?? feed type (each through `positive`).
- `:160-161` `dm = dmKg(qty, { weight, dmPct })` (`src/calcs/primitives/feed-dm.js:78-85`); null → `dmKnown: false`.

Resolve `batch` and `feedType` exactly as the ledger does (`nutrient-flow.js:243-244`): `batch = row.batchId ? batchMap[row.batchId] : null`; `feedType = row.feedTypeId ? typeMap[row.feedTypeId] : (batch?.feedTypeId ? typeMap[batch.feedTypeId] : null)`.

Per row the helper derives:
- **count** = `row.quantity`; **unit** = `foldFeedUnit(feedType?.unit ?? batch?.unit)` (`feed-dm.js:40-43`).
- **as-harvested weight (kg)** = `quantity × weight`, with the same resolved `weight` as `:158` (row, else batch). Null when that weight is missing or the quantity is not known. (The feed type's `defaultWeightKg` is only a placeholder in the sheet, `harvest/index.js:330`, and is **not** a fallback.)
- **DM (kg)** = `valued.dm` from `valueHarvestRow`. Null when `dmKnown` is false.
- **DM % used** and its source (`row` / `batch` / `feed_type`), for the "why unknown" note only.

Unknown reasons per row: `quantity_invalid`, `weight_missing` (as-harvested weight and DM unknown), `dm_pct_missing` (DM unknown; as-harvested weight may still be known).

### 2.3 Season (established in the repo; no new definition)

- **Season = the farm season default** (`#402`): `resolveFarmSeason(farmSettings)` (`src/calcs/farm-season.js:37-46`), resolved to dates by `periodContaining` (`src/calcs/budget-period.js:32-40`). When unset it falls back to the **calendar year Jan 1 – Dec 31** (`farm-season.js:5`, `:12`, Tim card t1477s5820). Wrapped seasons (start after end) work (`:28-30`).
- The same definition is already used by `defaultMetricWindow` (`src/features/events/rotation-calendar/location-metrics.js:83-90`), the Reports NPK and Season tabs (`src/features/reports/index.js:285-287`, `:621`), and is the OI-0300 phase A season definition (`session_briefs/OI-0300_LAGGED_NPK_PRODUCTION_2026-12-10.md` §4).
- **Today:** farm-local today. Connector: `facts.asOf` (`named-reads.js:178-192`). Client: `farmToday(farmZone(operation).tz)` (`src/calcs/primitives/time.js:317-319`, `:102-106`), **not** `getLocalTodayStr()` (`src/utils/date-utils.js:145-151`, device zone).
- **Default season shown:** the farm season containing today (it may be in progress; label it "in progress" when `today < season_end`).
- **Other seasons:** the season containing a given date `on`, resolved with the **current** farm season setting (the setting is not historised). Previous season = the season containing `addDays(season.start, -1)`; next = the season containing `addDays(season.end, 1)` (`time.js:421`).
- A row belongs to a season when its event date `harvestEventsById[row.harvestEventId].date` satisfies `season.start <= date <= season.end` (inclusive, as `inWindow` at `nutrient-flow.js:209-211`). Unlike the nutrient ledger (`:208`), **do not cap the end at today**: a season total includes every harvest dated in that season.
- A row whose event is missing or has no date is not placed in any season; it is counted in `undated_rows` and listed in `unknown` as `harvest_date_missing`.

### 2.4 Cuttings listed and ordered

- Cutting = `row.cuttingNumber` (`harvest_event_fields.cutting_number`). It is copied from the feed type at save (§2.1), so it can be null.
- Within one field and season, group rows by cutting number. Order: numbered cuttings ascending (1, 2, 3 …), then rows with no cutting number last, under "Cutting not recorded". Within a cutting, order by event date, then row id.
- Each cutting lists its harvest lines (one per row): date, feed type name, count + unit, as-harvested weight, DM.
- Do not fall back to the feed type's current `cuttingNumber` for old rows (it may have changed since).

### 2.5 Totals per field per season, and farm total

For each field with at least one row in the season, and for each cutting:
- **as harvested, by unit:** sum `quantity` per unit (`as_harvested: [{ unit, quantity }]`). Never add different units together.
- **as-harvested weight:** sum of known row weights. `null` when no row is known; `partial: true` when some rows are unknown. Never treat unknown as 0.
- **DM:** sum of known `valued.dm`. Same null / partial rule.
- **DM per area:** `dm ÷ areaHectares` when the field has area > 0 (`areaHectares`, `src/entities/location.js:10`; no or zero area → null, as `areaHaOf` at `location-metrics.js:92-97`). Displayed per acre (imperial) or per ha (metric) by `formatPerArea` (`src/utils/units-core.js:227-239`). When DM is partial, per-area is partial too.
- **Farm total for the season:** same rules across fields. Per-area at farm level = farm DM ÷ sum of areas of fields that have a harvest in the season and a known area; `null` if none; partial if any such field lacks area.
- Fields: any location that has a harvest row in the season, **including archived** ones (the harvest happened), with `archived: true` so the screen can mark it. A location id with no location row is shown by id with name `null`.
- Field order: by name (case-insensitive), then id.
- Zero rows in the season → empty list and an empty-state message, not zeros.

### 2.6 Standing on its own (pairing A)

- The figure is **hay harvested**. It is never added to pasture DM eaten, never shown as a "DM removed" total, and never placed inside the OI-0300 "Response" view or the Farm nutrient balance tab.
- Labels say "Hay harvested" and "DM". Never "production", "growth" or "yield" (OI-0300 label rule).
- OI-0300 phase C (not scheduled) lists "harvest as removed DM (OI-0299)". Pairing A means phase C must not fold this figure into a combined total without a new Tim decision. Out of scope here.

### 2.7 Shared pure helper (same numbers on screen and in the tool)

**New module `src/calcs/hay-harvested.js`**, pure and store-free (no `data/store.js`, no `getLocalTodayStr`, no clock):

```
export function hayHarvestedSeason(on, farmSettings)            // → { start, end } = periodContaining(on, resolveFarmSeason(farmSettings))
export function computeHayHarvestedByField({
  harvestEvents, harvestEventFields, batches, feedTypes, locations, farmSettings,
  today,                 // required YYYY-MM-DD, farm-local
  on = today,            // any date inside the wanted season
  locationId = null,     // optional single field
})                             // → result object (§4.3 shape, camelCase internally)
```

- Imports `valueHarvestRow` from `nutrient-flow.js` (do not change `valueHarvestRow` or the ledger).
- `today` is required; there is no default, so no caller can drift to the device date.
- Both callers run it inside the farm zone: the tool inside `withZone(facts.tz, …)` (`time.js:148-161`, synchronous callback), the screen with the operation's farm zone.
- Register it as calc **`FOR-9`** "Hay harvested per field" in the same module, `category: 'forage'`, `connector: { tools: ['hay_harvested_by_field'] }`, ruling "Tim card t2641s10410 (Dec 23, 2026)", and add the module to `src/calcs/register-all.js`. `FOR-7` / `FOR-8` stay reserved for OI-0300 phase A. Add the `#### FOR-9` heading to `V2_CALCULATION_SPEC.md` §4.3 (`:422`) in the same PR and regenerate the §4.0 index (`gen-calc-index`), so `tests/unit/calc-catalog-sync.test.js` passes.

---

## 3. UI surface and placement

### 3.1 Where

- **New Reports tab "Hay harvested"**, key `hayHarvested`, added to `TABS` (`src/features/reports/index.js:27-36`) after `farmBalance` and wired in the `switch` (`:63-72`), `data-testid="reports-tab-hayHarvested"`. Tab state already persists through `report-tab-state.js` (`:5`, `:9`).
- New module `src/features/reports/hay-harvested-report.js`, exporting `renderHayHarvestedTab()`, following `farm-nutrient-balance.js` (own visit-only state, `:24-33`).
- **No field detail page exists** at `47353236`: `#/locations` redirects (`src/main.js:464`), and `src/features/locations/index.js` has cards and sheets only. So the Reports tab is the only surface. Do not add a field sheet section.
- Own tab = "on its own": not inside Season Summary (`:601-715`, which shows forage AUDs) and not inside Farm nutrient balance.

### 3.2 Layout

- Header: "Hay harvested", then the season line "Season: {start} – {end}" (reuse `reports.periodLine` style, `en.json:2521`), with " (in progress)" when `today < end`.
- Season stepper: "‹ Previous season" / "Next season ›" buttons (`data-testid="reports-hay-prev"`, `"reports-hay-next"`). Next is disabled on the season containing today. Not saved to device storage.
- One card per field (`data-testid="reports-hay-field-{locationId}"`):
  - Field name (plus "(archived)" when archived).
  - Season total line: as harvested by unit, e.g. "120 Round bales · 14,400 lb", then " · DM 12,240 lb" and, when area is known, " · 1,530 lb/ac". Unknown → "—". Partial → suffix " (partial)" (`locations.partial`, `en.json:735`).
  - Under it, one block per cutting: "Cutting 1" / "Cutting not recorded", with its lines: "{date} · {feed type} · {count unit} · {as-harvested weight} · DM {dm}".
  - Unknown weight or DM on a line shows "—" with a short hint: "Weight missing" / "DM % missing".
- Farm total card at the top when more than one field is listed (`data-testid="reports-hay-farm-total"`).
- Empty season: "No harvests recorded in this season."
- Read rows from the store: `harvestEvents`, `harvestEventFields`, `batches`, `feedTypes`, `locations`, `farmSettings`.
- **Mobile / 375px:** cards stack; lines wrap; no horizontal page scroll (`document.documentElement.scrollWidth <= 375`). The tab strip (`.tab-strip`, `src/styles/main.css:1045-1050`) has 8 tabs today and no wrap or scroll rule; with a 9th tab, check at 375px that the "Hay harvested" tab can be reached and tapped. If it cannot, make **only** `.tab-strip` horizontally scrollable (`overflow-x: auto`), with no other style change.

### 3.3 `en.json` keys (new, under `reports`)

`reports.tabHayHarvested` "Hay harvested"; `reports.haySeasonLine` "Season: {start} – {end}"; `reports.hayInProgress` " (in progress)"; `reports.hayPrevSeason` "‹ Previous season"; `reports.hayNextSeason` "Next season ›"; `reports.hayCutting` "Cutting {n}"; `reports.hayCuttingUnknown` "Cutting not recorded"; `reports.hayDm` "DM {amount}"; `reports.hayFarmTotal` "Farm total"; `reports.hayEmpty` "No harvests recorded in this season."; `reports.hayWeightMissing` "Weight missing"; `reports.hayDmMissing` "DM % missing"; `reports.hayArchived` " (archived)".

### 3.4 Unit wording (aligned with OI-0223, Tim t2640s10404)

- Use the standard feed-unit labels (`FEED_UNIT_LABEL_KEYS`, `src/utils/feed-units.js:12-19`; `en.json:1709-1714`: "Round bale", "Sq bale", "Ton", "kg", "lb", "Bag"), after `foldFeedUnit`.
- Plural when the count is not exactly 1 (the existing `countLabel` rule, `src/features/feed/feed-by-location.js:22-30`): "1 Round bale", "120 Round bales", "1 Sq bale" / "Sq bales", "1 Ton" / "Tons", "1 Bag" / "Bags", "1 lb" / "lbs". "kg" stays "kg".
- Weights from `formatMeasure(kg, 'weight', { unitSystem })` (`units-core.js:206-214`) print "lb"; when the displayed number is not exactly 1, print "lbs" per Tim's rule. Per-area keeps "lb/ac" / "kg/ha".
- Put this in one small formatter in `hay-harvested-report.js` (and the matching display strings in the tool). If OI-0223 lands a shared formatter first, use that one instead. Do not change any other screen's unit text.
- Unrecognised stored units: show the stored text, pluralised with "s" only when not 1, as `countLabel` does.

---

## 4. MCP / Farm Assistant read-only tool

### 4.1 Name and registration

- **Tool name: `hay_harvested_by_field`**, title "Hay harvested by field". Read-only (`readOnly`, `named-reads.js:71`), look-only connections allowed.
- Add to `NAMED_READ_NAMES` (`named-reads.js:42-45`), `CALC_IDS` (`:52-62`) → `['FOR-9']`, `NAMED_READ_DEFS` (`:77-131`), `NAMED_READ_HANDLERS`.
- Add to `CONNECTOR_ONLY_TOOL_NAMES` (`tools.js:51`), `READ_TOOLS` (`src/features/connector/activity-data.js:14-18`), and the assistant guide "Prefer the named reads" list (`assistant-guide.js:26`).
- `TOOL_VERSION`: §1.2.
- Loader: `harvestEvents`, `harvestEventFields`, `batches`, `feedTypes`, `locations`, `farmSettings`, `operations` are all already in `READ_TABLES` (`read-rows.js:27`, `:34`, `:37`, `:39-40`, `:46-47`). No loader change.

### 4.2 Arguments

`schema({...})` (`named-reads.js:72-73`): `intent` required, `additionalProperties: false`; `onlyArgs` rejects unknown keys (`:147`).

| Arg | Type | Default | Meaning |
|---|---|---|---|
| `location_id` | UUID | all fields with a harvest in the season | one field; unknown id → `not_found` "No such location on this farm." |
| `season_on` | YYYY-MM-DD | `as_of` | any date inside the wanted season |
| `as_of` | YYYY-MM-DD | farm-local today | as other named reads |

No free date range (Tim chose seasons, not ranges).

Description (draft): "Hay harvested, per field per farm season, with each cutting listed: as harvested (count and unit, and weight when known) with dry matter beside it, and DM per acre when the field has an area. Missing weight or DM % stays unknown and is never filled in. This is hay harvested only, not pasture DM eaten." + `COMMON` (`:75`).

### 4.3 Response shape (snake_case of the helper result)

```
{
  as_of, calc_ids: ['FOR-9'], unknown: [reasons], unit_system,
  season: { start, end, in_progress },
  farm_total: { as_harvested: [{ unit, quantity, display }],
                as_harvested_weight_kg, dm_kg, dm_per_ha,
                as_harvested_weight_partial, dm_partial, display: {...} },
  undated_rows,
  fields: [{
    location_id, name, archived, area_hectares,
    as_harvested: [...], as_harvested_weight_kg, dm_kg, dm_per_ha,
    as_harvested_weight_partial, dm_partial, display: {...},
    cuttings: [{
      cutting_number,            // null = cutting not recorded
      as_harvested: [...], as_harvested_weight_kg, dm_kg, dm_partial, display: {...},
      lines: [{ row_id, date, feed_type_id, feed_type_name, unit, quantity,
                as_harvested_weight_kg, dm_kg, dm_pct, dm_pct_source, unknown: [reasons] }]
    }]
  }]
}
```

Canonical metric values plus `display` strings in the farm's units (`formatMeasure` / `formatPerArea`, unit wording §3.4). Unknown → `null` plus a reason; a known 0 stays 0. Over the row cap → `too_large`, never truncated.

### 4.4 Parity test plan

- Same fixture rows → helper result, screen-rendered numbers (parsed from the DOM in a unit/DOM test), and tool result: equal with `toBe` on canonical values and equal display strings, in imperial and metric.
- Zone parity: device TZ UTC, America/New_York, Pacific/Auckland, Pacific/Honolulu with a farm zone of America/New_York; a season boundary date (Dec 31 / Jan 1, and a wrapped season) lands in the same season on screen and in the tool.
- Missing weight, missing DM %, invalid quantity → null + reason on both sides; partial totals flagged.
- Envelope, look-only allowed, two-farm isolation, other farm's `location_id` → `not_found`, unknown argument rejected, `tools/list` shows the new name on `gtho-mcp` and the onboarding tool list is unchanged.
- Store-free import walk for `src/calcs/hay-harvested.js`.
- Calc-catalog sync test with `FOR-9`.

---

## 5. Docs, tests, stop rules

### 5.1 `OPEN_ITEMS.md` updates (bundled into the code PR)

1. Table row `:91`: replace "**NEEDS DESIGN SPEC — not built** 2026-12-10…" with "**LOCKED 2026-12-23 — queued behind OI-0297 6a and OI-0300 phase A.** Tim card t2641s10410 (7:02 PM ET): per field per season with cuttings listed; as harvested with DM beside it; on its own. Brief `session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md`."
2. Section `:351`: status → the same LOCKED line.
3. Section `:353`: keep the stub as history; append "Answered t2641s10410: grouping A, units B, pairing A. Fallback = `valueHarvestRow` (Design). Assistant read = yes (t2103u)."
4. After merge and redeploy verification: mark OI-0299 DONE with the PR number and live stamp (docs tip).

### 5.2 `## Docs` block (for the PR body and the Design PASS handoff)

```
## Docs
Docs: session_briefs/OI-0299_HAY_HARVESTED_LOCKED_2026-12-23.md (Tim card t2641s10410, Dec 23 2026 7:02 PM ET: grouping A, units B, pairing A); OPEN_ITEMS.md OI-0299 row and section updated in this PR; V2_CALCULATION_SPEC.md §4.3 FOR-9 heading + §4.0 index. No SQL, no migration; RELEASED_SCHEMA_VERSION stays 74.
```

### 5.3 Required tests and evidence

- Full suite on the box runner in **UTC and America/New_York**: `/workspace/gtho-test/run-pr.sh <PR|SHA|branch> UTC America/New_York`; lint and build green. Build posts counts in the PR.
- Unit: helper grouping by field and season (calendar-year and wrapped farm season), cutting order with nulls last, mixed units kept separate, partial totals, archived field included, undated row counted.
- **Missing weight / missing DM % → unknown** test (null, reason, never 0), including the real write-path case where row and batch `dm_pct` are null and the feed type has none.
- Fallback test: row weight beats batch; batch DM % beats feed type; feed type `defaultWeightKg` never used.
- **Parity test** UI ⇄ helper ⇄ tool (§4.4), plus zone parity.
- `TOOL_VERSION` pins updated; `tools/list` test.
- **Playwright:** desktop (1280px) and **375px** screenshots of Reports → Hay harvested with at least two fields, two cuttings, one unknown DM line, and the previous-season view; 375px check that the tab is reachable and there is no horizontal page scroll. Trace linked in the PR.

### 5.4 Stop rules for Build

- Do **NOT** start before OI-0300 phase A merges.
- Do **NOT** add SQL, migrations, RLS or bump `RELEASED_SCHEMA_VERSION`.
- Do **NOT** deploy `gtho-mcp` or `gtho-onboarding`; the redeploy is a Tim go-live card (§1.1).
- Do **NOT** change `valueHarvestRow`, the nutrient ledger, Farm nutrient balance, or any existing number.
- Do **NOT** add harvested DM to pasture DM eaten or any combined "DM removed" total.
- Do **NOT** expose the tool on the onboarding surface.
- Do **NOT** change unit text on other screens (OI-0223 owns that).
- Do **NOT** use `getLocalTodayStr()` in the helper or the tool.
- If parity needs a change to an existing calc, stop and send Design the exact lines.

---

## 6. Confirmations

- **Tim questions: zero open.** Grouping, units and pairing are answered (t2641s10410). Fallback and assistant read are settled Design rulings. "Season" is already defined in the repo as the farm season default, calendar year when unset (`farm-season.js:5`, `:37-51`), so no season question arises. The season stepper, archived-field inclusion, FOR-9 id, and the redeploy bundling are Design decisions.
- No real personal email addresses appear in this file.
- Read-only: `/workspace/forgejo-gtho-v2`, Forgejo, OmarchyHomelab and the prod database were not modified. No agent was messaged.
