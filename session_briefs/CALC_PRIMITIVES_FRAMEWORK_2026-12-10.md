# One time method and one function per calc building block (OI-0309 time core, OI-0310 calc primitives framework)

**Date:** 2026-12-10 | **Author:** GTHO Design | **OIs:** **OI-0309** (shared duration helper and app-wide time standard) and **OI-0310** (common framework, one module per calc primitive). Builds on **OI-0305 E** (`PAST_EVENT_NPK_PADDOCK_SHARE_2026-12-10.md` §3.6, noon default on the Ch1 paths and `computeEventNpkToDate`), **OI-0305 B / OI-0308** (one window per group per day), **OI-0297** (calc registry, catalog and sync test, PR #699) and **OI-0297 P2–P4** (`OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md`).
**Status:** **SPEC'D, NOT YET SLOTTED.** Docs only. No SQL, no migration, no schema release, no data rewrite. Orchestrator slots it on #441 (§7). Build doesn't start before the slot call.
**Authority (Tim, via Orchestrator, Dec 10):**
- t2161u: "ok seems like this is a chronic issue. should we audit the app to make sure that we are using teh same time methodolgy everywhere we are calculating? And determine a standard method when no time is entered? Like use 12 noon?"
- t2162u: "do all calcs have a start stop function that can be updated once versus every calc having it spelled out?"
- t2163u: "the same logic should apply as far as app structure (use a function) for all calculations with a common framework."
- t2165u: "nutrient depositition, etc"
- Card **t2166s8658** (1:04 PM ET): "Assume 12 noon when no time is entered, so the day counts as half".

Audit basis: `main` b720df15 (code identical on this branch), read-only, plus Node fixture calls of the real exported functions under `TZ=America/New_York` and `TZ=UTC` (scratch scripts, no repo change). Line numbers are b720df15.

---

## 1. Answer to Tim in one paragraph

No. There is **no single start/stop function** today. At least **10 separate pieces of code turn a start and a stop into hours or day fractions**, and about **11 more count calendar days** their own way. They disagree on four things: what an untimed stop means (23:59, 0 h or noon), whether the leave day counts, how a daylight-saving day counts (elapsed hours ÷ 24 vs each day ÷ its own length), and which clock they use (the device's zone in the browser, the server's zone, UTC by accident in the connector). What partly exists: `localInstantMs` (`feed-pools.js:121`), `localDayStartMs` / `localDayEndMs` / `localHoursInDay` (`partial-day-demand.js:14–32`), `addDays` (`date-utils.js:68`, #481) and the group dedupe `farmDemandWindowsOn` (`window-helpers.js:286`). Many calcs share these lower-level parts, but each one writes its own start/stop resolution and day split on top. The registry's time calcs TIM-1, TIM-2 and TIM-3 (`core.js:262–340`) have **no runtime caller**, so the Calculations screen describes rules the app doesn't run. TIM-3 even reads times as UTC (`…Z`). OI-0309 adds one time module that every calc calls. OI-0310 does the same for the other building blocks (nutrient deposition, area share, DM conversion and so on). A gate test fails when anyone writes the math again.

## 2. Time-method audit

Columns: **Basis** = elapsed hours (H), per-local-day fraction (F: each day's hours ÷ that day's own length), or whole calendar days (D). **In / Out day** = how the move-in and move-out days count. **DST** = how 23 h and 25 h days count. **Untimed** = the assumption when no time is entered. **Own math?** = Y when it computes its own duration (not a shared helper).

Fixture results (real functions, Node 26): G-3 shape Mar 4–9 2026, group untimed both ends, spring-forward Mar 8:

| Path | NY device | UTC (connector runtime) |
|---|---|---|
| `groupWindowPresenceDays` (event NPK before E, dashboard, reports, audit) | 5.9583 d | 6.0 d |
| Locations NPK/AUD (`groupPresenceFractionOnDate`, Ch1 close, before E) | 5.0 | 5.0 |
| MAP-3 (`bale-npk.js`) | 5.0 | 5.0 |
| DMI-8 estimated (`estimatedDemandFraction`, summed) | 5.9993 | 5.9993 |
| TIM-3 registry fn | 144 h = 6.0 | 6.0 |
| `daysBetweenInclusive` | 6 | 6 |

The same shape timed 08:00 → 14:00: event NPK path 5.2083 (NY) / 5.25 (UTC), Locations 5.25, **MAP-3 4.6667** (drops the close day's 14 h), DMI-8 5.25. Untimed Oct 30 → Nov 3 (fall-back): event NPK path 5.0417 (NY) / 5.0 (UTC), Locations 4.0. A group that joins Mar 4 18:00 and leaves **mid-event** Mar 6 14:00: event NPK path 1.8333, **Locations 1.25** (the NPK loop drops the leave day: `groupPresentOnDate` `dateLeft <= date`, `location-metrics.js:170`).

### 2.1 Presence and duration (hours or fractions)

| # | file:function | Basis | In day | Out day | DST | Untimed | Own math? | Used by |
|---|---|---|---|---|---|---|---|---|
| 1 | `calcs/partial-day-demand.js:137` `presenceHours` (+ `presenceDays` :160, `groupWindowPresenceDays` :165, `paddockWindowPresenceHours` :186) | H ÷ 24, rounded to 0.25 h | from open instant | to close instant | elapsed hours ÷ 24 (spring −1 h, fall +1 h) | open → 00:00; close → **23:59**; open window → end of `throughDate` | Y | `event-npk.js:46` (until OI-0305 E), `reports/index.js:291`, `dashboard/index.js:482, 604, 851, 893, 998, 1417`, `dev-mode/audit-resolvers.js:81, 567` (9 calls) |
| 2 | `calcs/partial-day-demand.js:107` `estimatedDemandFraction` with `firstDayClockMs` :50 and `lastDayCloseMs` :79 | F (event level) | first stored-feed delivery, else paddock open, else group join | event close instant | each day ÷ own length | open → 00:00; close → **23:59**. Close precedence **paddock → group → event** | Y | DMI-8 estimated walk (`feed-forage.js:837`), dashboard DMI chart, event detail DMI, `projectEventFeedDays` → `event_feed_outlook` tool, days remaining |
| 3 | `features/events/rotation-calendar/location-metrics.js:186–206` `groupPresenceFractionOnDate` (close-day branch, #579) | F | — | midnight → close instant | own length | close → **0 h** (#541 Ch1), noon after OI-0305 E | Y | Locations NPK/AUD loop :970 on the event close day |
| 4 | same, :207–238 (default branch) | F, 4 dp | open instant | leave day **excluded** for `dateLeft`; event close → 23:59 | own length | open → 00:00; close → 23:59 | Y | Locations NPK/AUD loop (non-close days), MAP-3 `bale-npk.js:130` |
| 5 | `calcs/f1-close-allocation.js:572–587` `computeEventDmiAllocation` | F (event level) | event open instant | close instant | own length | close → **local midnight = 0 h** (`localDayStartMs(dateOut)`), noon after E. Close time from `deriveEventCloseTime` :452, precedence **event → group → paddock** | Y | Locations pasture/stored DMI, past blocks and sheet, Home Pasture DMI, MAP-1/2, DMI-8 Actual (`event-dmi-actual.js:127`) |
| 6 | `calcs/feed-pools.js:137` `elapsedDayShares` | F over check-to-check intervals | — | — | own length | feed row with no time → **00:00** (`rowInstant`, `date-utils.js:146`; `localInstantMs` :121) | Y | DMI-5 run rate, F1 measured hay (`f1-close-allocation.js:309`), `feed-forage.js:1127`, `feed-run-rate.js` |
| 7 | `calcs/feed-check-plausibility.js:124` `evaluateInterval` | H ÷ 24 | — | — | elapsed ÷ 24 | stamp; untimed → 00:00 | Y | FED plausibility warnings |
| 8 | `calcs/event-dmi-actual.js:137–139`, `projectMeasuredRunout` :229–270 | H | — | — | elapsed | 00:00 | Y | DMI-8 Actual, measured run-out line |
| 9 | `calcs/core.js:315` TIM-3 | H, 0.25 h | open | close | **treats times as UTC** (`…:00Z`) | open → 00:00, close → 23:59 | Y | **no runtime caller** (catalog only) |
| 10 | `calcs/core.js:289` TIM-2 | H ÷ 24 | — | — | parse-dependent | — | Y | **no runtime caller** |
| 11 | `calcs/bale-npk.js:115–163` MAP-3 | F from #4 over MAP-2 bale days | open instant | **close day excluded** (bale days are close-exclusive, `location-type.js:31`) even when the close is timed | own length | as #4 | uses #4 | map bale-fed layer, event detail :1023, calendar grid :480 |
| 12 | `calcs/window-helpers.js:286` `farmDemandWindowsOn` → `groupWindowsDailyDemand` :612 / `groupWindowsDailyDmiKg` :644 | D | **full day** whatever the time | **excluded** whatever the time | n/a | times ignored | Y | farm need, `stored-feed-plan.js:77` `needOnDate`, scorecard, forecast, lock, fill, Locations demand rows, DMI-8 daily demand (with the close-day `dateLeft + 1` patch, `feed-forage.js:826–832`) |

### 2.2 Calendar-day counts (no times)

| # | file:function | Rule | Own math? | Callers that feed a calc (not just a label) |
|---|---|---|---|---|
| 13 | `utils/date-utils.js:82` `daysBetweenInclusive` | both ends counted, UTC midnights | shared | 20 calls. **As a calc input:** `dashboard/index.js:648` feed cost / day, `:1212` → `:1407` ADA estimate (ANI-AUD days), `reports/index.js:578` AUDs, `location-metrics.js:257` `clipWindowToRange`, `readiness.js:309, 318, 325, 387–388` rest days (−1), `audit-resolvers.js:860`. **Label only:** `events/detail.js:257, 577`, `events/index.js:275`, `list-view/events-log.js:81`, `field-mode/index.js:521`, `feed/delivery.js:83`, `past-window.js:30, 347` |
| 14 | `calcs/core.js:262` TIM-1 | floor + 1 | Y | no runtime caller |
| 15 | `calcs/budget-period.js:20` `periodDays` | inclusive | Y | budget periods |
| 16 | `calcs/stored-forage-forecast.js:56` `dayDiff` | exclusive | Y | forecast |
| 17 | `calcs/lactation.js:43` `calendarDaysSince` | exclusive, **local** midnights | Y | lactation / dry status |
| 18 | `calcs/bull-exposure.js:173` `daysSince` | exclusive, UTC | Y | bull exposure |
| 19 | `features/milk/milk-calcs.js:33` `dayDiff` | exclusive, UTC | Y | milk |
| 20 | `calcs/feed-forage.js:647` FOR-6 `daysSinceClose` | round(ms ÷ 86 400 000) on `new Date(...)` | Y | forage forecast |
| 21 | `calcs/location-type.js:31` `baleGrazedDays` (MAP-2) | days with an open flagged window, close excluded | Y | MAP-2, MAP-3 day set |

### 2.3 Connector tools (`supabase/functions/gtho-mcp` → `src/features/connector/server/`)

- `farmToday` (`named-reads.js:150`) uses the **farm timezone** for "today". That part is right.
- `event_feed_outlook` (`named-reads.js:399–460`) runs DMI-8, FOR-4 and the run rate (#2, #6, #12). These build local midnights with `new Date(y, m − 1, d)`, so on the server they run in the **runtime's zone** (normally UTC), not the farm's. The fixture shows the effect: 5.9583 vs 6.0 days on the same data. That is the parity risk the P2–P4 brief §4 item 7 flagged; this audit confirms it is real for any path built on #1.
- `paddock_readiness` uses #13 (rest days, −1).
- `paddock_grazing_evidence` uses date-only last-graze, with no duration.
- P2–P4 PR-1/PR-2 tools (`paddock_nutrient_deposition`, `herd_intake`, `stored_feed_budget`, `group_metrics` …) will inherit whatever the screens use, which is why OI-0309 goes first (§7).

### 2.4 Date stepping and local-midnight bugs found on the way

- **`addDays` rewritten 12 more times:**
  - `feed-run-rate.js:21` `shiftDate`
  - `milk-calcs.js:26` `shiftDate`
  - `dashboard/home-dmi.js:32` `shiftDate`
  - `feed-forage.js:895` `dateAddDays`
  - `location-type.js:18` `addDaysIso`
  - `window-helpers.js:403` `prevDay`
  - `feed-check-plausibility.js:25` `nextLocalDate`
  - `bull-exposure.js:193` `addDaysToDateOnly`
  - `connector/client/review.js:25`
  - `winter-history.js:52, 168`
  - `audit-resolvers.js:394`
  - `core.js:173` ANI-3
- **`eachDateInclusive` defined twice:** `location-metrics.js:131` and `stored-feed-plan.js:23`.
- **Bug (latent, east-of-UTC farms):** `feed-forage.js:895` `dateAddDays` builds local midnight and then prints `toISOString()`. In any zone east of UTC that is the previous UTC day, so it **does not advance**. Verified in Node: Europe/Berlin and Australia/Sydney return the same date. The DMI-8 day walks at :1012, :1018 and :1263 rely on it. Down East (America/New_York) is unaffected. The same pattern (local midnight + `setDate` + `toISOString().slice(0, 10)`) is in `health/breeding.js:108` (calving date +283) and `events/dmi-chart-context.js:180` (chart day labels). ANI-3 is OI-0302, the DST variant. 23 `toISOString().slice(0, 10)` sites in `src/` in total; the gate (§6) catches the risky form.
- **Two close-time precedences:** `deriveEventCloseTime` (event → group → paddock) vs `lastDayCloseMs` (paddock → group → event → 23:59).
- **Two "window open on day" rules:** `presentOnDate` (`partial-day-demand.js:38`, close **inclusive**) vs `groupPresentOnDate` / `windowCoversDay` / `openPaddockWindowsOnDate` / `farmDemandWindowsOn` (close exclusive). `windowCoversDay` (`window-close-rules.js:132`), `isMembershipLive` (`window-helpers.js:25`) and `eventOpenOn` (:253) are four more copies of the half-open test.

## 3. The standard (OI-0309)

**S1 — One clock: farm-local.** Every instant is the stored date + time read in the **operation's timezone** (`operations.timezone`). The device zone is used only when that is null or invalid, and the result is flagged `farm-timezone-not-set` as the connector already does. The browser, the Edge runtime and tests give the same numbers.

**S2 — One default: `DEFAULT_UNTIMED_TIME = '12:00'` farm-local (Tim, card t2166s8658).** It applies to every missing start or stop time alike:
- presence: event open / group `timeJoined` / paddock `timeOpened`, and event `timeOut` / group `timeLeft` / paddock `timeClosed`;
- **feed rows**: deliveries, removals and checks with no time (today 00:00 via `rowInstant`).

Tim's words, "when no time is entered", cover every untimed row, so there is no extra card. An untimed delivery and an untimed check on the same day then share the same instant. The existing tie rule (`rowInstant` note "equality is captured by the check") keeps its meaning. One exported constant, defined once in `src/calcs/primitives/time.js`; OI-0305 E's constant moves there unchanged.

**S3 — Durations are actual elapsed time, split per local day.**
- The duration of a stay is the sum, over each farm-local calendar day it touches, of (hours present that day ÷ that day's own length).
- A 23 h or 25 h DST day fully present counts **1.0** day. The DST behaviour is identical everywhere and doesn't depend on the runtime zone.
- Hours (for rates such as kg per hour, and TIM-3's output) are real elapsed hours.
- No 0.25 h rounding; minutes are the stored resolution.

**S4 — Partial first and last days.**
- First day = open instant → end of that local day, ÷ day length.
- Last day = start of that local day → stop instant, ÷ day length.
- Same day = open → stop.
- Untimed at both ends: first and last day count 0.5 each. An untimed move day across two events sums to 1.0 group-day (0.5 leaving + 0.5 joining).
- An untimed same-day stay (open and close the same date) counts 0.
- A mid-event leave counts to its leave instant. This is the same rule as an event close, and it supersedes the day-granular treatment of mid-event group leaves and paddock sub-moves (#541 R6) under t2161u.

**S5 — Open windows** (no stop yet) run to the end of the farm-local **today** (or the `through` date), as every path does now. This is the "to date / end-of-today" projection; it's unchanged.

**S6 — One start/stop resolution.**
- A window's stop is its own date/time.
- If it has none and its event is closed, the stop is the event close.
- The event close time is `event.timeOut`, else the latest group `timeLeft` on `dateOut`, else the latest paddock `timeClosed` on `dateOut` (the `deriveEventCloseTime` order, which Locations already uses), else the default.
- The event start is the earliest window open date, then the earliest clock among windows opening that day (`deriveEventStartDate` / `deriveEventStartTime`), else the default.
- DMI-8's first-day rule (the earliest stored-feed delivery that day sets the clock) is kept as an explicit option of the resolver, not a copy.

**S7 — One "active on day" test** for windows, memberships and events: half-open by **instant** (active when the stay overlaps the local day by more than 0 h). It replaces the date-only half-open tests for duration purposes. Validation messages that compare dates only (`compareWindowInstants`) are unchanged.

**S8 — Date-only quantities** (age, gestation, weaning, rest days, budget periods, milk days, bull exposure) have no clock. They use the calendar primitives (`addDays`, `calendarDaysBetween` exclusive, `eachDate` inclusive) in one frame, with no local-midnight + `toISOString`.

**S9 — Labels.** Day counts shown as labels ("6 days", "Day N") are a separate, named primitive `calendarDaysTouched` (inclusive). **Locked (Tim ruling t2169s8669, 2026-12-10):** event length labels such as "6 days" for Mar 4–9 keep counting calendar days, inclusive. All calculations use elapsed time under the noon default. No calculation may take its input from a label count.

**S10 — Existing rows with no time** are computed on read with the default. There is **no data rewrite, no migration and no backfill**. Recording a time gives exact hours.

## 4. The shared duration helper (OI-0309 API)

New module `src/calcs/primitives/time.js`. It is pure and store-free, reaches no `store.js`, `preferences.js` or DOM, and is memoised with `passMemo` keyed by `(date, tz)`.

```js
export const DEFAULT_UNTIMED_TIME = '12:00';             // Tim card t2166s8658
export function farmZone(operation, deviceZone)          // S1; returns { tz, known }
export function resolveInstant({ date, time }, { tz })   // → { ms, timed: boolean }; missing time → DEFAULT_UNTIMED_TIME
export function localDayBounds(date, tz)                 // → { startMs, endMs, hours } (23 / 24 / 25)
export function dayFractions(startMs, endMs, tz)         // → [{ date, fraction, hours }] per local day (S3/S4)
export function presence({ open, close, through, tz })   // open/close = { date, time }|null → { startMs, endMs, hours, days, byDate: Map }
export function elapsedHours(startMs, endMs)
export function farmToday(tz, nowMs)
// calendar (date-only, S8)
export function addDays(ymd, n)            // replaces the 12 copies (§2.4); same contract as date-utils addDays
export function eachDate(start, end)       // inclusive walk
export function calendarDaysBetween(a, b)  // exclusive (same day = 0)
export function calendarDaysTouched(a, b)  // inclusive, labels only (S9)
```

New module `src/calcs/primitives/windows.js` (start/stop resolution and dedupe):

```js
export function resolveEventSpan(event, { groupWindows, paddockWindows, feedEntries, firstDayClock: 'presence'|'delivery', tz }) // S6
export function resolveWindowSpan(win, { event, eventSpan, through, tz })  // group or paddock window; inherits the event close (S6)
export function activeOnDay(span, date, tz)                                // S7
export function dedupeGroupWindowsForDay(windows, date, { events })        // OI-0305 B / OI-0308 rule (latest-joined), moved here
export function groupWindowDayFractions(gw, ctx)                           // Map date → fraction, dedupe-aware
```

Rules for Build:
- **No local zone.** No `new Date(y, m − 1, d)`, `setDate`, `getTimezoneOffset` or `T00:00:00` literal outside `primitives/time.js`. Zone math is done with `Intl.DateTimeFormat` offsets for an explicit `tz`. Build picks the code, and the tests in §6 pin it.
- `localInstantMs`, `rowInstant` (for durations), `localDayStartMs` / `localDayEndMs` / `localHoursInDay`, `presenceHours` / `presenceDays` / `groupWindowPresenceDays` / `paddockWindowPresenceHours`, `estimatedDemandFraction` / `firstDayClockMs` / `lastDayCloseMs`, `groupPresenceFractionOnDate`, `elapsedDayShares`' day split, `deriveEventCloseTime` / `deriveEventStartTime` / `deriveEventStartDate` become **thin wrappers or are deleted**. Each caller in §2.1 calls `presence` / `dayFractions` / `resolve*Span`. A wrapper that stays (to keep a diff small) contains no math of its own.
- **TIM-1/2/3 become true descriptions.** TIM-3 `fn` = `presence(...).hours`; TIM-2 = `presence(...).days`; TIM-1 = `calendarDaysTouched`. The `formula`, `example` and `notes` are rewritten (TIM-3 example 08:00 → next day 14:10 = **30.1667 h**, no 0.25 rounding). Their `connector.folded` text stays.
- **FED-6 / DMI-9 close-day exclusion and the TIM-3 estimated cascade** (named in OI-0305 E as left for this item) read `presence` too. Under noon the close day counts half (today it is excluded or 23:59).
- **#579 move-day carry** (`location-metrics.js` `moveDayCarryKg` path, OI-0305 E note). The condition "carry = 0 when the close is untimed" is replaced by "carry is computed from the leaving and joining fractions of the move day". With noon both sides are 0.5, so the carry splits the move day 0.5 / 0.5, consistent with S4. Build reports the before/after on the Down East move days in the PR body.

## 5. The common framework (OI-0310)

One module per primitive under `src/calcs/primitives/`, plus `index.js` exporting a `PRIMITIVES` id list (used by the catalog rule, §6). Every registered calc and every screen or connector composition calls these; none re-derives them.

### 5.1 Inventory: where each building block is written today

| Primitive (module · id) | Where it is implemented or re-implemented today (file:line) |
|---|---|
| **Duration / start-stop** (`time` · `time.presence`, `time.dayFractions`, `time.calendar`) | §2.1 rows 1–12 and §2.2 rows 13–21 (21 implementations) |
| **Window selection and one window per group** (`windows` · `windows.span`, `windows.activeOnDay`, `windows.dedupe`) | `farmDemandWindowsOn` `window-helpers.js:286` (only deduping copy); no dedupe in Locations NPK loop `location-metrics.js:964–967`, `event-npk.js:31–50`, `bale-npk.js:128`, `reports/index.js:280`, `dashboard/index.js:476, 598, 1416` (OI-0305 B / OI-0308 fix the first three); half-open tests `partial-day-demand.js:38` (close-inclusive), `location-metrics.js:166`, `location-type.js:10`, `window-close-rules.js:132, 144`, `window-helpers.js:25, 253, 291–292`; overlap detection `window-close-rules.js:161`, `window-bounds.js:158` (validation, keep, but read `windows.activeOnDay`) |
| **Head × weight over a window, animal-days, AU** (`animal-days` · `animal.headWeight`, `animal.bwDays`, `animal.au`) | `getLiveWindowHeadCount` / `getLiveWindowAvgWeight` `window-helpers.js:123, 156` (shared; 27 calls, each caller picks its own `now`: window end in `event-npk.js:45`, `reports/index.js:288`, `location-metrics.js:968`, `bale-npk.js:136`; `todayStr` in `dashboard/index.js:861, 899, 1004, 1426`); body-weight-days inside NPK-1 `core.js:38`; ANI-2 head-days `core.js:131`; ANI-AU fallback `(liveHead × liveAvg) / 453.6` `location-metrics.js:984`; head × inclusive event days `reports/index.js:582–585`; dashboard ADA `dashboard/index.js:1407`; `classMapOf` twice (`window-helpers.js:350`, `bale-npk.js:46`) |
| **Paddock area share / attribution, NPK-3** (`area-share` · `area.effectiveHa`, `area.share`) | `effectiveAreaHa` `location-metrics.js:144` and again `f1-close-allocation.js:62`; `acreShareForLocation` `location-metrics.js:280` (+ `acreShareInPool` :271, `paddockWindowAreaWeight` :276, inline :844); `acreShareAmong` `f1-close-allocation.js:754`; inline share `f1-close-allocation.js:594–600`; inline effective area `feed-forage.js:361, 650, 864`, `audit-resolvers.js:900`; **equal 1/N split** `reports/index.js:309` (NPK, replaced by OI-0301) and `:589–593` (AUDs); dashboard sums raw area `dashboard/index.js:498–505, 623–627` |
| **Unit and DM conversion** (`feed-dm` · `feed.dmKg`) | `feedSnapshot` / `poolConversion` `feed-pools.js:21, 58` (shared); re-done in `snapDm` `f1-close-allocation.js:27`, `rowDmKg` `event-dmi-actual.js:197`, `entryDmKg` / `itemDmKg` `feed-forage.js:870, 883` (**current batch values, not the stamped snapshot**), `feed-forage.js:129, 583`, `location-metrics.js:445`, `reports/index.js:136, 145` (fallback weight 1 kg), `events/detail.js:763`, `feed/check.js:165`, `dashboard/index.js:380`, `feed-run-rate.js:51`, `stored-forage-forecast.js:83–99`, `stored-forage-cost.js:78, 167`, `stored-forage-fill.js:197`, `dev-mode/audit.js:698, 735` |
| **Feed NPK % precedence** (`nutrient-pct` · `feed.npkPct`) | `resolveResidualNpkPercents` `location-metrics.js:300` (batch test → feed type; the OI-0304 default tier not built); `audit-resolvers.js:647` (`product?.nPct ?? 0`, its own rule) |
| **Rate config lookup** (`rates` · `rates.excretion`, `rates.dmiPct`) | `groupDayExcretionRates` `window-helpers.js:542` (shared, 12 calls) but the **day** differs: per day in Locations / MAP-3, window end in `event-npk.js:54`, `reports/index.js:298`, today in dashboard `npkRateArgs` `dashboard/index.js:52`; `DEFAULT_EXCRETION_RATES` aliased in `dashboard/index.js:49`, `location-metrics.js:55`, `audit-resolvers.js:34`; `classDmiPct` / `classDmiPctFor` `window-helpers.js:376, 392` |
| **NPK-1 excretion loop** (`npk-deposition` · `npk.deposition`) | 12 `getCalcByName('NPK-1')` sites, each with its own loop: `location-metrics.js:851` (loop :964–1010), `event-npk.js:38`, `bale-npk.js:106`, `reports/index.js:268`, `dashboard/index.js:435, 578, 849, 892, 997, 1203`, `events/detail.js:1095`, `audit-resolvers.js:60` |
| **MAP-3 / MAP-4 bale and imported fertility** (`npk-deposition` + `stored-share` · `npk.storedShare`) | MAP-3 `bale-npk.js:74` (own NPK loop over bale days); MAP-4 (OI-0306, not built) needs the stored-feed share of intake per day from the F1 allocation (`f1-close-allocation.js:538`) |
| **Leftover-hay NPK credit** (OI-0276 / OI-0304) (`hay-credit` · `npk.residualCredit`) | `residualFeedNpkForLocation` `location-metrics.js:409` (called :1103 and `bale-npk.js:166`), `resolveResidualNpkPercents` :300 |
| **addDays and date utilities** (`time.calendar`) | §2.4 (12 copies + 2 `eachDateInclusive`) |
| **Also repeated** | NPK-2 price lookup "latest `npkPriceHistory`" written inline in `event-npk.js:72–73`, `reports/index.js:272`, `dashboard/index.js:890` (`prices` primitive); "event start date" twice: `getEventStartDate` (`features/events/event-start.js`, store) and `deriveEventStartDate` (`location-metrics.js:58`, pure) (`windows.span`) |

### 5.2 Rules

- Each module is pure and store-free, with a JSDoc contract and its own unit tests. The modules: `time.js`, `windows.js`, `animal-days.js`, `area-share.js`, `feed-dm.js`, `nutrient-pct.js`, `rates.js`, `npk-deposition.js`, `stored-share.js`, `hay-credit.js`, `prices.js`, `index.js`.
- `npk-deposition.depositByDay({ location?, event?, window, ctx })` is **the** nutrient deposition loop: per day × deduped group window × presence fraction × NPK-1 × area share. Locations, event NPK, MAP-3, MAP-4, dashboard, Reports and `paddock_nutrient_deposition` all call it.
- **Ruling:** rates come from the group's mix **on each day** (the Locations basis). Head and weight keep the window-end basis that every NPK path uses today, so no head/weight number moves.
- Existing exports keep their names as wrappers during migration when that keeps the diff reviewable, then they're removed.
- **Calc catalog rule (new registry field).** Every `registerCalc` declares `primitives: ['time.presence', 'npk.deposition', …]`; `[]` is allowed for pure arithmetic (e.g. NPK-2, UNT-1). `calcMetadata` returns it, and `calc_catalog` and the Calculations screen show it (additive field, `TOOL_VERSION` bump).

## 6. Gate and sync tests (what they check, concretely)

1. **`tests/unit/calc-primitives-gate.test.js`** (static scan, OI-0309 adds rules T1–T5, OI-0310 adds T6–T7).
   - **Scope:** all of `src/` except `src/calcs/primitives/**`, tests, and a short **UI-layout exempt list**, each with a reason: `rotation-calendar/timeline.js` px math, `calendar-grid.js` stub span, `scroll-rail.js`, `connector/activity-data.js` 7-day filter, `dashboard/index.js:292–295` activity cutoffs, `settings/member-management.js:701`, `connector/server/provision.js` TTL, `health/breeding.js` until migrated.
   - **Rules** (fail on any hit):
     - T1 `86_?400_?000|3_?600_?000|24 \* 60 \* 60`
     - T2 `\.set(UTC)?Date\(`
     - T3 `new Date\(\s*\w+\s*,\s*\w+\s*-\s*1\s*,` (local-zone constructor from parts)
     - T4 a `'…T00:00:00'` literal without `Z`
     - T5 the clock literals `'23:59'`, `'00:00'`, `'12:00'` in calc code
     - T6 a function declaration named like a primitive: `addDays|shiftDate|dateAddDays|addDaysIso|prevDay|nextLocalDate|addDaysToDateOnly|dayDiff|daysSince|calendarDaysSince|periodDays|eachDate\w*|effectiveArea\w*|acreShare\w*|\w*PresenceFraction\w*|presence\w*|resolve\w*NpkPercents|snapDm|rowDmKg|entryDmKg|itemDmKg`
     - T7 calling `getCalcByName('NPK-1')` outside `primitives/npk-deposition.js`
   - **Ratchet:** `tests/fixtures/calc-primitives-allowlist.json` lists today's hits as `{ file, rule, count, reason, removedBy: 'OI-0309 A'|… }`. The test fails if a hit is new, if a count rises, **or** if a listed hit is gone but its entry is still there (keeps the list honest). At the end of OI-0310 the list holds only the UI-layout exemptions.
2. **`tests/unit/calc-catalog-sync.test.js` check 7** (OI-0310).
   - Every registered calc has `primitives`, and each id is in `PRIMITIVES`.
   - The module that registers the calc imports each listed primitive module, and every primitive module it imports is listed (static import scan, both ways).
   - A calc whose inputs include a `date` / `text HH:MM` type or a `days` / `hours` unit lists a `time.*` primitive.
   - `calc_catalog` returns the field.
3. **`tests/unit/calc-time-tz-parity.test.js`** (OI-0309): the §8 fixture set run in child processes with `TZ` = `UTC`, `America/New_York`, `Europe/Berlin` and `Australia/Sydney`, with farm `tz = America/New_York`. Every output is identical across runtimes and equals the §8 numbers. This replaces P2–P4 §4 item 7's stop-and-ask with a pass/fail.
4. **Constant test:** changing `DEFAULT_UNTIMED_TIME` in one place changes every path in the fixture set (proves there's no second copy).

## 7. Phasing on #441

| Step | Item | Content | Why here |
|---|---|---|---|
| 1 | #705, #707 OI-0305 (A+B+D+**E noon**), #706 OI-0301 | as briefed | live mismatches; E sets the constant |
| 2 | OI-0308 | wizard close offer + cross-event dedupe | dedupe rule done before it moves into `windows.js` |
| 3 | **OI-0309 A — time core** | `primitives/time.js`, `windows.js` (span, activeOnDay, dedupe moved), every §2.1 caller rows 1–11 routed (dashboard ×6, reports NPK remnants, audit, DMI-8 first/last day, FED-6 / DMI-9, TIM-3 cascade, MAP-3 close day, plausibility, DMI-5 / F1 untimed feed rows → noon), #579 carry, TIM-1/2/3 rewrite, farm zone, the `dateAddDays` / breeding / chart-label UTC+ bugs, gate T1–T5 with ratchet, TZ parity test | duration first (Tim); before P2–P4 PR-1 so the new tools inherit it; fixes the connector runtime-zone risk |
| 4 | **OI-0309 B — group-level hours in demand** | `farmDemandWindowsOn` / `groupWindowsDailyDemand` / Locations demand rows / DMI-8 daily demand / feed budget use group-window day fractions (S4) instead of whole days; paddock sub-move day split by hours (S4, supersedes #541 R6) | larger number moves, its own review; PR-1's `herd_intake` and `stored_feed_budget` read demand |
| 5 | **OI-0310 A — NPK and feed primitives** | `animal-days`, `area-share`, `feed-dm`, `nutrient-pct`, `rates`, `npk-deposition`, `hay-credit`, `prices`, `stored-share`; all 12 NPK-1 loops call `npk.deposition`; catalog `primitives` field + check 7; gate T6–T7 | PR-1's `paddock_nutrient_deposition` / NPK-5 / NPK-6 and OI-0306 MAP-4 compose these |
| 6 | **OI-0306 — MAP-4 imported-fertility heat map** (+ standalone connector read `paddock_imported_fertility`) | MAP-4 map view composes `time` (OI-0309 A), `npk.deposition` and `stored-share` (OI-0310 A); standalone `paddock_imported_fertility` tool | guided setup first, then the shared functions, then the new heat map (Tim t2172u, 2026-12-10); does not depend on PR-1, PR-2 or OI-0310 B |
| 7 | OI-0297 P2–P4 **PR-1**, then **PR-2**, then the `gtho-mcp` redeploy card, then OI-0300 A | as briefed, built on the primitives (their tool code must pass the gate) | unchanged order |
| — | **OI-0310 B — date-only and Reports AUDs** (parallel with PR-1 allowed; shares only PROJECT_CHANGELOG) | calendar primitives in lactation, bull exposure, milk, budget period, forecast, FOR-6, readiness, winter history, connector review; ANI-3 (folds OI-0302); Reports AUDs → Locations AUDs | no new connector tool depends on it except PR-2 `group_metrics` (ANI-3), so it must merge before PR-2 |

OI-0306 (MAP-4, the imported-fertility heat map) sits **right after OI-0310 A and before OI-0297 P2–P4 PR-1** (**Tim t2172u, 2026-12-10**: guided setup comes first, then the shared functions, "and then teh new heat map"; consistent with Tim ruling t2169s8669 step 2, which moved it after the shared time and calc function work, and it supersedes its earlier slot after onboarding PR C). MAP-4 composes `time` from OI-0309 A and `npk.deposition` and `stored-share` from OI-0310 A. It does not depend on PR-1, PR-2 or OI-0310 B. Its connector read ships as the standalone `paddock_imported_fertility` tool, which needs its own `gtho-mcp` redeploy card unless that redeploy is folded into PR-2's.

## 8. Acceptance numbers

Fixtures: farm tz America/New_York. Every surface must show the same days: sheet, event detail, schedule summary, Locations, MAP-3, dashboard card, Reports, connector. Runtime TZ ∈ {UTC, NY, Berlin, Sydney}.

| Fixture | Standard (noon) | Today |
|---|---|---|
| F1 G-3 shape, untimed both ends, Mar 4–9 (spring DST Mar 8) | **5.0 d** (Mar 4 0.5, Mar 5–8 1.0 each, Mar 9 0.5). G-3 NPK per day 19.58 lb, so **97.9 lb** | event NPK 5.9583 d / 116.7 lb (NY), 6.0 (UTC); Locations / MAP-3 5.0 |
| F1′ same, but the Mar 4 join timed 00:00 (Orchestrator's ≈107.8 assumption) | 5.5 d, ≈107.7 lb | — |
| F2 Mar 4 08:00 → Mar 9 14:00 | **5.25 d** | event NPK 5.2083 (NY) / 5.25 (UTC); Locations 5.25; **MAP-3 4.6667** |
| F3 untimed Oct 30 → Nov 3 (fall-back Nov 1) | **4.0 d** | event NPK 5.0417 (NY) / 5.0 (UTC); Locations 4.0 |
| F4 join Mar 4 18:00, mid-event leave Mar 6 14:00 | **1.8333 d** | Locations 1.25; event NPK 1.8333 |
| F5 open window, untimed join Mar 4, through Mar 9 | **5.5 d** | 6.0 everywhere (5.9583 event NPK, NY) |
| F6 untimed same-day stay | **0** | event NPK ≈1.0 (00:00 → 23:59); Locations 0 |
| F7 DMI-8 estimated, untimed close day | fraction **0.5** | 0.9993 |
| F8 timed full DST day | 1.0 | event NPK 0.9583 / 1.0417 |

F1 note for Orchestrator: under noon at **both** ends (E's rule, Tim's card), G-3 comes to **5.0 days, 97.9 lb**, not 5.5 / 107.8. The ≈107.8 figure holds only if the Mar 4 join has a recorded time. Build reports the exact figure from the data (OI-0305 E acceptance already says so).

Parity (must **not** change):
- every Locations, MAP-1/2/3, F1 allocation and DMI-8 Actual figure on **fully timed** data (except MAP-3 timed close days, F2);
- feed run rate and DMI-5 on timed checks;
- all date-only calcs in NY (ANI-3 only by the OI-0302 fix);
- stored-feed plan lines.

Build adds a snapshot test of these on the Down East export before routing, then diffs after.

**Numbers that WILL change (each PR body lists Down East before/after):**

*OI-0309 A:*
- **Dashboard NPK** (group cards, NPK/acre tile, fert value; 6 call sites): untimed close 23:59 → noon, untimed join 00:00 → noon (an open window loses 0.5 d, a closed untimed window loses ≈1 d against 23:59), DST ±1 h removed, no 0.25 h rounding.
- **Dashboard ADA estimate** (`:1212/:1407`): inclusive event days → presence days (an open untimed event Mar 4 → Mar 9: 6 → 5.5).
- **Dashboard feed cost / day** (`:648`): inclusive days → presence days (closed untimed Mar 4–9: 6 → 5 days, so cost / day rises 20 % for that event).
- **DMI-8 estimated** (dashboard and event detail DMI chart, `event_feed_outlook`): an untimed close day counts 0.5 of the day's need instead of ≈1.0, and an untimed first day 0.5 instead of 1.0.
- **Days remaining** (FOR-4; event card, confinement card, `event_feed_outlook`): on an event opened today with no time, today's estimated intake halves, so remaining stored DM at end of today rises by 0.5 × daily need, i.e. about +0.5 day on that day only. Unchanged afterwards and on timed opens.
- **DMI-5 / F1 measured hay with untimed feed checks or deliveries:** the instant moves 00:00 → 12:00, so the day split shifts by half a day at each untimed row. Event and period totals are unchanged when all rows fall inside the window; per-day bars and Locations columns clipped by a date range move.
- **FED-6 / DMI-9 and the TIM-3 cascade:** close day counts half where it was excluded or full.
- **MAP-3:** timed close days now count to the close instant (F2: 4.6667 → 5.25); untimed close days 0.5.
- **Feed check plausibility:** intervals across DST use day units (±1/24 d); a warning at the 50 % / 400 % edge can flip.
- **Locations NPK/AUD:** a timed mid-event group leave now counts its leave-day hours (F4: 1.25 → 1.8333).
- **#579 move-day carry:** splits 0.5 / 0.5 on untimed move days.
- **TIM-3 example** 30.25 → 30.1667.

*OI-0309 B:*
- **Farm need and feed budget** (stored-feed plan card, scorecard, forecast, lock, fill, Home DMI): untimed join day 1.0 → 0.5, untimed leave day 0 → 0.5 (totals over a stay unchanged, per-day split moves); a timed join at 18:00 counts 0.25 instead of 1.0, a timed leave at 14:00 counts 0.583 instead of 0.
- **Locations pasture DMI on a mid-event group join/leave day**, and **paddock sub-move days:** the day's NPK and DMI split between strips by hours (a 14:00 move gives the old strip 14/24, the new strip 10/24; today 0 / 1).

*OI-0310 A:*
- **Event NPK, dashboard and Reports class rates** now per day: changes only for groups whose class mix (lactation) changes within the stay.
- **DMI-8 entry DM** reads the stamped snapshot (`feedSnapshot`) like everything else: changes only where a batch's weight or DM % was edited after feeding.

*OI-0310 B:*
- **Reports AUDs:** today head × inclusive event days, split 1/N across paddocks (head-days labelled AUDs) → Locations AU-days with area share. G-3 example: 31 hd × 6 = 186 → 28.8 AU × 5.0 = **144.0** AU-days.
- **ANI-3:** per OI-0302 (+1 day on spring-crossing spans).
- **East-of-UTC farms:** DMI-8, calving date and chart labels become correct.

## 9. Tim decisions

The untimed default is decided: **noon, starts and stops alike**, card t2166s8658. Untimed feed checks and deliveries also go to noon: Tim's words "when no time is entered" cover them, so no card. Move-in is settled in OI-0305 E: noon on both sides, so an untimed move day sums to 1.0 group-day.

**Q1 — Day-count labels — LOCKED (Tim ruling t2169s8669, 2026-12-10, 1:15 PM ET, via Orchestrator).** Tim's words, step 1: "Keep calendar days for event length labels; calculations use elapsed time".
- Event length labels such as "6 days" for Mar 4–9 keep counting calendar days, inclusive (`calendarDaysTouched`, S9).
- All calculations use elapsed time under the noon default (`DEFAULT_UNTIMED_TIME = '12:00'`, S2).
- Not chosen: show elapsed days (Mar 4–9 untimed reads "5 days"; Mar 4 08:00 → Mar 9 14:00 reads "5.3 days").

**Phasing confirmed (Tim ruling t2169s8669, 2026-12-10, step 2):** "Move the imported-fertility heat map after the shared time and calc function work". OI-0306 comes after OI-0309 and OI-0310 (§7).

No Tim question is open for OI-0309 / OI-0310.

Not Tim decisions (Design rulings in this brief, revisable):
- S1 farm timezone;
- S3 DST day = 1.0 and no 0.25 h rounding;
- S4 mid-event leaves and sub-moves by hours (supersedes #541 R6, per t2161u);
- S6 close-time precedence;
- per-day class rates;
- Reports AUDs on the Locations basis (same reasoning as OI-0301).

## 10. Ready-for-build checklist

- [ ] Orchestrator slots OI-0309 A after OI-0308 (or before it, with OI-0308 (b) built in `windows.js`).
- [x] Q1 answered (Tim ruling t2169s8669, 2026-12-10): labels keep calendar days, inclusive; calculations use elapsed time with the noon default.
- [ ] Each PR: Down East snapshot diff, every number in §8 "will change" listed before/after, gate ratchet updated, TZ parity green, docs block citing this brief.
- [ ] Spec updates by Design after each merge: V2_CALCULATION_SPEC §4.7 TIM-1/2/3 text, #541 R6 note, the calc-catalog `primitives` column.

## 11. Docs touched

New brief (this file); OPEN_ITEMS rows OI-0309 and OI-0310; PROJECT_CHANGELOG row.
