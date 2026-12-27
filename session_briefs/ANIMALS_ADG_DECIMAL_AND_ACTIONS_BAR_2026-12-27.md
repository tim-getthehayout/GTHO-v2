# Animals: calf daily-gain decimal fix + one consolidated Actions bar (filters with filters, actions with actions)

- **Status:** LOCKED, ready for GTHO Build
- **Date:** 2026-12-27
- **Base:** `main` @ `b9053bace07441d685bc697bd16338cb611f4348` (live `b2026-12-27.1331-b9053ba`)
- **Branch:** `fix/animals-adg-decimal-and-actions`
- **Scope:** client-only. Zero migrations, zero schema change, zero connector/edge change. `RELEASED_SCHEMA_VERSION` stays 78, `HELD_SCHEMA_VERSIONS` stays `[]`.
- **Sources:** Tim `t2740u` (9:18 AM ET, "The calf weight batch will not accept 1.5 when trying to run it."), `t2742u` (9:21 AM ET, consolidate actions with the Treatments row, call it "Calf Weight Adjust"), `t2743u` (9:21 AM ET, "Record birth and assign calf should also be consolidated"), `t2744u` (9:22 AM ET, "Filters go with filters and actions with actions").
- **Why one PR:** both changes touch `src/features/animals/index.js` and the Animals screen layout. One branch, one Design pass.

---

## Part A — `1.5` is rejected in Estimate unweaned weights

### A1. Root cause (confirmed by reproduction)

The sheet rebuilds its whole panel on every keystroke in its number inputs. A `type="number"` input reports `value === ""` while its text is an incomplete number such as `"1."`. The rebuild stores that empty string and writes it back into the new input, so the decimal point disappears. The next digit lands straight after the whole part.

Reproduction on a scratch copy of `b9053bace074` (Chrome, 390×844, imperial demo farm, calf run-rate field starting at `2.00`):

| Key typed | Field value after key |
|---|---|
| `1` | `1` |
| `.` | `1` (decimal dropped) |
| `5` | `15` |

`15` lb/day is above the 11.02 lb/day (5 kg/day) maximum, so the sheet shows "⚠ Enter a daily gain above 0 and at most 11.02 lb/day." and disables Save. Setting the whole value at once (`fill('1.5')`) works and gives proposed weights 217 / 228, so parsing, bounds, and `step` are not the problem.

Citations in `src/features/animals/unweaned-adg-sheet.js`:

- Run-rate inputs (calf / lamb / kid): created at lines 233–238 (`type: 'number'`, `step: '0.01'`, no `min`); `input` listener at lines 240–243 stores `input.value` and calls `renderBody()`.
- `renderBody()` at line 179 calls `clear(panel)` at line 210 and recreates every input; lines 300–306 restore focus afterwards.
- Same trap in the same sheet:
  - Starting-weight input (needs-start rows): lines 352–358 (`step: '0.1'`), `input` listener lines 360–364 calls `renderBody()`. Typed `85.5` became `855`.
  - Proposed-weight override input: lines 390–396 (`step: '0.1'`), `input` listener lines 401–404 calls `renderBody()`. Typed `185.5` became `1855`.
- Not affected: the note input is `type: 'text'` (lines 416–421) and its listener (lines 424–427) does not rebuild. Typed `1.5` stayed `1.5`.

Not the cause: HTML5 step validation. None of these inputs sets `min`, so the step base is 0 and `1.5` is a valid multiple of `0.01` and of `0.1`. There is no `<form>`, no `checkValidity`/`reportValidity`, and no `novalidate` in the sheet. JS validation (`isValidAdgKgDay`, `src/features/animals/unweaned-adg.js` lines 176–178: finite, > 0, ≤ 5 kg/day) accepts 1.5 lb/day and 1.5 kg/day. Migration `078` CHECK constraints (`> 0 AND <= 5` kg/day) accept it too.

### A2. Sibling inputs checked

