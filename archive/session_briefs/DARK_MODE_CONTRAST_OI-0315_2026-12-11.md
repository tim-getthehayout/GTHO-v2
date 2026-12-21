# Dark mode: no light fill with light text anywhere (OI-0315)

**Status:** **SPEC'D — READY FOR BUILD** (docs only; client-only, no SQL, no migration, no redeploy of any function, no prod write). **No build before the Sat Dec 12, 3:38 PM ET usage reset.** Queue after #437 PR C. Design recommends it goes ahead of OI-0314 (Orchestrator slots).
**Authority:** Tim **t2243u** (7:07 PM ET Dec 11, via Orchestrator): "when in dark mode it is difficult to see the feed selection dialog when delivering feed. specifically the batch selection and quantity as its white with a light font. That should not exist anywhere in dark mode."
**OI:** **OI-0315** (new). Related: OI-0197 (PTT chrome contrast, same bug class), OI-0312 item 1 (guided chat bubble white-on-white, fixed with tint tokens), SP-6 tint pass (`tests/unit/theme-contrast.test.js`).
**Method:** read-only audit of origin/main `79ff4fd2` (`src/styles/main.css`, every `src/**/*.js` inline style) with ripgrep plus a small script that resolves tokens and computes WCAG contrast with the same luminance formula `theme-contrast.test.js` uses. Nothing was run in a browser, so Build confirms each fix visually (§6). All contrast numbers below are computed from the token values at main.css:4–55 (light) and 132–166 (dark).

## 1. Root cause

1. **Dark mode is `prefers-color-scheme: dark` only** (no class, no data attribute, no in-app toggle; `grep` finds no `data-theme` or `matchMedia` theme code). `:root { color-scheme: light dark }` is already set (main.css:4), and `input, textarea, select, button { color: var(--text) }` is in the base layer (main.css:187–193), so **native controls and `<option>` lists are not the cause**. `.field input` / `.field select` use `background: var(--bg)` (main.css:4155–4156).
2. **The dark block remaps only some tokens.** It (main.css:132–166) overrides `--bg`, `--text`, `--tint-*`, `--on-tint-*`, `--surface-selected` and the chip tokens. It does **not** override the older tokens that most of the app still uses: the V1 aliases `--green-l`, `--green-l2`, `--amber-l`, `--teal-l`, `--purple-l`, `--red-l`, `--blue-l` and `--*-d` (main.css:38–56), and the raw `--color-*-light` / `--color-*-dark` / `--color-green-light-2` (main.css:6–30). In dark mode they still resolve to pastel fills (`#EAF3DE`, `#97C459`, `#FAEEDA`, `#F2E8D2` …) and dark-ink greens/ambers (`#3B6D11`, `#854F0B` …), while `--text` flips to `#e8e6de`.
3. **The deliver-feed dialog hits it directly** (`src/features/feed/delivery.js`, `renderBatches`): the selected batch card is `background: var(--green-l)` (line 225, `#EAF3DE`) and the quantity row is `background: var(--green-l)` (line 208). The batch name (line ~176) and the quantity number (`.qty-val`, line 215, main.css:4149) set no colour, so they inherit `--text` `#e8e6de`: **1.09:1** on the pale fill, which is the "white with a light font" Tim sees. The − / + buttons are `background: var(--green-l2)` (lines 214, 216, `#97C459`) with `.qty-btn { color: var(--text) }` (main.css:4148): **1.62:1**. The quantity label and detail line use `--green-d` (`#3B6D11`, lines 212 and 219): once the card becomes a dark tint, that dark ink on a dark fill fails too, so the `--green-d` alias needs the on-tint remap as well.
4. **Why it keeps coming back:** the existing guard (`tests/unit/theme-contrast.test.js`, `ptt-dark-contrast.test.js`) checks a **named list** of selectors and sample controls. JS inline styles and any rule not on the list are unguarded, so every new screen written with the V1 aliases ships unchecked.

## 2. Design (one root fix, then sweep)

**Token fix first (fixes most sites with no JS edit).** In the dark block (main.css:132–166) remap the legacy aliases to the existing tint tokens, so one change covers every `var(--green-l)` / `var(--amber-d)` in JS and CSS. Light mode values stay exactly as today (the aliases are only re-pointed inside `@media (prefers-color-scheme: dark)`).

