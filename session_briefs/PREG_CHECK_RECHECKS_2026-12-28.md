# Preg-check worksheet: Include rechecks (2026-12-28)

**Status:** LOCKED (ready for build). Revised after Tim `t2759u` (Dec 28, 2026, 4:58 PM ET) and Tim's card `t2762s10926` (Dec 28, 2026, 5:03 PM ET). This replaces all earlier versions of this brief.
**Base:** `main` after the print-pagination PR merges. Line references below are to `main` @ `411f5f3aa85a` (schema 79, `RELEASED_SCHEMA_VERSION = 79`). Client-only. No migration, no SQL, no schema, connector or edge-function change.
**Branch:** `feat/preg-check-rechecks`, cut from `main` after `fix/print-worksheet-pagination` merges.
**Suggested PR docs line:** see "Docs" at the end.

## 1. Request and decisions

Tim (`t2754u`, Dec 28, 2026, 4:40 PM ET):

> "I would also like to include a preference in teh preg check settings to include "rechecks" which would be animals already confirmed as bred but that have not given birth. IN this case we coiuld just print "re-check" in teh bottom of teh ID box"

Tim's answers on card `t2758s10907` (Dec 28, 2026, 4:56 PM ET):

1. **Q1 C:** a checkbox each time, not saved. Client-only on schema 79. No `farm_settings` change and no localStorage.
2. **Q2 C:** every list.
3. **Q3 A:** mixed into the usual group and tag order, matching the chute.
4. Defaults stand: the checkbox starts **unchecked**, and rechecks **count in the header total**.

Tim (`t2759u`, Dec 28, 2026, 4:58 PM ET, Phone):

> "Maybe the checkbox should be next to the pregnancy check pill so that the animals for recheck can be shown or hidden there? Might be confusing on the report print dialog"

The checkbox moves to the Animals filters. There is no rechecks checkbox in the worksheet or print dialog.

Tim on card `t2762s10926` (Dec 28, 2026, 5:03 PM ET):

> "Drop the panel's pills and print exactly the Animals list I filtered"

## 2. Checkbox on the Animals screen

- Add an **"Include rechecks"** control to the Animals filter block (`filterWrap`, `.agc-wrap`, `src/features/animals/index.js:119`), in the status chips row (`animals-status-chips`, `:476-518`), **immediately after the Pregnancy Check pill** (`animals-chip-status-pregnancy-check`, `:506-517`).
- Follow "Filters go with filters and actions with actions." The checkbox is a filter, so it stays in the filter block. Do not put it in the actions bar (`:619-741`). "Print preg-check worksheet" stays in the actions bar (`:704-715`).
- Use a native `<input type="checkbox">` wrapped in a `<label>` with the visible text **"Include rechecks"**. Do not nest it inside the Pregnancy Check pill. Suggested test id: `animals-include-rechecks`. Keyboard: Tab to it and Space to toggle. Restore focus to it after `renderAll()` rebuilds the filters, as the group tiles do (`:289-303`). Give the label a tap area of at least 44px on mobile.
- **Visibility:** show the checkbox only while **Pregnancy Check**, **Open** or **Confirmed bred** is active (§4). Hide it when none of those status pills is active. This follows the existing pattern of showing Pregnancy Check details only while that pill is on (`:520-546`) and showing the Missing weight pill only when it applies (`:549-572`). When the last of those pills is turned off, clear the checkbox.
- **Not saved.** Keep the value in a local variable inside `renderAnimalsScreen` (`:104`), initialized to `false`, not in the module-level filter state (`:76-95`), which survives leaving and reopening Animals. Every new visit to Animals starts unchecked. The filter **Reset** button also clears it (`resetFilterRows`, `:237-244`), as does pruning that clears the status filters (`:234`).
- The value stays the same during the visit across re-renders, data updates, search, and opening and closing the worksheet.
- Do not save it anywhere: no `farm_settings`, no `user_preferences`, no localStorage, no sessionStorage, no animal writes.
- **Desktop and mobile:** both use this same `filterWrap`. Animals has no separate mobile filter drawer. On phones (`<= 899px`) the filter block scrolls with the page (`src/styles/main.css:6345-6352`); on desktop it is sticky (`:4610`). Keep that behavior.
- The status chips row does not wrap and scrolls horizontally (`.agc-chips-scroll`, `main.css:4612`). Allow this status row to wrap when the checkbox is shown, so the checkbox and its label are fully visible at 390px without horizontal scrolling. Do not cause page-level horizontal overflow.
- **No rechecks checkbox in the worksheet or print dialog**, whether opened from Animals or from Reports (`src/features/reports/index.js:672-678`).
- Do not change either Preg check settings screen.
- Add the new strings to `src/i18n/locales/en.json`.

