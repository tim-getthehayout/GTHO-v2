# Map date range: To resets to today on a new session and on login

**Status:** LOCKED brief, client-only, schema 79, base `main` `411f5f3aa85a` (live `b2026-12-27.1957-411f5f3`).
**Source:** Tim t2755u (Dec 28, 2026, 4:44 PM ET), t2757u (stale To survives a fresh login), and decision t2756u: "ok that should reset to todays date when a new session is opened. I think it is saving the last session".
**Sequence:** build after the in-flight Event Feed History (`t2751u`) and preg-check worksheet print (`t2752u`–`t2754u`) PRs.
**Docs to land with the code:** this file as `session_briefs/NUTRIENT_FLOW_RANGE_DEFAULT_2026-12-28.md`.

## 1. What Tim saw

Map → Net Nutrient Flow, From `03/01/2026`, To `12/10/2026`. The G-5 popup said Last grazed `2026-12-23 10:00`, Net N/P/K `+0.0`, stored feed `0%` of intake, Bale-grazed `0 days`. After a fresh login the To date still read `12/10/2026`.

## 2. Root cause

The map range is one shared From / To for every heat layer (Pasture heat, Bale-grazing top 10, Bale-grazed, Net Nutrient Flow). It is saved in `localStorage` as fixed dates and read back unchanged on every later visit.

- `src/features/map/heat-state.js:12` key `gtho_v2_map_range`; `:31-37` `getCustomMapRange()` returns the saved `{ start, end }` as stored; `:39-43` `setCustomMapRange()` writes both dates; `:51-55` `currentMapRange()` uses the saved range when there is one, otherwise `defaultMapWindow(today)`.
- `src/calcs/map-heat.js:32-38` `defaultMapWindow`: start = today minus 12 calendar months, end = today.
- `src/features/map/index.js:216` any change to From or To saves **both** dates as fixed values. `:217` "Last 12 months" (`map.heat.resetRange`, `src/i18n/locales/en.json:828`) removes the saved range.
- Nothing ties the saved range to a session. `gtho_session_id` (`src/main.js:311-313`) is only a log id.

**Why 12/10 stuck across a login.**
- Explicit Log out does clear it: `logout()` (`src/features/auth/session.js:270-282`, `:276`) calls `clearLocalUserData()` (`src/data/cache-scope.js:41-59`, `:49`), and `clearStorage()` removes every `gtho_v2_*` key (`src/data/local-storage.js:5`, `:42-51`). After an explicit log out and log in, the map would show the default (today minus 12 months → today).
- A session that ends **without** Log out leaves it. Examples: closing the browser or tab, or the session expiring. Boot with no session shows the login screen (`src/main.js:138-141`) and clears nothing. `login()` (`src/features/auth/session.js:99-120`) clears nothing. Sign-in only runs `enforceCacheScope` (`src/main.js:147-151`, `:307`), which wipes only when the cache belongs to another user or operation (`src/data/cache-scope.js:84-107`). So the same user's saved `12/10` comes back after a fresh login. That matches t2757u.
- It is not stored on the server: no `user_preferences` or other column holds it (`heat-state.js:5`), and it is not in the URL. It is not a build-time default, and it is not derived from data. No Down East Beef and Lamb paddock window, event close or feed entry falls on 2026-12-10 (read-only prod check). From `03/01/2026` is not a default either: the default From today would be `2025-12-28`. Both dates were picked by hand at some earlier point and saved.
- Earlier occurrence: `session_briefs/MOBILE_POLISH_MAP_INPUTS_HEADER_2026-12-23.md:181` already recorded that the `t2625u` `Dec 11, 2026` End date "was a range saved on the device".

**Why the popup showed Dec 23 next to zeros.** "Last grazed" is the latest closed paddock window on that paddock, with no range filter (`src/features/map/paddock-facts.js:10-21`; `src/features/map/grazing-evidence.js:3-12`). The N/P/K totals use the range. So the popup can name a stay that the totals leave out.

