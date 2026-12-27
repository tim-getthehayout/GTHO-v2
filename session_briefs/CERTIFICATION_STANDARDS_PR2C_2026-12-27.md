# Certification standards, Phase 2: PR 2C threshold callouts (LOCKED)

**Status:** LOCKED (Sunday, December 27, 2026, ET). Ready for GTHO Build once the Schema 77 + 78 release is underway or done. Build order: after PR #823 (bulk unweaned ADG, held 078).
**Source rulings:** Tim Joseph, locked decisions D1–D8 on card `t2703s10705` (Dec 26, 2026, 11:44 AM ET), D8 updated on `t2706s10714` (12:11 PM ET), and the Past-Event Weights & Bulk ADG card `t2724s10784` (7:03 PM ET). Tim asked for PR 2C to be drafted after the 077 + 078 release (`t2730u`, Dec 27, 2026, 2:06 AM ET). All relayed by Orchestrator.
**Baseline inspected (read-only):** `main` @ `2354c6c9cf72ab01c27d7abb9800e493fab054c8` (PR #823), clone `/workspace/gtho-test/sha-2354c6c9cf72`. `RELEASED_SCHEMA_VERSION = 76`, `HELD_SCHEMA_VERSIONS = [77, 78]` (`src/data/schema-release.js:33,237`), `TOOL_VERSION = '16'`, demo clone `TARGET_SCHEMA_VERSION = 76`. Latest migration files: `077_certification_seasons_supplements_attachments.sql`, `078_farm_settings_unweaned_adg.sql`.
**Companion docs:**
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_GAP_MAP_2026-12-26.md` §2 (standard rules), §3 (overlap matrix), §4.B (pasture %, coverage, implied intake)
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_PHASE2_PLAN_2026-12-26.md` §2 (principles), §3.2, §6.3, §8, §9, §10
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_PR2A_2026-12-26.md` and `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_PR2B_2026-12-26.md` (also in `session_briefs/`)
- `/workspace/gtho-briefs/REPORTS_HUB_CERT_PHASE1_2026-12-26.md` (neutral metrics)

**Branch & base:**
- **Branch:** `feat/cert-standards-pr2c-threshold-callouts`
- **Base:** `main` @ `2354c6c9cf72ab01c27d7abb9800e493fab054c8`, or later `main` if the Schema 77 + 78 release PR merges first. A restack is fine.
**PR docs block (required by `AGENTS.md`):** `Docs: session_briefs/CERTIFICATION_STANDARDS_PR2C_2026-12-27.md` (copy this locked brief into `session_briefs/` in the PR).
**Open questions:** none. Every detail is settled by D1–D8, the gap map, the Phase 2 plan and repo conventions. §10 lists the Design rulings that fill gaps.

---

## 0. Tim's locked decisions applied to PR 2C

| ID | Locked decision | Binding requirement in PR 2C |
|---|---|---|
| **D1** | PR 2A (done, schema 76) → PR 2B (merged, held 077) → **PR 2C (threshold callouts, 100% client-only)** → Phase 3 (certifier audit packet) | PR 2C adds advisory callouts only. No schema, migration, or packet. |
| **D2** | Standards and grazing seasons are per **operation**. Targets are OPT / AGA / NOP. Down East Beef is not certified organic (AGA has no NOP prerequisite; OPT requires active NOP). | Read `operations.certification_standards` and `grazing_seasons.operation_id`. Show the OPT prerequisite callout when `opt` is enabled without `nop`. |
| **D3** | Text refs (2A) + private uploads (2B) | Unchanged. PR 2C reads no attachment files. |
| **D4** | Zero MCP / Farm Assistant catalog changes | No connector edits. The new calc module is **not** registered (see §3.1 and §10). |
| **D5** | Disqualification edits are owner/admin only (done in 2A) | Unchanged. PR 2C only reads `disqualified_standards`. |
| **D6** | Turn on standard-based threshold callouts (icon + text, never color alone) in PR 2C once `grazing_seasons` exists | This PR. Callouts appear only when at least one standard is enabled. |
| **D7** | Surface new certification fields and callouts in Reports Hub during Phase 2 | Main surface: Reports Hub → Season, plus per-row callouts on DMI by group and DMI by animal (§5). |
| **D8** | Certification-relevant deletes become archives | Archived grazing seasons, supplement logs, animals and batches are handled as §4 says. PR 2C adds no delete path. |

**Accessibility (Tim, Dec 24, 2026):** Tim has trouble distinguishing some colors. Every callout pairs an **icon (`aria-hidden="true"`) with a status word**. Color is never the only signal, and no callout depends on color at all.

---

## 1. Scope and non-goals

**In scope**
1. A pure calc module `src/calcs/certification-thresholds.js` that evaluates the §4 rules from rows the caller passes in.
2. Reports Hub → **Season** (`#/reports/season`): a **Certification threshold callouts** section with a season-year picker, per-standard summary callouts, per-class (NOP) and per-animal (OPT) pasture-share tables, and a CSV export.
3. Reports Hub → **DMI by group**: a NOP pasture-share callout per group row, only when the report period exactly matches the selected declared season (§5.3).
4. Reports Hub → **DMI by animal**: an OPT pasture-share callout per animal row, under the same period rule.
5. Settings → **Declared grazing seasons**: a short declared-length summary per season year (§5.4).
6. Copy in `src/i18n/locales/en.json` under `cert.callouts.*`, a small CSS block, unit tests, and Playwright evidence.

**Non-goals (explicitly out of scope)**
- **Phase 3 certifier audit packet** (combined print/PDF/CSV/JSON export, bundling files).
- **Zero DB migrations, zero schema changes, zero prod writes.** No file under `supabase/` changes. `src/data/schema-release.js`, `scripts/demo-clone.mjs` and the release constants stay as they are.
- **Zero MCP catalog changes (D4).** No edits under `src/features/connector/`. `TOOL_VERSION` stays `'16'`.
- **Supplement daily caps** (OPT Table 2, AGA Appendix A). Deferred; see §10.
- **Milk / meat withdrawal dates.** `animal_treatments.withdrawal_date` is a food-safety withdrawal, not a certification threshold in OPT, AGA or NOP. Not a callout.
- Any change to intake math, `computeDmiByAnimal`, `computeDmiByGroup`, `pastureDmiPct`, feed allocation, `stored-feed-budget.js`, or parked OI-0221.
- Allocating 045 group-only history to animals.
- Home / Dashboard card (keep Home clean; see §10).
- Changing the existing 2A warnings (OPT without NOP in Settings, AGA antibiotic on treatment save, OPT 10-day notice on Edit Animal). They stay as they are.
- Any blocking behavior. Callouts never refuse, hide, or change a record.
- Real personal emails or secrets anywhere (fixtures use `@example.com` only).

---

## 2. Gating and visibility

Both gates must pass, otherwise **nothing** from PR 2C renders (no section, column, summary, CSV button, or hidden text):

1. **Schema gate:** `certRecordsReleased = isCertificationRecordsReleased()` (`src/data/schema-release.js:515`). It is true only when the ceiling is ≥ 77 and 77 is not held. Today 77 is held, so PR 2C ships hidden and turns on by itself when the Schema 77 (+78) release raises the ceiling. No code change is needed at release. Every new renderer takes `{ certRecordsReleased = isCertificationRecordsReleased() }` so tests cover both modes without editing `schema-release.js`.
2. **Standards gate:** `standards = getOperationStandards(operation)` (`src/features/cert/certification-helpers.js`). When `hasAnyStandard(standards)` is false (`certification_standards = []`, the default), **all callouts are completely hidden** on every surface. The 2B neutral sections (declared grazing seasons, supplement log) stay as they are.

Each standard's callouts render only when that standard is enabled. Order is always **NOP, OPT, AGA** when several are enabled.

---

## 3. Pure calc module

### 3.1 File and registration
- New file `src/calcs/certification-thresholds.js`. Pure and store-free: no DOM, no `getAll`, no preferences, no `Date.now()`. Callers pass rows and `today` (farm-zone `YYYY-MM-DD`).
- It **does not call `registerCalc`** and is **not** added to `src/calcs/register-all.js`. `V2_CALCULATION_SPEC.md` §4.0 and the connector `calc_catalog` therefore stay unchanged (D4). `gen-calc-index --check` must still pass with no diff. Precedent: `src/calcs/past-event-weight-refresh.js` is also unregistered.
- It may import pure helpers only: `computeDmiByAnimal` (REP-3), `computeDmiByGroup` (REP-2), `eachDate` / `addDays` from `src/calcs/primitives/time.js`, `daysBetweenInclusive` from `src/utils/date-utils.js`, and `isConfinementLocation` if needed. It must not import from `src/features/` or `src/data/`.

### 3.2 Exports

| Export | Purpose |
|---|---|
| `CERT_THRESHOLDS` | `{ nop: { seasonDays: 120, pasturePct: 30 }, opt: { seasonDays: 150, pasturePct: 60, minAgeMonths: 6 }, aga: {} }` |
| `CALLOUT_STATUS` | Status codes and their icon + word (§4.1). |
| `declaredSeasonYears(grazingSeasons, operationId)` | Distinct `seasonYear` values that have at least one non-archived row for the operation, descending. |
| `declaredSeasonRanges(grazingSeasons, operationId, seasonYear)` | Non-archived rows of that year, merged into non-overlapping inclusive ranges (§4.2). |
| `declaredSeasonDays(ranges)` | Count of distinct calendar days across the merged ranges. |
| `seasonEvaluationWindow(ranges, today)` | `{ state: 'not_started' | 'in_progress' | 'ended', ranges: clippedRanges, countedThrough }` (§4.3). |
| `pastureSharePct(pastureKg, totalKg)` | Unrounded `pastureKg / totalKg × 100`, clamped to 0–100; `null` when either is null or `totalKg <= 0`. **Not** the whole-number `pastureDmiPct`. |
| `comparePastureShare(pct, threshold)` | `met` when `pct >= threshold`, `below` when lower, `attention` when `pct == null`. |
| `seasonIntakeTotals({ ranges, today, dmiAnimalArgs, dmiGroupArgs })` | Runs REP-3 and REP-2 once per clipped range and sums per animal and per group (§4.3). Returns per-animal and per-group `{ pastureKg, totalKg, known, partial, hayUnknown }`, plus `historyOverlaps` and `unallocatedPresent`. |
| `nopClassRows({ animalTotals, animals, animalClasses, standards })` | NOP per type-and-class rows (§4.5). |
| `optAnimalRows({ animalTotals, animals, animalClasses, seasonEnd, standards })` | OPT per-animal rows (§4.6). |
| `grainAndFeedFlags({ ranges or year, ... })` | Feed and supplement flags (§4.7). |
| `disqualifiedCounts({ animals, standards })` | §4.8. |
| `evaluateCertificationCallouts(input)` | Top-level: returns the full view model (§4.9) for one operation and one season year. |

---

## 4. Rules

### 4.1 Status vocabulary (icon + word, never color alone)

| Status code | Icon (`aria-hidden="true"`) | Status word | Used for |
|---|---|---|---|
| `met` | `✓` (U+2713) | `Met` | Value is at or above the threshold. |
| `below` | `✕` (U+2715) | `Below threshold` | Value is under the threshold. |
| `attention` | `⚠` (U+26A0) | `Attention` | Something to review: a flag found, data missing or partial, age or class unknown, prerequisite missing. |
| `not_configured` | `ℹ` (U+2139) | `Not configured` | No declared grazing season for the year. |
| `not_started` | `ℹ` | `Not started` | Declared season starts after today. |
| `in_progress` | `ℹ` | `In progress` | Declared length so far is under the minimum but the season has not ended. |
| `exempt` | `ℹ` | `Exempt` | NOP breeding bulls. |
| `not_applicable` | `ℹ` | `Not applicable` | OPT animal 6 months old or younger at the season end. |
| `no_threshold` | `ℹ` | `No threshold` | AGA has no day or percentage minimum. |
| `none_found` | `✓` | `None found` | No grain / not-grain-free / disqualified records found. |

Rendered with the existing `shapeBadge(testId, icon, label)` from `src/features/cert/certification-fields.js`, where `label` is the status word. The detail sentence follows the badge as text.

### 4.2 Declared season days
- Use only `grazing_seasons` rows of the operation with `archivedAt == null` and the chosen `seasonYear`.
- **Merge** ranges that overlap or touch (next start ≤ previous end + 1 day), so overlapping days count once. PR 2B allows overlaps and only warns.
- `declaredSeasonDays` = sum of `inclusiveDays(start, end)` over merged ranges (both ends counted, UTC date arithmetic on `YYYY-MM-DD`, identical in every time zone).
- The declared length is the **declared** length, even if part of it is in the future.
- Several rows per year are allowed (a season "may or may not be continuous", NOP §205.2, OPT App. A def. 33).

### 4.3 Pasture-share window and totals
- Evaluation ranges = merged declared ranges **clipped to `today`**: drop ranges starting after today; cut a range ending after today to today.
- `state`: `not_started` if no clipped range remains; `in_progress` if any declared day is after today; otherwise `ended`.
- For each clipped range `[start, end]`, call `computeDmiByAnimal` with `windowStart = start`, `countedThrough = end`, and `computeDmiByGroup` the same way, with the same store inputs the DMI reports use (`src/features/reports/dmi-by-animal-report.js:198` `animalIntakeContext`). Wrap in `withZone(farm.tz, …)` exactly as the DMI reports do.
- Sum `pastureKg` and `totalKg` per animal (and per group) across ranges, skipping a range where that row's value is null. A row is `partial` if any range marks it `partial` or `hayUnknown`.
- Pasture share = `pastureSharePct(sumPastureKg, sumTotalKg)`. This is the season average weighted by DM, not an average of daily percentages.
- `historyOverlaps` = any range's REP-3 `historicalGroups` is non-empty. `unallocatedPresent` = any range's `unallocated` is non-empty.
- No intake math changes. Pasture DM stays **implied** pasture intake (demand minus stored feed eaten).

### 4.4 Season length callouts
| Standard | Rule | Result |
|---|---|---|
| NOP | Declared season ≥ **120** days per year (§205.237(c)(1); §205.2) | ≥ 120 → `met`. < 120 and season `ended` → `below`. < 120 and `in_progress` or `not_started` → `in_progress` / `not_started`. |
| OPT | Declared season ≥ **150** days per year (§IV.A.1; App. A def. 33) | Same logic with 150. |
| AGA | No minimum | `no_threshold`, showing the declared day count. |
| Any | No non-archived declared range for the year | `not_configured`. |

Boundaries: NOP 119 → below (if ended), 120 → met. OPT 149 → below (if ended), 150 → met.

### 4.5 NOP pasture share: per type and class
- NOP §205.237(c)(2): at least **30%** of DMI from grazing, averaged over the grazing season, **for each type and class of animal**.
- Build one row per animal class (`animals.classId` → `animal_classes`, which has `species` and `role`). Label: `{species label} — {class name}`. Animals with no class go in one `Class not recorded` row.
- Include an animal row from §4.3 when the animal is not archived, or was culled/archived but has intake in the season (records are kept). Class totals sum member `pastureKg` and `totalKg`. A bulk lot adds its lot totals.
- Class share = `pastureSharePct(classPastureKg, classTotalKg)`. ≥ 30 → `met`; < 30 → `below`; null → `attention` ("Not enough intake data").
- **Breeding bulls** (NOP §205.237(c)(2)(ii)): a class with `role === 'bull'` and species `beef_cattle` or `dairy_cattle` is `exempt`. Show its share as a neutral number.
- A class marked partial gets the suffix `(partial)` after its share.
- **Summary callout:** `below` if any class is below; else `attention` if any class is attention or partial, or coverage notes apply; else `met`. No classes with data → `attention`.

### 4.6 OPT pasture share: per animal
- OPT §IV.A.2: at least **60%** of **each animal's** DMI from grazing, averaged over the grazing season, for animals **older than six months** (§IV.A).
- One row per animal (or lot) with intake in the season, from §4.3.
- Age test on the **declared season end** (last day of the merged ranges, not clipped): the animal is older than six months when `birthDate + 6 calendar months < seasonEnd` (month-end clamp: Aug 31 + 6 months = Feb 28/29).
  - Older → evaluate: ≥ 60 → `met`; < 60 → `below`; null → `attention`.
  - 6 months or younger → `not_applicable`, share shown as a neutral number.
  - No `birthDate` → evaluate the share, and if it would be `met` or `below` keep that status but append `Age not recorded`; the summary counts it as attention.
- Bulk lots: the lot share is a lot figure; append `Lot of {n} head`.
- **Summary callout:** `below` if any evaluated animal is below; else `attention` if any is attention or partial, any age is not recorded, or coverage notes apply; else `met`.

### 4.7 Grain, forage and organic feed flags
Window: the declared season's evaluation ranges when a declared season exists for the year; otherwise the calendar year `{seasonYear}-01-01` to `{seasonYear}-12-31`, clipped to today. Archived supplement logs are ignored. Feed entries with `kind` `pool_carry` or `pool_removal` are ignored (stock moves, not feeding).

A **batch flag** applies when a batch was fed (an `event_feed_entries` row with that `batch_id` dated in the window) or linked from a supplement log row in the window:
| Flag | Condition | Standards |
|---|---|---|
| Grain feed | The batch's feed type `category === 'grain'` | OPT (§V.E.1), AGA (§3.3.6, Appendix C) |
| Not grain-free | `batches.grain_free_attested === false` | OPT, AGA |
| Crop stage past OPT limit | `forage_crop_stage` in `headed_pre_dough`, `dough_or_later`, `mature` | OPT (§V.A.2–3, late boot limit) |
| Crop stage past AGA limit | `forage_crop_stage` in `dough_or_later`, `mature` | AGA (§3.1.2, pre-dough) |
| Not certified organic | `batches.organic_certified === false` | NOP (§205.237(a)), OPT |

- `null` (not recorded) is **never** a flag. Unknown is not "no".
- Any flag → `attention`, listing batch names (and batch numbers when present). No flag → `none_found`.
- AGA grain/forage callout covers grain feed, not grain-free, and AGA crop stage. OPT forage callout covers grain feed, not grain-free, and OPT crop stage. NOP/OPT organic callout covers not certified organic.
- These are advisory. GTHO does not decide disqualification (plan §6.2).

### 4.8 Disqualification and prerequisite
- **Disqualified animals** per enabled standard: count animals whose `disqualifiedStandards` includes that standard, including culled and archived animals (retention). Count > 0 → `attention` with the count; 0 → `none_found`.
- **OPT prerequisite:** when `opt` is enabled and `nop` is not (`shouldWarnOptWithoutNop(standards)`), show `attention` with the existing copy `cert.optWithoutNop`: "OPT requires NOP organic certification, or applying for both together." Otherwise no prerequisite callout.

### 4.9 View model
`evaluateCertificationCallouts` returns:
`{ seasonYear, standards, seasonState, declaredDays, ranges, summaries: [{ standard, check, status, detail }], nopClasses: [...], optAnimals: [...], notes: [...] }`.
Checks per standard, in order:
- **NOP:** season length; pasture share by class; organic feed; disqualified animals.
- **OPT:** prerequisite (only when it applies); season length; pasture share by animal; forage and grain; organic feed; disqualified animals.
- **AGA:** season length (`no_threshold`); grain and forage; disqualified animals.
Notes (always shown in the section): implied-intake note, and coverage notes when `historyOverlaps` or `unallocatedPresent`.

### 4.10 Percentage display and boundaries
- Compare **unrounded** shares.
- Display one decimal place (`29.9%`, `30.0%`). If one-decimal rounding would show the threshold while the unrounded value is below it (for example 29.96 → "30.0"), show two decimals (`29.96%`) so the number never contradicts the status.
- 29.9 → NOP `below`; 30.0 → `met`. 59.9 → OPT `below`; 60.0 → `met`.
- The existing whole-number `% DMI from pasture` columns stay unchanged.

---

## 5. Surfaces and placement

All DOM is built with `el` / `textContent`. **Zero `innerHTML`.**

### 5.1 Reports Hub → Season (`renderSeasonTab`, `src/features/reports/index.js:707`)
Append **after** the 2B `Declared grazing seasons` section (`reports-season-grazing-seasons`). Container `data-testid="reports-season-cert-callouts"`.
1. Heading `h3.reports-sub-title`: `Certification threshold callouts`.
2. Advisory line (`p.reports-note`, `reports-cert-callouts-advisory`): `Advisory only. These callouts compare your records with the standards you selected. They are not a certification decision.`
3. **Season year** select (`reports-cert-callouts-year`, label `Season year`): options are `declaredSeasonYears(...)`. Default: the latest year whose earliest declared start is on or before today; if none, the latest year. If there are no declared seasons at all, the options are the current farm-year (`today` year) and the year before, default current. Selection is kept in memory while the tab is open; it does not change the URL.
4. Season line (`reports-cert-callouts-season-line`): `Declared grazing season {year}: {n} days ({ranges}).` Ranges are written as long dates joined by "to" and separated by "; ", for example `April 1, 2026 to June 30, 2026; August 1, 2026 to September 15, 2026`. With no declared season: `No declared grazing season for {year}.`
5. If `in_progress`: `Season in progress. Pasture share is counted through {long date}.`
6. One block per enabled standard (`reports-cert-callouts-{std}`), titled with the standard label (`USDA Organic (NOP)`, `OPT Grass-Fed Organic`, `AGA Grassfed`). Each check is a row (`reports-cert-callout-{std}-{check}`): check name, badge, detail.
7. NOP block: table `reports-cert-nop-classes-table` inside `.reports-table-scroll`: `Type and class`, `Pasture share of DMI`, `Status`.
8. OPT block: table `reports-cert-opt-animals-table` inside `.reports-table-scroll`: `Animal`, `Pasture share of DMI`, `Status`, `Note`.
9. Notes: implied-intake note (reuse `reports.certImpliedNote`), history coverage note, unallocated note (reuse the DMI by animal wording, adapted to "the season").
10. **CSV** button `reports-cert-callouts-csv`, file `certification-threshold-callouts.csv`. Columns: `Season year`, `Standard`, `Check`, `Subject`, `Value`, `Threshold`, `Status`, `Detail`. One row per summary check, plus one per NOP class and per OPT animal. `Status` is the status word (no icon). Missing values are `""`.

### 5.2 Exact copy (`cert.callouts.*`)
| Key | English |
|---|---|
| `title` | `Certification threshold callouts` |
| `advisory` | `Advisory only. These callouts compare your records with the standards you selected. They are not a certification decision.` |
| `seasonYear` | `Season year` |
| `seasonLine` | `Declared grazing season {year}: {days} days ({ranges}).` |
| `noSeason` | `No declared grazing season for {year}.` |
| `inProgress` | `Season in progress. Pasture share is counted through {date}.` |
| `checkSeasonLength` | `Grazing season length` |
| `checkPastureClass` | `Pasture share of DMI by type and class` |
| `checkPastureAnimal` | `Pasture share of DMI by animal` |
| `checkOrganicFeed` | `Organic feed` |
| `checkForageGrain` | `Forage and grain` |
| `checkDisqualified` | `Disqualified animals` |
| `checkPrerequisite` | `NOP certification prerequisite` |
| `seasonMet` | `{days} declared days; {standard} needs at least {min}.` |
| `seasonBelow` | `{days} declared days; {standard} needs at least {min}.` |
| `seasonInProgress` | `{days} declared days so far; {standard} needs at least {min}.` |
| `seasonNotConfigured` | `Add a declared grazing season for {year} in Settings to check season length and pasture share.` |
| `seasonNotStarted` | `The declared season starts after today.` |
| `agaNoThreshold` | `AGA sets no minimum grazing-season length or pasture share. {days} declared days.` |
| `pastureSummary` | `{met} met, {below} below {min}%, {attention} need attention.` |
| `pastureNotConfigured` | `Needs a declared grazing season for {year}.` |
| `notEnoughData` | `Not enough intake data` |
| `exemptBull` | `Breeding bulls are exempt from the NOP 30% pasture rule.` |
| `optYoung` | `6 months old or younger at the season end` |
| `ageNotRecorded` | `Age not recorded` |
| `lot` | `Lot of {count} head` |
| `partial` | `(partial)` |
| `flagsFound` | `Review: {list}` |
| `noneFound` | `No flagged records in this period.` |
| `disqualifiedCount` | `{count} animal(s) marked disqualified for {standard}.` |
| `settingsLength` | `{year}: {days} declared days.` |

`{standard}` is `NOP` or `OPT`. Status words come from §4.1. Dates use the long form (`formatFarmDate`). Flag list items: `{batch name} (grain feed)`, `{batch name} (not grain-free)`, `{batch name} (crop stage: {stage label})`, `{batch name} (not certified organic)`.

When no declared season exists for the year: season length and pasture-share checks are `not_configured`; feed, disqualification and prerequisite checks still run over the calendar year (§4.7).

### 5.3 DMI by group and DMI by animal
- **DMI by group** (`src/features/reports/dmi-by-group-report.js`): when NOP is enabled and the report period `[period.start, period.end]` exactly equals the span from the first declared start to the last declared end of some season year **and** that year's declared ranges cover every day of the span (no gaps), append column `NOP pasture share` (`reports-dmi-group-nop-callout`). Otherwise no column.
- **DMI by animal** (`src/features/reports/dmi-by-animal-report.js`): same rule with OPT enabled; column `OPT pasture share` (`reports-dmi-animal-opt-callout`).
- Cell: badge with icon + status word, computed from that row's **unrounded** `pastureKg / totalKg` (not the rounded column). Group rows use the NOP 30% rule (a group is not a class, so the header tooltip/note says `Group figure. NOP judges each type and class; see Season.`). Animal rows use the OPT 60% rule with the §4.6 age test. Bull exemption applies only in the Season class table.
- CSV: append `NOP pasture share status` / `OPT pasture share status` with the status word, only when the column shows.
- Existing columns, notes and `expectNeutral` behavior are unchanged when no standard is enabled or the gate is held.

### 5.4 Settings → Declared grazing seasons (`src/features/settings/grazing-seasons.js`)
Below the list, when at least one of NOP or OPT is enabled, add `settings-grazing-seasons-length-summary`: for each season year in the list (non-archived rows), one line `{year}: {days} declared days.` followed by a badge per enabled standard with a day minimum (NOP 120, OPT 150), using §4.4. AGA only: no summary line for AGA. Read-only for every role. No DMI figures in Settings.

### 5.5 Layout
Works at `1280×800` and `390×844`, light and dark, zero horizontal page overflow. Tables scroll inside `.reports-table-scroll`. Badges wrap with their text; rows stack on mobile. Use existing tokens; any new CSS goes at the end of `src/styles/main.css` and must not lower the 16 px mobile input floor. The year select is at least 16 px on mobile and 44 px tall.

---

## 6. Files

**New**
- `src/calcs/certification-thresholds.js`
- `src/features/reports/cert-callouts.js` (Season section, store reads, CSV)
- `tests/unit/certification-thresholds.test.js`
- `tests/unit/cert-standards-pr2c-callouts.test.js`
- `session_briefs/CERTIFICATION_STANDARDS_PR2C_2026-12-27.md` (copy of this brief)

**Edited**
- `src/features/reports/index.js` (Season tab append)
- `src/features/reports/dmi-by-group-report.js`, `src/features/reports/dmi-by-animal-report.js` (conditional column)
- `src/features/settings/grazing-seasons.js` (length summary)
- `src/i18n/locales/en.json` (`cert.callouts.*`)
- `src/styles/main.css` (only if needed)
- `PROJECT_CHANGELOG.md` (one row)
- `src/data/release-notes.js`: add a highlight only if 77 is already released when PR 2C merges. If 77 is still held, add nothing; the release PR carries the highlight.

**Must not change:** `supabase/**`, `src/features/connector/**`, `src/data/schema-release.js`, `src/calcs/register-all.js`, `V2_CALCULATION_SPEC.md`, existing DMI calc modules, `cert-phase1.js` outputs.

---

## 7. Verification

### 7.1 Unit tests (run under `TZ=UTC` and `TZ=America/New_York`, imperial and metric)
1. **Gate:** held 77 → no callout DOM on Season, DMI by group, DMI by animal, Settings. Released + `standards = []` → no callout DOM anywhere. Released + each of `[nop]`, `[opt]`, `[aga]`, `[nop,opt,aga]` → only that standard's blocks.
2. **Season days:** 119 vs 120 (NOP), 149 vs 150 (OPT); split ranges summed; overlapping ranges counted once; touching ranges merged; archived rows ignored; leap day Feb 29 counted.
3. **Season state:** not configured; not started; in progress (under minimum → `in_progress`, not `below`); ended under minimum → `below`.
4. **Pasture share:** 29.9 vs 30.0 (NOP), 59.9 vs 60.0 (OPT); exactly threshold → met; null / zero total → attention; 29.96 displays `29.96%` and is below; multi-range sums weighted by DM.
5. **NOP classes:** grouping by class; `Class not recorded`; bull class exempt; summary roll-up.
6. **OPT animals:** older than 6 months, exactly 6 months (not applicable), younger, missing birth date; bulk lot note; summary roll-up.
7. **Flags:** grain category; `grain_free_attested = false`; `null` not flagged; crop stages per standard; `organic_certified = false`; pool moves ignored; archived supplement logs ignored; supplement-linked batch counted; calendar-year fallback when no season.
8. **Disqualification and prerequisite:** counts per standard including archived/culled; OPT without NOP shows prerequisite; OPT with NOP does not.
9. **Accessibility:** every badge has an `aria-hidden="true"` icon and the status word; status is readable from text alone.
10. **DMI columns:** appear only when the period matches the declared season span exactly with no gaps; use unrounded share; CSV status column.
11. **Regression:** existing `expectNeutral` checks in `reports-hub-cert-phase1.test.js` and `cert-standards-077-released.test.js` still pass; `calc-catalog-sync.test.js` passes; held tests `cert-standards-077-held.test.js` still pass.
12. **Scope guards:** zero diff under `supabase/`, `src/features/connector/`, `src/data/schema-release.js`; no `innerHTML` in new or edited files.

### 7.2 Playwright evidence (`/workspace/gtho-evidence/cert-standards-pr2c/`)
Each view at `1280×800` and `390×844`, light and dark, with the 77 gate enabled in the harness:
1. Season — all three standards, mixed Met / Below threshold / Attention.
2. Season — no declared season (Not configured).
3. Season — season in progress.
4. Season — OPT enabled without NOP (prerequisite Attention).
5. Season — AGA only.
6. Season — no standards (callouts absent).
7. DMI by group with NOP column; DMI by animal with OPT column.
8. Settings — declared grazing seasons length summary.
Save `measurements.json` with `consoleErrors: []`, `pageErrors: []`, `maxHorizontalOverflowPx: 0`.

### 7.3 Writer and box gates
- Writer: `--check`, `lint`, `build`, `gen-calc-index --check`, both onboarding bundle checks, `test:hooks`, secret/email scan, `check-release-ceiling.mjs --stamp` for `gtho-mcp` and `gtho-onboarding` at the released ceiling.
- Box full suite: `/workspace/gtho-test/run-pr.sh` in `TZ=UTC` and `TZ=America/New_York`, both PASS.
- Design PASS is the merge gate. PR 2C causes no prod apply, prod data write, or edge redeploy.

---

## 8. Docs block
`Docs: session_briefs/CERTIFICATION_STANDARDS_PR2C_2026-12-27.md`

---

## 9. Release interaction
PR 2C is client-only and gated on `isCertificationRecordsReleased()`. It can merge before or after the Schema 77 + 78 release. Before release it is invisible. After release it appears for operations with at least one standard enabled. It does not change the release checklist.

---

## 10. Design rulings that fill gaps (no Tim decision needed)

| Topic | Ruling | Basis |
|---|---|---|
| OPT season minimum | 150 days, not 120 | Gap map §2.1, §3. |
| AGA | No day or percentage callout; grain/forage and disqualification only | Gap map §2.2. |
| Comparison | Unrounded share; one decimal display, two when rounding would mislead | Task boundaries 29.9 / 30.0 and 59.9 / 60.0. |
| Overlapping declared ranges | Count each day once | Otherwise overlaps inflate the declared length. |
| Season in progress under minimum | `In progress`, not `Below threshold` | The declared length can still grow. |
| NOP unit | Per animal class (type and class) | NOP §205.237(c)(2). |
| Breeding bulls | Class `role = 'bull'` in cattle species → Exempt | NOP §205.237(c)(2)(ii). |
| OPT age | Older than six months at declared season end | OPT §IV.A. |
| Supplement caps | Deferred out of PR 2C | Units include bale, sq bale, ton, bag with no recorded weight; body weight on the fed day is not stored; lifetime intake limits need lifetime data. Listed as a follow-up. |
| Withdrawal dates | Not a callout | Not a certification threshold in any of the three standards. |
| Home card | None | Keep Home clean and non-noisy. |
| Calc registration | Not registered | D4 zero MCP catalog changes; precedent `past-event-weight-refresh.js`. |
| Unknown attestations | Never flagged | Plan §2 "Unknown is not no". |
