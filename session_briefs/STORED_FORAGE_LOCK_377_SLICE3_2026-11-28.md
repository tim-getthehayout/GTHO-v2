# #377 slice 3 — Lock the plan and opening on-hand (migration 055)

**Status:** **PROPOSED**, Design, 2026-11-28, base `origin/main` `9650bac`. **Lk1** is already locked by Tim (t1752s6901). Two questions below (Le, Ob) need Tim before Build starts. Writing migration **055** as a file is fine. Applying it needs a verified backup plus Tim's separate yes, and the client schema ceiling stays at 52 until that apply is verified (held-release pattern, as with 052).

**Sources:** [#377 brief](STORED_FORAGE_REST_377_2026-11-28.md) (Lk1, D5, slices 1–2 rulings) · [proposal 2026-11-16](STORED_FORAGE_BUDGET_PROPOSAL_2026-11-16.md) F, G, H, M · migration 052 (`stored_feed_plans`, `stored_feed_plan_rows`).

## What slice 3 adds
1. **Lock and re-lock.** "Lock plan" on the plan card freezes the plan lines, the opening on-hand and the budget price. Each lock takes a note. A re-lock keeps the earlier lock as history.
2. **Opening on-hand.** At lock the app reconstructs the stack (lb DM) at the period start. Tim confirms or overrides it, and both figures are kept.
3. **Budgeted on-hand versus actual, with the variance explained.**
   - Budgeted on-hand(d) = opening + received (period start … d) − planned stored DM (period start … d).
   - Actual on-hand(d) = FED-8 on-hand DM.
   - Variance = actual − budgeted, split into **feeding** (planned − fed) and **shrink** (count adjustments, i.e. `batch_adjustments` deltas). Receipts count on both sides as they arrive (Lk1 / H), so receipts never appear as variance.
4. **Budget price (M, decided):** the DM-weighted recorded $/DM of stocked batches at lock, with the $56/bale fallback for round bales (FED-9 rules). It can be edited at lock and is stored with the lock. The budget $ and the variance $ use it.

## Migration 055 sketch (Design; Build writes the file)
- New table `stored_feed_plan_locks`:
  - columns: `id`, `operation_id`, `plan_id` → `stored_feed_plans` ON DELETE CASCADE, `locked_at` timestamptz, `note` text NOT NULL (non-empty);
  - opening on-hand: `opening_reconstructed_kg_dm` numeric (null if unknown), `opening_on_hand_kg_dm` numeric NOT NULL ≥ 0 (the confirmed or overridden value);
  - price: `budget_price_per_kg_dm` numeric (null = unpriced);
  - `rows_snapshot` jsonb (the plan lines at lock, so later edits can't move the target), `superseded_at` timestamptz (null = current lock);
  - `created_at`, `updated_at`.
- At most one current lock per plan: a partial unique index on `(plan_id) WHERE superseded_at IS NULL`.
- Operation-scoped member RLS (045 / 051 / 052 pattern), **plus the parent-operation guard**: a lock's `operation_id` must equal its plan's `operation_id` (the same guard #388 / 053 folds in for plan rows).
- No change to 052 tables. CP-55/CP-56: the backup or export and restore paths include the new table. Build adds it to the CP-56 restore order after `stored_feed_plans`.
- Schema version 53 (or the next free number when 053/054 are still held). Held release: RELEASED stays 52 until the apply is verified. Slot **055** as ruled (053 is #388, 054 is #437).

## Questions for Tim

**Le — what happens when a locked plan needs to change?**
- **Le1 (rec):** a locked plan is read-only. "Change plan" opens the editor. Saving asks for a note and makes a new lock, and the earlier lock is kept in a history list. Savings and variance measure against the current lock.
- Le2: a locked plan can be edited freely. The lock only freezes the opening on-hand and the price, and the target moves with each edit.

**Ob — rebuilding the opening on-hand.** Lk1's wording said "today's remaining + DM **eaten** since − received since + shrink since". The stack actually drops by hay that **left the stack** (fed, FED-10), not by what the animals ate. Hay wasted on the paddock left the stack but wasn't eaten.
- **Ob1 (rec):** rebuild with **fed**: opening = today's on-hand DM + fed since start − received since start + shrink since start (shrink = net downward count adjustments). This matches the physical stack.
- Ob2: keep **eaten** as Lk1 worded it. The opening then comes out low by the paddock waste.

## Design defaults (not asked of Tim)
- The unlocked plan keeps working as it does today: the #436 savings, slice 1 forecast and slice 2 scorecard all show without a lock. A lock adds the budgeted on-hand line and variance, and makes the target fixed.
- If the reconstruction is unknown (any stocked batch with unknown weight or DM, or the J1 gating fails), the lock form needs Tim to type the opening on-hand, and the reconstructed value is stored as null.
- Received = live batch `purchase_date` within the period × the starting quantity's DM. Returned-feed batches (FA-26) are not receipts.
- Locking is allowed only on a plan whose period hasn't ended.
- The variance shows on the plan card under the scorecard and in the Reports "Stored feed" tab. There's no Home tile change and no streaks.

## Acceptance sketch
- Lock with a note: the card shows "Locked <date> · note", and the lines are read-only (Le1). Re-lock keeps two locks, and only the newest is current.
- Opening rebuilt at 150,000 lb DM; Tim overrides it to 140,000. Both are stored, and budgeted on-hand uses 140,000.
- A receipt of 20,000 lb DM mid-season raises budgeted and actual alike, with no variance.
- A count adjustment of −3,000 lb DM shows as −3,000 shrink in the variance.
- Unknown DM on a stocked batch: the lock form requires a typed opening.
- RLS: another operation's member can't read or write a lock, and a lock whose operation doesn't match its plan's is rejected.
- Metric and imperial both work. The release gate stays at 52 until the 055 apply is verified.
