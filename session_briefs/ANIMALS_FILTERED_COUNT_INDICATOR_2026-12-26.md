# Animals list: filtered count indicator

**Status:** LOCKED (ready for build; queued after Certification Standards PR 2B). Design, Saturday Dec 26, 2026, about 7:15 PM ET (Orchestrator `ask-3imvbd` on Tim `t2723u`).
**Source:** Tim `t2723u` (Sat Dec 26, 2026, 7:00 PM ET), relayed by Orchestrator (`ask-3imvbd`): "also a minor UI tweak. In animals there should be an indicator of how many animals are showin g in the list based on the currently selected filter(s)"
**Inspected:** box clone `/workspace/gtho-test/sha-61baa18afaa0`, HEAD `61baa18afaa0222bfe317af6073964e970046f8a` (`main` after PR #818; `RELEASED_SCHEMA_VERSION = 76`, `src/data/schema-release.js:31`).
**Branch:** `feat/animals-filtered-count-indicator`, cut from `main` after PR 2B (`feat/cert-standards-pr2b-seasons-supplements-attachments`) merges. PR 2B is not touched.
**Scope:** 100% client-only. No SQL, no migration, no `supabase/` change, no `src/calcs/` change, no edge redeploy. `RELEASED_SCHEMA_VERSION` stays 76, `HELD_SCHEMA_VERSIONS` stays `[]`, `TOOL_VERSION` stays `'16'`.
**Decisions for Tim:** none. The request is clear and the copy follows patterns already in the app.

## 1. What the Animals screen does today (verified in code)

The Animals screen is `renderAnimalsScreen` in `src/features/animals/index.js:100`. Top to bottom:

1. `filterWrap` (`.agc-wrap`, sticky, line 115): group tiles (All, live groups, Culls), species chips, class chips, status chips (Open / Confirmed bred / Pregnancy Check), Missing weight chip, search box, then the actions row (Reset, Clear search, Assign newborn, Record birth, + Add animal).
2. `configRow` (Classes, Treatments, AI Sires).
3. `groupsCard` (Groups header, archived groups).
4. `showingWrap` (`data-testid="animals-showing-wrap"`, line 118): the #532 line `Showing: <group names>` with **Clear**, shown only while a live group or Culls is selected (`renderShowingLine`, lines 982-1004). It names the group filter; it shows **no count**.
5. `animalListWrap` (`data-testid="animals-list"`, line 119): optional **Show archived animals** checkbox (only when certification capture is released, lines 834-851), the sort header (Tag / ID, Class, Group, Weight), then the rows, or `No animals match this filter` when nothing matches.

No count of the listed animals exists anywhere on the screen. The group tiles show `N head` per group (`liveGroupCardStats`, lines 233-272, text at line 329), and the Culls tile shows `Culls (N)` as a record count (line 352, line 394).

**Filters that narrow the list** (cascade in `renderAnimalList`, lines 726-798):

| Filter | State | Where applied |
|---|---|---|
| Live groups (multi-select OR) | `selectedGroupIds` | `animalsAfterGroupsFilter` lines 140-154 |
| Culls (exclusive with All and groups) | `cullsSelected` | same, line 144 |
| Species (multi-select OR) | `selectedSpecies` | `animalsAfterSpeciesFilter` lines 156-163 |
| Class (multi-select OR) | `selectedClassIds` | `animalsAfterClassFilter` lines 165-168 |
| Missing weight | `missingWeightFilter` | lines 754-756 |
| Status (Open / Confirmed bred / Pregnancy Check) | `selectedStatuses` | lines 772-787 |
| Search (tag, EID, name, class name) | `searchQuery` | lines 789-798 |
| Show archived animals | `showArchivedAnimals` | inside `animalsAfterGroupsFilter` |

There is no disqualified filter on the list; disqualification is only a badge on a row.

**Important for the build:** typing in search calls **only** `renderAnimalList()` (line 588), and weight-record and BCS changes re-render only the list (lines 1034-1035). The Missing weight filter depends on weight records, so the count must be rendered inside `renderAnimalList()`, not in `renderShowingLine()`.

**Bulk lots:** a composite lot is one animal record with `isBulk === true` and `bulkHeadCount` (`src/entities/animal.js:42`, `:125`; DB `is_bulk`, `bulk_head_count`). There is no `is_bulk_lot` / `lot_head_count` field. `animalHeadCount(animal)` (`src/calcs/primitives/animal-days.js:34`, re-exported by `src/calcs/window-helpers.js`, already imported at `index.js:35`) returns 1 for an individual and `bulkHeadCount` (floored, 0 if missing or <= 0) for a composite. A composite row already shows `N head` (line 892) and `Group composite` (line 902). Group tiles already count head with `animalHeadCount`.

**Field Mode:** the Field Mode Animals tile navigates to `#/animals` (`src/features/field-mode/index.js:200`), so it is the same screen. One change covers both.

## 2. Design

### 2.1 Placement

- Add one text line, `data-testid="animals-filtered-count"`, as the **first child of `animalListWrap`** (`animals-list`), above the Show archived animals checkbox (when present) and above the sort header.
- It sits directly under `showingWrap`, so when the #532 `Showing: <group names>` line is visible the count is on the next line below it. Do not merge the two lines and do not change the #532 line or its Clear button (its tests check its position and text).
- Render it inside `renderAnimalList()`, before the `if (!filtered.length)` early return (line 857), so it also shows when nothing matches.
- Always visible, including with no filter.

### 2.2 What is counted

- **Shown set** = `filtered` exactly as `renderAnimalList` builds it after the full cascade (groups/Culls, species, class, missing weight, status, search). Count the same array that is rendered, so the indicator can never disagree with the rows.
- **Total set** = the view pool for the current All vs Culls choice, with the current Show archived animals setting and no other filter:
  - All or live groups selected: `getAll('animals')` with `active !== false` and (`showArchivedAnimals || !isAnimalArchived(a)`).
  - Culls selected: `getAll('animals')` with `active === false` and (`showArchivedAnimals || !isAnimalArchived(a)`).
  - This is the same rule as `viewPoolForMissingWeight()` (lines 172-175); reuse it.
- **Records** = number of rows (animal records) in the set.
- **Head** = sum of `animalHeadCount(a)` over the set.
- **Bulk mode** = the **total set** contains at least one record with `isBulk === true`. Use the total set, not the shown set, so the wording does not switch between "animals" and "head" as filters change.
- **Narrowing filter active** = any of: `selectedGroupIds.size > 0`, `selectedSpecies.size > 0`, `selectedClassIds.size > 0`, `selectedStatuses.size > 0`, `missingWeightFilter`, `searchQuery !== ''`. Culls alone and Show archived animals alone change the view pool, so they are **not** narrowing filters; with only those on, the line shows the plain total.

### 2.3 Copy (English, `src/i18n/locales/en.json`, under `animal`)

No bulk lot in the total set:

| Case | Text | Key |
|---|---|---|
| No narrowing filter, total 0 | `0 animals` | `animal.listCountMany` |
| No narrowing filter, total 1 | `1 animal` | `animal.listCountOne` |
| No narrowing filter, total N > 1 | `{total} animals` | `animal.listCountMany` |
| Narrowing filter active, any shown count (including 0 and 1) | `Showing {shown} of {total} animals` | `animal.listCountFiltered` |

Bulk lot in the total set:

| Case | Text | Key |
|---|---|---|
| No narrowing filter, 1 record | `{head} head (1 record)` | `animal.listCountHeadOneRecord` |
| No narrowing filter, records != 1 (including 0) | `{head} head ({records} records)` | `animal.listCountHeadRecords` |
| Narrowing filter active, shown records 1 | `Showing {shownHead} head (1 record) of {totalHead} head ({totalRecords} records)` | `animal.listCountHeadFilteredOneRecord` |
| Narrowing filter active, shown records != 1 (including 0) | `Showing {shownHead} head ({shownRecords} records) of {totalHead} head ({totalRecords} records)` | `animal.listCountHeadFilteredRecords` |

Rules:
- "Showing {x} of {y}" matches the existing `dev.logsCount` "Showing {count} of {total} rows" pattern. "head" matches the group tiles and composite rows, and "head" is never pluralized (existing copy: `{count} head`).
- The "of {total}" form is used whenever a narrowing filter is active, even if shown equals total, so the wording tells the user a filter is on.
- Zero matches: `Showing 0 of 161 animals`, or `Showing 0 head (0 records) of 161 head (50 records)`. The existing `No animals match this filter` empty message stays below.
- The filtered form always ends in "animals" (or "records"), whatever the numbers, so there are no extra singular variants.
- Numbers are plain integers, as elsewhere on the screen.
- Examples: `161 animals`; `Showing 42 of 161 animals`; `173 head (161 records)`; `Showing 42 head (18 records) of 173 head (161 records)`.

### 2.4 Accessibility

- The count element has `role="status"` (implies `aria-live="polite"`) and `aria-live="polite"`, so screen readers announce the new count when a filter or search changes. `role="status"` matches the #532 line.
- Plain text only. The indicator never relies on color, and it is not a button.
- Search typing re-renders the list on every keystroke. To avoid repeated announcements, update the text only when it changed (set `textContent` only if different), and keep the same element node across list renders if practical; otherwise replace it with identical attributes.
- Do not move keyboard focus when the count updates.

### 2.5 Styling (desktop 1280x800 and mobile 390x844, light and dark)

- `font-size: 13px`, `color: var(--text2)`, `margin: 0 0 6px`, normal weight. Theme tokens only, so light and dark both work.
- Allow wrapping (`white-space: normal`, ;the longest bulk filtered text must wrap onto a second line at 390px rather than overflow.
- `max-width: 100%`; no horizontal scroll. `maxHorizontalOverflowPx` must be 0.
- Add a class `animals-filtered-count` in `src/styles/main.css` only if inline styles are not enough; either is acceptable, matching the surrounding inline-style pattern.

## 3. Touched files

- `src/features/animals/index.js`: render the count at the top of `renderAnimalList()`; small local helpers for records/head of a set and for choosing the key. Reuse `animalHeadCount` and `viewPoolForMissingWeight`. No change to filter logic, sorting, the #532 line, or search behavior.
- `src/i18n/locales/en.json`: the seven `animal.listCount*` keys in §2.3.
- `src/styles/main.css`: only if a class is added.
- `tests/unit/animals/animals-filtered-count.test.js` (new).
- Docs: `session_briefs/ANIMALS_FILTERED_COUNT_INDICATOR_2026-12-26.md` (copy of this brief), `PROJECT_CHANGELOG.md`, `src/data/release-notes.js`.

Not touched: `supabase/`, `src/calcs/`, `src/features/connector/`, `src/data/schema-release.js`, Field Mode files, PR 2B files.

## 4. Tests and evidence

**Unit (vitest, jsdom), new `tests/unit/animals/animals-filtered-count.test.js`:**
1. No filter, individuals only: `161 animals` (fixture count), element is the first child of `animals-list`.
2. Total 1: `1 animal`. Total 0 (empty farm): `0 animals`.
3. Group tile selected: `Showing {n} of {total} animals`, n = rows rendered.
4. Species, class, status (Open, Confirmed bred, Pregnancy Check) and Missing weight each narrow the count to the rendered rows.
5. Search: typing updates the count without a full `renderAll` (search calls only `renderAnimalList`); clearing search with Clear search restores the plain total.
6. Combined filters (group + species + search) count the final cascade.
7. Zero matches: `Showing 0 of {total} animals`, and `No animals match this filter` still shows.
8. Culls alone: plain `{n} animals` for the culled pool; Culls + species: `Showing x of y animals` with y = culled pool.
9. Show archived animals toggled on (certification released): totals include archived animals; not treated as a narrowing filter.
10. Reset restores the plain total (Reset does not clear search, so with search text still present the filtered form stays, matching the rows).
11. Bulk: total set with one composite: `{head} head ({records} records)`; filtered bulk: `Showing {shownHead} head ({shownRecords} records) of {totalHead} head ({totalRecords} records)`; filtered to exactly one composite record uses `(1 record)`; filtered to zero uses `Showing 0 head (0 records) of ...`.
12. Bulk mode is decided by the total set: filtering to individuals only while a composite exists in the pool still uses the head/records wording.
13. Composite with missing or 0 `bulkHeadCount` adds 0 head (same as `animalHeadCount`).
14. Attributes: `role="status"`, `aria-live="polite"`, `data-testid="animals-filtered-count"`.
15. Weight record added while Missing weight is on updates the count (weight subscription re-renders only the list).
16. Existing #532 tests (`tests/unit/animals/animals-group-filter-cue-532.test.js`) still pass unchanged.

**Playwright (evidence in the PR, folder such as `/workspace/gtho-evidence/animals-filtered-count/`):** screenshots at **1280x800** and **390x844**, each in **light** and **dark**:
1. Unfiltered list (individuals only).
2. Filtered list (for example one group + one species, or a search).
3. Zero matches from a search.
4. Unfiltered and filtered with at least one composite lot (head/records wording), including the longest text at 390px.
Record `consoleErrors: []`, `pageErrors: []`, `maxHorizontalOverflowPx: 0`, and the commit SHA in a measurements file.

**Suite:** full box suite in `TZ=UTC` and `TZ=America/New_York` (the count uses `getLocalTodayStr()` through the Missing weight filter).

## 5. Docs

PR body `## Docs` block: `session_briefs/ANIMALS_FILTERED_COUNT_INDICATOR_2026-12-26.md`. The PR adds that copy of this brief, one `PROJECT_CHANGELOG.md` row (client UI, i18n and tests only; no SQL, no migration; `RELEASED_SCHEMA_VERSION` stays 76), and one farmer-facing highlight in `src/data/release-notes.js`, for example: "The Animals list now shows how many animals match your filters, and shows head and records when you keep animals in composite lots."

## 6. Decisions locked by Design

- Placement above the sort header inside the list, under the #532 Showing line, so search and weight updates refresh it.
- Plain total when no narrowing filter is on; `Showing x of y` when one is on.
- Head and records wording only when the current view pool has a composite lot, using `animalHeadCount`.
- No Tim card needed.
