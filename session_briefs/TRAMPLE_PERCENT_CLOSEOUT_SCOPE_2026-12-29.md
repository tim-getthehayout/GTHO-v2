# Trample percentage on grazing close-outs — scoping draft

**Status:** LOCKED, ready for build (stream 1 of the two-stream trial). Open questions: none.
**Decisions:** Tim card t2823s11154, Dec 29 2026, 2:40 PM ET (via Orchestrator ask-idnvid), all recommended: Q1 A, blank (not recorded) with a 33% hint; Q2 A, percent of all standing forage at entry, from the ground; Q3 A, trample only adds nutrients and doesn't change the eaten estimate; Q4 A, the existing extension values by type guessed from the name, falling back to mixed; Q5 A, optional; Q6 A, past close-outs stay blank and can be edited later. Where a section below lists options, the A option is the ruling.
**Gates:** migration 081 ships HELD. The prod apply (with a verified backup) and the schema-81 release and go-live redeploys (gtho-mcp, gtho-onboarding and every ceiling checker) each need Tim's card through Orchestrator, and they come only after the Farm Assistant playbook has activated. Trample's connector changes ride that later gtho-mcp redeploy. Base: rebase on current main (`1b1a6f20` or later).
**Stream boundary:** stream 2 (playbook) stays out of `named-reads.js`, `table-catalog.js` and `entity-fields.js`. Coordinate `src/data/release-notes.js` and `DOCS_MAP.md` by rebasing, never by force.
**Source:** Tim t2822u (Dec 29, 2026, 2:10 PM ET), via Orchestrator ask-jv7wce, verbatim: "I missed a piece of data used on event close outs that have grazing activity. I missed trample percentage. A lot of grazers use the rule of thumb, take a third, leave a third, trample a third. The trample actually acts similar to stopred feed residual in that it is a net fertility increase to that paddock having been grown via solar energy (the positive flow source) and being returned to teh soil. I would like to add this as a field that can be typed in but also offer a slider. This piece will be used to capture net NPK adds to the paddock. We can use the values from the forage type assigned to the pasture (i think they have NPK values?) and without that use a conservative value from research."
**Studied:** box checkout of `main` `d019fdc11277` (schema 80), plus the docs-only #848 worktree `/workspace/gtho-docs/agents-trim-wt` (MODULE_MAP.md, trimmed AGENTS.md). Read-only.
**Stream:** stream 1 of the two-stream trial (event close-out / grazing / fertility). Stream 2 is the Farm Assistant playbook (`/workspace/gtho-briefs/FARM_ASSISTANT_PLAYBOOK_PROPAGATION_2026-12-29.md`).

## 1. What exists

### 1.1 Forage types and NPK (finding 1)

- **Yes, forage types have NPK columns.** `supabase/migrations/002_d2_locations.sql:5-21` creates `forage_types` with `n_per_tonne_dm`, `p_per_tonne_dm`, `k_per_tonne_dm` (kg per tonne of DM), plus `dm_pct`, `dm_kg_per_cm_per_ha`, `min_residual_height_cm`, `utilization_pct`. Entity: `src/entities/forage-type.js:8-10` (`nPerTonneDm`, `pPerTonneDm`, `kPerTonneDm`), comment at `:71` "drives DMI yields, residual targets, and NPK rates". Schema doc: `V2_SCHEMA_DESIGN.md` §2.2 ("These rates drive the NPK value calculation when forage is grazed").
- **But nothing calculates with them today.** The only readers are the Settings forage-type list and sheet (`src/features/settings/forage-types-section.js:92-94`, `src/features/settings/forage-type-sheet.js:42-58`, shown as lb/ton DM or kg/t DM), the v1 migration (`src/data/v1-migration.js:248`) and the connector field lists (`src/features/connector/entity-fields.js:479`, `table-catalog.js:480`). No file in `src/calcs/` reads `nPerTonneDm`. So the columns exist and the farmer can fill them in, but they may be empty on most farms.
- **Seeded forage types have no NPK.** `src/features/onboarding/seed-data.js:36-43` seeds Tall Fescue, Bermudagrass, Perennial Ryegrass, Orchardgrass, White Clover and Native Pasture with DM %, density, min residual and utilization only.
- **Link to a pasture:** `locations.forage_type_id` (`src/entities/location.js:13`; `V2_SCHEMA_DESIGN.md:342`, "Default forage for this location"). Set in the location sheet, land locations only (`src/features/locations/index.js:229-235`, saved at `:309`). `feed_types.forage_type_id` links harvested feed back to its species (`V2_SCHEMA_DESIGN.md:410`).
- **Conversion:** kg per tonne DM ÷ 10 = % of DM (10 kg/t = 1 %).

