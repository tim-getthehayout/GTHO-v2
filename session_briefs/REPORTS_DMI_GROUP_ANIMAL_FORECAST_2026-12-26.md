# Reports Hub: Forecast DMI by group and animal (LOCKED, ready for build, queued behind PR 2A)

**Status:** LOCKED (ready for build, queued behind PR 2A) (Dec 26, 2026, ~1:45 PM ET). Tim locked it on card `t2710s10729` (Dec 26, 2026, 1:30 PM ET), relayed by Orchestrator. Build starts it right after certification PR 2A (`feat/cert-standards-pr2a`) merges, so each stream keeps one active branch.
**Tim's additions after the lock:** `t2713u` (Dec 26, 2026, 1:40 PM ET): "On the DMI report let’s attach each calf to its dam . Visually maybe indent it visually? Not sure how this would work in a spreadsheet export?" `t2714u` (Dec 26, 2026, 1:41 PM ET): "Include birth dates and ages in months on unweaned calves". Both are specified in sections 3.8 and 3.9 and folded into sections 4 to 7. Status stays LOCKED.
**Tim's lock (`t2710s10729`):** selection "Add an as-of date picker for historical snapshots"; value "Lock the Forecast DMI by group brief with an as-of date picker for historical forecast snapshots, and queue it for build right after PR 2A."
**Source:** Tim asked (`t2708u`, Dec 26, 2026, 1:04 PM ET), relayed by Orchestrator `ask-u5r6x2`:
> "I am trying to figure out why my stored feed consumption is so off. I would like to be able to see a report of DMI by group (group header) with animal detail for each group. Weight of each animal, the DMI % of body weight setting for each animal, and the forecasted daily DMI for each animal. Group summary at foot of each group as well."

Tim added (`t2709u`, Dec 26, 2026, 1:06 PM ET), relayed by Orchestrator `ask-yntvci`:
> "Should probably also indicate for each animal pregnancy and lactation status"

