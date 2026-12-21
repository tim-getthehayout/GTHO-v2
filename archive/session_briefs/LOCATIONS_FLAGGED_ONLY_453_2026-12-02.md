# #453 — Locations counts hay on 100%-stored paddocks (flagged-only days)

**Date:** 2026-12-02 | **Owner:** GTHO Design | **For:** GTHO Build | **Issue:** #453 (data-fix tracker); **P1 calc fix:** #569
**Status:** **LOCKED** (Design ruling, approved 2026-12-02 ~1:28 PM ET). **P1 #569 LIVE:** PR #578 at `8564bcfd` (2026-12-03). P1 is a calc-only fix of a bug against already-locked rules (OI-0256 Mt1, #541 R2.6, MAP-2, OI-0260). It needs no new product decision and no schema or data change. The #453 data writes (D-A through D-E) still need a verified backup and Tim's explicit yes on a card at apply time.
**Base:** main `ea2b456`. Prod `sxkmultsfsmfcijvsauf` read **SELECT-only** on 2026-12-02 (Build's trace plus Design's follow-up counts).
**Related:** OI-0256 Mt1 (Tim t1118s4384 / t1121u), #541 R2.6 (`PASTURE_DMI_DOUBLE_COUNT_2026-12-02.md`), MAP-2 / MAP-3 (`ANIMALS_FILTER_BALE_GRAZING_532_533_2026-12-01.md`), OI-0260, OI-0285 / Sz, Ch1 (Tim t1864s7438), #451 (history lane, out of scope).

---

## 1. Ruling

Build's SELECT-only Mar–Apr trace (2026-12-02) showed G-2 / G-3 (and Corral) with **0 strip demand, 0 stored DMI and 0 pasture**, so about 22,000 lb DM of delivered hay was not counted against any need. The suspected cause (missing group windows or head counts) is **not** it: windows, heads and weights are present. Both operations match in this window.

**Key answer:** for a 100%-stored (bale-grazed) window, Locations should count the hay eaten as **stored DMI, pasture 0**. The spec already says so:

- **Mt1** (OI-0256, Tim t1118s4384): treat pasture DMI as known 0 and attribute intake to 100% stored feed on that window. Pn1: "Feed attribution still visible in metrics."
- **#541 R2.6:** Mt1 is unchanged — no_pasture-only days are "pasture 0, all stored."
- **MAP-2:** attributes hay on flagged-only days using the F1 / Al1 `span-fallback` option and splits it by effective-area share among the flagged windows (`acreShareAmong`).
- **OI-0260:** the event chart already uses the same span-fallback.

**Bug on current main:** `eventAllocationForMetrics` leaves `noPastureOnlyDayHay` unset (the comment says "Locations leaves it unset (Mx-a)", but Mx-a only governs mixed grazing/flagged days, not all-flagged days). The Locations share loop in `computeLocationMetrics` only sums `day.grazing` windows. A flagged paddock therefore gets pasture 0 (correct) and stored DMI 0 (wrong), and the hay lands nowhere.

**Need is not rewritten as "hay eaten."** Need stays the herd's computed need (head × weight × DMI%), so hay-over-need stays visible (the 11-18 / #515 rule, never netted). Intake on those days is the hay eaten, and pasture is 0. A shortfall is not turned into pasture.