### 1.2 Stored-feed residual NPK today (finding 2)

- **Primitive `npk.residualCredit`**, `residualCredit()` in `src/calcs/primitives/hay-credit.js`. Two sources:
  - close readings: `event_feed_checks` with `is_close_reading`, items with `remaining_quantity > 0` on that location, only when the event is closed and the check date is in the window (`hay-credit.js:53-58`);
  - mid-stay residual rows (`isResidualRow`, `src/calcs/primitives/feed-residual.js`), counted from the check date (`hay-credit.js:107-111`).
- **Formula:** `dmMass = dmKg(qty, { weight, dmPct })` (`feed.dmKg`); `nKg += dmMass × pct.n / 100` (same for P, K) (`hay-credit.js:63-66`, `:89-91`). Percents come from `resolveFeedNpkPercents` (`feed.npkPct`, `src/calcs/primitives/nutrient-pct.js`): latest batch profile, then feed type, then the hay-kind default (`HAY_NPK_DEFAULTS`, `src/calcs/primitives/hay-npk-defaults.js:13-19`). A leftover with no % or no weight/DM adds 0 and is counted as skipped (OI-0276).
- **Units:** elemental kg N, P, K; per area kg/ha canonical, shown kg or lb and kg/ha or lb/ac by unit system (OI-0278; `V2_CALCULATION_SPEC.md:1040`).
- **Computed on read, not stored.** No ledger table.
- **Where it shows:**
  - Locations metrics: added into the paddock N/P/K totals (`src/features/events/rotation-calendar/location-metrics.js:949-965`), with default-kind notes (`:210-218`).
  - Map → Net Nutrient Flow (MAP-4, `src/calcs/imported-fertility.js:290-326`): "Residual Feed (Est.)" line (`src/features/map/imported-format.js:17`, `:124-129`), split into bought and own-hay shares; own share counts as Transferred in.
  - MAP-3 bale-grazed NPK adds leftover hay (`src/calcs/bale-npk.js:169-200`).
  - Reports → map data report, Residual columns (`src/calcs/map-data-report.js:151-153`, `src/features/reports/map-data-report.js:219`, `:338`, `:355`).
  - Connector reads `paddock_imported_fertility` and `paddock_nutrient_deposition` (`src/features/connector/server/named-reads.js:73-74`, `:894`; `paddock-nutrient-deposition.js:250-283`).
- **Can trample reuse it?** Yes, the same shape: a compute-on-read primitive that turns a DM mass into elemental kg with the same % ÷ 100 step, the same skipped-adds-0 rule, the same per-area display, and the same surfaces. It needs its own DM basis (§3) and its own % source (§1.1 / §7), because trampled forage is standing pasture, not a feed batch.

### 1.3 Grazing close-out today (finding 3)

