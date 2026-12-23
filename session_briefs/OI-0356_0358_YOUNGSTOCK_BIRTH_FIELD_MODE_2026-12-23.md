# OI-0356 · OI-0357 · OI-0358 — Youngstock / Field Mode & Animal screen bundle (build brief, rev 2, 2026-12-23)

**Status:** **READY FOR BUILD** (0 open questions). Queue immediately behind `#630` Option B (user sign up first per Tim `t2598u`, Dec 23 7:41 AM ET).
**Queue:** Item #1 of Tim's unpaused queue, `t2592u`, Dec 23, 2026, 6:57 AM ET: *"Let's do the young stock and the rest you listed afterwards except for 0221 …"*
**Inspected:** `/workspace/forgejo-gtho-v2`, a worktree at `main` `43fcb58ce109a6fbfa114bcf7fb2f79eeb5e4a94` (clean; the only untracked file is `heat-controls.pre762.js`, which was already there). Read only. No app code edited.

**Tim's words (verbatim):**
- `t2573u`, Dec 21, 11:37 AM ET: *"Also couple notes- assign unattached you got k should be an option on field mode like everything else, not hard coded. Also we need a way to record a birth from field mode as well. In the flow we need to capture whether it’s assigned to a dam and enter the record per usual, or allow for unassigned. The. Later the user can use assign flow to attach it"*
- `t2575u`–`t2576u`, Dec 21, 11:38 AM ET: *"Same functionality available from buttons on the desktop detail mode as well"* / *"In animal screen"*

**Step 1 rules applied:** one branch for this stream; docs bundled in the code PR (Rule 5); open questions settled before ready-for-build (Rule 5); block only on a real user-facing bug, failed gate or wrong shipped doc (Rule 4).

---

## 1. Scope

| In this bundle | Not in this bundle |
|---|---|
| **OI-0356:** "Assign newborn to dam" becomes a configurable Field Mode tile in Settings → Field Mode Modules. The hard-coded full-width button goes away. | Changing the Assign flow itself (babies picker, dam picker, write, refusals). It stays as OI-0353 built it. |
| **OI-0357:** a new "Record a birth" entry in Field Mode. It asks whether the newborn has a dam. With a dam, it opens the existing Record Calving sheet for that dam. Without a dam, it saves an unassigned newborn, which Assign to dam can attach later. | Changing Record Calving, Add animal, Edit animal save rules, the dam ↔ calving sync, or lot lambing. |
| **OI-0358:** the same two actions ("Assign newborn to dam" and "Record a birth") as buttons on the Animals screen in detail mode, on desktop and phone. | Field Mode settings for the Animals screen buttons (Tim asked for buttons there, not options). Connector / Farm Assistant changes. |
| Docs bundled in the PR (§8) | Any migration or schema release (§5). |

One PR for all three items, because they share the same entry points and sheets.

---

## 2. Code facts at `43fcb58c`

### 2.1 Field Mode options (configurable tiles)
- `src/features/field-mode/index.js:34-46`: `FIELD_MODULES` lists the offered tiles: `feed`, `move`, `harvest`, `feedcheck`, `surveybulk`, `surveysingle`, `animals`, `heat`, and the dairy-only `milkpickup` and `feedcalves` (`dairy: true`).
- `:48` `FIELD_MODULES_DEFAULT = ['feed', 'harvest', 'surveybulk', 'animals']`. `:50` `FIELD_MODULES_DAIRY_DEFAULT = ['milkpickup', 'feedcalves']`, which is added only for users who never customised, while dairy is visible.
- `:53-64` `availableFieldModules()` and `resolveFieldModuleKeys(savedKeys, dairyVisible)`. When `savedKeys` is null (never customised), the defaults apply. Otherwise the saved list is filtered to the offered keys. **The saved list is a plain list of enabled keys, with no record of which keys existed when the user saved it.**
- `:67-71` `getActiveModuleKeys()` reads `userPreferences.fieldModeQuickActions` for the signed-in user.
- `:136-153` `renderTileGrid()` draws the active tiles **in `FIELD_MODULES` order**, not saved-list order. `:155-168` `handleModuleTap(key)` switches on the key.
- `:129` re-renders the grid on `userPreferences` changes.
- Settings: `src/features/settings/index.js:561-595` `renderFieldModulesCard()`. It shows one On/Off pill per offered module. On toggle, `baseKeys = prefs.fieldModeQuickActions || activeKeys`, then it adds or removes that one key and writes `update('userPreferences', …, 'user_preferences')`. So the first toggle by a never-customised user saves the defaults plus or minus that key, and keys the user did not touch are kept as they were.
- Storage: `user_preferences.field_mode_quick_actions text[]`, nullable, **no CHECK on the values** (`supabase/migrations/001_d1_operations_farms.sql:210`). Entity `src/entities/user-preference.js:11`. RLS is per user (`001`, `057`). **A new key needs no migration.**

