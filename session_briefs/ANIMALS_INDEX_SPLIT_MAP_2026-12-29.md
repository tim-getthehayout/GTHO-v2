# Animals `index.js` split map

**Status LOCKED — Ready for build — Design — Dec 29 2026 — base fdb4e14b — revised for a two-PR split**

**Start PR 1 after MCP gaps PR merges.** Start PR 2 only after PR 1 is reviewed and merged. Before each PR, rebase onto whatever `main` is then and re-verify this inventory, including line ranges, exports, importers, mocks, and source-reading tests.

- Base analyzed: `fdb4e14b8cb1fb1dd4812105d1c3dc4fc9ea9205`.
- `src/features/animals/index.js`: **3,742 lines** confirmed (`wc -l`).
- Owner: GTHO Build implements; this document is Design's map only.
- Ship as **two separate PRs**, each with its own review and the same gates. Hold all other Animals work while this split is in flight, from the start of PR 1 until PR 2 merges. CSS split comes afterward.
- Tim's verbatim-move rule is hard for PR 1. The limit of about 500 lines is approximate. Only PR 2 may make the broader mechanical binding changes listed in §3.
- Client-only, behavior-preserving refactor. No feature, logic, UI, data, migration, or edge-function changes. Do not rename existing functions, exports, CSS selectors, or i18n keys.
- Each PR body: `## Docs` linking to this brief (preferred repo path `session_briefs/ANIMALS_INDEX_SPLIT_MAP_2026-12-29.md`), naming PR 1 or PR 2.

## 1. Decisions at a glance

1. **PR 1 — verbatim module split.** Extract 12 modules. Every moved line is byte-for-byte identical except import/export lines and the single documented `animalSheet` assignment at base line 2577. Leave `index.js` as a thin entry with exactly the current five public exports.
2. In PR 1, `renderAnimalsScreen` (104–1339, 1,236 lines) moves whole to `screen/animals-screen.js`, and `openAnimalSheet` (2575–3326, 752 lines) moves whole to `forms/animal-sheet.js`. These are documented temporary exceptions to the 500-line limit.
3. PR 1 keeps 14 of the 15 module-level `let` variables with the only functions that use them, avoiding unnecessary rewrites. Only `animalSheet`, which is shared across several modules, starts in `state/animals-state.js`.
4. **PR 2 — mechanical section split.** Split the two large functions by adding 10 section modules, reaching 22 modules in total. Move the 12 shared screen variables into `state/animals-state.js`. Only the binding changes in §3 are allowed. Per-visit and per-form state remains local to each call.
5. Build adds one Vitest dependency test in PR 1 and updates it in PR 2. No new packages.

Design checked both layouts with scratch prototypes outside the repository. Both passed lint, had no cycles among the new modules, and passed the same 414/414 tests in UTC across the 42 existing test files that directly import or mock the entry. The PR 2 prototype used a fully centralized state module; the plan now leaves `groupSheet` and `classSheet` in their exclusive owner modules, which saves two further rewrites. Build still implements both PRs and runs the full gates.

## 2. Inventory

### 2.1 Top-level declarations

Lines 3–74 contain 49 import declarations from existing modules. There are 18 top-level functions, 15 `let` variables, and one `const`, `ANIMAL_CHILD_LINKS`. The only public exports are `renderAnimalsScreen`, `openGroupSheet`, `openClassesManager`, `findAnimalChildRecords`, and `openAnimalSheet`. There is no default export. All imported bindings are used somewhere in the file.

Calls below were resolved with ESLint's scope parser, so shadowed local names are not counted as top-level references. Nested callbacks are attributed to their enclosing top-level declaration.

| Base lines | Kind | Name | Public export | Internal callers / users |
|---|---|---|---|---|
| 77 | let | `unsubs` | No | `renderAnimalsScreen` |
| 79 | let | `selectedGroupIds` | No | `renderAnimalsScreen` |
| 81 | let | `cullsSelected` | No | `renderAnimalsScreen` |
| 83 | let | `selectedSpecies` | No | `renderAnimalsScreen` |
| 85 | let | `selectedClassIds` | No | `renderAnimalsScreen` |
| 87 | let | `selectedStatuses` | No | `renderAnimalsScreen` |
| 89 | let | `missingWeightFilter` | No | `renderAnimalsScreen` |
| 90 | let | `searchQuery` | No | `renderAnimalsScreen` |
| 91 | let | `showArchivedGroups` | No | `renderAnimalsScreen` |
| 93 | let | `showArchivedAnimals` | No | `renderAnimalsScreen` |
| 94 | let | `sortColumn` | No | `renderAnimalsScreen` |
| 95 | let | `sortAsc` | No | `renderAnimalsScreen` |
| 98 | let | `groupSheet` | No | `ensureGroupSheetDOM`, `openGroupSheet` |
| 99 | let | `classSheet` | No | `ensureClassesSheetDOM`, `openClassesManager` |
| 100 | let | `animalSheet` | No | `deleteAnimalFromEdit`, `archiveAnimalFromEdit`, `restoreAnimalFromEdit`, `ensureAnimalSheetDOM`, `openAnimalSheet`, `saveAnimal` |
| 104–1339 | function | `renderAnimalsScreen` | Yes | — |
| 1343–1349 | function | `ensureGroupSheetDOM` | No | `openGroupSheet` |
| 1351–1560 | function | `openGroupSheet` | Yes | `renderAnimalsScreen` |
| 1564–1996 | function | `openSplitGroupSheet` | No | `renderAnimalsScreen` |
| 2000–2006 | function | `ensureClassesSheetDOM` | No | `openClassesManager` |
| 2008–2243 | function | `openClassesManager` | Yes | `renderAnimalsScreen` |
| 2248–2312 | function | `openTreatmentsManager` | No | `renderAnimalsScreen` |
| 2316–2387 | function | `openAISiresManager` | No | `renderAnimalsScreen` |
| 2391–2494 | function | `openGroupWeightsSheet` | No | `renderAnimalsScreen` |
| 2498–2514 | const | `ANIMAL_CHILD_LINKS` | No | `findAnimalChildRecords` |
| 2521–2532 | function | `findAnimalChildRecords` | Yes | `deleteAnimalFromEdit` |
| 2534–2544 | function | `deleteAnimalFromEdit` | No | `openAnimalSheet` |
| 2546–2554 | function | `archiveAnimalFromEdit` | No | `openAnimalSheet` |
| 2556–2563 | function | `restoreAnimalFromEdit` | No | `openAnimalSheet` |
| 2567–2573 | function | `ensureAnimalSheetDOM` | No | `openAnimalSheet` |
| 2575–3326 | function | `openAnimalSheet` | Yes | `renderAnimalsScreen` |
| 3339–3465 | function | `openPregCheckSettingsDialog` | No | `renderAnimalsScreen` |
| 3467–3525 | function | `openAddAiBullSubDialog` | No | `openAnimalSheet` |
| 3527–3738 | async function | `saveAnimal` | No | `openAnimalSheet` |

The only module-level constant is `ANIMAL_CHILD_LINKS` (2498–2514), a static array used only by `findAnimalChildRecords`. Move it with that function.

### 2.2 Module-level mutable state

| Variable | Initial value | Reads | Assignment lines | Users |
|---|---|---:|---|---|
| `unsubs` | `[]` | 7 | 106 | `renderAnimalsScreen` |
| `selectedGroupIds` | `new Set()` | 19 | 255, 423, 446, 1302, 1316 | `renderAnimalsScreen` |
| `cullsSelected` | `false` | 15 | 256, 372, 424, 445, 1303 | `renderAnimalsScreen` |
| `selectedSpecies` | `new Set()` | 13 | 257, 479 | `renderAnimalsScreen` |
| `selectedClassIds` | `new Set()` | 11 | 258 | `renderAnimalsScreen` |
| `selectedStatuses` | `new Set()` | 29 | 259 | `renderAnimalsScreen` |
| `missingWeightFilter` | `false` | 7 | 260, 620, 631 | `renderAnimalsScreen` |
| `searchQuery` | `''` | 8 | 646, 662 | `renderAnimalsScreen` |
| `showArchivedGroups` | `false` | 2 | 827 | `renderAnimalsScreen` |
| `showArchivedAnimals` | `false` | 8 | 1140 | `renderAnimalsScreen` |
| `sortColumn` | `'tag'` | 6 | 1127 | `renderAnimalsScreen` |
| `sortAsc` | `true` | 4 | 1127, 1127 | `renderAnimalsScreen` |
| `groupSheet` | `null` | 7 | 1353 | `ensureGroupSheetDOM`, `openGroupSheet` |
| `classSheet` | `null` | 4 | 2010 | `ensureClassesSheetDOM`, `openClassesManager` |
| `animalSheet` | `null` | 15 | 2577 | `deleteAnimalFromEdit`, `archiveAnimalFromEdit`, `restoreAnimalFromEdit`, `ensureAnimalSheetDOM`, `openAnimalSheet`, `saveAnimal` |

There are no module-level caches, event listeners, subscriptions, or registration calls in this file. The screen stores its subscriptions in `unsubs`. Each call to `renderAnimalsScreen` unsubscribes the previous ones first (105–106), including when the early return at 114–117 follows. At the end (1333–1338), it subscribes in this order: `groups`, `animalClasses`, `animals`, `animalGroupMemberships`, `animalWeightRecords`, `animalBcsScores`. DOM listeners are attached during rendering or when a sheet opens. The three sheet instances are created lazily when their sheets first open and survive across screen visits.

### 2.3 External importers

An AST scan of the tracked repository found **43 files importing or mocking the entry**: one application file, `src/main.js` (the `#/animals` route at `src/main.js:474` passes `renderAnimalsScreen` directly to the router), and 42 test files. Every application and test import remains unchanged.