**Base:** `main` `63df6656f04006f90e9722a998cd038546a801da` (PR #814 merged and live, stamp `b2026-12-26.1739-63df665`). Every `file:line` below was read from that tree (box copy `/workspace/gtho-test/sha-63df6656f040`, HEAD `63df6656…`).
**Proposed branch:** `feat/reports-dmi-forecast-by-group`, cut from `main` after PR 2A merges.
**Surface:** Client UI, i18n, unit tests and docs only. Proposed files:
- `src/features/reports/dmi-forecast-report.js` (new)
- `src/features/reports/index.js` (one TABS entry, one hub card, one route case)
- `src/i18n/locales/en.json`
- `tests/unit/reports-dmi-forecast.test.js` (new)
- `tests/unit/reports-hub-phase-0.test.js` (hub card list pin only, if it pins the card list)
- release-note pins only: `tests/unit/oi-0352-app-updates-whats-new.test.js`, `tests/unit/mobile-header-pwa-pr-a.test.js`
- `src/data/release-notes.js`, `PROJECT_CHANGELOG.md`, `session_briefs/REPORTS_DMI_GROUP_ANIMAL_FORECAST_2026-12-26.md`

Zero diffs under `src/calcs/`, `src/features/feed/`, `src/features/events/`, `src/features/connector/`, `supabase/`, or `src/features/connector/server/stored-feed-budget.js` (parked OI-0221). `RELEASED_SCHEMA_VERSION = 75` (`src/data/schema-release.js:30`) unchanged. No SQL, no migration, no prod data writes, no `gtho-mcp` or `gtho-onboarding` redeploy.
**Schema:** every field the report needs already exists in schema 75: `animals` (tag, name, sex, class, `is_bulk`, `bulk_head_count`, `confirmed_bred`, `confirmed_bred_date`, `active`, `cull_date`, `weaned`), `animal_weight_records`, `animal_classes` (`dmi_pct`, `dmi_pct_lactating`, `default_weight_kg`), `animal_group_memberships`, `groups`, `animal_calving_records`, `animal_lactation_periods`, `animal_breeding_records`, `event_group_windows`.
**Open questions for Tim:** none (0). The as-of date question is settled by `t2710s10729` (section 9).

---

## 1. What the report delivers

A snapshot of the **forecast dry-matter intake** (demand) on a chosen day, grouped by group, with one row per animal record. It shows the inputs the forecast uses (weight, DMI % of body weight, lactation status) plus pregnancy status, so Tim can see which animals drive the forecast that stored-feed consumption is compared against.

It is **not** a period report. Existing **DMI by group** and **DMI by animal** show allocated pasture and stored DM eaten over a date range. This report shows the forecast for one day: the **as-of date**, which defaults to today on the farm clock and can be set to any past date (Tim, `t2710s10729`).

| Item | Rule |
|---|---|
| As-of day | `asOf` (`YYYY-MM-DD`). Default: today on the farm clock (`readReportFarm().today`). Picker `max={today}`; a future or invalid value falls back to today. Computed inside `withZone(farm.tz, …)`, the same as the other DMI reports. Header line: **As of {asOf}**. Rules for a past `asOf` are in section 3.7. |
| Groups | Every non-archived group (`!group.archivedAt`), including empty ones. A group archived now is also shown when it has at least one membership live on `asOf`, labelled **Archived {date}** (icon ■ plus text). An archived group with no live membership on `asOf` is left out. |
| Animals | Live memberships on `asOf`: `dateJoined <= asOf` and (`dateLeft` null or `dateLeft > asOf`) (`isMembershipLive`, `src/calcs/primitives/animal-days.js`). This is the same member set `groupDayMembers` uses. Membership dates alone decide; the current `active` flag is not applied, so an animal culled after `asOf` still appears on `asOf`. |
| Not in a group | Animals present on the farm on `asOf` (section 3.7) with no live membership on `asOf` go in a final section **Not in a group**. They are listed but **not** added to the grand total, because farm demand only counts groups on open events. |
| Units | Farm unit system. Imperial shows lb and lb DM/day; metric shows kg and kg DM/day. Conversion goes through `metricText` / `metricNumber` (`src/features/reports/report-table.js:200-216`). |

## 2. Placement in Reports Hub

Reports Hub **Feed & intake** today has three cards (`src/features/reports/index.js:58-59`): **Feed & DMI** (`feed`), **DMI by group** (`dmiByGroup`), **DMI by animal** (`dmiByAnimal`).

**Recommendation: a new card, "Forecast DMI by group", in Feed & intake, right after "DMI by animal".** Route `#/reports/dmiForecast`.

| Option | Pros | Cons |
|---|---|---|
| **A. New card in Feed & intake (recommended)** | Keeps forecast (today) apart from allocated intake (period). No period picker to explain. Existing reports and their CSV shapes stay unchanged. Deep link is stable. | One more card in the hub. |
| B. Second view inside **DMI by group** | Name matches Tim's words "DMI by group". | DMI by group is period-based; a today-only view inside it needs a toggle and hides the period control on one view. Mixes two meanings of "DMI" on one screen. Touches a report just changed by #814. |
| C. Expand rows inside **DMI by animal** | Animal rows already exist. | DMI by animal is per animal across groups over a period, not grouped with headers and footers. Same period mismatch. |

## 3. Calculation rules (read-only use of existing calcs)

The report calls existing exported helpers and changes none of them.

### 3.1 Group forecast (the number the rest of the app uses)

`groupDayDmi(gw, today, ctx)` (`src/calcs/window-helpers.js:181-215`) returns `{ kg, dmiPct, basis, fallbacks, head, avgWeightKg }`, with `kg = head × avgWeightKg × dmiPct / 100`.

- `gw` is always the synthetic open window `{ id: 'group:<id>', groupId, dateLeft: null }`. Do **not** pass a real `event_group_windows` row: for a closed window, `getLiveWindowHeadCount` and `getLiveWindowAvgWeight` return the stored snapshot, and `mixDay` moves the member day back. The synthetic window makes head, average weight and members all read live memberships on the day passed in, for today and for a past `asOf`.
- The day argument is `asOf` (today by default): `groupDayDmi(gw, asOf, ctx)`.
- `head` = live head count, with bulk lots contributing `bulkHeadCount` (`animalHeadCount`).
- `avgWeightKg` = live average weight (`getLiveWindowAvgWeight`).
- `dmiPct` = weight-weighted mix of each member's class/lactation DMI % (`weightedMix` over `groupDayMembers`).
- `ctx` = memberships, animals, animalClasses, animalWeightRecords, calvingRecords, animalLactationPeriods.

The group footer **Forecast daily DMI** is this `kg`. The grand total is the sum of `kg` over the groups shown (including an archived group shown because it had members on `asOf`).

Head counting note: `getLiveWindowHeadCount` counts heads from memberships and the animal's current `bulkHeadCount`; it does not look at `animals.active`. A membership left open on an inactive animal would still count. On Down East Beef today there is none (53 active records, 53 live memberships).

### 3.2 Per-animal weight

From `groupDayMembers` (`src/calcs/primitives/animal-days.js`, `computeGroupDayMembers`):
1. Latest finite weight record on or before the day (`latestWeightForAnimal`). For a bulk lot the record is the **lot total**.
2. Else the class default weight × heads (`animal_classes.default_weight_kg`).
3. Else no weight.

There is no weight column on `animals`; weights live only in `animal_weight_records`.

**Weight source label** (text, always shown):
- **Logged {date}** when a record is used. Date = the record's farm-local day.
- **Class default** when the class default is used.
- **No weight** when neither exists.

Tie note: when two records share the same `recordedAt`, `latestWeightForAnimal` keeps the first one in store order (`stamp > bestStamp` is strict). The report shows whichever record the calc uses, so the row always matches the forecast.

### 3.3 Per-animal DMI % of body weight and its source

There is **no per-animal DMI % override and no group or operation DMI % override** in schema 75. DMI % lives on the animal class only (`src/entities/animal-class.js:10-11`). `classDmiPctFor(cls, lactating)` (`src/calcs/primitives/rates.js`) resolves it in this order:

| Order | Condition | % used | Source label |
|---|---|---|---|
| 1 | Lactating, and class `dmi_pct_lactating` > 0 | class lactating % | **Lactating class %** |
| 2 | Class `dmi_pct` > 0 | class % | **Class %** (when lactating with no lactating %, add **(no lactating % set)**) |
| 3 | Class % blank, and the onboarding seed has a rate for species + role | seed % | **Standard class %** |
| 4 | No class, or no rate anywhere | 2.5 | **Default 2.5%** |

Pregnancy does **not** change DMI %. Lactation does, through the class lactating %.

### 3.4 Per-animal forecast daily DMI

`member.weightKg × pct / 100`. `groupDayMembers` already stores a bulk lot's **lot-total** weight, so heads are not multiplied again (same note as `splitAcrossMembers`, `src/calcs/dmi-by-animal-report.js`).

The sum of the animal rows in a group equals the group footer whenever every member has a weight (logged or class default). That holds for Down East Beef today (section 8). When a member has no weight, `groupDayDmi` spreads the group average onto it, so the rows can add up to less than the footer. In that case the footer stays the app's number and a note under the footer says: **Some animals have no weight. The group forecast uses the group average weight for them, so the animal rows may not add up to the group forecast.**

### 3.5 Lactation status

- **Individual females:** derived on read by `lactationStatusOn(animal, today, { calvingRecords, animals, animalClasses })` (`src/calcs/lactation.js:162`). Lactating from the latest calving on or before today until the calf is weaned (non-dairy) or dry-off is recorded. A sold, culled or dead calf does **not** end lactation (`DEPARTED_OFFSPRING_COUNTS_AS_WEANED = false`, `src/calcs/lactation.js:16`). There is no manual lactating flag for individuals.
- **Female bulk lots:** dated `animal_lactation_periods`. `lactatingHeadsOnLot` gives lactating heads, capped at lot head count. `splitLotDayMembers` splits the lot into a lactating member and a dry member, each with its share of lot weight.
- **Males and male lots:** not applicable.

### 3.6 Pregnancy status

- Stored as `animals.confirmed_bred` (boolean) and `animals.confirmed_bred_date`. The app labels these **Confirmed bred** / **Not confirmed bred** (`src/i18n/locales/en.json` `statusConfirmedBred`, `statusNotConfirmedBred`).
- `animal_breeding_records.expected_calving` can hold an expected date. `dueBandForFemale` (`src/calcs/bull-exposure.js:629`) estimates a due band from bull exposure. The report shows the recorded status only; it does not compute due dates.
- Males: not applicable. Bulk lots: show the lot's own flag, with **(lot)** after it.


### 3.7 Historical as-of date (Tim, `t2710s10729`)

Every date-dependent read uses `asOf` in place of today. What the schema can and cannot reconstruct:

| Input | Rule on `asOf` | History stored? |
|---|---|---|
| Group membership | `isMembershipLive(m, groupId, asOf)`: joined on or before `asOf`, not left on or before `asOf`. A cull closes memberships on the cull date (`confirmCull`, `src/features/animals/cull-sheet.js:253-257`). | Yes, dated membership rows. |
| Animal active / culled | Group rows follow membership dates only (same as the app's demand). For **Not in a group**: include an animal with no live membership on `asOf` when (`birthDate` is null or `birthDate <= asOf`) and it had not left by `asOf`: `cullDate > asOf`, or no `cullDate` and `active !== false`. An inactive animal with no `cullDate` has no dated departure, so leave it out for every `asOf` and do not guess. There is no purchase/arrival date on `animals`; an animal with no birth date counts as present. | Partly: birth date and cull date are dated; inactive without a cull date is not. |
| Weight | `latestWeightForAnimal(records, animalId, asOf)`: latest finite record whose day is on or before `asOf`; else class default × heads; else no weight. The weight source label shows **Logged {date}** with that record's date. | Yes, dated weight records. |
| Lactation (individual) | `lactationStatusOn(animal, asOf, ctx)`. Calvings after `asOf` are ignored by the function (latest calving on or before `asOf`). | Yes, derived from dated calving, weaning and dry-off records. |
| Lactation (female lot) | `lactatingHeadsOnLot(animal, asOf, periods)` and `splitLotDayMembers` with `dateStr = asOf`. | Yes, dated periods. |
| Weaning hint | Evaluate relative to `asOf`: dam lactating on `asOf`, calving on or before `asOf`, and `asOf >= calving + weaning age`. **(calf not marked weaned)** when the calf is not weaned, or its `weanedDate > asOf`. **(calf left, not marked weaned)** only when the calf's `cullDate` is on or before `asOf`. Do not call `overdueWeaningDams` directly for a past date: its `isDeparted` check uses the calf's current state, so a calf that left after `asOf` would count as gone. Compute the hint in the report file. | Yes, with the cull-date rule above. |
| Pregnancy | See below. | **No.** `confirmed_bred` is a current-state flag. |
| Class | Current `classId`, `dmi_pct`, `dmi_pct_lactating`, `default_weight_kg`. | **No** class-change history. |
| Lot head count | Current `bulk_head_count`. | **No** lot head-count history (a partial cull changes the count in place). |

**Pregnancy on a past `asOf`.** Schema 75 stores only `animals.confirmed_bred` (current boolean) and `animals.confirmed_bred_date`. Recording a birth clears both (`src/features/animals/calving-sync.js:80`, `src/features/health/calving.js:348`). No table stores past confirmation changes. So for `asOf < today`:
- Male: **Not applicable**.
- `confirmed_bred = true` and (`confirmed_bred_date` null or `<= asOf`): **Confirmed bred {date}**.
- `confirmed_bred = true` and `confirmed_bred_date > asOf`: **◷ Not confirmed by this date** (the recorded confirmation is dated later).
- `confirmed_bred = false`, and the dam has a calving record with farm-local calving day `> asOf`: **? Unknown for this date** (a later birth clears the stored confirmation, so the earlier state is not kept).
- `confirmed_bred = false`, otherwise: **Not confirmed bred (current record)**. This is the current flag; an earlier confirmation that was unticked by hand cannot be recovered.
- For `asOf = today`, keep the labels in 4.4.

**Presence and first group on a past as-of date (2027-01-02).** A past date lists only animals that were on the farm that day. If acquired_date is set, it is the arrival date, and the animal is not listed before it. Otherwise, an animal with no birth date is on the farm when there is evidence on or before the as-of date: a weight record, a membership start, a calving record for that animal, or an event group window covering that date for the group of its earliest valid membership. If none of that evidence is on or before the date, the animal counts as on the farm from its earliest weight or membership start, or from its created day when it has neither. Birth and departure rules for **Not in a group** stay as above. A recorded membership that is live on the date is still shown even if the birth date is later.

Before an animal's earliest valid membership starts, if it was on the farm, the snapshot places it in that first group and notes **Group from first recorded membership**. A membership that never counted (date left on or before date joined, including reversed rows) is not the first record. Carrying back applies only before the earliest valid membership, never across a recorded move or weaning, and never before the birth date.

The **All groups** line includes the weight unit and the words "total weight", for example "All groups: 161 head · 55,012 lb total weight · forecast 1,557 lb DM/day", or kg on a metric farm. The CSV weight column header already names the unit, so the CSV "All groups" row is unchanged.

Add one note under the method note whenever `asOf < today`: **Historical snapshot. Weights, group membership and lactation are read as of this date. Class, DMI % settings and lot head counts are the current values. Pregnancy shows the current record, or Unknown when a later birth cleared it.**


### 3.8 Calves attached to their dams (Tim, `t2713u`)

**Dam linkage in schema 75.** Two places store it: `animals.dam_id` and `animal_calving_records` (`dam_id` + `calf_id`; `dam_id` is required on a calving record). On Down East Beef they agree completely: 36 animals have `dam_id`, all 36 have a calving record, and no `dam_id` differs from its calving record's dam. All 13 calves in Cow-Calf Herd have both, and each dam is in Cow-Calf Herd today.

**Which dam.** Use `animals.dam_id`. If it is empty, use the dam on the calving record whose `calf_id` is this animal (latest `calved_at` if more than one). If neither exists, the animal has no known dam.

**Who attaches.** A row attaches under its dam only when all of these hold on `asOf`:
1. The row is an offspring-role animal: its class role is `calf`, `lamb` or `kid` (`OFFSPRING_ROLE_BY_SPECIES`, `src/calcs/lactation.js:18-23`). Grown offspring (heifers, steers, and so on) never attach, even if their dam is in the same group. On Down East Beef, replacement heifers Aster and Midnight have dams 143 and 1 in Cow-Calf Herd; they stay normal rows in Replacement Heifers.
2. The row is not a bulk lot.
3. Its dam is a member of the **same group section** on `asOf` (same membership rule as section 1).
4. The dam row is itself a top-level row (one level only).

**Order inside a group.** Top-level rows keep the existing order (label, numeric-aware). Each attached calf goes directly beneath its dam. Several calves under one dam are ordered by birth date ascending (unknown birth date last), then label, then id.

**Depth and cycles.** One level only. If the dam row is itself attached under another dam, or the dam link points to the row itself or forms a loop, the row stays top-level. Build the attachment from the dam links in one pass and never recurse.

**Edge cases.**
- Dam in another group on `asOf`, dam culled or sold on or before `asOf`, dam not a member on `asOf`, or dam archived: the calf is a normal top-level row in its own group. If the dam record exists, add **Dam: {dam label}** in the Notes (subtle text on screen, no indent).
- No known dam: normal top-level row, no dam note.
- Dam is a bulk lot in the same group: attach under the lot row, same rules.
- **Not in a group** section: same rules within that section only. A calf there attaches only if its dam is also in **Not in a group** on `asOf`.
- Totals: an attached calf is a regular group member. It counts once in Head, Total weight, Forecast daily DMI, lactating and confirmed-bred counts, and the grand total. Attachment changes display order only, never the numbers.

### 3.9 Birth date and age in months for unweaned calves (Tim, `t2714u`)

**Birth date.** Use `animals.birth_date`. If it is empty, use the farm-local day of `calved_at` on the calving record whose `calf_id` is this animal. On Down East Beef all 36 born animals have `birth_date`, and it equals the calving day on every one.

**Unweaned on `asOf`.** Weaning is stored on the calf: `animals.weaned` and `animals.weaned_date`. `animal_calving_records` has no weaning column. The app treats a calf as weaned only when `weaned === true`, and dates it by `weaned_date`, or by the calf's `updated_at` day when `weaned_date` is empty (`src/calcs/lactation.js:120-121`). A row shows birth date and age when:
1. Its class role is an offspring role (`calf`, `lamb`, `kid`), and
2. It is unweaned on `asOf`: `weaned !== true`, or `weaned === true` and its weaning day is after `asOf`. A calf weaned after `asOf` is unweaned on `asOf`.

A departed calf does not count as weaned (same as `DEPARTED_OFFSPRING_COUNTS_AS_WEANED = false`).

**Age in months.** No age-in-months helper exists in the codebase. Use:
`ageMonths = round(daysBetween(birthDate, asOf) / 30.4375, 1)`, where `daysBetween` is calendar days (`calendarDaysBetween`, `src/calcs/primitives/time.js`), and round half up to 1 decimal. If the birth date is missing, or is after `asOf`, show no birth/age line and leave both CSV cells blank.

**Screen text.** **Born {short date} ({age} mo)**, e.g. **Born Feb 18, 2026 (10.2 mo)**, using `formatShortDate` (`src/utils/date-format.js:14`). Down East Beef on Dec 26, 2026: 2601 born Feb 18, 2026, 311 days, 10.2 mo; 2613 born Dec 1, 2026, 25 days, 0.8 mo. All 13 Cow-Calf calves are unweaned today.

## 4. Screen layout

### 4.1 Top of report
1. Title **Forecast DMI by group**.
2. **As of {asOf}**, with an **As-of date** picker (`input type=date`, `max={today}`, value `asOf`, `data-testid="reports-dmi-forecast-asof"`) and a **Today** button (`data-testid="reports-dmi-forecast-today"`) that resets `asOf` to today. When `asOf < today`, show the label **◷ Historical snapshot** (icon plus text) beside the date. Keep `asOf` in the route hash as `#/reports/dmiForecast?asOf=YYYY-MM-DD` so a snapshot can be linked; omit it for today.
3. CSV export button (same component as other reports).
4. Method note (plus the historical note from 3.7 when `asOf < today`): **Forecast daily DMI = weight × DMI % of body weight. Lactating females use the class lactating % when one is set. This is the forecast intake, not measured stored feed eaten.**
5. Grand total line: **All groups: {head} head · {total weight} · forecast {amount} {unit} DM/day**.

### 4.2 Each group (desktop, 1280×800)
Group header row: **{Group name}** · {head} head. An archived group shown for a past `asOf` adds **■ Archived {date}**. If the group has no open event window on `asOf`, add the text label **Not on an open event on this date** (icon ▵ plus text).

Animal table columns, in order:

| # | Column | Content |
|---|---|---|
| 1 | Animal | Tag, or name, or **Untagged**. Bulk lot: name plus **{n} head lot** underneath (same as DMI by animal). Attached calf (3.8): indented, with **↳ Calf of {dam label}** (connector plus text). Unweaned calf (3.9): **Born {short date} ({age} mo)** underneath. |
| 2 | Class | Class name and species label. |
| 3 | Head | 1 for an individual; lot head count for a bulk lot. |
| 4 | Pregnancy | Icon plus text (4.4). |
| 5 | Lactation | Icon plus text (4.4). |
| 6 | Weight ({unit}) | Weight used by the forecast. Bulk lot: lot total, with **{per-head} / head** underneath. |
| 7 | Weight source | **Logged {date}**, **Class default**, or **No weight**. |
| 8 | DMI % of BW | The % used. |
| 9 | DMI % source | Source label from 3.3. |
| 10 | Forecast daily DMI ({unit} DM/day) | Row forecast. **—** when no weight. |

Group summary footer (bottom of each group), labelled **{Group name} summary**:
- Head (individuals plus lot heads)
- Total weight
- Average weight per head (the `avgWeightKg` used by `groupDayDmi`)
- Effective DMI % of BW (the `dmiPct` from `groupDayDmi`)
- Forecast daily DMI for the group (`groupDayDmi` kg)
- Lactating head count and confirmed-bred count, as text: **{n} lactating · {m} confirmed bred** (on a past `asOf`, {m} counts rows labelled Confirmed bred; rows labelled Unknown for this date are counted separately as **{u} pregnancy unknown**)

Empty group: header, **No animals in this group.**, no footer numbers (or zeros).

Sort: groups A→Z by name, **Not in a group** last. Within a group, top-level animals by label (numeric-aware), lots after or among them by label, and attached calves directly beneath their dam (3.8). Column sorting is **off** inside groups so the header/footer grouping stays intact.

### 4.3 Mobile (390×844)
Each group is a section with its header. Each animal is a card:
- Line 1: animal label, class. Attached calf card: indented under its dam's card, with **↳ Calf of {dam label}**.
- Line 1b (unweaned calves only): **Born {short date} ({age} mo)**.
- Line 2: pregnancy label, lactation label (icon plus text).
- Line 3: **Weight** value and source.
- Line 4: **DMI % of BW** value and source.
- Line 5: **Forecast daily DMI**.

Group summary card at the bottom of the section, then the next group. No horizontal scrolling needed.

### 4.4 Status labels (never color alone)
Every status is an icon plus words, reusing the `reports-flag` chip style (`src/features/reports/report-table.js:11-27`, "A flag always pairs an icon with text. Color is extra.").

| Status | Icon | Text |
|---|---|---|
| Confirmed bred | ✓ | **Confirmed bred {date}** (date omitted when missing; then add **(confirm date missing)**) |
| Not confirmed bred | ○ | **Not confirmed bred** |
| Pregnancy not applicable (males) | – | **Not applicable** |
| Lactating (individual) | ● | **Lactating since {calving date}** |
| Dry (individual female) | ○ | **Dry** |
| Lot lactation | ● / ○ | **{L} of {H} lactating** |
| Lactation not applicable (males) | – | **Not applicable** |

Optional text hint, not a warning color: when a dam is lactating and her calf is past the class weaning age, add **(calf not marked weaned)**; when the calf has left the herd without a weaning record, add **(calf left, not marked weaned)**. Compute the hint in the report file without changing `src/calcs/`, using the `asOf` rules in 3.7 (do not call `overdueWeaningDams` for a past date).

Historical pregnancy labels (`asOf < today`, section 3.7), each icon plus text: **◷ Not confirmed by this date**, **? Unknown for this date**, **○ Not confirmed bred (current record)**.

## 5. CSV export

Flat file, one row per animal record, with group columns repeated on every row, then one **Group summary** row after each group's animals, then one **All groups** row. A `Row type` column lets a spreadsheet filter animal rows from summary rows. Summary rows are kept because Tim asked for a group summary at the foot of each group. Animal rows follow the screen order, so each attached calf row sits directly beneath its dam row. The hierarchy is carried by the **Dam** and **Attached to dam** columns, never by leading spaces in **Animal**, so sorting, lookups and formulas keep working. `Row type` stays **Animal** on calf rows, so filters and `SUMIF` on Animal rows still include them.

Filename: `csvFilename({ farmName, reportKey: 'dmiForecast', today: asOf })` → `{farm}-dmiForecast-{asOf}.csv`.

| # | Column | Animal row | Group summary row |
|---|---|---|---|
| 1 | Row type | Animal | Group summary / All groups |
| 2 | As of | `asOf` | `asOf` |
| 3 | Group | group name | group name (All groups on the last row) |
| 4 | Animal | label, exactly as shown, with **no leading spaces** for attached calves | blank |
| 5 | Class | class | blank |
| 6 | Species | species label | blank |
| 7 | Sex | Female / Male | blank |
| 8 | Lot head count | lot heads, blank for individuals | blank |
| 9 | Head | 1 or lot heads | group head |
| 10 | Pregnancy status | Confirmed bred / Not confirmed bred / Not applicable; on a past `asOf` also Not confirmed by this date / Unknown for this date / Not confirmed bred (current record) | {m} confirmed bred |
| 11 | Confirmed bred date | date or blank | blank |
| 12 | Lactation status | Lactating / Dry / Not applicable / {L} of {H} lactating | {n} lactating |
| 13 | Lactating since | date or blank | blank |
| 14 | Weight ({unit}) | weight used | total weight |
| 15 | Weight per head ({unit}) | same as weight for individuals; lot total ÷ heads for lots | average weight |
| 16 | Weight source | Logged / Class default / No weight | blank |
| 17 | Weight date | record date or blank | blank |
| 18 | DMI % of BW | % used | effective DMI % |
| 19 | DMI % source | source label | blank |
| 20 | Forecast daily DMI ({unit} DM/day) | row forecast | group forecast (`groupDayDmi`) |
| 21 | Notes | e.g. calf not marked weaned; not on an open event on this date; no weight; **Dam: {dam label}** when the dam is known but the calf is not attached | note from 3.4 when it applies |
| 22 | Dam | dam label when a dam is known (attached or not); blank otherwise; blank on summary rows | blank |
| 23 | Attached to dam | Yes when the row is attached under its dam in this section; No otherwise; blank on summary rows | blank |
| 24 | Birth date | `YYYY-MM-DD` for unweaned calves (3.9); blank otherwise | blank |
| 25 | Age (months) | numeric, 1 decimal, as of `asOf`, for unweaned calves; blank otherwise | blank |

Numbers use `metricNumber` (no thousands separators). CSV headers are English, like the other report CSVs.

## 6. Tests
- Unit: per-animal rows for individuals, bulk lots, and a female lot split into lactating and dry members; each DMI % source label; each weight source label; footer equals `groupDayDmi` kg; row sum equals footer when all weights exist; note appears when a member has no weight.
- Unit: pregnancy labels (confirmed with date, confirmed without date, not confirmed, male not applicable); lactation labels (lactating since, dry, lot count, male not applicable).
- Unit: **Not in a group** section lists active unassigned animals and is excluded from the grand total; archived groups with no live membership on `asOf` excluded; empty group shows its empty text.
- Unit: CSV columns, row types, and order; imperial and metric.
- Unit: every status chip renders an icon and text.
- Unit, historical `asOf` (past date):
  - Default `asOf` is today; a future or invalid `asOf` falls back to today; **Today** resets.
  - Past weight: an animal with weights before and after `asOf` uses the latest record on or before `asOf`; a record after `asOf` is ignored; with no record on or before `asOf`, the class default applies.
  - Past membership: an animal that moved groups after `asOf` appears in its `asOf` group; an animal culled after `asOf` still appears on `asOf`; an animal that joined after `asOf` does not.
  - Past lactation: a dam lactating today but calved after `asOf` is Dry on `asOf`; a dam whose calf was weaned after `asOf` is Lactating on `asOf`; a female lot uses periods covering `asOf`.
  - Weaning hint on `asOf`: not shown before calving + weaning age; "calf left" only when the calf's cull date is on or before `asOf`.
  - Pregnancy on `asOf`: confirmed with date on or before `asOf`; confirmation dated after `asOf` → Not confirmed by this date; not confirmed now with a later calving → Unknown for this date; otherwise Not confirmed bred (current record).
  - Archived group with members on `asOf` is shown with **Archived {date}**; archived group without members on `asOf` is not.
  - **Not in a group** on `asOf` follows the presence rule in 3.7.
  - Historical note appears only when `asOf < today`; CSV filename uses `asOf`.
- Unit, dam attachment (`t2713u`): calf attaches under its dam in the same group on `asOf`; several calves under one dam ordered by birth date, then label; dam in another group, culled dam, and missing dam stay top-level, with **Dam: {label}** in Notes when the dam is known; grown heifer with dam in the same group does not attach; self-link and two-row loop stay top-level; one level only; attachment uses `asOf` membership (a calf whose dam left the group after `asOf` still attaches on `asOf`); **Not in a group** attaches only within that section; group footer and grand total unchanged by attachment.
- Unit, birth date and age (`t2714u`): unweaned calf shows **Born {short date} ({age} mo)**; `weaned` false and null both count as unweaned; a calf weaned after `asOf` is unweaned on `asOf`; a calf weaned on or before `asOf` shows neither; non-offspring rows show neither; age uses days / 30.4375 rounded half up to 1 decimal, evaluated on `asOf`; missing birth date falls back to the calving day.
- Unit, CSV: calf rows directly beneath their dam; **Dam**, **Attached to dam**, **Birth date**, **Age (months)** columns; no **Animal** value starts with a space; calf rows keep `Row type = Animal`.
- Existing report tests unchanged except hub card list and release-note pins.

## 7. Playwright evidence
`390×844` (top and scrolled to a group footer) and `1280×800`, plus the CSV, for today, **and the same views after picking a past `asOf` date** (showing the picker, the **Today** button, the **Historical snapshot** label and the historical note), plus the past-date CSV named with that `asOf`, for a farm with at least one bulk lot and one lactating cow. Include at least one indented calf row directly beneath its dam, showing **↳ Calf of {dam label}** and **Born {short date} ({age} mo)**, on both `390×844` and `1280×800`, and the CSV with the Dam columns. `consoleErrors` and `pageErrors` empty.

## 8. Down East Beef diagnostic (read-only, prod `sxkmultsfsmfcijvsauf`, Dec 26, 2026)

Method: read-only SELECTs, then the app's own modules from `63df6656` (`groupDayDmi`, `groupDayMembers`, `classDmiPctFor`, `lactationStatusOn`, `farmStoredDmiByDate`, `computeFarmPlanSummaryCore`) run on the box against a JSON snapshot of the farm's rows. Farm units imperial; timezone America/New_York; schema 75.

### 8.1 Today's forecast by group (Dec 26, 2026)

| Group | Head | Forecast lb DM/day |
|---|---|---|
| Cow-Calf Herd | 35 (22 cows, 13 calves) | 802.90 |
| Sheep | 54 (Ewes lot 52, Breeding Rams lot 2) | 202.50 |
| Goats | 57 (Goat Breeding Stock lot) | 199.50 |
| Shenk Cows | 5 (4 cows, 1 heifer) | 115.00 |
| Replacement Heifers | 5 | 68.75 |
| Shenk Yearling Heifers | 4 | 68.75 |
| Bull Group | 1 (Omar) | 34.00 |
| **All groups** | **161** | **1,491.40** (676.49 kg) |

53 active animal records, 53 live memberships, none unassigned, none in two groups. Every member has a logged weight, and every basis is `members` (no default fallbacks).

### 8.2 Stored feed eaten vs forecast
Stored-feed plan (Reports → Stored feed): period Oct 1, 2026 – Apr 1, 2027. December planned 676.579 kg DM/day = 1,491.6 lb DM/day, the same as today's herd forecast.

| Window (counted days) | Stored feed eaten, avg lb DM/day | Herd forecast need, avg lb DM/day | Eaten ÷ need |
|---|---|---|---|
| Nov 1 – Nov 30 (30) | 1,463.8 | 1,477.8 | 99.1% |
| Nov 26 – Dec 25 (30) | 1,670.1 | 1,495.1 | 111.7% |
| Dec 1 – Dec 25 (25) | **1,809.4** (45,233.9 lb total) | 1,492.0 | **121.3%** |
| Oct 8 – Dec 25 (79) | 1,559.5 | 1,449.9 | 107.6% |

December eaten is about **318 lb DM/day (21%) above** the forecast. Plan summary: December eaten 20,517.75 kg vs planned 16,914.48 kg over 25 counted days; residual waste at close 1,550.47 kg (3,418 lb) season to date.

Where December stored feed went (DMI by group, Dec 1 – Dec 25, lb DM): Cow-Calf Herd stored 29,945.2; Shenk Cows 4,289.1; Shenk Yearling Heifers 2,638.9; Replacement Heifers 2,564.1; Bull Group 1,268.1; Sheep stored 2,117.4 (pasture 3,057.0); Goats stored 2,086.1 (pasture 3,011.7). Cattle groups are on **F - 5, marked no pasture**, since Dec 23. Sheep and goats are on F - 1 to F - 4 pasture.

### 8.3 Anomalies found

1. **Calf weights are still birth weights.** All 13 calves in Cow-Calf Herd have one weight record each, dated at or one day before birth (sources `calving` or `import`): 50 to 100 lb. At 3% that is 1.50 to 3.00 lb DM/day each, 27.90 lb DM/day together. The calf class default is 113 kg (249.1 lb). The forecast uses the logged birth weight because a record beats the class default.
2. **Adult weights are stale.** All 22 Cow-Calf cows are 1,250 lb from the Mar 15 import; the 4 Shenk cows are 950 lb from Mar 15; Omar is 1,700 lb from Mar 20; Replacement Heifers are 550 lb from Mar 15. No later weights exist. Actual weights today are unknown, so this is a risk, not a measured error.
3. **Lactation kept on by unweaned calves.** 14 of 22 Cow-Calf cows are lactating, so they use 3.0% instead of 2.5%. Four calves are past the 205-day calf weaning age and not marked weaned: 2601 (born Feb 18, 311 days, dam 70), 2602 (Mar 21, 280 days, dam 4), Chestnut (Mar 27, 274 days, dam 17), Brownie (Apr 25, 245 days, dam 15). Cow 207 is lactating from her May 6 calf May, who was sold Nov 12 without a weaning record; a departed calf does not end lactation in the current rule. Each of these cows carries 6.25 lb DM/day more than at the dry rate.
4. **Sheep and goat lots have no lactation periods** (`animal_lactation_periods` has 0 rows for the operation). Ewes (52) use the dry 3.0% and the goat does (57) use the dry 3.5%. If any are lactating, their forecast is low (lactating rates 4.5% and 5.0%).
5. **Heifer 17 (Shenk Yearling Heifers) has two weight records with the same timestamp** (May 5, 2026 12:00 UTC): 550 lb and 600 lb. The calc keeps the first in store order, which is 550 lb. Effect about 1.25 lb DM/day.
6. **Pregnancy:** 8 cows are confirmed bred: 2, 6, 7, 9, 35, 44, 99 (confirmed Apr 20) and 31 (confirmed Nov 10). All 8 are dry. No breeding records exist (0 rows), so no expected calving dates are recorded. Pregnancy does not affect DMI %.
7. **Lots look consistent.** Ewes 6,500 lb ÷ 52 = 125 lb/head; Goat Breeding Stock 5,700 lb ÷ 57 = 100 lb/head (after the Nov 20 partial cull); Breeding Rams 300 lb ÷ 2 = 150 lb/head. Early Nov 6 entries of 125 lb (ewes) and 100 lb (goats) look like per-head weights, but later lot totals replaced them.
8. Bale basis is consistent: 600 lb per bale at 90% DM = 540 lb DM per bale.

**Reading:** stale and birth-weight records, and lactation kept on by unweaned or departed calves, push the forecast down, which makes stored feed eaten look high against it. They do not explain the whole 318 lb DM/day December gap on their own, and the true current weights are not recorded. Waste, refusals and bale weights are the other side to check. The new report puts weight, weight date, DMI % and its source, lactation and pregnancy side by side so Tim can see these inputs per animal.

## 9. Open questions
None (0). Tim settled the as-of date on card `t2710s10729` (Dec 26, 2026, 1:30 PM ET): add an as-of date picker for historical snapshots.

## 10. Gates
- Design review is one pass after Homelab Git Bridge reports the PR ready with box suite results and Playwright evidence.
- Client-only: FF-merge and Pages deploy on Design PASS. No migration card.
- Queued for GTHO Build right after PR 2A merges (Tim, `t2710s10729`).