**How existing options behave by default:**
| Module | In default list? | Never customised | Customised list |
|---|---|---|---|
| feed, harvest, surveybulk, animals | yes | on | only if saved |
| move, feedcheck, surveysingle, heat | no | **off** | only if saved |
| milkpickup, feedcalves (dairy) | dairy default | on while dairy visible | **not added automatically** when dairy becomes visible later |

So a newly offered module does not appear for users who already customised their tiles, and an optional module not in the defaults is off for everyone until it is turned on.

### 2.2 Current "Assign unassigned youngstock" (OI-0353, PR #766, `e3001f6f`)
- `src/features/field-mode/index.js:99-107`: a hard-coded full-width `btn btn-outline` **"Assign newborn to dam"** (`data-testid="field-mode-assign-newborn"`), placed right after the tile grid (`field-mode-tiles-wrap`) and before events. It calls `openAssignBabySheet({ operationId })`. OI-0353 chose this on purpose: *"Always shown; not part of the configurable quick actions, so customised tile lists keep it."* Tim's `t2573u` overrides that.
- `src/features/animals/dam-assignment.js`:
  - `:38` `isUnassignedNewborn`: same operation, not bulk, active, no cull date, no dam, no calving row with this calf, class role calf/lamb/kid/young.
  - `:246` `assignBabyToDam`: one `runDurableWrite`, sets the baby's `damId` (and birth date if missing), then `applyCalvingLinkSync` creates the dam's calving row and clears Confirmed bred (Hs0). The heifer → cow prompt follows.
  - `:395` `openAssignDamSheet(baby, options)`: dam picker.
  - `:569` `openAssignBabySheet(options)`: "Which newborn?" babies picker with species chips. After a successful assign it reopens while unassigned babies remain.
- Edit animal: `src/features/animals/index.js:2434-2449` shows **"Assign to dam"** (`animal-assign-dam`) only on a saved unassigned newborn.
- Labels: `src/i18n/locales/en.json` `fieldMode.assignNewborn` "Assign newborn to dam" (`:2413`), `assignBabyTitle` (`:2414`), `assignBabyNone` (`:2415`), `animal.assignToDam` (`:1426`).
- Test that pins the hard-coded button: `tests/unit/oi-0353-herd-field-workflow.test.js:412-425`. It checks the button text, that it is the next sibling after the tile grid, and that events follow it.

### 2.3 Birth recording today
- **Record Calving** (`src/features/health/calving.js:33` `openCalvingSheet(dam, operationId, options)`). **It always starts from a dam.** Entry is Edit animal → Calving history → "+ Record calving", females only (`src/features/animals/index.js:2670-2676`). Assistant review also opens it (`src/features/assistant/farm-ui.js:21`).
  - Fields: date (default today, `:68`), stillbirth, calf tag, sex (default female), birth weight (optional), calf class (newborn classes of the dam's species, `calving-defaults.js`), calf group (the dam's one open group, else blank), sire (Sr0 default), dried off (dairy), notes.
  - Save (`:258-360`): creates the calf (`birthDate` = date, `damId` = dam), an optional weight record (`source: 'calving'`), an optional group membership (`reason: 'calving'`, plus `maybeSplitForGroup`), one `animal_calving_records` row, and clears the dam's Confirmed bred. It then shows Tw0 "Add another calf/lamb/kid". One `runDurableWrite` per offspring.
  - Stillbirth with no tag creates no calf.