| Alias | Dark value | Note |
|---|---|---|
| `--green-l`, `--amber-l`, `--teal-l`, `--purple-l`, `--red-l`, `--blue-l` | `var(--tint-green)` … `var(--tint-blue)` | dark tint with `--text` on it: 10.24:1 (green) |
| `--green-l2` (`#97C459`, buttons / done fills) | **new** `--tint-green-strong`: light `var(--color-green-light-2)` (unchanged), dark `color-mix(in srgb, var(--color-green-base) 40%, var(--bg))` (`#374d1c`) | `--text` on it 7.50:1 |
| `--green-d`, `--amber-d`, `--teal-d`, `--purple-d`, `--red-d`, `--blue-d` | `var(--on-tint-green)` … `var(--on-tint-blue)` | on dark `--bg` and on the dark tints (6.66:1 on `--tint-green`) |

Careful: `--amber-d` is used as a **solid fill** with white text at `calendar-grid.js:1083–1084`. Re-pointing the alias would make that fill pale. Change those two lines to `var(--color-amber-dark)` (the raw token, unchanged in dark) when remapping.

**Then fix what the alias remap cannot reach** (rules that use the raw `--color-*` tokens, hard-coded colours, undefined tokens, and text on fixed fills): see §3 classes A, B, C. Rule for the swap: `var(--color-X-light)` → `var(--tint-X)`, `var(--color-X-dark)` used as text → `var(--on-tint-X)`. Light mode is pixel-identical (`--tint-X` is `--color-X-light` and `--on-tint-X` is `--color-X-dark` in the light block, main.css:73–87).

**Fixed fills that stay a fixed colour** (tan hay fill `#D4A76A`, map and chart data colours): keep the fill in both modes and give the text an explicit dark ink that does not flip: new `--ink-on-fill: #1a1a18` (same in both modes; 7.91:1 on `#D4A76A`).

## 3. Audit (every site, with the token to use)

