# Animals mobile: list scrolls behind the filter block (LOCKED)

**Status:** LOCKED (Sunday, Dec 27, 2026, ET). Queued for GTHO Build as a small follow-up PR **after** `Animals Filtered Batch Weights` (`feat/animals-filtered-batch-weights`) merges. Not started.
**Source:** Tim Joseph, live iPhone report on `1122-eafffca` (Sunday, Dec 27, 2026), relayed by Orchestrator (`ask-ev5x4e`): "Something happened on the animal screen. Scroll of the list goes behind the filters controls"
**Baseline inspected (read-only):** `main` @ `eafffca3df5f568c26420ba3263f4541320591d8`, worktree `/workspace/gtho-test/sha-eafffca3df5f`. `RELEASED_SCHEMA_VERSION = 78`, so **Estimate unweaned weights** is live on Animals.
**Branch & base:** `fix/animals-mobile-filter-scroll`, cut from `main` **after** `feat/animals-filtered-batch-weights` has merged. Do not stack on, or branch beside, the batch-weights branch: both PRs edit `src/styles/main.css`, and merges go one at a time.
**Scope:** 100% client-only, CSS-only. One new media-query rule. No DOM change, no JS change, no SQL, no migration, no `supabase/` change, no connector/MCP change, no edge redeploy.
**Decisions for Tim:** none. The fix restores the behavior desktop already has (the filter block scrolls away with the page) and matches Tim's report that the list must not go behind the filters.

---

## 1. Root cause (verified on the baseline, reproduced in Chromium)

### 1.1 The rule that pins the filters

`src/styles/main.css:4610`:

```css
.agc-wrap { position: sticky; top: 0; z-index: 20; background: var(--bg); padding-bottom: 8px; margin-bottom: 4px; }
```

- `.agc-wrap` is the Animals filter block: `filterWrap` in `src/features/animals/index.js:118`, appended first to `main.app-content` (`index.js:127`). It holds the group cards (`.animals-groups-filter-row`, appended at `index.js:409`), **Estimate unweaned weights** (`.adg-open-row`, `index.js:410-418`, only when `isUnweanedAdgReleased()`), the species / class / status / missing-weight chips, the search box, and the actions row (Reset, Clear search, Assign newborn to dam, Record a birth, + Add animal).
- The rule is unconditional: it applies at every width. It was added in `fe6cf3fc292af929385bd6de56856eaac9306100` (Apr 16, 2026, "feat: animals screen CSS — v1 tokens, badge colors, filter chips, BCS chips") and has not changed since (`git blame` on line 4610).
- `.agc-wrap` is used only by the Animals screen (`src/features/animals/index.js` and `src/styles/main.css`; tests reference it only as a query hook). No other list screen (Todos, Feed, Locations, Events) uses it.

### 1.2 What changed the scroll container on phones

`src/styles/main.css:2396-2425`, `@media (max-width: 899px)`, the mobile flex shell added in `e1550aee7c0f55b3bba6699ad2c972db3891e730` (Dec 24, 2026, 10:23 AM ET, "Keep the phone header and bottom menu in place with a 100dvh flex shell…"):

- `html, body` and `#app` get `overflow: hidden` (lines 2397-2409).
- `.app-header` becomes `position: relative` (lines 2413-2417), outside the scroller.
- `main.app-content` becomes the phone scroll container: `flex: 1 1 0; min-height: 0; overflow-y: auto` (lines 2418-2425).

Before that shell, the window scrolled on phones and `.app-content` was not a scroll container, so the sticky filter block never pinned. After it, on phones (`<= 899px`) the sticky `top: 0` resolves against `main.app-content`, so the whole filter block pins inside the content scroller. The Schema-78 release did not cause this; it made it worse, because **Estimate unweaned weights** (`8c0eefcf`, `index.js:410-418`) adds another row inside the pinned block.

### 1.3 Why list content shows above the group cards