- **Add animal** (`src/features/animals/index.js:2136` `openAnimalSheet(null, operationId, farmId)`, from "+ Add animal" at `:602`). This is how an unassigned newborn is recorded today: pick a newborn class, leave Dam "— unknown —", and the OI-0353 hint shows (`:2420-2432`).
  - Birth date is optional when no dam is set (`:2385-2398`). A dam set without a birth date is refused (`:3128-3134`).
  - **A recorded weight is required on add** (`:3163-3176`). If the class has a default weight, a confirm offers it. Otherwise the save is refused with `animal.recordedWeightRequired`.
  - When a dam is set, `syncCalvingRecordForAnimal` creates the calving row (`:3201-3210`). With no dam, no calving row is written.
  - The Add animal sheet DOM is created on `document.body` on demand (`ensureAnimalSheetDOM`, `:2128-2131`), so it can open from Field Mode.
- **Unassigned representation:** `animals.dam_id` is nullable (`003_d3_animals_groups.sql:58`), and `birth_date` is nullable (`:61`). `animal_calving_records.dam_id` is **NOT NULL** (`009_d9_livestock_health.sql:277`; entity `animal-calving-record.js:6,38`). So an unassigned newborn is just an `animals` row with no dam and a newborn class. No calving row exists until it is assigned.
- Offline: store writes go to the local sync queue and flush later. `runDurableWrite` (`src/data/store.js:81-106`) commits all-or-nothing and rolls back on failure. Both existing paths work offline.

### 2.4 Animals screen (desktop detail mode)
- `src/features/animals/index.js:93` `renderAnimalsScreen`. Layout top to bottom: filter chips (`filterWrap`), config row (Classes / Treatments / AI Sires, `:607-612`), groups card, showing line, animal list.
- The search / Reset / Clear search row ends with **"+ Add animal"** (`:583-604`, `.animals-filter-actions`).
- "Print preg-check worksheet" sits in the status chip row (`:498-508`).
- There is one Animals layout for desktop and phone. Field Mode hides the nav chrome but uses the same screens. There is no separate "desktop detail" component. "Desktop detail mode" in `t2575u` means the normal (non-Field-Mode) app, and `t2576u` says "In animal screen".

### 2.5 Schema
- `src/data/schema-release.js:25` `RELEASED_SCHEMA_VERSION = 72`, `:172` `HELD_SCHEMA_VERSIONS = []`. The latest migration is `supabase/migrations/072_connector_batch_transfer.sql`.

---

## 3. Current vs desired

| Item | Current (`43fcb58c`) | Desired |
|---|---|---|
| **OI-0356** | Field Mode home always shows a full-width "Assign newborn to dam" button under the tiles. It is not in Settings → Field Mode Modules. | "Assign newborn to dam" is a normal Field Mode tile in the grid, listed in Settings → Field Mode Modules with an On/Off pill like every other tile. The hard-coded button is removed. Tapping the tile opens the same "Which newborn?" picker. **Default state: §9 (Tim).** |
| **OI-0357** | Field Mode has no way to record a birth. The Animals tile goes to `#/animals`, where Record Calving is inside a female's Edit sheet and unassigned newborns go through + Add animal. | A "Record a birth" Field Mode tile (configurable, **off by default**, like heat / move / feed check). It opens the birth flow: "Does this newborn have a dam?" → **Yes** → pick the dam → the existing Record Calving sheet for that dam ("enter the record per usual"). **No, dam unknown** → unassigned newborn form → saved with no dam → shows up in "Which newborn?" for Assign later. |
| **OI-0358** | On the Animals screen, Assign to dam is only inside the Edit sheet of an unassigned newborn. Record Calving is only inside a female's Edit sheet. | The Animals screen gets two buttons, **"Assign newborn to dam"** and **"Record a birth"**, opening the same shared sheets as Field Mode. Shown on desktop and phone in detail mode. |

---

## 4. Build contract

### 4.1 Field Mode modules (OI-0356, OI-0357)
1. Add to `FIELD_MODULES` (`field-mode/index.js:34`):
   - `{ key: 'assignnewborn', icon: '🐄', labelKey: 'fieldMode.assignNewborn' }`. The label stays **"Assign newborn to dam"**.
   - `{ key: 'recordbirth', icon: '🐣', labelKey: 'fieldMode.recordBirth' }`, a new label **"Record a birth"**.
   - Place both after `animals` and before `heat`, so animal tiles sit together. Tile and Settings order follow `FIELD_MODULES`.