| External importer | Base line | Kind | Named exports |
|---|---:|---|---|
| `src/main.js` | 51 | import | `renderAnimalsScreen` |
| `tests/unit/animal-class-edit-form.test.js` | 17 | import | `openClassesManager` |
| `tests/unit/animals/animal-list-latest-weight.test.js` | 8 | import | `renderAnimalsScreen` |
| `tests/unit/animals/animals-actions-bar.test.js` | 10 | import | `renderAnimalsScreen` |
| `tests/unit/animals/animals-area-ui-rework.test.js` | 14 | import | `renderAnimalsScreen`, `openGroupSheet` |
| `tests/unit/animals/animals-filtered-batch-weights.test.js` | 24 | import | `renderAnimalsScreen` |
| `tests/unit/animals/animals-filtered-count.test.js` | 8 | import | `renderAnimalsScreen` |
| `tests/unit/animals/animals-group-filter-cue-532.test.js` | 9 | import | `renderAnimalsScreen` |
| `tests/unit/animals/animals-multi-filters.test.js` | 11 | import | `renderAnimalsScreen` |
| `tests/unit/animals/animals-past-refresh.test.js` | 24 | import | `renderAnimalsScreen` |
| `tests/unit/animals/animals-preg-check-filter.test.js` | 8 | import | `renderAnimalsScreen` |
| `tests/unit/animals/composite-card-place.test.js` | 8 | import | `renderAnimalsScreen` |
| `tests/unit/animals/composite-per-head-weight.test.js` | 8 | import | `openAnimalSheet` |
| `tests/unit/animals/missing-weight-indicator.test.js` | 10 | import | `renderAnimalsScreen`, `openAnimalSheet` |
| `tests/unit/animals/require-recorded-weight.test.js` | 7 | import | `openAnimalSheet` |
| `tests/unit/cert-standards-076-held.test.js` | 47 | import | `openAnimalSheet`, `renderAnimalsScreen` |
| `tests/unit/cert-standards-076-released.test.js` | 39 | import | `openAnimalSheet`, `renderAnimalsScreen`, `openGroupSheet` |
| `tests/unit/cert-standards-077-held.test.js` | 49 | import | `openAnimalSheet` |
| `tests/unit/dairy-milk-held.test.js` | 31 | import | `openGroupSheet` |
| `tests/unit/dairy-milk-released.test.js` | 30 | import | `openGroupSheet` |
| `tests/unit/edit-animal-calf-link-clears-bred.test.js` | 4 | import | `openAnimalSheet` |
| `tests/unit/edit-animal-class-filter-540.test.js` | 7 | import | `openAnimalSheet` |
| `tests/unit/edit-animal-composite-cull.test.js` | 6 | import | `openAnimalSheet`, `renderAnimalsScreen` |
| `tests/unit/edit-animal-dam-birthdate.test.js` | 12 | import | `openAnimalSheet` |
| `tests/unit/edit-animal-save.test.js` | 14 | import | `openAnimalSheet` |
| `tests/unit/edit-animal-sire-inactive-540.test.js` | 7 | import | `openAnimalSheet` |
| `tests/unit/issue-643-animal-delete-block.test.js` | 102 | import | `findAnimalChildRecords`, `openAnimalSheet` |
| `tests/unit/main-boot.test.js` | 145 | `vi.doMock` | `renderAnimalsScreen` (mock replaces it with a stub) |
| `tests/unit/manual-ai-sire-registration.test.js` | 7 | import | `renderAnimalsScreen` |
| `tests/unit/manual-group-weights.test.js` | 11 | import | `renderAnimalsScreen` |
| `tests/unit/manual-health-forms.test.js` | 12 | import | `openAnimalSheet` |
| `tests/unit/manual-retained-text.test.js` | 10 | import | `renderAnimalsScreen` |
| `tests/unit/manual-schema-gate.test.js` | 10 | import | `renderAnimalsScreen` |
| `tests/unit/manual-stillborn.test.js` | 14 | import | `renderAnimalsScreen` |
| `tests/unit/manual-treatment-manager.test.js` | 7 | import | `renderAnimalsScreen` |
| `tests/unit/map-range-session.test.js` | 289 | `vi.doMock` | `renderAnimalsScreen` (mock replaces it with a stub) |
| `tests/unit/oi-0232-confirmed-bred-date.test.js` | 13 | import | `openAnimalSheet` |
| `tests/unit/oi-0353-herd-field-workflow.test.js` | 8 | import | `openAnimalSheet`, `renderAnimalsScreen` |
| `tests/unit/oi-0356-0358-youngstock-birth.test.js` | 12 | import | `openAnimalSheet`, `renderAnimalsScreen` |
| `tests/unit/preg-check-rechecks.test.js` | 11 | import | `renderAnimalsScreen` |
| `tests/unit/unweaned-adg-078-held.test.js` | 37 | import | `renderAnimalsScreen`, `openAnimalSheet` |
| `tests/unit/unweaned-adg-078-released.test.js` | 36 | import | `renderAnimalsScreen`, `openAnimalSheet` |
| `tests/unit/weight-refresh-runs-079-held.test.js` | 38 | import | `renderAnimalsScreen` |

No other file imports private internals of this module, and no sibling in `src/features/animals/` imports `animals/index.js`. Dynamic imports of other existing Animals files, such as `calving-sync.js` in `tests/unit/backfill-calving-records.test.js:121`, point to files that do not move.

### 2.4 Mocks

**No test needs to change a mock path.** Vitest mocks resolve to a module file. New modules must import the same existing dependency files directly, adjusting only the relative path depth. They must not introduce wrapper modules in front of those dependencies.

The following 19 mock calls are in the tests listed above and target the Animals entry or one of its direct imports:

| Test | Base line | Mock call | Mock path |
|---|---:|---|---|
| `tests/unit/animals/animals-filtered-batch-weights.test.js` | 9 | `vi.mock` | `../../../src/data/schema-release.js` |
| `tests/unit/cert-standards-076-held.test.js` | 10 | `vi.mock` | `../../src/data/schema-release.js` |
| `tests/unit/cert-standards-077-held.test.js` | 10 | `vi.mock` | `../../src/data/schema-release.js` |
| `tests/unit/dairy-milk-held.test.js` | 9 | `vi.mock` | `../../src/data/schema-release.js` |
| `tests/unit/issue-643-animal-delete-block.test.js` | 9 | `vi.mock` | `../../src/data/schema-release.js` |
| `tests/unit/main-boot.test.js` | 73 | `vi.doMock` | `../../src/data/store.js` |
| `tests/unit/main-boot.test.js` | 94 | `vi.doMock` | `../../src/i18n/i18n.js` |
| `tests/unit/main-boot.test.js` | 132 | `vi.doMock` | `../../src/utils/preferences.js` |
| `tests/unit/main-boot.test.js` | 144 | `vi.doMock` | `../../src/features/milk/index.js` |
| `tests/unit/main-boot.test.js` | 145 | `vi.doMock` | `../../src/features/animals/index.js` |
| `tests/unit/manual-schema-gate.test.js` | 2 | `vi.mock` | `../../src/data/schema-release.js` |
| `tests/unit/map-range-session.test.js` | 226 | `vi.doMock` | `../../src/data/store.js` |
| `tests/unit/map-range-session.test.js` | 239 | `vi.doMock` | `../../src/i18n/i18n.js` |
| `tests/unit/map-range-session.test.js` | 279 | `vi.doMock` | `../../src/utils/preferences.js` |
| `tests/unit/map-range-session.test.js` | 288 | `vi.doMock` | `../../src/features/milk/index.js` |
| `tests/unit/map-range-session.test.js` | 289 | `vi.doMock` | `../../src/features/animals/index.js` |
| `tests/unit/oi-0356-0358-youngstock-birth.test.js` | 31 | `vi.mock` | `../../src/data/store.js` |
| `tests/unit/unweaned-adg-078-held.test.js` | 10 | `vi.mock` | `../../src/data/schema-release.js` |
| `tests/unit/weight-refresh-runs-079-held.test.js` | 19 | `vi.mock` | `../../src/data/schema-release.js` |

- The two `vi.doMock` calls on `src/features/animals/index.js` stay valid because `src/main.js` still imports that same entry path. The mocked entry replaces the whole barrel, so `main.js` still receives `rendererStub`. Do not move these mocks to `screen/animals-screen.js`.
- Mocks of `schema-release.js`, `store.js`, `i18n.js`, `preferences.js`, and `milk/index.js` continue to intercept the same module because each new module imports that original module.
- The same 42 tests contain 79 additional mock calls on other modules (transitive dependencies such as `auth/session.js`, `settings/member-management.js`, and `supabase-client.js`, plus the many modules mocked by `main-boot.test.js` and `map-range-session.test.js`). None moves. Leave all of them unchanged.
- Across the repository, no `vi.mock`, `vi.doMock`, unmock, `vi.importActual`, or `vi.importMock` call targets anything else that this split moves. No dynamic mock path was found.

### 2.5 Tests that read the source as text

These need **test-only edits**. Change where each test reads source, and keep every assertion. Four of the read sites contain negative assertions that would otherwise pass vacuously after the code leaves `index.js`. Update each test in the commit that first moves relevant code, so every commit remains green.

Add `tests/helpers/animals-split-source.js` with a function returning the concatenation of `src/features/animals/index.js` and the files created by this split. Discover only the new split folders (`state`, `screen`, `filters`, `list`, `groups`, `managers`, `weights`, `reproduction`, `forms`, `detail`) or use an explicit list. **Do not include pre-existing sibling files** such as `cull-sheet.js`, because that would broaden the original checks. The helper must work during intermediate commits.