## 3. Spec today

`V2_UX_FLOWS.md` §23.2 (`:2742-2744`): heat layers default to the last 12 months ending farm-local today; start and end are pickable; days after today are not counted; "Last 12 months" returns to the default. §23.8 (`:2773`): one range for every heat layer. The OI-0306 brief (`/workspace/oi0353-src/session_briefs/OI-0306_IMPORTED_FERTILITY_MAP_2026-12-10.md:30`, `:153`) repeats this. Per-device memory of a custom range is stated only in the code comment (`heat-state.js:2-5`). No spec says a custom To should survive a new session. Tim's t2756u now decides it: it should not.

## 4. Calculation check (no calc bug)

- Window is `[windowStart, min(windowEnd, today)]`, one farm-local calendar day at a time, both ends inclusive (`src/calcs/imported-fertility.js:143`, `:166`, `:205`; `src/calcs/primitives/windows.js` `eachDate` `src/calcs/primitives/time.js:430-435`).
- A closed event counts on its close date (`imported-fertility.js:212-213`). An open event (`dateOut` null) counts on every day from its start through `through` (`eventOpenOn`, `windows.js:583-585`). An open paddock window runs to the end of each day (`windows.js:427-443`).
- Day bounds and instants use the farm zone (`time.js:256-266`, `:291-301`). The stored dates are farm-local date strings, so UTC vs America/New_York does not move a day.

**Prod data, Down East Beef and Lamb (operation `ef11ee62…`, farm zone America/New_York), paddock `G - 5` (`a79deb02…`):**

| Stay | Event | Opened | Closed | Event `date_out` | Flag |
|---|---|---|---|---|---|
| 1 | `fe626576` | 2026-05-06 14:30 | 2026-05-08 10:30 | 2026-05-08 | grazing |
| 2 | `3d02e797` (with G-1..G-4) | 2026-07-10 09:00 | 2026-07-12 09:00 | 2026-07-12 | grazing |
| 3 | `6b3c860b` (with G-1..G-4) | 2026-08-29 (untimed) | 2026-08-31 09:00 | 2026-08-31 | grazing |
| 4 | `45bbfffd` | 2026-12-15 10:00 | **2026-12-23 10:00** | **2026-12-23 10:00 (closed)** | **no_pasture = true (bale grazing)** |

Stay 4 has 5 feed entries (deliveries 8 bales on 12-15, 1 + 7 on 12-18, 6 on 12-21; a 0.2 pool removal on 12-21), 3 feed checks (12-18, 12-21, and close reading `72715ce5` on 12-23), and 5 group windows, 50 head, all 12-15 10:00 → 12-23 10:00. No harvest or amendment rows on G-5. No open event is on G-5.

**Reproduction.** `/tmp/g5/run.mjs` runs `computeImportedFertilityMap` on a fixture built from those prod rows (read-only SELECTs), in `TZ=UTC` and `TZ=America/New_York`, with identical results:

