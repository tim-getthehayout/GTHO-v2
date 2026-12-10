# All app calculations available to the assistant: exposure audit, catalog repair, sync gate, Calculations screen

**Date:** 2026-12-10 | **Author:** GTHO Design | **OI:** OI-0297 (umbrella; folds OI-0296, OI-0144, OI-0020; parks OI-0070 / EST-1). Future item: OI-0298 (richer event-to-calc audit, not now).
**Status:** **PROPOSED / READY FOR BUILD in phases** on Orchestrator's slot call. D0, no SQL, no migration. Tim answered both §9 questions on card t2106s8426 (9:13 AM ET Dec 10): the Calculations screen is visible to every member; the Reports NPK tab fix is queued (OI-0301).
**Checked against:** `origin/main` `1b834944` (worktree `GTHO-v2-docs-npk-tool`), read-only, 2026-12-10 ~8:10 AM ET. The registry was loaded in Node (all 17 `registerCalc` modules import cleanly without a browser) and dumped: **66 registered calcs**.

## 0. Tim's words (the reason for this brief)

- t2101u (via Orchestrator, ~7:48 AM ET): Farm Assistant said GTHO has no NPK deposition. Tim: "Yes it does that's how we calculate NPK per pasture?!" → OI-0296 brief `CONNECTOR_PADDOCK_NUTRIENT_DEPOSITION_2026-12-10.md` (unchanged; it becomes Phase 2 here).
- **t2103u (standing rule, recorded verbatim in AGENTS.md and V2_CALCULATION_SPEC.md):** "All calculations done in the app should be available to the assistant. By feed I also mean dm from pasture and stored feed for livestock"
- t2105u (8:00 AM ET): "Let's also add a screen accessible from settings to expose the calculations table and information. Probably same area as the dev event audit. No now but we should also create more robust event audit capability that is connected to the relevant calcs so an expert can see events and the calculations to verify."

What the rule means for Build: every value the app calculates and shows to a farmer is readable through a `gtho-mcp` read tool, either its own tool or a block in an existing one, computed by the same registered calc (same `calc_id`, same function, same rows). "Feed" covers both pasture dry matter eaten by grazing animals and stored feed fed to livestock. Display-only conversions (units, dates) count as available when every read already applies them (`unit_system`, `display`).

## 1. Today, in numbers

| Thing | Count | Where |
|---|---|---|
| Spec header says | 46 formulas / 13 domains | `V2_CALCULATION_SPEC.md` line 5 |
| Spec §4 catalog entries | 63 | 61 match the registry, plus `SUR-2` (code calls it `BRC-1`) and `EST-1` (never built) |
| Registered calcs (`registerCalc`) | 66 | 17 files under `src/calcs/` |
| Registered but not in the spec | 5 | `ANI-AU`, `ANI-AUD`, `ANI-ADA`, `Lactation status`, `BRC-1` (as SUR-2) |
| Calc modules shown to farmers but **not registered** | 11 | §4 below |
| Calcs the connector exposes (`calc_ids`) | **5 of 66** | `REC-1` (`paddock_readiness`), `FED-8` (`feed_inventory`), `DMI-8` / `FOR-4` / `FED-6` (`event_feed_outlook`) |
| Registry entries whose `source` cites only the spec or a brief | 30 cite the spec itself; most of the rest cite a session brief | §3 |

Every registered calc already has a `formula` string and every input carries a `unit`. What is missing is an external or ruling source for most entries, one output unit (`FED-24`), and agreement between the code string, the function and the spec in the five places listed in §3.

## 2. Where the dev event audit lives, who sees it

- **Code:** `src/features/dev-mode/audit.js` (+ `audit-resolvers.js`, `audit-units.js`); shelf home `src/features/dev-mode/index.js` (tools: Event audit `#/dev/audit?id=<event>`, Logs `#/dev/logs`, Schema `#/dev/schema`). Routes registered in `src/main.js` (~line 462) wrapped in `requireDev()` (`src/ui/router.js`), which silently redirects to `#/` for anyone else.
- **Doors:** Settings → **Tools** card → "Dev tools" row (`src/features/settings/tools-section.js`, OI-0146 Doorway A) and a header button (`src/ui/header.js` ~432). Both render only when `isCurrentUserDev(operationId)` (`src/data/store.js` 421) is true.
- **Who:** members with `operation_members.is_dev = true` on the active operation (migration 033, OI-0138). Today that is Tim. Every dev page carries the amber DEV MODE badge.
- **Docs:** OI-0138 (closed 2026-05-01, Phases 0–7), OI-0146 (doorways), OI-0144 (registry incomplete, so audit calc cards are missing), OI-0142 (deferred `explain()`). Phase 5 calc cards iterate `getAllCalcs()` filtered by an applicability predicate, so every calc this brief registers shows up in the audit for free.
- **Already-built neighbour:** `src/features/reports/reference-console.js` renders every registered calc (category, `name: description`, formula, source, example) as the last **Reports** tab ("Calc reference"), visible to every member. Spec §2 already says this console belongs in Settings; OI-0020 (open, P3) says move it Reports → Settings. The new screen is that move plus the repaired metadata.