## 3. Who is a recheck

An animal is a recheck when all of the following are true:

1. **She is in the existing worksheet base pool** (`selectWorksheetFemales`, `preg-worksheet.js:71-83`): not bulk (`isBulk !== true`), `active !== false`, no `cullDate`, `sex === 'female'`, and class role cow, heifer, ewe or doe (`:20`). Sold and dead animals are recorded through the cull sheet, which sets `active: false` and `cullDate` (`src/features/animals/cull-sheet.js:248`). On the Animals screen she must also pass the other Animals filters: group or Culls, archived, species, class, missing weight, and search (`src/features/animals/index.js:926-988`).
2. **`animal.confirmedBred === true`.** Only the current flag counts. There is no preg-check result history. A breeding record's `confirmed_date` does not make an animal a recheck.
3. **No later birth.** If `confirmedBredDate` is set, exclude her when either of these exists:
   - an `animal_calving_records` row with `damId === animal.id` whose `calvedAt` is **after** `confirmedBredDate`, including stillbirths;
   - an animal with `damId === animal.id` whose `birthDate` is **after** `confirmedBredDate`, whether or not that offspring is still active.

   Compare calendar dates with the existing `toDateOnly` (`src/calcs/bull-exposure.js:183-193`), as `latestCalvingDate` does (`:540-549`). Only strictly later dates exclude her. A birth before the confirmation date is from an earlier pregnancy and does not exclude her. A birth on the same calendar day does not exclude her. A calving or offspring record with no usable date is ignored for this check.
4. **If `confirmedBredDate` is null or empty, trust the flag:** she is a recheck if she passes 1 and 2 (`hasConfirmedBredDateMissing`, `bull-exposure.js:753-755`).

Do not apply exposure or preg-check protocol thresholds to rechecks. She is already confirmed, so she does not need a recorded exposure.

Search the **full** `animals` list for offspring, before applying the base-pool filters. Offspring are usually calves, lambs or kids and are not in the base pool themselves. `loadWorld()` already loads `animals` and `calvingRecords` (`preg-worksheet.js:201-222`).

This rule only decides which animals are **added and marked as rechecks** on the Animals screen. It does not remove any other animal from the Animals list or from the worksheet. Do not change `pregnancyCheckAnimalIds`.

This is a read-only calculation. Do not change `confirmedBred` or any other stored data.

## 4. Behavior on the Animals screen

The status filter is at `src/features/animals/index.js:960-977`. Pregnancy Check takes precedence over Open when both are selected. Pregnancy Check and Confirmed bred exclude each other (`:498-514`).

| Animals status filter | Unchecked | Checked |
|---|---|---|
| **Pregnancy Check** (with or without Open) | Exactly today's list: animals due for a preg check. No "Re-check" marker. | Today's list plus every eligible recheck that passes the other Animals filters, each marked "Re-check". |
| **Open** only | Exactly today's list. No "Re-check" marker. | Today's list plus every eligible recheck that passes the other Animals filters, each marked "Re-check". |
| **Confirmed bred** (with or without Open) | Exactly today's list. No "Re-check" marker. | Today's list plus any eligible recheck not already shown, and mark each eligible recheck "Re-check". Confirmed-bred animals are normally already shown here. |
| **No status filter** | Exactly today's list. No "Re-check" marker. | Checkbox hidden. Exactly today's list. |

