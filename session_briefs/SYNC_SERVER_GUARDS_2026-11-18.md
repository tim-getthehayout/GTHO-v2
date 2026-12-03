# Server guards: stale-write refusal (E, OI-0226 PR C) and insert RLS (I, OI-0233)

**Date:** 2026-11-18 | **Owner:** GTHO Design | **For:** GTHO Build | **Status:** **SPEC ONLY (Tim, 2026-11-18 1:35 PM ET, via Orchestrator: "Yes, spec both").** Nothing here is applied. Each part's migration is **file only**; **each prod apply needs Tim's explicit yes plus a verified backup**, asked separately through Orchestrator. *(Revised 2026-12-03: Part I / 057 was applied 2026-12-02 under Tim t1928u/t1929u, Design PASS + merge + one verified backup, **no card**; see I.7.)*
**Base:** original audit on Forgejo `main` `3714d96b`; OI-0230 PR 1 is now merged as PR #82, `d22e004`. Client behaviour re-read at that SHA; historical audit references retain their original base. Prod `sxkmultsfsmfcijvsauf` read **SELECT-only** on 2026-11-18 about 2:30 PM ET (`pg_policies`, `has_table_privilege`, `information_schema`, `pg_proc`, per-table stamp counts).
**Update 2026-12-02 (batch 4, #388):** Part I is re-slotted to migration **057** (held stamp), its counts are refreshed (I.0), and the open Build proposals are now locked: accepted-member INSERT rule, claim-RPC hardening, one `_bak_` table drop, the I.3 acceptance text and the verification SELECTs. See **I.7**. Tim's planning answers t1901s7588 (1:11 PM ET, via Orchestrator): one verified backup, then 057 and #487's 059 in one session; drop the leftover backup table in the same window. **Those are planning answers, not apply approval.**
**Related:** #388 (this Part I), #537 (folded into #388, see I.7), #487 (059, `INDEXES_487_2026-12-02.md`), #437 (058 slot), #536 / 056 (applied), OI-0230 (sync durability; slices E and I), OI-0226 (PR C), OI-0054 (insert vs upsert; why INSERT is `WITH CHECK (true)`), OI-0058 (operation_members RLS recursion), OI-0212 / OI-0216 (044 unit-table RLS, the scoped pattern to copy), OI-0217 (transactional restore), V2_INFRASTRUCTURE §5.1, V2_APP_ARCHITECTURE §5.2.

---

## Part E — Server stale-write refusal on every farm table

### E.0 Reconciliation with OI-0226 PR C (no new OI)

OI-0226 scope (d) already holds "server refuses an update older than the stored `updated_at`; client dead-letters it". OI-0230 slice E said "OI-0226 PR C's DB stale-write refusal, **extended to all farm tables**", plus changed-fields-only updates on the client. This part **is** that refusal. Bookkeeping:
- **DB half:** stays under **OI-0226 PR C**, scope widened from group windows to every table in E.1. The window-vs-event date guard (PR C's other half) is unchanged and still needs its Step 0 audit and Tim's yes on the J3 - 4 rows.
- **Client half:** **OI-0230 slice E** (error handling, edit-on-top stamping, changed-fields-only updates).
- **Suggested PR split (Build may merge them):** **PR C1** = stale-write trigger + its client handling (no Step 0 dependency); **PR C2** = window date guard after the Step 0 audit. Both file-only migrations; each apply is a separate Tim's yes plus backup.
- **Deferred here from PR 1:** the optional conditional update `.lt('updated_at', local)` (brief §4 D7; Build's PR 1 question 3) is **not** built in PR 1 and is **superseded** by this guard: `.lt()` works only on `update` (Resync and durable writes also send `upsert`), and a 0-row answer is ambiguous with B's `zero_rows`. The trigger refuses older writes on every path, upserts included, and closes Resync's read-to-write gap fully.

### E.1 Tables

All **54** non-assistant public tables that have `updated_at` (prod, verified): `ai_bulls`, `amendment_locations`, `amendments`, `animal_bcs_scores`, `animal_breeding_records`, `animal_calving_records`, `animal_classes`, `animal_group_memberships`, `animal_heat_records`, `animal_notes`, `animal_treatments`, `animal_weight_records`, `animals`, `batch_location_balances`, `batch_nutritional_profiles`, `batches`, `dose_units`, `event_feed_checks`, `event_feed_entries`, `event_group_windows`, `event_paddock_windows`, `events`, `farm_settings`, `farms`, `feed_types`, `forage_types`, `groups`, `harvest_event_fields`, `harvest_events`, `historical_animal_basis`, `historical_feedings`, `input_product_categories`, `input_product_units`, `input_products`, `locations`, `manure_batch_transactions`, `manure_batches`, `npk_price_history`, `offline_voice_notes`, `operation_members`, `operations`, `paddock_observations`, `soil_tests`, `spreaders`, `submission_field_states`, `submission_repro_steps`, `submissions`, `survey_draft_entries`, `surveys`, `todos`, `treatment_categories`, `treatment_types`, `user_preferences`, `voice_entry_attempts`.

**Excluded, with reasons:**
- The 16 `assistant_*` tables with `updated_at`: written by the assistant edge functions under their own locks and restore fence (`assistant_restore_write_guard`); not client-synced rows. Build confirms none is written by `CustomSync`; any that is joins the list.
- `app_logs`, `release_notes`, `assistant_restore_fences`: no `updated_at`; logs are write-once.
- **The four farm tables with no `updated_at`** (`event_feed_check_items`, `batch_moves`, `batch_adjustments`, `todo_assignments`): nothing to compare. In code only `batch_adjustments` is ever updated (`src/features/feed/index.js:1577`); the other three are insert/delete only. **Design call: no guard on these four now.** They keep #78's write-order fallback and Resync's "create only, never overwrite" rule (brief §4 D5). Known limit, same family as PR B's N6. Adding `updated_at` to them is a schema + CP-55/CP-56 change; revisit only if slice G/H telemetry shows conflicts there. A blanket "refuse every UPDATE" rule is **not** used: durable writes and dead-letter replays send creates as `upsert`, so a re-sent create would hit `ON CONFLICT DO UPDATE` and be refused (breaks PR 1 A4).

### E.2 The rule (requirements; Build writes the SQL)

1. One shared trigger function, `BEFORE UPDATE` on each table in E.1 (it also fires on the update branch of `INSERT … ON CONFLICT DO UPDATE`, so upserts are covered).
2. **Refuse when `NEW.updated_at < OLD.updated_at`** (strictly older): raise an error with a dedicated SQLSTATE (proposed `GT409`) and message `stale_write`, naming the table. The row is unchanged.
3. **Equal stamps are allowed.** Needed for PR 1 A4 (a re-sent write that already landed), and for CP-56 restore pass 2 on two-pass tables (`backup-import.js` updates self-FK columns without touching `updated_at`). An `UPDATE` that doesn't set `updated_at` keeps `OLD.updated_at` and passes.
4. **Future stamps:** refuse `NEW.updated_at > now() + interval '10 minutes'` on **INSERT and UPDATE** with a second SQLSTATE (proposed `GT410`, message `clock_ahead`). A device whose clock runs fast would otherwise stamp rows in the future and lock every other device out of them. **Locked Q5 (Tim, 2026-11-18 ~3:56 PM ET, via Orchestrator): exactly 10 minutes is allowed; strictly more than 10 minutes is rejected.** This is not permission to change the tolerance.
5. **No server re-stamping.** The trigger never rewrites `updated_at` to `now()`: an offline edit made earlier and synced later must keep its own stamp, or it would beat newer edits and break pull-side last-write-wins (`store.js:612`). (The save-path audit offered "a server-side `updated_at` trigger **or** check"; this spec picks the check.)
6. Ordinary service-role and SQL-editor writes are subject to the same rule; the controlled CP-56 restore exception must preserve original stamps (E.4), not become a general write bypass. Column-limited recovery updates (OI-0230 Phase 3) set `updated_at = now()` (preferred, so devices pull them) or leave it unchanged; both pass.
7. Pre-apply audit (SELECT only, re-run right before apply): rows with `updated_at > now()` = **0 on all 54 tables** and rows with `updated_at < created_at` = **0** (verified 2026-11-18). Any non-zero count stops the apply and comes to Tim.

### E.3 Client handling (OI-0230 slice E; ships and is published **before** the DB apply)

1. **Classify** `GT409` as outcome `stale` (not retryable): no further attempts, **dead-letter at once** with reason `stale_write` (same path as PR 1 B4's `zero_rows`), not marked sent, no pruning, unacked mark kept; red count +1. Auto-drain and manual retry **skip** `stale_write` letters (they can't succeed). Then run a normal pull so the device shows the server's newer row.
2. **Resync** classifies a `stale_write` letter as "skip (server same or newer)" after its read: removed from the letters and kept in the "skipped by Resync" export (`_resync_skipped`), never sent.
3. Classify `GT410` as `clock_ahead`: dead-letter at once, keep the original payload and unacked mark, never count as sent, no auto-drain or blind manual retry. **Proposed user-facing copy (Design spec, not a PR #82 string):** "This device's clock is more than 10 minutes ahead of the server. Fix your clock, then save again." Show it in a persistent error notice in Settings → Sync & Data for this device's `clock_ahead` letters, and in slice G's sync problems sheet when G ships. The existing header stays red and keeps its exact generic count string "Sync failed · {count} pending"; tapping/retrying must also expose the clock notice, not silently re-send. G must not be a prerequisite for seeing the clock notice. A corrected-clock re-save creates a new stamped edit; do not silently restamp or discard the rejected payload. If signed out before a server refusal, PR #82's auth rule still leaves the write queued (not a clock dead letter).
4. **Edit-on-top stamping (closes slow-clock false refusals).** Every update of an existing row stamps `updatedAt = max(now, previous local updatedAt + 1 ms)`. Today `store.update`, `setUnitSystem` and the user-preference save stamp plain wall-clock time (`src/data/store.js:243`, `:312`, `:392`; also on PR 1's head). The write-order clock (`write-order.js:56-60`) orders queue entries (`enqueued_at`) only; it does **not** stamp `updatedAt`. With edit-on-top stamping, an edit made on top of the server's version is always newer than that version even when the device clock is behind; only an edit made on a **stale** copy can be refused, which is the point.
5. **Changed-fields-only updates** (slice E, brief §4 out-of-scope table): an update sends the changed columns plus `updated_at` from a per-edit base copy. With the guard this limits D13 (a stale device whose stamp is newer still wins) to the fields it actually edited.
6. Planned stale-write detail copy: "The server has a newer version" with Export and Discard in Settings / G's sync problems sheet. The header retains its generic red count. Clock notice placement and proposed copy are fixed by E.3.3 for the spec review; neither new message is as-built in PR #82.
7. **Old builds** (no `GT409` handling; minimum build was declined) treat the refusal as a generic error: 5 attempts, dead letter, upsert replay refused again, red indicator. Nothing is overwritten; this is the accepted fail-safe.

### E.4 Restore (CP-56)

**Locked Q4 (Tim, 2026-11-18 ~3:56 PM ET, via Orchestrator):** CP-56 keeps the backup's original `updated_at` timestamps. The stale-write and future-clock guards must neither reject a legitimate restore nor restamp its rows, including pass 2. This does not exempt ordinary saves.

As read at `d22e004`, `src/data/backup-import.js` skips reference and unit tables in its delete pass (`deleteTableRows`, `:183-184`) and restores them by id-conflict `upsert` (`:290`, `:311`); every other table is deleted then inserted. An older backup over newer unit or reference rows would fail an ordinary stale-write trigger. Merely running restore before the guard applies is not a durable solution: restores must keep working after rollout. **Open for Design / Build proposal before PR C approval:** specify an authorized, transaction-scoped restore-only exemption (or a verified ordering/path with equivalent semantics) covering all CP-56 writes, including unit upserts and original future-dated stamps; document it in V2_MIGRATION_PLAN §5.7 and prove authorization / expiry. No mechanism is selected here: a client-set header, column or PostgREST GUC bypass is forbidden. Do not claim a new RPC, delete-unit path or trigger bypass exists. **PR C apply is blocked until this is resolved and round-trip tested.**

### E.5 Rollout, backup, rollback

0. **Locked Q6 (Tim, 2026-11-18 ~3:56 PM ET, via Orchestrator): OI-0233 Part I permissions fix is first, then OI-0226 PR C / Part E stale-save guard.** I's client prerequisite, separately approved apply and verification must finish before E's DB apply. Every migration apply needs Tim's explicit yes plus a verified backup; no blanket approval here.
1. Resolve E.4 restore exemption, then client slice E (E.3) merged and **published**; Tim's devices updated (Settings build stamp checked through Orchestrator).
2. Re-run the E.2.7 audit (SELECT only). Zero, or stop.
3. Backup (pg_dump or the 044-style SQL/JSON table backup) of every E.1 table. Tim's explicit yes via Orchestrator.
4. Apply the migration; verify the trigger exists on all 54 tables (`information_schema.triggers`); smoke test: Tim saves one animal note; one deliberately stale update from a test client is refused with `GT409`.
5. **Rollback:** drop the 54 triggers and the function (the migration file carries the down script in a comment). No data changes, so rollback is lossless. The client keeps working without the guard (E.3 handling is simply never triggered).

### E.6 Acceptance tests

DB (PGlite harness, migration applied):
1. Update with an older `updated_at` → `GT409`, row unchanged. Equal → allowed. Newer → allowed.
2. `INSERT … ON CONFLICT DO UPDATE` with an older stamp → `GT409`.
3. Insert or update with `updated_at` 11 minutes ahead → `GT410`; 9 minutes and exactly 10 minutes ahead → allowed (freeze server time for the boundary test).
4. An update that does not set `updated_at` (two-pass restore shape) → allowed.
5. Catalog test: the trigger is on exactly the E.1 tables; none on the four no-`updated_at` tables.
6. CP-56 round trip after guard rollout, including an older backup over newer unit rows and original future-dated stamps (E.4): original `updated_at` preserved in every pass, no refusal, no restamping; ordinary saves cannot use the restore exception.
Client (mock client returning the codes):
7. `GT409` → dead letter `stale_write` at once, attempts not incremented further, not marked sent, mark kept, red +1; auto-drain and retry don't send it; a pull follows.
8. Resync with a `stale_write` letter → counted as skipped, in the skipped export, never sent.
9. Edit-on-top: local row stamped by another device at T; device clock at T − 1 h; edit → stamp T + 1 ms; accepted by the PGlite guard.
10. Brief §5 **D13** flips from "documents the known limit" to: stale B's Resync or normal flush can't move `confirmed_bred` back (with E's changed-fields-only and the guard).
11. `GT410` → original payload dead-lettered as `clock_ahead`, mark retained, no retry loop; Settings notice appears even before G exists, header stays red with its generic count; corrected-clock re-save works.
12. A pre-E client against the guarded DB: refusal ends in a red dead letter; server row unchanged.

---

## Part I — Tighter insert RLS and no `anon` writes (OI-0233)

**Sequence locked Q6 (Tim, 2026-11-18 ~3:56 PM ET, via Orchestrator):** deliver and verify Part I before Part E / OI-0226 PR C. Onboarding order change (I.3) ships before this apply. Each migration apply still needs Tim's explicit yes plus a verified backup.

### I.0 Verified state (prod, SELECT only; 2026-11-18, counts refreshed 2026-12-02)

**Refreshed 2026-12-02 (prod stamp 56; 056 applied 5:07 AM ET):** **83** public tables (RLS on), still **49** tables with an INSERT policy `WITH CHECK (true)` (same list as below), and **59** tables on which `anon` holds INSERT/UPDATE/DELETE (the 53 below plus `calf_milk_feedings`, `milk_pickups`, `stored_feed_plans`, `stored_feed_plan_rows`, `stored_feed_plan_locks` and the leftover `_bak_t1171_alfalfa_20261122`, which has RLS on and no policy). 149 policies use a bare `auth.uid()`. Each of the 2 operations has an accepted owner; `operation_members` has 4 rows (2 are pending `team_member` invites). **056 already covered the `operation_members` carve-out**, so 057 does not touch that table. The 11-18 bullets below are kept as the original audit.

- 77 public tables on 2026-11-18, RLS enabled on all.
- **49 tables** have an INSERT policy `WITH CHECK (true)` for role `public` (anon included): `ai_bulls`, `amendment_locations`, `amendments`, `animal_bcs_scores`, `animal_breeding_records`, `animal_calving_records`, `animal_classes`, `animal_group_memberships`, `animal_heat_records`, `animal_notes`, `animal_treatments`, `animal_weight_records`, `animals`, `app_logs`, `batch_adjustments`, `batch_location_balances`, `batch_moves`, `batch_nutritional_profiles`, `batches`, `event_feed_check_items`, `event_feed_checks`, `event_feed_entries`, `event_group_windows`, `event_paddock_windows`, `events`, `farm_settings`, `farms`, `feed_types`, `forage_types`, `groups`, `harvest_event_fields`, `harvest_events`, `input_product_categories`, `input_products`, `locations`, `manure_batch_transactions`, `manure_batches`, `npk_price_history`, `operations`, `paddock_observations`, `soil_tests`, `spreaders`, `submissions`, `survey_draft_entries`, `surveys`, `todo_assignments`, `todos`, `treatment_categories`, `treatment_types`. Matches the save-path audit (F13).
- **`anon` holds INSERT, UPDATE, DELETE and SELECT on 53 tables**: the 49 plus `historical_animal_basis`, `historical_feedings`, `operation_members`, `user_preferences` (the two historical tables' policies are `TO authenticated`, so RLS already blocks anon there; the grant is still too wide). Schema-wide, `anon` and `authenticated` also hold TRUNCATE, TRIGGER and REFERENCES (Supabase default grants; PostgREST exposes no TRUNCATE).
- Already scoped (the pattern to copy): the assistant tables, `dose_units`, `input_product_units` (044), `historical_*` (045), `offline_voice_notes`, `voice_entry_attempts`, `submission_field_states`, `submission_repro_steps`: INSERT `TO authenticated WITH CHECK (operation_id IN (SELECT operation_id FROM operation_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL))`, no anon grants.
- **Found beyond the audit (membership escalation):** `operation_members_insert` is `WITH CHECK (user_id = auth.uid())` for `public`, so **any signed-in user can insert a membership row for any operation** (any role, `accepted_at` set) and then read and write that farm. `operation_members_update` is `USING (user_id = auth.uid())` with no `WITH CHECK`, so a member can change their own `role`, `operation_id` or `is_dev`. `operations_insert` is `WITH CHECK (true)`. Today prod has 1 operation and 1 member, so no misuse is possible to see; the hole is real.
- Invites are **accepted** through `claim_invite_by_token` and `claim_pending_invite`, both `SECURITY DEFINER` (verified). **Correction (2026-12-01, #536):** invite **creation** is a client INSERT. `createInvite` (`src/features/settings/member-management.js:324-335`) inserts a pending row (`user_id` NULL), and the live self-only policies refuse it (Tim's bug t1832u). The `operation_members` rules moved to #536 / migration 056: `session_briefs/MEMBER_RLS_056_2026-12-01.md`.

### I.1 Policy changes (requirements; Build writes the SQL; all `TO authenticated`)

1. **Operation-scoped tables** (the 49 minus `operations`, `app_logs`; **47** tables incl. `submissions`): INSERT `TO authenticated WITH CHECK (public.is_operation_member(operation_id))`. **LOCKED (Pa1, I.7):** `is_operation_member` is the 056 helper and requires an **accepted** member (`accepted_at IS NOT NULL`), so a pending invite cannot write. **INSERT only:** the SELECT, UPDATE and DELETE policies are not rewritten in 057, and the remaining `(SELECT auth.uid())` wraps (149 bare `auth.uid()` policies) are deferred to a later performance item.
2. **`operations`:** INSERT stays open to **signed-in** users only (`TO authenticated WITH CHECK (true)`): a new farm has no member row yet (OI-0054 chicken-and-egg). Exception, recorded.
3. **`operation_members`: CARVED OUT to #536 / migration 056 (applied 2026-12-02 5:07 AM ET)** (Tim t1834s7287 Iv1, 2026-12-01). The brief `session_briefs/MEMBER_RLS_056_2026-12-01.md` supersedes this item: owner/admin pending-invite INSERT, the bootstrap owner row, an upsert branch for the sync queue, owner/admin UPDATE with a guard trigger, and scoped DELETE. Original text, kept for history: INSERT allowed only as the **bootstrap owner row** of an operation that has no members yet (`user_id = auth.uid()`, role `owner`, checked through a `SECURITY DEFINER` helper so the policy does not query its own table, OI-0058). Every other join goes through the claim RPCs. UPDATE: a member can't change their own `operation_id`, `user_id`, `role` or `is_dev` (trigger or owner-only policy; Build picks).
4. **`app_logs`:** INSERT `WITH CHECK (user_id = auth.uid() AND (operation_id IS NULL OR <member of operation_id>))`. `log-flush.js` already sends `user_id` / `operation_id` (`src/data/log-flush.js:60-61`, insert `:117`) after a pull, so it has a session. Logs written before sign-in stay in `_log_buffer` until a session exists (INFRA §3.4). Exception to the member rule: `operation_id` may be NULL.
5. **`user_preferences`:** keep `user_id = auth.uid()`, change the role of its **INSERT** policy `public` → `authenticated` (its other policies are not rewritten; the anon grant revoke already shuts anon out).
6. Unchanged: assistant tables, unit tables, historical tables, `release_notes` (no INSERT policy; server-only).

### I.2 Grants

- `REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon;` keep `anon` SELECT (RLS returns nothing without a session; Build greps for any pre-sign-in read before deciding whether SELECT can go too).
- `ALTER DEFAULT PRIVILEGES … REVOKE` the same from `anon`, so a new table doesn't come back with anon writes.
- `authenticated` keeps INSERT/UPDATE/DELETE/SELECT. **LOCKED (Gr1, I.7):** its TRUNCATE/TRIGGER/REFERENCES stay as they are in 057; only `anon` is revoked. The `ALTER DEFAULT PRIVILEGES` revoke is written once per grantor role that has an `anon` entry in `pg_default_acl` for `public` (Build reads it with SELECT first and lists the roles in the PR).

### I.3 Client prerequisite (ships before the apply)

Onboarding creates rows in this order: `operations` (`src/features/onboarding/index.js:300`), `farms` (`:308`), `farm_settings` (`:315`), then `operation_members` (`:326`), `user_preferences` (`:333`), then seed classes and categories. With member-scoped INSERT, `farms` and `farm_settings` would be refused until the member row lands, and PR 1 sends different rows in parallel (up to 6). This is the **first PR of #388** and it has no schema dependency; it must be **live in the deployed client before 057 is applied**.

**Acceptance (matches the PR 1 handoff):**
1. Onboarding sends `operations`, then the owner `operation_members` row, and **awaits the member row's acknowledgement** (server-confirmed, not just queued) before any farm-scoped row (`farms`, `farm_settings`, seeds, anything with `operation_id`). `user_preferences` is user-scoped and may go any time after sign-in.
2. A clean onboarding produces **zero dead letters** and no refused first-run write.
3. Test with a mock sync adapter that **refuses every farm-scoped row until the member row is acknowledged**: the onboarding flow passes against it, and fails if the order is reverted.
4. The owner row is exactly what 056's bootstrap policy accepts (`user_id` = the signed-in user, role `owner`, accepted, into an operation that has no members yet); the test asserts the row shape so a later change to either side breaks a test, not prod.
5. A grep and a test list every other first-run insert path (restore, import, demo or sample data, any create-farm flow) and show each one either goes after the member row or is exempt with the reason. OI-0054's insert-not-upsert rule for onboarding stays.
6. PR body: docs link to this section, and "no schema change".

**As built (#388 PR 1, PR merged after Design PASS #388 comment 2679): two-stage hold on the offline / signed-out path.**
- The gate is **`operations` → `operation_members` → everything else**. A gate counts as acknowledged only when it has no unacked mark; a dead letter or a 0-row result never clears a mark, so a refused gate keeps the hold.
- The hold stores **references only** (`{table, entityType, id}`), never row copies. Held ids are skipped by both the queue and push, and by durable-write journal commands; deletes of held ids are caught too.
- **Release re-reads the current row** (`getById`), skips ids deleted locally, folds every queued write for the same table + id into **one current insert** (`dropQueuedWritesForRow`, then `toSupabaseShape(local)`). Edits to held ids stay local until release; edits after release queue normally.
- Stage 1 releases the member once `operations` is acked and marks it, so stage 2 (farm-scoped rows) can't fire early. Release runs after each `flush()`, on status change and once at boot after `setSyncAdapter`.
- The hold (`_onboarding_held_sync`) is **persisted and survives reload**; the #478 cache-scope wipe clears it. **A refused member keeps the hold.**
- Rows created during an active hold (e.g. a paddock added offline right after onboarding) are not held; they queue normally and recover through auto-drain and Retry (#388 comment 2679 N2).

### I.4 Exceptions summary

| Table | Rule | Why |
|---|---|---|
| `operations` | INSERT for any signed-in user | no member row can exist before the farm |
| `operation_members` | **moved to #536 / 056**: owner/admin invites + bootstrap owner row; joins via claim RPCs | stops self-join of other farms; unblocks invites |
| `app_logs` | own `user_id`; `operation_id` may be NULL | logs from login/onboarding |
| `user_preferences` | own `user_id` | user-scoped, no operation |
| `release_notes`, `assistant_*`, unit and historical tables | unchanged | already server-only or scoped |

### I.5 Testing (PGlite RLS harness, extends the existing 30/37/16 suites)

1. Member inserts into each of the 47 tables: allowed. Non-member (another operation) insert: refused (`42501`). Anon insert/update/delete: permission denied.
2. Onboarding end to end as a fresh user (I.3 order): every row lands; zero dead letters.
3. A second user can't insert an `operation_members` row for the first user's operation; can't raise their own role.
4. `claim_invite_by_token` and `claim_pending_invite` still add an invited member.
5. CP-56 restore as the owner: succeeds (insert path).
6. `app_logs` insert with own `user_id` and NULL operation: allowed; with another user's id: refused.
7. Catalog test: no INSERT policy in `public` with `with_check = 'true'` except `operations`; `anon` holds no INSERT/UPDATE/DELETE grant on any public table.
8. **Accepted-member rule (Pa1):** a pending invite row (`accepted_at` NULL, `user_id` NULL or the caller) does not let the caller insert into any of the 47 tables; after the invite is claimed the same insert is allowed.
9. **Claim RPCs (Cr1):** `claim_invite_by_token(p_token, p_user_id)` and `claim_pending_invite(p_email, p_user_id)` (a) work for the signed-in invitee with their own id and email, (b) refuse `p_user_id` other than the caller with `42501`, (c) refuse `claim_pending_invite` when the JWT email does not equal `p_email` with `42501`, (d) refuse anon (permission denied) and an unauthenticated session, (e) do nothing on a second claim (`user_id` is no longer NULL), (f) still bind with the same two named arguments the client sends (`src/features/auth/invite-claim.js:39`, `:80`), and (g) report `proconfig` with `search_path=public, pg_temp`.
10. **Default privileges:** a table created after the migration does not give `anon` INSERT, UPDATE or DELETE.
11. **Drop is safe to run twice** and when the table is absent (the PGlite fixture has no `_bak_` table): `DROP TABLE IF EXISTS` raises nothing.

### I.6 Backup, apply, rollback

Superseded by **I.7.4 to I.7.6** (the batch 4 runbook, verification SELECTs and rollback), which also covers the shared backup with #487. Kept from the original: re-take the `pg_policies` and grants snapshot right before apply (Design's 2026-11-18 snapshot is on Design's box, `gtho-cleanup/2026-11-18/rls-snapshot.json`), and the pre-apply audit that every operation-scoped row's `operation_id` belongs to an operation with at least one accepted member (today 2 operations, each with an accepted owner).

### I.7 Batch 4 refresh and locks (2026-12-02)

**Status:** locks are Design's, from Tim's planning answers (t1899u 1:05 PM, t1900u 1:06 PM and card t1901s7588 1:11 PM ET, all 2026-12-02, via Orchestrator). **Apply gate (revised by Tim t1928u/t1929u, 2026-12-02):** Design PASS on the merged PR, then one verified backup, then apply; **no Tim card at apply time**. **Done:** 057 applied 2026-12-02 5:46 PM ET (ledger `20261202224623`), 059 applied 6:37 PM ET (ledger `20261202233747`), schema 59 released in PR #577 (`5aa0b6b`). Backup `gtho-v2-prod-2026-12-02-pre-057`.

**I.7.1 Slot and stamp.**
- Prod stamp is **56** (056 applied 2026-12-02 5:07 AM ET). The old labels 052 / 053 / 054 for #388 and #437 in earlier briefs (`DAIRY_MILK_2026-11-24.md`, `STORED_FORAGE_*`) are history: slots 053 and 054 were never written (`backup-migrations.js` has stamp-only steps 52 → 53 → 54).
- **#388 = 057.** #437 = 058 (reserved; see below). **#487 = 059** (`INDEXES_487_2026-12-02.md`).
- 057 is a **held stamp** (the 056 pattern): the file ends with `UPDATE operations SET schema_version = 57;`; `HELD_SCHEMA_VERSIONS` gets 57; empty `STAGED_COLUMNS[57]`; `BACKUP_MIGRATIONS` gets a no-op step from 56 (AGENTS rule 6). `RELEASED_SCHEMA_VERSION` stays 56 until **both** 057 and 059 are verified on prod, then **one** release PR sets it to 59.
- **058 stays empty.** Tim chose to apply 057 and 059 together and give #437 its own backup later (Q1 = B). Stamps never go backwards, so #437's migration takes the **next free number after 059** (060 unless something else lands first) and Design re-slots it when its brief is locked. #487's PR adds the stamp-only 57 → 58 step that bridges the gap.

**I.7.2 Locks.**

| Code | Lock |
|---|---|
| Pa1 | INSERT on the 47 tables is `TO authenticated WITH CHECK (public.is_operation_member(operation_id))`, accepted members only. SELECT, UPDATE and DELETE are not rewritten. Remaining `(SELECT auth.uid())` wraps are a later performance item, not 057. |
| Ex1 | `operations` INSERT stays `TO authenticated WITH CHECK (true)`. `app_logs`: own `user_id`, `operation_id` may be NULL, otherwise accepted member. `user_preferences`: own `user_id`, INSERT role `authenticated`. `operation_members`: untouched (056). |
| Gr1 | `REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon;` plus `ALTER DEFAULT PRIVILEGES … REVOKE` of the same from `anon` (per grantor role found in `pg_default_acl`). `anon` keeps SELECT. `authenticated` is unchanged. |
| Cr1 | **Claim-RPC hardening, same two-argument signatures** (`CREATE OR REPLACE`, no client change): (a) each function starts by raising `42501` when `auth.uid()` is NULL or `p_user_id IS DISTINCT FROM auth.uid()`; (b) `claim_pending_invite` also raises `42501` unless `lower(auth.jwt() ->> 'email') = lower(p_email)`; the existing row match (`email = p_email AND user_id IS NULL`) and the rest of the body are unchanged; (c) `SET search_path = public, pg_temp`; (d) `REVOKE ALL ON FUNCTION … FROM PUBLIC, anon` then `GRANT EXECUTE … TO authenticated` (the client only calls them after sign-in). **#537 is folded into #388** and closes; its proposed new signatures are not used. |
| Dr1 | `DROP TABLE IF EXISTS public._bak_t1171_alfalfa_20261122;` is the **first statement** of 057 (Tim, card t1901s7588: "Yes, drop … in the same backup window"). It is irreversible in SQL: the verified backup must contain that table's data, and the pre-apply SELECT records its row count and confirms nothing depends on it (no view, FK, function or policy). |
| Rn1 | One verified backup covers 057 and 059; **058 (#437) gets its own backup later**. |

**I.7.2a Client prerequisite as built:** the I.3 two-stage hold (operations → operation_members → rest; refs only; release re-reads the current row, skips local deletes and folds queued writes into one current insert; persists across reload; a refused member keeps the hold) shipped in #388 PR 1 before the 057 apply. Detail under I.3.

**I.7.3 What 057 contains (Build writes the SQL):** drop the `_bak` table; replace the 47 INSERT policies (Build reads each existing policy name from `pg_policies`) and the `app_logs` and `user_preferences` INSERT policies; the `anon` revokes and default-privilege revokes; the two RPCs; the stamp. No data change other than the table drop.

**I.7.4 Runbook (one backup, 057 then 059, one session).**
1. **Preconditions:** the #388 onboarding-order PR (I.3) is live in the deployed client; the 057 PR and the #487 PR have both passed Design review and are merged with held stamps; the PGlite suites (I.5) are green.
2. **Backup (once, verified):** a restorable prod backup that includes `_bak_t1171_alfalfa_20261122`; plus the `pg_policies`, grants, `pg_default_acl` and the two RPC definitions snapshot. Verify the backup before anything else.
3. **Pre-apply SELECTs (read only):** stamp = 56; the I.6 audit (every operation has an accepted member); `_bak` row count and dependency check; table count 83; `anon`-writable table count 59.
4. **No card** (t1928u/t1929u): Design's PASS on each merged PR is the gate. Apply 057 first, then 059 only if 057 verifies. *(Was: a card to Tim at apply time; superseded.)*
5. **Apply 057**, run the I.7.5 SELECTs, then Tim does one normal save and the invite-claim smoke from #536. **If any check fails, stop: do not apply 059**; roll back per I.7.6.
6. **Apply 059**, run `INDEXES_487_2026-12-02.md` section 7 checks.
7. **Release PR:** `RELEASED_SCHEMA_VERSION = 59`, held list emptied.
8. #437's migration later (now **060**, `BOT_CONNECTOR_060_2026-12-03.md` §12): its own verified backup, same no-card rule.

**I.7.5 Verification SELECTs after applying 057 (expected results).**

```sql
-- V1 stamp: 57
SELECT DISTINCT schema_version FROM operations;

-- V2 open INSERT policies: exactly one row, operations, {authenticated}
SELECT tablename, roles, with_check FROM pg_policies
WHERE schemaname = 'public' AND cmd = 'INSERT' AND (with_check IS NULL OR with_check = 'true');

-- V3 member-scoped INSERT policies: 48 (the 47 tables + app_logs, whose policy also calls is_operation_member(operation_id); measured on prod 2026-12-02)
SELECT count(*) FROM pg_policies
WHERE schemaname = 'public' AND cmd = 'INSERT'
  AND roles = ARRAY['authenticated']::name[]
  AND with_check LIKE '%is_operation_member(operation_id)%';

-- V4 app_logs and user_preferences INSERT policies: authenticated; app_logs checks own user_id and (operation_id IS NULL OR member)
SELECT tablename, roles, with_check FROM pg_policies
WHERE schemaname = 'public' AND cmd = 'INSERT' AND tablename IN ('app_logs', 'user_preferences');

-- V5 anon-writable public tables: 0 (was 59)
SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
  AND (has_table_privilege('anon', c.oid, 'INSERT') OR has_table_privilege('anon', c.oid, 'UPDATE')
       OR has_table_privilege('anon', c.oid, 'DELETE') OR has_table_privilege('anon', c.oid, 'TRUNCATE'));

-- V6 (revised, #388 comment 2709) default privileges for tables in public:
--   the postgres entry has no anon write letters (only r SELECT and m MAINTAIN may remain; record m if present);
--   the supabase_admin entry equals the pre-apply snapshot (anon arwdDxtm): accepted residual, postgres is not a member of supabase_admin
SELECT defaclrole::regrole, defaclacl FROM pg_default_acl
WHERE defaclnamespace = 'public'::regnamespace AND defaclobjtype = 'r';

-- V7 claim RPCs: two rows; security definer; search_path public, pg_temp; anon no EXECUTE; authenticated EXECUTE; same two-argument signatures
SELECT proname, pg_get_function_identity_arguments(oid) AS args, prosecdef, proconfig,
       has_function_privilege('anon', oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', oid, 'EXECUTE') AS auth_exec
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('claim_invite_by_token', 'claim_pending_invite');

-- V8 every operation still has an accepted owner/member: zero rows
SELECT o.id FROM operations o
WHERE NOT EXISTS (SELECT 1 FROM operation_members m
                  WHERE m.operation_id = o.id AND m.accepted_at IS NOT NULL);

-- V9 056 untouched: operation_members policies identical to the pre-apply snapshot
SELECT policyname, cmd, roles FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'operation_members' ORDER BY 1;

-- V10 the backup table is gone: NULL; public table count 82 (was 83)
SELECT to_regclass('public._bak_t1171_alfalfa_20261122');
SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
```

Smoke (not SELECT): Tim makes one normal save and reloads; the #536 pending-invite claim with a second account works. A fresh test onboarding in a throwaway account is Tim's option; the PGlite end-to-end test (I.5.2) already covers it.

**I.7.6 Rollback.** Build writes and tests a down script that recreates the previous INSERT policies, `anon` grants, default privileges and the two RPC definitions from the snapshot, and sets the stamp back to 56. The policy, grant and RPC part is lossless (no data change). **The dropped table is not recreated by SQL**: if it is ever needed, restore that one table from the verified backup. Rolling back 057 does not affect 059's indexes.

---

## Locked answers and remaining Design gates

**Tim, 2026-11-18 ~3:56 PM ET, via Orchestrator** (answers given 3:56–3:57 PM ET): Q4 keep backup timestamps (E.4); Q5 reject strictly more than 10 minutes ahead, show a fix-your-clock message (E.2.4, E.3.3); Q6 permissions first, stale-save guard second (I, then E). No remaining product question for Tim in those three answers. These locks are not migration-apply or docs-land approval.

**Open for Design, not answered by an implementation claim:**
- E.4: authorized restore exemption / ordering mechanism, to be proposed and reviewed before PR C.
- **K1 (PR #82 known limit):** an unconfirmed create whose reply was lost can be recreated by Resync after another device deletes it. PR C owns closing this, but a `BEFORE UPDATE` stale-stamp trigger alone cannot reject an INSERT of a now-absent row. Design / Build must specify the server-side deleted-create protection and its backup/restore implications before claiming K1 closed. No tombstone or RPC implementation is invented in this spec. Add the lost-reply → other-device delete → Resync acceptance case to PR C; server must not recreate the row, and recovery data must be retained.
