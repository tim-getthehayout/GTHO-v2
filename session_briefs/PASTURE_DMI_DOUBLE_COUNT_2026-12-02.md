# Pasture DMI double-counted on multi-pool / multi-paddock events

**Status:** **PROPOSED**. The rules in §4 are Design recs that apply locked rules (F1 / OI-0258, L1, the 11-18 / #515 per-day floor, MAP-1). Two choices need Tim: **Ch** (close-day hours) and **Sx** (side-by-side display), in §6. Issue: https://git.sarnford.com/Homelab/GTHO-v2/issues/541.

**Queue (Orchestrator):** #536 release PR → confirmed-bred stale-date fix → due-date calc fix (B) → **this** → #533 A+B → #533 C → #540.

**Base:** `origin/main` `9c1a88c`. **Docs touched at lock:** CALC §4.2 (F1 / Al1 text) and §4.13 MAP-1 composites line get the new single-allocation wording when Tim answers Ch / Sx. **No DB / migration / RLS** (compute-on-read; §8).

**Evidence:** Build's read-only audit `/home/tim/Work/gtho-dmi-audit/` on OmarchyHomelab (app modules from `9c1a88c`, SELECT-only prod fixture), re-checked by Design with a separate read-only script that imports the same modules (`/tmp/gtho-design-dmi/v3.mjs` on OmarchyHomelab; scratch, not in the repo).

## 1. Symptom (event `38cb666e`, Down East Beef and Lamb, Apr 21 15:10 → May 6 14:30, five paddocks F-1…F-5)

| Surface | Shows | Should be (Ch0 / Ch1, §6) |
|---|---|---|
| F-1 past block on the rotation calendar, past event sheet ("This paddock only (1 of 5 paddocks)"), Locations DMI column | **12,015 lb** (5,449.85 kg) pasture DMI | **≈ 6,057 lb** (2,747.6 kg) / **≈ 6,262 lb** (2,840.6 kg) |
| F-4 past block (window-scoped) | 3,038 lb (1,378.1 kg) | **1,538 lb** (697.6 kg) either way |
| Sum of the five paddocks | 22,996 lb (10,430.9 kg) | **11,808 lb** (5,356.0 kg) / **≈ 12,306 lb** (≈ 5,581.8 kg) |
| Stored feed summed over the five window-scoped calls | 995 lb (451.3 kg) | **825 lb (374.18 kg)** — the measured hay, once |
| "Event" stored feed on each window (`eventStoredFeedDmiKg`) | 374 / 162 / 75 / 262 / 237 kg (differs per window) | **374.18 kg** on every window |

F-1 is overstated about **2×** and on its own shows about the whole event's pasture DMI (≈ 102% of the Ch0 total, ≈ 98% of the Ch1 total).

**Correction to the request's numbers.** Build's "true total ≈ 5,628 kg / 12,407 lb" used the full open day (demand 6,002 kg). The app counts the open day **from the open time** (the first hay span starts at the 15:10 open anchor, Al1), so the open day is 158.4 kg, not 430.3 kg. Build's "F-4 event-wide 1,423 kg" came from prorating the **same overlapping spans** without window scoping, so it double-counts too; the correct event-wide slice is 697.6 kg. The acceptance numbers in §7 are the corrected ones.

## 2. Root cause (confirmed, with refs on `9c1a88c`)

1. **Hay spans are per pool, and pools have different anchors.** `computeF1HaySpans` (`src/calcs/f1-close-allocation.js:93-229`) builds one span list per pool (location × feed type). Each pool starts at the **virtual opening anchor** (event open, carryover 0 if none) and steps to the next feed check **that has an item for that pool** (`remainingAtCheck`, 149-164; anchors 187-222).
2. **The F-3 pool spans almost the whole event.** The F-3 bale was delivered May 3 19:40, and the first check with an F-3 item is May 4 10:52. So the F-3 pool's first span is **Apr 21 15:10 → May 4 10:52** (24.95 kg). It overlaps every F-1 pool span from Apr 21 to May 4 (F-1 has 10 spans from its checks).
3. **`mergePoolSpans` (231-248) merges only identical spans** (`startStamp|endStamp`). Overlapping, non-identical spans stay separate `eventSpans`.
4. **Every consumer loops `eventSpans` and adds demand − hay per span.** `computeLocationMetrics` (`src/features/events/rotation-calendar/location-metrics.js:802-826`) calls `prorateSpanHayByDemand` once per span; each call counts **all** grazing demand inside that span and subtracts only **that span's** hay. Where two spans overlap, the demand is counted twice and the hay once.

Pool hay itself is not duplicated: the 11 merged spans sum to 374.18 kg. The bug is demand, counted once per overlapping span.

**Same bug, other places that loop `eventSpans`:**
- `al1EventDayAllocation` (`f1-close-allocation.js:426-460`): `pastureDmiKg` for a date is summed over every span covering it → the DMI-8 **Actual** bars (`src/calcs/feed-forage.js:855-880, 999-1012`) overstate pasture on overlap days and drain the cascade's pasture bucket too fast (1066-1075). `storedDmiKg` is correct.
- `computeEventDmiActual` (`src/calcs/event-dmi-actual.js:130-164`, Home event card, OI-0280): `need`, `pasture` **and `days`** are summed per span, so overlapping spans inside the last-two-checks window double the target and the day count.

## 3. Related items (all confirmed)

- **(a) The close day is dropped.** `openPaddockWindowsOnDate` needs `dateClosed > date` (`src/calcs/location-type.js:10-15`; the request said `location-type.js`, it is under `src/calcs/`), and `groupPresentOnDate` drops `dateLeft <= date` (`location-metrics.js:162-169`). May 6 (closed 14:30) has demand 0 and no open grazing window, so it adds nothing. Side effect: the last hay span (May 5 11:53 → May 6 14:30) puts its hay only on May 5. (0 kg here; not 0 on other events.) The open day, by contrast, counts from 15:10 because the first span starts at the open anchor. The **no-hay path** (`addDemandOnly`, 742-756) counts the open day as a **full day**, which is inconsistent with the hay path.
- **(b) Window scoping re-slices hay.** `computePaddockWindowMetrics` → `runWindowMetrics` (`past-window.js:240-275`) calls `computeLocationMetrics` with the window's own `windowStart/windowEnd` and `onlyPaddockWindowId`. `metricDates` then holds only that window's dates (719), and `prorateSpanHayByDemand` spreads a span's whole hay over the in-window days. So a window gets more than its share of any span that crosses its edges. **The same thing happens at the Locations metric range edges** (a range that cuts through an event), not only for windows.
- **(c) Stored feed 451 vs 374 kg** is (b): 198.19 + 80.15 + 20.35 + 86.66 + 65.97 = 451.32 kg, because each window call re-spreads full span hay over its own days.
- **(d)** Four animals have no class and use the 2.5% default (`dmiBasisNote` "8 head at default 2.5% (no class)"). FYI only; not changed.
- **Inert rows.** The 0-head inverted group window (`7733d0f0`, left 2025-08-30) and the three zero-length Apr 29 windows change nothing; all four audit variants give 10,430.86 kg. They stay as they are.

Also checked against the locked rules:
- **F1 / OI-0258 Pd1 / Sp-f** say pasture per span = window demand in the span − that window's hay share, floored (L1). With one pool, hay is spread in proportion to demand, so every day in a span has the same hay:need ratio, and the per-span floor equals a per-day floor. The overlap case (several pools with different anchors) was not covered by OI-0258.
- **Tim's implied-pasture rule** (11-18 / #515; CALC §4.13 MAP-1): per day, per group, `max(0, need(d) − hay eaten(d))`; hay over need reported separately, not netted across days or groups. Today's code floors per span per window, and `eventHayOverNeedKg` is per span (`location-metrics.js:817`). The fix below floors per day.
- **MAP-1 §4.13** depends on `countedDays` from `computeLocationMetrics` (862-871, a set of dates, so not double-counted). Ch1 would add the close day to `countedDays` for windows open at the close (§6).

## 4. Fix rules (Design recs; apply the locked rules)

**R1 — One allocation per event, used by every surface.** Add one memoised function in `f1-close-allocation.js` (name is Build's choice, e.g. `eventDmiAllocation(eventId, ctx)`) that returns, for the event's full date range (open → close, or end of today for an open event):
- per local day `d`: `need`, `hay`, `pasture`, `hayOverNeed`, `kind` (measured / none / unknown + `pendingCheck`, as `f1MeasuredHayOnEventDay` today);
- per day per paddock window: `need`, `hay`, `pasture`;
- the elementary slices (R2), so OI-0280 can cut its window inside a day;
- event totals: `storedFeedDmiKg` (= measured hay), `hayOverNeedKg`.

`computeLocationMetrics`, `computePaddockWindowMetrics`, `al1EventDayAllocation` (DMI-8 bars and `stored-feed-plan.js`), `computeEventDmiActual` and `map-heat.js` (via `computeLocationMetrics`) **read** it. None of them call `prorateSpanHayByDemand` per span any more. Keep `prorateSpanHayByDemand` only as an internal helper if it is still useful.

**R2 — Sweep-line, no overlaps (Sp-f per pool, summed per day).**
1. Cut the event timeline at every pool anchor, the open and close instants, and local midnights. This gives non-overlapping slices.
2. Slice need = that day's demand × (slice hours ÷ day hours), on grazing days (Mx-a).
3. Each pool span's hay is spread over the slices inside that span **by slice need** (Sp-f, per pool). A slice's hay = the sum over pools.
4. Per day: `need(d)`, `hay(d)` = sums of that day's slices. **`pasture(d) = max(0, need(d) − hay(d))`; `hayOverNeed(d) = max(0, hay(d) − need(d))`**, reported separately and never netted across days. Hay goes to groups in proportion to need, so this equals the per-group floor in Tim's rule; no separate per-group pass is needed.
5. Per paddock window on day `d`: pasture and hay × `acreShareAmong(grazing on d, …)` (unchanged area share; `f1-close-allocation.js:463-471`).
6. Unchanged rules: Mx-a (on mixed days hay stays with the grazing windows); Mt1 (no_pasture-only days: pasture 0, all stored); the `span-fallback` event-chart option (OI-0260) for no_pasture-only days, now applied per pool span; Cv1 carryover; OI-0285 / OI-0285 B unknown and pendingCheck day rules (a day overlapping an unknown pool span stays unknown for the column and is left out, not 0).

**R3 — Pool start.** When a pool's opening carryover is a known 0 (Al1 "zero if none"), its first span starts at its **first non-synthetic intake** (delivery) instead of the event open. It held nothing before then, so it can't have been eaten earlier. If the opening is unknown, or carryover is above 0, keep the open anchor. The totals don't change, but hay moves to the days it was actually fed: here the F-3 bale's 24.95 kg moves from Apr 21–May 4 onto May 3 19:40 → May 4 10:52, and F-4 goes from 694.0 to 697.6 kg.

**R4 — Allocate event-wide, then slice.** Every caller with a narrower window (`onlyPaddockWindowId`, a Locations / calendar / Home / MAP-1 date range) takes the days or slices it needs **from the event-wide allocation**. It never re-spreads span hay over its own dates. A window's figure = the sum of its own per-day window shares, on days inside its span. `eventStoredFeedDmiKg` and `eventHayOverNeedKg` are event-wide constants.

**R5 — Open day partial on every path.** The open day counts from the open instant (event open / first window open, as `deriveEventStartTime`) on **both** the hay and no-hay paths. Today only the hay path does this (via the open anchor); `addDemandOnly` counts the full day. This matches DMI-8 Step 0b (OI-0238, Tim-confirmed presence open) and OI-0280.

**R6 — Close day** follows Tim's **Ch** answer (§6). Mid-event sub-move days stay day-granular, as today (a window closing at 08:30 on Apr 28 is not open that day). That is out of scope here.

## 5. Consumers that will shift

| Consumer | File | Change |
|---|---|---|
| Rotation calendar past block (paddock window label) | `calendar-grid.js:1832-1840` → `past-window.js:240` | F-1 12,015 → ≈ 6,057 lb; all multi-pool events go down |
| Past event detail sheet | `past-event-detail-sheet.js:80` (+ Sx display, line 413) | Same as the past block |
| Locations DMI / DMI per ac / Pasture % columns | `location-metrics.js` `buildLocationMetricRows` (946) | Go down on multi-pool events; window or range edges stop re-spreading hay |
| Calendar Period totals strip | `calendar-grid.js:448/540/544` → `aggregatePeriodTotals` | Pasture DMI total goes down; stored feed total equals measured hay |
| Home Pasture DMI tile + pasture % | `dashboard/home-dmi.js:139-146, 189` | Goes down on farms with multi-pool events |
| **MAP-1 pasture heat map** + bale-grazing top-10 rank | `calcs/map-heat.js:133-140` | Pasture DM/ac goes down for affected paddocks, so bins and the top-10 order can change; `countedDays` unchanged under Ch0, +1 close day under Ch1 |
| DMI-8 event chart "Actual" bars + cascade remaining | `feed-forage.js:855-880, 999-1012, 1066-1075` | Pasture bars on overlap days go down; stored bars unchanged (except R3 moves hay to its true days) |
| Home event card target vs hay eaten (OI-0280) | `event-dmi-actual.js` → `dashboard/index.js:1536` | Target and day count stop doubling on overlapping spans; amber state may change |
| Stored-feed budget "eaten" (OI-0281) | `stored-feed-plan.js:157` (`storedDmiKg` only) | Totals unchanged; R3 / Ch can move eaten between days (and so between months at a boundary) |
| #533 MAP-2 bale-grazed days and hay/ac (not merged) | #533 branch | Must read the new allocation (rebase after this lands) |

**Not affected:** the dashboard **DMI run rate** and FED-6 / DMI-9 (`feed-run-rate.js` uses `poolDailyObservation`, not F1); the feed budget **need** and forecast (`stored-forage-forecast.js` / `needOnDate` use `groupWindowsDailyDmiKg`); Home Total DMI (`homeTotalDmiKg`). DMI-9's herd implied pasture and the Locations sum may differ slightly (DMI-9 keeps its own day set); that is not changed here.

## 6. Tim's choices

### Ch — close-day hours

| Code | Plain label | Effect on this event |
|---|---|---|
| **Ch0** | Leave the close day out (today) | Total 11,808 lb; F-1 ≈ 6,057 lb. Hay in the last span counts only up to the day before the close. |
| **Ch1** (rec) | Count the close day up to the close time (event time out, else the last group's time left or the paddock's time closed; an untimed close counts 0 hours) | Total ≈ 12,306 lb; F-1 ≈ 6,262 lb. Paddocks open at the close get that day's hours and +1 counted day (MAP-1). |

**Rec Ch1:** it matches how the open day already counts from its open time (R5), the DMI-8 chart's last-day fraction (OI-0238 Step 0b) and the Home event card (OI-0280, which already keeps last-day windows). It also spreads the last span's hay over the close day instead of putting it all on the day before. FED-6 / DMI-9's "close day excluded" feed run-rate convention is a separate hay calc and stays as it is.

### Sx — show the event total beside a paddock's share

| Code | Plain label |
|---|---|
| **Sx0** (rec) | On multi-paddock events, the past event sheet shows both: "This paddock: 6,057 lb · Event total: 11,808 lb (5 paddocks)". The calendar past block and the Locations column keep this paddock only. |
| **Sx1** | This paddock only everywhere, with a clearer label ("F-1's share — 1 of 5 paddocks"); no event total. |
| **Sx2** | Both figures on the sheet **and** the calendar past block. |

**Rec Sx0:** the sheet has room and is where the "1 of 5" question comes up; the past block is too tight for two numbers. Single-paddock events show one number, as today.

## 7. Acceptance tests

Fixture: event `38cb666e` (Build's SELECT-only `fixture.json`; prod-derived, kept out of the repo unless anonymised) or a synthetic copy with the same shape: 5 windows, 2 pools, the F-3 delivery May 3 19:40, first F-3 check May 4 10:52. Tolerance ±0.5 kg / ±1 lb.

1. **Paddocks sum to the event total.** Σ five paddock pasture = event pasture = 5,356.0 kg (11,808 lb) under Ch0, or the exact close-day figure under Ch1 (≈ 5,581.8 kg / ≈ 12,306 lb; Design's check used May 5 demand for May 6, so Build computes the exact value).
2. **F-1 about its area share:** 2,747.6 kg (6,057 lb) Ch0 / ≈ 2,840.6 kg Ch1, never ≈ the event total.
3. **F-4 = its event-wide slice:** the window-scoped call (`computePaddockWindowMetrics`) and the event-wide allocation both give 697.6 kg (1,538 lb), under Ch0 and Ch1.
4. **Stored feed = 374.18 kg** (825 lb): event total; the sum of the five window-scoped `storedFeedDmiKg` (F-1 195.36, F-4 31.58, F-5 9.01, F-2 76.78, F-3 61.46); and `eventStoredFeedDmiKg` on every window. `hayOverNeed` = 0.
5. **Two overlapping pools don't double-count demand (synthetic):** one paddock, demand 100 kg/day for 4 days. Pool A has checks every day (hay 10 kg/day). Pool B is opened at the event open with carryover 0, delivered on day 3, read on day 4 (20 kg). Pasture = 400 − 60 = 340 kg (today ≈ 740: 360 from the A spans + 380 from the overlapping B span). Each day's pasture = max(0, 100 − hay(d)), with B's hay on days 3–4 only (R3).
6. **Per-day floor, no netting:** synthetic two-pool day where hay(d) > need(d) on one day and < need on the next. That day's pasture is 0 and its hay over need is reported; the next day's pasture is not reduced by that excess.
7. **Range edge / window edge (R4):** a Locations range that ends mid-span returns the event-wide allocation's in-range days (in-range pasture + out-of-range pasture = the full value; stored feed is not re-spread).
8. **Single-pool regression:** an event with one pool and no window or range edge gives the same numbers as today, apart from the Ch close day and the R5 open day on the no-hay path.
9. **R5 open day:** a no-hay event opened at 15:10 counts (24 − 15h10m)/24 of the open day's need.
10. **Ch:** under Ch1, a window open at the close gets the close day's hours (to 14:30 here) and `countedDays` +1; under Ch0, nothing changes from today.
11. **DMI-8 and Home card:** on this event, the DMI-8 Actual pasture bars for May 3–4 equal the allocation's `pasture(d)`, and OI-0280's need / days for the last-two-checks window are counted once.
12. **Unknown / pending rules unchanged:** OI-0285 (closed event, never measured pool → unknown day, column partial) and OI-0285 B (open event, no check since delivery → hay 0 estimate + "Feed check needed") tests still pass.

## 8. Schema

**No migration.** Compute-on-read only: no new columns, tables, RLS or stored values. CP-55 / CP-56 impact: none.

## 9. For Build

- Land after the due-date calc fix (B), before #533 A+B; #533's MAP-2 then reads the new allocation.
- Memoise the allocation per pass (`passMemo` keyed like `hayArgsKey` + demand inputs + paddock windows); the Locations list calls it for every row.
- Keep `f1MeasuredHayOnEventDay` for the day **kind**; take amounts from R2 only.
- Don't change the inert 0-head / zero-length group rows, and don't change class defaults (d).
- Ch / Sx wait on Tim; R1–R6 do not. Build can start on R1–R5 with Ch as a flag that defaults to Ch0 until the answer comes.