2. `handleModuleTap`: `assignnewborn` → `openAssignBabySheet({ operationId: opId })`. `recordbirth` → `openRecordBirthSheet({ operationId: opId, farmId })` (§4.3).
3. Remove the hard-coded button (`:99-107`). Nothing sits between the tile grid and the events section any more.
4. Settings → Field Mode Modules lists both new tiles automatically, because it loops `availableFieldModules()`. Make sure the toggle keeps unknown keys in `baseKeys` (it already does), so an off-marker (§4.2) survives other toggles.
5. Subscribe: the grid already re-renders on `userPreferences`. Also keep `animals` / `animalClasses` subscriptions as they are.

### 4.2 Defaults and saved lists
- `recordbirth`: **off by default**. It is not in `FIELD_MODULES_DEFAULT`. Customised users do not get it until they turn it on. This matches move, feed check, single survey and heat.
- `assignnewborn` (**LOCKED — Option A**, Tim `t2594s10206`, Dec 23 2026, 7:41 AM ET, verified in Orchestrator transcript: *"Keep \"Assign newborn to dam\" on for everyone (including users who already customized Field Mode) until they turn it off in Settings."*):
  - Never customised (`fieldModeQuickActions` null): add `assignnewborn` to the default list.
  - Customised list: treat `assignnewborn` as **on** unless the saved list holds the off-marker `"assignnewborn:off"`.
  - Turning it off in Settings removes `assignnewborn` and adds `"assignnewborn:off"`. Turning it on removes the marker and adds `assignnewborn`.
  - `resolveFieldModuleKeys` drops any key ending in `:off` from the rendered keys. The marker is never rendered and is never sent anywhere except inside this user's own preference array.
  - No migration and no data rewrite. The marker lives in the existing `text[]`.

### 4.3 Record a birth flow (OI-0357), shared by Field Mode and the Animals screen
New module `src/features/animals/birth-flow.js`. It exports `openRecordBirthSheet({ operationId, farmId })`. Build its sheet DOM on `document.body` with `ensureSheetDOM`, like `dam-assignment.js`.

**Step 1: "Record a birth"** (`data-testid="record-birth-sheet"`)
- Question: **"Does this newborn have a dam?"**
- Two choices: **"Yes, pick the dam"** (`record-birth-has-dam`) and **"No, dam unknown"** (`record-birth-no-dam`).
- Cancel closes the sheet.

**Step 2a: dam known → "Which dam?"** (`record-birth-dam-sheet`)
- Lists active individual females in the operation that are not bulk and not in a newborn class (calf/lamb/kid/young). This is the same eligibility as `isEligibleDam(…, { showAll: true })` in `dam-assignment.js:58`, without a baby.
- Species chips All / Beef Cattle / Dairy Cattle / Sheep / Goats, only for species the farm has classes for, and only when there is more than one. Plus a search by tag or name.
- Sort: confirmed bred first, then tag or name in natural order.
- Each row shows the tag or name, class, group, and "Confirmed bred" when ticked.
- **Back** returns to Step 1.
- Picking a dam closes this sheet and calls the existing `openCalvingSheet(dam, operationId)` unchanged. That sheet keeps all its fields, validation, stillbirth handling, Tw0 "Add another", the heifer prompt and Hs0.
- Empty list: “No adult females are on file. Choose ‘No, dam unknown’ to record the newborn now.”

**Step 2b: dam unknown → "Newborn with no dam"** (`record-birth-unassigned-sheet`)
- Fields, in this order:
  1. **Birth date**: default today, required (it is a birth). Not in the future.
  2. **Class**: required. Non-archived classes with role calf, lamb, kid or legacy young, labelled "name (Species)" when more than one species. Default: the oldest non-legacy newborn class when the farm has newborn classes of only one species group; otherwise blank. Use `newbornClassesFor` with an unknown-species dam (`calving-defaults.js:42`).
  3. **Tag** (optional), **Sex** (Female / Male, default Female, as in Record Calving).
  4. **Birth weight** (optional, farm units). It is optional here as in Record Calving. The Add animal required-weight rule is not applied.
  5. **Group** (optional, default "No group").
  6. **Notes** (optional).