| Test | Base lines | Required change |
|---|---|---|
| `tests/unit/oi-0278-s3-s4-units.test.js` | 86, 190 | Read the combined split source at both sites. Line 86 has negative unit-format assertions; line 190 checks the classes manager excretion labels (`managers/classes-manager.js`). |
| `tests/unit/oi-0278-units-lock.test.js` | 26 | Remove the entry for `src/features/animals/index.js` and add `'src/features/animals/managers/classes-manager.js': 1` and `'src/features/animals/forms/animal-sheet.js': 1` in PR 1. In PR 2, transfer that second allowance to `'src/features/animals/forms/animal-weight-fields.js': 1`. These are the existing `toImperial` sites at base lines 2163 and 2766. Transfer each allowance in the commit that moves that code. Total remains 2. |
| `tests/unit/sync-durability.test.js` | 210–213, 225–228 | Replace `animals/index.js` with the combined split source, or with `animals/weights/group-weights-sheet.js`, in both lists. The only original call is at base line 2471. Keep the matcher and the minimum of 13 call sites. |
| `tests/unit/current-placement.test.js` | 453–455 | Check every split module for the negative `hasConflictingOpenEvents` assertion. Keep the dashboard check unchanged. |
| `tests/unit/animals/animals-filtered-batch-weights.test.js` | 725–728 | Read the combined split source. Preserve the negative checks for `innerHTML`, `Update group weights`, and `['Weights']`. |
| `tests/unit/animals/animals-mobile-filter-scroll.test.js` | 8, 84–87 | Read `src/features/animals/screen/animals-screen.js`, or the combined source. The filter wrapper creation and append sequence stay together there. This edit is needed only when that coordinator moves. |

## 3. Target modules

All paths below are relative to `src/features/animals/`. Line counts come from the scratch prototypes and include imports and wrappers. Each module may also import only the existing modules that its moved code already uses. No catch-all `utils` or `shared` file. Existing files in `src/features/animals/` stay where they are.

### 3.0 PR 1 modules — verbatim split

| Target path under `src/features/animals/` | Base lines | Contents | Lines | Allowed imports from other new modules |
|---|---|---|---:|---|
| `state/animals-state.js` | 100 | `animalSheet`, new `setAnimalSheet` | 6 | None |
| `groups/group-sheet.js` | 97–98, 1340–1560 | `groupSheet`, `ensureGroupSheetDOM`, `openGroupSheet` | 241 | None |
| `groups/split-group-sheet.js` | 1561–1996 | `openSplitGroupSheet` | 453 | None |
| `managers/classes-manager.js` | 99, 1997–2243 | `classSheet`, `ensureClassesSheetDOM`, `openClassesManager` | 258 | None |
| `managers/treatments-manager.js` | 2244–2312 | `openTreatmentsManager` | 76 | None |
| `managers/ai-sires-manager.js` | 2313–2387, 3466–3525 | `openAISiresManager`, `openAddAiBullSubDialog` | 141 | None |
| `weights/group-weights-sheet.js` | 2388–2494 | `openGroupWeightsSheet` | 119 | None |
| `reproduction/preg-check-settings-dialog.js` | 3327–3465 | `openPregCheckSettingsDialog` | 143 | None |
| `detail/animal-removal.js` | 2495–2563 | `ANIMAL_CHILD_LINKS`, `findAnimalChildRecords`, `deleteAnimalFromEdit`, `archiveAnimalFromEdit`, `restoreAnimalFromEdit` | 75 | `state/animals-state.js` |
| `forms/save-animal.js` | 3526–3738 | `saveAnimal` | 229 | `state/animals-state.js` |
| `forms/animal-sheet.js` | 2564–3326, 3739–3742 | `ensureAnimalSheetDOM`, whole `openAnimalSheet` — **temporary size exception** | 793 | `state/animals-state.js`, `detail/animal-removal.js`, `managers/ai-sires-manager.js`, `forms/save-animal.js` |
| `screen/animals-screen.js` | 75–96, 101–1339 | 12 screen `let` variables (77–95), whole `renderAnimalsScreen` — **temporary size exception** | 1297 | `groups/group-sheet.js`, `groups/split-group-sheet.js`, `managers/classes-manager.js`, `managers/treatments-manager.js`, `managers/ai-sires-manager.js`, `weights/group-weights-sheet.js`, `forms/animal-sheet.js`, `reproduction/preg-check-settings-dialog.js` |
| `index.js` | 1–74 | Original dependency-order imports and five public re-exports | 57 | `screen/animals-screen.js`, `groups/group-sheet.js`, `managers/classes-manager.js`, `forms/animal-sheet.js`, `detail/animal-removal.js` |

Both large files carry a temporary exception only until PR 2 merges. Document the exception in the PR 1 description and in the PR 1 guard test's explicit allowlist. Do not insert extra comments into the moved functions. No other file gets this exception.

PR 1 must not add factories, builder functions, context objects, or destructuring around the moved code.

### 3.0.1 PR 2 final modules — mechanical section split

PR 2 starts from merged PR 1. The ranges below still refer to the original base.

| Target path under `src/features/animals/` | Base lines | Contents | Approx. lines | Allowed imports from other new modules |
|---|---|---|---:|---|
| `state/animals-state.js` | 75–96, 100 | 12 screen variables (`unsubs` through `sortAsc`), `animalSheet`, and their setters | 76 | None |
| `groups/group-sheet.js` | 97–98, 1340–1560 | `groupSheet` (private), `ensureGroupSheetDOM`, `openGroupSheet` | 241 | None |
| `groups/split-group-sheet.js` | 1561–1996 | `openSplitGroupSheet` | 453 | None |
| `groups/groups-list.js` | 809–897 | `createGroupsList` (new wrapper), `renderGroupsList` | 99 | `state/animals-state.js`, `groups/group-sheet.js` |
| `managers/classes-manager.js` | 99, 1997–2243 | `classSheet` (private), `ensureClassesSheetDOM`, `openClassesManager` | 258 | None |
| `managers/treatments-manager.js` | 2244–2312 | `openTreatmentsManager` | 76 | None |
| `managers/ai-sires-manager.js` | 2313–2387, 3466–3525 | `openAISiresManager`, `openAddAiBullSubDialog` | 141 | None |
| `weights/group-weights-sheet.js` | 2388–2494 | `openGroupWeightsSheet` | 119 | None |
| `reproduction/preg-check-settings-dialog.js` | 3327–3465 | `openPregCheckSettingsDialog` | 143 | None |
| `detail/animal-removal.js` | 2495–2563 | `ANIMAL_CHILD_LINKS`, `findAnimalChildRecords`, `deleteAnimalFromEdit`, `archiveAnimalFromEdit`, `restoreAnimalFromEdit` | 75 | `state/animals-state.js` |
| `forms/save-animal.js` | 3526–3738 | `saveAnimal` | 229 | `state/animals-state.js` |
| `forms/animal-identity-fields.js` | 2581–2753 | `buildAnimalIdentityFields` (new wrapper), `renderAnimalGroupPicker` | 190 | `state/animals-state.js` |
| `forms/animal-weight-fields.js` | 2754–2827 | `buildAnimalWeightFields` (new wrapper), `refreshCompositeLotTotal` | 86 | `state/animals-state.js` |
| `forms/animal-dam-fields.js` | 2828–2910 | `buildAnimalDamFields` (new wrapper), `updateBirthDateHint`, `syncDamHint` | 95 | `state/animals-state.js` |
| `forms/animal-sire-fields.js` | 2911–3078 | `buildAnimalSireFields` (new wrapper), `listedSires`, `labelForAnimal`, `labelForBull`, `updateSireSummary`, `renderSirePicker` | 177 | `managers/ai-sires-manager.js` |
| `detail/animal-detail-sections.js` | 3100–3267 | `buildAnimalDetailSections` (new wrapper) | 183 | `state/animals-state.js` |
| `forms/animal-sheet.js` | 2564–2580, 3079–3099, 3268–3326, 3739–3742 | `ensureAnimalSheetDOM`, `openAnimalSheet` (setup, notes/certification, cull section, save controls, kind synchronization) | 123 | `state/animals-state.js`, `detail/animal-removal.js`, `forms/save-animal.js`, `forms/animal-identity-fields.js`, `forms/animal-weight-fields.js`, `forms/animal-dam-fields.js`, `forms/animal-sire-fields.js`, `detail/animal-detail-sections.js` |
| `filters/animal-filter-pipeline.js` | 152–288, 898–952 | `createAnimalFilterPipeline` (new wrapper), `activeMemberships`, `animalsAfterGroupsFilter`, `animalsAfterSpeciesFilter`, `animalsAfterClassFilter`, `viewPoolForMissingWeight`, `animalHasMissingWeight`, `distinctSpeciesInPool`, `classesWithAnimalsInPool`, `poolHasFemale`, `recheckStatusActive`, `clearIncludeRechecksIfHidden`, `pruneChildFilters`, `resetFilterRows`, `activeFilterLabels`, `headAndRecords`, `narrowingFilterActive`, `filteredCountLabel` | 202 | `state/animals-state.js` |
| `screen/animals-actions-bar.js` | 667–808, 953–979 | `createAnimalsActionsBar` (new wrapper), `refreshBatchWeightsButton`, `renderActionsBar`, `batchWeightsSubtitle` | 193 | `state/animals-state.js`, `managers/classes-manager.js`, `managers/treatments-manager.js`, `managers/ai-sires-manager.js`, `weights/group-weights-sheet.js`, `forms/animal-sheet.js`, `reproduction/preg-check-settings-dialog.js` |
| `list/animal-list.js` | 980–1310 | `createAnimalList` (new wrapper), `renderAnimalList`, `renderShowingLine` | 358 | `state/animals-state.js`, `forms/animal-sheet.js` |
| `filters/animal-filter-header.js` | 289–666 | `createAnimalFilterHeader` (new wrapper), `liveGroupCardStats`, `tileToggle`, `tileCheckbox`, `buildLiveGroupFilterCard`, `renderFilterHeader` | 397 | `state/animals-state.js`, `groups/group-sheet.js`, `groups/split-group-sheet.js` |
| `screen/animals-screen.js` | 101–151, 1311–1339 | `renderAnimalsScreen` (setup, `dropStaleSelectedGroups`, `renderAll`, subscriptions) | 110 | `state/animals-state.js`, `filters/animal-filter-pipeline.js`, `screen/animals-actions-bar.js`, `groups/groups-list.js`, `list/animal-list.js`, `filters/animal-filter-header.js` |
| `index.js` | 1–74 | Original dependency-order imports and five public re-exports | 57 | `screen/animals-screen.js`, `groups/group-sheet.js`, `managers/classes-manager.js`, `forms/animal-sheet.js`, `detail/animal-removal.js` |