The full finding-by-finding table is on [#453 comment 2521](https://git.sarnford.com/Homelab/GTHO-v2/issues/453#issuecomment-2521). In short: empty close = no reading, never 0; closed-window snapshots, overlapping G-2 events, credited E-1, untimed close = 0 hours (Ch1), archived Sheep history in metrics (OI-0251), and the 131–1,700 lb/day pasture range are **accepted**. History lane stays #451.

---

## 2. Locked rules (P1 and data)

### L1 — Flagged-only days in Locations (P1, #569)

1. Locations uses span-fallback (`noPastureOnlyDayHay = 'span-fallback'`) so a flagged-only event assigns hay to its no_pasture-only days.
2. On a flagged-only day, the location / window share is taken among the flagged windows, the same `acreShareAmong` / effective-area share MAP-2 already uses. Pasture stays 0.
3. An **unknown-hay flagged day** adds nothing to stored or pasture and marks the row partial. It must not add the full need as strip pasture (today's unknown branch would; Mt1 forbids that).
4. Mixed days stay **Mx-a** (hay stays with the grazing windows). The `always` option is out of scope (the OI-0260 open question).
5. One event-wide allocation is shared by all callers (the memo key already includes the option). That was #541's intent.
6. Untimed close day still counts 0 hours (Ch1 unchanged).

**Acceptance tests** (also listed on #569):

- All-flagged event with known hay: Locations stored equals the hay, pasture 0, not partial.
- Invariant: for a paddock whose every day in the window is flagged-only and known, Locations `storedFeedDmiKg` equals MAP-2 `hayDmKg`.
- Two flagged paddocks on the same event split stored hay by effective-area share.
- Unknown-hay flagged day: partial; nothing added to stored or to strip pasture.
- Mixed events are unchanged (Mx-a).
- Period totals strip sums the new stored figures.
- All callers share one allocation (memo key includes `noPastureOnlyDayHay`).
- Untimed close day still counts 0 hours (Ch1 unchanged).

**PR body:** this brief (or the SHA once it lands on main) is the docs link. No schema or data change.

### L2 — Empty close = no reading, never 0

A close check with zero items is "no reading", not remaining 0. Real closes already record explicit zero items (17 per operation on prod). The empty `migrated_from_scalar` and `move_close` shells on G-3 3/9, G-2 3/20 and Corral 3/27 therefore leave hay **unknown** until a real remaining is entered (data fix D-A). Do not teach the calc to treat an empty close as 0.

### L3 — Null snapshots: one-time fill from the batch, not a calc fallback

Rows whose `unit_snapshot` / `weight_per_unit_kg_snapshot` / `dm_pct_snapshot` are null are hard-unknown hay (OI-0285 / Sz), so the strip can show full need as pasture. That display rule stays. The fix is a **one-time data fill** of those snapshots from each row's batch (D-C: 28 rows per operation, 56 total, dated Apr 9–May 14 and Oct 8–Nov 9). Do **not** add a calc fallback that reads the live batch: snapshots exist so later batch edits cannot change history.

---

## 3. Pieces (P0–P4)

| Piece | What | Size | Gate |
|---|---|---|---|
| **P0** | This tip, plus the matching sentences in CALC / UX / DOCS_MAP / OPEN_ITEMS | S | none (docs) |
| **P1** | Locations calc fix (L1), issue **#569**. No schema, no data, no migration. | M (~1 day) | none — Mt1 is already locked. In the build queue. Does not wait for P3. |
| **P2** | Build SELECT-only preview of every data write, both operations (write list and per-row table) | S | none |
| **P3** | Data apply, both operations: **D-A** close readings (Tim's leftover counts, T1); **D-B** delete the exact-duplicate G-3 Cow-Calf group window and the duplicate J3-1 paddock window, and fix the Corral 3/19–3/27 Mixed Calves weight (T2); **D-C** snapshot fill from each row's batch; **D-E** optional E-2/E-3 repair (T3). Duplicate E-5 4/9 and J2 4/13 rows are removed only if Tim confirms a double entry (T4). | S (one session) | **Verified backup and Tim's explicit yes on a card at apply time.** Proposed in one window with the parked bale-graze backfill (T5), separate from the 057/059 backup. |
| **P4** | Re-run the trace and check expected figures (G-3 stored ≈ 1,996 kg DM, pasture 0, once D-A remainings are known) | S | after P1 and P3 |

Until D-A lands, the G and Corral stays correctly show partial rather than a wrong number. Visible effect of P1 for Tim: stored-feed totals rise wherever bale grazing has measured hay.

Questions T1–T5 go through Orchestrator; they are not repeated here in full. A yes to a planning card is not apply approval.

---

## 4. Out of scope

Reopening Mt1, Mx-a, Ch1 or the 11-18 hay-over-need rule; a calc fallback for missing snapshots; treating empty closes as 0; membership backfill for closed-window snapshots; the history lane (#451); mixed-day hay attribution (`always`, the OI-0260 open question).