- **When the checkbox is unchecked, the Animals list is unchanged and no row is marked "Re-check".** Checking and then unchecking returns the Animals list to exactly that state. The worksheet opened from Animals still prints the filtered Animals list (§4a), whether the checkbox is checked or not.
- Add rechecks inside the status-filter step, before the search filter (`:979-988`), so search still applies.
- **De-duplicate by animal id.** An animal never appears twice.
- **Row marker:** add a small outlined text badge **"Re-check"** next to the animal's name (`:1098-1109`), test id `animal-recheck-{id}`. The word identifies the row. Do not rely on color.
- **Counts:** the Animals list count (`animals-filtered-count`, `:1016-1031`) includes rechecks, because it counts the filtered list. Batch weights continues to act on the filtered list, so it also includes visible rechecks (`:1032`).
- Only rechecks get the marker. Regular animals never get it.

## 4a. Worksheet opened from Animals

Today the Animals actions bar opens the worksheet with only `pregnancyCheckOn`, `species` and `groupIds` (`src/features/animals/index.js:710-714`), and the worksheet builds its own pool (`src/features/animals/preg-worksheet.js:55-111`, `:258-278`). Replace that for the Animals entry point.

**Source: pass the visible row IDs.** `renderAnimalList` keeps a copy of the IDs of the final filtered list it just rendered, together with the IDs of the rows it marked "Re-check" (`src/features/animals/index.js:914-988`). This includes changes made by search, which re-renders only the list (`:581`). When the user taps "Print preg-check worksheet", pass that snapshot, plus the filter summary, to `openPregWorksheet`, for example:

```js
openPregWorksheet({
  fromAnimals: {
    animalIds: [...visibleAnimalIds],
    recheckIds: [...visibleRecheckIds],
    filters: [...activeFilterLabels],
  },
});
```

- The worksheet looks up those IDs and prints **exactly those animals**, one row each. It does not call `selectWorksheetFemales` and does not apply any further filtering.
- **Print exactly what's shown, even if the list contains non-breeding animals**, such as bulls, calves, bulk lots, culled animals, or animals with no class. Do not drop them silently. Make sure rendering and sorting handle an animal with no class or no group.
- The worksheet uses the recheck IDs it was given for the "Re-check" label. It does not recompute which animals are rechecks.
- The snapshot stays the same while the panel is open, including when Blank rows changes. An empty array is a valid snapshot and must not fall back to the old worksheet behavior.
- This applies whether "Include rechecks" is checked or not.

**Panel contents**, in order:
1. Title: "Preg-check worksheet" (`:298`).
2. A short **read-only plain-text summary** of the active filters, for example: **"Printing 23 animals shown on Animals: Pregnancy check, Cattle, Group G-2"**. Test id `preg-worksheet-filter-summary`.
3. Blank rows (`:346-373`), unchanged.
4. The count (`:375-377`).
5. The preview, Print and Close (`:384-406`).

**Do not render** the worksheet's Due / Open / All pills (`preg-worksheet-sets`), species pills (`preg-worksheet-species-row`) or group pills (`preg-worksheet-group-row`, `:328-344`). Remove them from the DOM, not just hide them. There is no rechecks checkbox.

**Filter summary.** List every active Animals filter, in this order, joined by ", ":
- status: Pregnancy Check, Open, Confirmed bred (use the pill labels);
- "Include rechecks", when checked;
- species, using the same labels as the Animals species pills;
- classes, as "Class {name}";
- groups, as "Group {name}", or "Culls";
- "Missing weight", when on;
- the archived-animals toggle, when on, using its label;
- search, as `Search "{text}"`.

