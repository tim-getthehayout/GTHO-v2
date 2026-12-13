# Past-event sheet: each paddock's NPK share, duplicate group windows, hay scope, "Bale grazed" label (OI-0305)

**Status:** **SPEC'D — READY FOR BUILD** on Orchestrator's slot call (docs only; no code in this branch). No SQL in the code fix. The optional prod data cleanup **is done** (OI-0308, card t2155s8619, 2026-12-10 12:35 PM ET; see the note after §1's evidence line).
**Authority:** Tim **t2130u** (11:14 AM ET Dec 10, via Orchestrator): on the past-event detail sheet each paddock should show its prorated acreage share of NPK. Orchestrator read-only findings on Down East Beef and Lamb (11:16 AM ET): duplicate group windows on G-3, hay mismatch on G-2, bale-grazing label.
**OI:** **OI-0305** (new). Related: OI-0291 (event NPK on the sheet), OI-0301 (Reports NPK = Locations), OI-0296 (connector `paddock_nutrient_deposition`), OI-0304 (default NPK % for untested hay, branch `docs/oi-0300-lagged-npk-production`).
**Package:** D0 for the code. Size S–M.
**After overlap fix 2026-12-10 (12:35 PM ET):** the duplicate group windows on Down East (G-3 `2fc46038`, `440435d1`, `eeb2febe`) were deleted and three overlapping ends were trimmed (OI-0308, Tim card t2155s8619, backup `gtho-v2-prod-2026-12-10-pre-overlap-fix`). Live numbers below that cite G-3, G-2 Mar 19–26, or G-2 / B-3 / G-5 changed; each is marked "after overlap fix". The code dedupe (§3.4) still stands for new data and other farms, but on Down East it no longer moves a number: **live Locations G-3 now reads 97.9**, not 195.8. Fixtures and the 56e907d1 example are unaffected.
**Evidence:** read-only SQL on v2 prod (GTHO-v2 project) plus offline runs of the app's own calc modules on a read-only export of Down East Beef and Lamb rows (Dec 10, 11:25–11:40 AM ET). Numbers below are **example data from Tim's farm**.

---

## 1. The four findings

| # | Finding | Cause (verified) | Fix |
|---|---|---|---|
| A | Past-event sheet shows the whole event's NPK (378.2 lb · $194.38) on both G-1 and G-2 of event 56e907d1 | The sheet's NPK row is `computeEventNpkToDate` (event-level, OI-0291). On 2+ paddock events it sits in the **Event total · N paddocks** block; that block is directly under the paddock section headed "This paddock only (1 of 2 paddocks)", so it reads as the paddock's number | Add the paddock's own NPK share (Locations path) as the primary NPK row in the paddock section; keep the event figure only in the event-total block, labeled |
| B | G-3 event 2fc46038 shows 233.4 lb ($119.94); Locations shows 195.8 lb | Two causes. (1) Two identical Cow-Calf Herd group-window rows (v1 migration, 2026-04-15): the Locations NPK loop (`location-metrics.js` ~963–1008) and `event-npk.js` both sum every group window. (2) Untimed close: `event-npk` counts the close day to 23:59 (5.958 days); Locations counts an untimed close day as 0 h (#541 Ch1), so 5 days | Code dedupe: one shared "one window per group per event-day" rule for the Locations NPK loop and `event-npk`. Prod cleanup of the duplicate rows **done 2026-12-10** (OI-0308; live G-3 Locations now 97.9, sheet event row 116.7 by code) |
| C | G-2 event a2350cd7 (Mar 19–26): MAP-2 hay 3,475 lb vs 1,650 lb stored feed (**after overlap fix 2026-12-10: both 1,649.9 lb**, e00165ae now ends Mar 19; the scope labelling stays for other cases) | Scope, not formula. MAP-2 and the Locations stored-feed column are **paddock-over-dates**: 3,474.7 lb = 1,824.8 lb from the overlapping bale event e00165ae (G-2 Mar 9–20, on Mar 19) + 1,649.9 lb from a2350cd7. The 1,650 lb is **this paddock window only** (the sheet's stored-feed row) | No calc change. Label the scope where both can be seen |
| D | Calendar blocks on bale-grazed windows read "Pasture 0% · Feed 100%" and never say "bale" | `storedFeedOnly` text in `past-block.js` (lines ~94 and ~187) | Prefix "Bale grazed · " on windows flagged `event_paddock_windows.no_pasture` |

---

## 2. A — Paddock NPK share on the past-event sheet

### 2.1 What the code does today (`past-event-detail-sheet.js`)

- `buildPastEventDetailModel` sets `npk: computeEventNpkToDate(event)` (line ~217): event-level NPK-1 × `groupWindowPresenceDays`, all group windows, no paddock split.
- `renderDmiSection`:
  - paddock section (under the note `event.thisPaddockOnly` = "This paddock only (1 of {n} paddocks)" when the event has 2+ paddocks): `if (!model.eventTotalStats) appendEventNpkRow(...)` (line ~467) — so on a **single-paddock** event the event NPK row is here;
  - event-total block (`event.eventTotalNPaddocks` = "Event total · {n} paddocks"), which exists only when the event has 2+ paddock windows: `appendEventNpkRow(... 'past-event-detail-event-total-npk')` (line ~485).
- So on a multi-paddock event the only NPK row is the event figure, placed in the event-total block right below the paddock section. The placement follows OI-0291 §3.1; the problem is that the paddock section has no NPK of its own.

### 2.2 OI-0291 reconciliation

OI-0291 (Tim t1980u, Dec 4: "the summary that opens when you click on it should also include the NPK value for the event in the event totals") locked an **event-level** figure: "Multi-paddock: one event-level figure, not split across paddocks", and listed "Per-paddock NPK in the paddock DMI section (NPK-3 / acre share)" as out of scope. That was right for what Tim asked then: add the event's NPK to the event totals.

Tim t2130u (Dec 10) now asks for the paddock's own share on a paddock's sheet. **t2130u supersedes OI-0291 only for the paddock section's primary NPK row.** OI-0291's event figure stays where OI-0291 put it (the event-total block on multi-paddock events; the DMI section on single-paddock events). OI-0291's history is not rewritten; a dated note is added to its OPEN_ITEMS entry.

### 2.3 Spec

**Primary NPK row (paddock section), multi-paddock events.** Add one row at the end of the paddock DMI & Grazing section, after the last DMI / AUD / days row and any partial notes:

- Label: `NPK (elemental)` (existing `event.detailNpk`), with a scope suffix on multi-paddock events: `NPK (elemental) · this paddock`. New key `event.detailNpkPaddock` (as built in #707; Design accepts the name) = "NPK (elemental) · this paddock".
- Value: the same format as today (`event.detailNpkValue` + dollar suffix `event.detailNpkDollar`, card spacing, P₂O₅ / K₂O hover).
- Source: **the same call the sheet already makes for the paddock's DMI rows** — `computePaddockWindowMetrics` → `runWindowMetrics` (`past-window.js` ~355–373) → `computeLocationMetrics(location, { windowStart: span.start, windowEnd: span.end, events: [event], linkEvents, onlyPaddockWindowId: pw.id })`. Use its `nKg`, `pKg`, `kKg`. No new formula, no new split. The acre share is the Locations NPK-3 share (`shareInPool` over the event's open paddock windows that day, `area_hectares × area_pct / 100`).
- Dollar value: `NPK-2` on those kg with the same latest `npkPriceHistory` row the event row uses. (Locations itself shows no $ figure; the sheet keeps its $ suffix.)
- Open events: through today, like the DMI rows (the heading already says "· through today").
- Unknown: follow Locations (`npkKnown === false` → "—"; `npkPartial` → the Locations partial marker). Do not show 0 for unknown.
- Leftover hay: included, exactly as Locations includes it (OI-0276). **OI-0304** (default NPK % for untested hay, not landed) raises leftover-hay NPK on Locations for untested feed types; once it ships, this paddock row moves with Locations. The event-level row (`NPK-1` only) does not.

**Event figure (secondary).** Keep it where OI-0291 placed it, in the **Event total · N paddocks** block, and make its scope explicit: label `event.detailNpkWholeEvent` = "NPK (elemental) · whole event ({n} paddocks)". It stays `computeEventNpkToDate`.

**Single-paddock events.** Unchanged: one NPK row at the end of the DMI section (that section is the event). Note: that row is `computeEventNpkToDate`, which can differ from Locations on an untimed close day or across the fall-back DST day (§3.3). Not changed here; listed as a follow-up in §6.

**Test ids:** `past-event-detail-dmi-npk-paddock` (new primary row); existing `past-event-detail-event-total-npk` and `past-event-detail-dmi-npk` unchanged.

### 2.4 Worked example — event 56e907d1 (example data from Tim's farm)

Oct 21 09:00 – Nov 2 10:00. G-1 2.05 ac, G-2 1.95 ac (4.00 ac). Five groups, no duplicate group windows.

| Figure | N lb | P lb | K lb | N+P+K lb | $ (NPK-2) |
|---|---|---|---|---|---|
| Sheet today, both paddocks (event-level `computeEventNpkToDate`) | 198.0 | 42.6 | 137.7 | **378.2** | **$194.38** |
| G-1 paddock share (Locations path, window-scoped) — **new primary row** | 101.1 | 21.7 | 70.3 | **193.2** | **$99.28** |
| G-2 paddock share — **new primary row** | 96.2 | 20.7 | 66.9 | **183.7** | **$94.43** |
| G-1 + G-2 | 197.3 | 42.4 | 137.2 | **376.9** | **$193.71** |

**Why 193.2 + 183.7 = 376.9, not 378.2 (verified):** not rounding and not deposition outside the paddocks. The two helpers count days differently across the **fall-back DST day, Sun Nov 1 2026 (25 h)**:
- `computeEventNpkToDate` uses `groupWindowPresenceDays` = elapsed hours ÷ 24: Oct 21 09:00 → Nov 2 10:00 = 290 h ÷ 24 = **12.0833 days**.
- Locations sums one fraction per local day, each ÷ that day's own length (`localHoursInDay`): Nov 1 counts 1.0, not 25/24. Total **12.0417 days**.
- 378.2 × 12.0417 / 12.0833 = 376.9. Acre split 2.05/4.00 and 1.95/4.00 of 376.9 = 193.16 and 183.74 → 193.2 and 183.7.

**Expected reconciliation:** the paddock rows sum to the **Locations** total for the event's dates (376.9 lb), not to the event-level row (378.2 lb). The two can differ by the DST-day effect above and by the untimed-close-day rule (§3.3). The labels say which is which.

### 2.5 Edge cases (all follow Locations; no new rule)

| Case | Locations behaviour the paddock row inherits |
|---|---|
| Zero or missing acreage on every open window that day | Equal split by window count (`acreShareForLocation`: `mine.length / pool.length`). Per-acre figures null (`hasArea` false) |
| Some windows have acreage, some do not | A window with no area weighs 0, so it gets no share that day |
| Sub-move paddocks (a paddock opens or closes mid-event) | Share is per day among the windows open that day; a paddock counts only on its own open days (close exclusive, except the Ch1 close day) |
| Strip grazing (`is_strip_graze`, `area_pct`) | Effective area = `area_hectares × area_pct / 100`; each strip window is its own target (NPK-3) |
| Bale grazing / 100% stored feed (`no_pasture`) | Still gets its NPK share (OI-0256 Mx1: manure does not depend on which feed was eaten) |
| Same paddock opened twice in one event | `onlyPaddockWindowId` scopes to the clicked window; the paddock's season total on Locations is the sum of its windows |
| Move-day links (#579) | Kept through `linkEvents` exactly as the block does |
| No group windows | No NPK row (OI-0291 gate `hasGroups`) |

### 2.6 Acceptance tests

1. **Worked example (fixture reproducing 56e907d1):** open the sheet on G-1 → primary paddock row 193.2 lb · $99.28; event-total block row labeled "whole event (2 paddocks)" 378.2 lb · $194.38. G-2 → 183.7 lb · $94.43 and the same whole-event row.
2. **Parity with Locations:** for each paddock window, the sheet's primary NPK row equals `computeLocationMetrics(location, { windowStart: span.start, windowEnd: span.end, events: [event], linkEvents, onlyPaddockWindowId })` `nKg/pKg/kKg`, formatted the same way. Include a strip `area_pct` case, a `no_pasture` case, a zero-acre case, and an open event (through today).
3. **Placement:** multi-paddock → primary row in the paddock section; event figure only in the event-total block. Single-paddock → one NPK row, unchanged.
4. **Connector:** once OI-0296 lands, `paddock_nutrient_deposition` with the same window equals the sheet's paddock row.
5. Existing OI-0291 tests (`tests/unit/oi-0291-calendar-event-npk.test.js`) and sheet tests still pass; update only assertions about where the event NPK row sits if labels change.

---

## 3. B — Duplicate group windows

### 3.1 Data (read-only SQL, v2 prod, Dec 10)

Identical duplicate group-window rows (same event, group, joined/left dates and times, head, weight), Down East Beef and Lamb:

| Event | Group | Rows | Created | Effect |
|---|---|---|---|---|
| 2fc46038 (G-3, Mar 4–9, 100% stored feed) | Cow-Calf Herd | 2 identical | both 2026-04-15 02:07 UTC (v1 migration batch) | double-counted |
| 440435d1 (F paddocks, Jul 18–27) | Cow-Calf Herd | 2 identical same-day rows Jul 27 → Jul 27 09:00, plus the main Jul 18–27 row | Jul 27 and Jul 29 | overlap on the close day only |
| eeb2febe (E paddocks, Nov 2–16) | Sheep | 3 identical same-day rows Nov 6, plus other Sheep rows that day | Nov 6 | overlap on Nov 6 |

Down East Dairy (demo clone, created Nov 27) carries copies of all three. Tim's Test Farm has no events. So **1 migrated event** with a full-span duplicate on the real farm (+1 clone), and **2 later events** with same-day duplicate rows (+2 clones).

Read-only query (lists every event where the same group has 2+ windows whose dates overlap; `identical_pairs` marks exact duplicates):

```sql
with gw as (
  select gw.id, o.name op, gw.event_id, gw.group_id, g.name grp,
         gw.date_joined dj, gw.time_joined tj, gw.date_left dl, gw.time_left tl,
         gw.head_count hc, gw.avg_weight_kg aw, gw.created_at
  from event_group_windows gw
  join operations o on o.id = gw.operation_id
  left join groups g on g.id = gw.group_id
),
pairs as (
  select a.op, a.event_id, a.grp,
         (a.dj is not distinct from b.dj and a.tj is not distinct from b.tj
          and a.dl is not distinct from b.dl and a.tl is not distinct from b.tl
          and a.hc is not distinct from b.hc and a.aw is not distinct from b.aw) identical,
         a.created_at a_created
  from gw a join gw b
    on a.event_id = b.event_id and a.group_id = b.group_id and a.id < b.id
   and coalesce(a.dj,'0001-01-01') <= coalesce(b.dl,'9999-12-31')
   and coalesce(b.dj,'0001-01-01') <= coalesce(a.dl,'9999-12-31')
)
select op, event_id, grp, count(*) overlapping_pairs,
       count(*) filter (where identical) identical_pairs,
       min(a_created) first_created
from pairs group by op, event_id, grp order by op, event_id;
```

### 3.2 Code (verified offline on the exported rows)

G-3 event 2fc46038, N+P+K lb:

| | With the duplicate | One row removed |
|---|---|---|
| Sheet event NPK (`computeEventNpkToDate`) | **233.4** ($119.94) | not re-run cleanly (the offline store mock kept its own copy); by code, lines 25–60 sum every group window of the event, and 2 × 116.7 = 233.4 |
| Each duplicate row alone (`groupWindowPresenceDays` 5.9583 d, 31 hd, 421.4 kg) | 116.7 | — |
| Locations G-3, Mar 4–9 | **195.8** | **97.9** |
| Locations per day | Mar 4–8: 39.2 each; Mar 9 (close, untimed): 0 | 19.6 each; Mar 9: 0 |

So **both** the sheet and Locations double-count this duplicate. Orchestrator's note that "Locations dedupes (window-helpers.js:309)" holds for the **demand / DMI** path (`groupWindowsDailyDemand` → `farmDemandWindowsOn`), not for the Locations **NPK** loop (`location-metrics.js` ~963: `gws = groupWindows.filter(gw => gw.eventId === eventId && present)` with no per-group dedupe). Locations 195.8 = 2 × 97.9.

### 3.3 Close-day difference (separate from the duplicate)

Each single row: `event-npk` 116.7 lb vs Locations 97.9 lb. The gap is the untimed close day: `presenceHours` treats a missing close time as 23:59 (5.958 days), Locations counts an untimed close as 0 h (#541 Ch1). Not changed here; follow-up in §6.

### 3.4 Spec — code dedupe (★ recommended)

- One shared rule, the existing `farmDemandWindowsOn` preference (`window-helpers.js` ~265–311): on one event-day, a group counts **once**; when two of its windows qualify, keep the latest-joined (dateJoined, then timeJoined, then createdAt, then id).
- Apply it to the **Locations NPK (and AUD) group-window loop** and to **`computeEventNpkToDate`** (per day, or on the presence-days sum by clipping overlapping same-group windows so no group-day counts twice). Export a small helper (e.g. `dedupeGroupWindowsForEventDay`) from `window-helpers.js` rather than copying the rule.
- Result for G-3: Locations 195.8 → **97.9 lb**; sheet event row 233.4 → **116.7 lb** (still differs from Locations by the untimed close day, §3.3).
- Tests: fixture with two identical group windows → counted once in Locations NPK/AUD and in `computeEventNpkToDate`; a legitimate sequential same-group pair (left, rejoined later) unchanged; the existing duplicate-warning log still fires once per group-day.
- MAP-3 (`computeBaleNpk`) says it uses "the same slice `computeLocationMetrics`": check it uses the deduped loop; if it has its own loop, apply the same helper.

### 3.6 E — One day basis, untimed = 12:00 noon (added 2026-12-10 12:58 PM ET; default changed 1:05 PM ET per Tim card t2166s8658; rides in OI-0305)

Trigger: Tim t2158u / t2160u — G-3 Mar 4–9 summary dialog NPK higher than MAP-3 bale view. Mechanism (verified, §3.3): both paths use real hours when times exist; the gap is the **untimed close** — `computeEventNpkToDate` (`groupWindowPresenceDays` / `presenceHours`) counts it to 23:59 (116.7 lb), Locations / MAP-3 count it as 0 h under #541 Ch1 (97.9 lb). Smaller second gap: the fall-back DST day (§2.4).

**Tim's ruling (card t2166s8658, 1:04 PM ET Dec 10): "Assume 12 noon when no time is entered, so the day counts as half".** This replaces the #541 Ch1 "untimed close = 0 h" rule.

Rule:
- One exported constant `DEFAULT_UNTIMED_TIME = '12:00'` farm-local, used for **every missing start or stop time** on the paths below: event open / group `timeJoined` / paddock open, and event `timeOut` / group `timeLeft` / paddock `timeClosed` (Ch1 close resolution, `deriveEventCloseTime`). Move-in is included: with noon on only the close side, an untimed move day would count 1.5 group-days across the two events; noon on both sides keeps it at 1.0.
- One day-presence function (the Locations one: actual hours, each local day ÷ its own length via `localHoursInDay`) is the only presence basis. `computeEventNpkToDate` calls it per day after the §3.4 dedupe (export it; never copy it).
- Paths that move together in this PR: `deriveEventCloseTime` / Ch1 pool and every reader of it (Locations AUD/NPK loop and F1 event-wide allocation, past blocks and sheet, Home Pasture DMI, MAP-1 countedDays, MAP-3, DMI-8 Actual bars), `computeEventNpkToDate` (sheet single- and multi-paddock, event detail ~1127, schedule summary dialog).
- Not in this PR (OI-0309 shared duration helper, the app-wide rollout): `groupWindowPresenceDays` for its other callers (partial-day demand, reports, dashboard, dev-mode audit), untimed feed checks (DMI-5 `rowInstant` midnight), TIM-3 estimated cascade, FED-6 / DMI-9 close-day exclusion, connector tools. List any reader of the old basis left in place in the PR body.
- #579 move-day carry: its "carry = 0 when the close is untimed" condition now keys on whether the stored close time is null (unchanged behaviour); revisit in OI-0309.
- Existing rows with no time: computed on read with the noon default. No data rewrite, no migration.
- Acceptance: G-3 2fc46038 event NPK equals Locations and MAP-3 under noon (Build reports the exact figure; Orchestrator's estimate ≈107.8 lb assumes a full first day — if the Mar 4 join is also untimed the first day also counts half). 56e907d1 whole event equals the G-1 + G-2 paddock sum. Tests: untimed close = half the close day; untimed join = half the open day; untimed move day across two events sums to 1.0 group-day; timed close counts actual hours; fall-back DST day counts 1.0; a full timed day counts 1.0; event NPK = sum of paddock rows; changing the constant changes all paths at once. Update #541 / #579 / OI-0260 tests that pin untimed = 0 h, citing this card.
- Numbers that change on read: every untimed close or open day on Locations NPK/AUD, pasture/stored DMI allocation, MAP-1/MAP-3, DMI-8 Actual bars, and the event NPK row. The PR body lists the before/after on Down East for G-3 and two other untimed events.

### 3.5 Optional prod data cleanup (Tim card, verified backup first)

Deleting the extra duplicate rows is **not required** once the code dedupe lands, and it is a prod data write. If Tim wants the data clean: back up and verify, then delete only exact-duplicate rows, keeping the earliest-created row of each identical set (2fc46038: one of the two; 440435d1: one of the two Jul 27 rows; eeb2febe: two of the three identical Nov 6 Sheep rows), on Down East Beef and Lamb and, if wanted, the demo clone. Card through Orchestrator.

---

## 4. C — Hay on G-2: MAP-2 3,475 lb vs 1,650 lb

Event a2350cd7, G-2, Mar 19–26, 100% stored feed. Feed: 1 bale Mar 19 + 2 bales Mar 20, close check 0 left → 3 bales × 550 lb DM = **1,649.9 lb**. Overlapping event e00165ae, G-2, Mar 9–20, 100% stored feed: 32 bales → 17,598.4 lb over its span; **1,824.8 lb on Mar 19**.

| Scope | Figure | Value |
|---|---|---|
| This paddock window only (sheet stored-feed row; `onlyPaddockWindowId`) | a2350cd7 on G-2 | **1,649.9 lb** |
| Paddock over dates Mar 19–26 (Locations stored-feed column; MAP-2 `hayDmKg`) | a2350cd7 + e00165ae on Mar 19 | **3,474.7 lb** = 1,649.9 + 1,824.8 (**after overlap fix 2026-12-10: 1,649.9 lb**; e00165ae now closes Mar 19 and its Mar 19 day is the leave day) |

Offline run: one-day windows on G-2 give MAP-2 = Locations stored feed for each day; the Locations call scoped to a2350cd7's window gives 1,649.9 lb.

**After OI-0308 code (#729, `4d65973a`, 2026-12-13):** stored feed is deduped across events through the shared helper, and parity holds on the fixed data: G-2 Mar 19–26 stored feed stays **1,649.9 lb**. On pre-fix data the same dates read 2,685.6 lb (3,548.5 lb on main before #729), because the data fix also moved close reading 4581852a from Mar 20 to Mar 19.

**Which is right:** both, for their scope. MAP-2 and Locations agree with each other. The 1,650 lb is right for "this stay on G-2"; 3,475 lb is right for "all stored feed on G-2 from Mar 19 to Mar 26", which includes the tail of the earlier bale event.

**Spec:** no calc change. Where a surface can be read either way, say the scope: the sheet's stored-feed row is already under "This paddock only (1 of N paddocks)" when the event has 2+ paddocks; for a single-paddock event that overlaps another event on the same paddock, add the note "Includes other events on this paddock in these dates" to the Locations / MAP-2 figures only if Tim wants it (not proposed now). Same "one source" rule: any event-scoped hay figure uses the window-scoped call (`onlyPaddockWindowId`); any paddock-period figure uses the Locations / MAP-2 call.

---

## 5. D — "Bale grazed" label on calendar blocks

- Existing flag: `event_paddock_windows.no_pasture` (OI-0256 Lv1; checkbox "100% stored feed (bale grazing)", `event.storedFeedOnly`; `isNoPasturePw`). Blocks already paint tan (`past-block--stored-feed`). Locations filter says "Bale-grazed".
- Spec: on a block whose window is flagged, Line 2 starts with **"Bale grazed · "**: `Bale grazed · Pasture 0% · Feed 100% · 0 lb pasture DMI · {head}`. Same prefix on the "Event total · N paddocks" line when the event total is stored-feed-only. New i18n key `event.baleGrazedPrefix` = "Bale grazed".
- Sheet: add a "Bale grazed" chip next to the paddock name in the fields section for a flagged window (display only).
- No calc change. Tests: flagged window → prefix present; unflagged → absent; linked secondary rows unchanged.

---

## 6. Follow-ups (not in this PR)

- ~~**Close-day / DST basis of `computeEventNpkToDate`:**~~ Moved into this PR as §3.6 E (2026-12-10). align the event-level helper with the Locations close-day rule (untimed close 0 h) and per-local-day fractions (DST), or accept the labeled difference. Needs a Design decision; affects event detail (`detail.js` ~1127) too.
- Single-paddock sheet NPK row stays `computeEventNpkToDate` (see above).

---

## 7. Batching

| Item | Files | Depends on |
|---|---|---|
| A paddock NPK share on the sheet | `past-event-detail-sheet.js`, `en.json`, tests | none |
| B code dedupe | `window-helpers.js`, `location-metrics.js` (NPK/AUD loop), `event-npk.js`, tests | none |
| D "Bale grazed" label | `past-block.js`, `past-event-detail-sheet.js`, `en.json` | none |
| OI-0301 Reports NPK | `src/features/reports/index.js`, tests | waits for PR #699 (same file) |

**Design recommendation: one small PR for A + B + D ("one NPK per paddock, and each group counted once"), separate from OI-0301.**
- A, B and D are small, share the sheet and the same tests, and none touches `reports/index.js`, so they need not wait for #699.
- B changes Locations numbers on events with duplicate group windows (G-3 195.8 → 97.9; on Down East this already happened through the data fix on 2026-12-10, so B's live check there reads 97.9 before the code). OI-0301 makes Reports read Locations, so OI-0301 should land **after** B (or in a later merge) and its parity test then matches the corrected Locations.
- Keeping OI-0301 separate avoids tying the sheet fix to #699 and keeps B's Locations change reviewable on its own.
- If Orchestrator prefers one PR for everything, A + B + D + OI-0301 in one PR is acceptable once #699 has merged.

---

## 8. Tim decisions

- **Prod cleanup of duplicate group-window rows** (§3.5): optional, Tim card with verified backup. ★ Leave the rows; the code dedupe fixes the numbers.
- No other Tim decision needed for A, C, D.
