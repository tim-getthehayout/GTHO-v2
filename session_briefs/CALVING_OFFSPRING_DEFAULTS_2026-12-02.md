# Calving: offspring class and group defaults from the dam, species-filtered class picker, bred state on calving

**Status:** PROPOSED. Needs Tim's lock card (section 5). Not ready for Build until the card is answered.
**Issue:** filled in by the Forgejo issue (title "Calving: offspring class/group defaults from dam, species-filtered class picker, clear bred date on calving").
**Source:** Tim, 2026-12-02 5:21-5:23 AM ET, via Orchestrator. Add-ons: (1) offspring class defaults from the dam's species, (2) offspring defaults to the dam's current group, (3) the class picker shows only classes relevant to the species ("today a calving lets you pick lamb"). Bug: "the confirmed bred date should have emptied".
**Base:** main `9c1a88c`.
**Schema / migration:** **None.** `animal_classes.species` already exists, is `NOT NULL`, and is checked against five values, so no class-to-species link is needed (section 3). No backup or DB yes is involved.
**Queue and PR split (Build + parent, 2026-12-02):** the stale-date bug is its own small PR, already locked by Build's diagnosis. These add-ons are a separate PR after #533 C. They do not share a PR (section 7).

## 1. Current behaviour (read-only, main `9c1a88c`, prod SELECT-only 2026-12-02)

**Calving sheet** (`src/features/health/calving.js`, entry from Edit Animal "+ Record calving" `animals/index.js:2605`, females only, and from the assistant via `assistant/farm-ui.js:21`):

| Piece | Today | Ref |
|---|---|---|
| Class list | every non-archived class of **every species** whose role is `calf`, `lamb`, `kid` or `young`. The dam's species is never used | `calving.js:43`, `:93`, `:95-98` |
| Class default | none ("—") | `calving.js:96` |
| Group list | every non-archived group | `calving.js:44`, `:103-107` |
| Group default | none ("No group"). The dam's current group is not read | `calving.js:104` |
| Dam species | read only to show the dried-off field (`dam.classId` -> class `species === 'dairy_cattle'`) | `calving.js:45-46` |
| Calf sex | Female / Male buttons, default female. Class is not linked to sex | `calving.js:70-84` |
| One save | creates one calf, one weight record, one membership (if group and not stillbirth), one `animal_calving_records` row, then clears the dam's `confirmedBred` | `calving.js:148-205` |
| Twins | no support. The sheet makes one calf per save. UX §14.7 note: "Twins — see second record" | UX §14.7 |
| Heifer dam | optional prompt "Reassign dam class? (heifer -> cow)" picks the first cow class of the same species | `calving.js:216-221` |
| Assistant | same sheet, `calfClassId` and `calfGroupId` are bound review fields. `inputField.set` writes `select.value`; a value not in the option list leaves the select blank | `calving.js:231`, `calving-entry-fields.js:4`, `entry-review.js:81-84` |

**Already specified, never built:** UX §14.7 says Calf class is "auto-selected from sex + species defaults, suggested ... 'Heifer calf' for female cattle", Calf group is "dam's current group", and an info banner shows "Calf will be added to [Group Name]". None of this is in the code.

**Other class pickers (not species-filtered):** Edit Animal class select lists **every** class including archived (`animals/index.js:2119`, `:2182-2184`). Settings class form picks species then a role from the seed roles of that species (`animals/index.js:1696-1711`). v1 import maps everything to `beef_cattle` (`data/v1-migration.js:265-287`). There is no spreadsheet/CSV animal import in the app (grep: only `settings/v1-import.js`).

### 1.1 Species and class model

- `animal_classes`: `id`, `operation_id`, `name`, `species` (`NOT NULL`, CHECK in `beef_cattle, dairy_cattle, sheep, goat, other`, migration 003), `role` (free text, `NOT NULL`), `archived`, `weaning_age_days`, DMI and excretion rates. **No sex field.** Entity `src/entities/animal-class.js:3-21`, species list `:21`.
- Seed roles (`features/onboarding/seed-data.js:62-87`): beef and dairy cattle `cow, heifer, bull, steer, calf`; sheep `ewe, ram, wether, lamb`; goat `doe, buck, wether, kid`. Exactly **one newborn role per species**: `calf`, `calf`, `lamb`, `kid`. The newborn class is **not** sex-specific. Heifer, Steer and Bull are the older, post-calf classes.
- Custom farm classes: Settings can add a class for any species. Role is chosen from that species' seed roles (`:1699-1711`), so a custom class can only share a seed role (for example a second "Bottle calf" with role `calf`). Species and role are locked after create (`:1849-1851`). `other` has no seed roles, so an `other` class gets role `—` and fails validation (`animal-class.js:52`): in practice no `other` class can exist.
- `animals.sex` is `female` or `male`; `animals.class_id` is nullable (`animal.js:8,12`). An animal's species is only known through its class.
- Groups: `groups.archived_at` (NULL = active, `entities/group.js:14-16`). `animal_group_memberships` has `date_joined`, `date_left` (open = NULL). One open membership per animal is **app-enforced only**, no DB constraint (SCHEMA §3.4, line 651).