- **Close record:** a `paddock_observations` row with `type = 'close'`, `source = 'event'`, `source_id = ` the paddock window id (`supabase/migrations/006_d6_surveys.sql:86`; entity `src/entities/paddock-observation.js`). `event_paddock_windows` itself holds no observation fields (`src/entities/event-paddock-window.js:15-31`).
- **Captured at close:** Residual Height, Recovery Window (min–max days), Notes (`src/features/observations/post-graze-card.js:6-9`). All optional (`:11`, `:51-53`). Residual height is **pre-filled** from the observation, else `farmSettings.defaultResidualHeightCm` (`:30-32`), so a saved residual height may be the farm default, not a measurement.
- **Pre-graze (open) observation:** forage height, cover %, quality, condition, bale rings (`src/features/observations/_shared.js:64`).
- **No % utilization or % leave is captured per stay.** `utilization_pct` is a forage-type / farm-settings default used only to scale the DMI-8 standing-forage seed (`src/calcs/feed-forage.js:878`).
- **Available forage:** FOR-1 `available_dm_kg = (forage_height_cm − residual_height_cm) × area_ha × cover_pct/100 × dm_kg_per_cm_per_ha` (`src/calcs/feed-forage.js:345`; `V2_CALCULATION_SPEC.md:467-472`).
- **Pasture DM eaten is implied, not measured:** F1 allocation `pasture = max(0, need − hay)` per grazing day (`src/calcs/f1-close-allocation.js:681`), i.e. herd DMI demand minus stored feed. It does not read heights.
- **Height-based disappearance exists in one place:** fertility response (FOR-7 path) computes `removedDm = preDm − postDm` from the window's own pre-graze and close readings (`src/calcs/fertility-response.js:373-400`) and compares it with implied eaten (`:404-411`). `removedDm` is everything that stopped standing: eaten **plus** trampled.
- **Pre-graze picker:** `pickPreGraze` (`src/calcs/feed-forage.js:21-29`) prefers the window's own open observation, then falls back to the latest open observation on the same location. `closeObservationForWindow` (`src/features/events/rotation-calendar/readiness.js:70-76`) takes the latest non-survey close observation for the window.

### 1.4 Close-out surfaces (finding 4)

| Surface | File and lines | Post-graze card | Notes |
|---|---|---|---|
| Close Event sheet (Events list, Event detail) | `src/features/events/close.js:136-148` (render), `:306-318` (writes one close observation per closed land window) | one card for all land windows being closed | opened from `src/features/events/index.js:357`, `detail.js:1429` |
| Move wizard close (full-event / scoped-last) | `src/features/events/move-wizard.js:375-381`, writes `:1094-1102` | one card | Field Mode Move tile opens this wizard (`src/features/field-mode/index.js:219-220`); dashboard and detail Move buttons too (`dashboard/index.js:925`, `:1429`, `:1608`; `detail.js:792`, `:1495`); in-app assistant `src/features/assistant/farm-ui.js:27` |
| Sub-move close (single window or cohort "Close these") | `src/features/events/submove.js:246-258`, writes `:388-392` | one card copied to each closed land window | opened from `dashboard/index.js:1575`, `detail.js:690`, `:715`, `events/index.js:478`; Field Mode shows the dashboard location card (`field-mode/index.js:590`) |
| Advance strip / end strip early | `src/features/events/submove.js:551`, `:593` | none; writes an empty close observation | no post-graze fields today |
| Edit paddock window (post-close edit) | `src/features/events/edit-paddock-window.js:251-284`, `persistObservationCard` `:54-81` | per window | the only post-close edit surface (`detail.js:220`, `:730`) |
| Field Mode | no close sheet of its own | — | reaches close through the Move wizard and the location card |
| Farm Assistant (gtho-mcp) | generic `insert` / `update` on `paddock_observations` (`src/features/connector/server/tools.js:150-172`); catalog `table-catalog.js:711-728`, `entity-fields.js:711-728`; skill `bots/templates/gtho-farm-assistant/skills/move-and-close.md` step 2; playbook guide 4.0.0 step 2 (brief line 193) | — | no dedicated close tool |
| Guided setup (gtho-onboarding) | no event close-out | — | not affected |

Confinement and `no_pasture` windows skip the close residual (OI-0256 Sk1: `close.js:138-146`, `submove.js:249-256`, `move-wizard.js:377-378`).

## 2. Proposed flow

1. On every grazing close-out that shows the post-graze card, add **Trampled (%)** under Residual Height: a number box and a slider bound together.
2. Optional. Starts **blank** (Design call, pending Q1). Blank means "not recorded" and adds nothing.
3. Save writes `trample_pct` on the same close observation the card already writes, copied to each closed land window exactly as residual height is copied today.
4. Edit paddock window shows and edits the saved value per window.
5. On read, each closed grazing paddock window with a recorded trample % gets a trampled DM mass and N/P/K credit (§3), shown beside Residual Feed.

## 3. Proposed formula

Per closed grazing paddock window `pw` (not confinement, not `no_pasture`), with close observation `c` (latest non-survey close observation for the window) and `c.tramplePct` not null:

```
pre        = the window's own pre-graze observation (sourceId === pw.id, type open, source event)
standingDm = pre.forageHeightCm × effectiveAreaHa(pw) × (pre.forageCoverPct ?? 80)/100 × ft.dmKgPerCmPerHa
             effectiveAreaHa = location area × (pw.areaPct ?? 100)/100   (strip share)
trampledDm = standingDm × c.tramplePct / 100
nKg = trampledDm × nPct/100 ;  pKg = trampledDm × pPct/100 ;  kKg = trampledDm × kPct/100
```

- **Basis (Design recommendation, Q2):** total standing forage DM at entry, from ground level, because "take a third, leave a third, trample a third" splits all the forage that was there. This is FOR-1 with `residualHeightCm = 0`.
- **NPK %:** the location's forage type `n/p/k_per_tonne_dm ÷ 10`, per nutrient; missing nutrients fall through to the default in Q4.
- **Credit date:** the window's `date_closed`, counted when that date is inside the report window and not after today.
- **Skipped (adds 0, reported, never blanks a total), same as OI-0276:** no own pre-graze height; no forage type or no `dm_kg_per_cm_per_ha`; no area; no N/P/K % from any source.
- **Fallback pre-graze is not used.** `pickPreGraze` can borrow a later or earlier stay's reading on the same paddock; for a fertility credit that would invent a mass. Require `sourceId === pw.id`, as fertility response does (`fertility-response.js:373`).
- **New primitive id (suggested):** `npk.trampleCredit`. New registered calc (suggested) `NPK-T` "Trampled forage NPK", with connector metadata naming the reads that return it (standing rule: calcs available to the assistant).

### 3.1 Double counting

- **Leave / residual height:** no overlap if the basis is standing forage at entry and trample is a share of it. Do **not** use `removedDm = pre − post`: that already contains the trampled part, and post residual height is often the pre-filled farm default.
- **Manure:** eaten forage returns mostly as manure (NPK-1), already counted. Trampled forage did not pass through the animal, so adding it does not double count manure, as long as trample does not change the eaten estimate (Q3).
- **Stored-feed residual:** separate material (hay left on the ground). No overlap.
- **Regrowth during a long stay** is not in the entry height, so the credit is conservative for long stays. Accepted as an estimate.

## 4. Surfaces to change

- Post-graze card `src/features/observations/post-graze-card.js` (+ a shared renderer in `_shared.js`): one change covers Close Event, Move wizard, Sub-move close and Edit paddock window.
- Writers: `close.js:317`, `move-wizard.js:1102`, `submove.js:392` pass `getValues()` through, so they need no change unless the value is filtered. Advance strip (`submove.js:551`, `:593`) writes empty observations and stays blank.
- Entity `src/entities/paddock-observation.js`: field, create, shapes, `Number()` coercion.
- Calc: new primitive and registered calc; `location-metrics.js`, `imported-fertility.js` (MAP-4), `bale-npk.js` (MAP-3, only if Tim wants it there; Design: yes, same leftover-hay treatment), `map-data-report.js`.
- Display: `src/features/map/imported-format.js`, `src/i18n/locales/en.json`, `src/features/reports/map-data-report.js`, Locations hover notes.
- Connector: `entity-fields.js`, `table-catalog.js` (new column), `named-reads.js` (new result fields). All under `src/features/connector/server/` or `src/features/connector/`.
- Schema: `src/data/schema-release.js` (ceiling, `STAGED_COLUMNS[81]`), migration `supabase/migrations/081_*.sql`.
- Docs: `V2_CALCULATION_SPEC.md`, `V2_UX_FLOWS.md` (§1.5, §2.2, close event), `V2_SCHEMA_DESIGN.md`, `src/data/release-notes.js`, `PROJECT_CHANGELOG.md`.

## 5. Migration (finding 5)

**Yes, one additive column.**