- `main.app-content` has `padding: var(--space-5)` (`main.css:291-293`), and `--space-5: 16px` (`main.css:110`).
- A sticky `top: 0` sticks to the scroll container's **content** edge, which is below the container's top padding. So on a phone the pinned `.agc-wrap` stops 16px below the top of `main.app-content`.
- Scrolled list content keeps painting in that 16px padding band, in the strip between the bottom of the app header and the top of the pinned group cards. That is the sliver Tim saw.
- In the reproduction, the sliver at `scrollTop` 700 and 1400 reads "Cow · Cow-Calf Herd": it is an animal row's class · group line, not the sort header. The sort header (`Tag / ID ↑ · Class · Group` | `Weight`, `index.js:942-945`) is further up and hidden behind the app header at those offsets. Either way it is list content showing above the group cards, and the same fix removes it.

### 1.4 Desktop is not affected

At `>= 900px`, `main.app-content` declares `overflow-y: auto` (`main.css:384-389`) but grows with its content and never scrolls (`contentScrollTop` stays 0); the window scrolls instead. A sticky element inside a scroll container that does not scroll moves with that container, so on desktop `.agc-wrap` scrolls away with the page and never pins. Measured at 1280×800: at window scroll 350 the filter block top is −239.5px.

### 1.5 Measured baseline (`eafffca3`, Chromium, seeded demo herd of 60 animals, light and dark identical)

| Viewport | Scroll | `.agc-wrap` position | Filter block top / bottom (px) | Content top (px) | List px hidden behind the pinned filter block | List content painted in the band above the group cards |
|---|---|---|---|---|---|---|
| 390×844 | 0 | sticky | 125.5 / 585 | 109.5 | 0 | no |
| 390×844 | 350 | sticky | 125.5 / 585 | 109.5 | 238 | no |
| 390×844 | 700 | sticky | 125.5 / 585 | 109.5 | 459.5 (whole block) | yes (120 sample points) |
| 390×844 | 1400 | sticky | 125.5 / 585 | 109.5 | 459.5 (whole block) | yes (120 sample points) |
| 1280×800 | 0 / 350 / 700 / 1400 (window) | sticky (never pins) | scrolls away | — | 0 | no |

The pinned block is 459.5px tall on a 691.5px content area, which is why it covers almost the whole phone viewport.

With `@media (max-width: 899px) { .agc-wrap { position: static; } }` injected into the same page (no repo file edited), 390×844 light and dark at 0 / 350 / 700 / 1400: computed position `static`, filter block scrolls away (top −224.5 at 350, −574.5 at 700), 0 list px behind the filter block, 0 list sample points above the group cards. 1280×800 light and dark unchanged.

---

## 2. The fix (exact)

In `src/styles/main.css`, insert this block **immediately before** the line `/* Mobile polish: iOS Safari zooms the page when a focused control is under 16px. */` (line 6156 on the baseline), so the 16px input floor stays the last rule in the file:

```css
/* Animals: on a phone the filter block scrolls with the list. Sticky pinned it inside the
   .app-content scroller (mobile flex shell), 16px below the top padding, so rows slid behind it
   and showed in the padding band above the group cards. Desktop never pinned it. */
@media (max-width: 899px) {
  .agc-wrap {
    position: static;
  }
}
```

Rules:
1. Do not edit line 4610. The base `.agc-wrap` rule stays exactly as it is, so desktop CSS is byte-identical.
2. Do not append anything after the input-floor block. `tests/unit/mobile-header-pwa-pr-a.test.js` ("keeps the mobile 16px input floor as the last rule in main.css") fails if anything follows it, and `tests/unit/mobile-polish-map-inputs-header.test.js` reads the last `@media (max-width: 899px)` block.
3. Do not change `main.app-content` padding, the mobile flex shell, `.app-header`, or `.bottom-nav`.
4. No `!important`. The override comes later in the file with the same specificity, so it wins at `<= 899px`.
5. No DOM or JS change in `src/features/animals/index.js`.

---

## 3. Behavioral contract