With no active filters, write **"Printing 23 animals shown on Animals: no filters"**. Use "1 animal" for one. Render the summary as text nodes.

**Printed header.** Replace the existing herd line (`preg-worksheet.js:148-153`; `animal.worksheetHerd`, `src/i18n/locales/en.json:1626`) with **the same filter summary**, including the count. Do not print the old set label. Let a long summary wrap onto more lines.

**Counts.** The summary, the printed header, the panel count and the Animals list all count the same unique animal rows, **including rechecks**. For the worksheet opened from Animals, the panel count reads "{n} animals" ("1 animal" for one), because the list may include animals that are not breeding females. Blank rows are not counted and stay at the end.

**Empty list.** If the Animals list is empty, disable Print and show the existing "none" message (`preg-worksheet-none`, `:378-382`, `:397`). If the list contains only rechecks, show them and enable Print.

## 4b. Worksheet opened from Reports

See Design defaults (§11a). Reports keeps today's panel and pills.

## 5. Sort

- **Worksheet:** keep the existing sort (`preg-worksheet.js:100-109`): current group name, then species label, then tag or name (numeric, case-insensitive). Add rechecks **before** sorting so they are mixed in with the other animals. No separate recheck section.
- **Animals list:** keep the user's current sort (`src/features/animals/index.js:1000-1014`; default Tag / ID). Mix rechecks into that order. Do not change the Animals screen's sorting.

## 6. "Re-check" label

- The ID box is the first cell, **Tag / Name** (`preg-worksheet.js:177-178`, `tagNameText` `:138-144`).
- In a recheck row, render the existing tag/name text and, below it, a block element with the exact text **Re-check**, for example `<div class="preg-ws-recheck">Re-check</div>`.
- Print it in **small bold black text** (8pt, font-weight 700, `#000`) on its own line at the bottom of the Tag / Name cell. It must sit below the tag/name without overlapping it, including when a long tag/name wraps. The row may grow taller than the existing 0.42in cell height.
- **Show the same label in the on-screen preview.** The preview is a clone of the print root (`:384-390`). Put the label's base rule outside `@media print` so it is visible in both. On screen, the label may inherit the preview's text color so it stays readable in dark mode; in print it is black.
- The word itself identifies the row. Do not rely on color, shading or an icon. Tim has difficulty distinguishing some colors, and the worksheet prints in black and white.
- Regular rows keep their current markup.

## 7. Edge cases

- **Calf with no dam link:** an unassigned newborn has no `damId` and no calving record naming it (`src/features/animals/dam-assignment.js:40-51`), so the dam's flag is not cleared. Do not guess a dam. The dam still prints as a recheck until the newborn is assigned. Once assigned, the existing birth flow clears her flag (`src/features/animals/calving-sync.js:78-81`).
- **Due date has passed:** if she is still confirmed bred and no later birth is recorded, she is still a recheck. There is no cutoff.
- **Other filters:** group, species, class, missing-weight and search filters on the Animals screen apply to rechecks exactly as they apply to other animals. The worksheet prints the resulting list.
- **Open or aborted on a later check:** there is no abortion record. The user unticks "Confirmed bred", and she is no longer a recheck.
- **Birth recorded normally:** the calving sheet and the newborn-linking flow already clear `confirmedBred` (`src/features/health/calving.js:348-350`, `calving-sync.js:78-81`). The birth check in §3 only covers stale data.

## 8. Tests

Fixtures use placeholder data only. If an email is ever needed, use `@example.com`.

