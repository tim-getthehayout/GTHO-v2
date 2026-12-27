# Animals list: filtered batch weights (LOCKED)

**Status:** LOCKED (Sunday, Dec 27, 2026, ET). Ready for GTHO Build when its turn comes, queued alongside Certification Standards PR 2C, right after the Schema-78 release finishes. Not started.
**Source:** Tim Joseph, `t2735u` (Sunday, Dec 27, 2026, 2:16 AM ET), relayed by Orchestrator (`ask-mmh3ma`): "Actually that's a more flexible idea. We should remove it from the group card, and simply use what ever filter is active. That handles groups (if one is checked) as well as filters within a group"
**Baseline inspected (read-only):** `main` @ `2354c6c9cf72ab01c27d7abb9800e493fab054c8`, clone `/workspace/gtho-test/sha-2354c6c9cf72`. On this baseline `RELEASED_SCHEMA_VERSION = 76` and `HELD_SCHEMA_VERSIONS = [77, 78]` (`src/data/schema-release.js:33,237`). Connector `TOOL_VERSION = '16'` (`src/features/connector/server/config.js:21`).
**Branch & base:** `feat/animals-filtered-batch-weights`, cut from `main` **after** the Schema-78 release PR (`chore/release-schema-78`) has merged, so `RELEASED_SCHEMA_VERSION = 78` and the **Estimate unweaned weights** button is live on Animals. If the release has not merged when Build starts, Build waits; it does not stack on the release branch.
**Scope:** 100% client-only. No SQL, no migration, no `supabase/` change, no `src/calcs/` change, no connector/MCP change, no edge redeploy. `RELEASED_SCHEMA_VERSION`, `HELD_SCHEMA_VERSIONS` and `TOOL_VERSION` are not touched.
**Decisions for Tim:** none. Tim's words settle the behavior (one button, driven by the active filters, active animals only). Every remaining gap is filled by a Design ruling in §9 that follows an existing pattern.

---

## 1. What the code does today (verified on the baseline)

### 1.1 Animals screen layout, top to bottom (`renderAnimalsScreen`, `src/features/animals/index.js:100-127`)

Containers are appended in this order: `filterWrap` (`.agc-wrap`), `adgConfirm` (`adg-confirm`, only when `isUnweanedAdgReleased()`), `configRow`, `groupsCard`, `showingWrap`, `animalListWrap` (`data-testid="animals-list"`).

1. **Group filter tiles** (`animals-groups-filter`, `.animals-groups-filter-row`, horizontal scroll, no wrap): **All**, each live group card (`buildLiveGroupFilterCard`, lines 311-354), then **Culls (N)** when any culled animal exists.
   - Each live group card ends with an action row (lines 338-352, `stopPropagation` so its buttons do not toggle the tile): **Edit**, **Split** (only when the group is placed), **Weights** (line 344, no `data-testid`, opens `openGroupWeightsSheet(g, operationId)`), **Cull** (only when the group has living composites).