### 3.1 Dependency direction

```text
index.js
  -> screen/animals-screen.js
       -> filters/*, screen/animals-actions-bar.js, list/*, groups/groups-list.js
            -> forms/animal-sheet.js -> forms/* builders, forms/save-animal.js, detail/*
            -> groups/* sheets, managers/*, weights/*, reproduction/*
  -> groups/group-sheet.js, managers/classes-manager.js, forms/animal-sheet.js, detail/animal-removal.js
modules sharing state -> state/animals-state.js
```

- No new module imports `animals/index.js`.
- Screen section modules do not import the screen coordinator or one another. The coordinator creates each section once per visit and passes the resulting functions through that visit's object.
- New modules do not use dynamic `import()` to hide dependencies.
- Import existing dependencies directly. Adjust relative paths for the extra directory level.
- **Preserve import syntax.** `GroupEntity`, `AnimalClassEntity`, `AnimalEntity`, `MembershipEntity`, `TreatmentTypeEntity`, `AiBullEntity`, and `WeightRecordEntity` are namespace imports (`import * as AnimalEntity from ...`). Converting one to a named import lints cleanly but fails at runtime. Keep named, default, and namespace forms exactly as they are.
- Add `export` only to private declarations that another new module needs. Do not re-export those private declarations from `index.js`.

### 3.2 Public entry and initialization order

```js
/** @file Animals screen — V1 parity rebuild. Single-page layout: filter chips, groups, animal list, sheets. */

import '../../ui/dom.js';
import '../../i18n/i18n.js';
// ... repeat every original import specifier from base lines 3–74,
// as a side-effect import, in the same order ...

export { renderAnimalsScreen } from './screen/animals-screen.js';
export { openGroupSheet } from './groups/group-sheet.js';
export { openClassesManager } from './managers/classes-manager.js';
export { findAnimalChildRecords } from './detail/animal-removal.js';
export { openAnimalSheet } from './forms/animal-sheet.js';
```

Write out all 49 original dependency entries, including both entries for `../../data/schema-release.js`. They come before any re-export. This preserves the original depth-first evaluation order of dependencies that have import-time effects, including `src/data/store.js` (`initState()`), `src/utils/units.js` (`setDefaultUnitSystemResolver(...)`), and `src/calcs/bull-exposure.js` (`registerCalc(...)`). The Animals file itself only initializes literal values and empty Sets at module load, and imports `t` from i18n without loading a locale itself.

After these imports, each module initializes its state variables. All 15 initializers are pure literals or empty Sets and do not interact, so initializing them in their owner modules does not change behavior. PR 2 keeps the original relative order of the variables it places in the shared state module. New modules must contain no import-time DOM work, listeners, subscriptions, registrations, or factory calls. Use explicit named re-exports, not `export *`.

During intermediate commits, if `index.js` still needs a moved public function internally, import that function and use a local `export { name }` rather than declaring a conflicting re-export. When the last code leaves `index.js`, put the original dependency list at the top in its final side-effect form. A safe equivalent is to add that ordered list as the first imports in the first commit and remove the now-redundant named imports from `index.js` as their uses disappear.

### 3.3 Shared module state

**PR 1 — lowest-churn placement.** Keep each state declaration with its writing function whenever that function and all readers move into the same file:

| State | PR 1 owner | Reason |
|---|---|---|
| `unsubs`, `selectedGroupIds`, `cullsSelected`, `selectedSpecies`, `selectedClassIds`, `selectedStatuses`, `missingWeightFilter`, `searchQuery`, `showArchivedGroups`, `showArchivedAnimals`, `sortColumn`, `sortAsc` (12 variables) | `screen/animals-screen.js` | Only `renderAnimalsScreen` uses them while that function remains whole. |
| `groupSheet` | `groups/group-sheet.js` | Only the group sheet uses it. |
| `classSheet` | `managers/classes-manager.js` | Only the classes manager uses it. |
| `animalSheet` | `state/animals-state.js` | Written only by `openAnimalSheet`, but also read by `detail/animal-removal.js` and `forms/save-animal.js`. |

Move these declarations and their attached comments byte-for-byte. The 14 colocated variables remain private `let` declarations. All reads and writes of those 14 remain unchanged.

Putting `animalSheet` in `forms/animal-sheet.js` would make the removal and save modules import that file, while that file imports them, creating an import cycle. Combining removal and save into the already oversized animal sheet would add about 280 more lines to a temporary exception. One shared leaf therefore costs only one changed line:

```js
// state/animals-state.js in PR 1
export let animalSheet = null;

export function setAnimalSheet(nextValue) {
  animalSheet = nextValue;
  return nextValue;
}
```

**Complete list of non-verbatim lines in PR 1:**
- Base line 2577, in `forms/animal-sheet.js`:
  - Before: `if (!animalSheet) animalSheet = new Sheet('ae-sheet-wrap');`
  - After: `if (!animalSheet) setAnimalSheet(new Sheet('ae-sheet-wrap'));`
- The new setter above is added code needed only for that assignment. Indentation of the changed line stays the same.

No other existing line changes in PR 1, apart from imports and exports. The allowed export-only changes are the `export ` prefix on `animalSheet` and on the previously private functions `openSplitGroupSheet`, `openTreatmentsManager`, `openAISiresManager`, `openGroupWeightsSheet`, `deleteAnimalFromEdit`, `archiveAnimalFromEdit`, `restoreAnimalFromEdit`, `openPregCheckSettingsDialog`, `openAddAiBullSubDialog`, and `saveAnimal`.

**PR 2 — move screen state when the screen is divided.** The screen sections share the 12 screen variables, so PR 2 moves those 12 into `state/animals-state.js` before `animalSheet`, preserving their original relative order. The shared module then contains 13 variables. Keep `groupSheet` and `classSheet` private in their exclusive modules permanently; moving them would add edits unrelated to the two large functions.

```js
// state/animals-state.js after PR 2
export let unsubs = [];
export let selectedGroupIds = new Set();
// ... remaining 10 screen variables, then animalSheet ...

export function setSelectedGroupIds(nextValue) {
  selectedGroupIds = nextValue;
  return nextValue;
}
```

In PR 2, define one setter per screen variable, named `set` + the capitalized variable name (`setUnsubs`, `setSelectedGroupIds`, `setCullsSelected`, `setSelectedSpecies`, `setSelectedClassIds`, `setSelectedStatuses`, `setMissingWeightFilter`, `setSearchQuery`, `setShowArchivedGroups`, `setShowArchivedAnimals`, `setSortColumn`, `setSortAsc`). Keep the existing `setAnimalSheet`.

```js
// Before
selectedGroupIds = new Set();
cullsSelected = !cullsSelected;

// After
setSelectedGroupIds(new Set());
setCullsSelected(!cullsSelected);
```

PR 2 converts **25 screen-state assignments**. Together with the one `animalSheet` assignment changed in PR 1, that is 26 of the original 28 assignments. The assignments to `groupSheet` (1353) and `classSheet` (2010) remain unchanged. Convert only resolved references to shared module variables. Leave every read as the original identifier: imported ES bindings are live and show the latest value. Object mutations such as `unsubs.push(...)`, `selectedSpecies.delete(...)`, and `selectedStatuses.clear()` also stay unchanged, as do shorthand properties (`cullsSelected,` at 751, etc.). Do not copy state into local snapshots. Do not export this state from the public `index.js`.

### 3.4 PR 2: splitting `renderAnimalsScreen`

Create a fresh `visit` object at the original location of lines 108–110, after unsubscribing and before the early return:

```js
  // Visit-local. A new visit starts unchecked. Not stored.
  const visit = {
    includeRechecks: false,
    visibleAnimalIds: [],
    visibleRecheckIds: [],
  };
// ...
// line 136 becomes:
  visit.latestBatchAnimals = [];
```

Replace the 15 references to the four visit-local mutable variables with `visit.includeRechecks`, `visit.visibleAnimalIds`, `visit.visibleRecheckIds`, and `visit.latestBatchAnimals` (references at 232, 250, 261, 270, 572, 574, 669, 715, 723, 777, 778, 1050, 1100, 1101, 1102). Do not destructure these four values, because a destructured value would be stale.

After the container and health-sheet setup (base line 151), and before any rendering:

```js
  Object.assign(visit, { container, operationId, farmId, unitSys, filterWrap, adgConfirm, actionsBar, groupsCard, showingWrap, animalListWrap });
  Object.assign(visit, createAnimalFilterPipeline(visit));
  Object.assign(visit, createAnimalsActionsBar(visit));
  Object.assign(visit, createGroupsList(visit));
  Object.assign(visit, createAnimalList(visit));
  Object.assign(visit, createAnimalFilterHeader(visit));
  const { pruneChildFilters, renderFilterHeader, renderActionsBar, renderGroupsList, renderAnimalList, renderShowingLine } = visit;
```

