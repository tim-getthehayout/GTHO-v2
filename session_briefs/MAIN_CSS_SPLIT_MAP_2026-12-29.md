# main.css split map

**Status LOCKED — Ready for build — Design — Dec 29 2026 — base d6b7dd7a**

**Start after Animals split PR 2 (#846) merges; rebase and re-verify.** Before the first commit, rebase onto whatever `main` is then and re-verify this inventory: the line count, the sha256, every slice boundary, and the list of tests that read `main.css`.

- Base analyzed: `d6b7dd7a8a428e08fd418a1a9d30e6c2420b0c14` (box checkout `/workspace/gtho-test/sha-d6b7dd7a8a42`).
- `src/styles/main.css`: **6,467 lines** confirmed (`wc -l`), 173,643 bytes, sha256 `e1795feed39b07ade26a6277ba507600af56b4503876c26ed3cda679d1436c34`. UTF-8, LF only, no tabs, ends with `}` + newline.
- **#846 check:** #846 (head `8112c8fb5fa485b25e2fbab544faaf1118ac1706`) changes 21 files: Animals JS modules, two test files, and docs. It touches **nothing** under `src/styles/`. `main.css` at `8112c8fb` is byte-identical to the base (same sha256, 6,467 lines), and #846 changes no test that reads `main.css`. At the time of writing, Forgejo `main` already points at `8112c8fb`, so #846 appears to have merged. Build still rebases onto current `main` and re-verifies.
- Owner: GTHO Build implements. This document is Design's map only.
- Its own PR. Hold all other CSS work from the start of this PR until it merges.
- Behavior-preserving only. No feature, logic or UI change. Do not rename any CSS selector, custom property, keyframe, or class. Do not reformat, reorder, or edit any moved line.
- Each moved line is verbatim. One new file per commit.
- PR body: `## Docs` linking this brief (repo path `session_briefs/MAIN_CSS_SPLIT_MAP_2026-12-29.md` once landed).

## 1. Decisions at a glance

1. Split `main.css` into **20 contiguous slices** in `src/styles/`, named `01-…css` through `20-…css`. Each slice is at most 490 lines. `main.css` becomes an ordered list of 20 `@import` statements and nothing else.
2. Every slice is a contiguous run of original lines, and the slices are imported in original order, so the cascade cannot change. Where grouping by feature and keeping contiguous slices would conflict, contiguous slices win. Several files therefore hold more than one feature, and the Rotation Calendar is split across four files.
3. Load path stays as it is: `index.html` line 34 has `<link rel="stylesheet" href="/src/styles/main.css" />`. No JS imports CSS. There is no PostCSS config, and Vite 8.0.8 resolves CSS `@import` itself and bundles it with lightningcss 1.32.0.
4. Mechanical proof: the production build's CSS is **byte-identical** before and after. Design checked this on a scratch prototype outside the repo (§4.1).
5. Tests that read `main.css` as text switch to one shared helper that rebuilds the original text by expanding the `@import` lines in order. Only the read line changes. Every assertion stays as it is (§2.5).
6. Extract **from the top down**, one slice per commit, so every intermediate `main.css` is valid CSS: `@import` lines first, then the not-yet-moved remainder (§5).

## 2. Inventory

### 2.1 How the CSS is loaded and built

| Item | Finding |
|---|---|
| Loader | `index.html:34` stylesheet link to `/src/styles/main.css`. `dashboard.html` is a separate page and loads Google Fonts only. |
| Other CSS files | `src/styles/main.css` is the only CSS file in the repo outside `node_modules` and `dist`. Leaflet CSS loads from unpkg at runtime. |
| Vite | `vite.config.js` has no `css` options and there is no `postcss.config.*`. Vite 8.0.8 inlines `@import` natively. |
| Production output | One file, `dist/assets/index-<hash>.css`, minified by lightningcss. Base build: `index-CXsnx9xX.css`, sha256 `b715055e15a68c54bfc9084a26c0f70656303b3cc424fbedfeafd02795abe132`. |
| Dev server | Playwright runs against `npx vite --port 5173` (`playwright.config.js`). Dev serves `main.css` unchanged today. |

### 2.2 Structure counts (base)

| Item | Count |
|---|---|
| Top-level blocks | 1,117 |
| `{` / `}` (comments stripped) | 1,279 / 1,279 |
| `@media` | 51 (49 top-level; 2 nested inside the header block at 1997–2049: `(max-width: 479px)` at 2016 and `(min-width: 480px) and (max-width: 899px)` at 2039) |
| `@keyframes` | 2: `sync-dot-spin` (449), `toast-fade` (4550–4553) |
| `@page` | 3: `@page` (5162), `@page certifierPacket` (5344), `@page pregWorksheet` (5416) |
| `@import`, `@layer`, `@font-face`, `@supports`, `@charset`, `url()` | none |
| `prefers-color-scheme` | none. Dark mode is `:root[data-theme="dark"]` (OI-0317). |
| `!important` | 21 |
| Custom properties declared | 107 distinct |
| Distinct class selectors | 859 |
| Largest top-level block | `:root` tokens, 1–136 (136 lines). No block is over 500 lines. |

Top-level at-rule ranges: `@media` 268–272, 349–394, 397–398, 450–452 (prefers-reduced-motion), 1511–1522, 1537–1543, 1592–1596, 1607–1611, 1793–1795, 1964–1966, 1980–1983, 1985–1988, 1997–2049, 2379–2384, 2386–2391, 2393–2437, 2479–2488, 2573–2586, 2721–2725, 3499–3504, 4590, 4841–4846, 4847–4871, 4872–4888, 4889–4965, 4989–4992, 4993–4998, 5022–5032, 5033–5035, 5036–5050, 5161–5237 (print), 5252–5259 (print), 5334–5341, 5343–5409 (print), 5411–5432 (print), 5456–5465, 5519–5522 (1100px), 5523–5526, 5541, 5664–5667, 5682–5688, 5783–5793 (768px), 5930–5933 (767px), 6200–6257, 6284–6323, 6351–6406, 6444–6449, 6451–6458, 6460–6467. Every `@media` block stays whole inside one slice, because every slice boundary falls between top-level blocks.

### 2.3 Section map (existing comments)

Line ranges run from each section comment to the line before the next one.

| Lines | Section (comment) | What it styles |
|---|---|---|
| 1–137 | Design system tokens | `:root` colors, aliases, neutrals, tints, spacing, radius, shadows, safe area, type |
| 138–193 | Dark mode (OI-0317) | `:root[data-theme="light"]`, `:root[data-theme="dark"]` token overrides |
| 194–212 | Reset | universal reset |
| 213–227 | Form controls | native control colors and placeholders |
| 228–298 | App shell, mobile-first | `#app`, header, content |
| 299–348 | Sheet styles, #456 safe-bottom | `.sheet-wrap`, `.sheet-panel` |
| 349–395 | Desktop layout, grid areas | desktop `@media (min-width: 900px)` |
| 396–453 | Sidebar components, #510 hidden, sync dot, OI-0184 | `.dsk-sidebar`, nav items, sync dot, `sync-dot-spin` |
| 454–460 | Screen heading | placeholder screens |
| 461–577 | Auth overlay, support line, login stamp | login card |
| 578–650 | Buttons, sticky sheet actions | `.btn` variants |
| 651–671 | Cards, `[hidden]` guards | `.card`, `.card[hidden]`, `.btn[hidden]` |
| 672–686 | Form elements | labels, inputs |
| 687–780 | Wizard, species grid, review card | onboarding wizard |
| 781–844 | Settings, sync status | settings sections |
| 845–998 | Filter pills, badges, location list, forage rows, divider, action bar, form select | shared lists |
| 999–1154 | Group cards, class rows, species header, animal table, search bar | Animals lists |
| 1155–1393 | Event list/card, window rows, strip progress, location picker, move wizard, close/open split | Events and Move wizard |
| 1394–1497 | Observation fields (OI-0040/41, OI-0114) | observation inputs |
| 1498–1529 | Member management (CP-66, OI-0362) | member rows |
| 1530–1807 | Dashboard, group card, FAB, progress bar, batch card, field mode, feed dot | dashboard and field mode |
| 1808–2320 | Header bar §17.2, farm picker button, build stamp, What's new, theme button/menu, farm picker, user menu, cross-farm chips, nav badge | header and menus |
| 2321–2587 | Mobile bottom nav, OI-0155 active, mobile flex shell, OI-0192 update bar, What's new sheet | phone shell |
| 2588–2923 | Dashboard stats, metric cell, view toggle, group composition, tasks, todo cards, banners, teal button, hidden utility | dashboard sections |
| 2924–4518 | Rotation Calendar CP-54 (header strip, toolbar, legend, loc-mgmt, scroll rail, connectors, list view, grid, blocks, sidebar, events screen) | calendar, locations, events. **1,595 lines** |
| 4519–4577 | Export backup CP-55, Import backup CP-56, `toast-fade` | backup |
| 4578–4608 | V1 group card, badge, button, layout utilities | V1 carry-over |
| 4609–4710 | Animals filter header, chip rows, groups filter row, BCS chip | Animals filters |
| 4711–4732 | V1 feed dialog | feed dialog |
| 4733–4768 | Feedback screen, category pills | Feedback |
| 4769–4805 | Observation inline fields | observations |
| 4806–5064 | Map view (OI-0263), heat layers (#526, #533), map picker overlay | Map |
| 5065–5083 | Assistant push-to-talk | Assistant |
| 5084–5137 | Confinement forage (OI-0209), Winter history (#451) | feed and calendar rows |
| 5138–5260 | Preg-check worksheet and print | Animals print |
| 5261–5306 | Settings → Connected assistants | connector link |
| 5307–5433 | Certifier audit packet, print pagination | Reports print |
| 5434–5478 | Batch weights / past refresh sticky headers | Animals sheets |
| 5479–5499 | Event Detail feed history toggle | Event Detail |
| 5500–5542 | Setup chat panel (OI-0325) | setup chat |
| 5543–5689 | Reports hub Phase 1 | Reports |
| 5690–5794 | #494 Milk page | Milk |
| 5795–5934 | Stored-feed plan card, forecast, scorecard (#436, #377, #507) | Feed plan |
| 5935–5986 | Guided setup chat (#437 PR D) | onboarding chat |
| 5987–6167 | Reports hub Phase 0, More sheet, App version sheet, Sync status sheet | Reports hub and sheets |
| 6168–6258 | Mobile Map controls drawer (PR C) | Map phone drawer |
| 6259–6450 | Refresh past event weights, Calf Weight Adjust | Animals weight sheets |
| 6451–6459 | Animals phone filter scroll | `.agc-wrap` static on phone |
| 6460–6467 | iOS 16px input floor (last rule) | inputs on phone |

### 2.4 Rules that depend on order across sections

76 selectors appear more than once, and 41 of them redeclare the same property. The cascade picks a winner by order when specificity is equal. The split keeps every rule in its original position, so none of these change. They are listed so reviewers know why order is locked. The notable cross-section cases:

| Selector | Earlier | Later | Effect of the later rule |
|---|---|---|---|
| `.header-nav` | 262 `display: none`; 269 desktop `display: flex` | 380 desktop `display: none` | Desktop hides the header nav (replaced by the sidebar). |
| `.dsk-sidebar` | 367 desktop `display: flex` | 396 `display: none`; 398 desktop `display: flex` | Hidden on mobile, shown on desktop. |
| `#app`, `.app-header`, `.app-content`, `.bottom-nav` | 228–291 base; 351–384 desktop | 2393–2437 phone flex shell | Phone shell overrides base and desktop values. |
| `.grp-loc-bar` | 2737 `border-radius: var(--radius-md)`, `margin-bottom: var(--space-3)` | 4587 `border-radius: var(--radius)`, `margin-bottom: 10px` | The V1 rule wins. |
| `.grp-card` | 1006 padding | 4578 V1 group card styles | V1 look adds background, border, radius. |
| `.sync-dot` | 423 | 817 | Same declarations repeated. |
| `.farm-map-controls-toggle` | 4817 `display: none` | 6168 drawer styles | Drawer styles add to the earlier rule. |
| `body.printing-preg-worksheet #preg-worksheet-print` | 5175 `@media print` | 5421 print pagination | Pagination resets overflow and height. |
| `.more-sheet-wrap.open` | `.sheet-wrap.open` (307) | 6030 | Docks the More sheet to the bottom. |
| `.agc-wrap` | 4609 `position: sticky` | 6455 phone `position: static` | Phone filter scrolls with the list. |
| `input`, `select`, `textarea` | 213 form controls | 6462 phone `font-size: 16px !important` | iOS zoom floor, last rule in the file. |

Tests also pin order: the 16px floor must stay last, and several tests check that one rule comes before another (§2.5).

### 2.5 Tests that read `main.css` source

`rg tests/` finds **45 files** that mention `main.css`: 42 unit test files that read it, the shared helper `tests/unit/helpers/theme-resolve.js`, and `tests/unit/theme-contrast.test.js`, which reads it through that helper. No e2e spec, script, or hook reads it. `tests/fixtures/light-lock-aa2f48bf/main.css.txt` is a frozen historical fixture compared with `git show aa2f48bf:src/styles/main.css`, so it needs no change.

**Required change, the same for every reader:** replace the `main.css` read with `readMainCssSource()` from a new test helper, `tests/helpers/main-css-source.js`. The helper reads `src/styles/main.css`. It expands each line that is an `@import "./NN-name.css";` by inserting that file's text, and keeps every other line, including any not-yet-moved remainder, in place. Before the split it returns `main.css` unchanged. During and after the split it returns exactly the original text, because each slice is verbatim. Do not point a test at a single slice: many checks look across the whole file, and the negative checks would pass without checking anything.

**Negative assertions** (these would pass vacuously if a test read only the entry file):

| Test | Line | Assertion |
|---|---|---|
| `tests/unit/safe-area-456.test.js` | 124 | `css` does not match `padding-bottom: calc(72px + var(--safe-bottom))` |
| `tests/unit/dark-mode-surfaces-guard.test.js` (via helper) | 51 | no `@media … prefers-color-scheme` |
| `tests/unit/polish-batch-792-followups.test.js` | 51–53 | no `[hidden] { display: none !important`, no bare `[hidden] {`, no `.btn-row[hidden]` |
| `tests/unit/oi-0352-app-updates-whats-new.test.js` | 944–945 | `.settings-build-stamp` not hidden |
| `tests/unit/oi-0261-0263-axis-readiness-map.test.js` | 262–263, 437, 442 | no opacity on readiness bands; no `#app:has(.loc-mgmt-map)`; no old safe-bottom calc |
| `tests/unit/oi-0266-calendar-scroll.test.js` | 130, 132, 238 | no `overflow-x: hidden` on body; no `.loc-mgmt__timeline-scroll`; no `.past-block:hover` |
| `tests/unit/mobile-header-pwa-pr-a.test.js` | 61 | field pill comment block has no bottom-nav/100dvh |
| `tests/unit/mobile-app-min-height-pr-e.test.js` | 39 | nothing before `#app {` has `@media` |
| `tests/unit/polish-batch-809-followups.test.js` | 134, 136, 392 | slice between `.card[hidden]` and `.btn[hidden]`; no important bare `[hidden]`; no residual max-width |
| `tests/unit/issue-464-metrics-width.test.js` | 120 | no `display: none !important` on collapsed metrics |
| `tests/unit/onboarding/setup-chat-host.test.js` | 704 | no raw hex from `#494 Milk page` to end of file |
| `tests/unit/oi-0273-ready-chip.test.js` | 326 | no `Ready?` |
| `tests/unit/oi-0349-net-nutrient-flow-map-polish.test.js` | 132–133 | no `.nnf-`, no `.farm-map-heat-tier` |
| `tests/unit/oi-0351-net-nutrient-flow-shading.test.js` | 278–279, 302 | same negative check, twice |
| `tests/unit/animals/animals-mobile-filter-scroll.test.js` | 71 | new static block has no `!important` |
| `tests/unit/events/feed-history-detail.test.js` | 565 | toggle block has no raw hex |
| `tests/unit/print-worksheet-pagination.test.js` | 41 | pagination block has no raw hex |

**Order, position, and end-of-file assertions** (these need the rebuilt text in original order):

| Test | Lines | What it checks |
|---|---|---|
| `animals/animals-mobile-filter-scroll.test.js` | 58–65 | static block after base rule and immediately before the floor comment |
| `animals/animals-past-refresh.test.js` | 177–185 | header rule before `.setup-chat-panel` and `#494` |
| `events/feed-history-detail.test.js` | 554–569 | toggle before setup chat and Milk; file tail is the floor |
| `print-worksheet-pagination.test.js` | 24–38, 69–76 | pagination position; filter rule and floor are the last rules |
| `mobile-flex-shell-map-pr-b.test.js` | 79–94 | 16px floor is the last rule; map section slice |
| `mobile-header-pwa-pr-a.test.js` | 64–65 | 16px floor is the last rule |
| `mobile-map-controls-drawer-pr-c.test.js` | 265–268 | tail from last `@media`; ends with `}` |
| `mobile-polish-map-inputs-header.test.js` | 82–90, 164–188 | file ends with the last `@media (max-width: 899px)`; landscape slice |
| `milk-paddocks-494.test.js` | 218 | slice from `#494 Milk page` to end of file |
| `oi-0352-app-updates-whats-new.test.js` | 946 | slice from What's new sheet comment |
| `onboarding/setup-chat-host.test.js` | 654–656, 700–704 | setup chat block ends at `#494 Milk page` |
| `preg-check-rechecks.test.js` | 753–765 | recheck rules relative to setup chat and Milk |
| `polish-batch-792-followups.test.js` | 27–44 | adjacency windows after anchors |
| `polish-batch-809-followups.test.js` | 130–135, 385–388 | order of `[hidden]` rules |
| `onboarding/guided-ui-composer.test.js` | 187–188 | splits light and dark at the dark block |
| `mobile-app-min-height-pr-e.test.js` | 37–40 | prefix before `#app {` |

**Other readers (plain content checks; same helper swap):** `animals/animals-filtered-batch-weights.test.js:269`, `assistant/client/oi-0268-hide-voice.test.js:85`, `assistant/ptt-dark-contrast.test.js:12`, `assistant/ptt-status-dismiss.test.js:9`, `calendar-scroll-rail-443.test.js:26`, `certifier-audit-packet.test.js:138`, `feed-pool-zero-unit.test.js:440`, `issue-541-pasture-dmi.test.js:390`, `map-bale-fed-533.test.js:208, 215`, `map-heat-526-screen.test.js:194`, `milk-nav-hidden-510.test.js:35, 82`, `mobile-ios-shell-stamp-pr-d.test.js:14`, `nutrient-flow-popup-auds.test.js:312`, `oi-0284-calendar-header-snap.test.js:25`, `oi-0353-herd-field-workflow.test.js:607`, `oi-0362-member-mobile-css.test.js:5`, `onboarding/driver-043-client.test.js:157`, `reports-hub-phase3.test.js:447`, `sheet-scroll-lock.test.js:107`, `helpers/theme-resolve.js:17` (serves `theme-contrast.test.js` and `dark-mode-surfaces-guard.test.js`).

`milk-nav-hidden-510.test.js:35` puts the CSS text into a jsdom `<style>`. jsdom does not load `@import`, so this site **must** use the rebuilt text, or the test would see no CSS at all.

## 3. Target files

Folder: `src/styles/`. Import order is the numeric order. Each slice starts at a section comment, and the line before each boundary is blank. Line ranges are inclusive base lines.

**Amendment (2026-12-29): Design ruled A on Dec 29 (ask-jscykp).** Amends §3 (the paragraph and table here) of the locked original brief, sha256 `bbec4480cb8fe186cd63eb9880ac15138237091b481eb0792caddf3b3467192e`. The original boundaries left slices 01–19 ending with a blank line, which `git diff --check` and the push check reject. Each boundary's blank separator line now starts the next slice: slices 01–19 end on their last rule line with a single trailing newline, and slices 02–20 start one line earlier with that blank line, followed by the section comment. The first boundary (between 01 and 02) has two blank lines; both move to the start of 02. The table below records the original ranges. This is whitespace placement only, and the concatenation, built-CSS byte identity, selector counts, and clean `git diff` checks all still apply.

| # | File | Base lines | Lines | Contents |
|---|---|---|---|---|
| 01 | `01-tokens-base.css` | 1–227 | 227 | tokens, dark mode tokens, reset, form controls |
| 02 | `02-shell-layout.css` | 228–460 | 233 | app shell, sheets, desktop grid, sidebar, sync dot, screen heading |
| 03 | `03-auth-buttons-forms.css` | 461–686 | 226 | auth overlay, buttons, cards, form elements |
| 04 | `04-onboarding-settings-lists.css` | 687–998 | 312 | wizard, species grid, review, settings, sync status, pills, badges, lists |
| 05 | `05-groups-animals-events.css` | 999–1393 | 395 | group cards, classes, animal table, search, events, move wizard |
| 06 | `06-observations-dashboard.css` | 1394–1807 | 414 | observations, members, dashboard, FAB, batch card, field mode |
| 07 | `07-header.css` | 1808–2166 | 359 | header bar, stamp, What's new, user and theme buttons, theme menu |
| 08 | `08-menus-bottom-nav-shell.css` | 2167–2587 | 421 | farm picker, user menu, chips, bottom nav, phone flex shell, update bar, What's new sheet |
| 09 | `09-dashboard-todos-banners.css` | 2588–2923 | 336 | dashboard stats, toggles, tasks, todos, banners, utilities |
| 10 | `10-calendar-locations.css` | 2924–3413 | 490 | Rotation Calendar start through collapsed metrics |
| 11 | `11-calendar-scroll-rows.css` | 3414–3838 | 425 | single scroll owner, rail, connectors, rows, list view, phone rows |
| 12 | `12-calendar-grid-blocks.css` | 3839–4248 | 410 | legacy grid, timeline, blocks, chips, readiness bands |
| 13 | `13-calendar-sidebar-events.css` | 4249–4518 | 270 | calendar sidebar, empty state, events screen, list and mobile events |
| 14 | `14-backup-animals-filters-feedback.css` | 4519–4805 | 287 | export/import backup, V1 utilities, Animals filters, feed dialog, Feedback, observation inline |
| 15 | `15-map.css` | 4806–5064 | 259 | Map view, heat layers, map picker overlay |
| 16 | `16-assistant-preg-worksheet-connector.css` | 5065–5306 | 242 | Assistant PTT, confinement forage, Winter history, preg worksheet, Connected assistants |
| 17 | `17-certifier-print-setup-chat.css` | 5307–5542 | 236 | certifier packet, print pagination, weight sheet headers, feed history, setup chat panel |
| 18 | `18-reports-milk.css` | 5543–5794 | 252 | Reports hub Phase 1, Milk page |
| 19 | `19-feed-plan-guided-chat.css` | 5795–5986 | 192 | stored-feed plan, forecast, scorecard, guided setup chat |
| 20 | `20-reports-hub-sheets-weights.css` | 5987–6467 | 481 | Reports hub Phase 0, More/version/sync sheets, Map controls drawer, refresh weights, Calf Weight Adjust, Animals phone filter, 16px floor |

Total: 6,467 lines. Largest file: 490 lines. No catch-all file.

Final `main.css` (20 lines, nothing else):

```css
@import "./01-tokens-base.css";
@import "./02-shell-layout.css";
... one line per file, in numeric order ...
@import "./20-reports-hub-sheets-weights.css";
```

Use exactly this form: double quotes, `./` relative path, one `;`, one per line, trailing newline, no comments. The test helper keys on this form.

**Sections over 500 lines:** only the Rotation Calendar section (2924–4518, 1,595 lines). It splits contiguously into files 10–13 at existing comment boundaries (3414, 3839, 4249), so order holds. The header block (1808–2320, 513 lines) is just over 500 and splits at 2167. No section needs a non-contiguous grouping.

**Why not JS imports or a subfolder:** the page loads CSS through an HTML link, and CSS `@import` is the mechanism that keeps that link unchanged. A flat `src/styles/` keeps paths short. A subfolder would also work, but it is not needed.

## 4. Verification recipe

### 4.1 Built-CSS byte diff (mechanical proof)

Design ran this on a scratch copy of the base outside the repo, split into the 20 slices above with the entry shown in §3:

- Source: concatenating the 20 slices in order reproduced the base `main.css` byte for byte.
- Production build (`npx vite build`): `dist/assets/index-CXsnx9xX.css`, sha256 `b715055e…be132`, **byte-identical** to the base build. An intermediate state (slices 01–03 imported, lines 687–6467 still in `main.css`) also built byte-identical.
- Dev server: the served CSS is **not** byte-identical. Vite's dev `@import` inlining adds or removes blank lines between some rules (about 780 whitespace-only differences). With all whitespace normalized, it is identical, and whitespace between rules does not change rendering. So the byte proof uses the production build, and the dev server used by Playwright is covered by the pixel diff.

Build's steps, on the PR's starting `main` and again at the final head:

1. `git show <start-main>:src/styles/main.css > /workspace/gtho-evidence/maincss-split/main.base.css`. Record its sha256.
2. Before: `npx vite build --outDir <evidence>/dist-before`. Record the sha256 of `dist-before/assets/*.css`.
3. After: `npx vite build --outDir <evidence>/dist-after`. Record the sha256 of its CSS.
4. `cmp` the two built CSS files. They must be byte-identical, with the same hashed file name.
5. Concatenate the 20 files in import order and `cmp` against `main.base.css`. They must be byte-identical. Also check that the final `main.css` is exactly the 20 `@import` lines.
6. Dev check: start `npx vite` on the start `main` and on the head, fetch `/src/styles/main.css`, and compare the CSS text after collapsing all whitespace runs. They must be equal.

Repeat steps 2–5 at each intermediate commit if cheap. At minimum, do them at the final head.

### 4.2 Selector-count check

On `main.base.css` and on the concatenation of the 20 files, with comments stripped, compare:

- count of `{` and `}` (base 1,279 each)
- count of `@media` (51), `@keyframes` names (`sync-dot-spin`, `toast-fade`), `@page` (3), `!important` (21)
- the sorted multiset of selector preludes, and the sorted multiset of declared custom properties (107 distinct)
- the count of distinct class selectors (859)

All must match exactly. The byte comparison in §4.1 already implies this. This check is a readable summary for the PR.

### 4.3 Playwright pixel diff

Use the repo's Playwright setup (`playwright.config.js`, dev server on port 5173). Use the local seeded demo session with the mocked `127.0.0.1:5999` backend, as in `tests/e2e/animals-mobile-filter-scroll.spec.js` (`seedSignedIn`), and the seeded specs for map, preg worksheet and print. Never use production. Keep the capture script outside the repo, in the evidence folder. Do not add a committed spec unless Build prefers one; if added, it is test-only.

Capture the same matrix on the starting `main` and on the final head:

- Viewports: desktop **1280×800**; phone **390×844** (`isMobile`, `hasTouch`); phone landscape **844×390** for the Map and the header, because landscape `@media` rules exist.
- Themes: **light and dark** (`localStorage gtho_theme`, `data-theme`), since dark mode exists.
- Stability: `reducedMotion: 'reduce'`, fixed clock and timezone (`America/New_York`), `document.fonts.ready`, network idle, and dismiss the What's new / update prompt with "Later". Mask the build stamp (`[data-testid="header-build-stamp"]`) if it differs between builds. Block or stub external requests (unpkg Leaflet, map tiles) the same way in both runs.

Screens, each at desktop and phone, light and dark:

1. Signed-out login overlay.
2. Dashboard `#/`, and field mode `#/field`.
3. Events calendar `#/events`, Events list view, and Map view `#/events?view=map` (plus phone landscape; Map controls drawer collapsed and expanded on phone).
4. Feed `#/feed` and Feed budget `#/feed-budget`.
5. Milk `#/milk`.
6. Animals `#/animals`, including a scrolled phone view (filter block).
7. Reports hub `#/reports`, `#/reports/dmi`, `#/reports/stored`, and `#/reports/certifier-packet`.
8. Settings `#/settings`, Todos `#/todos`, Surveys `#/surveys`, Feedback `#/feedback`.

Sheets and dialogs, each at desktop and phone, light and dark:

- Add/Edit Animal sheet, group edit sheet, split group sheet, classes manager.
- Group weights, Refresh past event weights, Calf Weight Adjust.
- Move wizard (first step and destination step).
- Preg-check worksheet preview.
- What's new sheet, App version sheet, Sync status sheet, and the mobile More sheet (phone).
- Theme menu, user menu, farm picker menu.
- Setup chat panel, if reachable in the seeded session.
- Print media (`emulateMedia({ media: 'print' })`) for the preg worksheet and the certifier packet, as in `tests/e2e/print-worksheet-pagination.spec.js`.

Compare each pair pixel by pixel (for example with Python PIL, which is installed on the box). Required result: **0 differing pixels** for every pair. Explain every non-zero diff with its cause (for example the build stamp, or a map tile), and show that it is not caused by CSS. Attach the before/after images and the diff counts to the PR or a linked evidence file.

### 4.4 Suite

Run the dual-time-zone full suite (`/workspace/gtho-test/run-pr.sh <SHA> UTC America/New_York`) on the starting `main` and on the final head. Both must be green, with the same test count apart from any added guard test. Base reference at `d6b7dd7a`: 630 files, 8,362 passed, 1 skipped. Also run lint and build.

Optional guard test, allowed: a unit test that reads the `@import` list in `main.css`, checks it is exactly the ordered list in §3, and checks every listed file exists. It must not replace the byte proof.

## 5. Commit order

Before commit 1, record the starting `main`, the base `main.css` sha256, the before build, the before screenshots, and the dual-TZ suite counts.

1. **Commit 1:** add `tests/helpers/main-css-source.js` and switch every reader in §2.5 to it, while `main.css` is still whole. Suite green.
2. **Commits 2–21:** extract files 01 through 20, one file per commit, from the top down. Each commit cuts its slice out of `main.css` byte for byte into the new file and puts that file's `@import` line at the end of the import list at the top of `main.css`. After commit *k*, `main.css` holds the imports for slices 01..k followed by the untouched remainder. `@import` must stay before all other rules, which is why extraction goes top down. Commit 21 leaves `main.css` as the 20 imports only.
3. **Docs:** any doc path note (for example `DOCS_MAP.md:92`) goes in the last commit or the same PR. No behavior change.

Every commit must build, and the suite must pass at the final head. Do not leave duplicate copies of moved lines.

## 6. Acceptance criteria

1. `main.css` is exactly the 20 ordered `@import` lines in §3. `index.html` is unchanged.
2. The 20 files are contiguous, verbatim slices of the starting `main.css` with the ranges in §3, and their concatenation is byte-identical to it.
3. The production built CSS is byte-identical before and after, with the same hashed file name.
4. Dev-served CSS is identical after whitespace normalization.
5. Selector-count check matches (§4.2).
6. Playwright pixel diff is 0 for every screen, sheet, viewport and theme in §4.3, or each diff is explained and shown not to be CSS.
7. Dual-TZ full suite green before and after; lint and build pass.
8. Test edits only change where the CSS text is read. No assertion is weakened or removed. Negative assertions still read the whole rebuilt text.
9. One new CSS file per commit, top down. No renames. No other CSS work in the PR.
10. PR body has a `## Docs` block linking this brief.

### Reviewer checklist

- [ ] Starting `main` recorded; inventory re-verified after rebase (line count, sha256, boundaries, reader list).
- [ ] `git diff` shows only `src/styles/`, the test helper, read-line edits in tests, and docs.
- [ ] Each slice matches its base range byte for byte (`cmp` against `sed -n` of the base).
- [ ] Import order is numeric and matches §3; no comments or blank lines added in the entry.
- [ ] Built CSS `cmp` clean; same output file name.
- [ ] Concatenation `cmp` clean.
- [ ] Selector counts match.
- [ ] Pixel diff table covers all screens, sheets, both viewports plus landscape, light and dark; all 0 or explained.
- [ ] Every test reader uses the helper; grep shows no remaining direct read of `src/styles/main.css` in tests except the helper and the historical fixture check.
- [ ] `milk-nav-hidden-510` injects the rebuilt text.
- [ ] Suite counts before and after recorded for UTC and America/New_York.
- [ ] Commit history is one CSS file per commit.

## 7. Risks and decisions for Tim

| Risk | Mitigation |
|---|---|
| An `@import` placed after other rules is ignored by the browser. | Top-down extraction keeps imports first; final entry is imports only. |
| A slice boundary lands inside a rule or `@media` block. | All boundaries fall on blank lines before section comments, between top-level blocks. |
| Dev server rewrites whitespace when inlining imports. | Byte proof uses the production build; dev is checked whitespace-normalized and by pixel diff. |
| Tests that read `main.css` would see only imports, and negative checks would pass vacuously. | Shared helper rebuilds the original text; all 43 readers switch to it in commit 1. |
| jsdom does not load `@import`. | `milk-nav-hidden-510` uses the rebuilt text. |
| Build stamp or map tiles cause screenshot noise. | Mask the stamp; stub external requests the same way in both runs; explain any remaining diff. |
| Later CSS work lands during the split and shifts lines. | Hold other CSS work; rebase and re-verify before starting. |
| A slice loses or gains a trailing newline. | Concatenation `cmp` catches it. |

**Decisions for Tim: none.** The plan follows Tim's Dec 29 ground rules.
