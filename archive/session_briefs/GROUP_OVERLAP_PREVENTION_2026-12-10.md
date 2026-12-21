# Group overlap prevention: close a group's prior window when it starts somewhere new, and count one window per group per instant in every NPK loop (OI-0308)

**Date:** 2026-12-10 | **Author:** GTHO Design | **OI:** **OI-0308** (new). Builds on **OI-0305 B** (duplicate group windows inside one event), **OI-0066** (move wizard closes the source group windows), **OI-0233 (c)** (non-blocking "two places" warning) and **OI-0226 / WINDOW_INTEGRITY** (window integrity rules).
**Status:** **SHIPPED in PR #729 at `4d65973a` on 2026-12-13** (merged 7:45 AM ET, live stamp `b2026-12-13.1254-4d65973`; Design CHANGES 4478, PASS 4480; no migration). Was **SPEC'D, NOT YET SLOTTED.** Docs only. No SQL, no migration, no schema release. Orchestrator slots it; Build does not start before the slot call. The prod data fix below is **already done** (Tim card t2155s8619).
**Authority:** Tim **t2144u** ("Should we actually fix the overlaps? End the prior event when the new one starts?"), **t2146u** ("remove the duplicate groups from the events and correct the end date so that the same groups are not two places at once"), and card **t2155s8619** (12:24 PM ET Dec 10): "Yes, back up and apply the 4 duplicate deletes and the 3 overlap trims"; "Leave the Corral Bull Group as is"; "Not sure, leave the same-day pairs as they are".

---

## 1. What happened on Down East Beef and Lamb (example data)

A read-only sweep of every pair of group windows for the same group in different events found overlaps from older, hand-entered and v1-migrated history:

- **4 exact duplicate group windows** (same event, same group, same dates, same head count): `2fc46038` G-3 Cow-Calf Herd Mar 4–9 (2 rows), `440435d1` Cow-Calf Herd Jul 27 (2 rows), `eeb2febe` Sheep Nov 6 (3 identical rows).
- **3 events whose end ran past the next event's start for the same group:** `e00165ae` (Cow-Calf Herd, G-2, closed Mar 20, the next event `8f15a4ab` started Mar 19), `0d28b5ff` (B-3, closed May 14, Corral started May 13 02:30), `fe626576` (G-5, closed May 9 10:30, K-5 started May 8 10:30).
- Left alone on purpose: the Corral **Bull Group** (head 3 in Corral vs head 1 on D, a real head-count difference, Tim: "Leave the Corral Bull Group as is"); **same-start pairs** (Culls and Shenk Cows Mar 19–26, Shenk Culls Apr 7–8) and same-day move handoffs (Tim: "leave the same-day pairs as they are"); the Sheep rows `683b54c6` / `e0138c0b` (not exact duplicates); the Dairy demo farm.

The app does **not** block any of this today: the move and place wizards close the **source** event's group windows (and the event and paddock window when the last group leaves, OI-0066), but a group that starts somewhere new while its window in another event is still open only gets the non-blocking "This group would be in two places from X to Y." warning (OI-0233 (c)). Demand/DMI counts a group once per day across events (`farmDemandWindowsOn`, `window-helpers.js` ~286); the NPK loops do not, so an overlap double counts manure NPK and the paddock-over-dates stored-feed column.

## 2. Data fix applied 2026-12-10 (record)

- **Card:** t2155s8619 (Tim, 12:24 PM ET). **Backup first:** `gtho-v2-prod-2026-12-10-pre-overlap-fix`, taken 12:33 PM ET, verified: 97 tables, 15,450 rows, per-table row counts and checksums equal to prod, restored into a disposable PGlite with **0 mismatches**. Targeted before-image (19 rows) and the executed SQL are kept beside it on OmarchyHomelab (`/home/tim/Work/design-scratch/overlap-fix/`).
- **Applied 12:35 PM ET**, one all-or-nothing block (every statement keyed by id and guarded by its old value, row counts asserted):