Keep the existing `dropStaleSelectedGroups` and `renderAll` in the coordinator. Immediately before the first `renderAll();` (base line 1329), add `visit.renderAll = renderAll;`. Keep the six subscriptions in the coordinator in their original order.

Each screen factory wraps its moved functions, keeps their original two-space indentation, destructures only the constant values and already-created functions it needs, and returns the functions used elsewhere:

```js
export function createGroupsList(visit) {
  const { operationId, groupsCard } = visit;

  // moved renderGroupsList(), unchanged

  return { renderGroupsList };
}
```

Factories that call `renderAll` define a local forwarding function, `function renderAll() { return visit.renderAll(); }`, so the moved calls remain unchanged and resolve at call time. This breaks the runtime loop in which sections trigger a full redraw and the full redraw renders sections, without creating an import cycle. Factory bodies must only bind values and declare functions; they must not render, read the store, or attach listeners.

### 3.5 PR 2: splitting `openAnimalSheet`

`forms/animal-sheet.js` keeps the setup and the early return at 2575–2580, then calls the section builders synchronously in their original order. Each builder destructures its input object, runs its moved statements, and returns the values later sections need:

```js
const { isEdit, unitSys, classes, previousGroupId, inputs, sexState, kind, kindButtons, setSyncKind, runSyncKind, tagRow, classFilterSlot, lotTotalEl, compositeBlock, groupPicker } =
  buildAnimalIdentityFields({ existingAnimal, operationId, panel });
const { weightRecords, weightRow } = buildAnimalWeightFields({ existingAnimal, operationId, panel, isEdit, unitSys, inputs, lotTotalEl, groupPicker });
// then dam fields, sire fields,
// then the unchanged notes and certification statements (3079–3099),
// then buildAnimalDetailSections(...),
// then the unchanged cull section and save controls.
```

Keep `damHintEl` (2881) local to `buildAnimalDamFields`. For `syncKind`, keep its declaration and the kind-button listeners unchanged inside `buildAnimalIdentityFields`. Return two small closures from that builder:

```js
function setSyncKind(nextSyncKind) { syncKind = nextSyncKind; }
function runSyncKind() { syncKind(); }
```

In the coordinator, change `syncKind = () => { ... };` (3312–3322) to `setSyncKind(() => { ... });`, and change the following `syncKind();` (3323) to `runSyncKind();`. The kind buttons then still call the replacement function. Returning the initial `syncKind` value would create a stale copy and is not allowed.

The only early return in `openAnimalSheet` stays in the coordinator. None of the extracted form sections returns from the outer function.

### 3.6 PR 2: factory and builder interfaces

For screen factories, mutable visit fields and `renderAll` are accessed as described above rather than destructured as snapshots. All other inputs are destructured from `visit`.

| Module | Factory / builder | Inputs | Returns |
|---|---|---|---|
| `filters/animal-filter-pipeline.js` | `createAnimalFilterPipeline` | `includeRechecks` | `activeMemberships`, `animalsAfterGroupsFilter`, `animalsAfterSpeciesFilter`, `animalsAfterClassFilter`, `viewPoolForMissingWeight`, `animalHasMissingWeight`, `distinctSpeciesInPool`, `classesWithAnimalsInPool`, `poolHasFemale`, `recheckStatusActive`, `clearIncludeRechecksIfHidden`, `pruneChildFilters`, `resetFilterRows`, `activeFilterLabels`, `filteredCountLabel` |
| `screen/animals-actions-bar.js` | `createAnimalsActionsBar` | `visibleAnimalIds`, `visibleRecheckIds`, `operationId`, `farmId`, `adgConfirm`, `actionsBar`, `latestBatchAnimals`, `animalsAfterGroupsFilter`, `animalsAfterSpeciesFilter`, `animalsAfterClassFilter`, `poolHasFemale`, `activeFilterLabels`, `renderAll` | `refreshBatchWeightsButton`, `renderActionsBar` |
| `groups/groups-list.js` | `createGroupsList` | `operationId`, `groupsCard` | `renderGroupsList` |
| `list/animal-list.js` | `createAnimalList` | `includeRechecks`, `visibleAnimalIds`, `visibleRecheckIds`, `operationId`, `farmId`, `unitSys`, `showingWrap`, `animalListWrap`, `animalsAfterGroupsFilter`, `animalsAfterSpeciesFilter`, `animalsAfterClassFilter`, `viewPoolForMissingWeight`, `animalHasMissingWeight`, `recheckStatusActive`, `clearIncludeRechecksIfHidden`, `pruneChildFilters`, `refreshBatchWeightsButton`, `filteredCountLabel`, `renderAll` | `renderAnimalList`, `renderShowingLine` |
| `filters/animal-filter-header.js` | `createAnimalFilterHeader` | `container`, `includeRechecks`, `operationId`, `unitSys`, `filterWrap`, `activeMemberships`, `animalsAfterGroupsFilter`, `animalsAfterSpeciesFilter`, `animalsAfterClassFilter`, `viewPoolForMissingWeight`, `animalHasMissingWeight`, `distinctSpeciesInPool`, `classesWithAnimalsInPool`, `poolHasFemale`, `recheckStatusActive`, `clearIncludeRechecksIfHidden`, `pruneChildFilters`, `resetFilterRows`, `renderAnimalList`, `renderAll` | `renderFilterHeader` |
| `forms/animal-identity-fields.js` | `buildAnimalIdentityFields` | `existingAnimal`, `operationId`, `panel` | `isEdit`, `unitSys`, `classes`, `previousGroupId`, `inputs`, `sexState`, `kind`, `kindButtons`, `tagRow`, `classFilterSlot`, `lotTotalEl`, `compositeBlock`, `groupPicker`, `setSyncKind`, `runSyncKind` |
| `forms/animal-weight-fields.js` | `buildAnimalWeightFields` | `existingAnimal`, `operationId`, `panel`, `isEdit`, `unitSys`, `inputs`, `lotTotalEl`, `groupPicker` | `weightRecords`, `weightRow` |
| `forms/animal-dam-fields.js` | `buildAnimalDamFields` | `existingAnimal`, `operationId`, `panel`, `isEdit`, `classes`, `inputs`, `kind`, `classFilterSlot` | `allAnimals`, `damRow` |
| `forms/animal-sire-fields.js` | `buildAnimalSireFields` | `existingAnimal`, `operationId`, `panel`, `inputs`, `allAnimals` | `sireRow` |
| `detail/animal-detail-sections.js` | `buildAnimalDetailSections` | `existingAnimal`, `operationId`, `panel`, `isEdit`, `unitSys`, `inputs`, `weightRecords`, `allAnimals` | — |

## 4. Commit order

Before the first commit of **each** PR, run the full dual-time-zone suite on that PR's starting `main` and record the counts. Make **one commit per new module**, in the order below. Each commit cuts its code out of its current location, adds the necessary imports and exports, and updates affected tests. Every commit must leave the app working. Do not leave duplicate copies behind.

### 4.1 PR 1 — 12 module commits

1. `state/animals-state.js` — include `tests/unit/animals-index-split.test.js` and `tests/helpers/animals-split-source.js`.
2. `groups/group-sheet.js`
3. `groups/split-group-sheet.js`
4. `managers/classes-manager.js`
5. `managers/treatments-manager.js`
6. `managers/ai-sires-manager.js`
7. `weights/group-weights-sheet.js`
8. `reproduction/preg-check-settings-dialog.js`
9. `detail/animal-removal.js`
10. `forms/save-animal.js`
11. `forms/animal-sheet.js`
12. `screen/animals-screen.js` — leaves `index.js` as the thin entry.

Each PR 1 extraction moves the whole top-level functions listed in §3.0 and any state colocated with them. Nothing extracted from inside either large function moves in PR 1.

### 4.2 PR 2 — 10 commits

1. `forms/animal-identity-fields.js`
2. `forms/animal-weight-fields.js`
3. `forms/animal-dam-fields.js`
4. `forms/animal-sire-fields.js`
5. `detail/animal-detail-sections.js`
6. `filters/animal-filter-pipeline.js` — in this same commit, first move the 12 screen variables into `state/animals-state.js` and apply the screen-state setters from §3.3, including those in sections still remaining in `screen/animals-screen.js`.
7. `screen/animals-actions-bar.js`
8. `groups/groups-list.js`
9. `list/animal-list.js`
10. `filters/animal-filter-header.js`

PR 2 extracts form sections from `forms/animal-sheet.js` and screen sections from `screen/animals-screen.js`, replacing each extracted section with the wiring specified in §3. In the last PR 2 commit, remove the two temporary size exceptions from the guard test.

Run affected tests and lint after each commit if practical; at minimum, run the full gates on the final commit of each PR as specified below. Stop and fix the failing commit rather than carrying a failure forward.

Add documentation updates to the last module commit of PR 1 or to one final docs-only commit:
- `AGENTS.md:305`: extend the `.farmId` grep contract from `src/features/animals/index.js` to the index and all new split folders.
- `V2_APP_ARCHITECTURE.md:308–311`: point each row to its new module.
- `V2_UX_FLOWS.md:945`: the route still goes through `index.js`; optionally mention `screen/animals-screen.js`.
- `DOCS_MAP.md`: add the split locations under the existing Animals entries if needed for navigation.
- Leave archived documents and historical changelog entries unchanged. The later AGENTS.md/TEAM.md module-map work can use §3.

## 5. Cycle check

The repository has no general cycle checker. `eslint.config.js` uses only `@eslint/js`, and `package-lock.json` has no `eslint-plugin-import`, `madge`, or `dependency-cruiser`. `tests/unit/refactor-486.test.js` checks only the five feed modules from the earlier split and follows only simple relative imports.

**Lightest check:** Build adds `tests/unit/animals-index-split.test.js`, modeled on that feed test. This is a CI/test change owned by Build and goes into PR 1. PR 2 extends it to the new section modules and removes the two temporary size exceptions. Vitest already picks up `tests/**/*.test.js`, so no workflow or package change is needed.