2. **Estimate unweaned weights** button (`animals-unweaned-adg-open`, `btn btn-outline btn-sm adg-hit`), in `.adg-open-row` directly below the group tiles, only when `isUnweanedAdgReleased()` (lines 410-419). Farm-wide; ignores filters.
3. Species chips, class chips, status chips (Open / Confirmed bred / Pregnancy Check), **Missing weight** chip, search box, actions row (Reset, Clear search, Assign newborn, Record birth, + Add animal).
4. `configRow`: Classes, Treatments, AI Sires.
5. `groupsCard`: "Groups" header, + Add group, archived groups.
6. `showingWrap`: the #532 line "Showing: <group names>" with **Clear**, only while a live group or Culls is selected (`renderShowingLine`, lines 1073-1097).
7. `animalListWrap`:
   - `animals-filtered-count` (PR #820, lines 899-914): `role="status"`, `aria-live="polite"`, plain text, **the first child of the list**. Tests `tests/unit/animals/animals-filtered-count.test.js` cases 1, 7 and 16 assert `list.firstElementChild` is the count, and case 14 asserts the count contains no button and no children.
   - **Show archived animals** checkbox (`animals-show-archived`), only when `isCertificationCaptureReleased()` (lines 925-940; true from schema 76).
   - Sort header: Tag / ID · Class · Group on the left, Weight on the right (lines 942-946). Sort state: `sortColumn` (`'tag'` default), `sortAsc`.
   - Rows, or `No animals match this filter`.

### 1.2 Filter cascade (`renderAnimalList`, lines 797-897)

`animalsAfterGroupsFilter` (lines 147-161) → species → class → Missing weight (lines 814-816) → status (lines 846-860) → search (lines 862-871) → sort (lines 883-897). The sorted `filtered` array is exactly what the rows render, in that order.

- **All / live groups:** `a.active !== false && (showArchivedAnimals || !isAnimalArchived(a))` (line 153). So the normal list is active animals only; archived animals appear only when **Show archived animals** is ticked.
- **Culls:** `a.active === false && (showArchivedAnimals || !isAnimalArchived(a))` (line 151). Every animal in the Culls view is non-active (sold, harvested, died, other: `EXIT_TYPES`, `src/features/animals/cull-sheet.js:7`, which set `active: false`).
- `isAnimalArchived(a)` is `a.archivedAt != null` once certification capture is released, otherwise always false (`src/features/cert/certification-helpers.js:160-163`).
- Search input calls only `renderAnimalList()` (line 605); weight-record changes re-render only the list (line 1125). So the new button's enabled state must be computed inside `renderAnimalList()`, like the count.

### 1.3 The existing batch weight sheet (`openGroupWeightsSheet(group, operationId)`, lines 2179-2259)

- Sheet DOM `#wt-sheet-wrap` (`.sheet-wrap`, `zIndex: '210'`) with panel `#wt-sheet-panel`, created on `document.body` once and reused. `Sheet` instance.
- Rows: current members of `group` (`animalGroupMemberships` with `groupId === group.id && !dateLeft`) whose animal is `active !== false && !isAnimalArchived(a)` (line 2197). Order is `getAll('animals')` storage order, **not** the list sort.
- Header: title **"Update group weights"** (hardcoded, line 2203); subtitle `${group.name} · ${groupAnimals.length} animals` (line 2205, record count, always plural).
- **Weigh date** input (`type="date"`, default `getLocalTodayStr()`, no `max`). Hint `manualEntry.groupWeightsHint`: "Enter per-head weights. Composite records store the full lot total. Leave blank to keep the current weight."
- Each row: `animalDisplayName(a)`; `sex · class` plus `manualEntry.groupWeightComposite` ("{heads} head · per-head weight") for composites; "Current: <per-head weight>" via `formatMeasure(perHeadKg, 'weight', { unitSystem })` or "—"; number input `data-testid="group-weight-<animalId>"`, placeholder "New wt/head", `step="any"`, width 90px.
- **Commit all changes**: `recordedAt = localFormTimestamp(dateInput.value, '12:00')`; blank inputs skipped; entered value must be `> 0` else `validation.weightRequired`; composite heads must be `> 0` else `animal.bulkHeadCountRequired`; imperial input converted with `convert(v, 'weight', 'toMetric')`; stored `weightKg = perHeadKg * heads`; `source: 'group_update'`; validated before any write. If any record: `runDurableWrite([operationId, 'group-weights', uuid, 1], …)` adds all records, then `maybeSplitForGroup(group.id, getLocalTodayStr())` (today, not the weigh date; OI-0137). Any error shows in `.auth-error` and nothing is written (durable write rolls back). Sheet closes on success or when nothing was entered. **Cancel** closes without writing.
- With zero rows the sheet still opens, showing only the header, date, hint and buttons.
- Only caller: the group card **Weights** button (line 344).

### 1.4 Permissions and roles

There is no client-side read-only or viewer gating on the Animals screen. Farm roles are owner, admin, team_member and bot (`src/features/settings/member-management.js`); no role hides write buttons in the UI. The group **Weights** button and **Estimate unweaned weights** are shown to every member who can open Animals. There is no archived-operation write lock in the client. The new button follows the same rule: no new permission check.

### 1.5 References to the group card **Weights** button

| File | Reference | Needed change |
|---|---|---|
| `src/features/animals/index.js:344` | the button | remove |
| `tests/unit/manual-group-weights.test.js:23` | `button(mount, 'Weights').click()` opens the sheet | open through the new button instead (with the fixture group selected, or with All) |
| `tests/unit/animals/animals-multi-filters.test.js:154-158` | expects tile buttons to contain `'Weights'` | expect `'Weights'` to be absent; keep Edit |
| `tests/unit/animals/animals-group-filter-cue-532.test.js:172` | title "Edit, Split, Weights and Cull buttons inside a tile do not toggle it"; loops all tile buttons | title becomes "Edit, Split and Cull buttons inside a tile do not toggle it"; body unchanged |

No Playwright spec, CSS rule, i18n key or accessibility label names the group card **Weights** button. `openGroupWeightsSheet` has no other caller.

---

## 2. Behavioral contract

### 2.1 Remove the group card Weights button

- Delete line 344. The tile action row keeps **Edit**, **Split** (placed groups) and **Cull** (groups with living composites), same classes, same order, same `stopPropagation`.
- Keep `openGroupWeightsSheet`, generalized per §2.4. Do not delete the sheet.

### 2.2 The new button

- **Label:** `Batch weights` (i18n `animal.batchWeights`). Not schema-gated: it shows whether or not 078 is released.
- **Element:** `<button type="button" class="btn btn-outline btn-sm">`, `data-testid="animals-batch-weights-open"`.
- **Placement:** inside `animalListWrap`, in its own row `<div class="animals-batch-weights-row" data-testid="animals-batch-weights-row">` inserted **directly after** `animals-filtered-count` and **before** the Show archived animals checkbox (when present) and the sort header. The button is left-aligned in that row.
  - Why here: it sits with the list it acts on, directly under the count of matching animals, it refreshes on search typing and weight changes because it lives in `renderAnimalList()`, and it leaves `animals-filtered-count` as the list's first child with no children, so the PR #820 tests stay unchanged.
  - It is **not** placed in the Estimate unweaned weights row, the filter actions row, the Showing line, or the count element.
- **Row CSS** (`src/styles/main.css`): `.animals-batch-weights-row { display: flex; justify-content: flex-start; margin: 0 0 6px; }`; the button `white-space: nowrap`. At `max-width: 899px` the button gets `min-width: 44px; min-height: 44px` (same as `.adg-hit`). No other CSS change.
- **Enabled state** (recomputed on every `renderAnimalList()`): enabled when at least one **eligible** animal (§2.3) is in the current `filtered` list; otherwise `disabled = true`.
- **Accessible name:**
  - enabled, n = 1: `Batch weights for 1 active animal` (`animal.batchWeightsForOne`)
  - enabled, n > 1: `Batch weights for {count} active animals` (`animal.batchWeightsForMany`)
  - disabled: `Batch weights, no active animals match these filters` (`animal.batchWeightsNone`), also set as `title`.
  - The visible label "Batch weights" is contained in every accessible name.
- **Disabled, not hidden,** so the layout does not jump when filters change. A disabled button does not open the sheet. Status is never shown by color alone: the native disabled state plus the accessible name/title carry it.
- Click (enabled): snapshot the eligible animals **in the current list order** and open the sheet (§2.4). Later filter, sort or data changes behind the open sheet do not change its rows.

### 2.3 Eligible animals

An animal in the current sorted `filtered` array is eligible when **both**:
1. `a.active !== false` (Tim: active animals), and
2. `!isAnimalArchived(a)` (same exclusion the existing group weights sheet applies, line 2197).

Consequences:
- **All, live groups, species, class, status, Missing weight, search:** every listed animal is active, so eligible = listed animals minus archived ones shown through **Show archived animals**.
- **Culls** (alone or with any other filter): every listed animal is non-active, so eligible = 0 and the button is disabled.
- **Zero matches** (for example a search with no hits): eligible = 0, button disabled; the count and "No animals match this filter" stay as today.
- Composite lots (`isBulk === true`) are eligible like individuals and keep the per-head entry and lot-total storage of the existing sheet.
- Animals with no current group are eligible when listed.

### 2.4 The sheet opened from the new button

Generalize `openGroupWeightsSheet` to accept the snapshot, for example `openGroupWeightsSheet({ animals, subtitle, splitGroupIds }, operationId)` or a sibling function that shares the same body. Keep the same sheet DOM (`#wt-sheet-wrap`, `#wt-sheet-panel`), the same rows, inputs (`data-testid="group-weight-<animalId>"`), date field, hint, validation, unit conversion, `source: 'group_update'`, durable-write key prefix `'group-weights'`, rollback, **Commit all changes** and **Cancel**.

Changes from today:
1. **Rows** are the snapshot animals, in the snapshot order (the list's current sort and direction). No re-filter or re-sort inside the sheet.
2. **Title:** `Update weights` (`animal.batchWeightsTitle`). "Update group weights" is no longer accurate for species, class, search or multi-group selections.
3. **Subtitle** (`data-testid="animals-batch-weights-subtitle"`), with n = number of rows:
   - **Exactly one live group checked**, Culls off, and **no** species, class, status, Missing weight or search filter: `{group name} · {n} animals` (`animal.batchWeightsNamedMany`), or `{group name} · 1 animal` (`animal.batchWeightsNamedOne`). This matches today's "{group} · N animals".
   - **Two or more live groups checked**, Culls off, and no other narrowing filter: `{names} · {n} animals` / `{names} · 1 animal`, where `{names}` is the checked live group names joined with `", "` in group-tile order (the same order and join as the #532 Showing line, line 1078).
   - **No narrowing filter at all** (All, no species/class/status/Missing weight/search): `All active animals · {n} animals` / `All active animals · 1 animal` (`animal.batchWeightsAllMany` / `animal.batchWeightsAllOne`).
   - **Every other case** (any species, class, status, Missing weight or search filter, with or without groups): `Filtered animals · {n} animals` / `Filtered animals · 1 animal` (`animal.batchWeightsFilteredMany` / `animal.batchWeightsFilteredOne`).
   - **Show archived animals** is not a narrowing filter (same as PR #820 `narrowingFilterActive`, lines 750-757). n counts rows, not head, as today.
   - Subtitle wraps normally (`white-space: normal`, `overflow-wrap: break-word`); long group names never widen the sheet.
4. **Window split on save:** inside the same durable write, after all records are added, call `maybeSplitForGroup(groupId, getLocalTodayStr())` once for each distinct group that has a current membership (`!dateLeft`) of an animal that **received a new weight in this save**. Collect groups the same way the ADG save does (`src/features/animals/unweaned-adg-sheet.js:556-564`), covering animals in more than one active group (as the single-animal sheet does, `src/features/health/weight.js:113-121`). Animals with no current group cause no split. Today is used, never the weigh date (OI-0137).
   - For one checked group this gives the same result as today, except that a group whose listed animals all kept blank inputs is no longer split, which changes nothing visible because no weight changed.

### 2.5 Unchanged behavior

- Imperial: entered lb per head → kg; metric: kg as entered. "Current" uses `formatMeasure`.
- Weigh date defaults to local today; empty or invalid date → `manualEntry.invalidDate`, nothing written.
- Blank inputs skipped; all blank → no write, sheet closes. Cancel → no write.
- Any invalid row, invalid date, or failed durable persistence → no record, no queue entry, no window split; message in `.auth-error`.
- Build DOM only with `el()`/text nodes; no `innerHTML` (none exists in `src/features/animals/index.js` today).
- Per-animal **⚖ Weight** row button, Estimate unweaned weights, filtered count, Showing line, filters and sort are unchanged.

---

## 3. Edge cases (all locked)

| # | Case | Result |
|---|---|---|
| E1 | All, no filters | Button enabled if any active, non-archived animal exists. Subtitle `All active animals · n animals`. Rows in current sort order. |
| E2 | One group checked | Rows = that group's listed active, non-archived animals, in list order. Subtitle `{group} · n animals`. Same animals as the old group button, possibly in a different order (list sort instead of storage order). |
| E3 | One group + species/class/status/Missing weight/search | Rows = listed animals matching all filters. Subtitle `Filtered animals · n animals`. |
| E4 | Two or more groups checked, no other filter | Rows = union of those groups' listed animals (multi-select OR), list order. Subtitle `{A}, {B} · n animals`. Save splits each affected group once. |
| E5 | Species, class, status, Missing weight or search only | Subtitle `Filtered animals · n animals`. |
| E6 | Search typed | Button state and accessible count update on each input (list-only re-render). |
| E7 | Sort changed (column or direction) | Sheet rows follow the new order. |
| E8 | Culls selected | Button disabled, accessible name `Batch weights, no active animals match these filters`. |
| E9 | Zero matches | Button disabled, same accessible name; count shows "Showing 0 of …"; empty message stays. |
| E10 | Show archived animals ticked | Archived animals listed are not in the sheet. If only archived animals are listed, button disabled. |
| E11 | Listed animals include ungrouped animals | Included; saving their weights splits nothing for them. |
| E12 | Composite lot in selection | Row shows "{heads} head · per-head weight"; stored `weightKg = perHeadKg × heads`; heads must be > 0. |
| E13 | Schema 078 still held (Estimate button absent) | Batch weights button still shows in its list row. |
| E14 | Weight saved while Missing weight filter is on | List re-renders; button state follows the new filtered list. |
| E15 | Filters changed while sheet is open (sync from another device) | Open sheet keeps its snapshot rows and subtitle. |

---

## 4. Files to touch

| File | Change |
|---|---|
| `src/features/animals/index.js` | Remove group card **Weights** button (line 344). Add the batch weights row and button in `renderAnimalList()` after the count. Compute eligible animals from sorted `filtered`. Generalize the sheet (§2.4): snapshot rows, title, subtitle, multi-group split. |
| `src/i18n/locales/en.json` | Add under `animal`: `batchWeights`, `batchWeightsForOne`, `batchWeightsForMany`, `batchWeightsNone`, `batchWeightsTitle`, `batchWeightsNamedOne`, `batchWeightsNamedMany`, `batchWeightsAllOne`, `batchWeightsAllMany`, `batchWeightsFilteredOne`, `batchWeightsFilteredMany` with the exact English in §2. Existing `manualEntry.groupWeightsHint`, `groupWeightPlaceholder`, `groupWeightComposite` unchanged. |
| `src/styles/main.css` | `.animals-batch-weights-row` and the ≤899px 44px target only. |
| `tests/unit/manual-group-weights.test.js` | Open the sheet through `animals-batch-weights-open`; all existing save/rollback assertions unchanged. |
| `tests/unit/animals/animals-multi-filters.test.js` | Tile buttons no longer contain `Weights`. |
| `tests/unit/animals/animals-group-filter-cue-532.test.js` | Test title only. |
| `tests/unit/animals/animals-filtered-batch-weights.test.js` (new) | §5 matrix. |
| `session_briefs/ANIMALS_FILTERED_BATCH_WEIGHTS_2026-12-27.md` | Copy of this brief. |
| `PROJECT_CHANGELOG.md` | One row. |
| `src/data/release-notes.js` | One farmer-facing highlight (§7). |

Not touched: `supabase/`, `src/calcs/`, `src/data/schema-release.js`, connector/MCP, edge functions, `tests/unit/animals/animals-filtered-count.test.js` (must pass unchanged).

---

## 5. Unit test matrix

Run the full box suite (`/workspace/gtho-test/run-pr.sh`) in `TZ=UTC` and `TZ=America/New_York`; the sheet's default date and Missing weight use `getLocalTodayStr()`.

New file `tests/unit/animals/animals-filtered-batch-weights.test.js`:
1. No live group card contains a button labeled `Weights`; tile buttons are Edit, Split (placed), Cull (composites) only.
2. `animals-batch-weights-open` exists once, label `Batch weights`, inside `animals-list`; `animals-filtered-count` is still `list.firstElementChild`; the button row is the count's `nextElementSibling`; the count still has no children.
3. Button is present when 078 is held and when released; Estimate unweaned weights unchanged.
4. All, no filters: enabled; sheet title `Update weights`; subtitle `All active animals · n animals`.
5. One group checked: rows equal that group's active, non-archived members; subtitle `{group} · n animals`.
6. One group + species, and one group + search: subtitle `Filtered animals · n animals`; rows equal rendered rows.
7. Two groups checked: rows are the union; subtitle `{A}, {B} · n animals` in tile order.
8. Species only, class only, status only, Missing weight only, search only: rows equal rendered rows; subtitle `Filtered animals · n animals`.
9. Sort by Tag descending, Class, Group, Weight ascending/descending: sheet row order equals rendered row order.
10. One eligible animal: subtitle ends `· 1 animal`; accessible name `Batch weights for 1 active animal`.
11. Culls selected (alone and with species): button disabled; accessible name and title `Batch weights, no active animals match these filters`; click does not open `#wt-sheet-panel`.
12. Search with zero matches: button disabled.
13. Show archived animals ticked with an archived active animal: listed but absent from sheet; only archived listed → disabled.
14. Search input toggles enabled/disabled without a full screen rebuild.
15. Snapshot: change sort/filter after opening; sheet rows unchanged.
16. Save metric and imperial: `source: 'group_update'`, `recordedAt` = weigh date `T12:00:00`, imperial converted, composite stored as lot total (same expectations as `manual-group-weights.test.js`).
17. Save across two groups splits each affected group's current window once; an ungrouped saved animal splits nothing; a blank-input animal's group is not split; split uses today when the weigh date is earlier.
18. Invalid later row, invalid date, all blank, Cancel, failed durable persistence: no record, queue entry or window split (same as existing tests).
19. Ungrouped and composite animals included.
20. No `innerHTML` added (`rg innerHTML src/features/animals/index.js` empty).
21. Existing `animals-filtered-count.test.js`, `animals-group-filter-cue-532.test.js`, `animals-multi-filters.test.js`, `manual-group-weights.test.js`, `unweaned-adg-078-*` pass (with only the edits in §4).

---

## 6. Playwright evidence (in the PR)

Folder such as `/workspace/gtho-evidence/animals-filtered-batch-weights/`. Viewports **390×844** and **1280×800**, each in **light** and **dark** (8 combinations), schema 078 released so Estimate unweaned weights is visible:

1. All, no filters: group cards without **Weights**; Estimate unweaned weights; count; **Batch weights** under the count.
2. One group checked, sheet open: subtitle `{group} · n animals`.
3. Two groups checked, sheet open.
4. One group + search or species, sheet open: subtitle `Filtered animals · n animals`.
5. Culls selected: button disabled.
6. Search with zero matches: button disabled, empty message.
7. Longest count text (composite head/records filtered wording) at 390px with the button below it.
8. Sheet with a composite row at 390px, imperial and metric.

`measurements.json` records the commit SHA, `consoleErrors: []`, `pageErrors: []`, `maxHorizontalOverflowPx: 0`, the button's bounding box (height ≥ 44 at 390px), no overlap between the button, the count, the Estimate unweaned weights button and the sort header, the sheet panel width ≤ viewport width, and `innerHTML` not used. Status is not conveyed by color alone.

---

## 7. Docs

PR body `## Docs` block: `session_briefs/ANIMALS_FILTERED_BATCH_WEIGHTS_2026-12-27.md`. The PR adds that copy of this brief, one `PROJECT_CHANGELOG.md` row (client UI, i18n and tests only; no SQL, no migration, no schema or connector change), and one farmer-facing highlight in `src/data/release-notes.js`, for example: "On Animals, Batch weights now opens a weight sheet for the active animals that match your current filters, whether that is one group, several groups, or a search. The Weights button on each group card is gone."

---

## 8. Non-goals

- No change to the per-animal **⚖ Weight** sheet, Estimate unweaned weights, past-event weight refresh, filtered count wording, filters, sort, or the Showing line.
- No checkbox selection of individual animals.
- No weighing of culled or archived animals.
- No change to weight record shape, `source` values, sync, DB, migrations, connector or MCP.
- No new permission or role gating.
- No change to group card Edit, Split or Cull.

---

## 9. Design rulings that fill gaps (no Tim decision needed)

| Topic | Ruling | Basis |
|---|---|---|
| Button label | `Batch weights` | Short at 390px; distinct from the row `⚖ Weight` button. |
| Placement | Own left-aligned row directly under `animals-filtered-count`, inside the list | "On the Animals list itself", next to the count; refreshes with search; keeps PR #820 first-child tests intact; clear of the Estimate button. |
| Zero eligible | Button visible but disabled, with explanatory accessible name and title | Layout stays stable; reason is available to assistive tech and on hover; not color-only. |
| Culls view | Disabled (all listed animals non-active) | Tim: active animals. |
| Archived animals shown via Show archived animals | Excluded from the sheet | Existing group weights sheet excludes archived (line 2197). |
| Sheet title | `Update weights` | Selection is not always a group. |
| Subtitle | Group name(s) when only group tiles narrow; `All active animals` when nothing narrows; otherwise `Filtered animals`; always with row count | Names the selection Tim described; record count as today. |
| Row order | Current list sort and direction, snapshot at open | Tim: respecting current sort/filter. |
| Window split | Each distinct current group of animals that got a new weight, once, today | ADG save and single-animal sheet precedent; OI-0137. |
| Permissions | No gating, same as existing Weights and Estimate buttons | No client role gating exists (§1.4). |
| Schema gate | None | Group weights was never gated; only Estimate unweaned weights is. |