| Input | Where | Result |
|---|---|---|
| Settings → Farm Settings ADG defaults (calf/lamb/kid) | `unweaned-adg-sheet.js` lines 598–605, `step: '0.01'`, no `input` listener, read on Save at lines 619–639 | **No bug.** Typed `1.5` stayed `1.5`; Save stored `0.680389…` kg/day (= 1.5 lb/day). |
| Batch weights sheet per-animal inputs | `src/features/animals/index.js` line 2279, `step: 'any'`, no rebuild on input | **No bug.** Typed `185.5` stayed `185.5`. |
| Sheet note field | text input | No bug. |

### A3. Required fix (behavior, client-only)

1. In the Estimate unweaned weights sheet, typing a decimal into the run-rate inputs, the starting-weight inputs, and the proposed-weight inputs must keep the decimal point and every digit, in the order typed. `1.5`, `1.75`, `2.0`, `0.5`, `2.25`, `0.35`, and `.5` must all be enterable by keyboard.
2. While the user is typing in one of those inputs, that input element must not be removed or replaced, and focus must stay in it. Live updates that today depend on the rebuild (proposed weights, days, status text and icon, Adjusted state, Reset visibility, Save enabled state, the validation alert, the "save as defaults" checkbox, needs-start selectability) must still update as the user types, without replacing the focused input.
3. Keep `type="number"` and the existing `step` values. Add `inputmode="decimal"` to the run-rate, starting-weight, and proposed-weight inputs, and to the three Settings → Farm Settings ADG default inputs, so phones show a decimal keypad. No `min`/`max` attributes are added.
4. Do not change parsing, bounds, rounding, unit conversion, save behavior, notes text, or the all-or-nothing write.
5. On blur/`change`, existing formatting may normalize the text (for example `1.50`), but must not change the numeric value.
6. An intermediate `"1."` must not flash the invalid-rate alert in a way that sticks; once the value is complete and valid, no alert shows and Save is enabled when at least one row is selected.

### A4. Unit tests (new file `tests/unit/animals/unweaned-adg-decimal-input.test.js`)

Use keyboard-like sequential entry, not a single assignment of the final string: for each character, set the field to the text typed so far as the browser exposes it (for a number input, an incomplete `"1."` reads as `""` with `validity.badInput === true`; the test must model that), then dispatch `input`.

For the calf run-rate input, and repeated for lamb and kid when shown:
- Type `1`, `.`, `5` → field text `1.5`; the same element is still in the document (`isConnected`) and is `document.activeElement`; no `adg-error` alert; Save enabled.
- Same for `1.75`, `2.0`, `0.5`, `2.25`, `0.35`.
- Proposed weight for the ready calf equals start + days × rate for the typed rate (imperial: 1.5 lb/day), within display rounding.
- Save writes `source: 'adg_estimate'` records computed from `1.5`.
- Boundaries: `0` and a negative value show the invalid-rate alert and disable Save; `11.02` lb/day accepted in imperial; a value above `11.02` rejected; metric farm: `5` accepted, `5.01` rejected, `1.5` accepted.
- Starting-weight input: type `8`, `5`, `.`, `5` → `85.5`, element kept, row becomes selectable.
- Proposed-weight input: type `1`, `8`, `5`, `.`, `5` → `185.5`, element kept, row shows Adjusted (✎ icon + text).
- `checkValidity()` is `true` on each of these inputs with `1.5`.
- Settings ADG calf default: `1.5` saves (regression guard, already passes).

---

## Part B — Animals screen: filters with filters, actions with actions

### B1. Today on `b9053bace074` (`src/features/animals/index.js`)

Container order (lines 127–132): `filterWrap` (`.agc-wrap`) → `adgConfirm` → `configRow` (Classes / Treatments / AI Sires, lines 122, 646–651) → `groupsCard` → `showingWrap` → `animals-list`.

Action buttons scattered today:

| Button | Current place | Lines | Handler to keep |
|---|---|---|---|
| Estimate unweaned weights | own row `.adg-open-row` inside the filter block, under the group cards (only when `isUnweanedAdgReleased()`) | 409–418 | `openUnweanedAdgSheet({ operationId, confirmEl: adgConfirm })` |
| Print preg-check worksheet (`animals-preg-worksheet`) | inside the status chips row when Pregnancy Check is off (line 531); in the protocol row when Pregnancy Check is on (line 567) | 521–531, 567 | `openPregWorksheet({ pregnancyCheckOn, species, groupIds })` with copies of the current selections |
| Preg check settings (`animals-preg-check-settings`) | protocol row, only when Pregnancy Check is on, `arePregCheckSettingsReleased()` and a farm settings row exists | 559–566 | `openPregCheckSettingsDialog(farmSettingsRow, () => renderAll())` |
| Assign newborn to dam | right side of `.animals-filter-actions`, beside Reset / Clear search | 624–630 | `openAssignBabySheet({ operationId })` |
| Record a birth | same | 631–637 | `openRecordBirthSheet({ operationId, farmId })` |
| + Add animal | same | 638–641 | `openAnimalSheet(null, operationId, farmId)` |
| Classes / Treatments / AI Sires | `configRow` | 648–650 | `openClassesManager`, `openTreatmentsManager`, `openAISiresManager` |
| Batch weights | own row under the "N animals" count inside `animals-list` | 943–969 | opens `openGroupWeightsSheet` with active, non-archived animals in the current filtered list, in list order; disabled with aria-label/title when none |

Measured baseline (Chrome, seeded demo farm, imperial, light):

| Viewport | Estimate row | filter-actions row (Reset/Clear + birth actions) | Classes/Treatments/AI Sires row | Batch weights row |
|---|---|---|---|---|
| 390×844 | 44 px (+8 px margins) | 96 px (birth actions wrap onto 2 lines) | 28 px | 44 px |
| 1280×800 | 36 px (+8 px margins) | 28 px | 28 px | 36 px |

On 390×844 the Print preg-check worksheet button is cut off at the right edge of the horizontally scrolling status chips ("Print preg" visible).

Controls that stay where they are (filters or per-item controls, not screen actions): group cards including their Edit / Split / Cull buttons, species / class / status / missing-weight chips, the protocol summary text, search, Reset, Clear search, the Showing line with Clear, the GROUPS card header with Show archived and **+ Add group** (it belongs to the GROUPS section), archived-group Reactivate / Delete, per-animal Edit / Weight / Treatment / Breeding / BCS, and Show archived animals.

### B2. Locked layout

1. **Filters block** (`filterWrap`): group cards, species chips, class chips, status chips (Open, Confirmed bred, Pregnancy Check), protocol summary text when Pregnancy Check is on, missing-weight chip, search, Reset, Clear search. **No action buttons inside it.** Remove the `.adg-open-row` (lines 409–418), remove Print preg-check worksheet and Preg check settings from the chips/protocol rows, and remove Assign newborn to dam, Record a birth, and + Add animal from `.animals-filter-actions`. `.animals-filter-actions` keeps Reset and Clear search only.
2. **Actions bar**: one container, `data-testid="animals-actions-bar"`, `role="group"`, `aria-label="Animals actions"`, in the current `configRow` slot (after `adgConfirm`, before `groupsCard`). Replace `configRow`'s content with this bar. Style: `display: flex; flex-wrap: wrap; gap: 6px; align-items: center;`, keep `margin-bottom: 8px`. Buttons wrap onto more lines when needed; zero horizontal overflow at 390 and 1280.
3. **Order in the bar (locked):**
   1. `+ Add animal` — `btn btn-green btn-xs` (primary)
   2. `Record a birth` — `animals-record-birth`
   3. `Assign newborn to dam` — `animals-assign-newborn`
   4. `Batch weights` — `animals-batch-weights-open`
   5. `Calf Weight Adjust` — `animals-unweaned-adg-open` (only when `isUnweanedAdgReleased()`)
   6. `Print preg-check worksheet` — `animals-preg-worksheet` (only when the status chips row is shown, that is `showStatus`, same as today)
   7. `Preg check settings` — `animals-preg-check-settings` (only when it shows today: Pregnancy Check on, settings released, farm settings row exists)
   8. `🐄 Classes`
   9. `💉 Treatments`
   10. `🐂 AI Sires`