- `supabase/migrations/081_paddock_observation_trample_pct.sql`: `ALTER TABLE paddock_observations ADD COLUMN trample_pct numeric NULL CHECK (trample_pct IS NULL OR (trample_pct >= 0 AND trample_pct <= 100));` No default, so existing rows stay NULL (not recorded). No backfill unless Tim picks it (Q6). RLS unchanged (table policies cover the column).
- Why the close observation and not `event_paddock_windows`: residual height, the closest sibling, lives there, keyed to the window by `source_id`, and the edit surface already edits that row.
- Current ceiling: `RELEASED_SCHEMA_VERSION = 80`, `HELD_SCHEMA_VERSIONS = []` (`src/data/schema-release.js:35-37`, `:275`). Next is 81.
- Held pattern: the code PR ships with 81 held; writes of the new column are gated until release (`releasedColumns`, `src/data/schema-columns.js:9-12`, as `event_paddock_windows` does for 076 columns). Add `STAGED_COLUMNS[81] = { paddock_observations: ['trample_pct'] }` as the restore proof.
- Apply: verified backup, then apply. Under the Dec 2 gate change, a migration apply still needs Tim's card with a verified backup.
- Release checklist (trimmed `AGENTS.md:67`): after the release PR bumps `RELEASED_SCHEMA_VERSION` to 81, redeploy `gtho-mcp` (`--no-verify-jwt`), `gtho-onboarding` (verify_jwt true) and every other function that checks the ceiling, each after `node scripts/check-release-ceiling.mjs --function <name>`. Each deploy is on Tim's go-live card.
- **Backup / export (CP-55 / CP-56): impacts the spec.** `paddock_observations` rows are exported whole, so exports gain `trample_pct` once written. Older backups lack the key and restore as NULL, so no `BACKUP_MIGRATIONS` rule is needed (same as the 025→026 note, `src/data/backup-migrations.js:71-73`). A backup carrying `trample_pct` is refused by an older app through the `STAGED_COLUMNS` check (`src/data/backup-import.js:159-165`). Round-trip test for the new numeric column (OI-0103 → OI-0106).

> **Amendment (2026-12-29, trample PR 4, schema 81 release).** Two lines in §5 above are wrong and are corrected here; the original wording is left in place.
> - Line "writes of the new column are gated until release (`releasedColumns`, ...)": writes of `trample_pct` are gated by `isTramplePctReleased()` (`src/data/schema-release.js`), not by `releasedColumns`.
> - Line "Older backups lack the key and restore as NULL, so no `BACKUP_MIGRATIONS` rule is needed": `BACKUP_MIGRATIONS[80]` **is** needed and exists. It sets `paddock_observations.trample_pct` = NULL where the key is absent and moves the stamp to 81.

## 6. Calc and report changes

- New `npk.trampleCredit` primitive and `NPK-T` calc.
- Locations paddock N/P/K: add trample N/P/K, as residual is added (`location-metrics.js:963-965`), with a note when defaults were used or stays were skipped.
- MAP-4 Net Nutrient Flow: new line **"Trampled Forage (Est.) – N · P · K"**, added to Net. Design call: trampled forage grew on this paddock, so it is not "bought" and not "transferred in"; it is its own positive line, matching Tim's "net fertility increase". Text label, not colour alone.
- MAP-3 bale-grazed NPK: add trample for the event's windows, as leftover hay is added.
- Reports → map data report: new Trampled columns next to Residual.
- Connector: `paddock_imported_fertility` and `paddock_nutrient_deposition` return the trample fields and skipped counts.
- Pasture DM eaten, DMI charts, AUDs: unchanged (pending Q3).
- Fertility response (FOR-7/8): reads lagged NPK; if it reads Locations N/P/K it picks trample up. Check in build; no separate change planned.

## 7. Conservative default NPK (finding 6)

**What the app already uses:** `HAY_NPK_DEFAULTS` (`src/calcs/primitives/hay-npk-defaults.js:13-19`), elemental % of DM, cited to University of Arkansas Cooperative Extension, Gadberry, *Composition of Selected Livestock Feeds*, FSA3043-PD-6-2015RV, https://www.uaex.uada.edu/publications/pdf/FSA-3043.pdf:

| Kind | N | P | K |
|---|---|---|---|
| grass | 2.10 | 0.38 | 1.98 |
| mixed | 1.84 | 0.29 | 1.74 |
| legume | 3.12 | 0.31 | 2.18 |
| peanut | 1.82 | 0.16 | 1.63 |
| silage | 2.16 | 0.29 | 2.19 |