Contrast is dark mode, `--text` `#e8e6de` unless stated. **A** = light fill + light text (unreadable, Tim's bug class). **B** = light fill + explicit dark text (readable, but a bright patch in a dark UI; "should not exist" per Tim, so move to the tint pair). **C** = dark-ink text on the dark background (fails AA). "Remap" = fixed by the §2 alias remap with no edit at that site.

### Class A: light fill and light text (21 findings)
| # | File:line | What | Fix |
|---|---|---|---|
| A1 | `feed/delivery.js:225` (+ name/detail text 176–179) | selected batch card `--green-l`, text inherits `--text`: 1.09:1 | remap; set `color: var(--text)` on the card; border `--green` stays |
| A2 | `feed/delivery.js:208`, `:215`; main.css:4149 | quantity row `--green-l`; `.qty-val` no colour: 1.09:1 | remap; `.qty-val { color: var(--text) }` |
| A3 | `feed/delivery.js:214,216`; main.css:4148 | − / + buttons `--green-l2` + `--text`: 1.62:1 | remap (`--tint-green-strong`) |
| A4 | `animals/index.js:1068` | picked animal row `--green-l` (+ border `--green-l2`), text inherits | remap |
| A5 | `animals/index.js:1313` | same pattern (cull / split picker) | remap |
| A6 | `events/move-feed-out.js:105` | selected row `--green-l`, text inherits | remap |
| A7 | `events/rotation-calendar/past-event-detail-sheet.js:372` | bale-grazed chip `--color-tan-light` with explicit `color: var(--text)`: 1.03:1 | `--tint-tan` + `--on-tint-tan` |
| A8 | `observations/_shared.js:139–140` | preview chip falls back to `#E8F5E9` / `#eee` because `--color-green-pale` and `--color-surface` do not exist; inactive text `--text3` | `--tint-green` / `--bg2`; text `--on-tint-green` / `--text2` |
| A9 | main.css:3503 `.past-block--stored-feed` | fill `#D4A76A`, `color: var(--text)`: 1.76:1 | `color: var(--ink-on-fill)` |
| A10 | main.css:3636 `.future-block--never-grazed` | same | same |
| A11 | main.css:3688 `.future-block__segment--tan` | same | same |
| A12 | main.css:3510 `.past-block--stored-feed.past-block--linked` | `--color-tan-light`, inherits `--text` | `--tint-tan` (or keep fill + `--ink-on-fill`) |
| A13 | main.css:3497 `.past-block--linked` | `--color-green-light-2` `#97C459`, text inherits: 1.62:1 | `--tint-green-strong` |
| A14 | main.css:2435 `.header-strip__toggle--active` | `--color-green-light`; it is a button, text `--text` | `--tint-green` |
| A15 | main.css:2515 `.toolbar__chip` | `--color-green-light`, text inherits | `--tint-green` |
| A16 | main.css:2563 `.toolbar__confinement--on` | `--color-green-light`, text inherits | `--tint-green` |
| A17 | main.css:3931 `.active-rotation-banner` | `--color-green-light`; chips / body text inherit (title 3938 is class C) | `--tint-green`; title `--on-tint-green` |
| A18 | `dev-mode/audit.js:286` | `--amber-l` (fallback `#fff3cd`), text inherits | remap |
| A19 | `dev-mode/audit.js:433,610,622,638` | `var(--bg-2, #fafafa)`: **`--bg-2` does not exist** (token is `--bg2`), so the near-white fallback always applies | `var(--bg2)` |
| A20 | `dev-mode/logs.js:151` | same `--bg-2` / `#f6f6f6` | `var(--bg2)` |
| A21 | `dev-mode/schema.js:117` | `--green-l` / `--red-l` with fallbacks `#d4edda` / `#f8d7da`, text inherits | remap; drop the hex fallbacks |

### Class B: light fill, explicit dark text (25 findings; readable, bright; 13 CSS rules + 12 JS sites)
CSS (swap `--color-X-light` / `-dark` or `--X-l` / `--X-d` to `--tint-X` / `--on-tint-X`): main.css:675 `.species-toggle.selected`; 1347 `.obs-required`; 1348 `.obs-optional`; 1434 `.invite-banner`; 2345 `.sp-open`; 2350 `.sp-progress`; 2355 `.sp-closed`; 2453 `.header-strip__mode--forecast`; 3045 `.loc-mgmt__ready-chip--ready` (remap); 3700 `.future-block__surplus-chip` (`rgba(255,255,255,0.9)` + green-dark: use `var(--bg3)` or `--tint-green` + `--on-tint-green`); 3862 `.events-log__badge--active`; 3910 `.events-log__submove-badge--active`; 4165 `.fb-dev-resp` (remap).
JS (all remap, no edit): `locations/index.js:34–36` (rating chip), `:574` (DRAFT), `:635`, `:643` (active filter chips); `feed/check.js:239` (+ `:168–169`), `:254`, `:259` (stepper buttons); `feedback/index.js:71`, `:84`, `:279`; `animals/cull-sheet.js:566`, `:699` (+ `:701`, `:704`).

### Class C: dark-ink text on the dark background (28 findings; 4.5:1 required)
Computed on dark `--bg` `#1a1a18`: `--color-green-dark` 2.81, `--color-amber-dark` 2.59, `--color-teal-dark` 2.81, `--color-red-dark` 2.47, `--color-blue-dark` 1.77, `--color-purple-dark` 1.70, `--color-tan-dark` 3.90. After the swap to `--on-tint-X` they are 6.7–8.2:1.
- CSS (7): main.css:375 `.dsk-logo-text`, 2000 `.bnav-item.active`, 3049 `.loc-mgmt__ready-chip--est` (+ dashed border), 2693 `.loc-mgmt__link`, 2876 `.loc-mgmt__sort--active`, 3365 `.paddock-col__tag--active`, 4503 `.event-feed-remaining-line`. First three use aliases (remap); last four use `--color-green-dark` (swap to `--on-tint-green`).
- JS, alias (remap): `events/detail.js:857`, `events/edit-group-window.js:113`, `events/index.js:921`, `events/place-wizard.js:204`, `events/move-wizard.js:352`, `dashboard/index.js:1009`.
- JS, raw token (swap to `--on-tint-X`): `dashboard/index.js:543,563,674,1118,1144,1599,1773`, `settings/index.js:939,1152`, `settings/v1-import.js:129,134,276,290` (129, 134, 276 use `--color-yellow-dark`, **which is not defined anywhere**; use `--on-tint-amber`), `events/measured-runout-line.js:47`, `ui/dmi-chart.js:27` (`--color-tan-dark`, 3.90:1; `--on-tint-tan`).

### Class D: token and head hygiene
- Undefined tokens used with a light fallback: `--bg-2` (A19, A20), `--color-surface` and `--color-green-pale` (A8), `--color-yellow-dark` (C), `--white` (`dashboard/index.js:1859`, fallback `#fff` is on an amber fill, harmless; define or inline `#fff`). The G3 guard (§4) makes every `var(--x)` in `src/` resolve to a defined token.
- `index.html:7` `theme-color` is a fixed `#3B6D11` (status-bar colour), and there is no `<meta name="color-scheme" content="light dark">`. Add the meta (first paint, overscroll and pull-to-refresh areas follow the scheme before CSS loads) and a dark `theme-color` via `media="(prefers-color-scheme: dark)"`. Low risk.
- Optional hardening: `option { background: var(--bg); color: var(--text); }` next to the base form rule (main.css:187) so the option list is explicit on engines that ignore `color-scheme` for popups. Not required for the bug (native popups follow `color-scheme`).

### Class E: audited and intentionally left alone (allowlist for the guard)
White text on solid brand fills (`--green`, `--amber`, `--blue`, `--red`: main.css:393, 538, 543, 780, 1557, 1939, 2124, 2197, 2391, 2396, 2511, 3469, 3484, 3685, 4006, 4065, 4078, 4082, 4133, 4170, 4226, 4396, 4472, 4478; JS `field-mode/index.js:446`, `feed/check.js:287`, `events/detail.js:1288`, `dashboard/index.js:1751,1859`, `animals/index.js:2770`, `observations/_shared.js:261`, `calendar-grid.js:1085`, SVG strokes `delivery.js:184`, `animals/index.js:1077,1304`): fine in both modes. **Note, not in this OI:** white on `--green` is 3.44:1 and on `--amber` 3.72:1, below AA for small text in light **and** dark; a separate light-mode item if Tim wants it. Map and chart data colours (`calcs/map-heat.js:15–20`, `ui/dmi-chart.js:21`, main.css:2633–2641 legend swatches, 4254 map canvas, 4419–4424, 4461 paddock labels with text-shadow), inset white focus rings (main.css:2634, 3494, 3508), dark toast pill (`ui/toast.js:11`, `--text` on `--bg` inverted by design). Not text-on-fill problems.

**Native controls: clean.** Every `<input>`, `<select>`, `<textarea>` in `src/` either sets `background: var(--bg)` / `var(--bg2)` or sets none (so `color-scheme` supplies the dark native fill); none sets a light hex fill. Date and time pickers follow `color-scheme`. The deliver-feed source `<select>` (`delivery.js:129–132`), paddock / carryover selects and date / time inputs are fine.

**Count:** 21 class A + 25 class B + 28 class C = **74 findings** plus class D hygiene. After the §2 alias remap, about 30 of them need no edit at the site.

## 4. Guard (simplest workable)
Repo tooling: ESLint only (`eslint.config.js`, flat, no CSS plugin), no stylelint, Vitest (`npm run test:unit`, jsdom) and Playwright e2e that needs a signed-in session and has no dark-mode run. A new dependency (stylelint) is not worth it. Use **one new Vitest file**, `tests/unit/dark-mode-surfaces-guard.test.js`, reusing the token and contrast helpers already in `theme-contrast.test.js` (move them to `tests/unit/helpers/theme-resolve.js`; behaviour unchanged):
- **G1 token completeness:** every legacy alias (`--(green|amber|teal|purple|red|blue)-(l|l2|d)`) and `--tint-*` / `--on-tint-*` has a dark override in the dark `:root` block, and resolved in dark: tint vs `--text` ≥ 4.5:1, on-tint vs tint ≥ 4.5:1, on-tint vs `--bg` ≥ 4.5:1, `--tint-green-strong` vs `--text` ≥ 4.5:1. Also asserts `:root` has `color-scheme: light dark`.
- **G2 CSS sweep:** for every rule in main.css outside the dark block, resolve `background` and `color` in dark. If the background is light (luminance > 0.4) and the text is the inherited `--text` or a resolved light colour, fail. If `color` resolves to a dark ink and the background is unset or dark, fail (needs 4.5:1 against `--bg`). Allowlist = class E selectors, each with a one-line reason.
- **G3 JS source sweep:** scan `src/**/*.js` string literals for (a) any `var(--name)` whose `--name` is not defined in main.css (catches `--bg-2`, `--color-yellow-dark`), (b) `background` set to a raw hex / rgb / `white` with luminance > 0.5 (allowed only with a `// theme-ok: reason` comment on the same line), and (c) `var(--color-*-light)` / `var(--color-*-dark)` in inline styles (use the tint pair).
- **G4 rendered check:** in jsdom with the dark stylesheet (existing `cssForColorScheme(CSS, 'dark')`), mount the real deliver-feed sheet (`openDeliverFeedSheet`) with two batches and one selected, and assert every text element's computed colour vs its effective background (nearest non-transparent ancestor) is ≥ 4.5:1: batch name, detail line, quantity label, `.qty-val`, both stepper buttons, summary. Repeat for the light scheme. Add one more mounted surface per class (animals picker row, move-feed-out row, feed-check stepper) so the inline-style paths are exercised.
- Not proposed: stylelint, a Playwright dark run (needs auth and a seeded farm; keep as a manual check in §6).
Failure messages must name the selector or file:line and the ratio, so the next violation is fixable from the test output.

## 5. Size
**Medium.** One new token, about 10 alias remap lines and about 12 CSS rule swaps in `main.css`; about 12 JS files with 1–3 line swaps (only the raw-token and hard-coded sites: `dashboard/index.js`, `settings/index.js`, `settings/v1-import.js`, `events/measured-runout-line.js`, `ui/dmi-chart.js`, `observations/_shared.js`, `past-event-detail-sheet.js`, `dev-mode/{audit,logs,schema}.js`, `feed/delivery.js` explicit colours, `calendar-grid.js:1083–1084`), `index.html`, one test helper move and one new test file. About 17 files, mostly one-liners. One PR. No overlap with OI-0314's files (`events/detail.js`, `event-npk.js`, `calendar-grid.js` formatting, `en.json`) except `calendar-grid.js` (different lines), so the two can build in parallel.

## 6. Acceptance
1. **Deliver feed (Tim's case), dark:** open Feed → Deliver. Unselected and selected batch cards, the batch name and detail line, the "Quantity (unit)" label, the − / + buttons, the number between them, the per-unit detail line and the source picker all read clearly. No pale fill. Computed: every text vs its fill ≥ 4.5:1 (G4). Selected state is distinguishable from unselected by fill and green border, not by colour alone.
2. **Deliver feed, light:** pixel-identical to today (same `--tint-green` = `#EAF3DE`, `#97C459` buttons).
3. **Same pattern elsewhere, dark:** the events inline feed-entry form (`events/feed-entry-inline-form.js`, uses `.batch-sel` / `.chk`), the animals picker (A4, A5), move-feed-out row (A6), feed-check steppers and consumed banner, the past-event bale-grazed chip, the Locations filter chips and rating chips, the Settings, Dashboard and Feedback screens all show no light fill with light text.
4. **Native controls, dark:** a `<select>` closed and open (options list dark with light text), `type=date`, `type=time`, `type=number`, textarea, placeholder text, each readable. On an iPhone (Safari) and desktop Chrome or Firefox.
5. **Both schemes, both widths:** repeat 1, 3 and 4 in dark and light, at a phone width (≤ 480 px) and desktop (≥ 1200 px). Build attaches a dark and a light screenshot of the deliver-feed dialog with one batch selected to the PR.
6. **AA:** every text/fill pair in classes A, B and C is ≥ 4.5:1 in dark; light-mode computed colours for all touched selectors are unchanged (the existing "light-mode computed colors unchanged" block in `theme-contrast.test.js` stays green).
7. **Guard:** G1–G4 pass; temporarily reintroducing `background: var(--color-green-light)` on a text-bearing rule, or `var(--bg-2, #fafafa)`, makes the suite fail with a message naming the site.

## 7. Tests and PR
- New `tests/unit/dark-mode-surfaces-guard.test.js` (§4). Update `tests/unit/theme-contrast.test.js` only to import the moved helpers. Existing `ptt-dark-contrast`, `theme-contrast`, and the deliver-feed tests (`rg -l "openDeliverFeedSheet" tests/unit`) stay green. Full suite under TZ=UTC and TZ=America/New_York before PASS.
- **PR docs block:** link this brief and OI-0315.
- **Process:** no build before the Sat Dec 12, 3:38 PM ET usage reset. Queue after #437 PR C. No Tim card needed (client-only, no deploy beyond the normal Pages publish). Design reviews the PR (PASS pinned to the head SHA); the screenshots in §6.5 are part of the review.

## 8. Open questions for Tim
None. (Class B, bright-but-readable patches, is included because Tim said light fills "should not exist anywhere in dark mode". The white-on-green AA note in class E is not in scope.)
