# Mobile polish: map scroll above the bottom nav, 16px input floor, header / view-strip wrapping, Move Step 3, Deliver Feed, Calendar "Pick date…". Build brief, rev 1, 2026-12-23

**Date:** 2026-12-23
**Base SHA:** `7dc31bf303f9d56b16082ffec393367818880409` (canonical `main`), audited read-only in `/workspace/pr781-review-wt`.
**OI:** none assigned. Do **not** invent an `OI-` number for this PR. If Tim or Orchestrator assigns one later, docs pick it up then.
**Trigger:** Tim's iPhone reports relayed by Orchestrator, Dec 23, 2026:
- `t2615u` Move Step 3 date/time inputs.
- `t2619u` Deliver Feed sheet clipped, batch price/radio spacing.
- `t2625u` 2:30 PM ET: map End date `Dec 11, 2026`; `DEV MODE` and build stamp wrap; `Estimated Status View` wraps.
- `t2627u` 2:33 PM ET: "When I click on net nutrient flow", page zoomed/clipped, bottom nav riding up.
- `t2628u` 2:33 PM ET: "Also the menu 'rides up' when in the map screen" (still zoomed after going back to Bale days).
- `t2629u` 2:34 PM ET: "Actually when scrolling on any of the location screens the menu rolls up and then stops and the screen is split"; Calendar `Pick date…` with an empty grey pill beside it.
- `t2631u` 2:36 PM ET: "Interesting. Closed and reopened and behavior stopped".
- `t2632u` 2:36 PM ET: "Nutrient flow on the map actually seems to be what triggers it".
- `t2634u` 2:43 PM ET: "Tested it again. This time the menu stayed anchored but I can't scroll up to be able to bring the bottom of the map frame up above the menu".
**Status:** **LOCKED / READY FOR BUILD.** 0 open questions. **Slotted behind `OI-0363`** (and PR #782 / `#643`). Do not start before `OI-0363` is handed off.
**Scope:** Client-only CSS plus one small Calendar toolbar JS change. Zero migrations, zero schema bump, zero `RELEASED_SCHEMA_VERSION` change, zero edge-function redeploys, zero prod data writes.

## 1. Findings (verified on `7dc31bf3`)

| # | Symptom | Cause | Location |
|---|---|---|---|
| F1 | `t2634u`: with **Net Nutrient Flow** on, the bottom of the Leaflet map frame sits behind `.bottom-nav` (`K - 1` cut at the nav) and cannot be scrolled up. | Phone Map view locks `#app:has(.loc-mgmt-map)` to `height/max-height: 100dvh; overflow: hidden` (4578-4584). `.app-content:has(.loc-mgmt-map)` is a flex column with `min-height: 0; overflow: hidden; padding-bottom: calc(72px + var(--safe-bottom))` (4585-4591). The flex chain (`.events-screen`, `.calendar-container`, `.loc-mgmt-map`, `.farm-map-screen`, 4592-4600) may shrink (`min-height: 0`), but the canvas keeps `min-height: 260px` (4601-4605). The tall NNF legend pushes the canvas past the bottom padding, and nothing scrolls. **Extra cause:** `.events-screen { height: 100%; }` (4112-4113) pins the screen to the content box, so the overflow is clipped instead of extending the scroll area. | `src/styles/main.css:4578-4605`, `:4112-4113` |
| F2 | `t2627u`/`t2628u`: ~1.25x-1.33x zoom that persists across screens after editing the map date. | iOS Safari zooms the page when a focused `input`/`select`/`textarea` has `font-size < 16px`. Map date pills are 12px; many form fields are 13-15px. 16/12 = 1.333. | see §3 |
| F3 | `t2625u`/`t2629u`: `DEV MODE` badge and build stamp wrap to two lines; `Estimated Status View` wraps to three. | No `white-space: nowrap` on those elements. | see §4 |
| F4 | `t2615u`: Move Step 3 date/time inputs on iPhone. | `.auth-input` is `width: 100%` with no `min-width: 0`; iOS native date/time controls have an intrinsic minimum width. | `main.css:482-491`, `move-wizard.js:317-327, 382-404` |
| F5 | `t2619u`: Deliver Feed batch price sits tight against the radio circle. | `.batch-sel` is `justify-content: space-between` with no `gap`. | `main.css:4444`, `delivery.js:165-180` |
| F6 | `t2629u`: Calendar shows `Pick date…` plus an empty grey native date pill. | The empty `input.toolbar__date-input` is always rendered beside the button. Also `input.showPicker?.()` does nothing on Safari versions without `showPicker`. | `src/features/events/rotation-calendar/toolbar.js:72-88` |

Reproduction of F1 (static copy of the Map view DOM + `main.css` at `7dc31bf3`, headless Chrome, safe-area insets 0; scratch `/workspace/gd127-mobile-polish/`):

| Viewport | Layer | Canvas bottom, `main` | `.bottom-nav` top | Canvas bottom at max scroll, `main` | Canvas bottom at max scroll, fix §2 |
|---|---|---|---|---|---|
| 390×844 | Net Nutrient Flow | 856 (behind nav) | 801 | 844 (still behind nav; only 12px of clipped scroll) | **772** (29px clear) |
| 390×844 | Bale days | 772 | 801 | 772 | 772 (no scroll, unchanged) |
| 375×667 | Net Nutrient Flow | 856 | 624 | 667 | **595** |
| 375×667 | Bale days | 729 (behind nav) | 624 | 667 | **595** |
| 430×932 | Net Nutrient Flow | 860 | 889 | 860 | 860 (fits, unchanged) |

So at 375×667 even Bale days is clipped today. At 390×844 the static copy matches Tim's `t2634u` screenshot: NNF legend, canvas 260px tall, bottom edge under the nav.

Two simpler candidates were measured and **rejected**:
- Only `overflow-y: auto` on `.app-content`: the flex children still shrink and `.events-screen { height: 100% }` clips, so at max scroll the canvas bottom stays at the viewport bottom (844 / 667), still behind the nav.
- `min-height: 100%` on the flex chain without releasing `.events-screen` height: the percentage resolves against the padding box, the canvas grows into the 72px bottom padding, and at max scroll the canvas bottom is again the viewport bottom, behind the nav.

## 2. Locked fix A: phone Map view scrolls so the full map frame clears `.bottom-nav` (F1)

Keep the existing phone Map lock (`#app` `100dvh` + `overflow: hidden`, 4578-4584) and the bottom padding. Make `.app-content` the scroll container, and let the map column grow to its content height instead of shrinking. Add after the phone Map block (after line 4606), scoped so phone landscape is untouched:

```css
/* Mobile polish: when the Map chrome (e.g. the tall Net Nutrient Flow legend) is taller than the
   leftover column, let the Map view scroll inside .app-content so the whole map frame can be
   brought above the bottom nav. Phone landscape keeps its compact non-scrolling layout. */
@media (max-width: 899px) and (min-height: 501px) {
  .app-content:has(.loc-mgmt-map) {
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
  }
  .app-content:has(.loc-mgmt-map) .events-screen {
    height: auto;
    flex-shrink: 0;
    min-height: 100%;
  }
  .app-content:has(.loc-mgmt-map) .calendar-container {
    flex-shrink: 0;
    min-height: 100%;
  }
  .app-content:has(.loc-mgmt-map) .loc-mgmt-map,
  .app-content:has(.loc-mgmt-map) .farm-map-screen {
    flex-shrink: 0;
    min-height: auto;
  }
}
```

Rules:
- Do **not** switch the Map view to document scroll and do **not** remove `height: 100dvh` / `overflow: hidden` on `#app`. The canvas is sized by flex fill (`height: auto`, 4601-4605); in normal document flow it would collapse toward its 260px minimum.
- Do **not** change `.farm-map-canvas` `min-height: 260px` (portrait) or the landscape `min-height: 0`.
- Keep `padding-bottom: calc(72px + var(--safe-bottom))` (4590). It is what gives the clearance above `.bottom-nav` (`.bottom-nav` is `position: fixed; bottom: 0`, 2163-2175, with `padding-bottom: calc(var(--space-2) + var(--safe-bottom))`, 2174). There is no `--bottom-nav-h` variable; do not add one.
- `min-height: 501px` keeps the fix out of the phone-landscape block `@media (orientation: landscape) and (max-height: 500px)` (4613-4683), whose comment says "Don't hide the nav and don't make the Map view scroll" (4608). Landscape stays exactly as today.
- Desktop ≥900px is untouched (the rule is inside `max-width: 899px`).
- Leaflet: `src/features/map/index.js:287-293` calls `invalidateSize()` on the next animation frame and from a `ResizeObserver` on the canvas, so a canvas that changes size is refit automatically. No JS change. When the canvas keeps its size and the column scrolls, Leaflet needs nothing.
- When the chrome fits (e.g. Bale days at 390×844, NNF at 430×932), the layout is pixel-identical to `main` and there is no scroll.

Existing tests that pin this area (none asserts `overflow: hidden` or `100dvh` on `#app`):
- `tests/unit/oi-0261-0263-axis-readiness-map.test.js:426-433`: base `.farm-map-canvas` has `100dvh` and `var(--safe-bottom)`.
- `tests/unit/oi-0261-0263-axis-readiness-map.test.js:436-446`: `.app-content:has(.loc-mgmt-map) .events-screen` selector exists, `padding-bottom: calc(72px + var(--safe-bottom))`, phone canvas `flex: 1 1 auto; height: auto`.
- `tests/unit/safe-area-456.test.js:119-139`: canvas `min-height: 260px`, phone padding, landscape `min-height: 0`.
- `tests/unit/oi-0349-net-nutrient-flow-map-polish.test.js:134-137`, `tests/unit/oi-0351-net-nutrient-flow-shading.test.js:277`: landscape heat legend rules.

The §2 rules do not change any of those declarations, so these tests should pass unchanged. The new `.events-screen { height: auto }` is scoped under `.app-content:has(.loc-mgmt-map)` inside the new media query, so the base `.events-screen` rule stays.

## 3. Locked fix B: mobile 16px input floor (F2)

Measured computed `font-size` on `main` (Chrome):

| Control | Rule | Computed |
|---|---|---|
| `.farm-map-heat-date` (map From/To) | `main.css:4719` `font-size: 12px` | 12px |
| `.field input` (incl. Deliver Feed Date) | `main.css:4461` `font-size: 13px` | 13px |
| `.field select` | `main.css:4462` `font-size: 13px` | 13px |
| `.toolbar__date-input` (Calendar `Pick date…`) | `main.css:2875-2877` `font-size: 0.8125rem` | 13px |
| `.auth-input` (Move Step 3 date/time) | `main.css:486` `font-size: 15px` | 15px |
| `.auth-select` | `main.css:942` `font-size: 15px` | 15px |
| inline-styled inputs, e.g. `feed/check.js:135-136`, `events/detail.js:344, 387, 444`, `edit-move-time-dialog.js:74-76`, `health/weight.js:62`, feedback textareas | inline `font-size: 13px` / `14px` | 13-14px |
| bare inputs, `.field textarea`, `textarea` | inherit `html` 16px (`main.css:201-203`, `font: inherit` 214-220) | 16px |

Locked rule, appended at the end of `main.css`:

```css
/* Mobile polish: iOS Safari zooms the page when a focused control is under 16px. */
@media (max-width: 899px) {
  input:not([type="checkbox"]):not([type="radio"]):not([type="range"]),
  select,
  textarea {
    font-size: 16px !important;
  }
}
```

- `!important` is required to beat the inline `font-size` styles listed above. Measured with this rule: every listed control is 16px at 390px, and at 1280px every value is unchanged (12 / 13 / 14 / 15 / 16px as on `main`).
- Do **not** add `maximum-scale=1` or `user-scalable=no`. `index.html:5` stays `width=device-width, initial-scale=1.0, viewport-fit=cover`. Pinch zoom stays available.
- **Separate quirk, do not hack:** the stuck iOS standalone-PWA viewport (`t2619u`, `t2629u`-`t2631u`: bottom nav stopping partway up, cleared by force-quit + reopen) is a WebKit behaviour. Do **not** ship `scrollTo`, `visualViewport`, viewport-meta toggling or resize-nudge workarounds. The 16px floor removes the focus zoom that set it off in `t2627u`/`t2628u`. The PR body states this honest WebKit limit in one or two sentences.

## 4. Locked fix C: header and view-strip single line (F3)

- `.header-build-stamp`: `main.css:1835-1838` (no `white-space`), rendered at `src/ui/header.js:141`.
- DEV MODE badge: inline style `src/features/dev-mode/index.js:19-35` (`data-testid="dev-mode-badge"`), wrapped by the header chip button `src/ui/header.js:594-617` (`.header-dev-mode-chip`).
- `.header-strip__mode` ("Estimated Status View"): `main.css:2748-2753`, text at `header-strip.js:79`. `.header-strip` is `display: flex; justify-content: space-between` (2714-2720).
- The farm name already truncates: `.header-farm-label` has `overflow: hidden; text-overflow: ellipsis; white-space: nowrap` (1825-1832), and `.header-left` is `flex: 1 1 auto; min-width: 0` (1780-1786).

Locked rule (mobile only):

```css
@media (max-width: 899px) {
  .header-build-stamp,
  .header-dev-mode-chip,
  [data-testid="dev-mode-badge"],
  .header-strip__mode {
    white-space: nowrap;
    flex-shrink: 0;
  }
}
```

Measured with a DEV MODE chip added to the static header: on `main` at 375 and 390 the stamp is 2 lines, the badge 2 lines, the mode pill 3 lines. With the rule all three are one line, the farm name shrinks with an ellipsis, and `document.documentElement.scrollWidth == innerWidth` at 375 and 390.

## 5. Locked fix D: Move Step 3 date/time inputs (F4)

Move Step 3 date/time inputs are stacked full-width `.auth-input`s inside `.close-open-section` (block, 1354-1358): `move-wizard-date-out` / `move-wizard-time-out` (`move-wizard.js:317-327`) and `move-wizard-date-in` / `move-wizard-time-in` (`:382-404`). There is no grid.

Add, scoped to the Move wizard's close/open sections so other `.auth-input`s are unchanged:

```css
.close-open-section input.auth-input[type="date"],
.close-open-section input.auth-input[type="time"] {
  min-width: 0;
  max-width: 100%;
  -webkit-appearance: none;
  appearance: none;
}
```

Keep the native picker working (tap still opens the iOS picker) and keep the value readable and centred as today. Build confirms on the 390 Playwright screenshot that each input's right edge is inside its section and the viewport.

## 6. Locked fix E: Deliver Feed `.batch-sel` spacing (F5)

`.batch-sel` (`main.css:4444`) is `display:flex; justify-content:space-between; align-items:center`. Deliver Feed rows: `src/features/feed/delivery.js:165-180`, left text block (name + detail line ending in `$XX.XX/bale`, line 160) and right `.chk` radio circle (4452-4453). Add `gap: 8px;` to `.batch-sel`. The same class is also used by `src/features/events/feed-entry-inline-form.js:431`; the gap only adds space between its text and check circle, which is acceptable. Give the left text block `min-width: 0` only if a long batch name still touches the circle at 375px.

## 7. Locked fix F: Calendar `Pick date…` empty pill (F6)

`src/features/events/rotation-calendar/toolbar.js:72-88`: `renderPickDateButton` builds `input.toolbar__date-input` (76-82, empty value unless `state.anchor` is a custom date) and returns `span.toolbar__pick-date` with the `Pick date…` pill and the input (84-87). The pill click calls `input.showPicker?.()`.

- While no custom date is chosen (`isCustomDate` false), hide the empty input visually without removing it from rendering or the accessibility tree's reach: e.g. a class on the wrapper plus `position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none;` (not `display: none`, not `visibility: hidden`, which can make `showPicker()` throw). Once a custom date is chosen, show the input as today.
- Picker open: use `showPicker()` when it is a function, inside `try/catch`; otherwise fall back to `input.focus()` and `input.click()`.
- Keep the input in the DOM with the same class and `aria-label`, so tests or scripts that set its value still work. No test references `Pick date`, `toolbar__date-input` or `showPicker` today (only the frozen `tests/fixtures/light-lock-aa2f48bf/main.css.txt`, which compares against `git show aa2f48bf` and is unaffected). If Build finds a Playwright spec that clicks or fills the input directly, keep it working (e.g. `force`) and say so in the PR.
- This is a small polish item; if hiding it safely turns out to need more than the above, leave F6 out and log it as a follow-up rather than widening the PR.

## 8. Out of scope (keep the PR tight)

- No change to `gtho_v2_map_range` (`src/features/map/heat-state.js:12`) or the saved custom map range. The `t2625u` `Dec 11, 2026` End date was a range saved on the device.
- No Move Step 3 overlap warning, no `"Delivered: N bale"` label change, no `Start Time < Departure Time` warning. Log these as a separate UX follow-up. Start Time warning: **CLOSED 2027-01-01:** superseded by #863 (OI-0365), which links the close and new-start times and makes Save reject a mismatch.
- No change to `supabase/`, migrations, `RELEASED_SCHEMA_VERSION`, edge functions, `split-heads.js`, `cull-sheet.js`, or `.events-sheets` mount semantics. `.events-sheets` duplicate IDs are a separate follow-up.
- No phone-landscape Map layout change, no desktop layout change.
- No WebKit stuck-viewport workaround (§3).
- No new `OI-` number.

## 9. Acceptance criteria

1. **Map scroll (F1):** at 390×844 and 375×667, on the Farm map with **each** layer (Normal, Pasture heat, Top 10 bale, Bale days, Net Nutrient Flow):
   - `document.documentElement.scrollWidth <= innerWidth`.
   - After scrolling the Map view to its maximum, `.farm-map-canvas` bounding box `bottom <= .bottom-nav` bounding box `top`, with the gap coming from the existing bottom padding.
   - No control overlaps or is clipped by `.bottom-nav`; Back, layer buttons, date pills and legend stay reachable.
   - When content fits, canvas and chrome bounding boxes match `main` within 1px and there is no scroll.
   - Leaflet fills the canvas (tiles cover the frame, no grey band) after switching to NNF and after scrolling.
   - 430×932 unchanged; phone landscape (844×390) unchanged and still non-scrolling; desktop 1280 unchanged.
2. **Input floor (F2):** at 390px, computed `font-size >= 16px` on the map From/To date pills, Move Step 3 date/time, Deliver Feed Date/Time, Feed Check date/time and Calendar `Pick date…` input. At 1280px, computed sizes equal `main`. `index.html` viewport meta unchanged.
3. **Header / strip (F3):** at 375 and 390 with the DEV MODE chip, the build stamp, `DEV MODE` and `Estimated Status View` each render on one line; farm name ellipsizes; `scrollWidth <= innerWidth`.
4. **Move Step 3 (F4):** at 390 and 375, date/time inputs stay inside their section and the viewport; picker still opens.
5. **Deliver Feed (F5):** at 390, at least 8px between the end of the detail/price text and the `.chk` circle.
6. **Calendar (F6):** at 390, no empty grey date pill beside `Pick date…`; tapping `Pick date…` opens the picker; after choosing a date the input shows it.
7. `npm run lint`, `npm run build`, and the full box suite pass in `TZ=UTC` and `TZ=America/New_York`.

## 10. Tests and evidence required from Build

- Targeted unit tests for the touched CSS areas (`oi-0261-0263-axis-readiness-map`, `safe-area-456`, `oi-0349`, `oi-0351`, Calendar toolbar / feed delivery tests) plus the full box suite, UTC and America/New_York.
- New CSS guard unit test (style of `tests/unit/safe-area-456.test.js`): the §2 media block exists and is scoped to `(max-width: 899px) and (min-height: 501px)`; the §3 16px floor exists under `max-width: 899px`; `index.html` has no `maximum-scale` / `user-scalable`.
- Playwright at 390×844 and 375×667 (spot check 430×932, 844×390 landscape, 1280 desktop), before (`main`) and after, with screenshots and a trace:
  1. Farm map, each layer including Net Nutrient Flow, top of scroll and max scroll (show the map frame bottom above the nav).
  2. Header with DEV MODE chip and the view strip.
  3. Move Step 3 date/time.
  4. Deliver Feed batch list.
  5. Calendar toolbar with `Pick date…`.
- Use placeholder farm and member data only; no real personal emails.

## 11. Docs and PR block

Bundle into the code PR:
- Copy of this brief at `session_briefs/MOBILE_POLISH_MAP_INPUTS_HEADER_2026-12-23.md`.
- `PROJECT_CHANGELOG.md` entry for the mobile polish.
- `PROJECT_STATUS.md` "Last updated" refresh, as usual.
- No `OPEN_ITEMS.md` row unless an `OI-` is assigned.

PR body `## Docs` links this brief (repo path once landed: `session_briefs/MOBILE_POLISH_MAP_INPUTS_HEADER_2026-12-23.md`). PR body also notes the WebKit standalone stuck-viewport limit from §3 and lists the out-of-scope follow-ups from §8.

## 12. Open questions

None.

---

## 13. Amendment 1 (2026-12-23, 4:32 PM ET — from PR #784 review BLOCK `#4848`)

PR #784 (`065265ac22cd1f6ab864801e46712bdfef12c48b`) matched rev 1 verbatim, and real visual review of Build's 375px / 390px PNGs caught two regressions caused by §3 and §4 of rev 1 (plus a right-edge clip on the top header row at 375px). **Amend §3 and §4 as follows (exact copy unchanged — no wording change needed):**

### 13.1 Amend §4 — keep `.header-strip__mode` AND the top header right cluster inside 360 / 375 / 390px
- **`.header-strip` (`main.css:2714-2720`):** under `@media (max-width: 899px)`, add `flex-wrap: wrap; gap: var(--space-2);` (and keep `white-space: nowrap; flex-shrink: 0;` on `.header-strip__mode`) so `"Estimated Status View"` drops cleanly onto a second line on narrow phones instead of clipping past the right edge (`431px` vs `360`/`375`/`390px`). Do **not** shorten the label.
- **Top header row (`main.css:1780-1794`, `:1835-1838`, `:1880-1887`):** in `after-05-header-dev-strip-375x667.png`, `white-space: nowrap; flex-shrink: 0;` on `.header-build-stamp` + `.header-dev-mode-chip` pushed the right-side user avatar / `?` button past `375px`. Under `@media (max-width: 899px)`:
  - Do **not** put `flex-shrink: 0` on `.header-build-stamp`; give `.header-build-stamp` `white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; max-width: 100%;` (or allow the top header row to wrap `.header-right` / `.header-build-stamp` cleanly onto a second row below `480px`), while keeping `DEV MODE` badge single-line `white-space: nowrap; flex-shrink: 0;`.
  - **Acceptance rule:** at **360, 375, and 390px** (with `DEV MODE` chip shown), **every** visible control in `.header-right` (Field button, theme toggle, help/`?`, user avatar) **and** `.header-strip__mode` satisfy `getBoundingClientRect().right <= clipEdge` (where `clipEdge` is `min(viewportWidth, nearestClippingAncestor.right)`), with zero clipped characters.

### 13.2 Amend §3 / map date range row — keep 16px From/To dates readable at 360 / 375 / 390px
- **`main.css:4740-4745`:** line `4742` currently sets `.farm-map-heat-range { flex-wrap: nowrap; gap: 4px; }` inside `@media (max-width: 599px)`. With `16px` `.farm-map-heat-date` inputs, sharing one row with `"Last 12 months"` squeezes the year under the calendar icon at `375px`.
- Change inside `@media (max-width: 599px)`:
  - `.farm-map-heat-range { flex-wrap: wrap; gap: 4px 6px; }`
  - `.farm-map-heat-label { flex: 1 1 140px; min-width: 0; }`
  - `.farm-map-heat-range .btn { flex: 0 0 auto; }` (so `"Last 12 months"` drops cleanly onto row 2 when both 16px date pills need the width).
  - Verify §2 map scroll clearance (`canvas.bottom <= nav.top` at max scroll) still holds on `390×844` and `375×667` with the wrapped date row!

### 13.3 Updated Playwright assertions required before re-review
- At **360×740, 375×667, and 390×844** (Map AND Calendar views, with `DEV MODE` chip shown):
  - Assert `.header-strip__mode` `right <= stripClipRight` and single-line text.
  - Assert every `.header-right` control (theme toggle, avatar/`?`, Field) has `right <= headerClipRight`.
  - Assert both `.farm-map-heat-date` inputs show their full date without clipping/overlap against the calendar icon (`input.scrollWidth <= input.clientWidth` or bounding check + PNG visual confirmation).
  - Re-verify `canvas.bottom <= nav.top` at max scroll on `390×844` and `375×667` with all 5 layers incl. NNF.
- Non-blocking polish: refresh the `1280` desktop spot-check PNGs so the main content area is rendered instead of blank.
- Keep `session_briefs/MOBILE_POLISH_MAP_INPUTS_HEADER_2026-12-23.md` synced to this amended brief sha256!

---

## 14. Amendment 2, rev 2 (2026-12-23, 5:14 PM ET — PR #784 landscape date pills + legend width)

Amendment 1 (`3d9a1caa54776d148657aab463a8f6b40f1437e5`) passed every check it targeted. In phone landscape (`844×390`), rev 1's `16px` input floor collided with `main.css:4851` (`width: 112px`), clipping both heat-layer date pills to `"12/23/202"`. Build verified on local unpushed `afef72bb` that widening line `4851` alone fixes the date pills (`151px`, full `MM/DD/YYYY`), **but** squeezes `.farm-map-heat-legend` (`flex: 1 1 auto; min-width: 0;`) from `174px` to `98px`, collapsing NNF canvas height from `14px` to `0px` and overlapping the header.

### 14.1 Narrow exception to §8 (Option A — both lines inside the existing landscape block)
Inside `@media (orientation: landscape) and (max-height: 500px)`, update **both** `main.css:4851` and `main.css:4852`:
```css
.app-content:has(.loc-mgmt-map) .farm-map-heat-date { width: auto; min-width: 150px; max-width: none; }
.app-content:has(.loc-mgmt-map) .farm-map-heat-legend { flex: 0 0 auto; min-width: 260px; max-width: 420px; }
```
- The existing `.farm-map-heat` strip (`main.css:4846`) already has `flex-wrap: nowrap; overflow-x: auto;`, so keeping `.farm-map-heat-legend` at `260px`–`420px` lets the user swipe horizontally to read the legend without shrinking the map canvas or overlapping the header. (If `min-width: 260px` leaves NNF `.farm-map-heat` taller than `110px`, adjust `min-width` up slightly within `260px`–`420px` so the NNF caption wraps to 2–3 lines and the canvas stays usable.)
- Keep `.farm-map-heat-range` `flex-wrap: nowrap`, keep `.farm-map-heat` `overflow-x: auto`, keep phone landscape non-scrolling overall, and do **not** touch portrait rules or desktop rules.

### 14.2 Verification required before re-review
- Unit test guard verifying inside `@media (orientation: landscape) and (max-height: 500px)`: `.farm-map-heat-date` no longer pins `width: 112px` and sets `max-width: none`, and `.farm-map-heat-legend` sets `flex: 0 0 auto` (no `min-width: 0` collapse).
- Updated `844×390` landscape Playwright PNGs (NNF + Bale-fed + date-row crop) verifying:
  - Both full `MM/DD/YYYY` dates clear the calendar icon at `16px`.
  - `.farm-map-heat` does **not** overlap the header above it (`heat.top >= previousSibling.bottom` / no visual collision).
  - NNF `.farm-map-canvas` height is **strictly better than `3d9a1caa`'s `14px`** (target `>= 100px`), and all other heat layers stay `>= 120px`.
  - Row stays `nowrap`, `.farm-map-heat` keeps `overflow-x: auto`, and page stays non-scrolling overall (`app.overflowY === hidden`).
- Sync `session_briefs/MOBILE_POLISH_MAP_INPUTS_HEADER_2026-12-23.md` to this amended brief sha256, run targeted + full box suite (`TZ=UTC` and `TZ=America_New_York`), update PR body, and have Bridge re-ping Design for the final delta pass.
