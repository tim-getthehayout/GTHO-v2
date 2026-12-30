# Edit paddock window: preserve saved heights and clarify the Trampled (%) error

**Status:** LOCKED (ready for build). GTHO Design, Wednesday Dec 30, 2026.
**Source:** Design-logged non-blocking review follow-ups (approved housekeeping). #852 comment `5278`, follow-ups 1 and 5 (also #852 BLOCK comment `5274`: saving Edit re-rounded residual 10 cm to 9.906 cm). #857 comment `5307`, follow-up 1 (stale 081 comment). Queue context: `#441` Up next, remaining follow-ups from shipped PRs.
**Inspected:** main `d369d72ab3c6f1d0c2e9bd54b0c5dc3ea2ee2e15`. Line numbers below refer to this commit. `RELEASED_SCHEMA_VERSION = 81`, `HELD_SCHEMA_VERSIONS = []` (`src/data/schema-release.js:38,280`).
**Branch:** `fix/preserve-edited-observation-heights`, cut from current `main`. **One PR** on one branch.
**Scope:** client-only. No migration, no `supabase/` change, no `src/calcs/` change, no connector change, no edge redeploy, no driver publish, no production data write. Schema stays 81.
**Decisions for Tim:** none.

## 1. Goal

If a farmer opens a saved grazing observation and saves another change, the stored height must stay exactly what it was. Also make the Trampled (%) error explain that only whole numbers are accepted, and correct the stale comment about migration 081.

## 2. What exists today

- `src/features/observations/_shared.js:47-50`: `heightInputToCm` parses the input, returns `null` for NaN or values ≤ 0, and otherwise converts imperial inches to cm.
- `src/features/observations/_shared.js:56-60`: `cmToDisplay` shows imperial heights to one decimal (`toFixed(1)`); metric shows the stored value. Imperial is the default when no unit system is set (`_shared.js:25-28`).
- `src/utils/units-core.js:32,56-70`: length conversion uses factor `0.393701`. 10 cm displays as **3.9 in**; saving 3.9 stores **9.905994650762889 cm**. The #852 review recorded exactly this in Chromium (`/workspace/gtho-reviews/pr852/residual-light.json`). A tiny positive height such as 0.1 cm displays as 0.0 in, and saving it unchanged currently stores `null`.
- Post-graze card: `src/features/observations/post-graze-card.js:28-34` seeds residual height from the saved value, then `postGrazeHeightCm`, then the farm default. Line `54` always converts the displayed input back to cm.
- Pre-graze card: `src/features/observations/_shared.js:90-95` shows `forageHeightCm` through the same `cmToDisplay`; `src/features/observations/pre-graze-card.js:44` converts it back the same way. This card is in the same Edit dialog.
- Survey card: `src/features/observations/survey-card.js:41-53` uses the same shared row and conversion. `src/features/surveys/index.js:339-350` opens existing survey entries in it, and `src/features/locations/index.js:721-725` rebuilds bulk-survey cards from draft readings.
- Edit paddock window: `src/features/events/edit-paddock-window.js:187-197` (pre-graze) and `:260-270` (post-graze) load saved observations. `persistObservationCard` (`:54-85`) writes the whole `card.getValues()` through `update` (`:62-63`).
- Edit save paths: the pre-graze card Save (`edit-paddock-window.js:204-223`), the post-graze card Save (`:276-295`), the main Save, which writes both cards (`:426-444`, button `:465-470`), and blur auto-save on the date and area fields (`:457-462`). Changing only notes or Trampled (%), or just leaving a date field, therefore changes saved heights.
- No-pasture and confinement windows skip observation writes on the main Save (`edit-paddock-window.js:425-426`).
- Trampled (%): `src/i18n/locales/en.json:583` says `"tramplePctRangeError": "Enter a percentage from 0 to 100"`. The field accepts only whole numbers 0–100 (`_shared.js:473-475`), so 33.5 is rejected with a message that doesn't explain why. The message is shown in `_shared.js:484,497,516` with the ⚠ icon and `role="alert"` (`:445-453`). `tests/unit/trample-pct-closeout-validation.test.js:36` pins the old text.
- Stale comment: `src/entities/paddock-observation.js:91` says `// 081 is held: trample_pct is only sent once schema 81 is released.` Schema 81 has been live since #857.

## 3. Exact changes

