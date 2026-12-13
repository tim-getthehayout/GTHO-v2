# Theme choice in the top bar: Light, Dark, Match device (OI-0317)

**Status:** **SHIPPED** in [PR #724](https://git.sarnford.com/Homelab/GTHO-v2/pulls/724) at `35123d7d` (merged 11:49 PM ET, 2026-12-12; live stamp `b2026-12-13.0456-35123d7`; Design PASS comment 4449). **Q1 and Q2 LOCKED: both A** (Tim, card t2254s8976, 2026-12-12 10:59 PM ET). Client-only: no SQL, no migration, no function redeploy, no prod write, no Tim card.

**Shipped:** [PR #724](https://git.sarnford.com/Homelab/GTHO-v2/pulls/724) at `35123d7d`, Design PASS comment 4449. As built: the inline script in `index.html` `<head>` sets `<html data-theme="light|dark">` before the stylesheet; `src/utils/theme.js` keeps it live (menu choice, OS changes under Match device, another tab's change). Dark tokens and the five dark component overrides live under `:root[data-theme="dark"]`, and `main.css` has no `prefers-color-scheme` left. `index.html` has one `color-scheme` meta and one `theme-color` meta, both updated to the resolved theme. The choice is stored per device in `localStorage['gtho_theme']`; Match device stores the literal `'system'`, and a missing or unknown value is read as system. The header icon button sits between the Field pill and the avatar and opens a "Theme" menu with three `menuitemradio` rows and a check mark on the current choice. *(Was: SPEC'D, READY FOR BUILD on the recommended defaults; two Tim questions open.)*
**Authority:** Tim **t2252u** (9:50 PM ET, Sat Dec 12 2026, via Orchestrator): "I will have to check in the morning from my laptop. I don't have dark mode on my iPhone for some reason. We actually need to impliment a choice in the top bar on mobile and desktop I think."
**OI:** **OI-0317** (new). Builds on OI-0315 (dark-mode contrast, PR #720 at `c3c1145e`). Touches the same CSS that **OI-0316** (undefined tokens, not queued) will edit, so OI-0317 should land first (§10).
**Method:** read-only audit of Forgejo `main` `688db4b1` with ripgrep and file reads. Nothing was run in a browser, so widths and the phone fit in §4 are estimates Build confirms (§7). File:line numbers are on `688db4b1`.

## 1. Goal

Tim's iPhone is in light mode, so he cannot see the dark mode OI-0315 just fixed, and he has no way to change it inside the app. Add a theme control to the top bar on phone and desktop with three options, **Light**, **Dark**, **Match device**, that remembers the choice. Match device is today's behaviour. After this ships, anyone can force Dark (or Light) on any device and check the OI-0315 screens without touching the operating system.

## 2. How dark mode works today (code facts)

**Applied only by the OS media query.** There is no class, no data attribute and no in-app switch (`rg 'data-theme|classList.*dark'` finds nothing).

| Where | File:line | What |
|---|---|---|
| Default scheme | `src/styles/main.css:4` | `:root { color-scheme: light dark; }` |
| Dark **token block** | `main.css:138–187` | `@media (prefers-color-scheme: dark) { :root { --bg … --dash-btn-amber-border } }`: `--bg`, `--bg2`, `--bg3`, `--text*`, `--border*`, `--surface-selected`, all `--tint-*` and `--on-tint-*`, `--tint-green-strong`, `--surface-chip-overlay`, the V1 aliases (`--green-l` … `--blue-d`), chip tokens |
| Dark **component** blocks (5) | `main.css:408–414` (`.dsk-nav-item.active`), `1258–1265` (`.loc-picker-item.selected`), `1319–1326` (`.dest-type-card.selected`), `4161–4168` (`.batch-sel.on`), `4205–4218` (seven `.cat-pill.cp-*.sel` selectors) | selected-state rules that switch to `--surface-selected` plus a green outline |
| Total | 6 `@media (prefers-color-scheme: dark)` blocks in `main.css` | the only ones; there is no `prefers-color-scheme: light` and no other CSS file |
| Meta tags | `index.html:7–9` | `<meta name="color-scheme" content="light dark">`, and two `theme-color` metas split by `media="(prefers-color-scheme: light)"` (`#3B6D11`) and `dark` (`#1a1a18`) |
| Static PWA colours | `public/manifest.webmanifest` | `theme_color #3B6D11`, `background_color #ffffff` (fixed; see §8) |
| `<link rel="stylesheet" href="/src/styles/main.css">` | `index.html:16` | CSS is a render-blocking link in `<head>`, so an inline script placed before it runs before first paint |

**JavaScript never reads the colour scheme.** `rg 'prefers-color-scheme|matchMedia|color-scheme|theme-color'` over `src/` finds exactly one `matchMedia`, `src/features/assistant/client/push-to-talk.js:43`, and that is a width query (`max-width: 899px`), unrelated. So:
- **Charts:** `src/ui/dmi-chart.js:20–27` uses fixed hex fills plus `var(--color-tan-*)`, `--bg3`, `--on-tint-tan`, `--text*` in inline styles, so it follows the tokens automatically. No canvas or `getComputedStyle` colour reads exist (`rg getComputedStyle` hits only `scroll-rail.js:32`, a layout read).
- **Maps:** Leaflet loads from unpkg (`src/features/map/leaflet-loader.js:3–4`). The base layer is Esri World Imagery satellite tiles in both modes (`src/features/map/index.js:83`, `picker.js:320`), the heat-map colours are fixed (`src/calcs/map-heat.js:14–20`), draft and marker colours are fixed hex (`map/index.js:182,186,240`). None depends on the scheme, so **no JS change for charts or maps**.
- **Unrelated static page:** `public/oauth/consent/index.html` is a 17-line redirect; untouched.

**Header (where the control goes).** `src/ui/header.js`:
- `renderHeader` builds the sidebar (desktop, `header.js:51`), then `<header class="app-header">` with `.header-bar` (`header.js:101–102`), then the phone bottom nav. One header serves both widths; at ≥ 900 px it sits to the right of the 220 px sidebar (`main.css:345–358`, grid areas).
- **Left cluster** `.header-left` (`header.js:104–112`): farm picker or farm label.
- **Right cluster** `.header-right` (`header.js:121–133`, `main.css:1754`, gap `--space-3` = 8 px): optional [DEV] chip → sync button (`renderSyncIndicator`, `header.js:517`) → build stamp (`.header-build-stamp`, `header.js:124`) → Field pill (`renderFieldModePill`, `header.js:608–654`) → user initials button (`.header-user-btn`, 28×28 circle, `main.css:1802`, opens `toggleUserMenu`, `header.js:263–299`).
- **Existing menu pattern to reuse:** the user menu popover (`header.js:263–307`, CSS `main.css:1870–1915`): a full-screen transparent backdrop (`.user-menu-backdrop`), a fixed-position `.user-menu-popover` anchored under the button from `getBoundingClientRect()`, rows `.user-menu-row`. The farm picker (`header.js:218–260`) is the second instance of the same pattern.
- **Second row** `.header-sub-row` (`header.js:134–150`): Feedback, Get Help, assistant buttons, right-aligned; **hidden in field mode** (`main.css:1720`).
- **Field mode** hides `.header-build-stamp` (`main.css:1721`), the sub-row (`1720`), the sidebar and bottom nav (`1718–1719`). The right cluster stays.
- **Phone width pressure (estimate, not measured):** the build stamp is the whole `bYYYY-MM-DD.HHMM-<sha>` string (`src/ui/build-stamp.js`, about 24 characters at 11 px, roughly 140 px) and the CSS only hides it below 360 px (`main.css:1797–1799`). On a 360–430 px phone the right cluster is already stamp plus Field pill plus sync plus a 28 px avatar. A fourth control needs a fit check (§4, §7).

**Existing preference storage.**
- **Device-local:** `src/utils/preferences.js`: field mode is `localStorage['gtho_v2_field_mode']` (`preferences.js:5, 50–62`), applied as `body.classList 'field-mode'`. **Every `gtho_v2_*` key is erased on sign-out and on an account switch:** `clearStorage()` removes the whole `gtho_v2_` prefix (`src/data/local-storage.js:42–51`), called by `clearLocalUserData()` (`src/data/cache-scope.js:38–59`), which also deletes the listed `USER_LOCAL_KEYS` (`cache-scope.js:19–23`). **A theme key must not start with `gtho_v2_`** and must not be added to `USER_LOCAL_KEYS`, or signing out would reset the theme. (Display choice belongs to the device, not the account.)
- **Account-synced:** `user_preferences` (migration `001_d1_operations_farms.sql:200`; entity `src/entities/user-preference.js:3–13`): `home_view_mode`, `default_view_mode`, `stat_period_days`, `active_farm_id`, `field_mode_quick_actions`. One row per operation and user. Edited from Settings → User preferences (`src/features/settings/index.js:512–581`, via `update('userPreferences', …)`). The latest migration is `066_setup_lifecycle.sql`; no `067` exists on any branch. Unit system lives on the operation (`preferences.js:12–23`), not a per-user pref.
- **There is a Settings screen** with a "User preferences" section, but nothing for appearance. This OI does not add a Settings row (§8).

**i18n.** One locale, `src/i18n/locales/en.json`, nested objects, `t('header.allFarms')`, `{name}` interpolation (`src/i18n/i18n.js`, `tests/unit/i18n.test.js`). The header strings live under `"header"` (`en.json:94–98`: `allFarms`, `switchFarm`, `logoutConfirm`). The header's Feedback and Get Help buttons are hard-coded English (`header.js:143,149`); new strings go in `en.json` anyway.

**Flash risk on load.** `index.html` loads the CSS with a link (no JS needed for first paint), `src/main.js` is a module script at the end of `<body>` (`index.html:20`), and `boot()` awaits `loadLocale`, the session and the first pull before painting the app (`main.js:89–168`). Anything that sets the theme from `main.js` runs **after** the first paint, so a forced Dark on a light-OS phone would flash white. The attribute must be set by an inline script in `<head>` before the stylesheet link (§3). The service worker serves navigations network-first (`public/sw.js:11–24`), so the new `index.html` arrives on the next online load after deploy.

**Tests that parse the dark CSS** (all hard-code the `@media (prefers-color-scheme: dark)` text and must change with §3): `tests/unit/helpers/theme-resolve.js:38, 91, 118, 237–264` (`parseRules`, `lightAndDarkTokens`, `darkRootOverrides`, `unwrapDarkMedia`, `cssForColorScheme` at 276); `tests/unit/dark-mode-surfaces-guard.test.js:43–45` (asserts `color-scheme: light dark`); `tests/unit/onboarding/guided-ui-composer.test.js:183` (finds the dark `:root` block by regex); `tests/unit/assistant/ptt-dark-contrast.test.js:58` (comment only); `tests/unit/theme-contrast.test.js` (imports the helper; the light-lock fixture `tests/fixtures/light-lock-aa2f48bf/main.css.txt` stays frozen). There is a header test, `tests/unit/ui/header.test.js`.

## 3. Behaviour and mechanism

### 3.1 The three options
- **Light:** the app is light on every device, whatever the operating system says.
- **Dark:** the app is dark on every device, whatever the operating system says.
- **Match device** (default, and what everyone gets today): follows the operating system. **It follows live changes**: if the phone flips from light to dark at sunset (or the user changes it in system settings) while the app is open, the app switches immediately with no reload.
- Light and Dark ignore later operating-system changes until the user picks Match device again.

### 3.2 Mechanism (recommended and ruled): one resolved `data-theme` attribute, dark tokens written once
The app always carries **`<html data-theme="light">` or `<html data-theme="dark">`** (the *resolved* theme). Script sets it; CSS only reads it. The dark tokens are written **once**.

1. **`main.css:138–187`:** change `@media (prefers-color-scheme: dark) { :root { … } }` to `:root[data-theme="dark"] { … }` (same declarations, no media query). Specificity `(0,2,0)` beats the plain `:root` light block, as the media block's source order did.
2. **The five component blocks** (`408, 1258, 1319, 4161, 4205`): drop the `@media` wrapper and prefix each selector with `:root[data-theme="dark"] ` (for example `:root[data-theme="dark"] .batch-sel.on { … }`; the seven `.cat-pill` selectors each get the prefix). Their specificity rises by one class, which only makes the existing overrides win more reliably; Build confirms by the existing guard tests plus the dark screenshots (§7).
3. **`main.css:4`:** `:root { color-scheme: light; }` as the default, plus `:root[data-theme="light"] { color-scheme: light; }` and `:root[data-theme="dark"] { color-scheme: dark; }`. This makes native controls, date and time pickers, `<select>` lists, scrollbars and form autofill follow the **chosen** theme, not the OS. The default (no attribute) is deliberately **light**, so that if the inline script were ever blocked the CSS never shows dark tokens with a half-dark native control.
4. **No `@media (prefers-color-scheme)` remains in `main.css`.** The operating-system preference is read in exactly two places (§3.3 inline script and `src/utils/theme.js`).

**Rejected alternatives (for the record):**
- *Keep the media block and add a second `:root[data-theme="dark"]` copy:* duplicates about 50 token lines and 5 component rules, which will drift (OI-0316 and every later colour fix would have to edit two places). Tim's rule "written once" rules this out.
- *CSS `light-dark()`:* would also write each colour once, but it needs a rewrite of every dark token plus the tint `color-mix` chains and relies on newer Safari (17.5+) than the oldest iPhone Tim may use. Higher risk for no extra benefit.
- *A class on `<body>` (like `field-mode`):* `body` does not exist when the head script runs; `<html>` does.

### 3.3 No flash on load: inline script in `<head>`
An **inline classic script** in `index.html` `<head>`, **after** the meta tags and **before** the stylesheet link, runs synchronously before first paint and does this (about 12 lines; Build writes it, this is the contract):
1. Read `localStorage.getItem('gtho_theme')` inside `try/catch` (private browsing can throw). Accepted values `'light'`, `'dark'`, `'system'`; anything else, or nothing stored, means `'system'`.
2. Resolve: `'dark'` if the value is `'dark'`, or if it is `'system'` and `matchMedia('(prefers-color-scheme: dark)').matches` (guard `window.matchMedia` missing → light).
3. Set `document.documentElement.setAttribute('data-theme', resolved)`.
4. Set the two meta tags (§3.5).
No external file, no module, no `defer`. Vite leaves a plain inline script untouched. There is no Content-Security-Policy in the repo (`rg Content-Security` finds none), so inline script is allowed; if one is added later it needs a hash.

### 3.4 The runtime module and live OS changes
New **`src/utils/theme.js`** (name is Build's call; the contract below is not):
- `getThemeChoice()` → `'light' | 'dark' | 'system'` (invalid or missing → `'system'`, never throws).
- `setThemeChoice(choice)` → validates, writes `localStorage['gtho_theme']` (try/catch; if storage is blocked the choice still applies for this page view), then `applyTheme()`. Choosing `'system'` stores `'system'` (or removes the key; one rule, tested).
- `resolveTheme(choice, prefersDark)` → `'light' | 'dark'`. Pure, unit-tested, and the inline script must produce the same result (§7 parity test).
- `applyTheme()` sets `data-theme` and the two meta tags, then notifies subscribers.
- `initTheme()`: called once at the top of `boot()` in `src/main.js` (or on module load): registers `matchMedia('(prefers-color-scheme: dark)').addEventListener('change', …)` (re-apply only when the choice is `'system'`) and a `window 'storage'` listener for the `gtho_theme` key (another tab changed it). Use `addListener` fallback if `addEventListener` is missing on the MediaQueryList (older Safari).
- `subscribeTheme(fn)` → unsubscribe, so the header can refresh its icon in place. **The header must update the existing button, not rebuild** (OI-0153 notes at `header.js:116–120` and `164–170`: rebuilding the header wipes the page).
- Storage key: **`gtho_theme`** (no `gtho_v2_` prefix, not in `USER_LOCAL_KEYS`). A test calls `clearLocalUserData()` and asserts the key survives.

### 3.5 Meta tags: `color-scheme` and `theme-color`
- Replace the two media-split `theme-color` metas (`index.html:8–9`) with **one** `<meta name="theme-color" content="#3B6D11">` (the no-script fallback is today's light colour). The script and `applyTheme()` set its `content` to `#3B6D11` for light and `#1a1a18` for dark (the dark `--bg`).
- Keep one `<meta name="color-scheme">` (`index.html:7`); the script and `applyTheme()` set its `content` to the resolved `light` or `dark`, so the canvas, overscroll and pull-to-refresh areas match the chosen theme.
- Both are updated live when Match device follows an OS change.

### 3.6 Charts, maps and other JS colours
No code change (§2). The guard in §7 renders in forced dark and light so a future JS colour read fails loudly. Map tiles stay satellite imagery in both themes; this OI does **not** add dark map tiles.

## 4. UI: the control

**Recommended (Q2 option A): one icon button in the top bar that opens a small three-row menu.**
- **Where:** in `.header-right` (`header.js:121–133`), **between the Field pill and the user initials button**, the same on phone and desktop (one header serves both). It is visible in field mode and on every signed-in screen. The sign-in screen has no control; it simply follows the stored choice.
- **Looks:** a 28×28 round icon button matching `.header-user-btn` (`main.css:1802`), with a hit area of at least 32×32 (the [DEV] chip precedent at `header.js:403–423` uses a 32×32 wrapper). The icon shows the **current choice**, not the resolved theme: sun = Light, moon = Dark, half-filled circle = Match device. Inline SVG using `currentColor` (no emoji; emoji render differently per platform). Colours only from existing tokens (`--text2` icon, `--bg2` fill, `--border`).
- **Menu:** reuse the user-menu popover pattern (backdrop plus fixed popover anchored under the button, `header.js:263–299`, CSS `main.css:1870–1915`; new classes `theme-menu-*` or reuse `user-menu-*`). Title "Theme"; three rows **Light**, **Dark**, **Match device**, each with its icon; a check mark on the current choice; tapping a row applies it **immediately** and closes the menu. Rows at least 44 px tall.
- **Accessible:** the button is a real `<button>` with `aria-label` "Theme: {choice}" (for example "Theme: Match device"), `aria-haspopup="menu"`, `aria-expanded`. The popover has `role="menu"`, the rows are `role="menuitemradio"` with `aria-checked`. Escape closes and returns focus to the button; Up / Down move between rows; focus moves into the menu on open; visible `:focus-visible` outline. The state is never conveyed by colour alone (icon shape plus check mark plus text).
- **Phone fit rule (not measured yet; Build measures at 360, 375, 390 and 430 px wide, §7):** the right cluster must not wrap, overflow horizontally or push the avatar off screen. If it does not fit: **(1)** let the farm label shrink with an ellipsis (`.header-left { min-width: 0 }`, label `overflow: hidden; text-overflow: ellipsis; white-space: nowrap`); **(2)** if still tight, reduce the cluster gap on phone. **Do not hide the build stamp, move the Field pill or invent another layout.** If (1) and (2) are not enough, stop and ask Design; Design takes the one trade-off to Tim.
- Desktop (≥ 900 px) has room; no layout change beyond the button.
- Test ids: `header-theme-btn`, `theme-menu`, `theme-option-light`, `theme-option-dark`, `theme-option-system`.

**Q2 option B (cycling icon):** one tap on the same icon steps Match device → Light → Dark → Match device, with a short toast naming the new choice. No menu. Same button, same `aria-label`, same persistence; only `header.js` and the CSS for the popover differ.

### en.json strings (`header` object, `src/i18n/locales/en.json:94`)
```json
"themeMenuTitle": "Theme",
"themeLight": "Light",
"themeDark": "Dark",
"themeSystem": "Match device",
"themeButtonLabel": "Theme: {choice}"
```
`{choice}` is filled with the option's own string. For Q2 option B add `"themeChanged": "Theme: {choice}"` for the toast.

## 5. Persistence
- **Recommended (Q1 option A): this device only.** `localStorage['gtho_theme']` = `'light' | 'dark' | 'system'`. Works signed out and on the sign-in screen, no database change, no sync, survives sign-out and account switch (§3.4). Each device keeps its own choice (a phone in the sun can be Light while the laptop is Dark).
- **Option B (account-wide, follows him across devices)** needs, in addition to everything above (the local key stays as the cache the inline script reads; the account value is applied after sign-in): a new nullable column `theme_preference text` on `user_preferences` with a CHECK of the three values, migration `067` (`UPDATE operations SET schema_version = 67`, a `BACKUP_MIGRATIONS` entry, per AGENTS.md migration rules), the entity (`FIELDS`, `create`, `validate`, `toSupabaseShape`, `src/entities/user-preference.js`), the sync wiring, a conflict rule (local vs account on first sign-in), and a **Tim card** to apply the migration after a verified backup. Design writes that addendum only if Tim chooses B; **the main build does not wait on it.**

## 6. Scope
**In:** the `data-theme` mechanism and CSS conversion (§3.2), inline head script, `src/utils/theme.js`, meta tags, the header control and its CSS and strings, `localStorage` persistence, live OS following, test helper updates, new tests, changelog row.
**Out (not in this OI):**
- A Settings → User preferences row for theme (the top-bar control is what Tim asked for; a Settings row can be added later by calling the same `setThemeChoice`).
- Dark map tiles, new dark colours, any contrast fixes (OI-0315 is done; OI-0316 holds the leftovers).
- iOS standalone status-bar style (`<meta name="apple-mobile-web-app-status-bar-style" content="default">`, `index.html:11`) and the installed-app splash colour (`manifest.webmanifest` `background_color` and `theme_color` are static): they cannot follow an in-app choice and will keep following their own rules. Known limitation; report what is seen on a device, do not fix here.
- Per-screen theming, auto-schedule (sunset), a high-contrast theme.

## 7. Tests, verification and PR
**Update (same behaviour, new selector):** `tests/unit/helpers/theme-resolve.js` (find the dark token block as `:root[data-theme="dark"]`, and produce the dark cascade for `cssForColorScheme(css, 'dark')` by applying the `:root[data-theme="dark"] ` prefix instead of unwrapping a media block; light behaviour unchanged), `dark-mode-surfaces-guard.test.js:43` (assert `:root` default `color-scheme: light` and `[data-theme="dark"]` `color-scheme: dark`), `guided-ui-composer.test.js:183`, the `ptt-dark-contrast.test.js` comment. The light-lock fixture stays frozen and its "light-mode computed colours unchanged" test stays green. Add a test that **no `@media (prefers-color-scheme` remains in `main.css`**, so the second copy cannot creep back (also reword the comment at `main.css:4563`, which mentions `prefers-color-scheme`).
**New:**
1. `tests/unit/theme.test.js`: `resolveTheme` truth table (3 choices × OS light/dark); invalid and missing storage → system; `setThemeChoice` writes and applies; storage throwing does not throw; the OS `change` event re-applies only for Match device; `storage` event from another tab applies; `clearLocalUserData()` leaves `gtho_theme` in place; meta tags updated.
2. `tests/unit/theme-inline-script.test.js`: extract the inline script text from `index.html`, run it in jsdom for every cell of the same truth table and assert it sets the same `data-theme`, and that it appears **before** the stylesheet link in document order (no-flash rule).
3. Extend `dark-mode-surfaces-guard.test.js` (G1–G4) so every check runs with `data-theme="dark"` and `data-theme="light"` **forced regardless of the simulated OS** (jsdom `matchMedia` stubbed to the opposite of the forced theme).
4. `tests/unit/ui/header.test.js`: button present with its test id and `aria-label`, menu rows and `aria-checked` follow the choice, Escape closes, choosing a row calls `setThemeChoice` and updates the icon without rebuilding the header (the `<main>` sibling survives).
Full suite under TZ=UTC and TZ=America/New_York before PASS; lint clean.
**PR docs block:** link this brief and OI-0317. Design reviews the PR (PASS pinned to the head SHA). After merge and live, Design updates `V2_DESIGN_SYSTEM.md` §1 dark-mode note (lines 42 and 545) and `DOCS_MAP.md` (`header.js`, `main.css` rows) for the `data-theme` mechanism.
**Screenshots for the PR (Build attaches):** the header at 360, 390 and 430 px and at 1200 px in Light, Dark and Match device (menu open once at phone width and once at desktop); one app screen (the deliver-feed dialog) forced Dark with the OS light, and forced Light with the OS dark. Chrome DevTools "emulate prefers-color-scheme" is enough for the OS side.

## 8. Acceptance criteria
1. **Control:** on phone width and desktop width, a theme button sits in the top bar between the Field pill and the avatar; the right cluster does not wrap or overflow at 360, 375, 390 and 430 px; the avatar is fully on screen.
2. **Three options:** Light forces light, Dark forces dark and Match device follows the OS, each with the OS in light and in dark (6 cases). Native controls (a closed and an open `<select>`, date, time, number, textarea) follow the **chosen** theme, not the OS: forced Dark on a light-OS device shows a dark date picker and dark option list.
3. **Live follow:** with Match device selected, changing the OS or emulated scheme while the app is open switches the app immediately; with Light or Dark selected it does not.
4. **Remembered:** reload and a full close and reopen keep the choice; sign out and sign back in (same or another account on the device) keep it; the sign-in screen itself shows the stored theme. A user with nothing stored sees exactly today's behaviour.
5. **No flash:** with a forced Dark choice and a light OS (and the reverse), a hard reload shows no frame in the other theme. Verified by the test that the inline script precedes the stylesheet, plus a recorded or eyeballed hard reload in DevTools with throttling.
6. **Meta tags:** `theme-color` and `color-scheme` content follow the resolved theme on load and on change.
7. **Accessible:** keyboard (Tab to the button, Enter opens, arrows move, Enter selects, Escape closes and returns focus), screen-reader names and states per §4; rows at least 44 px.
8. **No regression:** light mode computed colours unchanged (the light-lock test); dark mode identical to OI-0315's dark with the OS in dark and Match device (compare the deliver-feed dialog and the calendar past block screenshots); no `@media (prefers-color-scheme` left in `main.css`; the full suite passes in both time zones.
9. **OI-0315's visual check can now be done on any device:** on Tim's iPhone with the OS in light mode, choosing Dark shows the dark deliver-feed dialog (batch picker, quantity and `<select>` readable), the Animals pickers and the Events inline feed form, which was the check Tim could not do. (Tim has said he will do it from his laptop in the morning; with this control he can force Dark or Light there too.)

## 9. Questions for Tim (plain language, with a recommended default)
**Q1. Where should the choice be remembered?** **LOCKED: A** (Tim, card t2254s8976, 2026-12-12 10:59 PM ET): on each device, in `localStorage['gtho_theme']`, and it survives sign-out.
- **A (recommended): on each device.** Your phone and your laptop each remember their own choice. It works the moment the app loads, even before you sign in, and needs no database change. Tradeoff: you set it once per device.
- **B: on your account, so it follows you everywhere.** Set it once and every device matches. Tradeoff: needs a database change (a new setting stored with your account), which I would apply only with your go-ahead after a verified backup, and it is a bigger build. The app still has to keep a copy on each device so it can load in the right colours instantly.
Default if you say nothing: **A.** A can be upgraded to B later without redoing anything.

**Q2. How should the top-bar control work?** **LOCKED: A** (Tim, card t2254s8976, 2026-12-12 10:59 PM ET): an icon opens a three-row menu with a check mark.
- **A (recommended): a small icon that opens a three-line menu** (Light, Dark, Match device, with a check mark on the current one). Clear what each choice does, one extra tap.
- **B: a single icon that changes theme each time you tap it** (Match device → Light → Dark → back), with a short message saying which one you are on. Quicker, but "Match device" is easy to cycle past without understanding it.
Default if you say nothing: **A.**

**Decided without asking (not a Tim question):** new and existing users start on **Match device**, which is exactly how the app behaves today, so nobody sees a change until they use the control.
**What the answers block:** Q2 changes only the control in `header.js` and its CSS. Q1 option B adds the migration, entity and sync work in §5 and a Tim card. **Everything else (mechanism, inline script, `theme.js` with device-only storage, meta tags, CSS conversion, tests) is independent of both answers and can start now.**

## 10. Size and queue
**Size: Small.** One PR, about 12 files: `index.html`, `src/styles/main.css` (6 media blocks converted, 3 `color-scheme` lines, about 40 lines of button and menu CSS), new `src/utils/theme.js`, `src/ui/header.js`, `src/main.js` (one call), `src/i18n/locales/en.json` (5 lines), `tests/unit/helpers/theme-resolve.js`, `dark-mode-surfaces-guard.test.js`, `guided-ui-composer.test.js`, `ui/header.test.js`, and two new test files, plus a changelog row. No SQL.
**Overlaps:** OI-0314 (PR with Bridge) touches `en.json` (additive, different section) and `calendar-grid.js`; no conflict beyond a trivial `en.json` merge. OI-0313 (uploads) touches the guided chat files, not the header or `main.css` dark blocks. **OI-0316** edits the same dark-mode CSS and the guard test, so it must be built **after** this item, against the new `:root[data-theme="dark"]` selectors.
**Recommended queue slot: right after OI-0314's PR is reviewed, ahead of OI-0313 (uploads).** Reasons: (1) it is small and client-only with no Tim card; (2) OI-0313 is waiting on Tim's Q-U1 and Q-U2 answers anyway, so this does not delay it; (3) it is the only way Tim can verify OI-0315 on his phone, and Tim asked for it directly; (4) OI-0316 and any later colour work should be written against the new selector. The mechanism and tests can start before Q1 and Q2 are answered; only the control and (if chosen) option B wait on Tim.