## 3. Catalog repair (spec + registry agree, one fix list)

Design fixes the spec side in this docs change (§4.0 index, headings, missing entries). Build fixes the registry side in Phase 1. Rulings:

| # | Item | Ruling |
|---|---|---|
| R1 | Header count 46 | Header now says the registry is the count and points at the generated §4.0 index (66 today). |
| R2 | §4.6 heading "7 formulas + 1 helper" | Section has 24 entries; heading corrected. |
| R3 | `SUR-2` vs `BRC-1` | Code wins: entry renamed `BRC-1`, path `src/calcs/survey-bale-ring.js`. |
| R4 | `DMI-9` heading "not built yet" | It is registered (`src/calcs/feed-run-rate.js`); heading now says built, lanes not yet built stay marked inside the entry. |
| R5 | `FOR-3` formula string says `floor`, output `integer`; function rounds to 0.01 and the example returns 8.8 | Behaviour stays (screens show 8.8 days today). Build changes the registry `formula` to `days = round2(available_dm_kg / group_dmi_kg_per_day)` and `output.type` to `number`. Spec entry updated to match. |
| R6 | `DMI-4` spec has no floor or cap | Spec updated to the registry string: pasture = min(FOR-1 available, max(0, total − stored)). |
| R7 | `FOR-4` registry `source` says §4.2 | Build: §4.3. |
| R8 | `ANI-AU`, `ANI-AUD`, `ANI-ADA` missing from spec | Added to §4.4 from the registry. |
| R9 | `Lactation status` missing from spec and not a family id | Added to §4.4. Build renames the registry id to `ANI-LAC` (keep `Lactation status` as an alias the registry resolves, so existing callers and audit cards don't break; drop the alias after one release). |
| R10 | `FED-24` has no output unit | Build: `output.unit: 'flag'`. |
| R11 | `source` fields that cite only the spec ("V2_CALCULATION_SPEC.md §4.x") | Circular. Build splits into `source` (external basis, e.g. "USDA NRCS 590", "NRC Beef 2016 DMI", or `GTHO rule`) plus `ruling` (Tim decision id / brief path) and `specRef`. Where Design has not supplied an external basis, Build writes `GTHO rule` and the brief path; Design back-fills externals in a docs follow-up (not a Build blocker). |
| R12 | `EST-1` cataloged, never built (OI-0070 open since 2026-04-16) | **Design ruling: park, not retire.** Entry moves out of §4 to §4.P "Planned, not built" so the sync test compares built calcs only. The design is kept intact; OI-0070 stays open. Building it needs Tim to schedule it (no question asked now; it is not on the #441 queue). |
| R13 | 11 unregistered modules (§4) | Register in Phase 2–4 with the ids below; until then each is listed in §4.U "Shown in the app, not yet registered" so nothing is invisible. |

## 4. Unregistered calcs shown to farmers (register; proposed ids)

| Proposed id | Module / function | Shown on | Store-free? | Phase |
|---|---|---|---|---|
| `LOC-1` | `features/events/rotation-calendar/location-metrics.js` `computeLocationMetrics` (per-paddock DMI, AUD, AUD/ac, N/P/K, bale-grazed) | Locations | yes (rows in) | P2 |
| `LOC-2` | same file `aggregatePeriodTotals` (farm totals row) | Locations | yes | P2 |
| `NPK-5` | `calcs/event-npk.js` `computeEventNpkToDate` | event card, calendar (OI-0291) | **no** (imports store; split pure core) | P2 |
| `NPK-6` | `calcs/fertilizer-equivalents.js` (elemental → bag oxide hover) | Locations, NPK hovers | needs `units-core.js` instead of `utils/units.js` | P2 |
| `DMI-10` | `calcs/event-dmi-actual.js` `computeEventDmiActual`, `projectMeasuredRunout` (OI-0280) | dashboard event card | yes | P3 |
| `FED-25` | `calcs/event-feed-days.js` `projectEventFeedDays` | event card feed remaining | yes | P3 |
| `FED-26` | `calcs/stored-feed-plan.js` `plannedStoredDmKg`, `summarizeStoredFeedPlan` | Feed budget | yes | P3 |
| `FED-27` | `calcs/f1-close-allocation.js` (hay prorated by demand at close) | event close totals | yes | P3 |
| `WHT-1` | `calcs/winter-history.js` `computeWinterHistory` (#451) | Feed / winter hay history | yes | P3 |
| `MLK-1` | `features/milk/milk-calcs.js` (per-pickup totals, daily spread, grazing blocks; OI #449) | Milk | yes | P4 |
| `REP-1` | `calcs/bull-exposure.js` (preg-check protocol, due windows; OI-0243/0244/0245) | Animals pregnancy check | yes | P4 |

Helpers that are **not** calcs and stay out of the catalog: `budget-period.js`, `budget-pool-flag.js`, `farm-season.js`, `feed-pools.js` (method of DMI-5), `feed-state.js`, `location-type.js`, `metrics-memo.js`, `partial-day-demand.js` (method inside DMI-2/LOC-1, OI-0238), `window-*.js`, `excretion-defaults.js` (inputs table of NPK-1). Rule for Build: a function is a calc if its output is shown to a farmer as a number, date or status; otherwise it is a helper and may be named in a calc's `method` field.

Also a correctness note, not changed here: the Reports NPK tab splits `NPK-1` equally across paddock windows and counts closed events only; Locations is area-weighted and includes open events and leftover hay. Tim answered this on card t2106s8426 Q3 (9:13 AM ET Dec 10): "Yes, queue a small fix (recommended)". Queued as **OI-0301** (§13). The connector uses the Locations method (`LOC-1`).

## 5. One source of truth: registry metadata

The registry (`src/utils/calc-registry.js`) is the only place a calc is described. The Calculations screen, the connector and the spec's §4.0 index all read it. Proposed shape (additions in **bold**; existing fields keep their meaning):

```js
registerCalc({
  name: 'NPK-1',                    // id, unique, family form
  aliases: [],                      // ** old ids still resolved (e.g. 'Lactation status')
  title: 'Excretion N/P/K',         // ** short name (today `description` doubles as name)
  category: 'npk',
  description: 'Plain-English what it computes',
  formula: 'N_kg = head × avg_weight_kg/1000 × excretion_N_rate × days',  // equation, human readable
  inputs: [{ name, type, unit, notes, configKey /* ** farm_settings key if configurable */ }],
  output: { type, shape, unit },
  method: ['partial-day-demand.js estimatedDemandFraction'], // ** helpers it relies on (optional)
  source: 'USDA NRCS 590 / ASABE D384.2',   // external basis, or 'GTHO rule'
  ruling: 'Tim t1234u; session_briefs/X.md',// ** decision trail (optional when source is external)
  specRef: 'V2_CALCULATION_SPEC.md §4.1',  // ** prose entry
  screens: ['locations', 'dashboard'],     // ** where farmers see it (used by the screen and the audit)
  connector: { tools: ['paddock_nutrient_deposition'] }  // ** OR { folded: 'unit_system' } OR { planned: 'OI-0297 P3' }
  example: { inputs, output },             // required (registry tests already run examples)
  fn,
});
```

`connector` is required on every calc. Allowed forms: `tools: [...]` (named reads that list this id in `calc_ids`), `folded: '<why>'` (applied inside every read: `UNT-*`, `TIM-*`), `planned: '<OI and phase>'` (allowed only while OI-0297 is open; the build gate refuses new `planned` entries after the last phase merges).

**Spec §4: generated index + hand-written prose, checked by the sync test.** Design recommendation and ruling: the §4.0 index table (id, title, category, file, output unit, connector) is **generated** from the registry by `scripts/gen-calc-index.mjs` between `<!-- calc-index:start -->` and `<!-- calc-index:end -->` markers; the §4.x prose entries stay hand-written by Design (they carry reasoning, examples and history a generator cannot). Build may change only the marked block, and only by running the script, in the same code PR that changes the registry; Design owns the rest of the file. The sync test checks both.

**Sync gate test** (`tests/unit/calc-catalog-sync.test.js`, Phase 1):
1. Registry ids (66 → grows) == ids in the spec §4.x headings (`**ID:`), excluding §4.P (planned) and §4.U (not yet registered). Fails listing the missing side.
2. The generated §4.0 block equals the script output (stale index fails).
3. Every calc has `title`, `formula`, `inputs[].unit`, `output.unit`, `source`, `specRef`, `example`, `connector`.
4. For every named read, its declared `calcIds` (export a static `CALC_IDS` per tool in `named-reads.js`) ⊆ registry ids; and for every calc with `connector.tools`, each tool's `CALC_IDS` contains that id. Registry ⇄ connector agree both ways.
5. `calc_catalog` (below) returns exactly the registry ids.
6. No `registerCalc` outside `src/calcs/` or `src/features/**/calcs` (keeps discovery simple).

## 6. Connector tools (all read-only named reads, same pattern: `as_of`, `calc_ids`, `unknown`, `unit_system`, metric values + `display`)

| Phase | Tool | Calcs | Notes |
|---|---|---|---|
| P1 | **`calc_catalog`** (new) | all (metadata only) | Returns the registry metadata (no `fn`), filter by `id`, `category`, `q`. Lets the assistant explain a number with the app's own equation and source. No farm rows. |
| P2 | `paddock_nutrient_deposition` (OI-0296 brief) | `LOC-1`, `LOC-2`, `NPK-1`, `NPK-3`, `NPK-4`, `NPK-6`, `MAP-1`, `MAP-2`, `MAP-3` | Per paddock + farm totals row; `by_source` and `bale_grazed` blocks; fertilizer-bag equivalents as an optional block. |
| P2 | `event_feed_outlook` (extend) | + `NPK-5` | Event N/P/K to date. |
| P3 | `herd_intake` (new) | `DMI-1`…`DMI-10`, `FOR-5`, `FOR-6`, `FED-7` | Pasture DM eaten and stored feed fed, per group / event / window; this is the "dm from pasture and stored feed" part of t2103u. |
| P3 | `stored_feed_budget` (new) | `FED-1`…`FED-5`, `FED-9`…`FED-27`, `WHT-1` | Budget, lock, fill, scorecard, winter history. `FED-8` stays in `feed_inventory`. |
| P3 | `paddock_forage` (new) or extend `paddock_readiness` | `FOR-1`…`FOR-3`, `CAP-1`, `SUR-1`, `BRC-1` | Build picks extend vs new by response size; Design prefers extending `paddock_readiness` if it stays under the existing page cap. |
| P4 | `group_metrics` (new) | `ANI-1`…`ANI-3`, `ANI-AU`, `ANI-AUD`, `ANI-ADA`, `ANI-LAC`, `REP-1` | |
| P4 | `farm_costs` (new) | `CST-1`, `CST-2`, `CST-3`, `NPK-2` | |
| P4 | `milk_summary` (new) | `MLK-1` | Only when dairy is visible for the farm (`isDairyVisible`), else `unknown: ['dairy_off']`. |
| — | folded | `UNT-1`, `UNT-2`, `TIM-1`…`TIM-3` | `connector.folded`. |

Every new tool: listed in `tools.js`, `activity-data.js` (activity log labels), the `context` tool text and `list_tables` hint ("calculated values are not tables; use these tools"), scoped to the bot's farm under RLS, no writes, paged like the existing reads. Server code imports only store-free modules; store-bound calcs (`NPK-5` today) get a pure core extracted first, the browser wrapper calls the core (parity by construction).

Full per-calc exposure and gap table: §11.

## 7. Calculations screen (in scope now)

- **Where:** Settings → **Tools** card, a "Calculations" row directly above the "Dev tools" row (same card Tim named). Route `#/settings/calculations`, deep link `#/settings/calculations?id=NPK-1` (spec §2.1 "shareable"). New file `src/features/settings/calculations.js`; it replaces `reports/reference-console.js` (moved, not duplicated). The Reports "Calc reference" tab is removed (OI-0020 fix path steps 2–4), with the Reports tab list in UX §4.6 updated by Design.
- **Content per calc** (grouped by category, sorted by id): id + title; description; equation (monospace `formula`); inputs table (name, unit, notes, farm setting key when configurable); output (type, unit); source and ruling; example (inputs → output); screens; **assistant exposure** chip: "Assistant: `paddock_nutrient_deposition`" / "Applied in every assistant read" (folded) / "Assistant: planned (OI-0297 P3)". Spec ref text.
- **Header line:** "66 calculations · 5 readable by the assistant · 5 applied in every read · 56 planned" (counts from the registry, so the screen itself shows rule progress). Corrected 2026-12-10 in the P1 review (PR #699): the five `UNT-*` / `TIM-*` calcs are `folded`, not `planned`, so 66 = 5 + 5 + 56.
- **Search:** one field filtering id, title, description, input names (spec §2.1). PDF export (spec §2.1) stays later; not in this build.
- **Data:** registry only. No farm rows, no Supabase calls, works offline, no writes. i18n keys for all labels; equations and sources are metadata strings (not translated).
- **Visibility (answered (card t2106s8426, 9:13 AM ET Dec 10), Tim Q1: "Every farm member, like the Reports calc tab today (recommended)"):** **every farm member, not dev-gated.** Reasons: it shows methods, not farm data; every member already sees the same list in Reports today; spec §2.2 wants advisors (agronomists, nutritionists) to review it without dev rights. The dev event audit stays dev-only. Alternative B: owner/admin only. Alternative C: dev-only under `#/dev/calculations` (then advisors cannot see it).

## 8. Phases (one PR each, merged one at a time; P2+ can run beside other #441 items)

- **P1 — Foundation (no new farm reads).** Registry shape (§5) on all 66 calcs incl. R5, R7, R9, R10, R11; `connector` on every calc; `CALC_IDS` on existing tools; `scripts/gen-calc-index.mjs`; sync test; `calc_catalog` tool; Calculations screen + Reports tab removal. Docs: this brief, spec §4.0 marker block regenerated by the script.
- **P2 — Nutrients.** `LOC-1`, `LOC-2`, `NPK-5` (pure split), `NPK-6` (units-core) registered; `paddock_nutrient_deposition`; `event_feed_outlook` + NPK-5. Parity tests per the OI-0296 brief §5.
- **P3 — Feed (pasture DM + stored feed).** `DMI-10`, `FED-25`…`FED-27`, `WHT-1` registered; `herd_intake`, `stored_feed_budget`, `paddock_forage`/extension.
- **P4 — Animals, cost, milk.** `MLK-1`, `REP-1`, `ANI-LAC` registered; `group_metrics`, `farm_costs`, `milk_summary`. After P4 merges no `connector.planned` remains and the gate refuses new ones.

Why phases: P1 alone touches every calc file plus a new screen; adding ~10 tools on top would make a review Design cannot do thoroughly as the merge gate. Each later phase is one domain with its own parity tests.

## 9. Questions for Tim — all answered (card t2106s8426, 9:13 AM ET Dec 10)

- **Q1.** Who can open the Calculations screen? **answered (card t2106s8426, 9:13 AM ET Dec 10):** "Every farm member, like the Reports calc tab today (recommended)" → the screen is visible to every farm member, not dev-gated. Options B (owner/admin only) and C (dev-only) not chosen.
- **Q2.** (card Q3; NPK brief §10 Q2) Reports NPK tab: switch to the Locations method so the two screens agree? **answered (card t2106s8426, 9:13 AM ET Dec 10):** "Yes, queue a small fix (recommended)" → queued as **OI-0301** (§13), separate small PR beside P2.
- **Card Q2 (DM production, NPK brief §10 Q1).** **answered (card t2106s8426, 9:13 AM ET Dec 10):** "Also spec hay harvested and forage growth as new work" → pasture DM eaten ships now, labelled eaten; new Design-spec items **OI-0299** (hay harvested per field) and **OI-0300** (forage growth / DM production per paddock).

EST-1: no question now (parked, R12). Schedule it later if wanted.

## 10. Build-gate inventory (per phase; AGENTS.md delivery gate applies to each PR)

| Gate item | P1 | P2 | P3 | P4 |
|---|---|---|---|---|
| Registry metadata complete for touched calcs (§5) | all 66 | new 4 | new 5 | new 3 |
| `tests/unit/calc-catalog-sync.test.js` green (§5 checks 1–6) | added | ✓ | ✓ | ✓ + no `planned` |
| Spec §4.0 block regenerated by script, committed in same PR | ✓ | ✓ | ✓ | ✓ |
| Design spec §4.x prose for new ids (docs PR or tip SHA in PR docs block) | R1–R13 (this change) | LOC/NPK-5/6 | DMI-10, FED-25–27, WHT-1 | MLK-1, REP-1, ANI-LAC |
| Connector: tool in `tools.js`, `activity-data.js`, `context` text, `list_tables` hint; read-only; RLS-scoped; paged | `calc_catalog` | ✓ | ✓ | ✓ |
| Parity test: tool value == screen value for the same rows | n/a | Locations, event card | dashboard, Feed | Animals, Milk |
| Server imports store-free only (existing connector test) | ✓ | NPK-5 split, NPK-6 units-core | ✓ | ✓ |
| Calculations screen: route, Settings Tools row, deep link, search, exposure chip, visibility every farm member (Tim Q1 answered), e2e smoke, i18n | ✓ | counts update | counts update | counts update |
| Reports "Calc reference" tab removed; no `#/reports/reference` left | ✓ | | | |
| Dev event audit unchanged (picks up new calcs via `getAllCalcs()`) | check | check | check | check |
| `gtho-mcp` redeploy after merge (Tim card per the current deploy rule, as for the 2026-12-10 `gtho-onboarding` redeploy) | ✓ | ✓ | ✓ | ✓ |
| No migration, no prod data write | ✓ | ✓ | ✓ | ✓ |

## 11. Per-calc exposure and gap table (66 registered)

"Proposed" = where the calc becomes readable. "Gap" = metadata or spec fix (§3).

| Calc | Category | File (`src/calcs/`) | Connector today | Proposed | Gap |
|---|---|---|---|---|---|
| `ANI-1` | animal | `core.js` | not exposed | P4 `group_metrics` | — |
| `ANI-2` | animal | `core.js` | not exposed | P4 `group_metrics` | — |
| `ANI-3` | animal | `core.js` | not exposed | P4 `group_metrics` | — |
| `ANI-ADA` | animal | `core.js` | not exposed | P4 `group_metrics` | missing from spec §4 |
| `ANI-AU` | animal | `core.js` | not exposed | P4 `group_metrics` | missing from spec §4 |
| `ANI-AUD` | animal | `core.js` | not exposed | P4 `group_metrics` | missing from spec §4 |
| `Lactation status` | animal | `lactation.js` | not exposed | P4 `group_metrics` | source cites the spec itself; missing from spec §4; id is not in family form; rename `ANI-LAC` |
| `CAP-1` | capacity | `capacity.js` | not exposed | P3 `paddock_forage` | source cites the spec itself |
| `CST-1` | cost | `feed-forage.js` | not exposed | P4 `farm_costs` | source cites the spec itself |
| `CST-2` | cost | `feed-forage.js` | not exposed | P4 `farm_costs` | source cites the spec itself |
| `CST-3` | cost | `advanced.js` | not exposed | P4 `farm_costs` | source cites the spec itself |
| `DMI-1` | dmi | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself |
| `DMI-1a` | dmi | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself |
| `DMI-2` | dmi | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself |
| `DMI-3` | dmi | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself |
| `DMI-4` | dmi | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself; spec lacks the floor/FOR-1 cap |
| `DMI-5` | dmi | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself |
| `DMI-6` | dmi | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself |
| `DMI-7` | dmi | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself |
| `DMI-8` | dmi | `feed-forage.js` | **exposed** | keep (event_feed_outlook) | source cites the spec itself |
| `DMI-9` | dmi | `feed-run-rate.js` | not exposed | P3 `herd_intake` | spec heading says not built; it is registered |
| `FED-1` | feed | `feed-forage.js` | not exposed | P3 `stored_feed_budget` | source cites the spec itself |
| `FED-10` | feed | `stored-forage-cost.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-11` | feed | `stored-forage-cost.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-12` | feed | `stored-forage-scorecard.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-13` | feed | `stored-forage-scorecard.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-14` | feed | `stored-forage-scorecard.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-15` | feed | `stored-forage-fill.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-16` | feed | `stored-forage-fill.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-17` | feed | `stored-forage-fill.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-18` | feed | `stored-forage-fill.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-19` | feed | `stored-forage-lock.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-2` | feed | `feed-forage.js` | not exposed | P3 `stored_feed_budget` | source cites the spec itself |
| `FED-20` | feed | `stored-forage-lock.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-21` | feed | `stored-forage-lock.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-22` | feed | `stored-forage-lock.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-23` | feed | `stored-forage-lock.js` | not exposed | P3 `stored_feed_budget` | — |
| `FED-24` | feed | `budget-batch-flag.js` | not exposed | P3 `stored_feed_budget` | no output unit |
| `FED-3` | feed | `feed-forage.js` | not exposed | P3 `stored_feed_budget` | source cites the spec itself |
| `FED-4` | feed | `feed-forage.js` | not exposed | P3 `stored_feed_budget` | source cites the spec itself |
| `FED-5` | feed | `feed-forage.js` | not exposed | P3 `stored_feed_budget` | source cites the spec itself |
| `FED-6` | feed | `feed-run-rate.js` | **exposed** | keep (event_feed_outlook) | — |
| `FED-7` | feed | `feed-check-plausibility.js` | not exposed | P3 `herd_intake` | — |
| `FED-8` | feed | `stored-forage-forecast.js` | **exposed** | keep (feed_inventory) | — |
| `FED-9` | feed | `stored-forage-cost.js` | not exposed | P3 `stored_feed_budget` | — |
| `FOR-1` | forage | `feed-forage.js` | not exposed | P3 `paddock_forage` | source cites the spec itself |
| `FOR-2` | forage | `feed-forage.js` | not exposed | P3 `paddock_forage` | source cites the spec itself |
| `FOR-3` | forage | `feed-forage.js` | not exposed | P3 `paddock_forage` | source cites the spec itself; formula says floor, fn rounds to 0.01 |
| `FOR-4` | forage | `feed-forage.js` | **exposed** | keep (event_feed_outlook) | source cites the spec itself; source says §4.2, entry is §4.3 |
| `FOR-5` | forage | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself |
| `FOR-6` | forage | `feed-forage.js` | not exposed | P3 `herd_intake` | source cites the spec itself |
| `MAP-1` | map | `map-heat.js` | not exposed | P2 `paddock_nutrient_deposition` (OI-0296) | — |
| `MAP-2` | map | `bale-grazed.js` | not exposed | P2 `paddock_nutrient_deposition` (`bale_grazed` block) | — |
| `MAP-3` | map | `bale-npk.js` | not exposed | P2 `paddock_nutrient_deposition` (OI-0296) | — |
| `NPK-1` | npk | `core.js` | not exposed | P2 `paddock_nutrient_deposition` (OI-0296) | — |
| `NPK-2` | npk | `advanced.js` | not exposed | P4 `farm_costs` | source cites the spec itself |
| `NPK-3` | npk | `core.js` | not exposed | P2 `paddock_nutrient_deposition` (`by_source` block) | — |
| `NPK-4` | npk | `advanced.js` | not exposed | P2 `paddock_nutrient_deposition` (`by_source` block) | source cites the spec itself |
| `REC-1` | recovery | `advanced.js` | **exposed** | keep (paddock_readiness) | source cites the spec itself |
| `BRC-1` | survey | `survey-bale-ring.js` | not exposed | P3 `paddock_forage` | spec calls it SUR-2 in `src/calc/` |
| `SUR-1` | survey | `advanced.js` | not exposed | P3 `paddock_forage` | source cites the spec itself |
| `TIM-1` | time | `core.js` | not exposed | folded: applied inside every read (no own tool) | — |
| `TIM-2` | time | `core.js` | not exposed | folded: applied inside every read (no own tool) | — |
| `TIM-3` | time | `core.js` | not exposed | folded: applied inside every read (no own tool) | — |
| `UNT-1` | unit | `core.js` | not exposed | folded: applied inside every read (no own tool) | — |
| `UNT-2` | unit | `advanced.js` | not exposed | folded: applied inside every read (no own tool) | source cites the spec itself |

Plus the 11 unregistered calcs in §4 (all not exposed today).

## 12. Not now: richer event-to-calc audit (OI-0298)

Tim: "No now but we should also create more robust event audit capability that is connected to the relevant calcs so an expert can see events and the calculations to verify." Logged as OI-0298, **future, not built**. It builds on this brief's `screens`/`method` metadata and the deferred OI-0142 `explain()`; nothing in P1–P4 should block it.

## 13. Reports NPK tab fix (OI-0301; Tim card t2106s8426 Q3, 9:13 AM ET Dec 10: "Yes, queue a small fix (recommended)")

**Problem.** Reports → NPK (`src/features/reports/index.js` `renderNpkTab`, ~lines 256–363) builds its own per-paddock N/P/K:
- it loops **closed events only** (`events.filter(e => e.dateOut)`);
- it takes each group window's `NPK-1` result and splits it **equally** across the event's paddock windows (`share = 1 / paddockWindows.length`), regardless of paddock size, strip `area_pct` or which days the paddock was open;
- it has **no date window** (all closed events ever) and adds **no leftover hay**.

Locations uses `computeLocationMetrics` / `buildLocationMetricRows` (`src/features/events/rotation-calendar/location-metrics.js`): area-weighted share among the open paddock windows each day (NPK-3), open and closed events, leftover hay (OI-0276 rules), over the Locations window (`state.metricStart` / `metricEnd` in `src/features/events/calendar-state.js`, default `defaultMetricWindow` = farm season containing today). The connector tool `paddock_nutrient_deposition` (OI-0296) follows Locations. So today a farmer (or the assistant) can see two different NPK figures for one paddock.

**Fix (calc-only; no SQL, no migration, no new calc).** Reports → NPK stops computing its own split and renders the rows `buildLocationMetricRows(locations, ctx)` returns for the **same window** Locations shows: the device's remembered Locations pick (`metricStart` / `metricEnd`) or `defaultMetricWindow(today, farmSettings)`. Per paddock: `nKg`, `pKg`, `kKg` and the per-area `nPerHa` / `pPerHa` / `kPerHa`, in the farm unit system with the same elemental label and P₂O₅ / K₂O hover as today; leftover-hay skip notes via `residualNpkNote`. The fertilizer value line (`NPK-2`) stays, priced from the corrected kg. The Reports soil-test section is unchanged. Show the window as a text line above the paddock cards ("Period: <start> – <end>"), using the same formatter the Locations period bar uses. **Design decision on the window:** Reports gets no picker of its own; it follows the Locations pick, so the two screens cannot disagree. If Tim wants a Reports picker later, it must write the same `metricStart` / `metricEnd`.

**Visible change to expect:** Reports NPK numbers change for every farm with more than one paddock per event, open events, leftover hay, or events outside the current season. That is the point of the fix: one number everywhere.

**Affected files (Build):**
- `src/features/reports/index.js` — `renderNpkTab`: delete the closed-event / equal-share loop (~lines 278–324); call `buildLocationMetricRows`; add the period line.
- `src/features/events/rotation-calendar/location-metrics.js` — read only, no change expected (`buildLocationMetricRows`, `defaultMetricWindow`, `residualNpkNote`).
- `src/features/events/calendar-state.js` — read only (`metricStart` / `metricEnd`).
- Tests: new `tests/unit/reports-npk-parity.test.js` (below); update any existing Reports NPK test that asserts the old split.

**Parity test against Locations.** For one fixture set (multi-paddock event with unequal acres and a strip `area_pct`; one open event; one closed event with leftover hay, one leftover skipped per OI-0276; events inside and outside the season), render the Locations rows and the Reports NPK rows for the same window and assert, per paddock, `nKg` / `pKg` / `kKg` and per-area values are equal (same numbers, null where Locations is null). Repeat with a custom picked window. Once OI-0296 lands, the connector `paddock_nutrient_deposition` result for that window equals both.

**Acceptance criteria.**
1. For every paddock and the same window, Reports → NPK shows the same N, P and K (and per acre / ha) as Locations.
2. Open events count; leftover hay follows the OI-0276 rules; the equal split `1 / paddockWindows.length` is gone (`rg -n "1 / paddockWindows.length" src/features/reports` → 0).
3. Reports shows the period line; with no pick it is the farm season containing today.
4. Fertilizer value uses the corrected kg; soil tests unchanged.
5. Parity test green; no SQL, no migration, no connector change.

**Phase placement — Design recommendation: separate small PR (OI-0301), not folded into P2.** Reasons: P2 is the connector tool plus registering `LOC-1` / `LOC-2` / `NPK-5` / `NPK-6` (including a store split for `NPK-5`); adding a user-visible Reports change widens that review. OI-0301 needs none of P2 and not even P1 (the function already exists), so it can go in any #441 slot, before or after P2. Merges still one at a time. Folding into P2 is acceptable if Orchestrator prefers fewer PRs; the acceptance criteria are the same.

**Design rulings (2026-12-10 12:38 PM ET, to Build).**
1. **Period line format.** The Reports NPK period line uses `formatShortDate`, for example "Mar 1, 26", not ISO dates.
2. **Empty state.** The empty-state text is **"No pasture or mixed-use locations to report NPK for."** It shows only when the farm has no pasture or mixed-use locations, and it replaces "No closed events to compute NPK from."
3. **Rows.** Reports lists exactly the rows Locations shows, including 0.0 paddocks, and archived pasture when the farm setting includes it.

## 14. P2–P4 consolidated (2026-12-10, Tim t2154u)

Tim t2154u (12:06 PM ET): "should we consolidate the phases to be more effieicent?" P2, P3 and P4 of §8 are replanned as **one Build round of two code PRs** (PR-1 NPK + feed, PR-2 animals + cost + milk) with **one `gtho-mcp` redeploy card** after both merge. The phase labels in §6, §8, §10 and §11 stay as domain tags (the sync test accepts `OI-0297 P2`–`P4`). Plan, tool scopes, acceptance tests, FOR-6 fix and order vs OI-0301 / OI-0305 / OI-0306: [OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md](OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md).