1. **Shared preservation helper** in `src/features/observations/_shared.js`. Add one small helper that remembers an initial height and the input that displays it. Capture the input's actual `.value` immediately after the input is created (for example, inside `renderResidualHeight` at `:337-350` and `renderForageStateRow` at `:90-95`).
2. **Unchanged height.** On read, if the initial height is a finite number **> 0**, the input is not `validity.badInput`, the current input value is not empty, and the current value equals the captured initial displayed value, return the **exact initial cm value**. Treat values as equal when the strings are identical or when both parse as the same finite number (so retyping `10` as `10.0` in metric keeps the original). Compare final input values; do not depend only on whether an input event fired, because tests and code can set values directly.
3. **Changed height.** In every other case return the existing `heightInputToCm(input.value, unitSys)` result, unchanged.
   - Clearing the field still returns `null`.
   - Typing a different positive number converts as today: 5 in → `5 / 0.393701` = `12.699993142003702` cm; 12 cm in metric → 12.
   - Zero, negative, and unparseable input keep today's behavior.
   - An initial value that is null, missing, empty, zero, or negative keeps today's behavior.
   - If the farmer changes the value and then restores the originally displayed value before saving, the field again equals its initial display, so return the original cm value.
4. **Apply to all three observation cards**, using the same helper:
   - `post-graze-card.js:54`: `residualHeightCm`.
   - `pre-graze-card.js:44`: `forageHeightCm`.
   - `survey-card.js:44`: `forageHeightCm`.
   Apply the helper whenever the card was rendered with a positive initial height, including a farm default residual or a value carried into a wizard. An untouched default is then saved as the default itself (10 cm stays 10 cm instead of becoming 9.906 cm). This is the same rule everywhere and needs no new option on the cards. A blank new card behaves as today.
5. **Edit saves.** All Edit paths (both small card Save buttons, main Save, blur auto-save) go through the cards' `getValues()`, so they must all preserve untouched heights. Each height is independent: changing pre-graze height must not change residual height, and vice versa. Keep saving through the existing store and sync queue. `edit-paddock-window.js` is already 510 lines; do not add new logic there unless necessary.
6. **Repeated saves.** Keep the baseline as the value displayed when the card was rendered. Saving the same card more than once, or saving, closing, reopening and saving again, must not change an untouched stored height. If the farmer saves a new value and then saves the same card again without changing it, the same new value is stored again.
7. **Display stays the same.** Leave `cmToDisplay`, `heightInputToCm`, and `src/utils/units-core.js` unchanged. Imperial heights still display with one decimal.
8. **Trampled (%) message.** Change `src/i18n/locales/en.json:583` to: `"tramplePctRangeError": "Enter a whole number from 0 to 100"`. Keep the existing ⚠ icon, `role="alert"`, `aria-invalid`, and save blocking. Use this same text for decimals, out-of-range values, and unparseable input. Blank remains allowed as "Not recorded", and 0 remains a recorded value. Update the pinned text in `tests/unit/trample-pct-closeout-validation.test.js:36`.
9. **Comment only.** Change `src/entities/paddock-observation.js:91` to `// 081 is released: keep the gate so trample_pct is only sent when schema 81 is released.` Do not change line 92 or the release gate.

## 4. Tests and evidence

Write behavioral unit tests; source-text checks alone are not enough. The main regression tests must fail on `d369d72a` and pass with the fix. Add `tests/unit/observation-height-preserve-edit.test.js`, or extend `tests/unit/edit-paddock-window-observations.test.js` and `tests/unit/observation-cards.test.js`.

1. **Imperial residual, each Edit path:** saved residual 10 cm, open Edit, assert the input shows `3.9`. Change only notes, or only Trampled (%), and save through (a) the post-graze card Save, (b) the main Save, and (c) blur auto-save. In each case assert stored `residualHeightCm` is exactly `10`, both locally and in the queued sync write. The other edited field saves normally.
2. **Imperial pre-graze, each Edit path:** saved pre-graze 20 cm displays as 7.9 in. Save through the pre-graze card Save, main Save, and blur auto-save on a closed window, and through the pre-graze card Save and main Save on an open window. Stored `forageHeightCm` stays exactly `20`.
3. **Independent fields:** change only residual to 5 in → residual stores `5 / 0.393701`, pre-graze stays exact. Change only pre-graze to 12 in → pre-graze converts and residual stays exact.
4. **Clear and invalid:** clearing either height saves `null`. Entering 0 or a negative value still saves `null`, as today.
5. **Change and restore; repeated saves:** change residual, then set it back to the initial display, save → original value. Save → close → reopen → save three times → still exact. Save a changed value twice from the same card → both saves store the same converted value.
6. **Metric:** unchanged metric heights stay exact; edited metric height saves the new cm; cleared metric height saves `null`.
7. **Edge values:** previously rounded value 9.906 cm stays 9.906 (no backfill); 0.1 cm imperial, which displays as 0.0, stays 0.1 when untouched; saved null with no default stays null; a new blank card saves null.
8. **Other shared surfaces:** unit checks for Close Event, move wizard, and an existing survey draft in `src/features/surveys/index.js` or the survey card: an untouched initial height returns the exact initial cm, and a newly typed height converts as before.
9. **Trampled (%) error:** entering `33.5`, `-1`, `101`, and simulated unparseable input shows `Enter a whole number from 0 to 100` with the warning icon; Save is blocked and the saved value is unchanged. Blank, 0, and 100 still save as before.
10. **Existing tests:** run `tests/unit/edit-paddock-window-observations.test.js`, `tests/unit/oi-0241-pregraze-edit-save.test.js`, `tests/unit/observation-cards.test.js`, `tests/unit/location-area-field-brc.test.js`, `tests/unit/oi-0278-units-lock.test.js`, `tests/unit/label-533-stored-feed-bale-grazing.test.js`, all `tests/unit/trample-pct-*` tests, and existing survey tests that render `renderSurveyCard`. If an existing test expects an untouched initial height to be converted through the rounded display, update only that expectation to the exact initial value and list it in the PR body. Leave tests for explicitly entered values unchanged.