**8.1 Unit tests** (e.g. `tests/unit/preg-check-rechecks.test.js`):
- **Rule:** confirmed bred with no calving after the confirmation date → in. A calving after the confirmation date → out. An offspring with that `damId` born after the confirmation date, with no calving record → out. A calving before the confirmation date → in. Confirmed bred with no confirmation date → in (trust the flag). Culled → out. Inactive → out. Also: not confirmed → out; bulk, male, and non-breeding roles → out. (These exclusions apply only to adding and marking rechecks.)
- **Edge cases:** an unassigned calf does not remove the dam; a recheck past her due date is still in.
- **De-duplication:** each animal id appears once in the Animals list and in the worksheet.
- **Sort:** rechecks and other animals are mixed into group → species → tag order on the worksheet, regardless of the Animals list sort.

**8.2 DOM tests** (jsdom, real Animals screen, Reports and worksheet):
- The checkbox is a native checkbox with the accessible name "Include rechecks", inside `filterWrap` immediately after the Pregnancy Check pill, and not in the actions bar. It starts unchecked.
- It is hidden when no status pill is active, and visible for Pregnancy Check, Open and Confirmed bred.
- **Printed rows equal visible rows** for several filter combinations: no status filter; Pregnancy Check; Open; Confirmed bred; species plus group; **class**; **search**; class plus search; missing weight; and Culls. Compare the set of animal rows in `animals-list` with the non-blank rows in `#preg-worksheet-print` and in `.preg-ws-preview`.
- **Non-breeding animals:** with no status filter, a bull, a calf, a bulk lot and an animal with no class that are shown on Animals also appear in the worksheet, without errors.
- **Empty list:** a search that matches nothing opens a worksheet with no animal rows, the existing "none" message, and Print disabled.
- **Pills:** the Due / Open / All, species and group pills are absent when the worksheet opens from Animals, and present and working as before when it opens from Reports.
- **Reports:** the Reports worksheet shows the line "To include rechecks or print a filtered list, use Print preg-check worksheet on Animals." and never adds or marks rechecks, even if "Include rechecks" was checked on Animals earlier.
- **Rechecks on and off:** for Pregnancy Check, Open and Confirmed bred, checked and unchecked, the Animals list matches §4 and the worksheet prints the same rows. Class, group, species, missing-weight and search filters still narrow rechecks.
- **Marker:** when checked, each recheck shows the text "Re-check" in its Animals row and in the first cell of its worksheet row, in both `#preg-worksheet-print` and `.preg-ws-preview`. Regular rows and blank rows do not. When unchecked, no marker appears anywhere.
- **Summary:** the panel summary and the printed header show the same text, naming every active filter, and the printed header does not show the old set label.
- **Persistence:** the checkbox stays checked while switching between those filters and while opening and closing the worksheet. It is unchecked after Reset, after turning off all status pills, and after leaving and reopening Animals. Toggling writes nothing to storage or the store.
- Neither worksheet contains an "Include rechecks" checkbox.
- **Counts:** the printed header, the panel summary, the panel count and the Animals list count include rechecks when on, and all equal the number of non-blank printed rows.

**8.3 Playwright print-to-PDF** (e.g. `tests/e2e/preg-check-rechecks.spec.js`, reusing the setup from `tests/e2e/print-worksheet-pagination.spec.js`):
- On Animals, select Pregnancy Check, a class and a search, and check "Include rechecks". Open the worksheet from the actions bar, then call `page.pdf({ preferCSSPageSize: true })` after `page.emulateMedia({ media: 'print' })`.
- Extract the text with `pdftotext -layout` or pdf.js and assert that **"Re-check"** appears with the recheck animal, that the filter summary appears, and that an animal excluded by the filters does not appear.
- Uncheck the box on Animals, open the worksheet and print again, and assert that "Re-check" does not appear.
- At 390x844, assert that the checkbox and its label are fully visible, and that the page has no horizontal overflow.

**8.4 Time zones:** run the date-sensitive tests in both **UTC** and **America/New_York**. Include a calving timestamp stored at noon UTC (`T12:00:00Z`) and a date-only offspring birth.

