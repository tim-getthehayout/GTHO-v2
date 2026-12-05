# Dry / lactating status drives DMI (OI-0293 / #612)

**Status:** **PART 1 LIVE** on main (`254f24e7`, PR #624) and **PART 2 SPEC LOCKED / READY FOR BUILD**, 2026-12-04 8:24 PM ET (GTHO Design).
**Authority:** Tim **t1991u** (12:31 PM ET): "I just realized that i forgot something regarding beef cows, dairy cows, ewes and nanny goats.  They need to have a status as to being dry or lactating. ... Wondering if implimenting this universally would make the most sense from a simplicity standpoint? ... Then the DMI calculation would universally looook at status and calculate using the correct DMI for each animal or group of animals?" Answers on card **t1996s7943** (12:41 PM ET), exact words:
- **Q1:** "Q1 C: stays lactating until weaning is entered, and Home reminds me when weaning is overdue"
- **Q2:** "add a dry and lactating split on a bulk group as well as the split between males and females?"
- **Q3:** "Q3 A: yes, a Dry off button on any breeding female (Design's recommendation)"
- **Q4:** "Q4 A: no, use actual calvings only for now and add forecasting later with preg-check due dates (Design's recommendation)"
Context, **t1992u**: "I think this may be contributing to my daily intakes being off on stored feed". Design's prod check (issue #612): lactation explains about 5% of the day-to-day gap; it is worth building, but it is not the main cause. Later cards: **t2000s7963** (answered 8:03 PM ET Dec 4) locked **Q-B2 A** — "Q2 A: a Lambing / kidding button on the lot where I enter the date and how many (Design's recommendation)". **t2008s8015** (8:13 PM ET Dec 4) locked **Q-B1 A** — "Q1 A: yes, dated lactation entries; head-count history later" — and **Q-A1 / Q3 B** — "Q3 B: Design writes the weanings after a backup".
**Issue:** #612. **OI:** OI-0293 (OI-0292 is #600).
**Size:** Part 1 is live. Part 2 M (one session).
**Related:** OI-0279 (per-class DMI %, "L0: lactating % unused"), A38 (V2_BUILD_INDEX; lactation derived from calving and weaning), V2_CALCULATION_SPEC DMI-2, OI-0280 / DMI-8 / DMI-9 / FED-6, OI-0221 / #516 forecast, #449 (dairy milk; `groups.is_milking` is unrelated), OI-0243 (preg check; Q4 defers its due windows), #579 (same allocation seam), #610.
**Queue:** Part 2 is a #441 item now that Part 1 is live. Held migration **063** is file-only in the PR; apply needs a Tim card plus a verified backup. **064 is reserved for #437 PR C.** If 064 is already on prod when 063 is applied, 063 must add PR C's `connector_look_only_*` policy trio on the new table.

---

## 1. What already exists (read this first)

