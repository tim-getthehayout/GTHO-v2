# #441 polish batch: hidden non-button elements (todo pin cue, voice status bubble) and Residual Height fit at 320px (LOCKED)

**Status:** LOCKED (Dec 25, 2026, ~8:20 PM ET). Ready for GTHO Build off `main` `29e12b065d93bbad6fd23b3cccf976b7f8437fdb` (PR #810 merged and live, stamp `b2026-12-26.0004-29e12b0`).
**Source:** Orchestrator `ask-lqb5tw`, Dec 25, 2026: check the remaining unblocked `#441` `## Up next` follow-ups and lock a clean client/test/doc batch if one exists. Code/client-only polish needs no Tim card.
**Base:** `main` `29e12b065d93bbad6fd23b3cccf976b7f8437fdb`. Every `file:line` below was read from that tree (clean box clone `/tmp/gtho-audit-29e12b06`, `git rev-parse HEAD` = `29e12b06…`, `git status` clean).
**Branch:** one branch, `fix/polish-batch-792-followups`.
**Surface:** **Client-UI & tests only — zero gtho-mcp / supabase / onboarding impact.** CSS only in `src/` (plus tests and docs). No SQL, no migration, no schema bump (`RELEASED_SCHEMA_VERSION = 75` at `src/data/schema-release.js:30`, `HELD_SCHEMA_VERSIONS = []` at `:219`), `TOOL_VERSION` stays `'16'` (`src/features/connector/server/config.js:21`), no prod data writes, **no `gtho-mcp` redeploy**.
**Import check (Design, `29e12b06`):** static import walk from `supabase/functions/gtho-mcp/index.js` (181 modules) and `supabase/functions/gtho-onboarding/index.js` (212 modules). `src/styles/main.css` is in neither. The DOM these rules style comes from `src/features/todos/todo-sheet.js`, `src/features/assistant/client/push-to-talk.js`, `src/features/observations/_shared.js` and `src/features/observations/post-graze-card.js`; none is reachable from either function, and none of them changes in this batch.
**Open questions:** none. Every included item has one unambiguous fix (§5).

---

## 1. Hidden todo pin cue still takes space — FIX

### 1.1 Where (current lines on `29e12b06`)
- `src/styles/main.css:4927` `.todo-pin-cue { display: flex; gap: 8px; align-items: center; margin: 6px 0 4px; … }`.
- `src/features/todos/todo-sheet.js:197` creates `div.todo-pin-cue` (`data-testid="todo-pin-cue"`). `renderPinCue()` (`:198-215`) clears it and sets `pinCue.hidden = true` when the draft has no pin (`:200-202`), otherwise `hidden = false` and adds "Point on map" plus the **Clear pin** button. It runs once at build (`:216`).
- `.btn[hidden]` (`main.css:662-664`, PR #810) does not cover this `div`.

### 1.2 Bug (verified)
`.todo-pin-cue` sets `display: flex`, which beats the browser `[hidden] { display: none }`. Design measured in headless Chrome on the `29e12b06` dev server at 390×844: a hidden `div.todo-pin-cue` computes `display: flex`. The cue is empty while hidden, so its height is 0, but its `margin: 6px 0 4px` still applies: the gap between the element above and the element below is **10px** with the hidden cue and **0px** when the cue is `display: none`. So a todo with no map pin shows a stray 10px blank gap under the Location / Map row.

### 1.3 Required
Add, next to the existing `.todo-pin-cue` rule (`main.css:4927`):

```css
/* display: flex would otherwise override the hidden attribute (empty cue with no pin). */
.todo-pin-cue[hidden] { display: none; }
```

- A todo with a pin still shows "Point on map" and **Clear pin** exactly as today (`display: flex`).
- Do not change `todo-sheet.js`.

---

## 2. Hidden voice status bubble still shows as an empty pill — FIX

### 2.1 Where
- `src/styles/main.css:5034` `.gtho-ptt-status { … display: flex; align-items: center; gap: 4px; }` (padding `4px 4px 4px 12px`, background, shadow).
- `src/features/assistant/client/push-to-talk.js:71` creates `div.gtho-ptt-status` (`data-testid="ptt-status"`) with `hidden: true`. `say(message)` (`:79-84`) sets `status.hidden = !show`, where `show = !!message`. So with no message the bubble is `hidden`.
- The sibling controls already have working hiding: `.gtho-ptt-badge[hidden]` (`main.css:5033`), and the dismiss and End buttons are plain buttons with no class `display`. Design measured all three at `display: none` when hidden.

### 2.2 Bug (verified)
A hidden `div.gtho-ptt-status` computes `display: flex`. Rendered empty inside `div.gtho-ptt.gtho-ptt--compact` at 390×844 it is **16×8 px** with the white background and shadow: a small empty pill floating above the voice button whenever there is no status message (the normal idle state).

### 2.3 Required
Add directly after `.gtho-ptt-badge[hidden]` (`main.css:5033`):

```css
.gtho-ptt-status[hidden] { display: none; }
```

- When `say()` has a message, the bubble shows exactly as today (`display: flex`), with its text and dismiss button.
- Do not change `push-to-talk.js`.

---

## 3. Post-graze Residual Height input runs past the sheet at 320px — FIX

### 3.1 Where
- `src/features/observations/_shared.js:337-350` `renderResidualHeight`: `input.obs-compact-input` (`data-testid="obs-card-residual-height"`, `:339-344`) wrapped by `withSuffix` (`:374-378`) in `div.input-suffix`.
- `src/styles/main.css:1452` `.obs-compact-input` sets no width, so the number input keeps its browser default width (about 271px). `:1483` `.input-suffix { position: relative; display: inline-block; }`.
- Used by the post-graze card (`src/features/observations/post-graze-card.js:33`), which appears in Move wizard Step 3 (`move-wizard.js:376`), sub-move (`submove.js:230,238`), close (`close.js:136,144`) and edit paddock window (`edit-paddock-window.js:237`).
- PR #810 §3 fixed the Recovery Window inputs only and noted this as a separate follow-up (`session_briefs/POLISH_BATCH_809_FOLLOWUPS_2026-12-25.md:147`).

### 3.2 Bug (verified, Design measurement on `29e12b06`, imperial and metric identical)

| Viewport | Residual input left–right (width) | Unit label right | Card right | Panel right | Panel scrollWidth / clientWidth |
|---|---|---|---|---|---|
| 320×568 | 50.8–**321.8** (271) | 310.8 | 278.2 | 307.2 | **309 / 294** (side scroll) |
| 360×740 | 52.4–**323.4** (271) | 312.4 | 316.6 | 345.6 | 331 / 331 |
| 375×667 | 53.0–324.0 (271) | 313.0 | 331 | 360 | 345 / 345 |
| 390×844 | 53.6–324.6 (271) | 313.6 | 345.4 | 374.4 | 359 / 359 |
| 430×932 | 55.2–326.2 (271) | 315.2 | 383.8 | 412.8 | 396 / 396 |
| 1280×800 | 448–710 (262) | 699.0 | 1061 | 1090 | 680 / 680 |

At 320 the input runs to 321.8, past the 320px viewport, the "in"/"cm" unit label is cut off at the right edge, and the sheet panel scrolls sideways. At 360 the input passes the card's right edge (323.4 vs 316.6) but stays inside the panel.

### 3.3 Required
Add after `main.css:1484` (`.input-suffix .obs-compact-input`):

```css
/* Residual Height: the default-size number input overflows the sheet at 320px. */
.input-suffix { max-width: 100%; box-sizing: border-box; }
.input-suffix > input { max-width: 100%; box-sizing: border-box; }
```

Design measured this exact CSS injected on `29e12b06`:

| Viewport | Residual input left–right (width) | Unit label right | Card right | Panel scrollWidth / clientWidth |
|---|---|---|---|---|
| 320×568 | 50.8–269.2 (218.4) | 258.2 | 278.2 | 294 / 294 |
| 360×740 | 52.4–307.6 (255.2) | 296.6 | 316.6 | 331 / 331 |
| 375×667 | 53.0–322.0 (269) | 311.0 | 331 | 345 / 345 |
| 390×844 | 53.6–324.6 (271) | 313.6 | 345.4 | 359 / 359 |
| 430×932 | 55.2–326.2 (271) | 315.2 | 383.8 | 396 / 396 |
| 1280×800 | 448–710 (262) | 699.0 | 1061 | 680 / 680 |

- The other `.input-suffix` users, the pre-graze and survey Forage Height and Forage Cover inputs (`_shared.js:170,174`), are already 88px wide (`main.css:1430-1432`) and measured unchanged with this CSS at 320 and 390.
- Values, labels, unit suffix, test ids and saved values unchanged. No JS change.
- Acceptance: at 320, 360, 375 and 390 the residual input and its unit label are inside the card (right edge ≤ card right), and the panel `scrollWidth === clientWidth`.

### 3.4 Non-goals
- No change to Recovery Window, notes, or pre-graze / survey layout.

---

## 4. Tests and evidence

### 4.1 Unit tests (new file `tests/unit/polish-batch-792-followups.test.js`)
1. **CSS guards:** `main.css` contains `.todo-pin-cue[hidden]`, `.gtho-ptt-status[hidden]` with `display: none`; contains `.input-suffix > input` with `max-width: 100%`; does **not** contain a global `[hidden] { display: none !important`; `.btn[hidden]` from PR #810 still present.
2. **Todo pin cue (jsdom):** a new todo with no pin renders `[data-testid="todo-pin-cue"]` with `hidden === true`; with a pin it is `hidden === false` and shows "Point on map" and **Clear pin**; **Clear pin** hides it again. (jsdom does not apply `main.css`; the visual proof is the CSS guard plus Playwright.)
3. **Voice status (jsdom):** on mount `[data-testid="ptt-status"]` has `hidden === true`; follow existing push-to-talk unit tests for setup if mounting needs config.
4. **Residual Height:** `renderResidualHeight` still renders `input.obs-compact-input` inside `.input-suffix` with `data-testid="obs-card-residual-height"`; existing observation-card and PR #810 tests unchanged.

### 4.2 Playwright evidence (320×568 and 390×844)
Save under the PR evidence folder with `measurements.json`:
1. `01-todo-no-pin-390x844.png`: todo sheet, no map pin. `todo-pin-cue` computed `display: none`; gap under the Location / Map row measured.
2. `02-todo-with-pin-390x844.png`: todo with a pin; "Point on map" and **Clear pin** visible.
3. `03-ptt-idle-390x844.png`: voice control idle, no status message; `ptt-status` computed `display: none`, rect 0×0.
4. `04-ptt-status-shown-390x844.png`: a status message showing; bubble visible as today.
5. `05-residual-320x568.png` and `06-residual-390x844.png`: post-graze Residual Height with value and unit fully inside the card. Record input, unit label and card right edges, panel `scrollWidth` / `clientWidth`.
- `consoleErrors: []`, `pageErrors: []`. Fixture data only; no real personal emails.

### 4.3 Suites
Box full suite UTC and America/New_York via `/workspace/gtho-test/run-pr.sh`. No zone-sensitive logic changes.

---

## 5. Audited candidates not in this batch (and why)
- **PR #792 `setReportsTab` edge case:** already shipped in PR #806 (`efa73e5e`) with follow-up `d7748595`. `report-tab-state.js:40-48` `applyHubTabNow` replaces the hub hash with `#/reports/<key>`; tests `reports-hub-phase-0.test.js:160-200`.
- **PR #792 ‹ Reports back link pushes history:** already shipped in PR #806. `reports/index.js:155-170` replaces history on a plain click; test `reports-hub-phase-0.test.js:211-236`.
- **PR #792 missing semicolon:** already fixed; `reports/index.js:170` ends `}, [t('reports.backToReports')]));`.
- **PR #792 CI Playwright coverage:** settled as **no** in `session_briefs/POLISH_BATCH_792_789_805_2026-12-25.md` §1e. `.github/workflows/deploy.yml` runs lint, unit and SQL tests only; box e2e needs credentials. More sheet Escape / backdrop / `aria-current` unit tests exist (`reports-hub-phase-0.test.js:337-386`).
- **PR #810 §7 onboarding `.btn-row` rows hidden by attribute** (`upload-ui.js:103,114`, `preview-card.js:190,210`; hidden `div.btn-row` computes `display: flex`): onboarding client surface, excluded from this batch. A `.btn-row[hidden]` rule would change guided setup only.
- **OI-0360** (3 `Pacific/Kiritimati` failures, reproduced by Design on `29e12b06`): `calving-sync.js` itself is not imported by `gtho-mcp`, but the failing read is `calendarDateOf` in `src/calcs/lactation.js:32-58`, which **is** reachable from `gtho-mcp` and `gtho-onboarding`. `OPEN_ITEMS.md:267` says "needs a Design decision". Other readers already take the stored UTC date prefix (`toDateOnly`, `bull-exposure.js:183-188`; `animals/index.js:2754` `slice(0, 10)`), while lactation reads the farm-local day. Choosing between them changes lactation results Farm Assistant returns. Not for this client batch.
- **`valueBatchQuantity` / `feed-dm.js` latent null DM %:** still present. Probe on `29e12b06`: `valueBatchQuantity(3, { weightPerUnitKg: 300, dmPct: null }, …)` with NPK percents 2 / 0.3 / 2 returns `n: 0, p: 0, k: 0, ok: true`; `dmKg(3, { weight: 300, dmPct: null })` returns `0` (`feed-dm.js:81-84`, `Number(null)` is 0). Both files are reachable from `gtho-mcp` and `gtho-onboarding`. Calc/MCP batch only; doc tracking only here. `OPEN_ITEMS.md` has no entry for it yet.
- **Derived `lactating` field on MCP animal reads (Catalog 63):** `archive/session_briefs/CATALOG_63_LACTATION_PERIODS_2026-12-05.md:125` follow-up "Design files it". No `OPEN_ITEMS.md` entry yet. Connector feature, docs tracking only; not client polish.
- **PR #789 F1 / F3–F6:** F1 gap-dated harvests needs a Design ruling; F3 and F6 are cosmetic; F4 not required; F5 is a docs tip. Not in this batch.
- **Optional Move Step 3 same-day arrival < departure warning prominence:** design choice; leave.
- **Post-Dec-26 doc-pointer prune:** `PROJECT_STATUS.md:86` "Step 4 (after 2026-12-26): final prune of `AGENTS.md` / `TEAM.md`, including their `github/issues/` and `session_briefs/` path notes, which now point at archived locations for completed work." Docs only, not before its date.
- Parked/gated, untouched: `OI-0221` / `stored-feed-budget.js`, `OI-0316`, `OI-0234`, `#453`, 8 older `unit_snapshot = null` zero rows backfill, branded `mcp.getthehayout.com`, `OI-0359`.

## 6. Non-goals and hard exclusions
- Zero diffs under `src/features/connector/`, `supabase/`, `src/features/onboarding/`. No JS changes in `src/`; CSS, tests and docs only.
- No global `[hidden]` rule. No `.btn-row[hidden]` rule.
- Constants unchanged: `RELEASED_SCHEMA_VERSION` 75, `HELD_SCHEMA_VERSIONS` `[]`, `TOOL_VERSION` `'16'`.
- No `gtho-mcp` or `gtho-onboarding` redeploy.
- Color-vision rule: no new status cue relies on color alone (this batch adds none).
- Privacy: fixture data only; placeholder `@example.com` only.

## 7. Docs and `## Docs` block for the PR
Build bundles this brief verbatim as `session_briefs/POLISH_BATCH_792_FOLLOWUPS_2026-12-25.md`, adds a `PROJECT_CHANGELOG.md` top row, and adds a plain-language highlight to `src/data/release-notes.js` for the ship date (item 3 is farmer-visible on small phones). The PR body must contain `## Docs`:

```
## Docs
Docs: Design brief session_briefs/POLISH_BATCH_792_FOLLOWUPS_2026-12-25.md (#441 polish batch: .todo-pin-cue[hidden] and .gtho-ptt-status[hidden] so the empty pin cue and idle voice status bubble hide; post-graze Residual Height input fits inside the card at 320px) + PROJECT_CHANGELOG.md top row + src/data/release-notes.js highlight. Client CSS and tests only; no SQL, no migration; RELEASED_SCHEMA_VERSION stays 75; no gtho-mcp redeploy.
```

## 8. Open questions
None. No Tim decision needed.