- Hint under the title: "Saved with no dam. Use Assign newborn to dam later to attach it."
- **Back** returns to Step 1.
- **Save** writes one `runDurableWrite(JSON.stringify([operationId, 'record-birth', crypto.randomUUID(), 1]), …)`:
  - `AnimalEntity.create` with `operationId`, `tagNum`, `sex`, `classId`, `birthDate`, `damId: null`, `notes`, then `add('animals', …)`.
  - A weight record when a weight was entered (`source: 'manual'`, converted to kg like Add animal).
  - A group membership when a group was picked (`dateJoined` = birth date, `reason: 'initial'`), plus `maybeSplitForGroup(groupId, getLocalTodayStr())` as Record Calving does.
  - **No `animal_calving_records` row**, because `dam_id` is NOT NULL and there is no dam.
- Validation, inline, nothing written on error:
  - "Enter the birth date." / "The birth date can't be in the future."
  - "Pick the newborn's class." Class must be a listed newborn class.
  - Invalid weight (not a number, or ≤ 0) → the existing `manualEntry.invalidNumber`.
  - Group must exist and not be archived.
- After save: toast **"{Calf|Lamb|Kid|Newborn} saved with no dam. Use Assign newborn to dam to attach it later."** The noun follows the chosen class (`babyLabel` / `newbornNoun`). Then show Tw0-style **"Add another"** (resets tag, sex, weight, notes; keeps date, class, group) and **"Done"**.
- The saved newborn meets `isUnassignedNewborn`, so it appears in "Which newborn?" and gets "Assign to dam" on its Edit sheet.

**Field Mode return:** the same close behaviour as the existing Assign sheets (Cancel / Done closes back to Field Mode home). Do not add new navigation.

### 4.4 Animals screen buttons (OI-0358)
- Add the two buttons in the `.animals-filter-actions` row (`index.js:583-604`), next to **"+ Add animal"**, on the same side. Style `btn btn-outline btn-xs`, `white-space: nowrap`. The row already wraps on narrow screens.
  - **"Assign newborn to dam"** (`data-testid="animals-assign-newborn"`) → `openAssignBabySheet({ operationId })`.
  - **"Record a birth"** (`data-testid="animals-record-birth"`) → `openRecordBirthSheet({ operationId, farmId })`.
- Always shown on the Animals screen, including when the Culls filter is on. Not tied to Field Mode settings.
- The existing per-animal "Assign to dam" (Edit sheet) and "+ Record calving" (female Edit sheet) stay unchanged.
- When the Animals screen is open inside Field Mode (Animals tile), the buttons show too. They open the same sheets, so this is harmless and keeps one layout.

### 4.5 Errors and offline
- All writes go through the store (local first, sync queue), so every path works offline like Record Calving and Assign do today.
- A failed durable write rolls back everything in that save and shows the error inline in the sheet. The sheet stays open with the entered values.
- Refusals use farm words (farmer-facing copy rule, `GENERAL_RULES.md`). No ids, table names or codes.

### 4.6 Tests (Vitest)
New `tests/unit/oi-0356-0358-youngstock-birth.test.js`:
1. `FIELD_MODULES` contains `assignnewborn` and `recordbirth`. `recordbirth` is not in the defaults.
2. `resolveFieldModuleKeys`: `recordbirth` is off for null and absent from customised lists. `assignnewborn` follows the §9 answer (A or B), including the off-marker filtered out of rendered keys under A.
3. Field Mode home: no `field-mode-assign-newborn` hard-coded button. The tiles `field-mode-tile-assignnewborn` / `field-mode-tile-recordbirth` appear only when enabled, and tapping them opens `assign-baby-sheet` / `record-birth-sheet`.
4. Settings card lists both new modules. Toggling `recordbirth` on for a never-customised user saves the defaults plus `recordbirth`. Under A, toggling `assignnewborn` off writes the off-marker, and another toggle keeps it.
5. Birth step 1 shows both choices. "Yes, pick the dam" lists eligible adult females only (no males, bulk lots, newborn classes, culled or inactive), and picking one opens the calving sheet for that dam (`calving-sheet-date` present).
6. "No, dam unknown" save writes one animal with `damId` null, the birth date, class, sex and tag; an optional weight record; an optional membership. **Zero** `animal_calving_records` rows. The saved animal passes `isUnassignedNewborn` and appears in `listUnassignedBabies`.
7. Unassigned validation: blank birth date, future birth date, blank class and bad weight are refused, with nothing written. A missing weight is allowed.
8. A failed write (simulate a store error) leaves no partial animal, weight or membership.
9. Animals screen shows `animals-assign-newborn` and `animals-record-birth`, and each opens its sheet. The per-animal "Assign to dam" and "+ Record calving" are unchanged.