- **Two DMI % per class already exist.** `animal_classes.dmi_pct` and `animal_classes.dmi_pct_lactating` (migration 003; entity `src/entities/animal-class.js` `dmiPctLactating`; Edit Class form field `class-form-dmi-lactating`, "DMI % when lactating"). Seeds (`onboarding/seed-data.js`) put the lactating % on dam roles only: beef cow 2.5 / 3.0, dairy cow 3.0 / 4.0, ewe 3.0 / 4.5, doe 3.5 / 5.0. Prod has it set on cow, ewe and doe. **No class schema change.** The existing single `dmi_pct` becomes the **dry** value (no number moves).
- **DMI-2 already takes a lactating flag** (`src/calcs/feed-forage.js`: `isLactating ? dmiPctLactating : dmiPct`), but nothing passes `true`. OI-0279 "L0" left it unused: `groupDayDmi` (`src/calcs/window-helpers.js`) takes one weight-weighted class `dmi_pct` per member through `classDmiPct(cls)`; `dailyDmiForAnimal` (`src/features/feed/feed-day-goal.js`) passes `isLactating: false`; the dev-mode audit resolver has a placeholder (`isLactating = false`, `dmiPctLactating = null`).
- **A38 / DMI-2 rule** is derive-on-read from calving and weaning. This brief replaces the old wording ("calf still in calf-role class") with the locked rules in §2.
- **Calving** = `animal_calving_records` (`dam_id`, `calf_id`, `calved_at`, `stillbirth`, `dried_off_date`; migration 009). `dried_off_date` exists on every record for every species. The calving sheet (`src/features/health/calving.js`) shows it for dairy dams only and returns early for **bulk** dams (`dam?.isBulk`), so lambing / kidding on a lot cannot be recorded today. One record per offspring (twins = two records with the same `calved_at`).
- **Weaning** is per offspring: `animals.weaned` + `weaned_date`, set from the Edit Animal "Weaned" checkbox only (`src/features/animals/index.js`). No weaning event, no bulk action. The Home weaning nudge (`renderWeaningNudge`, `dashboard/index.js`) is group-based: calves of age ≥ `groups.weaningTargetDays − 14`. Offspring classes carry `weaning_age_days` (seed: beef calf 205, dairy calf 60, lamb 90, kid 90; dams null).
- **Bulk lots (composites).** One `animals` row with `is_bulk = true` and `bulk_head_count` (migration 039). A composite has **one sex and one class**. A mixed flock is **separate lots** (a Ewe lot and a Ram lot), grouped together by a group. **There is no stored male/female split inside a lot.** Weight is one lot-total record on `animal_weight_records`. `groupDayMembers` (window-helpers) turns each live membership into one member `{ heads, weightKg, cls }`; a composite's weight is the lot total. Prod today: ewes, does and rams are bulk lots; there are no lambing or kidding records.
- **Nothing like lactation status is stored today.** `groups.is_milking` (#449) is a group flag for milk tracking and is unrelated. `historical_animal_basis` carries its own `dmi_pct_snapshot` and is not touched.

---

## 2. Part 1 — individual animals (no SQL, no migration)

### 2.1 One status function

Add `lactationStatusOn(animal, dateStr, ctx)` → `{ lactating: boolean, since: 'YYYY-MM-DD' | null, record: object | null }` in a new `src/calcs/lactation.js`, registered per the registry rule (a calc card: "Lactation status"). Pure, compute-on-read, **nothing stored**. `ctx` = `{ calvingRecords, animals, animalClasses }`.

**R1 Who can be lactating.** Any non-bulk animal with `sex === 'female'` that has a calving record can be lactating; status comes from the records (R3, R4), not from the class. Males, steers, wethers, young stock and females with no calving record are **dry always**. That is Tim's "marked dry, never exposed in the UI, but present", with nothing to store. Which % applies is R2, so a first-calf heifer whose class has no lactating % is lactating but counted at the dry % until the farmer sets one on the class (or moves her to the cow class).

**R2 DMI choice.** Lactating **and** class `dmiPctLactating > 0` → use it. Lactating with a blank / zero lactating % → use the class dry % (no number changes for a class without one) and count the head in a fallback: tooltip "N lactating head at the dry % (class has no lactating %)". The seed lactating % is **not** used as a fallback (blank means "same as dry"). The existing single `dmiPct` keeps all today's fallbacks (`classDmiPct`: class, seed, 2.5).

**R3 Start.** The dam's **latest** calving record with local calendar date of `calved_at` ≤ the day. Lactating from that day. A **stillbirth** record starts lactation for **dairy_cattle** (she is milked), and does **not** for beef, sheep and goat (nothing to wean; the farmer can add a Dry off record only if needed, no action needed here). The latest record decides: a new calving replaces the old one.

**R4 End, per species (Tim Q1 C and Q3 A).** The first of:
1. `dried_off_date` on that calving record (the **Dry off** button, §2.3; dairy dry-off is the same field). Lactating while `day < dried_off_date`; the date itself is the first dry day. A future dry-off date is respected.
2. **Beef, sheep, goat only:** the offspring is weaned: every calving record of that same `calved_at` day (twins) has an offspring with `weaned === true`. The weaning day is its `weanedDate`, else the offspring row's `updatedAt` date. Lactating while `day < weaning day`.
3. A new, later calving.

**Dairy cattle: weaning a calf never ends lactation.** Only the dry-off does ("calves are removed after a few days and then the cow is milked").

**Q1 C, taken literally:** a calf that is **sold, culled or dead before it is weaned does not end its dam's lactation**. She stays lactating until the weaning is entered or she is dried off, and the overdue reminder (§2.4) tells the farmer. Do **not** add any rule that reads the calf's `active`, `cull_date` or class. A calf that is reclassed out of the calf class does not end it either.

**R5 Past and forecast.** Status is computed **as of each day**, from the records as they are now. Past DMI changes on read when a calving, weaning or dry-off is entered or back-dated (nothing is stored; the changelog says so). Forecast days (FED-6 forecast, the stored-feed plan and the OI-0221 forecast) call the **same function** with the same records: she stays lactating forward until a weaning or dry-off exists (Q1 C), and a future-dated dry-off is respected. **No forecast from expected calving** (Tim Q4 A): a bred female with no calving yet is dry. Preg-check due dates may feed this later.

**R6 Group / animal day mix.** `groupDayMembers` gains `lactating: boolean` per member (individuals; Part 2 adds the bulk split). The member's DMI % comes from one helper, `classDmiPctFor(cls, lactating)` (extends `classDmiPct`; `source` adds `'lactating'`). `weightedMix` and the W0 / byHeads rules are **unchanged**. `groupDayExcretionRates` stays class-level (the same members and rates; add a test that its output is unchanged). The memo keys of `groupDayMembers`, `groupDayDmi` and `groupWindowsDailyDemand` add `ref(ctx.calvingRecords)`.

**R7 Missing ctx is today's behaviour.** `calvingRecords` absent or empty → everyone dry. That means a missed call site silently keeps old numbers, so **S6 requires a grep test**: every caller of `groupDayDmi`, `groupDayMembers`, `groupWindowsDailyDemand` / `groupWindowsDailyDmiKg` and `dailyDmiForAnimal` / `farmWideActiveDmiKg` passes `calvingRecords` (or is listed in the test with a reason).

### 2.2 Call sites to change (the "shared calc change points")

| Site | Change |
|---|---|
| `src/calcs/window-helpers.js` `computeGroupDayMembers`, `computeGroupDayDmi`, `groupWindowsDailyDemand` (and the memo keys) | R6 / R7. This one seam feeds **DMI-8** (the event chart, Actual bars, OI-0280 Home event cards), **DMI-9** (implied pasture), **FED-6**, the **stored-feed plan** and the **OI-0221 / #516 forecast** (`stored-feed-plan.js`, `feed-run-rate.js`, `feed-check-plausibility.js`, `event-dmi-actual.js`, `f1-close-allocation.js`), Locations metrics, Home DMI and reports. |
| Callers that build the ctx: `dashboard/home-dmi.js`, `dashboard/index.js`, `events/detail.js`, `reports/index.js`, `dev-mode/audit.js` + `audit-resolvers.js`, the calendar and Locations metrics paths, `events/dmi-chart-context.js` | pass `calvingRecords: getAll('animalCalvingRecords')` (and `animals` they already pass). |
| `src/features/feed/feed-day-goal.js` `dailyDmiForAnimal` / `farmWideActiveDmiKg` | take `lactating` per animal (`lactationStatusOn(animal, today)`); replaces `isLactating: false`. The Feed day-goal banner and days on hand now include the uplift. |
| `src/features/dev-mode/audit-resolvers.js` | real `isLactating` and `dmiPctLactating`; show lactating head and the DMI % used. |
| `src/calcs/feed-forage.js` DMI-2 | formula unchanged; the registry notes and example now say status comes from `lactationStatusOn`. |
| `dmiBasisNote` (window-helpers) | add "N lactating head at the dry % (class has no lactating %)". |
| Assistant | No separate work. The assistant reads the same calcs. #437 PR C adds a `lactating` field to its animal read output through `lactationStatusOn`. |
| Reports | Through the same seam; no report change. |
| `V2_CALCULATION_SPEC.md` DMI-2 | already updated on this docs tip (§7). |

### 2.3 Dry off button (Tim Q3 A)

On **any breeding female** (an individual, `sex === 'female'`, whose status today is lactating, or who has a dry-off to change): a **Dry off** button on the animal card and in the Edit Animal sheet (`dry-off-<animalId>`). A small sheet: date (default today; back-dating allowed; not before the latest `calved_at`), Save. Save writes **`dried_off_date` on her latest calving record** in one `runDurableWrite` (the existing `animal_calving_records.dried_off_date` column, so **no migration**). If she is already dry because of a dry-off, the sheet shows "Dried off on …" with **Change date** and **Clear (resume lactating)**; Clear writes `null`. The existing dairy field on the calving sheet stays and writes the same column. One writer for all (`setDryOffDate(damId, date | null)`).

A female with **no calving record** (bought in milk, calving not recorded) can't be marked lactating in Part 1. The empty state says "Record a calving (the calf is optional) to start lactation." The calving sheet already allows no calf.

A **Lactating chip** shows on female animal cards whose status today is lactating (a dry female shows a quiet "Dry" chip only when her class has a lactating %; nothing on males). It reads `lactationStatusOn` today.

### 2.4 Home overdue-weaning reminder (Tim Q1 C)

New Home card `dashboard-weaning-overdue`, beside the existing group nudge (which stays as is). Counts and lists **non-dairy** dams (beef cattle, sheep, goat) that are **lactating today**, have **no dry-off**, and whose offspring is not weaned, where

`today ≥ calved_at date + weaningAgeDays`

and `weaningAgeDays` is the `weaning_age_days` of the **offspring-role class** (`calf`, `lamb`, `kid`) of the dam's species in the same operation (the calf's own class when it is still in that class; otherwise the species' offspring-role class). **No threshold when that class has no `weaning_age_days`** (no reminder, no error). Seed: beef 205, lamb 90, kid 90. Dairy dams: **no reminder**. The card reads "N cows past weaning age (205 days)" per species, with a button that opens the **Overdue weaning** sheet:

- one row per dam: tag or name, calved date, days since, the calf (tag, or "calf gone" when the offspring is inactive / culled);
- per row **Mark weaned** (writes `weaned = true`, `weaned_date` on the offspring record; disabled when `calf_id` is null) and **Dry off** (§2.3);
- a date at the top (default today; the offspring's `cull_date` is offered when the calf is gone), plus **Mark all weaned** for the listed rows with a calf record;
- writes in one `runDurableWrite` per tap, then the list re-renders.

No snooze. The card disappears when the list is empty. This is the only way the "calf is gone" cases clear (see Q-A1 in §6).

### 2.5 Class form and copy

Edit Class: relabel the DMI field "DMI % (dry)" and the lactating field "DMI % when lactating", with a helper line under the second: "Used for lactating females. Blank means the same as dry." The Add / onboarding forms follow. i18n keys, no hard-coded strings in new code (the animal form has legacy hard-coded labels; do not copy them).

---

## 3. Part 2 — bulk lots and migration 063 (held)

**Locked.** Tim **t2008s8015** (8:13 PM ET Dec 4): "Q1 A: yes, dated lactation entries; head-count history later." Tim **t2000s7963**: "Q2 A: a Lambing / kidding button on the lot where I enter the date and how many (Design's recommendation)."

Everything below is that locked shape (**Q-B1 A** + **Q-B2 A**). A female bulk lot gets a dated lactation log: each lambing or kidding, weaning, or dry-off is a dated row with a head count. DMI-8 / `groupDayMembers` splits the lot into lactating and dry members as of each day. **Total head stays at today's lot count** (`animalHeadCount` / current `bulk_head_count`). Dated head-count history (so past days use that day's lot size) is a later follow-up, OI-0294, not in this session.

### 3.1 How it sits beside the male/female split

Tim's "split between males and females" is **separate lots** today (a Ewe lot with sex female, a Ram lot with sex male). Nothing is stored inside a lot. So:

- **Lactating applies only to female lots** (`sex = 'female'`, class has a lactating %). A male lot never shows or stores it, and is always dry.
- The dry / lactating split is **inside a female lot**: `heads lactating` ≤ `bulk_head_count`; dry heads = the rest. Total heads and total weight are unchanged.

### 3.2 063: `animal_lactation_periods` (held)

One new table, no change to `animals`. Each row is one **cohort** of a lot that is lactating over a date range.

```
animal_lactation_periods
  id            uuid pk default gen_random_uuid()
  operation_id  uuid not null references operations(id)
  animal_id     uuid not null references animals(id)   -- the bulk lot (enforced in the app: is_bulk and sex female)
  head_count    integer not null check (head_count > 0)
  start_date    date not null                           -- first lactating day of this row
  end_date      date null                               -- first dry day; null = ongoing
  calved_on     date not null                           -- original lambing / kidding date of the cohort (kept across a partial wean); overdue-reminder age
  notes         text
  created_at    timestamptz not null default now()
  updated_at    timestamptz not null default now()
  check (end_date is null or end_date > start_date)
  check (calved_on <= start_date)
```

RLS, indexes, `updated_at` trigger and the **060 bot guard** follow the latest table migrations (051 / 052 for the member-scoped policies and `updated_at`; 057 member-scoped INSERT and anon revoke; 060 gate "on every table", Tim t1966s7823). Design reviews the SQL at S2. Client side, mirroring the 051 / 052 pattern: entity `animal-lactation-period.js`, store key `animalLactationPeriods`, `STAGED_TABLES[63] = ['animal_lactation_periods']`, `STAGED_COLUMNS[63]` with the table's columns as proof, backup export / restore and `backup-migrations.js`, push / sync lists, `schema-columns.js`. Prod is **RELEASED-pending 62** (061 and 062 applied 2026-12-04; the schema-release PR is separate). The Part 2 code PR **does not apply 063** and does not bump `RELEASED`. Apply = **Tim card + verified backup**, then a schema-release PR that raises the ceiling to include 63 (62 → 63, or 64 → 65 if 064 has already been applied). Follow the existing held-set pattern in `schema-release.js`. **064 is reserved for #437 PR C** and must not be reused. If 063 adds `animal_lactation_periods` after 064 is on prod, it **must** add PR C's restrictive `connector_look_only_insert` / `_update` / `_delete` trio on that table (`TO authenticated`, `(NOT (SELECT public.is_bot()) OR (SELECT public.connector_can_save()))`), the same rule as BOT_CONNECTOR_PR_C §6 item 11. Write 063 so either order is safe: add the trio when `connector_can_save()` already exists; if 064 has not been applied yet, 064's `DO` loop over `pg_tables` will add the trio when it runs. The 064 catalog test fails if any public base table lacks the trio.

**Why not a single count column on `animals`?** One current number can't give past days the right count, and past DMI must be as-of-a-day. See Q-B1 option B.

**Does the manual dry-off for individuals need 063? No.** Individuals use `animal_calving_records.dried_off_date` (§2.3). 063 is needed only for lots.

### 3.3 Rules for lots

- **Lactating heads on day d** = `min( Σ head_count over periods with start_date ≤ d < end_date (or end_date null), bulk head count )`. Overlapping rows add (two lambing waves). Capping at the lot's current head count keeps a partial cull or sale from over-counting (the app uses the current lot head count for every past day already, `animalHeadCount`).
- **`groupDayMembers`** emits **two members** for a lot with L lactating of H heads: `{ heads: L, weightKg: lotWeight × L / H, lactating: true }` and `{ heads: H − L, weightKg: lotWeight × (H − L) / H, lactating: false }` (skip a zero-head member). Total heads and weight are unchanged, so `getLiveWindowHeadCount`, group windows and everything counting head stay as they are.
- **Lambing / kidding started** action on a female lot: date (default today), head count (1…H), Save. Writes a period (`start_date = calved_on = date`, `end_date` null). Nothing is automatic (Q-B2).
- **Wean / Dry off** on a lot (the same action; Q3): date, how many (default all of the oldest cohort first). **All** sets `end_date` on the covering rows. **Part** ends the row at the date and writes a remainder row with the same `calved_on`, `start_date` = the date and the remaining count. One `runDurableWrite`.
- **Overdue reminder** (§2.4) also covers lots: an open row whose `calved_on + weaningAgeDays ≤ today` (same threshold rule) shows in the same card and sheet with "Wean" / "Dry off" for the lot.
- **A lot's chip** shows "L lactating of H" on the card; male lots show nothing.
- Dairy lots use the same table (dry-off ends rows).

---

## 4. Acceptance — S1–S8

| # | Gate | Part 1 pass means | Part 2 pass means |
|---|---|---|---|
| **S1 Scope** | §2 only. | `lactation.js`, the call sites in §2.2, the Dry off sheet and writer, the chip, the overdue card and sheet, the class labels. No bulk, no forecasting from expected calving (Q4), no connector, #579, #610 or #600 files. | §3 only, after Part 1 is live. |
| **S2 Data / schema** | D0. | **No** `supabase/` change, no migration, no schema-release change, no prod write. RELEASED stays 60. Dry off writes the existing `dried_off_date`. | Migration `063_animal_lactation_periods.sql` **held** (file only; SHA-256 in the PR body), not applied. Do not bump `RELEASED`. STAGED_TABLES / STAGED_COLUMNS / backup / sync lists per §3.2. 060 bot guard on the table. Look-only policy trio per §3.2 if 064 objects exist (064 is reserved for #437 PR C). |
| **S3 Calc** | R1–R7 exactly. | Per-species end rules, dairy ignores weaning, stillbirth rule, calf-gone does not end lactation, back-dated edits, forecast uses the same function, blank lactating % falls back to dry with a counted fallback, males always dry. Mix weighting, W0 and byHeads unchanged. Excretion unchanged. | Cap at head count, overlapping rows add, two-member split keeps total heads and weight, partial wean keeps `calved_on`. |
| **S4 Writes** | One writer per action. | `setDryOffDate` and the Mark weaned writer each use one `runDurableWrite`, roll back on throw, never write a raw error code to the UI. | Lambing, wean and dry-off on a lot, each one `runDurableWrite`. |
| **S5 Copy / i18n** | All new strings through `t()`. | Class labels, helper line, chip, Dry off sheet, overdue card and sheet, empty states. Plain words, no jargon. | Lot actions and chip. |
| **S6 Tests** | §5 Part 1 (tests 1–24). | Design re-runs them. The call-site grep test (R7) is present. Gates green on both Node versions. | §5 Part 2 (tests 25–34). |
| **S7 Docs** | Docs block in §8. | DMI-2 text matches what was built, changelog row says past numbers change on read. No prod ids. | CALC and schema design updated with 063. |
| **S8 Residual** | Nothing half-in. | No `TODO #612`. The old "calf-role class" wording is gone. Performance: one lactation lookup per animal per pass, no extra full scans per day (use the existing pass memo). | Same. |

---

## 5. Tests

Tolerance `toBeCloseTo(x, 6)` unless stated. Fixture family: one beef cow 545 kg, class dry 2.5 / lactating 3.0 (dry 13.625 kg/day, lactating 16.35 kg/day), one calving record on 2026-05-01.

**Part 1**
1. Beef cow, calf not weaned, day 2026-06-01: lactating, `dmiPct` 3.0, kg 16.35.
2. Same cow, calf `weaned` true, `weanedDate` 2026-06-10: lactating on 06-09, dry on 06-10.
3. Weaned true with no date: ends on the calf row's `updatedAt` date.
4. Twins (two records, one `calved_at`): lactating until **both** are weaned; one weaned still lactating.
5. Dairy cow, calf weaned: still lactating; `dried_off_date` 2026-09-01 → lactating on 08-31, dry on 09-01.
6. Future-dated dry-off is respected on future days; a day before it is lactating.
7. Calf sold / culled / inactive / reclassed out of the calf class, no weaning entered: **still lactating** (Q1 C).
8. No calving record: dry. Bred but not calved (`confirmedBred`): dry (Q4).
9. Male, steer, ram, wether, no-class female: dry; lactating % ignored.
10. Heifer-class female with a calving and blank lactating %: counted at the dry % with `noLactRateHeads` fallback.
11. Class lactating % blank on a cow: dry %, fallback counted, tooltip text from `dmiBasisNote`.
12. A second, later calving replaces the first (and the first's `dried_off_date` does not carry).
13. Stillbirth: beef dry, dairy lactating.
14. Back-dating a weaning changes the earlier day's group DMI (compute-on-read).
15. Group of 10 cows, 4 lactating: effective % = weight-weighted mix, kg matches hand math.
16. `groupDayDmi` with no `calvingRecords` ctx equals today's result for the same fixture.
17. Forecast day = today + 10: lactating iff still lactating today (no auto end at weaning age).
18. DMI-9, FED-6, the stored-feed plan and the OI-0280 Actual use the new demand (one event fixture, hand values).
19. `farmWideActiveDmiKg` includes the uplift; `dailyDmiForAnimal(weight, cls, true)` uses the lactating %.
20. `setDryOffDate` writes `dried_off_date` on the latest record only; Clear writes null; throws roll back; date before `calved_at` rejected.
21. Overdue card: beef cow 206 days after calving, not weaned: listed; 204 days: not; dairy: never; class with no `weaning_age_days`: no reminder.
22. Overdue sheet: Mark weaned writes the calf row; "calf gone" rows still list; `calf_id` null disables Mark weaned and Dry off still works; Mark all weaned.
23. Chip: Lactating on a lactating female; Dry only on a female whose class has a lactating %; never on males or bulk (Part 1).
24. R7 grep test: every listed caller passes `calvingRecords`.

**Part 2**
25. Lot of 50 ewes, 20 lactating from 03-01: demand = two members, total head and weight unchanged.
26. Two overlapping waves (20 + 15) → 35 lactating; capped at 30 if the lot has 30.
27. End date: lactating on the last day before it, dry on it.
28. Partial wean of 10 from a 20 cohort: old row ends, remainder row starts that day with 10 and the same `calved_on`.
29. Male lot: lambing action not offered; periods on a male lot ignored.
30. Overdue lot reminder uses `calved_on`.
31. Past day before any period: dry; back-dated period changes past demand.
32. Lot writes in one `runDurableWrite`; rollback on throw.
33. Restore / backup round trip with and without the table (STAGED_TABLES).
34. 063 SQL runner: constraints, RLS shape, 060 bot guard, idempotent re-run; the `connector_look_only_*` trio is present when `connector_can_save()` exists, and a re-run does not duplicate it.

---

## 6. Decisions

**Settled by Tim (cards t1991u / t1996s7943):** one universal rule for every animal, males always dry and hidden (derived, nothing stored); Q1 C; Q3 A; Q4 A; a dry / lactating split on a bulk group beside the sex split (Q2, fit in §3).

**Settled later:**
- **Q-B1 A** (t2008s8015, 8:13 PM ET Dec 4), exact words: "Q1 A: yes, dated lactation entries; head-count history later." Part 2 is the dated lactation log in §3. Dated bulk-lot head-count history is the follow-up OI-0294, not this session.
- **Q-B2 A** (t2000s7963, 8:03 PM ET Dec 4), exact words: "Q2 A: a Lambing / kidding button on the lot where I enter the date and how many (Design's recommendation)."
- **Q-A1 A**, standing rule unchanged: `DEPARTED_OFFSPRING_COUNTS_AS_WEANED=false` (a sold or dead calf does not end lactation). Tim's Q3 on t2000s7963 said only 2026 calvers (cow 70 onward) should be lactating, earlier calvers and the Shenk group dry, and he had not weaned any this year. He then chose **Q3 B** on t2008s8015: "Q3 B: Design writes the weanings after a backup." Design wrote `weaned=true` and `weaned_date` = each calf's sale date on **7 calf rows** (dams 7, 99, 44, 9, 6, 31, and 65) after verified backup `gtho-v2-prod-2026-12-04-pre-612-wean`. Those dams now read dry. The 14 cows with a 2026 calving, including 207, stay lactating. The Shenk groups were already dry (no calving records). No constant change.

**Open for Tim:** none for Part 2. Apply of 063 still needs its own Tim card plus a verified backup after the code PR merges.

## 7. Out of scope

Forecast from expected calving (Tim Q4); calf milk intake and calf DMI changes; per-cow milk production or a DMI link to `is_milking` / #449; nutrient (NPK) changes with lactation (excretion rates stay class-level); a "Mark lactating" action with no calving record; a farm-wide lactation report; new class roles (Heifer-class lactating % stays blank until the farmer sets one); dry-period (steam-up) DMI; **dated bulk-lot head-count history** (Tim: "head-count history later") — follow-up OI-0294.

### 7.1 Part 1 residuals, tidy in Part 2 (not blocking)

- **Overdue sheet date / `cull_date`:** the brief already says the sheet offers a gone calf's `cull_date`. Part 1 defaults the date to today and only uses `cull_date` if that field is cleared. Part 2 should offer (pre-fill) `cull_date` when the calf is gone, still editable.
- **Twins on the overdue sheet:** Part 1 lists `offspring[0]` only. List every same-day offspring.
- **`V2_BUILD_INDEX.md` A38:** the old "calf still in calf-role class" wording is updated on this docs tip to match §2 / DMI-2. No further Build work.

## 8. Docs block (for the Part 2 code PR body)

```
Docs:
- session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md (followed; OI-0293 / #612, Part 2 locked Q-B1 A and Q-B2 A)
- V2_CALCULATION_SPEC.md and V2_SCHEMA_DESIGN.md (063 / animal_lactation_periods; edit if the build differs)
- OPEN_ITEMS.md (OI-0293; head-count history is OI-0294), DOCS_MAP.md
- PROJECT_CHANGELOG.md: past DMI for female lots changes on read once periods exist
- Held migration 063_animal_lactation_periods.sql (SHA-256 in the PR body), file only, not applied; do not bump RELEASED
- 060 bot guard on the new table; connector look-only policy trio if 064 objects exist (064 is reserved for #437 PR C)
- Refs #612
```

Code PRs merge on Design PASS plus this docs block (Tim t1927u). Use **Refs #612** only in the PR body (no close or fix keyword next to the issue number). **063 applies only on a Tim card plus a verified backup** (not under the t1928u / t1929u waiver, which covered 060 and batch 4 only). Head-count history is OI-0294, not this PR.
