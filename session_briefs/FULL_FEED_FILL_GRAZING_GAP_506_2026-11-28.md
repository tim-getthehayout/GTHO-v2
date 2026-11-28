# #506 — Fill from full feed and the grazing gap

**Status:** **LOCKED** by Tim, 2026-11-28 12:12 PM ET, on Orchestrator card **t1767s6975**: **FF1 + GT1 (decimal days)**. The request is t1764u. Design · base `origin/main` `9650bac`. No migration. Refs #377 (FED-8..14).

## FF1 — "Fill from full feed" in Edit plan
- The button sits next to Pf1 "Fill from last season". For each month of the draft's current period it proposes a **100% of herd need** line (stored as `planned_pct`), so the amount follows the herd as it changes. It replaces the draft's lines and says so. Cancel discards, and nothing saves until Save (same as Pf1).
- **Required amounts in the unit of the feed on hand (Tim):** each month row shows its planned stored DM as:
  - lb DM/day (kg in metric);
  - ≈ units per day of the **main included batch**, e.g. "≈ 3.4 bales/day", in the batch's own unit (bales, or lb/kg as-fed for weighed feed);
  - the month total, e.g. "≈ 102 bales".
- Units come from the main included batch: the live batch with `remaining` > 0 and the most known DM, among batches **included in budgeting** (see the slice 3 batch flag). With no batch the units line is omitted.
- This also shows on manually entered lines, not only after a fill.
- Need = the #436 `needOnDate` herd need (DMI basis D), with today's herd held flat for future months (as FED-8).

## GT1 — grazing gap, in decimal days
For any month whose planned stored DM is below need:
- **grazing share** = 1 − planned stored DM ÷ need, clamped 0–1. On a % line that's 1 − pct/100.
- **grazing time per day** = share × 24 h, **shown in decimal days**: hours ÷ 24, to 2 decimals (7.2 h is 0.30 day per day).
- **grazing days in the month** = share × days in that month (or in the line's span inside the month), to 1 decimal: 0.30 × 30 = 9.0.
- **pasture DM** = need − planned stored DM, in lb DM/day (kg in metric).
- Display line under the month row: **"Grazing 30% · 0.30 day/day · 9.0 grazing days · 1,240 lb DM/day from pasture"**. At 100% (or above), nothing is shown. With need 0 or unknown, nothing is shown.

## Rules
- Compute-on-read, read-only until Save. Register the new calc(s) in the PR notes, and Design writes the spec entries as a docs tip that lands alongside.
- Shared unit helpers; metric and imperial; no streaks; Home tile unchanged.
- If shipped before slice 3's batch flag is applied, "included" means all live batches. The flag filter switches on with the 055 release.

## Acceptance sketch
- Fill on a period Oct–Mar: six 100% lines, each with lb DM/day and ≈ bales/day of the main batch.
- Lower January to 70%: "Grazing 30% · 0.30 day/day · 9.3 grazing days · … lb DM/day from pasture" (31 days).
- Amount line of 800 lb DM/day against need 1,000: grazing 20%, 0.20 day/day, 200 lb DM/day from pasture.