Scroll positions are `main.app-content.scrollTop` on phones and `window.scrollY` on desktop. Check 0, 350 and 700 (and 1400 as a deep-scroll extra), in light and dark.

### 3.1 Phone, 390×844 (and any width `<= 899px`)

- Computed `position` of `.agc-wrap` is `static`.
- At scroll 0 the screen looks exactly as it does today: group cards, Estimate unweaned weights, chips, search, actions, then the filtered count, the sort header and the rows.
- When the user scrolls, the filter block scrolls up and out with the page, the same way it does on desktop. It never stays pinned over the list.
- No part of `[data-testid="animals-list"]` (filtered count, sort header, rows) is ever painted inside the visible rectangle of `.agc-wrap`.
- No part of `[data-testid="animals-list"]` is ever painted between the top of `main.app-content` and the top of `.animals-groups-filter-row` while the group cards are on screen. Nothing from the list shows above the group cards.
- While the group cards are on screen, the sort header's top is at or below the group cards' bottom.
- The app header and bottom menu stay fixed in place (mobile flex shell unchanged).
- Filter controls, search, and buttons keep working exactly as today; only their scroll behavior changes.

### 3.2 Desktop, 1280×800

- Computed `position` of `.agc-wrap` stays `sticky`, and the block keeps scrolling away with the window as it does today.
- Same no-overlap and nothing-above-the-group-cards checks as 3.1. They already pass on desktop and must keep passing.

### 3.3 Compatibility with Animals Filtered Batch Weights

That PR adds `animals-batch-weights-row` with `animals-batch-weights-open` inside `animals-list`, directly after `animals-filtered-count`, plus `.animals-batch-weights-row` CSS. This fix does not touch `index.js` or that row. Because this branch is cut after that merge, the new row is part of the list and is covered by the "no list content behind or above the filter block" checks. The Playwright checks treat `animals-list` as a whole, so they cover the new row without naming it.

---

## 4. Files to touch

| File | Change |
|---|---|
| `src/styles/main.css` | Add the §2 block immediately before the input-floor comment. Nothing else. |
| `tests/unit/animals/animals-mobile-filter-scroll.test.js` (new) | CSS text assertions in §5. |
| `tests/e2e/animals-mobile-filter-scroll.spec.js` (new) | Playwright scroll checks in §6, using the local seeded demo session pattern from `tests/e2e/mobile-ios-shell-stamp-pr-d.spec.js` (mocked `127.0.0.1:5999`, `farmer@example.com`). |
| `session_briefs/ANIMALS_MOBILE_FILTER_SCROLL_FIX_2026-12-27.md` | Copy of this brief. |
| `PROJECT_CHANGELOG.md` | One row: client CSS fix, no SQL, no migration, no schema or connector change. |
| `src/data/release-notes.js` | One farmer-facing highlight, for example: "On a phone, the Animals filters now scroll away with the list instead of covering it." Follow the file's existing newest-first rule; if a test pins the newest entry, update that test only as that rule requires. |

Not touched: `src/features/animals/index.js`, any other `src/` file, `supabase/`, `src/calcs/`, `src/data/schema-release.js`, connector/MCP, edge functions, `tests/unit/mobile-header-pwa-pr-a.test.js`, `tests/unit/mobile-polish-map-inputs-header.test.js`.

---

## 5. Unit test matrix (run in UTC and America/New_York)

New file `tests/unit/animals/animals-mobile-filter-scroll.test.js`, reading `src/styles/main.css` as text:

1. The base rule is unchanged: `.agc-wrap { position: sticky; top: 0; z-index: 20;` still matches.
2. There is exactly one `@media (max-width: 899px)` block containing `.agc-wrap { position: static; }`.
3. That block comes after the base `.agc-wrap` rule and before `/* Mobile polish: iOS Safari zooms the page when a focused control is under 16px. */`.
4. The new block contains no `!important`.
5. The mobile flex shell still makes `main.app-content` the phone scroller: inside `@media (max-width: 899px)`, `.app-content` still has `overflow-y: auto`. This guards the assumption behind the fix.
6. `src/features/animals/index.js` still creates `filterWrap` with class `agc-wrap` and appends it to the screen container.
7. Existing `mobile-header-pwa-pr-a.test.js` (input floor last) and `mobile-polish-map-inputs-header.test.js` pass unchanged.
8. Full suite passes in both zones with the same counts as `main` plus the new tests, 0 failed.