The test should:
1. Parse `index.js` and every file under the new split folders, following static imports, re-exports, and literal dynamic imports through the local `src/` graph, including transitive dependencies outside Animals.
2. Use the existing `eslint` package for parsing, so it adds no dependency:

```js
import { Linter } from 'eslint';

const linter = new Linter({ configType: 'flat' });
export function importSpecifiers(text) {
  const specifiers = [];
  const take = n => {
    if (n.source && n.source.type === 'Literal') specifiers.push(n.source.value);
  };
  const messages = linter.verify(text, [{
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    plugins: { local: { rules: { collect: { create() {
      return {
        ImportDeclaration: take,
        ExportNamedDeclaration: take,
        ExportAllDeclaration: take,
        ImportExpression: take,
      };
    } } } } },
    rules: { 'local/collect': 'error' },
  }]);
  if (messages.some(m => m.fatal)) throw new Error(messages.map(m => m.message).join('\n'));
  return specifiers;
}
```

3. Resolve relative specifiers to a file, a `.js` file, or `index.js`, stripping query suffixes. Fail on an unresolved relative import.
4. Fail and print the cycle path for **any cycle that includes `src/features/animals/index.js` or a new split module**. Also assert the allowed internal import edges from §3 and that no new module imports `animals/index.js`.
5. Assert the exact five public exports and their identity with the implementation exports, the single owner of each of the 15 `let` variables according to §3.3, and file sizes. For PR 1 only, allow `screen/animals-screen.js` and `forms/animal-sheet.js` to exceed 500 lines by name.

Do not fail the build on the unrelated pre-existing cycle among `src/data/store.js`, `src/features/auth/first-load.js`, `src/data/log-flush.js`, `src/data/pull-remote.js`, `src/data/cache-scope.js`, and `src/features/auth/session.js`. At the base, 202 files are reachable from the Animals entry, and no existing path leads back to `animals/index.js`.

## 6. Acceptance criteria

Both PR 1 and PR 2 must independently pass every applicable criterion below and receive separate Design reviews. PR 2 must not start until PR 1 has merged.

1. **Scope:** two sequential PRs as defined here; changes in each limited to `src/features/animals/` split files, the test-only edits in §2.5, the new guard test and helper, and the documentation in §4. No changes to `supabase/`, `src/calcs/`, CSS, or locale files. Schema remains whatever it was on the starting main.
2. **Public API:** exactly `findAnimalChildRecords`, `openAnimalSheet`, `openClassesManager`, `openGroupSheet`, and `renderAnimalsScreen` are exported by `index.js`, with the original signatures. All outside imports and all mock paths are byte-for-byte unchanged.
3. **Size:** every new module and `index.js` stays under about 500 lines; target 500 or fewer. **PR 1 only:** `screen/animals-screen.js` (about 1,297 lines) and `forms/animal-sheet.js` (about 793 lines) are documented temporary exceptions. After PR 2, no file has that exception. The intermediate oversized remainder of `index.js` is allowed during PR 1 before its last module commit only.
4. **Verbatim moves:** the script below passes for each PR. PR 1 allows only import/export changes plus the single base-line-2577 change and its new setter in §3.3. PR 2 allows only the mechanical changes in §3.3–§3.6. Moved comments move with their code, including the pre-existing misplaced AI-bull comment at 3328–3334 and the trailing OI-0093 comment at 3740–3742. Preserve comments as-is.
5. **Dependencies:** the cycle test passes for the final tree and is exercised on intermediate commits as modules are added.
6. **State and initialization:** each module-level mutable variable has exactly one declaration, in the owner specified for that PR in §3.3. Repeated visits remove old subscriptions. Filters persist across visits exactly as before. Visit-local recheck state resets on each new visit. Import order matches §3.2.
7. **Tests:** for each PR, run `/workspace/gtho-test/run-pr.sh <ref> UTC America/New_York` on that PR's starting main and on its final head. Lint, production build, and both full suites must be green.
   - Recorded baseline at fdb4e14b, in each of UTC and America/New_York: 624/624 test files, 8,328 passed, 1 skipped, 0 failed. The starting main will likely be newer, so record a fresh baseline.
   - Existing test cases must have the same passed, failed, and skipped counts before and after, in each zone. List the added guard-test cases separately: final count = fresh baseline + newly added guard cases. No existing test is deleted, skipped, or weakened.
8. **Playwright smoke:** before and after, run on desktop and a mobile viewport against a local or test environment, never production. Cover the dashboard and the Animals screens: filters, groups, animal list, Add/Edit Animal, group create/edit, split group, classes manager, group weights, and leaving and returning to Animals. Use `tests/e2e/smoke.spec.js` plus existing Animals E2E specs (`animals-mobile-filter-scroll.spec.js`, `edit-animal-silent-drop-inputs.spec.js`, `cull-sheet.spec.js`) or an equivalent local Playwright smoke. Attach screenshots or a trace and report no new console errors. UI status indicators must still use text, shape, or icons in addition to color.
9. **Commits:** PR 1 has 12 module commits and PR 2 has 10 module commits, in the specified order. Each PR may end with one additional docs-only commit. Never force-push.

### Verbatim-move check

Use `git diff -M --color-moved=dimmed-zebra <starting-main> <head>` as a visual aid. It is not sufficient by itself, because it ignores some whitespace and does not prove each block landed once. Also run a Build-written verification script, which may stay outside the repository, and include its output in the PR:

1. Load `src/features/animals/index.js` from the starting main of PR 1 with `git show`. For PR 2, also load the PR 1 files from PR 2's starting main.
2. For **PR 1**, take the destination ranges in §3.0. For the **final PR 2 state**, take the ranges in §3.0.1, adding the two private sheet-state ranges shown there. Confirm that every original line from 75 through 3742 belongs to exactly one range.
3. For each range, take the original text and apply only the edits allowed for that PR, using scope-resolved identifier positions:
   - **Both:** prefix `export ` to a declaration that another new module imports.
   - **PR 1:** only one existing statement may otherwise change: base line 2577, converting the `animalSheet` assignment to `setAnimalSheet(...)`. Require each entire large function and its colocated state to remain byte-for-byte identical.
   - **PR 2:** also convert the 25 screen-state assignments to setters; convert the four visit-local variable declarations and their 15 references; and convert the `syncKind` assignment and final call described in §3.5. Compare PR 2 files that are not part of the section split against PR 2's starting main and require them to be unchanged.
4. Confirm each resulting block occurs exactly once in its destination file, byte for byte. PR 1 allows no inserted lines inside moved blocks. PR 2 allows only the coordinator wiring inserted at the specified locations (`visit.renderAll = renderAll;` and the factory/builder setup). Check each range separately and confirm the ranges still appear in their original order.
5. Confirm that all remaining lines in the destination files are import/export lines or blank separators, plus the new setter in PR 1. PR 2 additionally allows factory/builder openings, destructuring, forwarding functions, return statements, closing brackets, screen-state setters, and coordinator wiring. Print every such extra line for the reviewer.
6. Check the original import block separately against the final `index.js` order and against each module's import forms.

If the starting main has changed the file, regenerate the ranges first; do not reuse stale line numbers.

### Reviewer checklist

- [ ] PR 1 starts from a main that includes the merged MCP gaps work; PR 2 starts from a main that includes merged PR 1; the inventory was rechecked.
- [ ] Verbatim-move script output attached. For PR 1, only imports/exports differ except the one `animalSheet` assignment and new setter; both large functions moved whole. For PR 2, only the specified §3 changes were made.
- [ ] Namespace imports preserved.
- [ ] One owner for each module-level variable, matching §3.3 for the PR under review; shared reads use live bindings and shared writes use setters.
- [ ] Per-visit and per-form state is still isolated between calls; `syncKind` still dispatches to the latest function.
- [ ] Import-time order, render order, and subscription order unchanged.
- [ ] `index.js` only loads original dependencies and re-exports the five public names.
- [ ] Cycle test covers all new modules and fails on a cycle through them.
- [ ] Outside imports and mock paths unchanged.
- [ ] All six source-reading tests in §2.5 still inspect the moved code, including negative assertions.
- [ ] All resulting files are under about 500 lines, except the two documented temporary PR 1 files; no exceptions remain after PR 2; no catch-all module.
- [ ] Dual-zone full suites green before and after; existing test counts equal; new guard tests listed separately.
- [ ] Desktop and mobile Playwright smoke evidence for Animals and dashboard.
- [ ] Documentation paths updated and PR has a `## Docs` block.
- [ ] Commit history follows one module per commit.

## 7. Risks and decisions for Tim

| Risk | Mitigation |
|---|---|
| PR 1 temporarily leaves two oversized files. | Limit the exceptions to the two named files and remove them in PR 2. |
| Splitting the two oversized functions in PR 2 requires binding changes. | Keep PR 1 verbatim and limit PR 2 to the wrappers and binding edits in §3; verify each PR with its script. |
| A renamed or snapshot closure silently breaks filters, sorting, or the individual/composite toggle. | Use live bindings and the per-visit object; five-section screen wiring and the `syncKind` closures are specified explicitly. |
| Converting namespace imports produces code that passes lint but crashes. | Preserve original import syntax, as required in §3.1. |
| Negative source checks pass without checking moved code. | Expand those tests to the exact set of split files. |
| Duplicate state if a module keeps a local copy during extraction. | Guard test requires one declaration per variable. |
| Main changes before Build starts. | Rebase and re-verify after MCP gaps merges; hold other Animals work during the split. |
| A mistaken dependency reintroduces a cycle through a transitive module. | The dependency test follows the transitive local graph. |

**Decisions for Tim: none.** The defaults above follow the approved ground rules.

