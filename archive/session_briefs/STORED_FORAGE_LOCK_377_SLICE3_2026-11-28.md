# #377 slice 3 — Lock the plan and opening on-hand (migration 055)

**Status:** **LOCKED** by Tim, 2026-11-28 12:09 PM ET, on Orchestrator card **t1766s6967**: **Le1 + Os1**, plus the **batch budget flag (Bf1)** Tim added on card **t1767s6975** (12:12 PM ET).
- Le1 ("A, with the prior plans values stored … we want to use it for analysis"): every lock keeps a full snapshot.
- Os1 answers Tim's question "isn't starting hay simply what's on hand at the time the plan is made?" Yes. Starting hay is the on-hand count at lock, with no reconstruction, and this replaces Ob.
- Base `origin/main` `9650bac`, and Lk1 (t1752s6901) is as refined here. Writing migration **055** as a file is fine. Applying it needs a verified backup plus Tim's separate yes, and the client schema ceiling stays at 52 until that apply is verified (held-release pattern, as with 052).

**Sources:** [#377 brief](STORED_FORAGE_REST_377_2026-11-28.md) (Lk1, D5, slices 1–2 rulings) · [proposal 2026-11-16](../../session_briefs/STORED_FORAGE_BUDGET_PROPOSAL_2026-11-16.md) F, G, H, M · migration 052 (`stored_feed_plans`, `stored_feed_plan_rows`).

## What slice 3 adds
1. **Lock and re-lock (Le1).**
   - "Lock plan" on the plan card freezes the plan, and each lock takes a note.
   - A locked plan is read-only. "Change plan" opens the editor, and saving asks for a note and makes a new lock.
   - Every earlier lock is kept with a **full snapshot**: period, every plan line, plan notes, starting on-hand and budget price, so past plans can be analyzed.
   - Savings and variance measure against the current lock.
2. **Starting on-hand (Os1).**
   - Starting hay is **what's on hand at the moment of lock**: the FED-8 on-hand DM. Tim confirms it or types an override, and both figures are kept. Nothing is reconstructed.
   - If FED-8 is hidden (stale count, unknown weight or DM, or a mismatch), the lock form shows "Count your hay" and requires a typed figure. The computed value is stored as null.
3. **Budgeted on-hand versus actual, with the variance explained.** The budget runs **from the lock date**. A re-lock restarts the budget from that day's count. The days before a mid-season lock are already covered by the #436 savings and the slice 2 scorecard.
   - Budgeted on-hand(d) = starting on-hand + received (lock date … d) − planned stored DM (day after lock … d).
   - Actual on-hand(d) = FED-8 on-hand DM.
   - Variance = actual − budgeted, split into **feeding** (planned − fed) and **shrink** (count adjustments, i.e. `batch_adjustments` deltas). Receipts count on both sides as they arrive (Lk1 / H), so receipts never appear as variance.
4. **Batch budget flag (Bf1, Tim t1767s6975):** each batch can be marked in or out of budgeting and forecasting. Tim's example: small square alfalfa kept only for holding animals in the corral overnight is left out.
   - Stored on the batch (see 055), default **included**. It's set in the batch edit form, and excluded batches show a small "not budgeted" tag in the Feed list.
   - When a batch is **excluded**, it's left out of:
     - on-hand, units and gating in FED-8 (unknown, mismatch, count date, main batch);
     - the on-hand price in FED-9;
     - fed in FED-10 (its deliveries and returns);
     - last-winter app fed in FED-12;
     - the #506 main batch;
     - the starting on-hand and the receipts in this slice.
   - **Eaten (Al1)** comes from pools with no batch split (FA-26). A pool is left out only when **every** delivery into it came from excluded batches. A mixed pool counts in full, with a "includes some not-budgeted feed" note.
   - Herd need is unchanged.
   - Changing the flag never rewrites a lock's snapshot. A lock records the excluded batch ids in `plan_snapshot`.
5. **Budget price (M, decided):** the DM-weighted recorded $/DM of stocked batches at lock, with the $56/bale fallback for round bales (FED-9 rules). It can be edited at lock and is stored with the lock. The budget $ and the variance $ use it.

## Migration 055 sketch (Design; Build writes the file)
- New table `stored_feed_plan_locks`:
  - columns: `id`, `operation_id`, `plan_id` → `stored_feed_plans` ON DELETE CASCADE, `locked_at` timestamptz, `note` text NOT NULL (non-empty);
  - starting on-hand: `computed_on_hand_kg_dm` numeric (the FED-8 value at lock, null if hidden), `opening_on_hand_kg_dm` numeric NOT NULL ≥ 0 (the confirmed or overridden value), `lock_date` date (the budget start; the farm's local date at lock);
  - price: `budget_price_per_kg_dm` numeric (null = unpriced);
  - `plan_snapshot` jsonb NOT NULL: the full plan at lock (Le1). That's `period_start`, `period_end` and `notes`, plus every `stored_feed_plan_rows` row with `id`, `start_date`, `end_date`, `planned_pct`, `planned_kg_dm_per_day`. Later edits never touch it, and superseded locks are never deleted by the app;
  - `superseded_at` timestamptz (null = current lock);
  - `created_at`, `updated_at`.
- At most one current lock per plan: a partial unique index on `(plan_id) WHERE superseded_at IS NULL`.
- Operation-scoped member RLS (045 / 051 / 052 pattern), **plus the parent-operation guard**: a lock's `operation_id` must equal its plan's `operation_id` (the same guard #388 / 053 folds in for plan rows).
- **Batch flag (Bf1):** `ALTER TABLE public.batches ADD COLUMN include_in_budget boolean NOT NULL DEFAULT true`. Existing rows backfill to true via the default, and existing batch RLS covers it. The entity, the CP-55 export and the CP-56 restore carry the field. A missing field on an old backup restores as true.
- `plan_snapshot` also records `excluded_batch_ids` at lock.
- No change to 052 tables. CP-55/CP-56: the backup or export and restore paths include the new table. Build adds it to the CP-56 restore order after `stored_feed_plans`.
- Schema version 53 (or the next free number when 053/054 are still held). Held release: RELEASED stays 52 until the apply is verified. Slot **055** as ruled (053 is #388, 054 is #437).

## Locked answers (t1766s6967)
- **Le1:** a locked plan is read-only, and a change makes a new lock with a note. Each earlier lock keeps a full plan snapshot for analysis.
- **Os1 (replaces Ob1/Ob2):** starting hay is the on-hand count at lock, confirmed or overridden, with no reconstruction. The budget runs from the lock date.

## Design defaults (not asked of Tim)
- The unlocked plan keeps working as it does today: the #436 savings, slice 1 forecast and slice 2 scorecard all show without a lock. A lock adds the budgeted on-hand line and variance, and makes the target fixed.
- Received = a live batch's `purchase_date` from the lock date onwards × the starting quantity's DM. Returned-feed batches (FA-26) are not receipts.
- Locking is allowed only on a plan whose period hasn't ended.
- The variance shows on the plan card under the scorecard and in the Reports "Stored feed" tab. There's no Home tile change and no streaks.

## Acceptance sketch
- Lock with a note: the card shows "Locked <date> · note", and the lines are read-only (Le1). Re-lock keeps two locks, and only the newest is current.
- On-hand at lock shows 150,000 lb DM; Tim overrides it to 140,000. Both are stored, and budgeted on-hand starts at 140,000 on the lock date.
- Excluded small square alfalfa: on-hand, fed, units and starting on-hand leave it out, and a pool fed only from it drops out of eaten.
- Re-lock after editing a line: the earlier lock's `plan_snapshot` still holds the old lines unchanged.
- A receipt of 20,000 lb DM mid-season raises budgeted and actual alike, with no variance.
- A count adjustment of −3,000 lb DM shows as −3,000 shrink in the variance.
- Unknown DM on a stocked batch: the lock form shows "Count your hay" and requires a typed starting figure.
- RLS: another operation's member can't read or write a lock, and a lock whose operation doesn't match its plan's is rejected.
- Metric and imperial both work. The release gate stays at 52 until the 055 apply is verified.