### 1.2 Prod census (SELECT-only, 2026-12-02 ~5:30 AM ET)

Two operations, both schema 56, **20 classes total, 20 linked to a species, 0 with NULL species, 0 archived.**

| Operation | beef_cattle | dairy_cattle | sheep | goat |
|---|---|---|---|---|
| Down East Beef and Lamb (`ef11ee62`) | Bull, **Calf** (205d), Cow, Heifer, Steer | none | Ewe, **Lamb** (90d), Ram | Buck, Doe |
| Down East Dairy (`b95da782`) | none | Dairy bull, **Dairy calf**, Dairy cow, Dairy heifer, Dairy steer | Ewe, **Lamb**, Ram | Buck, Doe |

- Newborn-role classes: **4** (`Calf`, `Lamb`, `Dairy calf`, `Lamb`). **There is no Kid class and no goat wether in either operation.** Prod has 2 Does per operation and 0 Bucks. So a goat calving would have an empty picker with the species filter on.
- The Dairy operation shows the same head counts as Beef and Lamb for sheep, goat and cattle classes, so it looks like a clone or test copy. Both operations were read; the census above counts them separately.
- Calves in prod with a dam: Calf class 13 (6 female, 7 male in Beef op), Heifer 12 (female), Steer 11 (male); Dairy: Dairy calf 11 (5 F, 6 M), Dairy heifer 12, Dairy steer 11. So **one "Calf" class is used for both sexes**; Heifer and Steer are what calves are re-classed to after weaning. Evidence for rule Cl0.
- Latest calving (Dec 1 2026, dam Y75, calf 2613, male): class **Calf**, group **Cow-Calf Herd** (same as the dam). Tim picked exactly what the defaults would have chosen.
- Memberships: 0 animals with more than one open membership; 0 open memberships in an archived group (12 groups archived); 0 active females without an open membership.
- Calving records: 70, 0 stillbirths.

## 2. Bred state on calving (cites the separate bug fix)

**Bug and fix are owned by Build and ship as their own small PR** (diagnosis on main `9c1a88c`: the four callers `calving-sync.js:72`, `:103`, `:162` and `calving.js:205` write `confirmedBred: false` and leave `confirmedBredDate` set; `store.update` merges only changed fields, `store.js:273`; the push violates `animals_confirmed_bred_date_check`, `confirmed_bred = true OR confirmed_bred_date IS NULL`, which is live on prod). Fix: `animal.js` helper (not true means date null) at `toSupabaseShape`, `create()` and `validate()`, the four callers clear both, plus a push-shape heal for letters already queued. This is **Q2 of `CONFIRMED_BRED_DATE_2026-11-18.md`** (Tim, 2026-11-18, "calving clears both tick and date") that was never fully built. Nothing in this brief changes that PR. Prod SELECT at 5:26 AM ET showed Y75 (Beef op) now `confirmed_bred = false`, date NULL, updated 10:26 UTC, 13 minutes after the calf and calving record landed at 10:13 UTC: consistent with the dam write being rejected first, then corrected.