## Appendix A. Nested screen and form inventory

The target modules below are the final PR 2 locations. In PR 1, every declaration inside either large function stays with that function.

These are the declarations directly inside the two large functions. Deeper local variables remain inside the same moved function or block. "Body" means a statement directly in the enclosing function, with its line number.

### `renderAnimalsScreen` direct local declarations

| Base lines | Kind | Name | Target module | Internal callers / users |
|---|---|---|---|---|
| 104–1339 | function | `container` | `screen/animals-screen.js` | `renderAnimalsScreen` body (114), `renderAnimalsScreen` body (138), `renderAnimalsScreen` body (139), `renderAnimalsScreen` body (140), `renderAnimalsScreen` body (141), `renderAnimalsScreen` body (142), `renderAnimalsScreen` body (143), `renderAnimalsScreen` body (146), `renderAnimalsScreen` body (147), `renderAnimalsScreen` body (148), `renderAnimalsScreen` body (149), `renderAnimalsScreen` body (150), `renderAnimalsScreen` body (151), `tileToggle`, `renderFilterHeader` |
| 108 | let | `includeRechecks` | `screen/animals-screen.js` | `clearIncludeRechecksIfHidden`, `pruneChildFilters`, `resetFilterRows`, `activeFilterLabels`, `renderFilterHeader`, `renderAnimalList` |
| 109 | let | `visibleAnimalIds` | `screen/animals-screen.js` | `renderActionsBar`, `renderAnimalList` |
| 110 | let | `visibleRecheckIds` | `screen/animals-screen.js` | `renderActionsBar`, `renderAnimalList` |
| 112 | const | `operations` | `screen/animals-screen.js` | `renderAnimalsScreen` body (114), `renderAnimalsScreen` body (118) |
| 113 | const | `farms` | `screen/animals-screen.js` | `renderAnimalsScreen` body (114), `renderAnimalsScreen` body (119) |
| 118 | const | `operationId` | `screen/animals-screen.js` | `buildLiveGroupFilterCard`, `renderActionsBar`, `renderGroupsList`, `renderAnimalList` |
| 119 | const | `farmId` | `screen/animals-screen.js` | `renderActionsBar`, `renderAnimalList` |
| 120 | const | `unitSys` | `screen/animals-screen.js` | `liveGroupCardStats`, `renderAnimalList` |
| 123 | const | `filterWrap` | `screen/animals-screen.js` | `renderAnimalsScreen` body (138), `renderFilterHeader` |
| 124–126 | const | `adgConfirm` | `screen/animals-screen.js` | `renderAnimalsScreen` body (139), `renderActionsBar` |
| 127–132 | const | `actionsBar` | `screen/animals-screen.js` | `renderAnimalsScreen` body (140), `refreshBatchWeightsButton`, `renderActionsBar` |
| 133 | const | `groupsCard` | `screen/animals-screen.js` | `renderAnimalsScreen` body (141), `renderGroupsList` |
| 134 | const | `showingWrap` | `screen/animals-screen.js` | `renderAnimalsScreen` body (142), `renderShowingLine` |
| 135 | const | `animalListWrap` | `screen/animals-screen.js` | `renderAnimalsScreen` body (143), `renderAnimalList` |
| 136 | let | `latestBatchAnimals` | `screen/animals-screen.js` | `refreshBatchWeightsButton`, `renderActionsBar` |
| 154–156 | function | `activeMemberships` | `filters/animal-filter-pipeline.js` | `animalsAfterGroupsFilter`, `liveGroupCardStats` |
| 158–172 | function | `animalsAfterGroupsFilter` | `filters/animal-filter-pipeline.js` | `pruneChildFilters`, `activeFilterLabels`, `renderFilterHeader`, `renderActionsBar`, `renderAnimalList` |
| 174–181 | function | `animalsAfterSpeciesFilter` | `filters/animal-filter-pipeline.js` | `pruneChildFilters`, `renderFilterHeader`, `renderActionsBar`, `renderAnimalList` |
| 183–186 | function | `animalsAfterClassFilter` | `filters/animal-filter-pipeline.js` | `pruneChildFilters`, `renderFilterHeader`, `renderActionsBar`, `renderAnimalList` |
| 189–193 | function | `viewPoolForMissingWeight` | `filters/animal-filter-pipeline.js` | `renderFilterHeader`, `renderAnimalList` |
| 196–198 | function | `animalHasMissingWeight` | `filters/animal-filter-pipeline.js` | `renderFilterHeader`, `renderAnimalList` |
| 200–208 | function | `distinctSpeciesInPool` | `filters/animal-filter-pipeline.js` | `pruneChildFilters`, `activeFilterLabels`, `renderFilterHeader` |
| 210–219 | function | `classesWithAnimalsInPool` | `filters/animal-filter-pipeline.js` | `pruneChildFilters`, `renderFilterHeader` |
| 221–223 | function | `poolHasFemale` | `filters/animal-filter-pipeline.js` | `pruneChildFilters`, `renderFilterHeader`, `renderActionsBar` |
| 225–229 | function | `recheckStatusActive` | `filters/animal-filter-pipeline.js` | `clearIncludeRechecksIfHidden`, `activeFilterLabels`, `renderFilterHeader`, `renderAnimalList` |
| 231–233 | function | `clearIncludeRechecksIfHidden` | `filters/animal-filter-pipeline.js` | `activeFilterLabels`, `renderFilterHeader`, `renderAnimalList` |
| 236–252 | function | `pruneChildFilters` | `filters/animal-filter-pipeline.js` | `tileToggle`, `renderFilterHeader`, `renderShowingLine`, `dropStaleSelectedGroups` |
| 254–262 | function | `resetFilterRows` | `filters/animal-filter-pipeline.js` | `renderFilterHeader` |
| 264–288 | function | `activeFilterLabels` | `filters/animal-filter-pipeline.js` | `renderActionsBar` |
| 290–331 | function | `liveGroupCardStats` | `filters/animal-filter-header.js` | `buildLiveGroupFilterCard` |
| 339–347 | function | `tileToggle` | `filters/animal-filter-header.js` | `buildLiveGroupFilterCard`, `renderFilterHeader` |
| 350–360 | function | `tileCheckbox` | `filters/animal-filter-header.js` | `buildLiveGroupFilterCard`, `renderFilterHeader` |
| 362–404 | function | `buildLiveGroupFilterCard` | `filters/animal-filter-header.js` | `renderFilterHeader` |
| 406–666 | function | `renderFilterHeader` | `filters/animal-filter-header.js` | `renderAll` |
| 668–682 | function | `refreshBatchWeightsButton` | `screen/animals-actions-bar.js` | `renderActionsBar`, `renderAnimalList` |
| 684–808 | function | `renderActionsBar` | `screen/animals-actions-bar.js` | `renderAll` |
| 810–897 | function | `renderGroupsList` | `groups/groups-list.js` | `renderGroupsList`, `renderAll` |
| 899–903 | function | `headAndRecords` | `filters/animal-filter-pipeline.js` | `filteredCountLabel` |
| 906–913 | function | `narrowingFilterActive` | `filters/animal-filter-pipeline.js` | `filteredCountLabel` |
| 915–951 | function | `filteredCountLabel` | `filters/animal-filter-pipeline.js` | `renderAnimalList` |
| 955–979 | function | `batchWeightsSubtitle` | `screen/animals-actions-bar.js` | `renderActionsBar` |
| 981–1282 | function | `renderAnimalList` | `list/animal-list.js` | `renderFilterHeader`, `renderAnimalList`, `renderAll`, `renderAnimalsScreen` body (1337), `renderAnimalsScreen` body (1338) |
| 1285–1309 | function | `renderShowingLine` | `list/animal-list.js` | `renderAll` |
| 1312–1318 | function | `dropStaleSelectedGroups` | `screen/animals-screen.js` | `renderAll` |
| 1320–1327 | function | `renderAll` | `screen/animals-screen.js` | `tileToggle`, `renderFilterHeader`, `renderActionsBar`, `renderAnimalList`, `renderShowingLine`, `renderAnimalsScreen` body (1329), `reRenderAll` |
| 1332 | const | `reRenderAll` | `screen/animals-screen.js` | `renderAnimalsScreen` body (1333), `renderAnimalsScreen` body (1334), `renderAnimalsScreen` body (1335), `renderAnimalsScreen` body (1336) |

### `openAnimalSheet` direct local declarations