4. **Consistent sizing:** every button in the bar uses `btn-xs` (Classes / Treatments / AI Sires size today). `+ Add animal` keeps `btn-green`; all others `btn-outline`. `white-space: nowrap` on each. Keep each button's existing `data-testid`, label (except the rename), disabled state, `aria-label`, and `title`.
5. **Rename:** `adg.open` in `src/i18n/locales/en.json` line 3303 changes from "Estimate unweaned weights" to **"Calf Weight Adjust"**. That one key labels the Animals button, the Settings → Tools button (`tools-section.js` line 83), and the sheet heading (`unweaned-adg-sheet.js` line 212), so all three read "Calf Weight Adjust". Leave `adg.toolsTitle` (Tools row heading) unchanged.
6. **Batch weights behavior preserved:** it still acts on the active, non-archived animals matching the current filters, including search, in current list order, with the same subtitle, aria-label, title, and disabled state. Search input today re-renders only the list (`index.js` line 604: `renderAnimalList()`), so the moved button must still update on every search keystroke: either compute the eligible animals and labels at click/refresh time from current state, or refresh the actions bar from the search `input` handler. Typing a search that matches nothing must disable it; clearing the search must re-enable it.
7. Remove the `animals-batch-weights-row` wrapper from the list. The count line stays the first child of `animals-list`, childless, followed by the Show archived animals toggle (when released) and the sort header.
8. The saved-confirmation `adg-confirm` stays between the filters block and the actions bar.
9. Culls view: Record a birth and Assign newborn to dam stay visible, as today.
10. Status must not rely on color alone: no change to existing icons/text; `+ Add animal` remains identifiable by its text and `+`.
11. Mobile phone filter scrolling from PR #827 (`.agc-wrap { position: static }` under 899 px, `main.css` lines 6206–6210) is unchanged.

### B3. Existing tests that must be updated (checked on `b9053bace074`)

- `tests/unit/animals/animals-filtered-batch-weights.test.js`
  - Test 2 (lines 247–283): asserts the button is inside `animals-list`, `count.nextElementSibling` is `animals-batch-weights-row`, row next sibling is the archived toggle label, class `btn btn-outline btn-sm`, and the exact `.animals-batch-weights-row` CSS text. Update to: button is inside `animals-actions-bar`, not in `animals-list`; count is still first and childless; class `btn btn-outline btn-xs`; drop or replace the CSS-text assertion with the new bar CSS. Keep "exactly one `animals-batch-weights-open`".
  - Test 3 (lines 285–301): asserts the estimate button is inside `.adg-open-row`. Update to: inside `animals-actions-bar`, label "Calf Weight Adjust"; when 078 is held it is absent and `.adg-open-row` does not exist anywhere.
  - Tests 6, 8, 12 (lines 330–512) check aria-labels and disabled state through search and filters; they should pass unchanged if B2.6 is met. If any fails because of search refresh, fix the refresh, not the assertion.
- `tests/unit/oi-0356-0358-youngstock-birth.test.js` lines 592–615: asserts assign/birth are inside `.animals-filter-actions` and sibling labels equal `['Assign newborn to dam', 'Record a birth', '+ Add animal']`. Update to: both inside `animals-actions-bar`, order `+ Add animal`, `Record a birth`, `Assign newborn to dam`; keep `btn-outline`, `btn-xs`, nowrap, click opens sheets, visible on Culls.
- `tests/unit/oi-0353-herd-field-workflow.test.js` lines 565–580: asserts the worksheet button is inside `animals-status-chips` when Pregnancy Check is off, and inside the protocol element's parent when on. Update to: in both states it is inside `animals-actions-bar` and not inside `animals-status-chips` or the protocol row; click still opens `preg-worksheet-sheet`.
- `tests/unit/animals/animals-preg-check-filter.test.js` line 167: only asserts `animals-preg-check-settings` exists after turning on Pregnancy Check. Should pass; if it checks placement, it must be in `animals-actions-bar`.
- `tests/unit/unweaned-adg-078-released.test.js` lines 250–254 and `tests/unit/unweaned-adg-078-held.test.js` lines 103–108: presence/absence by testid. Should pass unchanged.
- `tests/unit/manual-group-weights.test.js` line 23, `manual-treatment-manager.test.js` line 11, `manual-ai-sire-registration.test.js` lines 9 and 13, `manual-schema-gate.test.js` line 30, `manual-retained-text.test.js` line 36: open by testid or button text. Should pass unchanged.
- No test asserts the literal "Estimate unweaned weights". Release-note pins: `tests/unit/oi-0352-app-updates-whats-new.test.js` (expected `RELEASE_NOTES` array, latest id `2026-12-27`) and `tests/unit/mobile-header-pwa-pr-a.test.js` lines 85–87 must be updated for the new highlights in B5.
- No e2e spec references these buttons or rows.