Update `tests/unit/oi-0353-herd-field-workflow.test.js:412-425`: the hard-coded button assertions become tile assertions under the §9 default.

Full suite on Orchestrator's box: `/workspace/gtho-test/run-pr.sh <PR|SHA>`, in UTC and America/New_York. These are date-sensitive forms (birth date default today), so run both zones.

### 4.7 Playwright screenshots for Design UI review
Put them in the PR or a linked file (Step 1 Rule 2):
1. Field Mode home at 390 px with the default tiles after this change (shows whether Assign newborn is on).
2. Field Mode home at 390 px with both new tiles turned on.
3. Settings → Field Mode Modules at 390 px and 1280 px, showing both new rows.
4. Record a birth step 1; step 2a dam list; Record Calving opened from it.
5. Step 2b unassigned form; the saved toast with Add another / Done; one validation error.
6. Animals screen at 1280 px and 390 px, showing the two new buttons beside "+ Add animal" with no overflow or clipped labels.

---

## 5. Schema / migration impact

**None.**
- New Field Mode keys go into the existing `user_preferences.field_mode_quick_actions text[]`, which has no CHECK constraint (`001:210`). The optional off-marker (Option A) is also just a string in that array.
- The unassigned newborn is an `animals` row with `dam_id` NULL, which is already allowed (`003:58`). Weight and membership use existing tables.
- The dam-known path uses the unchanged Record Calving writes.
- No migration, no `operations.schema_version` change. `RELEASED_SCHEMA_VERSION = 72` and `HELD_SCHEMA_VERSIONS = []` stay as they are. No `gtho-mcp` or `gtho-onboarding` redeploy. No prod data write, so no Tim card for go-live beyond the normal web deploy.

---

## 6. Docs bundled in the code PR (Step 1 Rule 5)
- `OPEN_ITEMS.md`: OI-0356, OI-0357 and OI-0358 move from **PAUSED** to in progress, then shipped, with this brief's path and the §9 answer. Update the checkpoint line for Tim's unpause (`t2592u`).
- `PROJECT_STATUS.md`: replace the "paused pending backlog review" line for OI-0356–0358 with the queue state.
- `PROJECT_CHANGELOG.md`: one row for the PR.
- `V2_UX_FLOWS.md`: §14.7a "Field Mode" paragraph (the button is no longer always shown), §16.3 / §16.4 (tile table rows for `assignnewborn` and `recordbirth`, defaults), a new §14.7c for Record a birth (dam known / dam unknown), and the Animals screen buttons.
- `src/data/release-notes.js`: farmer-visible change, so add plain-language highlights on the ship-date entry (AGENTS.md release-notes rule). For example: “Field Mode: ‘Assign newborn to dam’ is now a tile you can turn on or off in Settings → Field Mode Modules.” / “‘Record a birth’ lets you record a newborn from Field Mode or the Animals screen, with its dam or with no dam for now.” Adjust the Assign line to the §9 answer.
- `session_briefs/OI-0356_0358_YOUNGSTOCK_BIRTH_FIELD_MODE_2026-12-23.md`: copy of this brief.
- PR body `## Docs` block: link the brief path.

---

## 7. Out of scope
Changes to the Assign flow rules, Record Calving, Add animal, Edit animal, lot lambing, the preg-check worksheet, connector tools, and every other queued item.

## 8. Design rulings (locked unless Tim says otherwise)
- R1: The Assign tile keeps the label "Assign newborn to dam" and opens the unchanged OI-0353 picker.
- R2: "Record a birth" is a configurable Field Mode tile, off by default, like the other optional tiles.
- R3: Dam known → the existing Record Calving sheet for the picked dam, unchanged. Dam unknown → an unassigned newborn saved as an `animals` row with no dam, birth weight optional, class required so it qualifies for Assign.
- R4: The Animals screen buttons are always shown in detail mode, on desktop and phone, next to "+ Add animal".
- R5: No migration.

## 9. Open questions for Tim

**None — all decisions locked.**
- **Q1 (`OI-0356` default): ANSWERED — Option A** (Tim `t2594s10206`, Dec 23 2026, 7:41 AM ET, verified in Orchestrator transcript): keep `"Assign newborn to dam"` on for everyone (including users who already customized Field Mode) until they turn it off in Settings (using the `"assignnewborn:off"` marker).