| Base lines | Kind | Name | Target module | Internal callers / users |
|---|---|---|---|---|
| 2575–3326 | function | `existingAnimal` | `forms/animal-sheet.js` | `openAnimalSheet` body (2583), `openAnimalSheet` body (2588), `openAnimalSheet` body (2592), `openAnimalSheet` body (2597), `openAnimalSheet` body (2616), `openAnimalSheet` body (2617), `openAnimalSheet` body (2625), `openAnimalSheet` body (2651), `openAnimalSheet` body (2652), `openAnimalSheet` body (2666), `openAnimalSheet` body (2677), `openAnimalSheet` body (2683), `openAnimalSheet` body (2701), `openAnimalSheet` body (2761), `openAnimalSheet` body (2764), `openAnimalSheet` body (2796), `openAnimalSheet` body (2831), `openAnimalSheet` body (2835), `openAnimalSheet` body (2842), `openAnimalSheet` body (2862), `openAnimalSheet` body (2895), `openAnimalSheet` body (2921), `openAnimalSheet` body (3081), `openAnimalSheet` body (3085), `openAnimalSheet` body (3086), `openAnimalSheet` body (3099), `openAnimalSheet` body (3107), `openAnimalSheet` body (3269), `openAnimalSheet` body (3286) |
| 2575–3326 | function | `operationId` | `forms/animal-sheet.js` | `openAnimalSheet` body (2701), `openAnimalSheet` body (2796), `openAnimalSheet` body (2895), `renderSirePicker`, `openAnimalSheet` body (3085), `openAnimalSheet` body (3086), `openAnimalSheet` body (3107), `openAnimalSheet` body (3269), `openAnimalSheet` body (3286) |
| 2575–3326 | function | `farmId` | `forms/animal-sheet.js` | `openAnimalSheet` body (3286) |
| 2578 | const | `panel` | `forms/animal-sheet.js` | `openAnimalSheet` body (2579), `openAnimalSheet` body (2580), `openAnimalSheet` body (2581), `openAnimalSheet` body (2592), `openAnimalSheet` body (2597), `openAnimalSheet` body (2625), `openAnimalSheet` body (2657), `openAnimalSheet` body (2672), `openAnimalSheet` body (2723), `openAnimalSheet` body (2822), `openAnimalSheet` body (2823), `openAnimalSheet` body (2879), `openAnimalSheet` body (2895), `openAnimalSheet` body (3078), `openAnimalSheet` body (3082), `openAnimalSheet` body (3084), `openAnimalSheet` body (3086), `openAnimalSheet` body (3107), `openAnimalSheet` body (3269), `openAnimalSheet` body (3284), `openAnimalSheet` body (3286) |
| 2583 | const | `isEdit` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2588), `openAnimalSheet` body (2592), `openAnimalSheet` body (2597), `openAnimalSheet` body (2625), `openAnimalSheet` body (2701), `openAnimalSheet` body (2761), `openAnimalSheet` body (2763), `openAnimalSheet` body (2791), `openAnimalSheet` body (2796), `syncDamHint`, `openAnimalSheet` body (2895), `openAnimalSheet` body (3086), `openAnimalSheet` body (3107), `openAnimalSheet` body (3269), `openAnimalSheet` body (3286), `openAnimalSheet` body (3312) |
| 2584 | const | `unitSys` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2690), `openAnimalSheet` body (2764), `refreshCompositeLotTotal`, `openAnimalSheet` body (2783), `openAnimalSheet` body (2792), `openAnimalSheet` body (3107) |
| 2585 | const | `classes` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2666), `openAnimalSheet` body (2862), `syncDamHint`, `openAnimalSheet` body (2895) |
| 2586 | const | `groups` | `forms/animal-identity-fields.js` | `renderAnimalGroupPicker` |
| 2587 | const | `memberships` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2588) |
| 2588 | const | `currentMembership` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2589) |
| 2589 | const | `previousGroupId` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2728), `openAnimalSheet` body (3286) |
| 2615 | const | `inputs` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2651), `openAnimalSheet` body (2652), `openAnimalSheet` body (2653), `openAnimalSheet` body (2660), `openAnimalSheet` body (2664), `openAnimalSheet` body (2666), `openAnimalSheet` body (2672), `openAnimalSheet` body (2677), `openAnimalSheet` body (2683), `openAnimalSheet` body (2690), `openAnimalSheet` body (2701), `openAnimalSheet` body (2752), `openAnimalSheet` body (2764), `refreshCompositeLotTotal`, `openAnimalSheet` body (2780), `openAnimalSheet` body (2781), `openAnimalSheet` body (2783), `openAnimalSheet` body (2796), `openAnimalSheet` body (2835), `openAnimalSheet` body (2842), `updateBirthDateHint`, `openAnimalSheet` body (2860), `openAnimalSheet` body (2862), `openAnimalSheet` body (2866), `syncDamHint`, `openAnimalSheet` body (2893), `openAnimalSheet` body (3069), `openAnimalSheet` body (3070), `openAnimalSheet` body (3081), `openAnimalSheet` body (3082), `openAnimalSheet` body (3085), `openAnimalSheet` body (3099), `openAnimalSheet` body (3107), `openAnimalSheet` body (3286), `openAnimalSheet` body (3311) |
| 2616 | const | `sexState` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2660), `openAnimalSheet` body (2664), `openAnimalSheet` body (3286) |
| 2617 | const | `kind` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2625), `openAnimalSheet` body (2862), `openAnimalSheet` body (3311), `openAnimalSheet` body (3312) |
| 2619–2622 | const | `kindBar` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2625) |
| 2623 | const | `kindButtons` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2625), `openAnimalSheet` body (3312) |
| 2624 | let | `syncKind` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2625), `openAnimalSheet` body (3312), `openAnimalSheet` body (3323) |
| 2653–2656 | const | `tagRow` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2657), `openAnimalSheet` body (3312) |
| 2671 | const | `classFilterSlot` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2672), `openAnimalSheet` body (2862) |
| 2697–2700 | const | `lotTotalEl` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2701), `refreshCompositeLotTotal` |
| 2701–2722 | const | `compositeBlock` | `forms/animal-identity-fields.js` | `openAnimalSheet` body (2723), `openAnimalSheet` body (3312) |
| 2728 | const | `groupSelection` | `forms/animal-identity-fields.js` | `renderAnimalGroupPicker`, `openAnimalSheet` body (2752) |
| 2729–2733 | const | `groupPicker` | `forms/animal-identity-fields.js` | `renderAnimalGroupPicker`, `openAnimalSheet` body (2823) |
| 2734–2750 | function | `renderAnimalGroupPicker` | `forms/animal-identity-fields.js` | `renderAnimalGroupPicker`, `openAnimalSheet` body (2751) |
| 2759 | const | `weightRecords` | `forms/animal-weight-fields.js` | `openAnimalSheet` body (2761), `openAnimalSheet` body (3107) |
| 2760 | const | `editWeightToday` | `forms/animal-weight-fields.js` | `openAnimalSheet` body (2761) |
| 2761 | const | `latestW` | `forms/animal-weight-fields.js` | `openAnimalSheet` body (2763), `openAnimalSheet` body (2764), `openAnimalSheet` body (2792), `openAnimalSheet` body (2796) |
| 2763 | const | `editMissingWeight` | `forms/animal-weight-fields.js` | `openAnimalSheet` body (2791), `openAnimalSheet` body (2796) |
| 2769–2779 | function | `refreshCompositeLotTotal` | `forms/animal-weight-fields.js` | `openAnimalSheet` body (2780), `openAnimalSheet` body (2781), `openAnimalSheet` body (2782) |
| 2791 | const | `needsRecordedWeight` | `forms/animal-weight-fields.js` | `openAnimalSheet` body (2796) |
| 2792–2794 | const | `currentWeightText` | `forms/animal-weight-fields.js` | `openAnimalSheet` body (2796) |
| 2796–2821 | const | `weightRow` | `forms/animal-weight-fields.js` | `openAnimalSheet` body (2822), `openAnimalSheet` body (3312) |
| 2829 | const | `allAnimals` | `forms/animal-dam-fields.js` | `openAnimalSheet` body (2830), `openAnimalSheet` body (2831), `openAnimalSheet` body (2862), `listedSires`, `updateSireSummary`, `openAnimalSheet` body (3107) |
| 2830 | const | `females` | `forms/animal-dam-fields.js` | `openAnimalSheet` body (2831), `openAnimalSheet` body (2835) |
| 2846–2849 | const | `birthDateHint` | `forms/animal-dam-fields.js` | `openAnimalSheet` body (2850), `updateBirthDateHint` |
| 2850 | const | `birthDateLabel` | `forms/animal-dam-fields.js` | `openAnimalSheet` body (2866) |
| 2851–2859 | const | `updateBirthDateHint` | `forms/animal-dam-fields.js` | `openAnimalSheet` body (2860), `openAnimalSheet` body (2861) |
| 2866–2878 | const | `damRow` | `forms/animal-dam-fields.js` | `openAnimalSheet` body (2879), `syncDamHint`, `openAnimalSheet` body (3312) |
| 2881 | let | `damHintEl` | `forms/animal-dam-fields.js` | `syncDamHint` |
| 2882–2892 | const | `syncDamHint` | `forms/animal-dam-fields.js` | `openAnimalSheet` body (2893), `openAnimalSheet` body (2894) |
| 2921–2927 | const | `sireSelection` | `forms/animal-sire-fields.js` | `listedSires`, `updateSireSummary`, `renderSirePicker`, `openAnimalSheet` body (3069), `openAnimalSheet` body (3070) |
| 2929–2932 | const | `sireModeBar` | `forms/animal-sire-fields.js` | `renderSirePicker`, `openAnimalSheet` body (3072) |
| 2933–2936 | const | `sireListContainer` | `forms/animal-sire-fields.js` | `renderSirePicker`, `openAnimalSheet` body (3072) |
| 2937–2940 | const | `sireSummary` | `forms/animal-sire-fields.js` | `updateSireSummary`, `openAnimalSheet` body (3072) |
| 2942–2949 | function | `listedSires` | `forms/animal-sire-fields.js` | `renderSirePicker` |
| 2950–2955 | function | `labelForAnimal` | `forms/animal-sire-fields.js` | `updateSireSummary`, `renderSirePicker` |
| 2956–2961 | function | `labelForBull` | `forms/animal-sire-fields.js` | `updateSireSummary`, `renderSirePicker` |
| 2962–2976 | function | `updateSireSummary` | `forms/animal-sire-fields.js` | `renderSirePicker` |
| 2978–3065 | function | `renderSirePicker` | `forms/animal-sire-fields.js` | `renderSirePicker`, `openAnimalSheet` body (3066) |
| 3072–3077 | const | `sireRow` | `forms/animal-sire-fields.js` | `openAnimalSheet` body (3078), `openAnimalSheet` body (3312) |
| 3083 | const | `certSlot` | `forms/animal-sheet.js` | `openAnimalSheet` body (3084), `openAnimalSheet` body (3085) |
| 3283 | const | `statusEl` | `forms/animal-sheet.js` | `openAnimalSheet` body (3284), `openAnimalSheet` body (3286) |
