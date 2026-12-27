# Animals: Batch weights top Cancel + owner/admin filtered Refresh past weights with cross-device Undo (schema 79) (LOCKED)

- **Status:** LOCKED, ready for GTHO Build
- **Date:** 2026-12-27
- **Base:** `main` @ `45f3684d0325dba097d348e57a9294aef5c2d2b5` (PR #829, Certification Standards Phase 3). Released schema 78 (`RELEASED_SCHEMA_VERSION = 78`, `HELD_SCHEMA_VERSIONS = []`, `src/data/schema-release.js`). Latest migration file `078_farm_settings_unweaned_adg.sql`; `079` is free.
- **Inspection note:** `/workspace/forgejo-gtho-v2` is checked out at `43fcb58c` (old). Commit `45f3684d` exists in that clone's object store, but the working tree is stale, so every citation below was read from the read-only checkout `/workspace/gtho-test/sha-45f3684d0325` (HEAD `45f3684d0325`). No git state was changed.
- **Sources:** Tim `t2747u` (11:18 AM ET, Batch weights needs a Cancel at the top; retroactive refresh should pick the group and the classes, launched from Animals, owner/admin only, big disclaimer, Undo, dialog enumerates the filter). Card `t2748s10866` answered 11:40 AM ET: Q1 Option A, Q2 Option A, Q3 Option B, Q4 Option C.
- **Branches:** PR A `feat/animals-filtered-past-weight-refresh` (implementation + held migration 079). PR B `chore/release-schema-79` (release bump only, after Tim's apply card).

---

## 0. Locked decisions (Tim)

| # | Decision |
|---|---|
| P1 | Batch weights (Update weights) sheet gets a **Cancel at the top**, header sticky while the long list scrolls; bottom Cancel stays. |
| P2 | New owner/admin-only **Refresh past weights** action on the Animals screen, in the consolidated Actions bar right after **Calf Weight Adjust**, driven by the active Animals filter (group + class + other active filters). Dialog enumerates the filter, shows matched animals, From/To dates (default last 90 days), a prominent warning, and a row-by-row preview. |
| Q1 A | Mixed group: update only the selected animals' share of the stay's `avg_weight_kg`; unselected animals keep their weight from before the stay closed; skip and flag stays that cannot be worked out. |
| Q2 A | Include animals later sold/culled/archived/moved out if they were in that group on the stay's leave date and match the class/species/search criteria. |
| Q3 B | Remove **Refresh past event weights** from Settings → Tools. Animals becomes the only place to run it. |
| Q4 C | Undo works from any device later: run log persisted in the database, **schema 79**. |

Principle from Tim `t2744u`: "Filters go with filters and actions with actions." Nothing here adds a control to the filter block.

---

## 1. Part 1 — Batch weights top Cancel (client-only, ships visible in PR A)

Where: `openGroupWeightsSheet` in `src/features/animals/index.js` (starts at line 2261). Today the header is a plain flex row with only the title `t('animal.batchWeightsTitle')` (about lines 2281–2283), and the only Cancel is the bottom `btn-row` button after "Commit all changes" (about lines 2348–2350).

Required:
1. Replace the title row with a header `div` containing the title on the left and, on the right, a button:
   - `type="button"`, `class="btn btn-outline"`, `data-testid="animals-batch-weights-cancel-top"`, label `t('action.cancel')` ("Cancel").
   - Click closes the sheet exactly like the bottom Cancel (`wtSheet?.close()`); writes nothing.
2. The header is **sticky at the top of the sheet scroller**: `.sheet-panel` is the scroll container (`overflow-y: auto`, `src/styles/main.css:319`). Add a class such as `.animals-batch-weights-header` with `position: sticky; top: 0; z-index: 2; background: var(--bg);` and a bottom border `0.5px solid var(--border)`, with negative horizontal margins/padding matching the panel padding (same trick as `.sheet-actions-sticky`, `main.css:637`) so list rows do not show beside it. The sheet handle may scroll away above it.
3. Keep the bottom **Cancel** and **Commit all changes** unchanged.
4. Pattern reference: the overdue-weaning sheet header in `src/features/animals/lactation-ui.js` (about lines 256–263) puts a `btn btn-outline btn-xs` close button in a `.sheet-header` row. Use the same idea, but the class here is `btn btn-outline` as Tim's brief specifies, and the label is "Cancel".
5. Tap target at least 44 px tall on phones (match existing `btn` sizing; add min-height only if the rendered button is smaller).
6. Applies to every way the sheet opens (the Actions bar **Batch weights** button), since there is one sheet function.

Tests: top Cancel exists with the test id, closes without writing any `animalWeightRecords`; bottom Cancel still present; header has sticky positioning (computed style or class assertion).

---

## 2. Part 2 — Refresh past weights on Animals

### 2.1 Entry point

In `renderActionsBar()` (`src/features/animals/index.js` about lines 618–705) the order today is: **+ Add animal**, **Record a birth**, **Assign newborn to dam**, **Batch weights**, **Calf Weight Adjust** (`animals-unweaned-adg-open`, only when `isUnweanedAdgReleased()`), **Print preg-check worksheet** (conditional), **Preg check settings** (conditional), **Classes**, **Treatments**, **AI Sires**.

Add a button **Refresh past weights**:
- `type="button"`, `class="btn btn-outline btn-xs"`, `style.whiteSpace = 'nowrap'`, `data-testid="animals-refresh-past-weights-open"`.
- Position: immediately after **Calf Weight Adjust**. If Calf Weight Adjust is not rendered (078 gate off, not the case on main), put it immediately after **Batch weights**.
- Rendered only when **both**: `isWeightRefreshRunsReleased()` (schema 79 released, see §4) **and** `isCurrentUserOwnerOrAdmin(operationId)` (`src/data/store.js:546`, reads local `operationMembers` role owner/admin). Everyone else never sees it.
- Disabled when `cullsSelected` is true, with `title` and visible helper text (below the bar or as the title, plus `aria-describedby`): **"Refresh past weights works from a group. Culls is not a group, so choose a group first."**
- Disabled when `selectedGroupIds.size === 0` (the "All" tile), with helper: **"Select a group first. Refresh past weights runs on the stays of the group you pick."**
- Otherwise enabled. Click snapshots the current filter state (sets are module-level: `selectedGroupIds`, `cullsSelected`, `selectedSpecies`, `selectedClassIds`, `selectedStatuses`, `missingWeightFilter`, `searchQuery`, `showArchivedAnimals`, lines 78–92) and opens the dialog with that snapshot. Changing filters while the dialog is open does not change the run; the dialog says "Filters as they were when you opened this."

### 2.2 Settings → Tools removal (Q3 B)

`src/features/settings/tools-section.js` renders `renderRefreshPastWeightsRow` (row test id `tools-refresh-past-weights-row`, button `tools-refresh-past-weights-open`) for every member. Remove that row and its import **in PR B**, at the same moment the Animals button turns on (see §4.4 for why not in PR A). Keep the module `src/features/settings/refresh-past-weights.js` only if the new dialog reuses its helpers; otherwise move reused code and delete the module. Update `tests/unit/past-event-weight-refresh.test.js` (23 references to the Tools/sheet test ids): the pure calc tests stay; UI tests that open the Tools sheet move to the Animals dialog or are replaced. Per-stay **Adjust weights** on the event (`src/features/events/adjust-window-weight.js`) stays; it is the manual path for flagged stays.

### 2.3 What the Animals filters actually are (read from code)

- **Group tiles:** `selectedGroupIds` is multi-select OR over live groups. Empty and not Culls = **All**. **Culls** (`cullsSelected`) is exclusive and lists culled animals (`active === false`).
- **Species** pills (`selectedSpecies`), **class** pills (`selectedClassIds`), both OR within, AND across.
- **Status** pills (`selectedStatuses`) are reproductive: `open`, `confirmed_bred`, `pregnancy_check`. There is **no Active/All status filter**. Active vs culled is decided by the group tiles vs Culls: any live group or All shows only active, non-archived-unless-toggled animals.
- **Missing weight** chip (`missingWeightFilter`, AND): no recorded weight on or before today.
- **Search** (`searchQuery`): tag, EID, name, or class name contains.
- **Show archived animals** toggle (`showArchivedAnimals`, certification archive).

So for Q2, "default status" means the normal group view. Because the button is disabled on Culls, the run always starts from the active view, and Q2 A is applied by reconstructing past members (§2.5) rather than by reading today's list.

### 2.4 Dialog contents (top to bottom)

Sheet, width like the old Tools sheet (`min(96vw, 960px)`). Test id prefix `animals-past-refresh-`.

1. **Header row, sticky top:** title **Refresh past weights** and a top **Cancel** (`btn btn-outline`, `type="button"`, `data-testid="animals-past-refresh-cancel-top"`). Bottom **Close** stays.
2. **Undo banner** (§3.4) when a non-undone run exists.
3. **Filter summary** (`data-testid="animals-past-refresh-filters"`), a list that names every criterion, including the ones that are "All":
   - Group: names of `selectedGroupIds` (always at least one).
   - Species: names or "All species".
   - Class: names or "All classes".
   - Status: Open / Confirmed bred / Pregnancy check, or "Any status".
   - Missing weight: "On" or "Off".
   - Search: the quoted text or "None".
   - Show archived animals: state of the toggle, followed by "Animals archived later are still included if they were in the group on the stay's leave date."
   - Line: **"Animals that were in this group on a stay's leave date are included even if they were sold, culled, moved, or archived later."**
   - Line: **"Class, species, and status are each animal's current values. GTHO does not keep past class history, so an animal that was a calf then and is a cow now counts as a cow."** (`animals.class_id` is current-only; there is no class-history table.)
   - **Matched animals now:** count of animals in today's filtered Animals list for this snapshot, plus up to 12 names/tags and "+N more". Note under it: "Each past stay also checks animals that have since left; see Selected / Not selected on each row."
4. **From / To** date inputs, default `defaultClosedWindowRange()` (last 90 days including today, start = today − 89, `src/calcs/past-event-weight-refresh.js`). Invalid range (missing or start > end) shows `tools.refreshPastWeights.invalidRange` and disables Save.
5. **Warning banner** (`role="note"`, `data-testid="animals-past-refresh-warning"`), color-blind-safe: a warning icon/shape (for example `⚠` with `aria-hidden`) **plus** the bold word **"Warning:"** plus text. Never color alone. Reuse `warningBanner` from `src/features/cert/certification-fields.js` if its styling fits. Text:
   > **Warning:** This rewrites the saved average weight on past closed stays for the selected group. Feed and grazing history for those stays will use the new averages. Only the animals that match the filter above are updated; the others keep the weight they had before the stay closed. Stays that cannot be worked out are skipped and marked "Needs manual Adjust weights". You can undo this run later from any device.
6. **Preview table** (cards on phones, same responsive pattern as `.refresh-weights-table`), one row per closed stay (`event_group_windows` with `date_left` not null) of a selected group whose `date_left` is within From..To and whose event still exists. Columns: Save checkbox (checked by default only for rows that will change), Event, Group, Dates (joined → left), Saved avg, New avg, Change (existing `weightDeltaLabel`, triangle + sign + word), DMI saved → new (existing `dmiDeltaLabel`), **Selected / Not selected** (head counts), Result.
   - Result text is words plus an icon, never color alone: "Will update", "Already up to date", "No selected animals in this stay", "Needs manual Adjust weights: <reason>".
   - Summary line (`role="status"`): "N of M stays will be updated · U already up to date · S need manual Adjust weights · Z with no selected animals".
7. **Save selected** (`btn btn-green`, `data-testid="animals-past-refresh-save"`) and **Close**. Save re-checks role (§3.5), recomputes from fresh store data, skips stale rows as the old sheet did, writes, records the run, and shows the result plus the Undo banner.

### 2.5 Reconstructing who was in the stay (pinned to code)

Columns that exist:
- `event_group_windows`: `id, operation_id, event_id, group_id, date_joined, time_joined, date_left, time_left, head_count, avg_weight_kg, created_at, updated_at` (005). No `closed_at`, no `deleted_at`.
- `animal_group_memberships`: `animal_id, group_id, date_joined, date_left, reason, created_at, updated_at` (003).
- `animal_weight_records`: `animal_id, recorded_at timestamptz, weight_kg, source, notes, created_at, updated_at` (009). Sources: `manual, group_update, calving, import, adg_estimate`.
- `animals`: `class_id` (current), `active`, `cull_date`, `archived_at`, bulk `is_bulk` / `bulk_head_count`.

Membership on the leave date uses the existing primitive `isMembershipLive(m, groupId, dateLeft)` (`src/calcs/primitives/animal-days.js:22`): same group, `dateJoined <= dateLeft`, and membership `dateLeft` is null or `> ` window `dateLeft`. This is exactly what the close stamp used (`closeGroupWindow` / `splitGroupWindow` in `src/data/store.js` call `getLiveWindowAvgWeight` with `now = closeDate`), and what `previewClosedWindowWeight` uses (`basisDate = gw.dateLeft`). An animal whose membership ended on the leave date itself is not counted, same as at close.

**Past members:** do **not** filter reconstructed members by `animals.active`, `archived_at`, or current group. Sold, culled, archived, and moved-out animals stay in if their membership covers the leave date (Q2 A).

**Selected** = reconstructed member that matches every active non-group criterion, evaluated on the animal's current record:
- species: `selectedSpecies` empty or current class species in it;
- class: `selectedClassIds` empty or current `classId` in it;
- status: `selectedStatuses` empty or the same predicate as `renderAnimalList` (pregnancy check set / `confirmedBred` / `assessOpenAnimal`);
- missing weight: if on, `animalHasMissingWeight(id, records, today)`;
- search: same tag/EID/name/class-name contains test.
**Not selected** = reconstructed member that fails any of those.

### 2.6 Q1 A math (per stay)

Let `basis = gw.dateLeft`. Heads per member = `animalHeadCount(animal)` (1, or `bulkHeadCount` for a composite). A composite's weight record is the lot total.

Weight used for a **selected** member: the same as today's recompute. Latest record with `weightRecordDay <= basis` (`latestWeightForAnimal`, any `created_at`, so later back-dated corrections count, which is what Tim wants for cows); else current class `defaultWeightKg` × heads; else the member contributes nothing and is dropped from the divisor (existing rule).

Weight kept for a **not selected** member: the weight known **before the stay was closed**.
- Close-recording instant `closeRecordedAt`: the earliest `created_at` among other `event_group_windows` rows with the same `operation_id` and `group_id` and `date_joined = gw.date_left` (the next stay opened when this one was split/closed). If there is no such row (for example the group was not placed again), `closeRecordedAt` is unknown.
- Candidates: records of that animal with `weightRecordDay <= basis`.
- If `closeRecordedAt` known: kept record = latest candidate (by full `recorded_at` stamp, same tie rule as `latestWeightForAnimal`) whose `created_at <= closeRecordedAt`.
- If unknown: if no candidate has a farm-local `created_at` day later than `basis`, kept record = latest candidate. If any candidate was created on a later farm day than `basis`, the stay is **unclear** → skip (§2.7).
- No kept record: fall back to current class default × heads; else contributes nothing (dropped), same as the live average.
- `updated_at` on the window is **not** used: `store.update` rewrites it on every later edit, including this refresh.

New average:
`newAvg = (Σ selected contributions + Σ not-selected kept contributions) / (Σ heads that contributed)`, using the same per-head/lot-total rules as `computeLiveWindowAvgWeight`.

When every reconstructed member is selected, this equals today's full recompute (`previewClosedWindowWeight`), so an unfiltered group run matches PR #822 behaviour. Add a test for that equality.

Worked example (imperial not needed): stay closed with 10 cows + 5 calves, saved avg 1,000 lb. Filter class = Cow. Selected cows now average 1,100 lb from corrected purchase weights. Calves keep 300 lb each from before close. New avg = (10 × 1,100 + 5 × 300) / 15 = 833.3 lb. The calves' later growth or later corrections do not move it.

### 2.7 Skip and flag rules (checked in this order)

| Condition | Result label | Save checkbox |
|---|---|---|
| Reconstructed heads on `dateLeft` ≠ `gw.head_count` | "Needs manual Adjust weights: the animals in this group on the leave date no longer add up to the saved head count (saved H, found R)." | off, disabled |
| A not-selected member's kept weight is unclear (§2.6) | "Needs manual Adjust weights: cannot tell which weight a not-selected animal had before this stay closed." | off, disabled |
| A selected member has no usable weight (no record on or before leave date and no class default) | "Needs manual Adjust weights: a selected animal has no weight on or before the leave date." | off, disabled |
| No selected member in the stay | "No selected animals in this stay" | off, disabled |
| `weightsMatchOnScreen(newAvg, savedAvg, unitSystem)` | "Already up to date" | off |
| Otherwise | "Will update" | on |

Flagged rows also show a short hint: "Use Adjust weights on the event to set this stay by hand." Manual typed weights from the old Tools sheet are **not** carried into this dialog; manual fixes go through Adjust weights.

Head-count check also catches composite lots whose `bulk_head_count` changed after the stay, because heads are current values.

### 2.8 Save

Same safety as `saveSelected` in `refresh-past-weights.js`: re-read each checked window, skip if reopened or if saved/proposed changed since preview (stale), skip if unchanged on screen, write `avgWeightKg` through `update('eventGroupWindows', …, GroupWindowEntity…)`, and roll back written rows if a write throws. Then insert one `weight_refresh_runs` row (§3) listing every window actually written with `prev_avg_weight_kg` and `written_avg_weight_kg`. If the run-row insert fails, roll back the window writes and say nothing was kept. Result line: "Updated N stays · S skipped · T changed since preview".

---

## 3. Part 3 — Cross-device Undo (schema 79)

### 3.1 Migration `supabase/migrations/079_weight_refresh_runs.sql` (FILE ONLY / HELD)

Follow 077 conventions: header says FILE ONLY until Tim's apply card with a verified pre-079 backup; `BEGIN; … COMMIT;`; `connector_gate` restrictive policy and the 064 look-only trio when `connector_can_save()` exists; `REVOKE ALL … FROM PUBLIC, anon`; `GRANT SELECT, INSERT, UPDATE, DELETE … TO authenticated`; stamp `UPDATE public.operations SET schema_version = 79 WHERE schema_version < 79;`. No backfill. Adds 1 table, so the restrictive `connector_gate` count rises by 1.

Table `public.weight_refresh_runs` (farm tables do not use `deleted_at`; 077 tables use `archived_at` instead, and runs are never deleted by the app, so neither is needed):

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK default gen_random_uuid() | |
| `operation_id` | uuid NOT NULL REFERENCES operations(id) | scope |
| `created_by` | uuid NULL DEFAULT auth.uid() | auth user id, same style as `certification_attachments.uploaded_by` |
| `created_at` | timestamptz NOT NULL DEFAULT now() | |
| `updated_at` | timestamptz NOT NULL DEFAULT now() | stamped by trigger on update, reuse pattern of `stamp_certification_updated_at` (new `stamp_weight_refresh_run_updated_at`) |
| `date_from` | date NOT NULL | |
| `date_to` | date NOT NULL, CHECK `date_to >= date_from` | |
| `filter_summary` | jsonb NOT NULL | `{ groupIds, groupNames, species, classIds, classNames, statuses, missingWeight, search, showArchived }` |
| `affected_windows` | jsonb NOT NULL, CHECK jsonb array, length ≥ 1 | `[{ "window_id", "prev_avg_weight_kg", "written_avg_weight_kg" }]` |
| `undone_at` | timestamptz NULL | |
| `undone_by` | uuid NULL | |
| `undo_result` | jsonb NULL | `{ restored: [window_id], skipped_changed: [window_id], skipped_missing: [window_id] }` |

Checks: each `affected_windows` element has a uuid `window_id` and positive numeric weights (enforce with a trigger or a CHECK using `jsonb_path_exists`; Build picks the simpler reliable form and tests it).
Index: `idx_weight_refresh_runs_op_created ON public.weight_refresh_runs (operation_id, created_at DESC)`.

Guard trigger `guard_weight_refresh_run_update`: on UPDATE, `operation_id`, `created_by`, `created_at`, `date_from`, `date_to`, `filter_summary`, `affected_windows` must not change; `undone_at` may go from NULL to a value once and never back; `undone_by` set together with `undone_at`.

RLS (owner/admin only for every command, using `public.is_operation_admin(operation_id)` from 056, which is true for role owner or admin):
- SELECT: `USING (public.is_operation_admin(operation_id))`
- INSERT: `WITH CHECK (public.is_operation_admin(operation_id))`
- UPDATE: `USING` and `WITH CHECK (public.is_operation_admin(operation_id))`
- DELETE: `USING (public.is_operation_admin(operation_id))` (exists for backup restore only; app never deletes)
- plus `connector_gate` and look-only restrictive policies as in 077.

Members who are not owner/admin cannot read run history; that is intended.

### 3.2 Client data layer (held registration, 077 pattern)

- `src/data/schema-release.js`: PR A sets `HELD_SCHEMA_VERSIONS = [79]`, keeps `RELEASED_SCHEMA_VERSION = 78`; add `WEIGHT_REFRESH_RUNS_SCHEMA_VERSION = 79` and `isWeightRefreshRunsReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS)` = ceiling ≥ 79 and 79 not held. `STAGED_TABLES[79] = ['weight_refresh_runs']`; `STAGED_COLUMNS[79]` lists every column as the restore proof.
- Entity `src/entities/weight-refresh-run.js` with `toSupabaseShape` throwing `manualEntry.unreleasedSchema` while held (as `grazing-season.js` does).
- Store: `weightRefreshRuns` in `ENTITY_TYPES` (`src/data/store.js`). Local persistence is **localStorage** through `src/data/local-storage.js`; `src/data/db.js` is not an IndexedDB store (it is a 121-byte stub). No IndexedDB work.
- `src/data/sync-registry.js`, `push-all.js`, `backup-export.js`, `backup-import.js`: register the table; `isTableReleased` skips it while the ceiling is 78.
- `backup-migrations.js`: step 78 → 79 adds `weight_refresh_runs: []`. While held, `CURRENT_SCHEMA_VERSION` stays 78.
- `scripts/demo-clone.mjs`: `TARGET_SCHEMA_VERSION` stays 78 in PR A, 79 in PR B.

### 3.3 While 79 is held (between PR A merge and PR B release)

Repo pattern (077 PR 2B): while held, zero new controls render and the client never reads or writes the new table. Apply it:
- PR A ships Part 1 (top Cancel) **visible**.
- PR A ships the Refresh past weights code, dialog, math, run log, and Undo, all **hidden** behind `isWeightRefreshRunsReleased()`.
- Settings → Tools **Refresh past event weights stays in PR A**, so nobody loses the existing tool during the held window. PR B removes it when the Animals button turns on.
- No local-only Undo fallback. A local-only log would not meet Q4 C and would queue writes to a table that does not exist on prod.

### 3.4 Undo UX

- In the dialog, above the filters: if the operation has a run with `undone_at` null, take the newest by `created_at`. Show banner (`role="status"`, icon + text): "Last refresh: <date time>, <N> stays, by <member name if known>. " with button **Undo this refresh** (`btn btn-outline`, `data-testid="animals-past-refresh-undo"`).
- After Save in the same dialog, the banner appears for the run just saved.
- Only the newest non-undone run can be undone. Older runs are not offered (undoing an older run after a newer one would restore stale values).
- Confirm step before Undo: "Undo the refresh from <date>? Each stay goes back to its earlier average unless it was changed since." Buttons **Undo** / **Keep**.
- Undo, per affected window: re-read the window. If missing or reopened → `skipped_missing`. If `Math.abs(Number(current.avgWeightKg) − Number(written_avg_weight_kg)) > 1e-6` → changed since the run → `skipped_changed`, left alone. Otherwise restore `prev_avg_weight_kg`. (Tolerance 1e-6 kg only absorbs numeric/string round-trip noise; `avg_weight_kg` arrives as a string from PostgREST.) Then set `undone_at` (now) and `undone_by`, and `undo_result`.
- Result text: "Restored R stays. S stays were changed after the refresh and were left as they are. M stays no longer exist." Icon + words.
- If restoring throws midway, roll back restored windows to their written values and leave the run not undone.
- Cross-device: run rows sync like other tables once 79 is released, so the banner shows on any device signed in as owner/admin.

### 3.5 Role checks on Save and Undo

- UI: `isCurrentUserOwnerOrAdmin(operationId)`.
- On Save and on Undo, also call `getCurrentUserRole(operationId)` (`src/features/settings/member-management.js:733`). It queries Supabase and returns null when offline or signed out. Rule: if it returns a role, it must be owner or admin; if it returns null (offline), fall back to `isCurrentUserOwnerOrAdmin`. Otherwise refuse with "Only owners and admins can refresh past weights." Server RLS on `weight_refresh_runs` and existing window policies remain the final authority.

---

## 4. PR split and release plan

### 4.1 PR A — implementation, held 079
- Part 1 top Cancel (visible).
- Refresh past weights button, dialog, Q1/Q2 math, run log, Undo (all hidden while held).
- `079_weight_refresh_runs.sql` file only; `HELD_SCHEMA_VERSIONS = [79]`, ceiling stays 78.
- Settings Tools row unchanged in PR A.
- Unit/integration tests, SQL test `tests/sql/run-weight-refresh-runs-079.mjs` (table, checks, index, RLS owner/admin only, member denied, guard trigger, connector_gate, stamp), held test `weight-refresh-runs-079-held.test.js` (ceiling 78, held [79], table not released, no Animals button, Tools row still present, entity throws).
- Playwright evidence (§5). Docs in the same PR: `PROJECT_CHANGELOG.md`, `PROJECT_STATUS.md`, brief copied to `session_briefs/`. PR body `## Docs` links this brief.

### 4.2 Prod apply (Tim card)
After PR A merges: verified backup `gtho-v2-prod-<date>-pre-079`, then apply 079, verify stamp 79 and ledger row. Design tells Orchestrator when the migration is ready for Tim's card. No apply without that card.

### 4.3 PR B — release schema 79
`RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`; keep `STAGED_TABLES[79]`/`STAGED_COLUMNS[79]`; demo clone target 79; ceiling tests updated; release note. **Remove Settings → Tools Refresh past event weights** and migrate its tests. Animals button and Undo turn on.

### 4.4 Why Tools removal waits for PR B
Removing it in PR A while the Animals button is held off would leave no way to refresh past weights until 79 is released.

### 4.5 Schema 79 release checklist (after PR B merges)
1. `git grep RELEASED_SCHEMA_VERSION` and list every Edge Function that compiles it.
2. Redeploy **gtho-mcp** with `--no-verify-jwt` (`verify_jwt: false`): `node scripts/check-release-ceiling.mjs --function gtho-mcp && npx -y supabase@2.122.1 functions deploy gtho-mcp --project-ref <prod ref> --no-verify-jwt`.
3. Redeploy **gtho-onboarding** (`verify_jwt: true`): `node scripts/check-release-ceiling.mjs --function gtho-onboarding && npx -y supabase@2.122.1 functions deploy gtho-onboarding --project-ref <prod ref>`.
4. Plus any other function from step 1. Record rollback versions first. Verify versions incremented, both ACTIVE, read-only smoke (Farm Assistant read/preview, guided-setup action) with no `schema_ahead`.
5. Verify Pages `version.json` stamp; owner sees **Refresh past weights** on Animals; Settings → Tools no longer shows the old row.

---

## 5. Verification checklist

- Box full suite in `UTC` and `America/New_York`, lint, build, calc index check, hooks.
- Unit: top Cancel; button visibility by role and by held/released; disabled on Culls and All with helper text; position after Calf Weight Adjust; filter summary lists every criterion; Q1 math worked example; full-selection equals `previewClosedWindowWeight`; each skip rule; successor-window close instant and unknown-instant rule; past sold/culled/archived members included; current-class note; stale re-check; rollback; run row written; Undo restores only unchanged windows (1e-6), skips changed, marks undone; older runs not offered; role refusal.
- SQL: 079 as in §4.1.
- Playwright, phone 390×844 and desktop 1280×800: Batch weights sheet with many animals, top Cancel visible after scrolling to the bottom; Actions bar with Refresh past weights after Calf Weight Adjust (released mode, owner); disabled states; dialog with filter summary, warning, preview rows including a flagged stay; Undo banner and confirm; member role sees no button; Settings Tools without the old row (released mode). `maxHorizontalOverflowPx: 0`, no console/page errors.
- Color-blind check: warning, result labels, deltas, and Undo state readable from icon/shape + words, not color alone.
- Privacy: screenshots and fixtures use placeholder emails and demo farm names only.

## 6. Surprises found in code

1. `/workspace/forgejo-gtho-v2` working tree is stale (`43fcb58c`); inspected `/workspace/gtho-test/sha-45f3684d0325`.
2. There is no Active/All status filter; status pills are reproductive. Active vs culled is the group tiles vs Culls.
3. `event_group_windows` has no close timestamp; `updated_at` changes on every edit. Close instant is inferred from the next stay of the same group that starts on the leave date.
4. Local persistence is localStorage, not IndexedDB.
5. `isTableReleased` ignores `HELD_SCHEMA_VERSIONS`; holding works because the ceiling stays below the staged version.
6. The Settings Tools refresh row is visible to every member today, not only owner/admin.
7. Class is current-only, so a grown calf now classed as cow is treated as a cow.
