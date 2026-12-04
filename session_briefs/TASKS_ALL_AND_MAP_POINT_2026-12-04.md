# Tasks: All assignee, map point (Select Location toggle), and Use current location (OI-0292 / #600)

**Status:** Slice **1 is on main** (PR #608, `35363eca`, 2026-12-04). Slice **2 is SPEC LOCKED / READY FOR BUILD** 2026-12-04 12:41 PM ET, after Tim **t1996s7943**.
**Authority:** Tim, t1983u (7:41 AM ET, via Orchestrator): "In tasks when enetering a task we need an "All" option that allows every user to see those items oon teh list.  On the location selector right now it lets a paddock to be picked oon teh map, would also like the option to place apoint on the map for a specific task. For example: "fix the fence post right here". When creating a task it should have a button to "Use current Location" but not default to the current locatioon, simply put teh farm on teh screen as it does now. That way when doing from a desk somewhere else it doesnt show where teh desk is which is not useful."
Addition, t1984u (7:42 AM ET): "so when on teh map for tasks we will need to add a button to swicth to "Select Location" versus teh paddock choice."
**Q1 locked**, Tim t1996s7943 (12:41 PM ET, via Orchestrator, answering card t1994s7936): "Yes, new people who join later should see tasks marked All (Design's recommendation)". All is a flag on the todo, so a member who is accepted later sees existing All tasks on their personal filter with no backfill and no extra `todo_assignments` rows.
**Issue:** #600 (labels `locked`, `build queue`). **OI:** OI-0292 (OI-0289 is #583; OI-0290 is #594; OI-0291 is #597).
**Size:** S–M. Slice 1 has **no SQL, no migration** and is on main. Slice 2 is its own PR with held migration **062**. Independent of #437 PR B for the product work (061 stays reserved for the connector member-names switch). `RELEASED` stays 60 until 062 is applied (Tim card + verified backup + schema release). If 061 is present and still unapplied, apply 061 first (its own card + backup), then 062.
**Queue:** Slice 2 is ready for Build now. It can be built in parallel with #437 PR B and #579. 062 stays held in the PR; the apply is a later, gated step.

---

## 1. What already exists (read this first)

Tasks in the app are `todos` + `todo_assignments` (`src/features/todos/`, `src/entities/todo.js`, `src/entities/todo-assignment.js`; schema V2_SCHEMA_DESIGN.md §11.3–11.4; UX §17.9–§17.11).

### 1.1 Visibility and assignees

- **RLS is already farm-wide for accepted members.** `todos` SELECT/UPDATE/DELETE are `operation_id IN (accepted membership)`. Inserts use `is_operation_member` (057). `todo_assignments` are scoped the same way. There is **no** assignee check in RLS — every accepted member can already read every task. Bots stay fail-closed under the 060 connector gate; out of scope here.
- The `#/todos` list default user filter is **All** (`userFilter = null`) and shows every task. Filtering to one member keeps only todos with a `todo_assignments` row for that member (`index.js`). Unassigned tasks (no chips) therefore show on the default list and on the dashboard open-tasks list (`dashboard/index.js`, heading `todos.openTasks` "My open tasks", actually all open todos), and **disappear** on a personal filter. That personal-list gap is what **All** is for.
- The create/edit sheet (`todo-sheet.js`) has multi-select member chips only. There is no All chip and no visibility flag. Assignees are stored as `todo_assignments` rows. Keep today's `user_id` convention the app already writes (`member.userId`); do not change the FK or id space in this work.
- `created_by` is not set on create today. Out of scope.

### 1.2 Location, points, and the map

- `todos.location_id` is the optional paddock (or other location). Migration **034** already added nullable `todos.point_lat` and `todos.point_lng` (numeric). The entity already maps `pointLat` / `pointLng`. 034's comment: a todo may attach to a named location **and/or** a free point. (The schema notes also say "a to-do is a location or a point"; this brief locks **and/or**.)
- `openLocationMapPicker` (`src/features/map/picker.js`) already has `mode: 'pick'` (tap a paddock, "Use paddock") and `mode: 'pin'` (tap to drop a pin; if the point is inside a paddock it also sets `locationId`; "Save pin"). The task sheet uses `mapPickButton`, which opens **pick only**, and `saveTodo` does **not** persist `pointLat` / `pointLng`.
- The picker already opens on the farm: `fitBounds` of drawn paddock rings, else farm lat/lng, else a centroid. It does **not** call geolocation on open.
- The farm map (`src/features/map/index.js`) already has **Where am I?** (`locateMe`): `navigator.geolocation.getCurrentPosition` with `enableHighAccuracy: true`, timeout 12s, hints `map.noGps` / `map.gpsDenied` / in-or-outside paddock. That control centres the map on the device; it does not set a todo pin from the task sheet. `startDropTodoPin` exists but is not used from the todo sheet. Leave the farm map as-is.
- Device geolocation is not used anywhere else for task create.

So slice 1 is wiring and UX on columns that already exist. Slice 2 is the only schema change.

---

## 2. Slice 1 (build now): task-map toggle, point, Use current location

No SQL. No migration. Independent of Q1 and of #437 PR B. Do **not** add the toggle or the GPS button to the event, feed, or amendment paddock pickers — only the task path (a dedicated option on `openLocationMapPicker`, e.g. `allowModeToggle: true`, or a small task-sheet wrapper).

### 2.1 Map modes (t1984u)

The task map gets a two-way control: **Paddock** (current behaviour) versus **Select Location** (drop a point). Copy: `todos.mapModePaddock` = "Paddock"; `todos.mapModeSelectLocation` = "Select Location".

The picker holds a draft `{ locationId, pin: { lat, lng } | null }` and returns it to the sheet. It does **not** write the todo mid-flow (create has no id yet; edit Save is one durable write).

| Case | Result |
|---|---|
| Opening the map to create a task, or to edit a task that has no point | **Paddock** mode (as now). Farm view as now (`fitBounds` / farm coordinates). No GPS request. |
| Opening the map to edit a task that already has a point | **Select Location**, existing pin shown, paddock still highlighted if `location_id` is set. |
| Switch Paddock → Select Location | Keep the selected paddock. No pin until the user taps the map or taps **Use current location**. Taps now drop or move the pin. |
| Pin dropped inside a paddock | Attach (or replace) that paddock, same as today's `mode: 'pin'`. |
| Pin dropped outside every paddock | Keep the previously selected paddock, or none. This is the "fix the fence post right here" case. |
| Switch Select Location → Paddock | Keep the pin on the map. Taps select paddocks and do **not** move the pin. Confirming a paddock does not clear the pin. |
| Clear pin | Explicit control in Select Location and on the sheet when a pin is set (`todos.clearPin` = "Clear pin"). Does not clear the paddock. |
| Location select = none | Clears `location_id` only; the pin stays until cleared. |
| A task may have | A paddock, a point, both, or neither. The point is the precise spot; the paddock is optional context. |
| Confirm / Use paddock or Use point | Closes the overlay and writes the draft back to the sheet (both values). Sheet Save is what persists. |

### 2.2 Use current location

| Case | Result |
|---|---|
| Button shown | **Only in Select Location mode.** Label `todos.useCurrentLocation` = "Use current location". Not shown in Paddock mode (the user switches first). |
| On open | Never request GPS. Never centre on the device. The map stays on the farm. |
| Success | Drop or move the pin to the returned coordinates; if the point is inside a paddock, attach that paddock (same rule as a tap). Optionally fly to the pin after it is set; do not do this on open. |
| No `geolocation` API | Hint `map.noGps`. No pin, no map move. |
| Permission denied, timeout, or other error | Hint `map.gpsDenied`. No pin, no map move. |
| Low accuracy (`coords.accuracy` > 50 m) | Still drop the pin. Hint `todos.gpsApproximate`: "Location is approximate (±{meters} m). You can tap the map to adjust." |
| Offline | Still try GPS (it can work without network). On failure, the same error hint. Map tiles may be missing; tile caching is out of scope. |

Reuse the farm map's `enableHighAccuracy: true` and 12s timeout.

### 2.3 Sheet, cards, filters, durable write

- Location row: keep the location `<select>` and the Map button. Show a short "Point on map" cue and **Clear pin** when a draft pin is set. Changing the dropdown does not clear the pin.
- `saveTodo` persists `locationId`, `pointLat`, and `pointLng` (null when cleared) with the rest of the todo, in **one** `runDurableWrite` (queue-first; throws; no nesting; `durable:false` only inside an outer durable write). Today's bare `store.add` / `store.update` / assignment add-remove is not acceptable for new work. Assignment sync stays inside the same write when those rows change.
- Cards (full detail): if `location_id` is set, keep the 📍 paddock name. If a point is set, also show `todos.pointOnMap` = "Point on map" (do not show raw coordinates). Compact dashboard cards stay compact (no new detail line required).
- Location filters on `#/todos` stay as they are. Point-only tasks (no `location_id`) remain under "(no location)". No new "Has pin" filter.

### 2.4 i18n (`en.json` under `todos.*`; other locales follow the repo's rule)

`mapModePaddock`, `mapModeSelectLocation`, `useCurrentLocation`, `clearPin`, `pointOnMap`, `gpsApproximate`. Reuse `map.noGps` and `map.gpsDenied`. Do not reuse `map.whereIAm` ("Where am I?") for this button.

### 2.5 Files likely touched (slice 1)

- `src/features/todos/todo-sheet.js` — Map button / draft pin, persist points, durable write.
- `src/features/todos/todo-card.js` — "Point on map" cue.
- `src/features/map/picker.js` — task-only mode toggle, Use current location, draft return. Callers in `events/`, `feed/`, `amendments/` must keep today's pick / multi behaviour.
- `src/i18n/locales/en.json` (and other locales per repo rule).
- Tests under `tests/unit/` (new file is fine, e.g. `tests/unit/features/todos/tasks-all-map-point.test.js`).
- UX §17.10–§17.11 can be updated in the code PR's docs block or a short follow-up; not required to land before Build starts.

Do not add files under a new path that overlaps #437 PR B (settings / connector / farm_settings).

### 2.6 Tests (slice 1 acceptance)

1. Task picker opens in Paddock mode for a new task; map fits farm paddocks / farm coordinates; `geolocation.getCurrentPosition` is not called on open.
2. Toggle to Select Location keeps a previously selected paddock; no pin until tap or Use current location.
3. A tap inside a paddock in Select Location sets the pin and attaches that paddock; a tap outside keeps the previous paddock (or none).
4. Toggle back to Paddock keeps the pin; a paddock tap changes `locationId` and does not move the pin.
5. Clear pin clears only the pin; Location = none clears only `location_id`.
6. Use current location is absent in Paddock mode and present in Select Location; on success it sets the pin (and paddock if inside one) without having been the open default.
7. Permission denied / missing geolocation / timeout: the documented hint, no pin, no view change.
8. Accuracy 80 m: pin is set and the approximate hint is shown; accuracy 10 m: pin is set, no approximate hint.
9. Sheet Save writes `point_lat` / `point_lng` / `location_id` in one `runDurableWrite`; create flow has no mid-picker store write.
10. Event / feed / amendment pickers still open without the task toggle or the GPS button.
11. Card detail shows "Point on map" when a pin is set, plus the paddock name when `location_id` is set.
12. Editing a task that already has a point opens the picker in Select Location with that pin.

### 2.7 Out of scope for slice 1

All assignee (slice 2); farm map "Where am I?" / `startDropTodoPin` changes; map tile caching; a "Has pin" filter; showing raw coordinates; defaulting the map to the device; changing dashboard task membership; `created_by`; todo_assignments id-space cleanup; #437 PR B / 061; #579.

---

## 3. Slice 2: All assignee (SPEC LOCKED / READY FOR BUILD)

**Authority for this slice:** Tim t1983u (the All option) and Tim **t1996s7943** (Q1 yes, Design's recommendation).

### 3.1 Behaviour

| Case | Result |
|---|---|
| **All** chip on the assignee row (`todos.assigneeAll` = "All"), first in the row | Exclusive: turning All on clears individual member chips; turning a member on clears All. |
| Saved All task | `assign_to_all = true` and **no** `todo_assignments` rows (clear any existing in the same `runDurableWrite`). |
| Personal user filter (a named member) | Shows tasks assigned to that member **or** `assign_to_all`. |
| Default All filter and dashboard open-tasks list | Unchanged set: every open task still appears. Do not retitle or re-filter the dashboard in this work. |
| Unassigned (no chips, flag false) | Keep today's meaning: visible on the default All list and dashboard; hidden on a personal filter. Do **not** backfill existing unassigned tasks as All. |
| Card avatars | All tasks show a single **All** mark, not one avatar per member. |
| New accepted member | Sees existing All tasks on their personal filter automatically, with no extra row and no edit of old tasks (Q1 locked). Invited-but-not-accepted people stay out of the chip list, as today. |
| Departed member | All tasks have no assignment rows to go stale. Personal assignments of other tasks are unchanged in this work. |
| RLS | **No change.** Visibility stays operation-scoped for accepted members. All is an app list/filter rule, not a tighter policy. Every accepted member can already read every task. |
| Until 062 is released | The All chip, the All card mark, and the personal-filter `assign_to_all` path stay hidden or inert (same held-column pattern as other staged fields). Slice 1 behaviour is unchanged until then. |

Stamp-every-current-member is **not** the design. Tim answered yes to Q1, so All is a flag on the todo, not a row per current member.

### 3.2 How All resolves for members who join later (Q1)

A task marked All is identified only by `todos.assign_to_all = true`. The save path writes that flag and deletes any `todo_assignments` rows for that todo, in one `runDurableWrite` (keep the slice 1 per-sheet-open execution key). It does **not** insert one assignment row per accepted member.

The personal filter is computed at read time:

- Include the todo if there is a `todo_assignments` row for that member's `user_id`, **or** if `assign_to_all` is true.
- Unassigned tasks (`assign_to_all` false and no assignment rows) stay hidden on a personal filter.

When a person is later accepted as a member, they immediately see every existing All task on their personal filter. No backfill job, no new `todo_assignments` rows, and no one has to open and re-save those tasks. An invited person who has not been accepted still does not appear in the chip list and does not get a personal filter of their own, as today.

That is why 062 is required, and why a stamp-every-member design was rejected: stamping would miss people who join later and would leave stale rows for people who leave.

### 3.3 Schema (held migration 062)

061 is reserved for #437 PR B (`farm_settings.connector_share_member_names`). This work does **not** depend on PR B being merged or on 061 being applied for the product behaviour. It must **not** amend 060 or 061. The next reserved number is **062**. File name: `supabase/migrations/062_todo_assign_to_all.sql`. Header comment: written only, not applied.

```sql
ALTER TABLE todos
  ADD COLUMN IF NOT EXISTS assign_to_all boolean NOT NULL DEFAULT false;

UPDATE operations SET schema_version = 62;  -- only when the apply runs; the file is held until then
```

Column: `todos.assign_to_all boolean NOT NULL DEFAULT false`. No JSONB. No extra point columns (already present from 034). **No RLS policy change** (no new policy, no rewrite of existing `todos` or `todo_assignments` policies, no assignee check added). An index is not required (small table).

**Backfill effects:** none. The `NOT NULL DEFAULT false` is enough. Existing rows stay `false`. Do not convert unassigned tasks to All. Do not stamp `todo_assignments`. The apply is additive only.

**Client / release markers (held, same pattern as 061 / 050 / 060):**

- `RELEASED_SCHEMA_VERSION` stays **60**.
- `HELD_SCHEMA_VERSIONS` includes **62**. If #437 PR B has already landed, `HELD` is `[61, 62]`; if not, `HELD` is `[62]`. Do not clear 61.
- `STAGED_COLUMNS[62] = { todos: ['assign_to_all'] }` (`todos` is already in farm backups; this is a real shape change).
- Backup migrator: when a restored backup is missing the column, add `assign_to_all = false`. If 061 is already held on main, add the 61→62 step; if not, add the 60→62 step. Once 061 lands, Build must not leave a restore path that drops either held column.
- Entity: add `assignToAll` to `src/entities/todo.js` (`FIELDS`, `create`, `toSupabaseShape`, `fromSupabaseShape`). The field is sent and the All UI is shown only once 62 is released.

**Apply / release (not this PR, not covered by t1928u / t1929u):** 062 stays held until a **Tim card plus a verified backup**, then apply, then a schema release that raises `RELEASED` to include 62 and clears 62 from `HELD` (the rel59/rel60 pattern). If 061 is present and still unapplied, apply 061 first under its own card and backup, then 062. Build does not apply 062 in the slice 2 PR.

### 3.4 Files and tests

Files: `todo-sheet.js` (All chip, exclusive save, same per-sheet-open durable key as slice 1), `todo-card.js` / `todos/index.js` (filter + All mark), `entities/todo.js`, `src/data/schema-release.js` and the backup migrator, `supabase/migrations/062_todo_assign_to_all.sql` (held), `en.json` (`todos.assigneeAll`), entity and list tests.

Tests (slice 2 acceptance):

1. All is exclusive with a member chip (on and off in both directions).
2. Save of an All task writes `assign_to_all` true and zero assignment rows, in one `runDurableWrite`.
3. Turning All off and choosing a member writes `assign_to_all` false and the member's assignment row, in one durable write.
4. The personal filter includes All tasks and excludes unassigned tasks.
5. The default All filter still lists unassigned tasks. The dashboard open-tasks list is unchanged.
6. After a new accepted member is added, that member's personal filter includes an existing All task with no extra `todo_assignments` row and with no edit of the todo.
7. Existing unassigned fixtures do not flip to All (default false).
8. The All chip, All card mark, and personal-filter All path are hidden or inert while 62 is held / unreleased.
9. 062 adds the column with default false (SQL / fixture only, not a prod apply). `RELEASED` stays 60; `STAGED_COLUMNS[62]` and the backup migrator are present. No RLS files change.
10. Card detail of an All task shows the All mark, not one avatar per member.

---

## 4. Migration call

| Part | Migration? |
|---|---|
| Slice 1 — Paddock / Select Location toggle, drop a point, Use current location, persist pin, card cue | **No.** Uses existing `todos.location_id`, `point_lat`, `point_lng` (034). On main (PR #608). |
| Slice 2 — All assignee | **Yes, 062:** `todos.assign_to_all boolean NOT NULL DEFAULT false`. No RLS change. No backfill. Held until a Tim card + verified backup + schema release. |
| Device GPS | **No.** |

---

## 5. Tim-only question

**Q1 (locked, t1996s7943, 12:41 PM ET).** When a new person joins the farm, should they automatically see tasks that were marked All?

- Tim: "Yes, new people who join later should see tasks marked All (Design's recommendation)".
- **Locked design:** All is a flag on the todo (`assign_to_all`), not a row per current member. A later accepted member sees those tasks on their personal filter with no backfill. This is why 062 is required.

Everything else was already decided: All is exclusive with individual assignees; unassigned stays unassigned; a task may have both a paddock and a point; the map default is Paddock (farm view, no GPS); Use current location exists only in Select Location; mode switches do not clear the other value; slice 1 needed no migration.

---

## 6. Review (Design S1–S8) and PR block

Design reviews S1–S8 strictly.

For the **slice 2** PR, pay particular attention to:

| Gate | What to check | Pass when |
|---|---|---|
| **S1 Behaviour** | All chip, exclusivity, filters, card mark, later member, hidden until 62 is released. | Tests 1, 4–8, and 10. Q1 dynamic resolve (section 3.2) is implemented; no stamp-every-member path. |
| **S2 Migration 062** | Held additive file + release markers + backup migrator. No RLS change. | Default false; no backfill; 060 and 061 files (if present) are byte-unchanged; `STAGED_COLUMNS[62]` and the backup migrator are correct; `RELEASED` stays 60; `HELD` includes 62 and does not drop 61. |
| **S3 Entity** | `assignToAll` mapping. | Field round-trips; it is not sent while 62 is unreleased. |
| **S4 Durable write** | One `runDurableWrite` per Save; per-sheet-open key from slice 1 is kept. | All save clears assignment rows inside the same write; a second edit still persists; rollback leaves no receipt that blocks a retry. |
| **S5 Filters** | Personal vs default All vs dashboard. | Tests 4–6. Dashboard membership is unchanged. |
| **S6 i18n** | `todos.assigneeAll` = "All". | Key present and used; no hard-coded label for the chip. |
| **S7 Docs** | Brief link, docs block, OPEN_ITEMS / changelog. | Docs block line below. `Refs` or `Closes` as specified. |
| **S8 Tests** | The ten acceptance tests above. | All present; 062 is not applied in the PR. |

Code PRs merge on Design PASS (Tim t1927u). Slice 2 PR body: **`Closes #600`** (slice 1 is on main and Q1 is locked). Link this brief (`session_briefs/TASKS_ALL_AND_MAP_POINT_2026-12-04.md`). Docs block line for slice 2: **"Held migration 062 `todos.assign_to_all boolean NOT NULL DEFAULT false`; no RLS change; no backfill; apply needs a Tim card + verified backup + schema release."**