| Part | Table | Row | Change |
|---|---|---|---|
| A | `event_group_windows` | `ede23237` (event 2fc46038, Cow-Calf Herd Mar 4–9), `ccd9df1d` (440435d1, Jul 27), `bd8ff0e2` and `50ea2237` (eeb2febe, Sheep Nov 6) | **deleted** (4 rows); twins `1a63b941`, `e4283e46`, `6df40c4e` kept |
| B1 | `event_group_windows` `d9935f6a`, `events` `e00165ae`, `event_paddock_windows` `58d55d8a` (G-2), `event_feed_checks` `4581852a` (the #453 leftover-0 close reading moves with the close) | | end **Mar 20 → Mar 19** |
| B3 | `event_group_windows` `75faeecb`, `9e3f2e80`, `events` `0d28b5ff`, `event_paddock_windows` `aa1cf32f` (B-3) | | end **May 14 (no time) → May 13 02:30** |
| B4 | `event_group_windows` `577827fa`, `2482ffac`, `b891eeaa`, `f54e8d95`, `events` `fe626576`, `event_paddock_windows` `300dcbe4` (G-5) | | end **May 9 → May 8** (time 10:30 unchanged) |

  The 14 updated rows (7 group windows, 3 events, 3 paddock windows, 1 feed check) also got `updated_at = now()` (no trigger bumps it, and incremental pulls read `updated_at > since`, so other devices pick the change up). Nothing else was touched: the same-start pairs, B2 (Corral Bull Group `9bbf1324`), the Sheep rows and the Dairy demo are unchanged.
- **Restore** (if ever wanted): the before-image JSON holds every old value and `updated_at`; re-insert the 4 deleted rows with `jsonb_populate_record`, then revert the dates.
- **Device note:** a phone or laptop that already holds the 4 deleted rows keeps them until it does a full Resync. Do not edit those four rows from an old device before it resyncs.

### 2.1 Before and after (offline run of the app's own calcs on a prod export, 12:36 PM ET; predictions from the earlier change list all held)

| View | Before | After |
|---|---|---|
| Locations G-3, Mar 4–9, NPK lb | 195.8 | **97.9** |
| Locations F-1, Jul 18–27 | 97.4 | **95.7** |

Note (2026-12-10 1:10 PM ET, #707 review): with OI-0305 B code (one window per group per event-day), F-1 reads **94.0** (the remaining same-day pair for group bc5f02fd on Jul 27 counts once) and Corral year 427.7 → **425.7** (group c1ba308e, Dec 1, 3 windows count once). Both are correct under §3.4. These are pre-E (untimed close 0 h) figures; E (noon default) moves untimed close/open days again, and the #707 PR body carries the final figures.
| Locations G-2, Mar 9–20 | 220.1 | **200.9** |
| Locations G-2, Mar 19–26: NPK / stored feed | 50.8 / 3,474.7 lb | **31.7 / 1,649.9 lb** |
| G-2 full year (Jan 1 – Dec 10): NPK / MAP-3 bale NPK / stored feed | 568.9 / 242.7 / 29,305.5 | **549.8 / 223.5** / 29,305.5 |
| Locations B-3, May 5–14 | 37.1 | **33.2** |
| Locations G-5, May 6–9 | 88.7 | **59.0** |
| Corral, Mar 19–27 (control) | 293.4 | **293.4** (unchanged) |
| K-5, D, E-1, Corral May 13 – Jul 6 (controls) | unchanged | unchanged |

## 3. The prevention spec (OI-0308)

### 3.1 (a) Offer to close the prior window when a group starts somewhere new

When the move wizard or the place wizard puts a group into a new event at a start date/time and that group still has an **open window elsewhere** (a window in another event with no left date, or whose left date/time is after the new start):

- Show a clear line in the same step: **"{Group} is still in {location} (since {date}). End that stay when it starts here?"** with a checkbox / toggle, **default ON**. It is an offer, **not a hard block**: Tim can turn it off and keep the overlap (a real split herd, or a record he wants to enter later) and the existing non-blocking OI-0233 (c) warning still shows.
- ON: on save, close **only that group's** window in the other event at the new start (same date and time, the same close semantics as a normal move: leave day excluded, untimed close = start day). Other groups in that event are untouched.
- The **source event** and its paddock windows close only when **its last group leaves** (the OI-0066 rule). The closing check/reading rules (#453, `window-close-rules.js`) apply as for a move.
- **Strip grazing inside one event is unaffected** (many paddock windows, one event: no group window changes).
- Same-start pairs and same-day handoffs (same date, close at the other's open) are not overlaps and show no offer.
- Size S–M. Copy: Design writes the final strings with the PR; Tim sees no new card.

### 3.2 (b) One window per group per instant in every NPK loop

`farmDemandWindowsOn` already counts a group **once per day across events** (latest-joined wins: `dateJoined`, then `timeJoined`, then `createdAt`, then `id`). Extend that rule to the NPK loops that still sum every window:

- **Locations** `location-metrics.js` ~963–1008 (the group-window loop behind manure NPK, AUD and the stored-feed column).
- **`computeEventNpkToDate`** in `event-npk.js` (event-level NPK on the past-event sheet; this one is per event, so it only needs the **cross-event** clip, the within-event duplicate is OI-0305 B).
- **MAP-3** `computeBaleNpk` in `bale-npk.js`.

Use one exported helper next to `farmDemandWindowsOn` (OI-0305 §3.4 proposes `dedupeGroupWindowsForEventDay`); do not copy the rule into each loop. **Relationship to OI-0305 B:** B dedupes duplicates **within one event** only. OI-0308 (b) is the **cross-event** extension and should land after B in the same helper, with the same tests extended (two events, same group, overlapping days: counted once; strip grazing and different groups unaffected; leave day excluded; untimed close).

### 3.3 Acceptance

1. Move wizard: group A in event X (open) moves to a new event Y at 2026-04-01 08:00. The offer shows, default ON; on save A's window in X ends 2026-04-01 08:00, X closes only if A was its last group.
2. Same as 1 with the toggle OFF: both windows stay open; the OI-0233 (c) warning is the only message.
3. Place wizard, same rule.
4. Strip grazing: moving a strip inside one event shows no offer and changes no group window.
5. Locations/event NPK/MAP-3: a fixture with the **pre-fix Down East shape** (Cow-Calf Herd in G-2 Mar 9–20 and in K/J3 Mar 19–26) returns the same NPK as the fixed data would (G-2 Mar 19–26 stored feed 1,649.9 lb, G-2 full year NPK 549.8 lb on the 2026-12-10 export) once the helper is in; with the data already fixed the numbers do not move.
6. No change to demand/DMI numbers (already deduped).

### 3.4 Out of scope

Rewriting history on other farms, the Corral Bull Group head-count difference, same-day pairs, the untimed-close hours difference between Locations and `event-npk` (already tracked in OI-0305 §3.3), and any DB constraint. A DB guard for overlaps is not proposed: real overlaps happen (a group split across two paddocks for a day), so the app offers and warns instead of blocking.

## 4. Docs touched

OPEN_ITEMS (OI-0308), PROJECT_CHANGELOG, and the Down East acceptance numbers in `PAST_EVENT_NPK_PADDOCK_SHARE_2026-12-10.md` and `OI-0297_P2_P4_CONSOLIDATED_2026-12-10.md` (marked "after overlap fix 2026-12-10").

**Shipped in #729 (4d65973a, Dec 13) — deviation rulings that shipped:**
- When a trimmed stay was the other event's last group, the trim also moves that event's date out and time out and trims its paddock windows open past the new start (as in the Dec 10 data fix). Its existing close reading is re-dated to the new start with its values kept; a new close reading is written only when the event has none. The path shows no toast.
- Prior stays whose event is deleted are skipped, and so are those flagged `archived`, `archivedAt` or `deletedAt`. Events have no archive column today, so that flag check is defensive.
- The past block and past-event sheet run Locations metrics scoped to one event, with the full event list in `linkEvents`. The cross-event clip now reads `linkEvents` first, so past blocks get the same clip as Locations and event NPK.
- Stored-feed parity with the fixed data holds on the fixed data only (G-2 Mar 19–26 stored feed is 2,685.6 lb on the pre-fix data, 1,649.9 lb fixed). On the pre-fix data B-3 May 5–14 keeps a residual: 34.8 lb / 1,214.5 DMI against 33.2 / 1,155.2 fixed.
- The Corral Bull Group overlap now counts once (Corral Mar 19–27 276.4 → 267.8, full year 407.3 → 398.8). A genuinely split group with different head counts is **OI-0321**; the stored-feed test gap on the past-block path is **OI-0322**.