| Range | Net N / P / K (kg) | Stored % of intake | Bale-grazed days |
|---|---|---|---|
| 03/01 → 12/10 (Tim's screen) | 0 / 0 / 0 | 0.0 | 0 |
| 03/01 → 12/22 | 51.949 / 11.257 / 36.560 | 72.6 | 8 |
| 03/01 → 12/23 | 55.776 / 12.051 / 39.485 | 73.6 | 8 |
| 03/01 → 12/28 (today) | 55.776 / 12.051 / 39.485 | 73.6 | 8 |
| 12/15 → 12/15 (stay starts inside) | 3.917 / 0.852 / 2.738 | 100 | 1 |
| 12/23 → 12/23 (close day only) | 3.827 / 0.794 / 2.926 | 100 | 0 (close day is exclusive for bale days, `location-type.js:33`) |

The 03/01 → 12/10 run reproduces the screenshot exactly. Once To covers 12/23, the stay counts, including its start day and close day.

**Open-stay variant** (`/tmp/g5/open.mjs`, stay 4 made open, live herd rows): 03/01 → 12/10 gives 0; 03/01 → 12/20 gives net 39.654 / 8.613 / 27.705; 03/01 → 12/28 gives 97.658 / 21.140 / 68.433; To 2027-01-31 with today 12/28 gives the same as 12/28 (future days clipped). Open stays are counted up to To or today.

**Conclusion:** the calculation is right. The only bug is the stale saved To.

## 5. Fix (client-only)

Tim t2756u: To resets to today when a new session is opened. Within a session, keep the user's own choice. Keep From as it is.

**Design defaults:**
1. **Session** = one browser tab's `sessionStorage` lifetime. It survives reloads and in-app navigation in that tab. It ends when the tab or browser closes. A new tab is a new session. (A duplicated tab copies `sessionStorage`; acceptable.)
2. **Login** = the login screen was shown in this tab since the map range was last read. Covers explicit Log out and a session that ended without Log out (t2757u).
3. **To** = the To picked in this session, else **today** (the same `today` the map uses now, `getLocalTodayStr()`, `heat-state.js:51`). A To saved in `localStorage` by an older build is ignored, so existing devices with `12/10` heal on the next load with no migration.
4. **From** = unchanged: the saved From in `gtho_v2_map_range` (per device), else today minus 12 months. Explicit Log out still wipes it, as #478 does today.
5. Picking From or To in this session keeps both for the rest of the session, including reloads. "Last 12 months" clears the saved From and the session To, as now.
6. `isDefault` is true when there is no saved From and no session To. "Last 12 months" is enabled when a saved From or a session To exists.
7. Applies to all four heat layers, because they share one range (§23.8). Normal is unaffected.
8. No schema, sync, connector or calc change.

**Suggested shape (Build decides the code):**
- Add one small shared helper, e.g. `src/utils/session-range.js`: `readSessionEnd(key)`, `writeSessionEnd(key, end)`, `clearSessionEnd(key)`, all `sessionStorage`, all wrapped in try/catch like `heat-state.js`.
- `heat-state.js`: `currentMapRange()` returns `end` = session To if set, else `today`. `setCustomMapRange(start, end)` saves `start` to `localStorage` (keep writing `end` is allowed but it is never read) and writes `end` to the session key. `resetMapRange()` clears both.
- Mark login: in `showAuth` (`src/main.js:211`) clear the session To, or set a session flag that the next `currentMapRange()` consumes. Do **not** key off the Supabase `SIGNED_IN` event: auth-js 2.103.0 also emits `SIGNED_IN` when a stored session is recovered on page load (`node_modules/@supabase/auth-js/dist/module/GoTrueClient.js:310`, `:3854`), which would wipe a choice on reload.

## 6. Other saved date-range pickers

| Picker | Where | Saved where | Affected? |
|---|---|---|---|
| Map From / To (all heat layers, incl. Net Nutrient Flow) | `src/features/map/heat-state.js:12`, `:31-43`; `src/features/map/index.js:216-217` | `localStorage` fixed dates | **Yes, this bug.** Fixed here. |
| Locations / Calendar metric window (Pb) | `src/features/events/calendar-state.js:264-287`, `:126-133`, `:191-233`; inputs `rotation-calendar/calendar-grid.js:1172-1203` | `localStorage` `gtho_v2_locations_metric_window`, plus URL `metricStart`/`metricEnd` | Saved end can be stale, but it is a **season** window remembered per device by spec (UX §19.9 `:2407`; reset button "Farm year default", `calendar-grid.js:1203`). Not clearly the same bug; leave unchanged. Candidate follow-up only if Tim wants it. |
| Reports → NPK (uses Locations window) | `src/features/reports/index.js:377-401` | reads the Pb key | Same as Pb; unchanged. |
| Reports period bar (feed, DMI, certifier packet, etc.) | `src/features/reports/report-period.js:49-60`, `:75-121` | URL `?start=&end=` only | No device memory. A shared or restored link keeps its dates by design. Not affected. |
| Reports → Farm nutrient balance | `src/features/reports/farm-nutrient-balance.js:24-34` | module memory only ("this visit only") | Lost on reload. Not affected. |
| Milk From / To | `src/features/milk/index.js:216`, `:436-447` | module memory; defaults last 14 days ending today | Not affected. |
| Dashboard stats period | `src/features/dashboard/index.js:67`, `:82-88` | `localStorage` relative pill (`7d`…) | Relative to today; cannot go stale. |
| Feed run-rate / stored-forage pace pills | `src/features/feed/run-rate-panel.js:20-31` | `localStorage` day count | Relative; not affected. |
| Assistant activity review | `src/features/connector/client/review.js:43-48` | URL; defaults to today − 30 → today | Not affected. |
| Field Mode, certification capture | `src/features/field-mode/index.js`, `src/features/animals/cert-capture.js` | no saved range found | Not affected. |

No other picker is clearly the same bug, so the shared helper has one caller for now. Put it in `src/utils/` so Pb can reuse it later if Tim asks.

## 7. Tests

Run under `TZ=UTC` and `TZ=America/New_York`.

1. **Stale saved To, new session:** `localStorage gtho_v2_map_range = {start:'2026-03-01', end:'2026-12-10'}`, empty `sessionStorage`, mount Map → Net Nutrient Flow. From = `2026-03-01`, To = today.
2. **Login case (required):** same stored stale range, plus a session To of `2026-12-10` in `sessionStorage`. Show the login screen, sign in, open Map → Net Nutrient Flow. To = today; From = `2026-03-01`. Also cover boot with no session (expired session) → login screen → sign in.
3. **Within a session:** pick To = a past date, navigate away and back, and reload (re-mount with the same `sessionStorage`). To stays the picked date.
4. **New tab:** same `localStorage`, fresh `sessionStorage`. To = today.
5. **Reload is not a login:** a stored Supabase session restored on reload must not clear the session To (guards against keying off `SIGNED_IN`).
6. **Last 12 months:** clears saved From and session To; From = today − 12 months, To = today; button disabled.
7. **Layers share it:** the reset To shows on Pasture heat, Bale-grazing top 10 and Bale-grazed too.
8. **Calc regression (fixture from §4):** G-5 with From 03/01 and To 12/10 → net 0; To today → non-zero net. Optional but cheap.
9. Update existing expectations that a saved end is restored: `tests/unit/map-heat-526-screen.test.js:310-328`, `:372-373`, and any `setCustomMapRange` use in `oi-0344b-nutrient-flow-map.test.js`, `oi-0344a-pasture-dm-total.test.js`, `map-bale-fed-533.test.js`, `nutrient-flow-popup-auds.test.js` (they set a range in the same session, so most should still pass).

## 8. Playwright evidence

Desktop 1280 and phone 390 wide, both zones:
- Map → Net Nutrient Flow with the stale stored range seeded: To shows today, From `03/01/2026`, G-5 popup with non-zero Net N/P/K.
- Login flow: seed stale range, log out or clear the auth session without Log out, sign in, open the map: To = today.
- Use placeholder `@example.com` accounts only in screenshots.

## 9. Docs to bundle

- `V2_UX_FLOWS.md` §23.2: add that To resets to today on every new session (new tab, browser reopen) and after every login; a To picked in this session is kept for that session, including reloads; From stays remembered per device; "Last 12 months" resets both.
- `src/features/map/heat-state.js:2-5` comment.
- `PROJECT_CHANGELOG.md` entry.

## 10. Open questions for Tim

None. t2756u settles the reset. From stays as it is.

## Docs

Docs: `session_briefs/NUTRIENT_FLOW_RANGE_DEFAULT_2026-12-28.md`