**8.5 Regression:** run the existing worksheet and Animals tests (`tests/unit/oi-0353-herd-field-workflow.test.js`, `tests/unit/animals/animals-actions-bar.test.js`) and the pagination tests from the preceding PR. Update existing tests that open the worksheet from Animals and expect its old pills or its old selection (`tests/unit/oi-0353-herd-field-workflow.test.js:580`, `tests/unit/animals/animals-actions-bar.test.js:218`). If the pagination test opens the worksheet from Animals, seed or filter so that it still prints at least 80 animals across multiple pages. Tests run on the box with `/workspace/gtho-test/run-pr.sh`, not on OmarchyHomelab.

## 9. Evidence to attach to the PR

- Desktop (1440x900) screenshot of the Animals screen with "Include rechecks" checked next to Pregnancy Check, showing a "Re-check" row and the list count.
- Mobile (390x844) screenshot of the same Animals filters and list.
- Desktop and mobile screenshots of the worksheet opened from Animals, showing the filter summary, no pills, and the "Re-check" label in the preview.
- One screenshot of the worksheet opened from Reports, showing its existing pills and the new note.
- One PDF page (or a PNG of it) showing the filter summary in the header and "Re-check" at the bottom of the Tag / Name cell.
- No real personal email addresses in any screenshot or PDF.

## 10. Docs to bundle in the code PR

- Copy this brief to `session_briefs/PREG_CHECK_RECHECKS_2026-12-28.md`.
- `V2_UX_FLOWS.md` §14.7b and the Animals filters description: describe the "Include rechecks" checkbox on Animals, which animals it adds, which filters it applies to, the "Re-check" label, and that it is not saved. Describe that the worksheet opened from Animals prints exactly the filtered Animals list and shows a filter summary, and that the worksheet opened from Reports keeps its own pills.
- `PROJECT_CHANGELOG.md`: one row. The preg-check worksheet opened from Animals now prints exactly the filtered Animals list, and the Animals filters have an "Include rechecks" checkbox that adds confirmed-bred females who have not given birth, labelled "Re-check". Client-only, no migration, schema stays 79.
- `PROJECT_STATUS.md`: note the change and its state.
- `src/data/release-notes.js` (What's new): one farmer-facing line, e.g. "The preg-check worksheet on Animals now prints exactly the animals you're viewing, and an Include rechecks checkbox adds animals already confirmed bred that have not given birth."

## 11. Sequencing and limits

- Build off `main` **after** the print-pagination PR (`fix/print-worksheet-pagination`, brief `session_briefs/PRINT_WORKSHEET_PAGINATION_FIX_2026-12-28.md`) merges.
- This change touches the same worksheet. Add only the new CSS needed for the checkbox and the "Re-check" label. **Do not change the print CSS from the pagination brief**: leave its overflow and height rules, `@page pregWorksheet`, the 0.5in margins, the repeating header and the unsplit rows as they are. Do not set a fixed height or overflow that could clip rows.
- No migration, no schema change, no data writes, and no deploy beyond the normal Pages publish after merge.

## 11a. Design defaults

- **Worksheet opened from Reports** (`src/features/reports/index.js:672-678`): keep today's panel, with its Due / Open / All, species and group pills, its default list, its selection, its counts and its printed header, unchanged. It does not include rechecks and shows no "Re-check" labels. Add one plain line under the title: **"To include rechecks or print a filtered list, use Print preg-check worksheet on Animals."** This is a Design default, not a decision for Tim.
- The worksheet panel is reused between openings (`preg-worksheet.js:245-256`). Opening it from Reports after opening it from Animals, or the reverse, must show the correct mode.
- The worksheet opened from Animals uses the word "animals" in its counts.

## 12. Open product questions

None.

## Docs

Docs: session_briefs/PREG_CHECK_RECHECKS_2026-12-28.md (bundled V2_UX_FLOWS.md, PROJECT_CHANGELOG.md, PROJECT_STATUS.md, What's new).
