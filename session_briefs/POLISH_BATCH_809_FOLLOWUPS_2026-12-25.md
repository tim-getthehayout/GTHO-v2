# #441 polish batch: Confirm time / hidden buttons, OI-0363 remaining empty close observations, Move Step 3 Recovery Window cutoff, Field Mode animal label (LOCKED)

**Status:** LOCKED (Dec 25, 2026, ~6:15 PM ET). Ready for GTHO Build off `main` `aa0e1203e9b122f64c583b7deec7965bff2bc90e` (PR #809 merged and live, stamp `b2026-12-25.1904-aa0e120`).
**Source:** Orchestrator `ask-ahdgfb` queue keep-moving check, Dec 25, 2026, 6:03 PM ET: lock the next unblocked `#441` batch (`## Up next` item 1 follow-ups from shipped PRs) and hand it to GTHO Build. Code/client-only polish needs no Tim card.
**Base:** `main` `aa0e1203e9b122f64c583b7deec7965bff2bc90e`. Every `file:line` below was read from that tree (box worktree `/tmp/gtho-inspect-aa0e1203`, `git rev-parse HEAD` = `aa0e1203…`; Forgejo `origin/main` = `aa0e1203e9b122f64c583b7deec7965bff2bc90e`).
**Branch:** one branch, `fix/polish-batch-809-followups`.
**Surface:** **Client-UI & tests only — zero gtho-mcp / supabase / onboarding impact.** No SQL, no migration, no schema bump (`RELEASED_SCHEMA_VERSION = 75` at `src/data/schema-release.js:30`, `HELD_SCHEMA_VERSIONS = []` at `:219`), `TOOL_VERSION` stays `'16'` (`src/features/connector/server/config.js:21`), no prod data writes, **no `gtho-mcp` redeploy**.
**Import check (Design, `aa0e1203`):** static import walk from `supabase/functions/gtho-mcp/index.js` (181 modules) and `supabase/functions/gtho-onboarding/index.js` (212 modules). None of the files this batch touches is reachable from either: `src/styles/main.css`, `src/ui/explicit-observation-time.js`, `src/features/events/move-wizard.js`, `src/features/events/prior-window-offer.js`, `src/features/events/submove.js`, `src/features/events/no-pasture.js`, `src/features/events/index.js`, `src/features/observations/_shared.js`, `src/features/observations/post-graze-card.js`, `src/features/field-mode/index.js`, `src/features/animals/animal-label.js`.
**Open questions:** none. Every included item has one unambiguous fix (§6).

---

## 1. Hidden buttons stay visible: "Confirm time" and Save during a plausibility warning — FIX

### 1.1 Where (current lines on `aa0e1203`)
- `src/styles/main.css:579` `.btn { display: block; … }`, `:617` `.btn-sm { display: inline-block; … }`, `:624` `.btn-xs { display: inline-block; … }`.
- `src/styles/main.css:659-660`: comment "A class that sets display would override the browser [hidden] rule." and `.card[hidden] { display: none; }`. The same pattern exists for other classes (`:409`, `:3439`, `:4944`, `:5021`, `:5232`, `:5262-5267`, `:5471`).
- `src/ui/explicit-observation-time.js:8` builds the button `btn btn-outline btn-xs`; `:16` sets `confirm.hidden = !historical || state.explicitTimeDate === dateInput.value || !timeInput.value;`.
- `explicitObservationTime` is used by `src/features/feed/pool-forms.js:20`, `src/features/feed/check.js:145`, `src/features/events/edit-feed-check.js:350`, `src/features/events/feed-entry-inline-form.js:342`.

### 1.2 Bug (verified)
The PR #809 evidence `/workspace/gtho-evidence/feed-check-drop-zero-pools/01-new-check-drops-zero.png` (390×844) shows the readback "Time: 15:00" (time already confirmed) **and** a visible "Confirm time 15:00" button under it. The code sets `confirm.hidden = true`, but `.btn-xs`/`.btn` set `display`, which beats the browser's `[hidden] { display: none }`.

Design measured computed `display` of `hidden` elements in headless Chrome against the built `aa0e1203` CSS, at 390×844 and 1280×800:

| Element (class) | `hidden` → computed display today |
|---|---|
| `button.btn.btn-outline.btn-xs` (Confirm time, assistant Retry/End) | `inline-block` (visible) |
| `button.btn.btn-outline.btn-sm`, `button.btn.btn-green.btn-sm` | `inline-block` (visible) |
| `button.btn.btn-green` (Save on pool check, delivery, sub-move, Move wizard) | `block` (visible) |
| `button.btn.btn-red` (Close event) | `block` (visible) |

So the same bug hits every `.btn` that is hidden through the attribute:
- **Save stays visible next to "Fix" / "Save anyway"** when a plausibility warning shows, because the forms hide Save with `saveBtn.hidden = true`: `src/features/feed/pool-forms.js:137` and `:160`, `src/features/feed/delivery.js:578`, `src/features/events/close.js:237`, `src/features/events/submove.js:355`, `src/features/events/move-wizard.js:728`. The warning is meant to replace Save (`plausibility-warning.js:51-54`).
- Assistant panel `Retry` (`src/features/assistant/client/panel.js:88`) and `End` (`:116`) are `btn btn-outline btn-xs` created with `hidden: true`, so they show when they should not.
- Header `Assistant` button (`src/ui/header.js:1313-1320`, `btn btn-outline btn-xs`) is set `hidden = true` until mounted.
- The codebase already knows this: `src/features/onboarding/client/upload-ui.js:120` comment "Shows or hides a button (the hidden attribute alone loses to .btn's display)." and its `shown()` helper also sets inline `display`.

### 1.3 Required fix
Add one rule directly after `.card[hidden]` (`main.css:660`):

```css
/* A .btn sets display, which would otherwise override the hidden attribute
   (Confirm time, Save while a plausibility warning shows, assistant Retry/End). */
.btn[hidden] { display: none; }
```

- Specificity `.btn[hidden]` (0,2,0) beats `.btn`, `.btn-sm`, `.btn-xs` (0,1,0). No `!important` needed. Design verified in the built CSS: every `.btn` variant above computes `display: none` when `hidden`, at 390×844 and 1280×800.
- **Do not** add a global `[hidden] { display: none !important; }`. It would also change non-button elements that are hidden through the attribute today but stay visible because their class sets `display`: onboarding `.btn-row` rows (`upload-ui.js:103,114`, `preview-card.js:190,210`), `.todo-pin-cue` (`todo-sheet.js:197-204`, computed `flex`), `.gtho-ptt-status` (`push-to-talk.js:71,82`, computed `flex`). Those are outside this batch (and onboarding is excluded). Leave them as they are and list them as a follow-up note in the PR body.
- Do not change `explicit-observation-time.js` logic, the readback text, or validation (`validateObservationTime`).
- Do not remove the onboarding `shown()` inline-display workaround.

### 1.4 Edge cases
- Today: Confirm time hidden (readback shown). Historical day with a time not yet confirmed: Confirm time visible. Unchanged logic, now also visually correct.
- Plausibility warning: Save hidden while the warning shows; after "Fix" (dismiss) Save is visible again (`saveBtn.hidden = false`). "Save anyway" still saves.
- Buttons hidden with inline `style.display` are unaffected.

### 1.5 Non-goals
- No global `[hidden]` rule. No change to non-`.btn` hidden elements.

---

## 2. OI-0363 follow-up: remaining empty close observations — FIX

### 2.1 Reference behavior
- Close sheet, `src/features/events/close.js:316-318`: `if (isConfinementLocation(getById('locations', pw.locationId)) || isNoPasturePw(pw)) continue;` then writes the close observation. So confinement and 100% stored windows get **no** close observation.
- Move wizard, `src/features/events/move-wizard.js:1074-1080`:
  ```js
  const values = postGraze ? postGraze.getValues() : {};
  if (isNoPasturePw(pw) && observationPayloadEmpty(values)) continue;
  createObservation(operationId, pw.locationId, 'close', pw.id, new Date().toISOString(), values);
  ```
  `observationPayloadEmpty` is at `:253-255`. The `no_pasture` case is handled, but a **confinement** source window still gets an empty close observation, because the post-graze card is not rendered for a non-land source (`sourceSkipsResidual`, `:373`), so `values` is `{}`.

### 2.2 Remaining spots (verified on `aa0e1203`)
| Spot | Current code | Problem |
|---|---|---|
| Move wizard confinement | `move-wizard.js:1078` checks only `isNoPasturePw(pw)` | Empty close observation on a confinement source window |
| Prior-stay offer | `prior-window-offer.js:174-177`: `for (const pw of plan.toClose) { closePaddockWindow(…); createObservation(opId, pw.locationId, 'close', pw.id, new Date().toISOString(), {}); }` | Always writes `{}`; no confinement or `no_pasture` check. Used by Move wizard (`move-wizard.js:1179`) and Place wizard (`place-wizard.js:350`) |
| Advance Strip | `submove.js:520-522`: `if (closedId) { createObservation(operationId, openStrip.locationId, 'close', closedId, new Date().toISOString()); }` | No fields (defaults `{}`); no check |
| End strip early | `submove.js:557`: `createObservation(operationId, openStrip.locationId, 'close', openStrip.id, new Date().toISOString());` | No fields (defaults `{}`); no check |

The sub-move **close** path already skips correctly (`submove.js:375`). `submove.js` already imports `isConfinementLocation` (`:19`) and `isNoPasturePw` (`:20`).

### 2.3 Required behavior
Skip writing the close observation (still close the paddock window exactly as today) when the window's location is confinement **or** the window is `no_pasture`, **and** the observation would be empty:
- **Move wizard** `:1078`: change the condition to `if ((isNoPasturePw(pw) || isConfinementLocation(getById('locations', pw.locationId))) && observationPayloadEmpty(values)) continue;`. Import `isConfinementLocation` from `./confinement-forage-ui.js` (as `close.js:26` does). Keep the existing `no_pasture` rule exactly, including the mixed-source case where post-graze values are copied onto every closed window (`tests/unit/oi-0363-no-pasture-badge-close-hint.test.js:307-322` expects that).
- **prior-window-offer.js** `:176`: the payload is always `{}`, so write the close observation only when `!(isConfinementLocation(getById('locations', pw.locationId)) || isNoPasturePw(pw))`. Add the two imports.
- **submove.js** `:521` and `:557`: same guard on `openStrip` (payload always empty).
- Ordinary grazing windows keep today's behavior: they still get their (possibly empty) close observation.
- Move `observationPayloadEmpty` only if needed; do not change its meaning.

### 2.4 Edge cases
- Prior-stay offer ends an event whose open windows are a mix of grazing and confinement/`no_pasture`: only the grazing windows get the empty close observation.
- Advance Strip on a normal strip: unchanged (empty close observation still written).
- Existing stored empty close observations are not touched (no backfill, no prod write).
- `isNoPasturePw` reads camelCase `noPasture` only (`no-pasture.js:7`); store rows are camelCase. No change.

### 2.5 Non-goals
- No change to the Close sheet, the sub-move close path, window closing, feed close readings, or group-window plans.
- No data cleanup of old rows.

---

## 3. PR #784 follow-up: Move Step 3 Recovery Window "60" box cut off at 375px — FIX

### 3.1 Where (current lines on `aa0e1203`)
- `src/features/observations/_shared.js:307-329` `renderRecoveryWindow`: min input (`:308-313`, `obs-compact-input`, `data-testid="obs-card-recovery-min"`), "–", max input (`:314-319`, `obs-card-recovery-max`), "days" (`:326`), in a row `display: flex; align-items: center; gap: 8px` (`:322`).
- `.obs-compact-input` `src/styles/main.css:1448-1459` sets no width, so each number input keeps its default size (about 20 characters).
- Used by the post-graze card (`post-graze-card.js:34`: Move wizard Step 3, Close event, sub-move close, event detail) and the survey card (`survey-card.js:28`).

### 3.2 Bug (verified on `aa0e1203`, headless Chrome, real `renderPostGrazeCard` inside `.sheet-panel` > `.close-open-section`)
Each recovery input is **254px** wide on phones (245px at 1280). Measured:

| Viewport | Section right | Min input | Max input | "days" | Sheet panel scrollWidth / clientWidth |
|---|---|---|---|---|---|
| 375×667 | 344 | 53–307 | 331.9–585.9 | 593.9–619.3 | 604 / 345 |
| 390×844 | 358.4 | 53.6–307.6 | 332.5–586.5 | 594.5–619.9 | 604 / 359 |

At 375 the max box starts at the sheet edge, so "60" and the box are cut off; at 390 the max box is partly visible and "days" is off. The sheet scrolls sideways. Same on the survey card.

### 3.3 Required fix
- Add a class `obs-recovery-input` to both recovery inputs in `renderRecoveryWindow` (`_shared.js:309` and `:315`), keeping `obs-compact-input` and the test ids.
- Add CSS after `.obs-compact-input:focus` (`main.css:1465-1469`):
```css
/* Recovery Window: two default-size number inputs overflow the sheet on phones. */
.obs-recovery-input {
  flex: 1 1 0;
  width: 0;
  min-width: 0;
  max-width: 9rem;
  box-sizing: border-box;
}
```
- Design prototype of exactly this CSS (injected, same DOM), post-graze and survey cards:

| Viewport | Min width | Max right | "days" right | Card right | Panel scrollWidth / clientWidth |
|---|---|---|---|---|---|
| 320×568 | 80.1 | 235.8 | 269.2 | 278.2 | post 309 / 294 (see note), survey 294 / 294 |
| 360×740 | 98.5 | 274.2 | 307.6 | 316.6 | 331 / 331 |
| 375×667 | 105.4 | 288.6 | 322.0 | 331 | 345 / 345 |
| 390×844 | 112.3 | 303.0 | 336.4 | 345.4 | 359 / 359 |
| 430×932 | 130.7 | 341.4 | 374.8 | 383.8 | 396 / 396 |
| 844×390 | 144 | 432.9 | 466.3 | 733 | 680 / 680 |
| 1280×800 | 144 | 760.9 | 794.3 | 1061 | 680 / 680 |

Note: at 320 the post-graze **Residual Height** input (`.input-suffix`, right 321.8 vs panel right 307.2) still overflows. That is a separate pre-existing issue, **not** in this batch; do not change residual inputs.
- Values, labels, test ids, and `getValues()` unchanged. Desktop inputs become 144px wide (9rem) instead of 245px; that is acceptable, both values and "days" stay visible.

### 3.4 Non-goals
- No change to residual height, notes, or other observation inputs.
- PR #784 landscape legend sideways swipe: **not included** (§6).

---

## 4. OI-0361: Field Mode animal label falls back to `A-` plus a short id — FIX

### 4.1 Where (current lines on `aa0e1203`)
- `src/features/field-mode/index.js:395` (Field Mode Record Heat animal list): `const tag = animal.tagNum ||` followed by the template `A-` + first five id characters + `;` shown as the row title (`:408`); second line `[animal.name, groupName]` (`:399`). Code: `` animal.tagNum || `A-${animal.id.slice(0, 5)}` ``.
- `src/features/field-mode/index.js:429` (Record Heat step 2): same fallback; label rendered at `:440-442` as the tag, then ` — ` and the name when a name exists.
- These are the only two `A-` + id-slice fallbacks left in `src/` (`rg 'A-\$\{' src`).
- `OPEN_ITEMS.md` OI-0361 (`:278-288`): "Follow the OI-0228 rule (tag, then name, then EID, then "Unnamed") when scheduled."

### 4.2 Required behavior
- Use `animalDisplayName(animal)` from `src/features/animals/animal-label.js:9-12` (tag, then name, then EID, then "Unnamed"; trims; never an id). Import it in `field-mode/index.js`.
- List row (`:395`): title = `animalDisplayName(animal)`. Second line keeps `groupName`; include `animal.name` only when the title is not already that name (so a nameless-tag animal named "Daisy" does not read "Daisy" twice).
- Step 2 (`:429`, `:441`): label = `animalDisplayName(animal)`, followed by ` — ${animal.name}` only when `animal.name` is non-empty and differs from the display name.
- An animal with a tag shows exactly what it shows today.
- Search (`:378-382`) and sort (`:385`) unchanged.

### 4.3 Non-goals
- No change to other Field Mode tiles or to the Animals screens.

---

## 5. Tests and evidence

### 5.1 Unit tests (new file `tests/unit/polish-batch-809-followups.test.js`, or one file per item)
1. **Hidden buttons (CSS + DOM):**
   - CSS source guard: `main.css` contains `.btn[hidden]` with `display: none`, and does **not** contain a global `[hidden] { display: none !important`.
   - jsdom: historical-date feed pool check with a confirmed time → the "Confirm time" button has `hidden === true`; with an unconfirmed time → `hidden === false`. (jsdom does not apply `main.css`, so the visual proof is the CSS guard plus Playwright.)
   - Plausibility: when a warning renders, the form Save has `hidden === true`; after Fix, `false`.
2. **Close observations:**
   - Move wizard from a confinement source writes **no** close observation; existing OI-0363 tests (`oi-0363-no-pasture-badge-close-hint.test.js`) stay green unchanged, including the mixed-source case.
   - `applyPriorWindowEnds` closing an event with a confinement window and a `no_pasture` window writes no close observation for those; a grazing window still gets its empty close observation.
   - Advance Strip and End strip early on a `no_pasture` strip write no close observation; on a normal strip they still do.
3. **Recovery Window:** `renderRecoveryWindow` min and max inputs carry `obs-recovery-input`; CSS guard for the rule (`flex: 1 1 0`, `min-width: 0`, `max-width: 9rem`). Existing observation-card tests unchanged.
4. **Field Mode label:** list row and step 2 for an animal with no tag but a name show the name (not `A-…`); no tag, no name, with EID shows the EID; none of the three shows "Unnamed"; with a tag shows the tag; no rendered text matches `/^A-/` or contains the id slice; name not duplicated.

### 5.2 Playwright evidence (390×844, plus 375×667 for item 3)
Save under the PR evidence folder, with `measurements.json`:
1. `01-confirm-time-hidden-390x844.png`: new Feed pool check on a historical day with confirmed time. Readback "Time: 15:00" shown, **no** "Confirm time" button. Measure button `hidden` and computed `display`.
2. `02-confirm-time-shown-390x844.png`: historical day, time entered but not confirmed → "Confirm time" visible.
3. `03-plausibility-save-hidden-390x844.png`: a plausibility warning showing Fix / Save anyway with the form Save hidden.
4. `04-move-step3-recovery-375x667.png` and `05-move-step3-recovery-390x844.png`: Recovery Window shows min, "–", max "60", and "days" fully inside the card. Measure right edges of max input and "days" ≤ card right; panel `scrollWidth === clientWidth`.
6. `06-field-mode-heat-unnamed-tag-390x844.png`: Field Mode Record Heat list and step 2 for an animal without a tag; no `A-` text.
- `consoleErrors: []`, `pageErrors: []`. Fixture data only; no real personal emails.

### 5.3 Suites
Box full suite UTC and America/New_York via `/workspace/gtho-test/run-pr.sh`. No zone-sensitive logic changes.

---

## 6. Excluded candidates (and why)
- **PR #798 `#4950` follow-ups:** gap before `■ Archived` already fixed by Reports Hub Phase 3 (PR #800, `gap: 6px` at `main.css:5359-5364`, pinned by `reports-hub-phase3.test.js:438-445`). CSV float tails shipped in PR #805 (`src/utils/csv.js:34`). Archived pasture "Not eligible" and archived batch label on Stored feed trace were settled as **no change** in the PR #805 batch brief. Nothing left.
- **PR #780 OI-0360** (3 `Pacific/Kiritimati` UTC+14 noon-Z failures): `OPEN_ITEMS.md:267` says "needs a Design decision"; it is app date behavior in lactation/calving (`calving-sync.js`), not a clean client polish fix. Excluded.
- **`valueBatchQuantity`** (`src/calcs/farm-nutrient-balance.js:49-57`) latent null DM %: `farm-nutrient-balance.js` is reachable from `gtho-mcp` (and `gtho-onboarding`), and a fix changes nutrient numbers. Excluded from this client-only batch.
- **PR #784 landscape legend sideways swipe:** accepted trade-off of Amendment 2 Option A (§14.1); changing it would trade legend width against the NNF strip height. Not clean; leave.
- **Optional Move Step 3 same-day arrival < departure warning prominence:** **CLOSED 2027-01-01:** superseded by #863 (OI-0365), which links the close and new-start times and makes Save reject a mismatch.
- **Item #5b (OI-0326 B + OI-0223):** already shipped (`e8d51eea`, Dec 23, 2026, "Add farm time zone picker and plural feed-unit labels"; `src/features/settings/farm-timezone.js`). The derived `lactating` OI tracking note is a docs item, not client polish.
- Parked/gated, untouched: `OI-0221` / `stored-feed-budget.js`, `OI-0316`, `OI-0234`, `#453`, 8 older `unit_snapshot = null` zero rows backfill, branded `mcp.getthehayout.com`, `OI-0359`.

## 7. Non-goals and hard exclusions
- Zero diffs under `src/features/connector/`, `supabase/`, `src/features/onboarding/`.
- Constants unchanged: `RELEASED_SCHEMA_VERSION` 75, `HELD_SCHEMA_VERSIONS` `[]`, `TOOL_VERSION` `'16'`.
- No `gtho-mcp` or `gtho-onboarding` redeploy.
- Color-vision rule: no new status cue relies on color alone (this batch adds none).
- Privacy: fixture data only; placeholder `@example.com` only.
- Follow-up note only (not this PR): non-button elements hidden by attribute but visible because their class sets `display` (onboarding `.btn-row` rows, `.todo-pin-cue`, `.gtho-ptt-status`); Residual Height overflow at 320px.

## 8. Docs and `## Docs` block for the PR
Build bundles this brief verbatim as `session_briefs/POLISH_BATCH_809_FOLLOWUPS_2026-12-25.md`, adds a `PROJECT_CHANGELOG.md` top row, and adds a plain-language highlight to `src/data/release-notes.js` for the ship date (items 1, 3 and 4 are farmer-visible). The PR body must contain `## Docs`:

```
## Docs
Docs: Design brief session_briefs/POLISH_BATCH_809_FOLLOWUPS_2026-12-25.md (#441 polish batch: .btn[hidden] so Confirm time and Save hide correctly; OI-0363 follow-up skip empty close observations on confinement / 100% stored windows in the Move wizard, prior-stay offer and Advance Strip; Move Step 3 Recovery Window fits at 375px; OI-0361 Field Mode animal label uses tag, name, EID, "Unnamed") + PROJECT_CHANGELOG.md top row + src/data/release-notes.js highlight. Client-UI and tests only; no SQL, no migration; RELEASED_SCHEMA_VERSION stays 75; no gtho-mcp redeploy.
```

## 9. Open questions
None. No Tim decision needed.