Kind comes from the forage-type name (`hayKindFromName`, `:59-70`): fescue, bermuda, orchard, ryegrass → grass; clover, alfalfa → legume. "Native Pasture" matches nothing.

**Pasture-specific reference (checked):** Penn State Extension, "Average Nutrient Composition of Typical High Quality Pastures (dry matter basis)", updated Nov 3, 2025, https://extension.psu.edu/average-nutrient-composition-of-typical-high-quality-pastures-dry-matter-basis/ (read with curl; the fetch tool got a 403). "Pasture, unspecified species": CP 20.3 / 17.2 / 17.3 % DM (spring / summer / fall), P 0.35 / 0.33 / 0.29, K 2.97 / 2.74 / 2.45. N = CP ÷ 6.25 → about 3.25 / 2.75 / 2.77. These are high-quality pastures, so they are **not** conservative.

**NC State** "Nutrient Removal by Crops in North Carolina" (https://content.ces.ncsu.edu/nutrient-removal-by-crops-in-north-carolina) gives removal per yield, e.g. Fescue 3.5 tons: N 135, P2O5 41, K2O 192 lb. Converted (÷ yield, P = P2O5 × 0.4364, K = K2O × 0.830): about N 1.93 %, P 0.26 %, K 2.28 %. Coastal Bermuda 8 tons: N 400, P2O5 103, K2O 372 lb → about N 2.5 %, P 0.28 %, K 1.93 %. These are harvested-forage removal figures, usable as a cross-check.

**Design recommendation:** reuse the app's existing cited defaults: kind from the forage-type name, and **mixed** (N 1.84, P 0.29, K 1.74) when the name gives no kind or the pasture has no forage type. Mixed is the lowest of the grass/mixed/legume rows for N and K and ties for lowest P. Mark the value as a default in the notes, as leftover hay does (`locations.residualDefaultNpk`).

**Fraction returned to soil:** 100 % of the trampled DM's N/P/K, the same as leftover hay (`hay-credit.js:89-91`). Not all litter nutrients become plant-available at once, but matching residual keeps one rule.

**Trample share in research:** K-State Research and Extension (Keith Harmoney), "Evaluating rules of thumb for grazing management", High Plains Journal, Jan 14, 2020, https://hpj.com/2020/01/14/evaluating-rules-of-thumb-for-grazing-management/: under "take half, leave half", about 25 % of total growth is ingested and another 25 % disappears to "trampling, defecation, wildlife use, insect feeding, and natural senescence and weathering". That supports treating trampling as a real share of total growth, but it does not give a 33 % figure. 33 % is Tim's rule of thumb.

## 8. Slider and typed field UX (finding 7)

- **Control:** label "Trampled (%)", a number input (`inputmode="decimal"`, min 0, max 100, step 1) and a native `<input type="range">` (0–100, step 1) under it, kept in sync both ways. Pattern already in the feed check (`src/features/feed/check.js:230`, number + slider 0–100 step 0.5).
- **Range 0–100, step 1.** 0–50 would block a real heavy-trample entry; 100 is the natural ceiling. Step 1 lets the farmer type 33.
- **Blank state:** number box empty with placeholder "Not recorded". The slider thumb sits at 0 but the field reads blank until the farmer moves the slider or types. A "Clear" text button returns it to blank. Moving the slider to 0 records 0, which is different from blank only in that it was recorded; both add nothing.
- **Hint text:** "Rule of thumb: take a third, leave a third, trample a third (33%)." Text only.
- **Preview line (optional, nice to have):** when the window has its own pre-graze height, show "About X lb DM trampled" so the farmer sees the basis. Units by unit system.
- **Validation:** number, 0–100 inclusive; outside → inline error text with an icon, Save blocked for that field. No hard check against take and leave, because neither is entered at close and residual height is often a default. Soft warning only when the window has its own pre-graze and a measured close residual and trample % exceeds the disappeared share; non-blocking.
- **Accessibility:** visible label tied to both inputs; the typed box shows the number at all times (never colour alone); slider has an accessible name and `aria-valuetext` "33%"; native keyboard support (arrows, Home/End, Page Up/Down); touch target at least 44 px tall on phones; error text not colour-only.
- **Do not copy** the forage-quality slider's red-amber-green track (`_shared.js:211-218`).

## 9. Design calls settled (no Tim question)

1. Store `trample_pct` on the close `paddock_observations` row, not on `event_paddock_windows`.
2. One Trampled field per close card, copied to each closed land window, same as residual height; per-window edit in Edit paddock window.
3. Hidden for confinement and `no_pasture` windows, same as residual (OI-0256 Sk1). Advance strip stays without it.
4. Basis mass uses only the window's own pre-graze reading; otherwise skipped and reported.
5. Trample is its own positive line in Net Nutrient Flow and counts in Net.
6. 100 % of trampled N/P/K credited, as leftover hay.
7. Computed on read; nothing stored beyond the %.
8. Range 0–100, step 1.
9. Farm Assistant can write `trample_pct` through the generic table tools once the column is in the catalog; no new tool.

## 10. Product decisions for Tim (answered: all A, card t2823s11154)

**Q1. What should Trampled (%) start at on a close-out?**
- A. Blank, "not recorded", with the 33 % rule of thumb as a hint (recommended). Nothing is credited unless the farmer enters a value.
- B. Pre-filled with 33 %. Fast for farmers who follow the rule, but every close-out would credit trample even when nobody looked.
- C. Pre-filled with 0 %. Looks like "no trampling" and would be saved as 0.

**Q2. Trample % is a percent of what?**
- A. All the standing forage at entry, from ground level, using the pre-graze height (recommended). Matches "take a third, leave a third, trample a third".
- B. Only the forage above the target residual height (FOR-1 available forage). Smaller credit.
- C. The forage that disappeared between entry and exit height. Needs a measured exit height, which is often the pre-filled default.
- D. The pasture DM the herd ate (implied from demand). Always available, but ties trample to intake rather than to the forage present.
- Note: A–C need a pre-graze height on that stay; without one the stay is skipped and noted.

**Q3. Should trample change the pasture eaten (DMI) estimate?**
- A. No. Keep pasture eaten as it is; trample only adds N/P/K (recommended). Pasture eaten is implied from herd demand minus stored feed, so trample doesn't change what the animals ate.
- B. Yes. Treat trample as forage that disappeared but wasn't eaten, and lower pasture eaten where heights are used.

**Q4. Which N/P/K values when the pasture's forage type has none?**
- A. The app's existing cited hay-kind defaults by forage name (grass, legume, mixed), and the mixed values (N 1.84 %, P 0.29 %, K 1.74 % of DM) when the name gives no kind (recommended).
- B. One conservative value for every pasture: mixed, N 1.84 %, P 0.29 %, K 1.74 %.
- C. No credit unless the forage type has N/P/K filled in; prompt the farmer to add them in Settings.

**Q5. Is Trampled (%) required at close?**
- A. Optional, like residual height today (recommended).
- B. Required on grazing close-outs.

**Q6. Past close-outs?**
- A. Leave them blank; the farmer can add trample later in Edit paddock window (recommended).
- B. Fill past grazing close-outs with 33 %. Changes past fertility numbers without the farmer's input.
- C. Offer a one-time "set trample on past stays" tool.

## 11. Tests and Playwright evidence

- Unit: primitive (basis, strip area share, cover default 80, own-pre-graze only, each skip reason); NPK source order (forage type per nutrient → default); kg/t → % conversion; Locations, MAP-4 and MAP-3 totals with and without trample; blank vs 0.
- Entity: round trip of `trample_pct` with PostgREST string coercion; validation 0–100.
- Surfaces: each close sheet writes the value to every closed land window and not to confinement / no_pasture; Edit paddock window loads and saves it; editing residual height does not wipe trample (store update merges, `src/data/store.js:379`).
- Backup: export includes the column; older backup restores NULL; staged-column refusal.
- Connector: catalog lists the column; named reads return trample fields.
- Schema: held 81 hides writes; release turns them on.
- Suite in UTC and America/New_York.
- Playwright, desktop 1280 and phone 390: Close Event, Move wizard close, Sub-move close and Edit paddock window showing Trampled (%) blank, typed 33, slider moved; keyboard arrow change; out-of-range error with text and icon; Net Nutrient Flow popup with the Trampled Forage line; Locations note for a default. `@example.com` accounts only.

## 12. PR breakdown

1. **Migration 081 (held) + entity + schema gate:** column, `STAGED_COLUMNS[81]`, entity round trip, backup tests. Apply on Tim's card with verified backup.
2. **Close-out UI:** Trampled (%) number + slider on the post-graze card, edit surface, i18n, CSS in the observations slice.
3. **Calc + reports + connector reads:** `npk.trampleCredit`, `NPK-T`, Locations, MAP-4, MAP-3, map data report, connector catalog and named reads.
4. **Release PR:** ceiling 81, clear held; then Tim's go-live card for the `gtho-mcp` and `gtho-onboarding` redeploys.

PRs 2 and 3 could be one PR if small. Docs bundled into each code PR.

## 13. File overlap with stream 2 (playbook)

Stream 2 files (brief §2.2): `bots/guides/farm-assistant/*`, `scripts/bundle-farm-assistant-guide.mjs`, `src/features/connector/server/assistant-guide-bundle.js`, `src/features/connector/server/assistant-guide.js`, `bots/templates/gtho-farm-assistant/`, `bots/templates/README.md`, `bots/FARM_SETUP_GUIDE.md`, `DOCS_MAP.md`, `src/data/release-notes.js`.

| Trample file | Stream 2 touches it? | Verdict |
|---|---|---|
| `src/features/connector/server/named-reads.js`, `table-catalog.js`, `entity-fields.js` | no (stream 2 leaves `mcp.js` and `tools.js` unchanged and does not list these) | same folder, different files; low risk |
| `src/data/release-notes.js` | yes | **overlap**: both add What's new lines; merge one at a time and restack |
| `DOCS_MAP.md` | yes (PR B) | overlap only if trample adds a brief row there |
| `src/data/schema-release.js` | no file change, but stream 2 keeps ceiling 80 and guide `min_schema` 80 | see schema note |
| close sheets, observations, calcs, map, reports, entity, migration | no | none |

**gtho-mcp:** trample needs connector changes (column in the catalog, trample fields in two named reads), so it needs a `gtho-mcp` redeploy to reach assistants. The schema 81 release needs a `gtho-mcp` redeploy anyway. Playbook activation is also a `gtho-mcp` redeploy on a Tim card.

**Schema collision:** the guide bundle check fails if `min_schema` is above the ceiling or held; 80 stays valid at 81. But if 81 is applied and stamped while the deployed `gtho-mcp` still has ceiling 80, assistant writes fail with `schema_ahead`. So the 81 release and its redeploys must not land in the middle of the playbook activation.

**Sequencing suggestion:** build trample (held 81) in parallel with stream 2. Let the playbook PR merge and its `gtho-mcp` activation deploy first, with schema 80. Apply and release 81 after that, and fold the trample connector changes into that same `gtho-mcp` redeploy, so assistants get one redeploy, not two. If trample is ready first, hold its release until the playbook activation is done.

## 14. Risks

- **Missing pre-graze heights.** If farmers rarely record pre-graze height, many stays get no trample credit. Check how often closed grazing windows have their own pre-graze reading before build (read-only prod count).
- **Forage density missing.** No forage type or no `dm_kg_per_cm_per_ha` → skipped. Locations already falls back to 110 in one display (`src/features/locations/index.js:131`); trample should skip rather than assume.
- **Empty forage-type NPK.** The columns exist but nothing used them, and seeds leave them empty, so most credits will use defaults.
- **Pre-filled residual height** could mislead any basis that uses exit height; avoided by using entry standing forage.
- **Copied value across paddocks** in multi-paddock closes may not fit every paddock; editable per window afterwards.
- **Double counting perception:** farmers may think trample plus manure counts the same forage twice. Copy should say trampled forage is what was knocked down, not eaten.
- **Schema 81 vs playbook redeploy** (§13).
- **release-notes.js** conflict with stream 2.
- **Edit path wipe:** if the post-graze card's `getValues()` omits `tramplePct` on a surface, a merged update keeps the old value; if it sends null, it clears it. Test both.

## Docs

Docs: `/workspace/gtho-briefs/TRAMPLE_PERCENT_CLOSEOUT_SCOPE_2026-12-29.md` (this draft).
