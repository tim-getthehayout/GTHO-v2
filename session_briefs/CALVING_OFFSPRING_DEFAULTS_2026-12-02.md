# Calving: offspring class and group defaults from the dam, species-filtered class picker, bred state on calving

**Status:** PROPOSED on class/group add-ons (card **t1857s7397** already with Tim: Cl, Pk, Sc, Gm, Nk, Tw, Hs, Eb). **Due-date / cycling-days rule is LOCKED** (Tim, 2026-12-02 5:30 AM ET, via Orchestrator, his words): count does not start, and no due date is shown, until the dam's last offspring birth plus that species' cycling days; all species. No new Tim choice (section 2.1). Not ready for Build on the add-ons until t1857s7397 is answered.
**Issue:** [#540](https://git.sarnford.com/Homelab/GTHO-v2/issues/540).
**Source:** Tim, 2026-12-02 5:21-5:23 AM ET, via Orchestrator. Add-ons: (1) offspring class defaults from the dam's species, (2) offspring defaults to the dam's current group, (3) the class picker shows only classes relevant to the species ("today a calving lets you pick lamb"). Bug: "the confirmed bred date should have emptied". Due-date add-on 5:30 AM: cow 69 shows a due date from bull exposure after calving Storm on Nov 26.
**Base:** main `9c1a88c`.
**Schema / migration:** **None.** `animal_classes.species` already exists. The per-species cycling-days columns already exist on `farm_settings` (migration 048, live on prod schema 56). No backup or DB yes is involved.
**Queue and PR split (Build + parent, 2026-12-02):** the stale-date bug is its own small PR, already locked by Build's diagnosis. These add-ons plus the locked due-date calc change are a separate PR after #533 C. They do not share a PR with the bred-date fix (section 7).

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
| Bull exposure intervals (OI-0243) | **derived** at read time from group/event overlap, not stored (`calcs/bull-exposure.js:292` (`deriveBullExposureIntervals`)) | nothing to clear. Pregnancy Check uses the unclipped union start (`isPregnancyCheckMember`, `:549-575`) plus a "days since calving" gate on the protocol setting | **LOCKED Cy:** clip to last birth + cycling days (section 2.1) |
| Preg-check due / due band | **derived** (`dueBandForFemale`, `:593-655`) | earliest is already `max(exposureStart, lastCalving+P)` (`:620-622`), but the band is still **shown** before that date, and `latestDue` is not clipped | **LOCKED Cy:** no count and no date until last birth + cycling days |
| `animal_breeding_records.expected_calving`, `confirmed_date` | stored, history rows | `pickExpectedCalving` takes the latest `expected_calving` regardless of calving (`:658-669`) | records are never deleted. Whether a pre-calving expected date still shows is **Eb** on card t1857s7397, applied as an input to Cy (section 2.1) |
| Calving history | `animal_calving_records` (kept) | kept | kept |

**Past confirmed date in history:** the single `confirmed_bred_date` column holds no history. After Q2 the old date is gone from the dam. The calving record and breeding records remain as history. Decision **Hs** is on card t1857s7397.

## 2.1 Due-date and cycling days — LOCKED (Tim, 5:30 AM ET Dec 2)

**Tim's rule (locked in his words, all species):** the due-date calc must not start counting, or show a date, until the dam's last offspring birth date plus the default cycling-days setting. Use each species' own cycle default if one exists. Orchestrator already told Tim this is locked; it is **not** on card t1857s7397 (Ex was dropped). **Eb** on that card is an input to this rule, not a second rule.

### Setting location (already exists — no new column, no migration, no Tim choice)

This is **not** the Pregnancy Check "min days post-partum" setting. Two different farm_settings groups exist:

| Purpose | Columns on `farm_settings` (per farm, not per operation) | Defaults | Prod Down East Beef and Lamb / Dairy (SELECT 2026-12-02) | UI |
|---|---|---|---|---|
| **Cycling days (this rule)** | `return_to_cycle_days_cattle`, `_sheep`, `_goat` (migration 048, entity `farm-setting.js:103-105`, resolve `bull-exposure.js:93-105`) | cattle **45**, sheep **25**, goat **25** (`DEFAULT_RETURN_TO_CYCLE_BY_FAMILY`, `:24-28`) | **45 / 25 / 25** (still the defaults) | Settings card "Return to cycle (due band)" (`settings/index.js:425-453`) and the same fields on the Animals Pregnancy Check editor (`animals/index.js:2838-2857`). Shown once schema 48 is in the released ceiling (it is: 48 < `RELEASED_SCHEMA_VERSION` 55, `areReturnToCycleSettingsReleased`) |
| Pregnancy Check protocol (OI-0243/0244, Gd + Gs1, Gc0 AND) | `preg_check_min_days_since_exposure_*` and `preg_check_min_days_post_calving_*` (migration 047) | cattle 35/45, sheep 25/30, goat 25/30 | this farm is customized: exposure **28**, post-partum **70** for cattle, sheep and goat | Settings / Animals "Min days since exposure" and "Min days post-partum" |

`other` has no cycling-days column and is not a breeding family (`speciesFamily` returns null, `:45-50`), so `other` animals never get a due band or Pregnancy Check membership today. Beef and dairy cattle share the cattle family (`:30`, `:45-46`). Design locks **use of the existing return-to-cycle columns**. Do not reuse the 70-day post-partum protocol number, and do not add a column.

### Current calc (what is already built)

- Exposure is derived, never stored: same-group membership overlap, or shared `event_group_windows` across groups (`deriveBullExposureIntervals`, `:292-446`). Union of included intervals: `unionExposureWindow` (`:493-504`).
- `dueBandForFemale` (`:593-655`): `conceptionStart = exposureStart`; if a last calving exists, `fertileFrom = lastCalving + P` and if `fertileFrom > conceptionStart` then `conceptionStart = fertileFrom` (`:620-622`). `earliestDue = conceptionStart + gestation` (cattle 283, sheep/goat 150). `latestDue` is `conceptionEnd + gestation`, where `conceptionEnd` is the unclipped exposure end, optionally capped by `confirmed_bred_date` when the tick is still on (L1, `:630-639`). Open exposure → `latestDue` is null and the UI paints `"earliest – …"` (`animals/index.js:873-876`).
- The due row is shown when Pregnancy Check is on, or the animal is confirmed bred, or any included exposure exists (`:853-855`) — so a cow with open bull exposure shows a band even a few days after calving.
- Pregnancy Check membership (`isPregnancyCheckMember`, `:549-575`) does **not** use P. It uses protocol G: days since the **unclipped** exposure start AND days since last calving ≥ `preg_check_min_days_post_calving_*` (this farm: 28 and 70). Confirmed-bred animals are excluded.
- Last offspring date is `latestCalvingDate` (`:512-522`): the latest `animal_calving_records.calved_at` for the dam, **whether or not a calf row exists**. That already covers a calving with no recorded calf.

**Gap vs Tim's rule:** earliest is already clipped, but the band is still **shown today**, `latestDue` is not clipped, a confirm date from before the last calving can still cap (and invert) the band, and Pregnancy Check still counts the pre-calving exposure start.

### Cow 69 (Down East Beef and Lamb, prod SELECT 2026-12-02)

- Dam `f35e41a3-4865-4823-86d3-26619cca2038`, tag **69**, class Cow / `beef_cattle`. Open membership in **Cow-Calf Herd** since 2026-04-15. No `animal_breeding_records`.
- Calvings: 2025-06-10 (calf 2511) and **2026-11-26** (calf Storm, record created 2026-11-27 12:34 PM ET). Last offspring birth = **2026-11-26**.
- Bull **Omar** (`d556e983`, class Bull) is in **Bull Group** since 2026-04-15, still open. He is not in the cow group. Exposure is shared-event only.
- Shared `event_group_windows` for the two groups, intersected with both memberships, merge to one window: **2026-08-31 → open** (adjacent events from 31 Aug through the current open event `d4a043d8`, which both groups joined 2026-11-23; Cow-Calf Herd's current window re-opened 2026-12-02). Farm cycling days: cattle **45**. Gestation 283.
- `fertileFrom` = 2026-11-26 + 45 = **2027-01-10**.

| When | What the current calc shows | Under the locked rule |
|---|---|---|
| When Tim looked (dam still `confirmed_bred=true`, date **2026-04-20**, the stale-date bug) | earliest **2027-10-20** (clipped), latest capped at confirm+283 = **2027-01-28**. UI: `2027-10-20 – 2027-01-28` (inverted) plus "Confirmed on 2026-04-20" | **No due date.** Confirm 2026-04-20 is before the last calving, so it is ignored. Today (6 days post-calving) is before 2027-01-10 |
| Now (SELECT ~5:26–5:32 AM ET): Beef-op 69 is `confirmed_bred=false`, date null (updated 05:26 AM ET), matching the heal seen on Y75 | earliest **2027-10-20**, latest null (open exposure). UI: `2027-10-20 – …` | **No due date** until 2027-01-10. After that date, if Omar is still with the herd (open window past fertileFrom): `2027-10-20 – …`. If the bull is pulled before 2027-01-10: **no due date at all** |
| Pregnancy Check, today | Not a member: 6 days since calving < farm post-partum **70** | Still not a member. After the 70-day protocol gate (2027-02-04) she would have qualified on the **Aug 31** start; under Cy she only qualifies on exposure from **2027-01-10**, so days-since-exposure 28 is measured from then (AND with the 70-day gate → 2027-02-07 if the bull is still there). If the window ended before 2027-01-10, she never qualifies on this exposure |

The Dairy-op copy of tag 69 has no Storm calving and is still confirmed; this reproduction is the Beef and Lamb animal Tim named.

### Locked behaviour (Cy)

1. `fertileFrom = lastCalving + P`, where `P = resolveReturnToCycleDays(farmSettings, species)` (cattle 45 / sheep 25 / goat 25, or the farm's saved value). Last calving is `latestCalvingDate` (calving record date; calf row optional).
2. **Dams with no prior calving:** no `fertileFrom`. Exposure counts as is. Due band may show. (`missingCalving` stays for the existing hint.)
3. **Count start:** `conceptionStart = max(exposureStart, fertileFrom)` when a last calving exists. Same clip on Pregnancy Check: days-since-exposure is measured from that clipped start, and an exposure that ended before `fertileFrom` does not qualify.
4. **Do not show a due date until `today >= fertileFrom`.** Even if a future band could be computed (open exposure that will continue past `fertileFrom`), hide `earliestDue` / `latestDue` until that calendar day. This is the gap vs today's `:620-622` clip, and it is what cow 69 hits.
5. **Window ended before `fertileFrom`:** no due date at all, and no Pregnancy Check membership on that exposure, even after `fertileFrom` or the protocol post-partum days have passed.
6. **Window still open, or ends on/after `fertileFrom`:** once `today >= fertileFrom`, show earliest = `conceptionStart + gestation`, latest = clipped `conceptionEnd + gestation` (open → `…`). `conceptionEnd` is `max(exposureEnd clipped to not before conceptionStart, …)` — pre-`fertileFrom` days do not count.
7. **`confirmed_bred_date` before the last calving is ignored** (it must not cap latest). A confirm date on or after the last calving may still cap, as today (L1), once the band is eligible to show.
8. **Eb (input from t1857s7397, not a second rule):** if Tim picks **Eb1**, `pickExpectedCalving` ignores `expected_calving` on or before the last calving date (records stay; only the display point is hidden). If **Eb0**, a stored expected date may still show as a point next to the (possibly hidden) band. Either way the due **band** follows 1–7.
9. Applies to cattle, sheep and goat, each with its own P. No data writes. No migration.

**No new Tim option.** The setting already lives in Settings → Return to cycle (due band). A new column or reuse of min-days-post-calving is not recommended and is not offered.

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

**R12 Due-date and Pregnancy Check clip (LOCKED Cy, section 2.1).** Always in this add-ons PR: `dueBandForFemale` and `isPregnancyCheckMember` use the locked rule. Eb from t1857s7397 is applied as an input (display of `expected_calving` only). Calc-only; no data writes; no migration.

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

## 5. Decisions for Tim (lock card t1857s7397)

Card **t1857s7397** is already with Tim and covers **Cl, Pk, Sc, Gm, Nk, Tw, Hs, Eb**. **Ex is not on it** and is not a decision: the 5:30 AM due-date rule is locked (section 2.1). **Eb** stays on the card as an input to that locked rule (hide a pre-calving expected-calving date, or leave it). No second card is needed.


| Code | Plain-language question | Options | Design recommendation |
|---|---|---|---|
| **Cl** | Which class should a new calf get by default? | **Cl0** One newborn class per species (cow -> Calf, ewe -> Lamb, doe -> Kid), same for bull and heifer calves. **Cl1** Sex-specific newborn classes (Heifer calf / Bull calf): needs new classes on every farm and a rename of what prod uses today | **Cl0**. Prod already uses one Calf class for both sexes, and Heifer and Steer are the after-weaning classes |
| **Pk** | What should the class list show in the calving sheet? | **Pk0** Only newborn classes of the cow's species (a cow never shows Lamb). **Pk1** Any class of that species (Heifer, Steer, Bull too) | **Pk0**. A newborn is never a Steer or Bull. Pk1 reopens the mistake you hit |
| **Sc** | Where should the species filter apply? | **Sc0** Calving sheet only (the voice assistant uses the same sheet, so it gets it too). **Sc1** Also Edit Animal's class list once a dam is chosen. **Sc2** Everywhere | **Sc0** now, Sc1 as a later item. Edit Animal has no species until a class or dam is picked, and bought-in animals have no dam |
| **Gm** | The cow is in more than one group (should not happen; 0 today)? | **Gm0** Leave group blank and ask. **Gm1** Use the most recently joined group | **Gm0**. A wrong group changes feed numbers; one tap is cheap |
| **Nk** | The species has no newborn class set up (goats today: no Kid class)? | **Nk0** Leave class blank, show "add a Kid class in Settings". **Nk1** Create the Kid class automatically on the first goat calving. **Nk2** Show lamb/calf classes of other species | **Nk0**. Nothing is written without you. Add Kid and Doe wether classes in Settings when you buy goats. Nk1 can follow if you want it |
| **Tw** | Twins? | **Tw2** One calf per save; defaults make the second one quick. **Tw0** Add an "Add another calf" button after save. **Tw1** Several calves in one sheet | **Tw2** for this PR. Tw0 as a small follow-up if you calve twins often |
| **Hs** | Keep the old confirmed-bred date after a calving? | **Hs0** No, it clears (Q2 you locked). **Hs1** Also write "Confirmed bred 2026-04-20" into the calving note automatically. **Hs2** New field for it (needs a database change, backup plus your yes) | **Hs0**. The calving date and breeding records are the history. Hs1 is cheap text if you want the trail |
| **Eb** | (Already on t1857s7397; input to locked Cy, not a second due-date rule.) Show an old "expected calving" date after the calf is born? | **Eb0** Leave the stored date visible as a point. **Eb1** Ignore expected dates on or before the last calving | **Eb1**. The due band itself always follows the locked cycling-days rule |

No further Tim choice. The cycling-days setting already exists (section 2.1). The add-ons PR always includes `calving.js` plus the locked Cy change in `bull-exposure.js`.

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
- **S17. Cow 69 fixture (LOCKED Cy).** Dam 69, last calving 2026-11-26, cattle P=45, shared-event exposure 2026-08-31 → open, gestation 283. On 2026-12-02: no `earliestDue`, no `latestDue`, due row hidden (even with open exposure). On 2027-01-10, same open exposure: band `2027-10-20 – …`. If the bull's window is closed on 2027-01-09: no band on 2027-01-10 or later. A `confirmed_bred_date` of 2026-04-20 is ignored and must not produce `2027-01-28`.
- **S17b.** Dam with no calving record: due band uses the raw exposure window (no fertileFrom wait). Calving record with `calf_id` null: `fertileFrom` still uses `calved_at`.
- **S17c.** Pregnancy Check uses the same clip: exposure that ended before `fertileFrom` never qualifies; days-since-exposure is measured from `max(exposureStart, fertileFrom)`. Sheep/goat use P=25 (or the farm's saved sheep/goat value), not the cattle 45.
- **S17d.** (If Eb1) an `expected_calving` on or before the last calving does not show. (If Eb0) it may still show as a point while the band follows S17.
- **S18.** Pure helper unit tests: role map for all five species, empty list, ordering, no-class dam, group resolver for 0/1/many/archived.
- **S19.** i18n: the empty-picker hint and several-groups hint exist in `en.json`; no hard-coded English in `calving.js`.

## 7. Build notes

- **Migration:** none. No backup or database yes is required. The class-to-species link already exists and is 20/20 populated on prod. Cycling days already live on `farm_settings.return_to_cycle_days_{cattle,sheep,goat}` (048, applied; this farm still has the 45/25/25 defaults). If Tim ever wants Nk1 or a sex-specific class (Cl1), those are normal app writes (a class row), still no schema change. Hs2 is the only option here that needs a migration; it is not recommended.
- **PR split:** two PRs, in this order (per Build and parent): (1) the bred-date fix (separate, live sync bug); (2) these add-ons **plus the locked Cy due-date change**, after #533 C. They touch overlapping lines in `calving.js` (:205 vs :93-107), so (2) rebases by merge commit on (1).
- **Files (add-ons PR):** `src/features/health/calving.js` (picker, defaults, banner, hint, save-time reference check); a new pure helper (suggested `src/features/health/calving-defaults.js`) with `newbornRolesForSpecies`, `newbornClassesFor(dam, classes)`, `defaultNewbornClass`, `damGroupDefault`; `src/calcs/bull-exposure.js` (`dueBandForFemale`, `isPregnancyCheckMember`, and `pickExpectedCalving` if Eb1); `src/i18n/locales/en.json`; tests.
- **Docs to update in the PR:** UX §14.7 (class and group rows now built; banner; filter rule); CALC near OI-0243 / due band (Cy hide-until-fertileFrom, latest clip, Pregnancy Check same clip); PROJECT_CHANGELOG.
- **Out of scope:** Edit Animal class filter (Sc1), automatic class creation (Nk1), "add another calf" button (Tw0), sex-specific classes (Cl1).