**What other state exists on a dam, and what to do on calving** (this brief's question):

| State | Stored or derived | Today | Proposed |
|---|---|---|---|
| `confirmed_bred`, `confirmed_bred_date` | stored on `animals` | tick cleared, date left (bug) | both cleared (the separate fix). Same rule for **every** path that creates a calving record for the dam: the sheet, assistant, and calf-to-dam link in Edit Animal (UX §14.7 step 6) |
| Bull exposure intervals (OI-0243) | **derived** at read time from group/event overlap, not stored (`calcs/bull-exposure.js:292` (`deriveBullExposureIntervals`)) | nothing to clear. But Pregnancy Check membership uses the whole exposure union start (`isPregnancyCheckMember`, `:549-575`) with only a "days since calving" gate | see **Ex** below |
| Preg-check due / due band | **derived** (`dueBandForFemale`, `:593-655`) | earliest due already starts at last calving + return-to-cycle days (`:620-622`) | nothing to clear |
| `animal_breeding_records.expected_calving`, `confirmed_date` | stored, history rows | `pickExpectedCalving` takes the latest `expected_calving` regardless of calving (`:658-669`), so a pre-calving expected date can show after the calf is born | see **Eb** below. Records themselves are never deleted or edited by a calving |
| Calving history | `animal_calving_records` (kept) | kept | kept |

**Past confirmed date in history:** the single `confirmed_bred_date` column holds no history. After Q2 the old date is gone from the dam. The calving record and breeding records remain as history. Decision **Hs** below.

## 3. Proposed rules

**R1 Species source.** The newborn species is the **dam's class species** (`getById('animalClasses', dam.classId).species`, already read at `calving.js:45`). Dam with no class: species unknown (R6).

**R2 Newborn role map (by role, never by name).**

| Dam species | Newborn role | Seed class |
|---|---|---|
| `beef_cattle` | `calf` | Calf |
| `dairy_cattle` | `calf` | Dairy calf (prod name) |
| `sheep` | `lamb` | Lamb |
| `goat` | `kid` | Kid (**not in prod yet**) |
| `other` | none | none |

`young` stays accepted as a legacy newborn role for the picker (current code allows it) but is never a default. Sex does not choose the class (Cl0): prod uses one Calf class for both sexes and no sex-specific newborn class exists in the seed.

**R3 Picker content (Pk0).** The calf-class picker lists non-archived classes whose **species equals the dam's species and whose role is a newborn role**. With a lamb-only farm, a ewe shows Lamb only; a cow never shows Lamb; a Doe shows only goat newborn classes.

**R4 Class default.** If the picker has at least one class, pre-select the first by `createdAt` ascending, then name (stable, so a custom "Bottle calf" never beats the original Calf unless Tim asks). If the list is empty, leave "—" and show the hint in R7.

**R5 Group default (Gr0).** Pre-select the dam's **one open membership** group (`dateLeft` empty) if that group is not archived. Show the UX §14.7 banner "Calf will be added to [Group Name]". Stillbirth: unchanged (no membership is written, `calving.js:174`).
- No open membership: "No group" stays selected (current behaviour).
- Several open memberships (app invariant says impossible; prod has 0): **Gm0** leave "No group" and show "Dam is in several groups, pick one". 
- Dam's group archived (should be impossible with members; prod has 0): treat as no group.

**R6 No dam class / unknown species.** Dam has no class: list all non-archived newborn-role classes (today's behaviour), no default. This is the only case that shows more than one species.

**R7 Empty picker hint (Nk0).** "No [kid] class set up for goats. Add one in Settings → Classes, or leave blank." The calf is still created with `class_id` null (valid today). No class is created silently.

**R8 Editable.** Defaults are only initial values. The user can change class (within the filtered list) and group (any non-archived group). Opening the sheet again for a second calf gets the same defaults.

**R9 Assistant / review path.** The voice flow uses the same sheet. Defaults are set when the sheet opens, before review binds, so a spoken class or group overrides them. A class id the assistant sets that is **not** in the filtered list must be **rejected with an error** (`manualEntry.invalidReference` already exists, `calving.js:138`), never silently blanked by the select. The save-time reference check at `calving.js:138` must also check "species matches and newborn role", not only "exists".

**R10 Scope of the filter (Sc0).** Filter applies to the **calving sheet only** (this includes the assistant, which drives the same sheet). Edit Animal's Class select, bulk/composite add, Settings class form and the animal filters stay unchanged. Reason: only the calving sheet knows the species up front; Edit Animal would need a "dam first" rule and animals can be bought or have no dam. Recorded as a follow-up, not built.

**R11 Twins (Tw2 in this PR).** Keep one calf per save. The defaults make the second calf two taps (Record calving again, same class and group already set). The sheet reopens with the date defaulted to today. Bred clear is idempotent. The existing A27 heifer-to-cow prompt (`calving.js:216-221`) is unchanged: it follows the dam's class, so it stops once she is a cow and can repeat on a second calf only if the user declined it.

**R12 Exposure/breeding follow-through (only if Tim picks Ex1 / Eb1).** Ex1: for Pregnancy Check membership (`isPregnancyCheckMember`, `bull-exposure.js:549`) exposure only counts from last calving date + the species return-to-cycle days (same `fertileFrom` already used by the due band at `:620-622`); an exposure that ended before that does not qualify. Eb1: `pickExpectedCalving` ignores `expected_calving` on or before the dam's latest calving date. Both are derived-calc changes, no data writes, no migration. They are separate from the add-ons PR in file terms (`src/calcs/bull-exposure.js` only) and can land with them or as a second small PR.

## 4. Edge cases

| Case | Behaviour |
|---|---|
| Dam species with no newborn class (goat on prod today) | R7: empty picker, hint, calf saved with no class |
| Species `other` | no newborn role: same as above |
| Custom farm class with newborn role of the species | listed; default only if it is the oldest |
| Archived newborn class | not listed (existing `!c.archived`) |
| Dam has no group / several / archived group | R5 |
| Stillborn, no tag | no calf record, class and group ignored (unchanged) |
| Stillborn with tag | calf created inactive; group not written; class kept (unchanged) |
| Backdated calving | group default is the dam's group **today**. Membership `dateJoined` stays the calving date and the window split uses today (OI-0137 comment, `calving.js:183-187`). Unchanged |
| Calf-to-dam link in Edit Animal (`calving-sync.js` A1/A2/A4) | not affected by class/group defaults. Bred clear applies (the separate fix) |
| Assistant sets an off-species class | R9: error, no save |
| Dairy dam | dried-off field stays (`calving.js:46`) |

## 5. Decisions for Tim (lock card)

| Code | Plain-language question | Options | Design recommendation |
|---|---|---|---|
| **Cl** | Which class should a new calf get by default? | **Cl0** One newborn class per species (cow -> Calf, ewe -> Lamb, doe -> Kid), same for bull and heifer calves. **Cl1** Sex-specific newborn classes (Heifer calf / Bull calf): needs new classes on every farm and a rename of what prod uses today | **Cl0**. Prod already uses one Calf class for both sexes, and Heifer and Steer are the after-weaning classes |
| **Pk** | What should the class list show in the calving sheet? | **Pk0** Only newborn classes of the cow's species (a cow never shows Lamb). **Pk1** Any class of that species (Heifer, Steer, Bull too) | **Pk0**. A newborn is never a Steer or Bull. Pk1 reopens the mistake you hit |
| **Sc** | Where should the species filter apply? | **Sc0** Calving sheet only (the voice assistant uses the same sheet, so it gets it too). **Sc1** Also Edit Animal's class list once a dam is chosen. **Sc2** Everywhere | **Sc0** now, Sc1 as a later item. Edit Animal has no species until a class or dam is picked, and bought-in animals have no dam |
| **Gm** | The cow is in more than one group (should not happen; 0 today)? | **Gm0** Leave group blank and ask. **Gm1** Use the most recently joined group | **Gm0**. A wrong group changes feed numbers; one tap is cheap |
| **Nk** | The species has no newborn class set up (goats today: no Kid class)? | **Nk0** Leave class blank, show "add a Kid class in Settings". **Nk1** Create the Kid class automatically on the first goat calving. **Nk2** Show lamb/calf classes of other species | **Nk0**. Nothing is written without you. Add Kid and Doe wether classes in Settings when you buy goats. Nk1 can follow if you want it |
| **Tw** | Twins? | **Tw2** One calf per save; defaults make the second one quick. **Tw0** Add an "Add another calf" button after save. **Tw1** Several calves in one sheet | **Tw2** for this PR. Tw0 as a small follow-up if you calve twins often |
| **Hs** | Keep the old confirmed-bred date after a calving? | **Hs0** No, it clears (Q2 you locked). **Hs1** Also write "Confirmed bred 2026-04-20" into the calving note automatically. **Hs2** New field for it (needs a database change, backup plus your yes) | **Hs0**. The calving date and breeding records are the history. Hs1 is cheap text if you want the trail |
| **Ex** | After a calving, should earlier bull exposure stop counting toward the next Pregnancy Check? | **Ex0** Leave Pregnancy Check as is. **Ex1** Only exposure after calving plus the return-to-cycle days counts | **Ex1**. Otherwise a cow that calved with an old, ended exposure can reappear on Pregnancy Check 45 days after calving. Small calc change, no data write |
| **Eb** | Show an old "expected calving" date after the calf is born? | **Eb0** Leave. **Eb1** Ignore expected dates on or before the last calving | **Eb1** |

Ex and Eb are derived-calc follow-ons. If Tim says Ex0 and Eb0 the add-ons PR is only `calving.js` plus one pure helper.

## 6. Acceptance tests (add-ons PR; S1..S4 are the bug-fix PR's, listed for the whole picture)

Bred state (separate PR, Build owns):
- **S1.** Entity test: `confirmedBred` false with a date is invalid; `toSupabaseShape` sends the date as null.
- **S2.** Calving sheet and calving-sync A1/A2/A4: dam ends `confirmedBred=false`, `confirmedBredDate=null` in one write.
- **S3.** Custom-sync heal: a queued animals letter with false + date is sent with null date.
- **S4.** A stillbirth and a calf-to-dam link in Edit Animal also clear both.

Add-ons PR:
- **S5.** Beef cow (class species `beef_cattle`): picker lists only role `calf` classes of `beef_cattle`; default is Calf; **no Lamb option**.
- **S6.** Dairy cow: picker lists only `dairy_cattle` newborn classes; default is the dairy calf class.
- **S7.** Ewe: only Lamb. Doe with a Kid class: only Kid, default Kid. Doe **without** a Kid class: picker shows only "—", the hint text, and Save still works with `classId` null.
- **S8.** Farm with two `calf` classes: both listed, default is the older one; an archived calf class is not listed.
- **S9.** Dam with no `classId`: all non-archived newborn classes of all species, no default.
- **S10.** Dam with one open membership: group select defaults to it; banner shows its name; Save creates the calf's membership with `reason: 'calving'`.
- **S11.** Dam with no open membership: group is "No group", no membership is written. Dam with two open memberships (fixture): blank plus the "several groups" hint (Gm0). Dam in an archived group: blank.
- **S12.** Stillbirth with the defaults on: no membership written, calving record and bred clear still happen.
- **S13.** Changing class or group by hand is honoured and saved; the filter never blocks a valid in-list choice.
- **S14.** Assistant review: voice sets `calfClassId` to a Lamb class on a cow: save rejected with the invalid-reference error and no rows written. Voice sets a valid in-list class and group: both saved. No spoken class: defaults saved.
- **S15.** Species filter applies in the calving sheet only: Edit Animal class select still lists every class (regression pin).
- **S16.** Twins: record two calvings back to back for one dam: second sheet opens with the same defaults, two calving records, two calves, dam bred state cleared both times.
- **S17.** (Only if Ex1) Pregnancy Check: a cow whose exposure ended before her last calving does not appear 45 days later; a cow exposed after calving plus return-to-cycle does. (Only if Eb1) an `expected_calving` on or before the last calving does not show in the due band.
- **S18.** Pure helper unit tests: role map for all five species, empty list, ordering, no-class dam, group resolver for 0/1/many/archived.
- **S19.** i18n: the empty-picker hint and several-groups hint exist in `en.json`; no hard-coded English in `calving.js`.

## 7. Build notes

- **Migration:** none. No backup or database yes is required. The class-to-species link already exists and is 20/20 populated on prod. If Tim ever wants Nk1 or a sex-specific class (Cl1), those are normal app writes (a class row), still no schema change. Hs2 is the only option here that needs a migration; it is not recommended.
- **PR split:** two PRs, in this order (per Build and parent): (1) the bred-date fix (separate, live sync bug); (2) these add-ons, after #533 C. They touch overlapping lines in `calving.js` (:205 vs :93-107), so (2) rebases by merge commit on (1). One PR would also be technically fine (Build's recommendation is separate because the bug is a live dead-letter).
- **Files (add-ons PR):** `src/features/health/calving.js` (picker, defaults, banner, hint, save-time reference check); a new pure helper (suggested `src/features/health/calving-defaults.js`) with `newbornRolesForSpecies`, `newbornClassesFor(dam, classes)`, `defaultNewbornClass`, `damGroupDefault`; `src/i18n/locales/en.json`; tests. Only if Ex1/Eb1: `src/calcs/bull-exposure.js`.
- **Docs to update in the PR:** UX §14.7 (class and group rows now built; banner; filter rule), CALC only if Ex1/Eb1 (new subsection near OI-0243), PROJECT_CHANGELOG.
- **Out of scope:** Edit Animal class filter (Sc1), automatic class creation (Nk1), "add another calf" button (Tw0), sex-specific classes (Cl1).
