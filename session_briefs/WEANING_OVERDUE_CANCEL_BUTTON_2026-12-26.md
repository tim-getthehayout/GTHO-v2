# Weaning overdue dialog: add a Cancel button

**Status:** LOCKED (ready for build; queued behind Certification Standards PR 2B, alongside the Animals filtered-count indicator). Design, Saturday Dec 26, 2026, about 8:20 PM ET (Orchestrator `ask-uplqfv` on Tim `t2726u`).
**Source:** Tim `t2726u` (Sat Dec 26, 2026, 8:03 PM ET), relayed by Orchestrator (`ask-uplqfv`): "on the weaning overdue dialog there is no cancel button. only a wean all choice."
**Inspected:** box clone `/workspace/forgejo-gtho-v2`, commit `61baa18afaa0222bfe317af6073964e970046f8a` (`main` after PR #818), exported read-only with `git archive` to `/workspace/gd188-wean`. `RELEASED_SCHEMA_VERSION = 76` (`src/data/schema-release.js:31`), `HELD_SCHEMA_VERSIONS = []` (`:231`), `TOOL_VERSION = '16'` (`src/features/connector/server/config.js:21`). Last migration file on main: `076_certification_standards_capture.sql`.
**Branch:** `fix/weaning-overdue-cancel-button`, cut from `main` after PR 2B (`feat/cert-standards-pr2b-seasons-supplements-attachments`, held `077`) merges. Base for inspection: `main` @ `61baa18afaa0`. PR 2B is not touched.
**Scope:** 100% client-only. No SQL, no migration, no `supabase/` change, no `src/calcs/` change, no MCP/connector change, no edge redeploy. `RELEASED_SCHEMA_VERSION` stays 76, `HELD_SCHEMA_VERSIONS` stays `[]`, `TOOL_VERSION` stays `'16'`.
**Queue:** PR 2B → then the two quick client-only UI tweaks (Animals filtered-count indicator, `t2723u`, and this fix) → Past-Event Weight Refresh → Bulk Unweaned ADG Weights. This fix and the filtered-count indicator touch different files and may be built in parallel; merges stay one at a time.
**Decisions for Tim:** none. Tim asked for a Cancel button; the label, style and order follow patterns already in the app.

## 1. Current behavior (verified in code)

### 1.1 Where the dialog is and how it opens

- The dialog is the **Overdue weaning** sheet, `openOverdueWeaningSheet(dateStr)` in `src/features/animals/lactation-ui.js:231-366`. Title text `dashboard.overdueWeaningTitle` = "Overdue weaning" (`src/i18n/locales/en.json:156`).
- Its shell is built by `ensureOverdueSheet()` (`lactation-ui.js:161-172`): wrap `#overdue-weaning-sheet-wrap`, panel `#overdue-weaning-sheet-panel`, z-index 220, backdrop click wired to `overdueSheet?.close()` (line 168).
- The only entry point is the Home (Dashboard) card **"Weaning overdue"** with the button **"Review overdue weaning"** (`data-testid="dashboard-weaning-overdue-open"`, `lactation-ui.js:222-227`, click calls `openOverdueWeaningSheet(dateStr)` at line 225). The card is rendered by `renderOverdueWeaningCard` into `dashboard-weaning-overdue` (`src/features/dashboard/index.js:133`, `:144`, `:154`). There is no Animals-tab or Field Mode entry point.
- The separate dashboard "Weaning alert" nudge (`renderWeaningNudge`, `src/features/dashboard/index.js:1776-1816`) is a card with no dialog and no buttons. It is not this bug.

### 1.2 What the dialog shows today

Populated state (at least one overdue dam or lot), top to bottom:

1. Header `.sheet-header` (lines 245-248): `h2` "Overdue weaning" and a small **Close** button, `btn btn-outline btn-xs`, label `action.close` = "Close" (line 247). It has **no `data-testid`**.
2. "Weaning date" field with `overdue-weaning-date` (lines 249-252).
3. List `overdue-weaning-list` (lines 260-342): one row per overdue dam with per-offspring date input and **Mark weaned** (plus **Dry off** on the first offspring when allowed), and one row per overdue lot with its **Wean / Dry off** button.
4. Status `overdue-weaning-status` (line 344).
5. Footer: a single full-width button **Mark all weaned**, `btn btn-primary`, `data-testid="overdue-mark-all-weaned"`, `style: { marginTop: '12px' }` (lines 346-362). It is disabled when no listed offspring has a calf id (line 350). Clicking it marks each listed calf weaned and repaints the sheet; it does not close the sheet.

Empty state (nothing overdue, lines 254-258): "No overdue weaning right now." (`overdue-weaning-empty`), then status, then `return`. No footer button at all.

### 1.3 How it closes today

| Way out | Works today? | Where |
|---|---|---|
| Header **Close** (small `btn-xs`) | Yes | `lactation-ui.js:247` |
| Backdrop click | Yes | `lactation-ui.js:168` |
| Escape key | No | `src/ui/sheet.js` has no key handling; no feature sheet in `src/features/` handles Escape (only the header More/Sync sheets, theme menu, What's new and the assistant panel do) |
| Footer Cancel | **No** | footer has only **Mark all weaned** (lines 346-362) |

**Root cause:** the footer offers only the bulk action **Mark all weaned** (Tim's "wean all choice"). The only labeled way out is the small `btn-xs` **Close** in the header (about 26px tall: 4px padding + 12px text), which sits at the top of a scrolling panel (`.sheet-panel` is `overflow-y: auto`, `src/styles/main.css:319-331`; `.sheet-header` has no CSS rule and is not sticky), so with several rows it scrolls out of view and the bottom of the dialog shows only **Mark all weaned**. On touch, backdrop tap is the only other exit, and it is not labeled. This matches Tim's report.

### 1.4 Sibling dialogs in the same module

All four sheets in `lactation-ui.js` share the same header **Close** (`btn-xs`) and backdrop close:

| Sheet | Header | Footer | Lines |
|---|---|---|---|
| Dry off | Close | Save (plus Clear when already dried off) | header 99-102, footer 154 |
| **Overdue weaning** | Close | **Mark all weaned only** | header 245-248, footer 346-362 |
| Lot lambing / kidding | Close | Save only | header 447-450, footer 460 |
| Lot Wean / Dry off | Close | Save, then All lactating | header 511-514, footer 524-554 |

Dry off, Lot lambing and Lot Wean / Dry off also have no footer Cancel, but each footer has a Save, and none is the dialog Tim reported. **This fix covers only the Overdue weaning sheet.** The siblings are noted as a possible follow-up; they are not changed here.

### 1.5 Footer conventions elsewhere in the app

- Cancel buttons use `btn btn-outline` with label `t('action.cancel')` = "Cancel" (`en.json:212`), for example `src/features/health/calving.js:377`, `src/features/feed/batch-sheets.js:243`, `src/features/todos/todo-sheet.js:258-260`.
- The other sheets in this module put footer buttons in `div.sheet-actions` with `style: { display: 'flex', gap: '8px', marginTop: '12px' }` (`lactation-ui.js:154`, `:460`, `:524`), primary action first, secondary after.
- `.btn` is `display: block; width: 100%; padding: 12px; font-size: 15px` (`main.css:579-587`), body `line-height: 1.5` (`main.css:209`), so a `.btn` is about 46px tall (meets a 44px touch target). In a flex row the two full-width buttons share the width equally.
- Note (not in scope): `.btn-primary` has no CSS rule anywhere, so **Mark all weaned** renders with the browser's default button look. Do not change it in this PR.

## 2. Target behavior

### 2.1 Footer with Cancel (populated state)

- Replace the lone **Mark all weaned** button (lines 346-362) with a footer row:
  `div.sheet-actions`, `data-testid="overdue-weaning-actions"`, `style: { display: 'flex', gap: '8px', marginTop: '12px' }` (same as the sibling sheets in this file).
- Children, in this order (primary first, matching the sibling sheets):
  1. **Mark all weaned**: unchanged `btn btn-primary`, `data-testid="overdue-mark-all-weaned"`, same `disabled` rule, same click handler. Drop its own `marginTop: '12px'` because the row now carries the top margin.
  2. **Cancel**: `btn btn-outline`, `type: 'button'`, `data-testid="overdue-weaning-cancel"`, label `t('action.cancel')` ("Cancel"). `onClick: () => overdueSheet.close()`.
- Cancel never writes: it does not call `markOffspringWeaned`, `setDryOffDate`, `weanOrDryOffLot` or any store write, and it does not repaint. It only closes the sheet.
- Cancel stays enabled even when **Mark all weaned** is disabled (for example only lots are listed, or every listed row has no calf id).
- After Cancel, reopening the sheet from **Review overdue weaning** works as today (the shell stays in the DOM; `openOverdueWeaningSheet` repaints and opens).

### 2.2 Empty state

- In the empty branch (lines 254-258), after `statusEl`, append the same footer row `overdue-weaning-actions` containing only the **Cancel** button (`overdue-weaning-cancel`). This also covers the case where **Mark all weaned** or the last **Mark weaned** clears the list and the sheet repaints to "No overdue weaning right now."

### 2.3 Header Close, backdrop, Escape

- Keep the header **Close** button exactly as it is (label, class, behavior). Add `data-testid: 'overdue-weaning-close'` to it so tests can target it; no visual change.
- Keep backdrop click close exactly as it is (line 168).
- **Escape:** do not add it. No feature sheet in the app closes on Escape, and the shared `Sheet` helper has no key handling; adding it to one sheet would be inconsistent. Keyboard users leave through the header **Close** or the new footer **Cancel**, both reachable with Tab and activated with Enter/Space. A shared Escape handler for all sheets is a separate follow-up, not this PR.
- No focus trap or focus return is added (the shared helper has none).

### 2.4 Layout: desktop 1280x800 and mobile 390x844, light and dark

- **Mark all weaned** and **Cancel** sit side by side in one row, equal width, 8px gap, both fully visible.
- No horizontal overflow of the panel or page (`maxHorizontalOverflowPx: 0`) at 390x844 or 1280x800.
- If the two labels cannot fit side by side (large text / zoom), the row may wrap (`flexWrap: 'wrap'`) with each button full width; labels must not be cut off or overlap.
- Each footer button is at least 44px tall (the base `.btn` already is, about 46px). Do not use `btn-xs` or `btn-sm` for Cancel.
- Colors come from existing classes only (`btn-outline` uses `var(--border2)` and `var(--text)`), so light and dark both work. No new colors.

### 2.5 Accessibility (Tim: never rely on color alone)

- Both footer buttons carry clear text labels, **Mark all weaned** and **Cancel**. No icon-only or color-only control is added.
- Cancel is a real `<button>` with its visible text as its accessible name.

## 3. Files to touch

- `src/features/animals/lactation-ui.js`: in `openOverdueWeaningSheet` only: footer row with **Mark all weaned** + **Cancel** (populated), Cancel row in the empty branch, `data-testid="overdue-weaning-close"` on the header Close.
- `tests/unit/oi-0293-lactation-ui.test.js`: add the cases in §4.
- `tests/unit/oi-0293-lactation-part2.test.js`: only if a lot-only case is added there instead; otherwise unchanged.
- New Playwright spec `tests/e2e/weaning-overdue-cancel.spec.js` (optional if screenshots are captured by a one-off script instead; either is acceptable as long as the evidence matrix in §4 is in the PR).
- Docs: `session_briefs/WEANING_OVERDUE_CANCEL_BUTTON_2026-12-26.md` (copy of this brief), `PROJECT_CHANGELOG.md`.

**No i18n change:** `action.cancel` = "Cancel" already exists (`en.json:212`).

**Non-goals / do not touch:**
- Weaning logic, `markOffspringWeaned`, `weanOrDryOffLot`, overdue thresholds (`src/calcs/lactation.js`), date defaults, the per-row **Mark weaned** / **Dry off** / lot buttons.
- The dashboard card and its **Review overdue weaning** button.
- The sibling sheets (Dry off, Lot lambing, Lot Wean / Dry off), including their missing footer Cancel.
- The header Close look, backdrop behavior, Escape handling, `.btn-primary` styling.
- `src/styles/main.css` (not needed), `src/i18n/`, `src/calcs/`, `supabase/`, `src/features/connector/`, `src/data/schema-release.js`, any PR 2B file or branch.

## 4. Tests and evidence

**Unit (vitest, jsdom), extend `tests/unit/oi-0293-lactation-ui.test.js`** (existing test 22 at line 144 already opens the sheet and clicks `overdue-mark-all-weaned`; reuse its `seedBase` fixtures):

1. **Cancel present:** open the sheet with overdue rows; `[data-testid="overdue-weaning-cancel"]` exists, text is `Cancel`, classes include `btn` and `btn-outline`, it is enabled, and it sits in `[data-testid="overdue-weaning-actions"]` after `[data-testid="overdue-mark-all-weaned"]`.
2. **Cancel closes without writing:** snapshot `getAll('animals')` (and lactation periods) before; click Cancel; `#overdue-weaning-sheet-wrap` no longer has `.open`; the snapshot is unchanged (no calf became weaned, no `weanedDate` set).
3. **Cancel when Mark all weaned is disabled:** a fixture where `overdue-mark-all-weaned` is disabled (for example only a null-`calf_id` dam, as in test 22's dam3, or lots only); Cancel is present and enabled and closes the sheet.
4. **Empty state:** open the sheet on a date with nothing overdue; `overdue-weaning-empty` shows and `overdue-weaning-cancel` is present; clicking it closes the sheet.
5. **Reopen after Cancel:** after Cancel, call `openOverdueWeaningSheet` again; the sheet is open and lists the same rows.
6. **Header Close and backdrop unchanged:** `[data-testid="overdue-weaning-close"]` closes the sheet; clicking `#overdue-weaning-sheet-wrap .sheet-backdrop` closes the sheet; neither writes.
7. **Mark all weaned unchanged:** existing test 22 and 22b still pass unchanged (Mark all weaned marks the listed calves with each row's date and repaints).
8. Existing overdue card tests (test 21 and the Part 2 Home overdue card test) still pass unchanged.

**Playwright evidence in the PR** (folder such as `/workspace/gtho-evidence/weaning-overdue-cancel/`): screenshots of the open Overdue weaning sheet with at least two overdue rows, so the footer is reached, at **1280x800** and **390x844**, each in **light** and **dark** (4 shots), each showing **Cancel** and **Mark all weaned** side by side, fully visible, not overlapping, labels readable. Add one 390x844 shot of the empty state with Cancel. Record `consoleErrors: []`, `pageErrors: []`, `maxHorizontalOverflowPx: 0`, measured footer button heights (>= 44px), and the commit SHA in a measurements file.

**Suite:** full box suite (`/workspace/gtho-test/run-pr.sh`) in `TZ=UTC` and `TZ=America/New_York`, because the overdue list depends on local dates.

## 5. Docs

PR body `## Docs` block: `session_briefs/WEANING_OVERDUE_CANCEL_BUTTON_2026-12-26.md`. The PR adds that copy of this brief and one `PROJECT_CHANGELOG.md` row (client UI and tests only; no SQL, no migration; `RELEASED_SCHEMA_VERSION` stays 76). A `src/data/release-notes.js` highlight is optional for this small fix.

## 6. Decisions locked by Design

- Add a footer **Cancel** (`btn btn-outline`, `overdue-weaning-cancel`) beside **Mark all weaned**, primary first, in the module's `sheet-actions` flex row.
- Cancel also appears in the empty state.
- Keep header **Close** and backdrop close; do not add Escape (no feature sheet has it).
- Sibling sheets are out of scope; possible follow-up only.
