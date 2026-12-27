# Explicit past-event weight refresh and adjustment

**Status:** LOCKED (ready for build; queued behind Certification Standards PR 2B and the Animals filtered-count indicator). Design, Saturday Dec 26, 2026, about 7:30 PM ET (Orchestrator `ask-vsfz2l` on Tim `t2722u`).
**Source:** Tim `t2722u` (Sat Dec 26, 2026, 6:56 PM ET), relayed by Orchestrator (`ask-vsfz2l`): "I think an explicit way to adjust weights in past events would be useful to have."
**Decision:** Tim locked on card `t2724s10784` (Sat Dec 26, 2026, 7:03 PM ET): "Ship both single past-event Adjust weights and Settings > Tools date-range batch refresh together (recomputing as of each window's leave date)."
**Inspected:** box clone `/workspace/gtho-test/sha-61baa18afaa0`, HEAD `61baa18afaa0222bfe317af6073964e970046f8a` (`main` after PR #818; `RELEASED_SCHEMA_VERSION = 76`, `src/data/schema-release.js:31`).
**Branch:** `feat/past-event-weight-refresh`, cut from `main` after PR 2B (`feat/cert-standards-pr2b-seasons-supplements-attachments`) and `feat/animals-filtered-count-indicator` merge. Neither is touched.
**Scope:** 100% client-only. No SQL, no migration, no `supabase/` change, no `src/data/schema-release.js` change, no MCP / connector catalog change, no edge redeploy. `RELEASED_SCHEMA_VERSION` stays 76, `HELD_SCHEMA_VERSIONS` stays `[]`, `TOOL_VERSION` stays `'16'`.
**Sibling brief:** Bulk unweaned-offspring weight update from daily gain (`t2722u` second request) is a separate brief and is not part of this PR.
**Decisions for Tim:** none. The card locked the scope; everything else below follows existing app behavior.

## 1. What happens today (verified in code)

1. **Closed windows keep a snapshot.** When a group window closes, `closeGroupWindow` (`src/data/store.js:984`) and `splitGroupWindow` (`src/data/store.js:1038`) stamp `headCount` and `avgWeightKg` from the live helpers at the close date, calling them on a copy with `dateLeft: null` and `now: closeDate`. If the live average is not > 0, the old `avgWeightKg` is kept. After that, closed windows read the stored snapshot: `getLiveWindowAvgWeight` returns `gw.avgWeightKg` whenever `gw.dateLeft != null` (`src/calcs/primitives/animal-days.js`, `computeLiveWindowAvgWeight`).
2. **Backdated animal weights do not flow into closed windows.** If a farmer later adds or corrects an `animal_weight_records` row dated on or before a window's leave date, the closed window keeps its old `avg_weight_kg`, and every DMI / AU figure built on it stays on the old weight. There is no explicit way to refresh it.
3. **The old correction path is unreachable.** The Groups section of the event detail sheet lists only open windows (`src/features/events/detail.js:681`, `!gw.dateLeft`), and its **Edit** button (`detail.js:725`) is the only caller of `openEditGroupWindowDialog`. So the closed-window branch of `src/features/events/edit-group-window.js` (editable Head count and Avg weight, lines 72-80 and 154-166) can never be opened by a user. That dialog also **saves on blur** for every field (lines 179-183; FA-17 in `session_briefs/FORM_ENTRY_AUDIT_2026-11-10.md`), and shows the closed weight rounded to a whole unit (`toFixed(0)`).
4. **The past-event detail sheet is read-only.** `src/features/events/rotation-calendar/past-event-detail-sheet.js` opens from any Rotation calendar block (`calendar-grid.js:1931`), past or current (`isOpen = !(pw.dateClosed || event.dateOut)`). It shows group names and head, but no per-window weights and no actions. The Events list rows only navigate to `#/events` (`list-view/events-log.js`), so the calendar sheet is the one past-event detail surface.
5. **Validation.** `src/entities/event-group-window.js` `validate`: `avgWeightKg` must be a number > 0; closed `headCount` must be an integer >= 0.
6. **Units.** `getUnitSystem()` reads `operations.unit_system` (fallback `'imperial'`). Weight factor is `2.20462` lb/kg (`src/utils/units-core.js:30`). `formatMeasure(kg, 'weight', { unitSystem })` (OI-0278) shows short units `lb` / `kg`, with 1 decimal when 0 < value < 10 and 0 decimals otherwise.
7. **Settings > Tools** (`src/features/settings/tools-section.js`) is one card of `tools-row` blocks: backfill calving records, the Calculations link, and the dev-only Dev tools link.

## 2. Calc helper (pure)

New file `src/calcs/past-event-weight-refresh.js`. Pure, store-free; callers pass rows. It reuses `latestWeightForAnimal`, `getLiveWindowAvgWeight`, `isMembershipLive`, `animalHeadCount`, `groupDayDmi`, `mixDay` (from `src/calcs/window-helpers.js` / `src/calcs/primitives/animal-days.js`) and does not change any of them.

### 2.1 `previewClosedWindowWeight(gw, ctx)`

`ctx = { event, memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods, groups, paddockWindows, locations }`.

Returns:

```
{
  windowId, eventId, groupId,
  eventLabel,          // eventDisplayNameFrom(eventId, paddockWindows, id => location name)
  groupName,           // groups name, or t('event.unnamedGroup')
  dateJoined, dateLeft,
  basisDate,           // = gw.dateLeft  (Tim: "as of each window's leave date")
  headCount,           // stored gw.headCount (read only)
  savedAvgWeightKg,    // stored gw.avgWeightKg
  recomputedAvgWeightKg, // number > 0, or null when status = 'no-weights'
  deltaKg,             // recomputed - saved, or null
  savedDmiKgDay, proposedDmiKgDay, dmiDeltaKgDay,  // proposed/delta null when recomputed is null
  status,              // 'changed' | 'up-to-date' | 'no-weights'
  membersConsidered,   // head represented by live members at basisDate
  membersWithoutWeight // head of those members with neither a weight record nor a class default
}
```

Rules:

1. **Only closed windows.** If `gw.dateLeft == null`, throw is not needed; return `null` and callers skip it. Open windows are never listed or written.
2. **Basis date** is `gw.dateLeft`. Do not use `windowBasisDate` here (it falls back to the event's `dateOut` or today for open windows; closed windows already resolve to `dateLeft`).
3. **Recompute** exactly as the close stamp does: `getLiveWindowAvgWeight({ ...gw, dateLeft: null }, { memberships, animals, animalClasses, animalWeightRecords, now: gw.dateLeft })`. This uses each live member's latest weight on or before the leave date (`latestWeightForAnimal`), then the class default (`defaultWeightKg`), and weights bulk lots by their represented head. Membership gating is the existing one: `dateJoined <= basisDate` and (`dateLeft == null` or `dateLeft > basisDate`).
4. **No weights available.** `computeLiveWindowAvgWeight` silently falls back to the stored `gw.avgWeightKg` when no live member exists at the basis date, or when no live member has a weight record or class default. So the helper must detect this itself instead of trusting the returned number. Compute `membersConsidered` = sum of `animalHeadCount` over memberships live at `basisDate` for `gw.groupId`. A member "has a weight" when `latestWeightForAnimal(records, animalId, basisDate)` returns a finite `weightKg`, or its class has `defaultWeightKg > 0`. If `membersConsidered === 0`, or no live member has a weight, set `status = 'no-weights'`, `recomputedAvgWeightKg = null`, and all deltas null. Never propose the stored value back as a "recompute".
5. **DMI preview.** `dmiDay = mixDay(gw, gw.dateLeft)` (the window's last present day). `savedDmiKgDay = groupDayDmi(gw, dmiDay, { ...ctx, head: gw.headCount, avgWeightKg: gw.avgWeightKg }).kg`. `proposedDmiKgDay` is the same call with `avgWeightKg: recomputedAvgWeightKg`. Head is always the stored `gw.headCount`, so the DMI change comes only from the weight. `dmiDeltaKgDay = proposed - saved`. These are full-day estimated DMI rates for that group window, labeled "Est. DMI".
6. **Up to date** is decided on displayed values, in the farm's unit system `us`:
   - `disp(kg)` = the number `formatMeasure` would show: `v = us === 'imperial' ? kg * 2.20462 : kg`; `dp = (Math.abs(v) > 0 && Math.abs(v) < 10) ? 1 : 0`; `Number(v.toFixed(dp))`.
   - `status = 'up-to-date'` when `disp(recomputedAvgWeightKg) === disp(savedAvgWeightKg)`; otherwise `'changed'`.
   - So a difference that rounds away on screen (for example under 0.05 kg when both show 1 decimal, or under 0.5 lb when both show whole lb) is "Up to date".
7. The helper never mutates `gw` or any ctx array.

### 2.2 `listClosedWindowsInRange({ start, end, ...ctx })`

- Includes every `event_group_windows` row with `dateLeft != null` and `start <= dateLeft <= end` (inclusive, `YYYY-MM-DD` string compare), for events that still exist.
- Runs `previewClosedWindowWeight` on each.
- Sort: `dateLeft` descending, then event label, then group name, then `dateJoined`.
- Default range: `end` = `getLocalTodayStr()`, `start` = `addDays(end, -89)` (`src/utils/date-utils.js`), i.e. the last 90 days including today. Both editable.

### 2.3 `manualWeightToKg(inputValue, us)`

- Parse with `Number(String(inputValue).trim())`. Invalid when empty, not finite, or <= 0.
- `kg = us === 'imperial' ? value / 2.20462 : value` (use `convert(value, 'weight', 'toMetric')` on imperial). Store full precision; do not round to whole units.

## 3. Single past-event UX: Adjust weights

### 3.1 Where

In the past-event detail sheet (`past-event-detail-sheet.js`), add a **Group weights** section directly after the Closed / date row of the key fields and before the Pre-graze section. It lists every **closed** group window of that event (`gw.eventId === eventId && gw.dateLeft != null`), sorted by `dateJoined` then group name. This covers closed events and groups that left an event that is still open. If the event has no closed group window, the section is not rendered, so current events with only open groups look exactly as today.

Each row (`data-testid="past-event-weight-row-<gwId>"`):
- Line 1: group name.
- Line 2: `<joined date> – <left date> · <headCount> head · avg <saved avg in farm unit>` (dates via `formatShortDate`).
- A status text from the helper: `Changed since saved` (only when `changed`), `Up to date`, or `No weights available`. Status is text, never color alone.
- Button **Adjust weights** (`btn btn-outline btn-xs`, `data-testid="past-event-adjust-weights-<gwId>"`, `aria-label` "Adjust weights for <group>, <joined> to <left>").

The existing read-only rows, DMI & Grazing section and NPK rows do not change.

### 3.2 Adjust weights sheet

New file `src/features/events/adjust-window-weight.js`, `openAdjustWindowWeightSheet(gw)`, its own sheet (`adjust-window-weight-wrap`, z-index above the past-event sheet). Contents top to bottom:

1. Title **Adjust weights**; subtitle `<group> · <event label> · <joined> – <left>`.
2. Preview block (`data-testid="adjust-weight-preview"`):
   - `Saved avg weight: <saved>`
   - `Head count: <headCount> (not changed)`
   - `Recomputed avg weight as of <left date>: <recomputed>`, or `No weights available` with the hint `No animal in this group had a weight or class default weight on <left date>. Enter a weight manually.`
   - `Change: <delta label>` (see §5).
   - `Est. DMI: <saved DMI> → <proposed DMI> per day (<DMI delta label>)`.
   - When `membersWithoutWeight > 0` and status is not `no-weights`: hint `<N> head had no weight on <left date> and were left out of the average.`
3. Choice, radio group `name="adjust-weight-mode"`:
   - **Recompute from animal weights** (`data-testid="adjust-weight-mode-recompute"`). Default when status is `changed` or `up-to-date`. Disabled when status is `no-weights`.
   - **Manual override** (`data-testid="adjust-weight-mode-manual"`), with a numeric input `Avg weight (<lb|kg>)` (`type="number"`, `inputmode="decimal"`, `min="0"`, `step="any"`, `data-testid="adjust-weight-manual-input"`). Default when status is `no-weights`. The input is prefilled with the saved average shown to the farm's display precision (not rounded to a whole unit beyond that), and is enabled only while Manual override is selected.
4. Inline status line (`role="status"`, `aria-live="polite"`) for validation and results.
5. Buttons: **Save** (`btn btn-green`, `data-testid="adjust-weight-save"`) and **Cancel** (`btn btn-outline`, `data-testid="adjust-weight-cancel"`).

Behavior:

- Switching the radio updates the preview's proposed value and DMI line to the selected source. Typing in the manual input updates it live. Nothing is written until **Save**.
- **Save** is disabled when: Recompute is selected and status is `up-to-date`; or the selected proposed value is invalid; or the selected proposed value is up to date against the saved value by the §2.1 rule 6 test. The status line then says `Up to date. Nothing to save.` when that is the reason.
- Manual validation on Save: empty, non-numeric, zero or negative shows `Enter a weight greater than 0.` and writes nothing.
- **Save writes only `avgWeightKg`**: `update('eventGroupWindows', gw.id, { avgWeightKg: proposedKg }, GroupWindowEntity.validate, GroupWindowEntity.toSupabaseShape, 'event_group_windows')`. `headCount`, `dateJoined`, `timeJoined`, `dateLeft`, `timeLeft` are not in the change set. `historical_animal_basis` is never read for writing or written.
- Before writing, re-read the window. If it no longer exists or is no longer closed, write nothing and show `This group window changed. Close and reopen the event to see it.` If its stored `avgWeightKg` differs from the saved value shown, or (recompute mode) the recomputed value differs from the one shown, write nothing, refresh the preview, and show `Weights changed since this preview. Check the new values and save again.`
- If `update` throws (validation or storage), show `Couldn't save. Nothing was changed.` and keep the sheet open.
- On success: close the Adjust weights sheet, re-render the past-event detail sheet in place (same event and paddock window), and show toast `Saved avg weight for <group>: <old> → <new>` (`data-testid="adjust-weight-saved-toast"`).
- **Cancel**, backdrop click and Escape close without writing.
- **No blur saves, no change/input saves.** Only the Save button writes.

### 3.3 Retire the unreachable closed-window editor

In `src/features/events/edit-group-window.js`:

1. Remove all four blur listeners (lines 179-183). The open-window dialog keeps its **Save** and **Cancel** buttons; Save stays the only write. Opening, editing and cancelling never writes.
2. Remove the closed-window branch: the Date left / Time left inputs, Head count and Avg weight inputs, and the closed-window part of `saveChanges`. If `openEditGroupWindowDialog` is ever called with a closed window (`gw.dateLeft != null`), it renders nothing editable and writes nothing; it returns without opening. Closed-window weights are adjusted only through §3 and §4.
3. Existing open-window behavior (date joined, overlap warning, floor and bounds checks, Delete window) is unchanged apart from blur no longer saving.
4. Update `V2_APP_ARCHITECTURE.md` row 11 and grep-contract exception (b) in the docs step (§8) to say closed-window weight correction now lives in Adjust weights and Settings > Tools refresh, and that the Edit dialog writes only on Save.

## 4. Batch UX: Settings > Tools > Refresh past event weights

### 4.1 Tools row

New `tools-row` in `renderToolsSection`, placed after **Backfill calving records** and before the Calculations link (`data-testid="tools-refresh-past-weights-row"`):

- Title: **Refresh past event weights**
- Description: `Recompute the saved average weight on past group stays from animal weights, as of each stay's leave date. You review every change before saving.`
- Button: **Review past event weights** (`btn btn-outline`, `data-testid="tools-refresh-past-weights-open"`), opens the sheet in §4.2.

### 4.2 Refresh sheet

New file `src/features/settings/refresh-past-weights.js`, `openRefreshPastWeightsSheet(operationId)`.

1. Title **Refresh past event weights**. Intro: `Each past group stay is recomputed from animal weights as of the day the group left. Nothing changes until you press Save selected.`
2. Date range: **From** and **To** date inputs (`data-testid="refresh-weights-start"`, `refresh-weights-end`), default §2.2. Changing either rebuilds the preview and resets checks to the defaults. Invalid range (missing date, or From after To) shows `Choose a From date on or before the To date.` and an empty list.
3. Preview. Desktop (1280 wide): a table with columns **Save**, **Event**, **Group**, **Window dates**, **Saved avg wt**, **Proposed avg wt**, **Delta**, **Est. DMI impact**. Mobile (390 wide): the same rows as stacked cards, each field labeled; no horizontal scroll (`maxHorizontalOverflowPx: 0`).
   - Window dates: `<joined> – <left>`.
   - Proposed avg wt: recomputed value; `No weights available` when `no-weights` and no manual value entered.
   - Delta: §5 label, or `Up to date`, or `—`.
   - Est. DMI impact: `<saved> → <proposed> /day (<delta label>)`, or `—`.
   - Row checkbox (`data-testid="refresh-weights-check-<gwId>"`, `aria-label` "Save <group> on <event>, <joined> to <left>").
4. Row states and default checks:
   - `changed`: checked by default.
   - `up-to-date`: unchecked by default, labeled `Up to date`. The user may check it; saving it writes nothing (skipped, counted as unchanged).
   - `no-weights`: unchecked, checkbox disabled until a manual value is entered, text `No weights available`, plus a **Set manually** numeric input in the farm unit (`data-testid="refresh-weights-manual-<gwId>"`). A valid manual value (> 0) becomes that row's proposed value, enables the checkbox, and checks it. Clearing it or making it invalid disables and unchecks the row again. Invalid manual input shows `Enter a weight greater than 0.` under that row.
5. Controls above the list: **Select all changed** (`refresh-weights-select-changed`) checks every `changed` row and every `no-weights` row with a valid manual value, and leaves `up-to-date` rows as they are. **Deselect all** (`refresh-weights-deselect-all`) unchecks every row.
6. Summary line (`role="status"`, `aria-live="polite"`, `refresh-weights-summary`): `<N> selected of <M> past group stays · <C> changed · <U> up to date · <W> with no weights available`.
7. Empty range: `No past group stays left in this date range.`
8. Buttons: **Save selected** (`btn btn-green`, `refresh-weights-save`; disabled when 0 rows are selected) and **Close** (`btn btn-outline`, `refresh-weights-close`).

Save selected:

- For each checked row, the proposed value is its manual value if one was entered, otherwise its recomputed value. Skip rows whose proposed value is up to date against the current stored value.
- Re-check staleness per row as in §3.2 (window missing, reopened, stored value changed, or recomputed value changed). Stale rows are not written.
- Write each remaining row with `update('eventGroupWindows', id, { avgWeightKg }, ...)`, only `avgWeightKg`. Validate all selected rows first (each proposed kg finite and > 0). If a write throws partway, restore every row already written in this save to its previous `avgWeightKg` with the same `update`, and show `Couldn't save. Nothing was changed.`
- Result line in the sheet (`refresh-weights-result`): `Saved <S> · Skipped <K> unchanged · Not saved <T> because weights changed since the preview` (omit zero parts except Saved). Then rebuild the preview for the same range.
- Nothing is written on input, change, blur, checkbox toggles, or range changes. Only **Save selected** writes.
- `head_count`, dates and `historical_animal_basis` are never touched.

## 5. Delta labels (color-vision accessible)

Every delta is text with an explicit sign and a direction word or icon with an accessible label. Color may be added but never carries meaning alone.

- Weight delta = proposed − saved, in the farm unit, formatted with the saved value's display decimals: `▲ +12 lb (increase)`, `▼ −8 lb (decrease)`. Use the Unicode minus U+2212. The triangles are `aria-hidden`; the words "increase"/"decrease" are in the text (may be visually hidden with an sr-only class, but must be present).
- Up to date: `= Up to date` (equals sign plus words).
- No weights: `— No weights available`.
- DMI delta uses the same pattern with `/day`, e.g. `▲ +3 lb/day (increase)`.
- Status text (`Changed since saved`, `Up to date`, `No weights available`) is always words.

## 6. Copy (English, `src/i18n/locales/en.json`)

Add keys under `event.adjustWeights.*` (single sheet and Group weights section) and `tools.refreshPastWeights.*` (Tools row and batch sheet) for every string quoted in §3, §4 and §5. No hardcoded English in the new modules. Existing strings elsewhere are not changed.

## 7. Touched files

| File | Change |
|---|---|
| `src/calcs/past-event-weight-refresh.js` | New pure helper (§2). |
| `src/features/events/adjust-window-weight.js` | New Adjust weights sheet (§3.2). |
| `src/features/events/rotation-calendar/past-event-detail-sheet.js` | Group weights section with Adjust weights (§3.1). |
| `src/features/events/edit-group-window.js` | Remove blur saves and the unreachable closed-window editor (§3.3). |
| `src/features/settings/refresh-past-weights.js` | New batch sheet (§4.2). |
| `src/features/settings/tools-section.js` | New Tools row (§4.1). |
| `src/i18n/locales/en.json` | New keys (§6). |
| `src/styles/**` only if needed | Table / card layout; no color-only meaning. |
| `tests/unit/...` | New tests (§8). |
| `session_briefs/PAST_EVENT_WEIGHT_REFRESH_2026-12-26.md`, `PROJECT_CHANGELOG.md`, `src/data/release-notes.js`, `V2_APP_ARCHITECTURE.md` | Docs (§9). |

Not touched: `supabase/`, `src/data/schema-release.js`, `src/data/store.js`, `src/calcs/window-helpers.js`, `src/calcs/primitives/animal-days.js`, `src/entities/*`, `src/features/connector/**`, `bots/`. If Build finds a store change is needed, stop and flag it to Design.

## 8. Tests and evidence

**Unit tests** (new `tests/unit/past-event-weight-refresh.test.js` plus updates to existing edit-group-window tests), run under `TZ=UTC` and `TZ=America/New_York`, and covering **imperial and metric**:

1. Helper recomputes a closed window as of `dateLeft` using a copy with `dateLeft: null`; a weight recorded after `dateLeft` is ignored; a backdated weight on or before `dateLeft` changes the result.
2. Class-default fallback counts as a weight; bulk lot totals are divided across represented head as `getLiveWindowAvgWeight` does.
3. No live members at `dateLeft` → `no-weights`, `recomputedAvgWeightKg = null` (not the stored value). Live members with no weight and no class default → `no-weights`.
4. Zero-change row: recomputed equals saved within display rounding (imperial and metric) → `up-to-date`; a difference visible on screen → `changed`.
5. DMI preview uses stored `headCount` for both saved and proposed; delta signs correct for increase and decrease.
6. Open windows are excluded from the helper and the range list; range is inclusive on both ends by `dateLeft`; default range is the last 90 days including today in both zones.
7. Single sheet: Recompute save writes only `avgWeightKg`; `headCount`, dates and times unchanged; `historicalAnimalBasis` rows unchanged.
8. Single sheet: manual override in lb converts with `2.20462` and stores full precision; manual 0, negative, empty → error, nothing written.
9. Single sheet: no write on input, change, blur, radio switch, Cancel, backdrop.
10. Single sheet: stale stored value or stale recompute → nothing written, message shown. `update` throw → error message, nothing changed.
11. `no-weights` single sheet: Recompute disabled, Manual selected, Save works with a valid manual value.
12. Batch: only `changed` rows checked by default; `up-to-date` and `no-weights` unchecked; Select all changed / Deselect all; manual value on a `no-weights` row enables and checks it.
13. Batch Save selected writes only checked, changed rows; skipped unchanged counted; stale rows not written and reported; a thrown write restores earlier rows of the same save.
14. Batch: `head_count` preserved on every written row; `historical_animal_basis` untouched.
15. Edit group window dialog: blur on any field writes nothing; Save still writes open-window dates; calling it with a closed window opens nothing and writes nothing. Update `window-edit-floor-comparison.test.js` and `window-integrity-flow.test.js` only if needed; they already use Save.
16. Past-event detail sheet: Group weights section lists closed windows with saved avg and status; absent when the event has no closed group window; existing rows unchanged (`past-event-detail-sheet.test.js` still passes).
17. Delta labels contain `+` or `−` and the words increase / decrease; status is text.
18. `RELEASED_SCHEMA_VERSION` 76, `HELD_SCHEMA_VERSIONS` `[]` unchanged (existing ceiling tests).

**Playwright (evidence in the PR, folder such as `/workspace/gtho-evidence/past-event-weight-refresh/`)**, at **1280x800** and **390x844**, each in **light** and **dark**:

1. Past-event detail sheet showing the Group weights section with at least one `changed`, one `up-to-date`, and one `no-weights` closed window.
2. Adjust weights sheet in Recompute mode with preview and deltas.
3. Adjust weights sheet in Manual override mode with a typed value.
4. Past-event detail sheet after save, showing the new saved avg.
5. Settings > Tools showing the Refresh past event weights row.
6. Batch preview with default checks, summary line, and a manual value entered on a no-weights row.
7. Batch sheet after Save selected, showing the result line and refreshed preview.

Record `consoleErrors`, `pageErrors` and `maxHorizontalOverflowPx` (must be 0). Include one imperial and one metric capture across the set.

## 9. Docs

PR body `## Docs` block: `session_briefs/PAST_EVENT_WEIGHT_REFRESH_2026-12-26.md` (copy of this brief). The PR adds that copy, one `PROJECT_CHANGELOG.md` row (client UI, calc helper, i18n, tests; no SQL, no migration; `RELEASED_SCHEMA_VERSION` stays 76), one farmer-facing highlight in `src/data/release-notes.js` ("You can now adjust the saved average weight on a past group stay, one at a time from the past event, or in a date range from Settings > Tools. Each change shows the saved and proposed weight before you save."), and updates `V2_APP_ARCHITECTURE.md` row 11 and grep-contract exception (b) per §3.3.

## 10. Decisions locked by Design

- **Both surfaces in one PR**, per Tim's card: single Adjust weights on the past-event detail sheet, and Settings > Tools date-range batch refresh.
- **Basis date** is each window's own `dateLeft`, matching how the close stamp was computed.
- **Range membership** is by leave date, inclusive.
- **Default range** is the last 90 days including today.
- **Only `avgWeightKg` changes.** Head count stays the historical snapshot.
- **No weights available** never proposes the stored value back; manual entry or skip.
- **Explicit Save only**; blur saves removed from the Edit group window dialog, and its unreachable closed-window editor removed.
- **Batch manual entry** is offered on `no-weights` rows; manual changes to other rows use the single Adjust weights sheet.

**Zero blockers to locking.** Ready to queue behind PR 2B and the Animals filtered-count indicator.