---

## 6. Playwright evidence (in the PR or a linked file)

Matrix: 390×844 and 1280×800, light and dark, scroll 0, 350, 700 (plus 1400). Seed a local demo herd with at least 40 animals so the list scrolls well past 700. Include one phone run with a group card checked and one with a search term, to show filtered lists behave the same.

At each point record, with `getBoundingClientRect()`:
- computed `position` of `.agc-wrap`;
- rectangles of `main.app-content`, `.agc-wrap`, `.animals-groups-filter-row`, `[data-testid="animals-list"]`, and the sort header (the `animals-list` child whose text contains `Tag / ID`);
- the scroll owner and offset (`main.app-content.scrollTop` on phone, `window.scrollY` on desktop).

Assertions:
1. Phone: computed position is `static`. Desktop: computed position is `sticky`.
2. Zero overlap: clip both the `.agc-wrap` rectangle and the `animals-list` rectangle to the visible scrollport (phone: `main.app-content` box; desktop: from the bottom of `.app-header` to the bottom of the window). The intersection of the clipped rectangles has height 0 (tolerance 0.5px). Do not use `elementFromPoint` for this check: the pinned block has `z-index: 20`, so hit-testing returns the filter block even when rows are underneath it.
3. Nothing above the group cards: if `.animals-groups-filter-row` is on screen, sample `elementFromPoint` on a grid across the band from the visible top of the scrollport to the top of the group cards. No sampled element is inside `animals-list`. (Here hit-testing is valid, because nothing covers that band.)
4. Sort header order: while the group cards are on screen, the sort header's top is at or below the group cards' bottom.
5. Phone scroll owner unchanged: `window.scrollY` stays 0 and `main.app-content.scrollTop` changes.

Screenshots: one per viewport × theme × scroll point, attached or linked in the PR. On the phone at 700 and 1400 the list must fill the content area under the header with no filter block over it.

Baseline reference (before the fix), 390×844 at 700: filter block pinned at 125.5–585, 459.5px of list behind it, list text in the 16px band above the group cards.

---

## 7. Docs

PR body `## Docs` block: `session_briefs/ANIMALS_MOBILE_FILTER_SCROLL_FIX_2026-12-27.md`. The PR adds that copy of this brief, the `PROJECT_CHANGELOG.md` row, and the release-notes highlight from §4.

---

## 8. Non-goals

- No sticky replacement (for example a compact pinned filter bar or a "Filters" drawer) on phones. If Tim later wants filters to stay reachable while scrolling, that is a separate product decision.
- No change to desktop behavior or desktop CSS.
- No change to the mobile flex shell, header, bottom menu, or content padding.
- No change to filter logic, the filtered count, Estimate unweaned weights, or Batch weights.
- No DB, schema, migration, MCP, or edge-function change.

---

## 9. Design rulings that fill gaps (no Tim decision needed)

| Question | Ruling | Why |
|---|---|---|
| Unstick on phones only, or everywhere? | Phones only (`max-width: 899px`). | Desktop already scrolls the filter block away; leaving line 4610 alone keeps desktop byte-identical. |
| `static` or `relative`? | `static`. | Nothing inside `.agc-wrap` relies on it as a positioning anchor except the search wrapper, which sets its own `position: relative` (`index.js:606`). |
| Keep the filters pinned but fix the 16px gap? | No. | Closing the gap would still leave a 459px pinned block covering most of the phone screen, so rows would still scroll behind it. |
| Queue position | After Animals Filtered Batch Weights merges. | Both edit `src/styles/main.css`; one active branch per stream and one merge at a time. |
