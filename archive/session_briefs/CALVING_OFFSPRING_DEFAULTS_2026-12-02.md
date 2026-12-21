# Calving: offspring class and group defaults from the dam, species-filtered class picker, bred state on calving

**Status:** **LOCKED, ready for Build.** Tim answered cards **t1857s7397** (5:34 AM ET Dec 2) and **t1859s7408** (5:41 AM ET Dec 2) via Orchestrator, verbatim in section 3, and locked the 5:30 AM due-date rule in his own words. No brief choices remain. **Kd2** on t1859s7408 is a **scope** lock only: applying the Kid-class insert still needs a verified backup plus Tim's **separate apply yes** (not granted by that card).
**Issue:** [#540](https://git.sarnford.com/Homelab/GTHO-v2/issues/540).
**Source:** Tim, 2026-12-02 5:21-5:23 AM ET, via Orchestrator. Add-ons: (1) offspring class defaults from the dam's species, (2) offspring defaults to the dam's current group, (3) the class picker shows only classes relevant to the species ("today a calving lets you pick lamb"). Bug: "the confirmed bred date should have emptied". Due-date add-on 5:30 AM: cow 69 shows a due date from bull exposure after calving Storm on Nov 26.
**Base:** main `9c1a88c`.
**Schema / migration:** **None in the PRs.** `animal_classes.species` already exists. The per-species cycling-days columns already exist on `farm_settings` (migration 048, live on prod schema 56). **Kd2** is a one-time **prod data write outside the PR** (one standard Kid class per existing operation). Scope was locked on t1859s7408; apply is **not** approved until a verified backup and Tim's separate yes.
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
- Custom farm classes: Animals -> Classes (`openClassesManager`) can add a class for any species. Role is chosen from that species' seed roles (`animals/index.js:1701-1712`), so a custom class can only share a seed role (for example a second "Bottle calf" with role `calf`). Species and role are locked after create (`:1849-1851`). `other` has no seed roles, so an `other` class gets role `—` and fails validation (`animal-class.js:52`): in practice no `other` class can exist.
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
| `animal_breeding_records.expected_calving`, `confirmed_date` | stored, history rows | `pickExpectedCalving` takes the latest `expected_calving` regardless of calving (`:658-669`) | records are never deleted. **Eb LOCKED:** after a birth the dam is open, so no expected-calving date shows until a breeding record counts under Cy (section 2.1 rule 8) |
| Calving history | `animal_calving_records` (kept) | kept | kept |

**Past confirmed date in history:** the single `confirmed_bred_date` column holds no history. After Q2 the old date is gone from the dam. The calving record and breeding records remain as history. **Hs0 LOCKED** (Tim: "Hs0: just clear it"): nothing is kept or copied.

## 2.1 Due-date and cycling days — LOCKED (Tim, 5:30 AM ET Dec 2)

**Tim's rule (locked in his words, all species):** the due-date calc must not start counting, or show a date, until the dam's last offspring birth date plus the default cycling-days setting. Use each species' own cycle default if one exists. It was not a card option (Ex was dropped). Tim's **Eb** answer on t1857s7397 ("if they calved then they havve no expected calving date as they are now open") is an input to this rule (rule 8), not a second rule.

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

- Dam **cow 69** (tag **69**), class Cow / `beef_cattle`. Open membership in **Cow-Calf Herd** since 2026-04-15. No `animal_breeding_records`.
- Calvings: 2025-06-10 (calf 2511) and **2026-11-26** (calf Storm, record created 2026-11-27 12:34 PM ET). Last offspring birth = **2026-11-26**.
- Bull **Omar** (class Bull) is in **Bull Group** since 2026-04-15, still open. He is not in the cow group. Exposure is shared-event only.
- Shared `event_group_windows` for the two groups, intersected with both memberships, merge to one window: **2026-08-31 → open** (adjacent events from 31 Aug through the current open event, which both groups joined 2026-11-23; Cow-Calf Herd's current window re-opened 2026-12-02). Farm cycling days: cattle **45**. Gestation 283.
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
7. **`confirmed_bred_date` before the last calving, or before `fertileFrom`, is ignored** (it must not cap latest or invert the band). A confirm date on or after `fertileFrom` may still cap, as today (L1), once the band is eligible to show.
8. **Eb (LOCKED, Tim 5:34 AM): a dam that has calved is open, so no expected-calving date shows until new breeding or exposure counts.** `pickExpectedCalving` considers only `animal_breeding_records` rows with `bred_at` on or after `fertileFrom` when the dam has a last calving. Earlier rows are history and are never edited. A dam with no calving record is unaffected. After a calving: no "confirmed on" (cleared by Hs0), no band (rule 4), no expected-calving point, until a breeding record dated on or after `fertileFrom` exists or exposure counts under rules 3 to 6. Open status itself is unchanged (`assessOpenAnimal`).
9. Applies to cattle, sheep and goat, each with its own P. No data writes. No migration.

**No Tim option.** The setting already lives in Settings → Return to cycle (due band). A new column or reuse of min-days-post-calving is not offered.

## 3. Locked rules

Tim's answers to card **t1857s7397** (5:34 AM ET Dec 2, via Orchestrator, verbatim) plus the 5:30 AM due-date rule. Everything in this section is **LOCKED**.

| Code | Tim's words | What it locks |
|---|---|---|
| **Cl0** | "Cl0: one newborn class per species" | One newborn class per species (cow -> Calf, ewe -> Lamb, doe -> Kid), the same for both sexes (R2) |
| **Pk0** | "Pk0: only newborn classes of the dam's species" | Calving class list = newborn classes of the dam's species only (R3) |
| **Sc1** | "Sc1: also Edit Animal" | The species filter also applies in Edit Animal once a dam or species is known (R10) |
| **Gm** | "an anial cant be in two groups can it?" | **Not a Tim choice.** Default to the dam's one open group; two open groups is possible in the data model but unused, so a defensive blank fallback stays (R5) |
| **Nk** | "lets add that to the default records for the species, if not present then A" | The default class records already seed a newborn class for every breeding species; when an existing operation lacks one, blank plus an Animals -> Classes hint (Nk0 = "A") (R7) |
| **Tw0** | "B but for all species. twins and triplets happen in sheep and goats regularly" | An "Add another calf / lamb / kid" button for every species, three or more offspring (R11) |
| **Hs0** | "Hs0: just clear it" | Bred tick and date clear on calving, nothing is kept (section 2) |
| **Eb** | "not following this one. if they calved then they havve no expected calving date as they are now open" | After a birth the dam is open: **no expected-calving date shows** until new breeding or exposure counts under Cy (section 2.1 rule 8) |
| **Cy** | 5:30 AM: count from last offspring birth plus the species' cycling days, all species | Section 2.1 |
| **Kd2** | "Kd2: script it into both farms (backup + my yes)" | One standard Kid class per existing prod operation, values identical to the seed Kid row. **Scope only**; apply is a later card (R7) |
| **Sr0** | "Sr0: sire from the dam's last breeding record or single exposed bull, blank if unclear" | Default sire is never the dam's own sire (R13) |

**R1 Species source.** The newborn species is the **dam's class species** (`getById('animalClasses', dam.classId).species`, already read at `calving.js:45`). Dam with no class: species unknown (R6).

**R2 Newborn role map (by role, never by name).**

| Dam species | Newborn role | Seed default (`onboarding/seed-data.js`) | Prod class today |
|---|---|---|---|
| `beef_cattle` | `calf` | Calf (`:67`) | Calf |
| `dairy_cattle` | `calf` | Calf (`:74`) | Dairy calf |
| `sheep` | `lamb` | Lamb (`:80`) | Lamb |
| `goat` | `kid` | Kid (`:86`) | **none** |
| `other` | none | none | none |

`young` stays accepted as a legacy newborn role for the picker (current code allows it, `calving.js:93`) but is never a default. Sex does not choose the class (Cl0): prod uses one Calf class for both sexes and no sex-specific newborn class exists in the seed.

**R3 Calving class list (Pk0).** Non-archived classes whose **species equals the dam's species and whose role is a newborn role**. A cow never shows Lamb; a Doe shows only goat newborn classes.

**R4 Class default.** Pre-select the first listed class by `createdAt` ascending, then name (a custom "Bottle calf" never beats the original Calf). Empty list: leave "—" and show the R7 hint.

**R5 Group default.** Pre-select the dam's open membership group (`dateLeft` empty) when that group is not archived, and show the UX §14.7 banner "Calf will be added to [Group Name]". Stillbirth: unchanged (no membership written, `calving.js:174`).
- **Can a dam be in two groups?** The model does not forbid it, and the app is meant to forbid it. The database has **no unique index, constraint or trigger** on `animal_group_memberships` (prod `pg_indexes`, `pg_constraint`, `information_schema.triggers`: only the primary key and the foreign keys). SCHEMA §3.4 (`V2_SCHEMA_DESIGN.md:651`) says "One open membership at a time: app-enforced, not a DB constraint... Offline sync could create momentary overlaps." Prod today has **0** animals with more than one open membership. Edit Animal also reads only the first open membership (`animals/index.js:2122`).
- So Gm is **not a Tim choice**. Keep **Gm0 as a defensive fallback only**: two or more open memberships -> leave "No group" and show "Dam is in several groups, pick one". No open membership -> "No group". Group archived -> "No group".

**R6 No dam class / unknown species.** List all non-archived newborn-role classes of every species (today's behaviour), no default. Only case that shows more than one species.

**R7 Newborn class missing (Nk, Tim's "A" fallback).**
- **Defaults already contain it.** `ANIMAL_CLASSES_BY_SPECIES` seeds Calf (beef, dairy), Lamb and Kid (`seed-data.js:62-87`); onboarding step 6 seeds **every** role for each species the farm selects (`onboarding/index.js:338-358`); `tests/unit/seed-data.test.js:61` already covers Kid. No change to the seed is needed, only a pinning test (S18).
- **Existing operations differ.** Both prod operations hold only Buck and Doe for goats and no goat or sheep Wether (prod `animal_classes`, 2026-12-02), so a goat calving there has no Kid class. Animals -> Classes (`openClassesManager`, `animals/index.js:593`, `:1638`) can add it; its role list for goats comes from the seed and includes `kid` (`:1701-1712`).
- **Rule (Nk0 runtime fallback):** empty list -> "—", hint "No Kid class set up for goats. Add one in Animals -> Classes, or leave blank." The offspring is still saved with `class_id` null (valid today). **No in-app "Add the standard Kid class" button** (Kd1 was not chosen).
- **Kd2 (LOCKED, scope only, card t1859s7408):** a one-time script inserts the missing Kid class into the two existing prod operations. This is a **prod data write**, not a migration, and **not** part of the calving PRs. Tim's card locked the scope ("script it into both farms (backup + my yes)"); it is **not** apply approval. Build prepares the script **read-only** (backup plan, pre/post asserts, expected rows, rollback) and reports to Orchestrator, who cards Tim for the apply yes. Until that yes, prod goat calving uses the Nk0 hint.

  **Targets.** Only the two operations in the 2026-12-02 census: Down East Beef and Lamb (`ef11ee62…`) and Down East Dairy (`b95da782…`), resolved to current ids at apply time. A later third operation is **not** included without a new yes (new farms get Kid from onboarding). Do **not** insert Wether or any other role (the earlier option text mentioned Wether; the lock is Kid only).

  **Row values.** One `animal_classes` row per target operation, field-for-field identical to the seed Kid row (`onboarding/seed-data.js:86` plus `withExcretion` at `:41-48` and `SEED_EXCRETION_RATES.goat.kid` at `:37`):

  | Column | Value |
  |---|---|
  | `operation_id` | the target operation |
  | `name` | `Kid` |
  | `species` | `goat` |
  | `role` | `kid` |
  | `default_weight_kg` | `18` |
  | `dmi_pct` | `4.0` |
  | `dmi_pct_lactating` | `NULL` |
  | `weaning_age_days` | `90` |
  | `excretion_n_rate` | `0.45` |
  | `excretion_p_rate` | `0.11` |
  | `excretion_k_rate` | `0.31` |
  | `archived` | `false` |

  **Idempotent.** Insert only when that operation has **no non-archived** row with `species = 'goat'` and `role = 'kid'` (any name counts). An archived-only Kid does not block a new insert. A second run against an already-applied DB inserts 0 and updates 0.

  **Transaction and asserts.** Both inserts (or however many of the two still need one) run in **one transaction**. Pre-asserts, fail closed: both operation ids exist; for each, either the skip condition holds or the non-archived goat-kid count is 0; snapshot the set of `animal_classes.id` per operation. Post-asserts: each inserted row matches the table above; each target operation has exactly one non-archived goat `kid` class; the set of all other class ids is unchanged. Expected rows (as of the 2026-12-02 census): **two inserts**, one per operation, and no updates or deletes.

  **Rollback.** Delete **only** the inserted ids, in one transaction, and only when those ids have **no references**: `animals.class_id` (FK from migration 003, no `ON DELETE`, so a referenced delete would fail) and `historical_animal_basis.class_id` (migration 045, `ON DELETE SET NULL`). If any reference exists, rollback refuses and leaves the rows. Record the new ids in the apply report so rollback does not need a name match.

  **Not in this write:** no seed change, no Settings/Classes UI change, no Wether class, no direct SQL from Design, no apply until the later card.

**R8 Editable.** Defaults are only initial values. The user can change class (within the filtered list), group (any non-archived group) and sire (R13), or clear sire.

**R9 Assistant / review path.** Same sheet. Defaults are set when it opens, so a spoken class or group overrides them. A class id the assistant sets that is **not** in the filtered list is **rejected with an error** (`manualEntry.invalidReference`, `calving.js:137-139`), never silently blanked. The save-time reference check at `calving.js:138` must test "species matches and role is newborn", not only "exists". No other assistant entry (treatment, feeding, move, place) sets a class, so this is the only assistant surface.

**R10 Edit Animal class filter (Sc1), exactly.** Surface: the Class select in the Edit Animal sheet (`animals/index.js:2182-2184`; today every class, archived ones included, `:2119`). Also used for new animals and composite (bulk) lots in the same sheet.
- **Species known** = (1) the species of the **selected Dam's class** when a dam with a class is selected (`inputs.damId`, `:2345`); else (2) for an existing animal, the species of its **saved class**; else unknown.
- **Species known:** list non-archived classes of that species, **all roles** (cow, heifer, bull, steer, calf...). Sex does not filter. Newborn-only filtering is the calving sheet's rule, not this sheet's.
- **Species unknown** (new animal, no dam, no class): list all non-archived classes grouped by species (`<optgroup>`: Beef cattle, Dairy cattle, Sheep, Goats, Other), nothing pre-selected. Picking a class makes the species known for the rest of the session.
- **Live:** changing the Dam re-filters the list immediately. Dam "unknown" falls back to rule (2).
- **Current class off-species or archived:** it stays in the list, selected, labelled "Name — other species" or "Name — archived", so nothing is silently blanked.
- **Save guard:** if the user **introduces** a mismatch in this session (chooses a dam whose species differs from the selected class, or a class off the dam's species) show an inline error and block Save. A mismatch that **already existed and is untouched** shows a warning only and saves (prod has 0 such rows today, so this is defensive).
- **Escape hatch:** a small "Show classes for all species" text button under the Class select lists everything grouped by species, for correcting a wrongly-set animal. It does not bypass the Save guard against a dam of another species.
- **Not changed:** the Dam select stays unfiltered (not asked). the Animals -> Classes form, animal list filters, composite-lot creation rules, v1 import (beef-only, `src/data/v1-migration.js:266-278`) and the animal-list class chips are unchanged. There is no spreadsheet animal import in the app. No database constraint is added (no migration): the filter is app-level.

**R11 Multiples (Tw0, all species, three or more).**
- **Schema:** `animal_calving_records` is **one row per offspring**: `dam_id`, `calf_id` (nullable), `calved_at`, `stillbirth`, `dried_off_date`, `notes`. There is **no unique index or constraint** on dam/date/calf (prod: only PK and foreign keys) and **no multiple-birth or birth-order column**. Twins and triplets are therefore **N rows with the same `dam_id` and the same `calved_at` and different `calf_id`**, which the schema already allows. **No migration.** Prod has 70 calving records and 0 same-dam-same-day pairs so far.
- **Consumers are safe:** `latestCalvingDate` takes the max date (`bull-exposure.js:512-522`); Edit Animal history lists each row (`animals/index.js:2602-2608`); due band and Pregnancy Check read only the latest date.
- **Shared** across the offspring in one session: dam, calving date, dried-off date (written on each row), group default, class default, sire default (R13). **Per offspring:** tag, sex, birth weight, class, group, stillbirth flag, notes, sire (editable), calf animal row, weight record, group membership, calving row.
- **Flow (non-review sheet only):** after a successful Save the sheet stays open and shows "Saved [tag]. N recorded." with **"Add another calf / lamb / kid"** (label from the dam's newborn role; "offspring" for `other` or an unknown species) and **"Done"**. Add another clears tag, weight, notes, stillbirth and sex back to defaults, keeps date, dried-off, class, group and sire. No upper limit. Done, Cancel or the backdrop closes the sheet and never undoes offspring already saved.
- **Per-save durability:** each offspring is its own durable write with a **fresh execution key** (`calving.js:38` today makes one key per sheet open, and the `committed` flag at `:39`, `:133`, `:212` blocks a second save). Build must re-arm both per save.
- **Dam side effects per save, idempotent:** bred tick and date clear (both, per the separate fix). The heifer-to-cow class prompt (`calving.js:216-221`) is asked **once per sheet session**.
- **Review / assistant path:** no "Add another" (the host owns one confirmed write). A spoken twin is a second entry. Not changed here.
- **Edit Animal calving history:** unchanged, one row per offspring (rows on the same date are adjacent).

**R12 Due-date and Pregnancy Check clip (LOCKED Cy and Eb, section 2.1).**

**R13 Default sire (Sr0, LOCKED, card t1859s7408).** Tim: "sire from the dam's last breeding record or single exposed bull, blank if unclear." Today the calving sheet has **no sire picker** and writes `sireAnimalId: dam.sireAnimalId` onto the calf only (`calving.js:155`), which is the **grandsire**, and never fills `sire_animal_id` / `sire_ai_bull_id` on the calving record (entity `animal-calving-record.js:9-10`; UX §14.7 steps 5 and the Sire row already specify both). That copy is **removed**.

Resolution, in order. `D` is the calving date being saved (`dateInput` / `calved_at`, date-only). **Previous calving** is the dam's latest `animal_calving_records.calved_at` **strictly before** `D` (`latestCalvingDate` over those earlier rows). A backdated calving that sits between two existing records uses only the one before `D`.

1. **Latest eligible breeding record.** Among `animal_breeding_records` for this dam with `date(bred_at) <= D` and, when a previous calving exists, `date(bred_at)` **after** that previous calving date, take the latest by `bred_at` (then `created_at`). Records on or before the previous calving are ignored (same idea as Eb). A record with no usable UUID (`sire_animal_id` and `sire_ai_bull_id` both null, name-only) is not used; fall through to (2). Method `bull` (or a row that only has `sire_animal_id`) → default `sireAnimalId`, `sireAiBullId` null. Method `ai` (or a row that only has `sire_ai_bull_id`) → default `sireAiBullId`, `sireAnimalId` null. If a row somehow has both, follow `method`. An explicit breeding record is used even if exposure would name a different bull.
2. **Otherwise, the single counted, Cy-clipped exposed bull covering conception.** Conception date = `D` minus `gestationDaysForSpecies` (cattle 283, sheep/goat 150, `bull-exposure.js:165`). `fertileFrom` = previous calving + `P` when a previous calving exists; otherwise no clip. Take `deriveBullExposureIntervals` rows for this dam with `includeInView === true` ("counted"; ambiguous join-date / migration-fallback rows are excluded, `:340`). Clip each interval's start to not before `fertileFrom`. A clipped interval **covers conception** when it contains that conception date (open `exposureEnd` counts). If **exactly one** distinct `bullId` remains, that is the default `sireAnimalId` (`sireAiBullId` stays null). Zero, two or more, no gestation (`other` / unknown species), or a conception date that no counted clipped interval covers → blank. Do not change `dueBandForFemale` / Pregnancy Check for this default. A bull who is inactive or culled **today** may be omitted by the current `isActiveBreedingMale` filter (`:310`); if that leaves the default blank, the user can still pick him. Do not widen the due-band helper; if this default needs a "include inactive as of the conception date" flag, keep it local to the sire helper.
3. **Otherwise blank.**

**Write both sides** when a default or a user choice is set: the calf animal (`sireAnimalId` / `sireAiBullId`, if a calf row is created) and the calving record (same two columns). Stillbirth with no calf row still writes sire on the calving record. **Never** write `dam.sireAnimalId` / `dam.sireAiBullId`.

**UI.** Add the Sire control UX §14.7 already specifies: the same AI / Bull toggle and pickers as the breeding sheet (§14.5). Pre-fill from the default; leave blank when the default is blank. **Always editable** (pick a different bull or AI sire, or clear). Changing the calving date recomputes the default only if the user has not edited sire in this session. "Add another" keeps the selected sire (twins share a sire unless the user changes it).

**Assistant / review.** The default is set when the sheet opens; a spoken sire overrides it. An unknown sire id is rejected (`manualEntry.invalidReference`), never silently swapped for the dam's sire.

**Calving-sync A1/A2/A4** (calf-to-dam link): apply the same default to **empty** sire columns on the new calving record, and to the calf only if **both** of the calf's sire fields are already empty. Do not overwrite a sire the calf already has. Never copy the dam's sire.

## 4. Edge cases

| Case | Behaviour |
|---|---|
| Dam species with no newborn class (goat on prod until Kd2 is applied) | R7: "—", Classes hint, offspring saved with no class. No one-tap add button. After Kd2 apply: Kid is listed and is the default |
| Species `other` | no newborn role, same as above; "offspring" wording |
| Custom farm class with a newborn role of the species | listed; default only if oldest |
| Archived newborn class | not listed |
| Dam: no group / two open / archived group | R5 |
| Stillborn, no tag | no calf row; class and group ignored |
| Stillborn with tag | calf created inactive; group not written; class kept |
| Backdated calving | group default is the dam's group **today**; membership `dateJoined` stays the calving date; window split uses today (OI-0137, `calving.js:183-187`). Unchanged |
| Calf-to-dam link in Edit Animal (`calving-sync.js` A1/A2/A4) | no class/group defaults; bred clear applies (separate fix); the Sc1 filter applies to that sheet's class list |
| Assistant sets an off-species class | R9: error, no save |
| Triplets | three rows, one per save, same date |
| Edit Animal: dam of another species than the class | R10 save guard (new mismatch blocks, legacy mismatch warns) |
| Calving record with no calf (`calf_id` null) | still the last-birth date for Cy |
| Dairy dam | dried-off field stays (`calving.js:112`) |
| Dam's own sire set, no breeding, no counted exposure | calf and calving-record sire stay blank (not the grandsire) |
| Breeding record on or before the previous calving | ignored; fall through to exposure or blank |
| Name-only breeding record (no sire UUID) | not used; fall through to exposure or blank |
| Two bulls with counted Cy-clipped exposure on the conception date, and no breeding record | blank; user picks |
| Exposure ended before fertileFrom | does not count for the sire default |
| Stillbirth, no calf row, sire known | sire is written on the calving record only |

## 5. Remaining decisions

**None on this brief.** Cycling days already exist (section 2.1). Gm is not a choice (R5). **Kd2** and **Sr0** were locked on card **t1859s7408** (5:41 AM ET).

The **Kd2 apply** is not a brief decision and is **not** approved by that card. Build prepares the script read-only (backup plan, asserts, expected rows, rollback) and reports to Orchestrator, who cards Tim for the apply yes. Until then, prod goat calving uses the R7 hint.

## 6. Acceptance tests

Bred state (separate bug-fix PR, Build owns; listed for the whole picture):
- **S1.** Entity: `confirmedBred` false with a date is invalid; `toSupabaseShape` sends a null date.
- **S2.** Calving sheet and calving-sync A1/A2/A4: dam ends `confirmedBred=false`, `confirmedBredDate=null` in one write.
- **S3.** Custom-sync heal: a queued animals letter with false + date is sent with a null date.
- **S4.** A stillbirth and a calf-to-dam link in Edit Animal also clear both.

Calving sheet (Cl0, Pk0, Gm, Nk, Hs0):
- **S5.** Beef cow: list = `calf` classes of `beef_cattle`; default Calf; **no Lamb option**.
- **S6.** Dairy cow: only `dairy_cattle` newborn classes; default the dairy calf class.
- **S7.** Ewe: only Lamb, default Lamb. Doe with a Kid class: only Kid, default Kid.
- **S8.** Doe **without** a Kid class: list is only "—", the Classes hint shows, Save works with `classId` null (Nk0).
- **S9.** No "Add the standard Kid class" button is rendered (Kd1 was not chosen). Before the Kd2 apply, S8 still holds on prod-shaped data.
- **S10.** Two `calf` classes: both listed, default the older; an archived calf class not listed.
- **S11.** Dam with no `classId`: all non-archived newborn classes of all species, no default.
- **S12.** Dam with one open membership: group defaults to it, banner shows its name, Save writes the offspring's membership with `reason: 'calving'`.
- **S13.** No open membership: "No group", no membership written. Dam in an archived group: "No group".
- **S14.** (Gm0 fallback) fixture with **two** open memberships: "No group" plus the several-groups hint. Not a Tim choice.
- **S15.** Stillbirth with defaults on: no membership written, calving row and bred clear still happen.
- **S16.** Manual class or group change is honoured and saved.
- **S17.** Assistant review: a Lamb class set on a cow is rejected with the invalid-reference error and nothing is written; a valid class and group save; no spoken class saves the defaults.
- **S18.** Seed pin: `ANIMAL_CLASSES_BY_SPECIES` has exactly one newborn-role class for each of beef, dairy, sheep and goat; onboarding a goat-only farm creates a Kid class (Nk, defaults).
- **S19.** Calving clears both bred fields (Hs0), nothing is copied into the calving note.

Edit Animal (Sc1):
- **S20.** Select a cow as Dam: class list = non-archived `beef_cattle` classes, all roles; no Lamb; no Heifer is hidden.
- **S21.** Change the Dam to a ewe: the list re-filters to sheep; if a cow class was selected, the inline error shows and Save is blocked.
- **S22.** Existing animal, dam unset, saved class Calf: list = beef classes only.
- **S23.** New animal, no dam, no class: all classes, grouped by species, none selected; picking Lamb then makes the species known.
- **S24.** Legacy animal with a dam and an off-species class, untouched: warning only, Save works. Archived saved class: shown "— archived", selected, not lost.
- **S25.** "Show classes for all species" lists everything grouped; choosing a class for a dam of another species is still blocked by the Save guard.
- **S26.** Composite lot: same filter by saved class species; no dam.
- **S27.** Regression pin: Animals -> Classes form, the animal-list class chips and the Dam select are unchanged.

Multiples (Tw0):
- **S28.** Twins on a ewe: two calving rows, same `dam_id` and `calved_at`, two different `calf_id`s, two lamb animal rows; the button reads "Add another lamb"; date, dried-off, class, group and sire persist; tag, weight, notes, stillbirth clear.
- **S29.** Triplets on a doe: three rows, "3 recorded", button reads "Add another kid"; a fourth works (no cap).
- **S30.** Each save uses a **distinct execution key** (the second Save is not deduped by `committed`); Cancel after the first save keeps the first offspring.
- **S31.** Heifer dam: the class prompt appears at most once per sheet session; the dam's bred fields stay clear.
- **S32.** Review/assistant mode shows no "Add another" button.
- **S33.** After twins, `latestCalvingDate` is the shared date and the due band is unaffected.

Due-date and Pregnancy Check (Cy, Eb):
- **S34. Cow 69 fixture.** Dam 69, last calving 2026-11-26 (calf Storm), cattle P=45, shared-event exposure 2026-08-31 -> open, gestation 283. On 2026-12-02: no earliest, no latest, no due row, no expected-calving date. On 2027-01-09 still none. On 2027-01-10: `2027-10-20 – …`. If the bull's window is closed on 2027-01-09: no band on or after 2027-01-10. A stale `confirmed_bred_date` 2026-04-20 with the tick on must not produce `2027-01-28`.
- **S35.** Dam with no calving record: raw exposure window, no wait. Calving row with `calf_id` null: `fertileFrom` uses `calved_at`.
- **S36.** Species: ewe and doe use P=25 (or the farm's saved sheep/goat value), cattle 45; `other` never gets a band or Pregnancy Check.
- **S37.** Pregnancy Check uses the same clip: exposure that ended before `fertileFrom` never qualifies; days-since-exposure counts from `max(exposureStart, fertileFrom)`; cow 69 qualifies no earlier than 2027-02-07 with the farm's 28/70 protocol.
- **S38.** Confirm date before the last calving, or before `fertileFrom`, is ignored and cannot invert the band; a confirm date on or after `fertileFrom` caps as today.
- **S39. Eb.** A dam that calved shows no expected-calving date. A breeding record with `bred_at` before `fertileFrom` is history only. A record with `bred_at` on or after `fertileFrom` shows its `expected_calving`. A dam with no calving is unaffected.
- **S40.** i18n: new strings (hint, several-groups, "Add another ...", "Saved ... N recorded", species mismatch error and warning, "Show classes for all species", sire labels if any new ones) exist in `en.json`; no hard-coded English.

Kid-class insert (Kd2, script / harness, outside the app PRs; no apply until the later card):
- **S41.** Expected rows on a 2026-12-02-shaped DB: exactly **two** inserts, one in Down East Beef and Lamb and one in Down East Dairy, each matching the seed Kid values in R7 (name Kid, `goat` / `kid`, weight 18, DMI 4.0, lactating null, weaning 90, N/P/K 0.45 / 0.11 / 0.31, not archived). No Wether row. No other class updated or deleted.
- **S42.** Idempotent: a second run against a DB that already has those rows inserts 0 and updates 0.
- **S43.** An operation that already has a non-archived goat `kid` class (any name) is skipped. An operation whose only Kid is archived still receives a new Kid row. A third, unnamed operation is not touched.
- **S44.** Pre-asserts fail closed if a target operation id is missing. Post-asserts: each inserted row matches R7; each target has exactly one non-archived goat `kid` class; the set of all other class ids is unchanged. Both inserts (or the ones still needed) commit in one transaction or not at all.
- **S45.** Rollback deletes only the inserted ids, and only when `animals.class_id` and `historical_animal_basis.class_id` have 0 references to them; otherwise it refuses and leaves the rows.

Default sire (Sr0):
- **S46.** Dam's own `sireAnimalId` is bull A, no eligible breeding record, no counted exposure: calf and calving-record sire fields stay **null** (not A). The grandsire copy at `calving.js:155` is gone.
- **S47.** Latest breeding record after the previous calving and on or before this calving date, method `bull` with `sireAnimalId` B: both the calf (if created) and the calving record get `sireAnimalId=B` and null AI. A breeding dated on or before the previous calving is ignored. A later eligible breeding wins over an earlier one.
- **S48.** Latest eligible breeding is method `ai` with `sireAiBullId` C: both rows get `sireAiBullId=C` and null animal sire. A name-only breeding record (no UUID) is not used; the default falls through to exposure or blank.
- **S49.** No usable breeding record, exactly one bull with a counted (`includeInView`) Cy-clipped exposure that covers the conception date (`D` minus gestation): that bull is the default `sireAnimalId`. Two such bulls, or zero, or only ambiguous intervals: blank.
- **S50.** Cy clip: exposure that ended before `fertileFrom` (previous calving + P) does not count. A dam with no previous calving has no clip. `other` / unknown species with no gestation: no exposure fallback (blank unless a breeding record applies).
- **S51.** The sire picker is shown and is pre-filled; a manual change or a clear is saved. Changing the calving date recomputes the default only when the user has not edited sire in this session.
- **S52.** "Add another" keeps the selected sire. Stillbirth with no calf row still writes sire on the calving record. Assistant: a spoken sire overrides the default; an unknown id is rejected and nothing is written.
- **S53.** Calving-sync A1/A2/A4: the same default fills empty sire columns on the new calving record; a calf that already has a sire is not overwritten; `dam.sireAnimalId` is never written.

## 7. Build notes

- **Migration:** **none.** The class-to-species link exists (20/20 on prod). Cycling days live on `farm_settings.return_to_cycle_days_{cattle,sheep,goat}` (migration 048, applied; this farm is still on 45/25/25). Multiples need no column. Sr0 uses existing sire columns on animals and `animal_calving_records`.
- **Kd2 data write (outside the PRs):** one-off script, not a file in `supabase/migrations/`. Needs a verified backup plus Tim's **separate apply yes** (not granted by t1859s7408). Build prepares it read-only: expected rows, pre/post asserts, rollback by inserted ids with a no-references guard, and a report to Orchestrator for the apply card. Design does not apply SQL.
- **PR split (Design recommendation, Build/Orchestrator decide):** (1) the bred-date fix, already locked and first. (2) **Cy + Eb calc PR** (`src/calcs/bull-exposure.js`, and the due row at `animals/index.js:853-880`): no dependency on the calving sheet, and cow 69 shows a wrong date on live data today, so it can go ahead of #533 C. (3) **Calving sheet PR**: Cl0, Pk0, Gm0, Nk0, Tw0, **Sr0**. (4) **Edit Animal Sc1 PR**, or with (3). (3) and (4) after #533 C. Kd2 apply can run before or after (3); until it is applied, goat calving on prod uses the R7 hint.
- **Files:** `src/features/health/calving.js`; a new pure helper (suggested `src/features/health/calving-defaults.js`: `newbornRolesForSpecies`, `newbornClassesFor(dam, classes)`, `defaultNewbornClass`, `damGroupDefault`, `defaultSireForCalving`) and a species-filter helper shared with `src/features/animals/index.js` (class select `:2182`, dam select `:2345`, save at `:2991`); `src/calcs/bull-exposure.js` (`dueBandForFemale`, `isPregnancyCheckMember`, `pickExpectedCalving`; sire default reuses `deriveBullExposureIntervals` / `gestationDaysForSpecies`); `src/features/animals/calving-sync.js` (empty sire columns only); `src/i18n/locales/en.json`; tests. Kd2 script lives outside `src/` in a one-off path Build chooses.
- **Docs to update in the PRs:** UX §14.7 (class and group rows built, banner, filter, Add another, multiples, Sire row now built under Sr0), UX §15 Edit Animal (class filter), due band (Cy, Eb): no CALC section exists for it, so the rules of record are this brief §2.1 rules 1–8 (the PR cites them in its Docs line), SCHEMA §9.9 (one row per offspring; multiples = same dam and date), PROJECT_CHANGELOG. Kd2 apply, when it happens, gets a changelog line only (no schema section).
- **Out of scope:** sex-specific newborn classes (Cl1), automatic class creation without a tap or an in-app add button (Nk1 / Kd1), several offspring in one sheet (Tw1), a DB-level class/species or one-open-membership constraint, inserting Wether, applying Kd2 without the later yes.