**Playwright evidence:** local production build with mocked or fixture data, desktop 1280×800 and phone 390×844, imperial units. Record a screenshot and a Playwright trace for:
- Edit paddock window before saving an unrelated note change, and after saving and reopening, together with the stored values read from the local store or fixture (10 cm before and after; 20 cm pre-graze before and after).
- Trampled (%) = 33.5 showing the new error with its icon and text.

Do not write to production. The existing `tests/e2e/edit-paddock-window-observations.spec.js` needs E2E credentials and skips without them; do not treat a skip as evidence. The earlier #852 local harness in `/workspace/gtho-reviews/pr852/` can be reused.

**Gates:**
- **One PR.** All code, tests, and docs for this brief land together.
- Run lint and build, and the full box suite with `/workspace/gtho-test/run-pr.sh <branch>` in UTC and America/New_York.
- **Run every `tests/sql` runner before commit** as required by AGENTS.md item 8: all 15 `tests/sql/run-*.mjs` runners named in `.github/workflows/deploy.yml` under "Disposable unit RLS and integrity SQL tests", in CI order, with `PGLITE_MODULE` pointing at `@electric-sql/pglite@0.5.15`. Report each exit code.
- Any status or error UI **pairs colour with an icon or text**; never use colour alone.
- Use fixture data only. **No real personal emails**; any email in tests or screenshots uses `@example.com`.
- **No migration.**

## 5. Out of scope

- Repairing heights that earlier edits already rounded. That would be a production data write and needs its own Tim card.
- Changing display precision or the unit conversion factors.
- Other numeric edit forms outside the three shared observation cards.
- Calculation changes. Trample, DMI, and NPK formulas stay as they are; they will simply read the unchanged stored height.
- #855 MAP-3 note (wait for real bale-grazing data), boundary import follow-ups from #859, and the unrelated nits from #839, #840, #844, #846, and #851.
- Parked items: branded `https://mcp.getthehayout.com`, OI-0359, OI-0221 / `stored-feed-budget.js`.

## 6. Risks

- **Blocking an intentional edit.** Compare the current input with the initial display on every read, including values set without events. Tests 3 and 4 cover this.
- **Untouched defaults on new close-outs.** New close-outs that keep a positive imperial default will now store the exact default. This is intentional and more accurate than the previous rounded conversion.
- **Concurrent changes while Edit is open.** If another device changes the same height while this dialog is open, saving still writes the value this dialog loaded, as today. No new conflict handling is required.
- **Edge bundles.** A static import scan at `d369d72a` found none of the observation cards or Edit dialog in the Supabase edge functions. `src/entities/paddock-observation.js` is bundled into several functions, but its change is comment-only, so no redeploy is needed. If Build's diff reaches any other server-bundled code, stop and tell Design.
- **Rollback:** revert the single PR. Values saved while it was live remain valid heights.

## Docs

Bundle in the same PR:
- `V2_UX_FLOWS.md` §17.15.1, "§12 Sub-moves — Paddock Window Edit Dialog" (`V2_UX_FLOWS.md:1989`, Save behavior at `:2008`): record that saving keeps an untouched pre-graze or residual height exactly as stored, and that an edited height converts from the entered unit. Add one line to the §7 survey description for the same rule.
- `DOCS_MAP.md:67` (`observations/`, `surveys/`): add this brief.
- `PROJECT_CHANGELOG.md` and `PROJECT_STATUS.md`: record the fix.
- `src/data/release-notes.js`: add to the day's entry: `Saving changes to a grazing record no longer slightly changes a height you didn't edit.`
- This brief lands at `session_briefs/OBSERVATION_HEIGHT_PRESERVE_EDIT_2026-12-30.md`.

PR body `## Docs` line: `Docs: session_briefs/OBSERVATION_HEIGHT_PRESERVE_EDIT_2026-12-30.md (bundled V2_UX_FLOWS.md §17.15.1 and §7, DOCS_MAP.md, PROJECT_CHANGELOG.md, PROJECT_STATUS.md, release notes)`.

## Open product questions

None.