### B4. New tests for Part B

- One `animals-actions-bar` exists; its buttons in order match B2.3 for the default view with females present and 078 released.
- `.agc-wrap` contains none of these testids (the group-card Edit / Split / Cull buttons stay on the cards and are allowed): `animals-unweaned-adg-open`, `animals-preg-worksheet`, `animals-preg-check-settings`, `animals-assign-newborn`, `animals-record-birth`, `animals-batch-weights-open`, and no button labeled `+ Add animal`, `Classes`, `Treatments`, `AI Sires`.
- `.animals-filter-actions` contains exactly Reset and Clear search.
- `animals-list` contains no `animals-batch-weights-open`.
- Pregnancy Check on: Print preg-check worksheet and Preg check settings are in the bar; protocol summary text stays in the filters block.
- No females in pool (status row hidden): Print preg-check worksheet absent, as today.
- Each button opens the same sheet/dialog as before.
- Search narrows the list, then Batch weights opens only the matching active animals; search with no match disables it.

### B5. Bundled docs (same PR)

- `session_briefs/ANIMALS_ADG_DECIMAL_AND_ACTIONS_BAR_2026-12-27.md`: this brief, verbatim.
- `PROJECT_CHANGELOG.md`: one row dated 2026-12-27 describing both parts, client-only, schema constants unchanged.
- `src/data/release-notes.js`: add to the existing `2026-12-27` entry (do not add a new date, ids must stay unique and dates strictly descending):
  - "Estimate unweaned weights, now called Calf Weight Adjust, accepts decimal daily gains such as 1.5 when you type them."
  - "On Animals, filters are together at the top and every action, including Add animal, Record a birth, Assign newborn to dam, Batch weights, Calf Weight Adjust, Print preg-check worksheet, Classes, Treatments and AI Sires, is together in one row below the filters."
  - Update the pinned expectations in `tests/unit/oi-0352-app-updates-whats-new.test.js` and `tests/unit/mobile-header-pwa-pr-a.test.js`.
- PR body docs line: `Docs: session_briefs/ANIMALS_ADG_DECIMAL_AND_ACTIONS_BAR_2026-12-27.md`.

---

## Evidence required (Playwright, exact head)

Directory `/workspace/gtho-evidence/animals-adg-decimal-and-actions/`, seeded demo farm with `@example.com` only, imperial, with unweaned calves.

Matrix: 390×844 and 1280×800, light and dark.

1. Animals screen before (base `b9053bace074`) and after: record the vertical distance from the top of the group cards to the first animal row, the height of each removed row, and the height of the new actions bar. After must be smaller on 390×844. `maxHorizontalOverflowPx: 0`.
2. After: filters block has no action buttons; one actions bar with the locked order; full "Print preg-check worksheet" label visible.
3. Pregnancy Check on: protocol text in filters, Print preg-check worksheet and Preg check settings in the bar.
4. **Decimal typing, key by key** (`pressSequentially`, not `fill`): open Calf Weight Adjust, clear the calf daily gain, type `1.5`. Field shows `1.5`, focus stays, no alert, Save enabled, proposed weights match 1.5 lb/day. Repeat `1.75`, `0.5`, `2.25`. Then Save and confirm the saved `adg_estimate` weights.
5. Starting weight and proposed weight typed with a decimal (`85.5`, `185.5`) keep the decimal.
6. Settings → Farm Settings calf ADG default typed `1.5` and saved (regression).
7. Batch weights from the bar after a search opens only matching animals; Batch weights input typed `185.5` keeps the decimal.
8. `consoleErrors: []`, `pageErrors: []`.

## Gates

Box full suite via `/workspace/gtho-test/run-pr.sh` in UTC and America/New_York, lint, build, calc index check, onboarding bundle checks, hooks. Client-only: no migration, no edge redeploy. Design PASS is the merge gate.
