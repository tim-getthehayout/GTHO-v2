# Reports Hub certification Phase 1: % DMI from pasture, pasture and stored-only days, batch numbers (LOCKED)

**Status:** LOCKED (Dec 26, 2026, ~11:30 AM ET). Ready for GTHO Build off `main` `90315bffadd1a1b378f0269276aba090778216b5` (PR #813 merged and live, stamp `b2026-12-26.1502-90315bf`).
**Source:** Tim asked for the certification-standards analysis (`t2700u`, `t2701u`, Dec 26, 2026, 10:31 AM ET). Design filed `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_GAP_MAP_2026-12-26.md`. Tim locked the plan on card `t2702s10696` (Dec 26, 2026, 11:10 AM ET), relayed by Orchestrator `ask-ru26og`:
1. "Target OPT, AGA, and NOP with a farm-level certification standard setting." (the setting itself is Phase 2)
2. "Show neutral % DMI from pasture and pasture day counts only (no pass/fail threshold callouts yet)."
3. "Exclude historical group-only rows from per-animal % with an explicit coverage note, and explicitly label pasture DM as implied (demand minus stored feed eaten)."
4. "Start Phase 1 client-only Reports Hub brief now, and also draft the Phase 2 schema/capture plan (...)."
**Base:** `main` `90315bffadd1a1b378f0269276aba090778216b5`. Every `file:line` below was read from that tree (box clone `/workspace/gtho-test/sha-90315bffadd1`, HEAD `90315bff…`).
**Branch:** one branch, `feat/reports-hub-cert-phase1`.
**Surface:** Client UI, i18n, unit tests and docs only. Allowed files:
- `src/features/reports/cert-phase1.js` (new)
- `src/features/reports/dmi-by-animal-report.js`
- `src/features/reports/dmi-by-group-report.js`
- `src/features/reports/stored-feed-inventory-report.js`
- `src/features/reports/stored-feed-trace-report.js`
- `src/i18n/locales/en.json`
- `tests/unit/reports-hub-cert-phase1.test.js` (new)
- `tests/unit/reports-hub-phase3.test.js` (one CSV assertion, section 6)
- `tests/unit/oi-0352-app-updates-whats-new.test.js`, `tests/unit/mobile-header-pwa-pr-a.test.js` (release-note pins only)
- `src/data/release-notes.js`, `PROJECT_CHANGELOG.md`, `session_briefs/REPORTS_HUB_CERT_PHASE1_2026-12-26.md`

Zero diffs under `src/calcs/`, `src/features/events/`, `src/features/feed/`, `src/features/connector/`, `src/features/dashboard/`, `src/styles/`, `src/data/schema-release.js`, `supabase/`, or `src/features/connector/server/stored-feed-budget.js` (parked OI-0221, `OPEN_ITEMS.md:83`, `:115`). `RELEASED_SCHEMA_VERSION = 75` (`src/data/schema-release.js:30`), `HELD_SCHEMA_VERSIONS = []` (`:219`), `TOOL_VERSION = '16'` (`src/features/connector/server/config.js:21`) unchanged. No SQL, no migration, no prod data writes, **no `gtho-mcp` or `gtho-onboarding` redeploy**.
**Import check (Design, `90315bff`):** static import walk from `supabase/functions/gtho-mcp/index.js` (181 modules) and `supabase/functions/gtho-onboarding/index.js` (212 modules). Neither reaches any file under `src/features/reports/` except `farm-nutrient-format.js`, which this change does not touch, nor `src/data/release-notes.js`. Both **do** reach `src/calcs/dmi-by-animal-report.js`, `src/calcs/dmi-by-group-report.js`, `src/calcs/stored-feed-inventory-report.js`, `src/calcs/stored-feed-trace-report.js`, `src/calcs/allocated-intake.js`, `src/calcs/event-dmi-actual.js` and `src/calcs/f1-close-allocation.js`. That is why Phase 1 adds no field to those calc files and changes none of them: the report screens read what the calcs already return, and look up `batchNumber` from the client store.
**Open questions:** none.

---

## 1. What Phase 1 delivers

| # | Report | Screen | CSV |
|---|---|---|---|
| 1 | DMI by animal (`#/reports/dmiByAnimal`) | New columns **% DMI from pasture**, **Pasture days**, **Stored-only days**; implied-intake method note; group-only history coverage note when history overlaps the period; unallocated coverage note when Unallocated has entries; lot note when a lot row shows | Same three columns |
| 2 | DMI by group (`#/reports/dmiByGroup`) | Same three columns; implied-intake method note; group-only history note when history overlaps the period | Same three columns |
| 3 | Stored feed inventory (`#/reports/storedFeedInventory`) | New column **Batch #** right after **Batch** | New column **Batch #** right after **Batch** |
| 4 | Stored feed trace (`#/reports/storedFeedTrace`) | New column **Batch #** right after **Batch** | New column **Batch #** right after **Batch** |

Neutral only: no 30% / 60% or 120 / 150-day badges, colors, icons or text, and no "meets" / "below" wording anywhere (Tim ruling 2). No farm certification setting in Phase 1 (Phase 2). No animal identity columns (birth date, EID, cull date) in Phase 1.

## 2. Exact copy

Screen strings go in `src/i18n/locales/en.json` under `reports` (existing keys end at `"dmiAnimalHistoryLine"`, `:2708`). CSV headers are literal English, as every existing CSV header in these reports is.

| Key | Screen text | CSV header |
|---|---|---|
| `reports.colPastureDmiPct` | `% DMI from pasture` | `% DMI from pasture` |
| `reports.colPastureDays` | `Pasture days` | `Pasture days` |
| `reports.colStoredOnlyDays` | `Stored-only days` | `Stored-only days` |
| `reports.colBatchNumber` | `Batch #` | `Batch #` |
| `reports.certImpliedNote` | `Pasture DM is implied pasture intake: the animals' demand minus the stored feed they ate. % DMI from pasture is that implied pasture DM divided by total DM.` | none |
| `reports.certAnimalHistoryNote` | `Group-only history in this period has no animal IDs, so it is left out of each animal's % DMI from pasture and day counts. It is listed under Group-only history below.` | none |
| `reports.certAnimalUnallocatedNote` | `Intake listed under Unallocated below could not be split to animals, so it is left out of each animal's % DMI from pasture.` | none |
| `reports.certAnimalLotNote` | `A lot row stands for every head in the lot, so its % DMI from pasture is a lot figure, not one animal's.` | none |
| `reports.certGroupHistoryNote` | `Group-only history in this period is not included in DMI by group. Home pasture % does include that history, so the two can differ for this period.` | none |

`Batch #` matches the batch detail panel label (`feed.batchNumber`, `src/i18n/locales/en.json:1555`, shown at `src/features/feed/batch-detail.js:207`).

**Fallbacks.** Screen: unknown or missing is `—` (U+2014), the existing table fallback (`src/features/reports/report-table.js:190`). CSV: unknown or missing is an empty cell, the existing CSV convention (`src/utils/csv.js:3`, `:29`).

**Number format.**
- `% DMI from pasture`: whole number with a `%` sign on screen, e.g. `63%`, `0%`, `100%`. CSV: the whole number with no `%` sign, e.g. `63`.
- `Pasture days`, `Stored-only days`: whole number, `0` shown as `0` (never `—`).
- `Batch #`: text exactly as stored, including leading zeros.

## 3. Calculation rules

### 3.1 % DMI from pasture

New pure helper in `src/features/reports/cert-phase1.js`:

```js
export function pastureDmiPct(pastureKg, totalKg) {
  if (pastureKg == null || totalKg == null) return null;
  const p = Number(pastureKg);
  const total = Number(totalKg);
  if (!Number.isFinite(p) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((p / total) * 100)));
}
```

- Inputs are the row's existing `pastureKg` and `totalKg` from REP-3 (`src/calcs/dmi-by-animal-report.js`) and REP-2 (`src/calcs/dmi-by-group-report.js`). No new intake math.
- Rounding matches the existing GTHO pasture % convention: Home rounds to a whole number and clamps to 0–100 (`src/features/dashboard/home-dmi.js:197`); the calendar past block rounds to a whole number (`src/features/events/rotation-calendar/past-block.js:75`).
- `totalKg <= 0`, `null`, or non-finite gives `null`, shown as `—` / empty CSV. This follows the unknown-is-not-zero rule (`past-block.js:63`). A known row with no intake in the period therefore shows `—`, not `0%`.
- Unknown rows (`known === false`) already have `pastureKg` and `totalKg` `null` (REP-3 `:321-324`; REP-2 via `allocatedIntake`), so they show `—`.
- Partial, Hay unknown, Feed check needed and Estimated weight rows keep their existing flags and still show the % computed from the kg shown in the same row.
- Lot rows (`isBulk`): the % uses the lot totals `pastureKg / totalKg`, the same ratio as per head, so no per-head value is needed.
- Compute from canonical kg, never from the displayed converted value, so metric and imperial give the same %.
- Group-only history (045 `historical_feedings` / `historical_animal_basis`) is never added to any row. REP-3 already never allocates it to animals (`src/calcs/dmi-by-animal-report.js:368`), and REP-2 never reads it (`src/calcs/dmi-by-group-report.js:3`). The notes in section 4 say so.

### 3.2 Pasture days and Stored-only days

New pure function in `src/features/reports/cert-phase1.js`:

```js
export function computePastureDayCounts({
  events, paddockWindows, groupWindows, memberships, animals, locations,
  windowStart, countedThrough,
}) // returns { byGroup: Map<groupId, { pastureDays, storedOnlyDays }>,
   //           byAnimal: Map<animalId, { pastureDays, storedOnlyDays }> }
```

It may import existing pure helpers read-only: `eachDate` (`src/calcs/primitives/time.js:430`), `paddockWindowsWithHoursOnDate` (`src/calcs/primitives/windows.js:453`), `resolveEventCloseTime` (`:20`), `groupPresentOnDate` (`:303`), `isMembershipLive` (`src/calcs/primitives/animal-days.js:22`), `animalHeadCount` (`:34`), `isConfinementLocation` (`src/calcs/location-type.js:4`). Importing does not change those files.

**Dates.** Walk `eachDate(windowStart, countedThrough)`, inclusive, date-only `YYYY-MM-DD` strings. `countedThrough` is already `min(period end, farm today)` (`src/features/reports/report-period.js:89`, `:112`), so future days never count. If `windowStart` or `countedThrough` is missing, or `countedThrough < windowStart`, every count is 0. `eachDate` uses UTC arithmetic on date-only strings, so results are identical in `UTC` and `America/New_York`. Call it inside the same `withZone(farm.tz, …)` the report already uses, so any instant math inside the window helpers uses the farm zone.

**Event-day kind.** For event `E` on date `D`, take the paddock windows with hours on `D`: `paddockWindowsWithHoursOnDate(paddockWindows, { eventId: E.id, date: D, dateOut: E.dateOut ?? null, closeTime })`, with `closeTime = resolveEventCloseTime(E.id, E.dateOut, E.timeOut ?? null, { paddockWindows, groupWindows })` when `E.dateOut` is set, else `null`. This is the same open-window set the F1 allocation uses (`src/calcs/f1-close-allocation.js:611`), so close days with hours are included.
- A window is **stored-only** when `pw.noPasture === true` or `pw.no_pasture === true`, or its location (`locations` by `pw.locationId`) has `type === 'confinement'`. This is the existing gap-context rule "stored-only when every open window that day is a confinement location or flagged 100% stored feed / bale grazing (no_pasture); otherwise grazing. Land use does not decide." (`src/calcs/event-dmi-actual.js:13-15`, `:44-49`). Confinement must be included because the stored-feed-only checkbox is offered only on land destinations (`src/features/events/move-wizard.js:434`; `place-wizard.js:181`).
- **No windows with hours:** the event-day is neither. It adds nothing.
- **Stored-only event-day:** at least one window with hours, and every one is stored-only.
- **Pasture event-day:** at least one window with hours that is not stored-only. A mixed day (a grazing land window plus a `no_pasture` or confinement window) is a pasture day, matching Mx-a (`f1-close-allocation.js:620-621`).
- Hay checks, feed entries and unknown hay do not change the day kind. Day counts describe where the animals were, not whether hay was measured.

**Group present on an event-day.** Group `G` is present on event `E` on date `D` when some `event_group_windows` row has `eventId === E.id`, `groupId === G`, and either:
- `groupPresentOnDate(gw, D)` is true (`dateJoined <= D` and `dateLeft` null or `> D`; `windows.js:303-309`), or
- `gw.dateLeft === D` and `E.dateOut === D` (the event close day, which Ch1 counts for demand; `windows.js:638-640`).

A group that leaves an event on `D` while the event stays open is not present on that event on `D`; its destination event, joined on `D`, covers `D`.

**Group-day kind.** For group `G` on date `D`, look at every event `G` is present on that day:
- at least one pasture event-day: `D` is a **pasture day** for `G`;
- else at least one stored-only event-day: `D` is a **stored-only day** for `G`;
- else (not on any event, or on events with no paddock window hours): `D` counts in neither column.

Each date counts at most once per group, even across several events or duplicate group windows.

**Animal-day kind.** Animal `A` is in group `G` on `D` when some `animal_group_memberships` row has `animalId === A`, `groupId === G` and `isMembershipLive(m, G, D)` (`animal-days.js:22-27`: joined on or before `D`, left after `D`). Skip animals with `animalHeadCount(animal) <= 0` (`:34`), as REP-3 does (`dmi-by-animal-report.js:171`). For animal `A` on date `D`, look at the group-day kinds of every group `A` is in on `D`:
- any is a pasture day: `D` is a pasture day for `A`;
- else any is a stored-only day: `D` is a stored-only day for `A`;
- else neither.

**Edge cases.**
- Days where a group's event window has no live member: the group still counts the day (group windows decide group presence); no animal gets it. Those kg stay in Unallocated on DMI by animal, as today.
- Group-only history days add nothing to either count, for groups or animals.
- Archived groups are not listed by DMI by group (`src/calcs/dmi-by-group-report.js:45` filters `!group.archived`); counts are only attached to rows the report already shows.
- A row with no counted days shows `0` and `0`.
- `Pasture days + Stored-only days` can be less than `Days in group` (animal) or the period length, because days in a group with no event, or on an event with no paddock window hours, count in neither.
- Lot rows count days for the lot as one row, like the rest of the row.

## 4. Screen layout and notes

Notes are `<p class="reports-note">` elements placed after the CSV export button and before the table (or before the empty-state line). Each note is plain text, no color cue.

**DMI by animal** (`src/features/reports/dmi-by-animal-report.js`), when the period is valid:
1. `reports.certImpliedNote`, always. `data-testid="reports-dmi-animal-implied-note"`.
2. `reports.certAnimalHistoryNote`, only when `result.historicalGroups.length > 0`. `data-testid="reports-dmi-animal-history-coverage-note"`.
3. `reports.certAnimalUnallocatedNote`, only when `result.unallocated.length > 0`. `data-testid="reports-dmi-animal-unallocated-coverage-note"`.
4. `reports.certAnimalLotNote`, only when any shown row has `isBulk === true`. `data-testid="reports-dmi-animal-lot-note"`.

The existing Unallocated and Group-only history sections (`:308-309`) stay unchanged.

**DMI by group** (`src/features/reports/dmi-by-group-report.js`), when the period is valid:
1. `reports.certImpliedNote`, always. `data-testid="reports-dmi-group-implied-note"`.
2. `reports.certGroupHistoryNote`, only when group-only history overlaps the period. `data-testid="reports-dmi-group-history-note"`. Detect the overlap by calling the existing `computeDmiByAnimal` (already imported by the animal report; `src/calcs/dmi-by-animal-report.js` stays unchanged) with the same period and the same context plus `historicalAnimalBasis: getAll('historicalAnimalBasis') || []` and `historicalFeedings: getAll('historicalFeedings') || []`, and checking `historicalGroups.length > 0`. This reuses REP-3's own history slice, so both reports agree on whether history overlaps.

When the period is invalid, show no new notes (the existing `reports.periodEmpty` line stays).

**Column order.**
- DMI by animal screen: Animal, Group(s) in period, Days in group, Pasture DM, Stored feed DM, Total DM, **% DMI from pasture**, **Pasture days**, **Stored-only days**, Partial / unknown.
- DMI by animal CSV: Animal, Group(s) in period, Days in group, Pasture DM (unit), Stored feed DM (unit), Total DM (unit), **% DMI from pasture**, **Pasture days**, **Stored-only days**, Lot head count, Per-head total DM (unit), Flags.
- DMI by group screen: Group, Head (end of period), Pasture DM, Stored feed DM, Total DM, **% DMI from pasture**, Days counted, **Pasture days**, **Stored-only days**, Partial / unknown.
- DMI by group CSV: Group, Head (end of period), Pasture DM (unit), Stored feed DM (unit), Total DM (unit), **% DMI from pasture**, Days counted, **Pasture days**, **Stored-only days**, Partial, Hay unknown, Feed check needed, Known.
- Stored feed inventory screen and CSV: Batch, **Batch #**, Feed type, Source, [Supplier when released], …
- Stored feed trace screen and CSV: Batch, **Batch #**, Feed type, Source, [Supplier when released], …

New columns are sortable like the others: `sortValue` is the numeric % or day count (`null` for unknown %, which sorts last, `report-table.js:56-72`), and the batch number text (`''` when missing).

## 5. File-by-file changes (against `90315bff`)

1. **`src/features/reports/cert-phase1.js` (new).** `pastureDmiPct` (3.1), `pasturePctText(pct)` returning `'—'` or `` `{pct}%` ``, `computePastureDayCounts` (3.2), and `batchNumberById(batches)` returning a `Map` of `batch.id` to trimmed `batch.batchNumber` (blank or missing becomes `null`).
2. **`src/features/reports/dmi-by-animal-report.js`** (320 lines). `columnsFor` (`:52-96`): insert the three columns after `totalDm` (`:82-88`) and before `flags` (`:89-94`). `dmiByAnimalCsvModel` (`:123-147`): insert the three CSV columns after `totalDm` and before `bulkHeadCount`; `% DMI from pasture` is `type: 'number'` with `null` when unknown; day columns `type: 'number'`. `draw` (`:246-311`): compute day counts once per draw inside the existing `withZone`, attach `pastureDmiPct`, `pastureDays`, `storedOnlyDays` to each row (missing count means `0`), and render the notes in section 4. CSV uses the same enriched, sorted rows (`:276-277`).
3. **`src/features/reports/dmi-by-group-report.js`** (208 lines). `columnsFor` (`:27-69`): insert **% DMI from pasture** after `totalDm` (`:52-57`) and **Pasture days**, **Stored-only days** after `countedDays` (`:58-63`). `dmiByGroupCsvModel` (`:72-99`): same positions. `draw` (`:142-190`): attach the three values, render the two notes.
4. **`src/features/reports/stored-feed-inventory-report.js`** (277 lines). `columnsFor` (`:51-117`): insert **Batch #** after the `name` column (`:53-64`). `storedFeedInventoryCsvModel` (`:120-162`): insert `{ key: 'batchNumber', header: 'Batch #', type: 'text' }` after `name`. Look up numbers with `batchNumberById(getAll('batches') || [])` by `row.batchId`. Screen shows `—` when missing; CSV writes `''`. `batch_number` is not schema-gated (unlike supplier), so the column always shows.
5. **`src/features/reports/stored-feed-trace-report.js`** (351 lines). `columnsFor` (`:72-185`): insert **Batch #** after the `batch` column (`:74-81`). `storedFeedTraceCsvModel` (`:188-231`): insert the same text column after `name`. Same lookup by `row.batchId`; a batch with no deliveries still shows its number.
6. **`src/i18n/locales/en.json`**: add the nine keys in section 2 inside `reports`.
7. **Tests and docs**: section 6 and section 8.

Do not change `src/calcs/*`, `report-table.js`, `report-period.js`, `index.js`, or any CSS. Existing `.reports-table-scroll` handles the wider tables.

## 6. Tests

New `tests/unit/reports-hub-cert-phase1.test.js`:
- `pastureDmiPct`: `30/100` gives `30`; `62.5/100` rounds to `63`; `0/50` gives `0`; `50/50` gives `100`; `totalKg` `0`, negative, `null`, `NaN` gives `null`; `pastureKg` `null` gives `null`.
- DMI by animal screen: headers in the section 4 order; a known row shows `NN%`; a row with `totalKg` 0 or unknown shows `—`; day columns show whole numbers including `0`; implied note always present on a valid period.
- DMI by animal coverage: with 045 history overlapping the period, `reports-dmi-animal-history-coverage-note` shows and the animal % equals the % from the row's own kg (history not added); with no overlap, the note is absent. With unallocated entries, the unallocated note shows. With a bulk lot row, the lot note shows.
- DMI by group screen: headers in order; % and day columns; implied note; group history note only when history overlaps.
- Day counts:
  - grazing land window days count as pasture days;
  - `noPasture: true` window days count as stored-only days;
  - confinement location window with `noPasture` false counts as stored-only;
  - mixed day (grazing plus `no_pasture` window) counts as a pasture day;
  - group window with no live members: group counts the day, no animal does;
  - animal joining mid-period and leaving mid-period: only live membership days count (`dateLeft` day excluded);
  - event close day counts for the group that leaves at close;
  - move day: group leaves one event and joins another on the same date, counted once;
  - period boundaries: days before `start` and after `countedThrough` excluded; a period ending after today stops at today;
  - same results under `TZ=UTC` and `TZ=America/New_York` (the box runs both).
- CSV: `dmiByAnimalCsvModel` and `dmiByGroupCsvModel` headers in the section 4 order; unknown % is an empty cell; % has no `%` sign.
- Stored feed inventory and trace: **Batch #** right after **Batch** on screen and in CSV, including when Supplier is hidden and when released; a batch with `batchNumber` `'0012'` shows `0012`; missing number shows `—` on screen and empty in CSV; trace rows repeat the number per delivery and on a no-deliveries row.
- No threshold wording: the four report roots' text does not contain `Meets`, `Below`, `OPT`, `AGA` or `NOP`.
- Neutral display uses text only; no new colored badge is added.

Existing test to update:
- `tests/unit/reports-hub-phase3.test.js:437`: `expect(csv).toContain('Alpha Lot,Main Herd,3,100,20,120,4,30,Estimated weight')` becomes `expect(csv).toContain('Alpha Lot,Main Herd,3,100,20,120,')` plus checks that the same row ends with `,4,30,Estimated weight`, and that the header line contains `% DMI from pasture,Pasture days,Stored-only days`. Keep every other assertion.

Release-note pins (section 8 adds a third highlight to `2026-12-26`):
- `tests/unit/oi-0352-app-updates-whats-new.test.js:273-281`: add the new highlight to the expected entry.
- `tests/unit/oi-0352-app-updates-whats-new.test.js:605`: `toBe(2)` becomes `toBe(3)`.
- `tests/unit/mobile-header-pwa-pr-a.test.js:83`: `toHaveLength(2)` becomes `toHaveLength(3)`.

Design found no other test that pins these reports' column lists or CSV rows (checked `tests/unit/reports-hub-phase1.test.js`, `reports-hub-phase2.test.js`, `reports-hub-phase3.test.js`, `csv.test.js`). If another existing test fails only because a new column shifted positions, update that assertion to include the new columns without weakening what it checks, and list it in the PR body.

## 7. Playwright evidence

`390×844` and `1280×800`, seeded with: a group with grazing days and `no_pasture` days, one confinement stay, one bulk lot, 045 group-only history overlapping the period, and batches with and without `batchNumber` (one with a leading zero). Use `@example.com` only if any email appears; no real personal emails.
- DMI by animal at each size: the three new columns and the implied, history coverage and lot notes visible (scroll the table sideways if needed, and capture that state too).
- DMI by group at each size: the three new columns, implied note and group history note.
- Stored feed inventory and Stored feed trace at each size: **Batch #** beside **Batch**, with `—` for a missing number.
- Downloaded CSV for each of the four reports, saved beside the screenshots.
- `measurements.json` records, for each size and report: header texts in order, the note texts present, `document.documentElement.scrollWidth <= window.innerWidth` (no page horizontal overflow; the table's own scroller may scroll), `consoleErrors: []`, `pageErrors: []`, and the CSV header line of each downloaded file.

## 8. Docs

- Bundle `session_briefs/REPORTS_HUB_CERT_PHASE1_2026-12-26.md` verbatim in the PR.
- `PROJECT_CHANGELOG.md`: one new row at the top of the table, above the PR #813 row, same style: `| 2026-12-26 | GTHO Build: **Reports Hub shows % DMI from pasture, pasture and stored-only days, and batch numbers.** DMI by animal and DMI by group add % DMI from pasture, Pasture days and Stored-only days, on screen and in CSV, with a note that pasture DM is implied pasture intake (demand minus stored feed eaten) and coverage notes where group-only history is left out. Stored feed inventory and Stored feed trace add Batch #. Neutral figures only, no pass/fail thresholds. Client UI and tests only, no SQL, no migration, `RELEASED_SCHEMA_VERSION` stays 75, no `gtho-mcp` redeploy. Brief `session_briefs/REPORTS_HUB_CERT_PHASE1_2026-12-26.md`. | files |`.
- `src/data/release-notes.js`: keep the `2026-12-26` entry's `id`, `date` and `title` unchanged, and add a third highlight after the existing two: `"DMI by animal and DMI by group now show the percent of dry matter from pasture, plus days on pasture and days on stored feed only. Pasture dry matter is implied intake: demand minus stored feed eaten. Stored feed inventory and trace now show each batch number."` No issue numbers, PR numbers, file paths or dates (release-note guards, `tests/unit/oi-0352-app-updates-whats-new.test.js:48-56`).
- PR body docs block: `Docs: session_briefs/REPORTS_HUB_CERT_PHASE1_2026-12-26.md`. No personal emails or secrets.

## 9. Gates

Writer checks: `--check`, `lint` (no new warnings in touched files), `build`, `gen-calc-index --check` (no calc registry change expected), `bundle-onboarding-cards --check`, `bundle-onboarding-prompt --check`, `test:hooks`, secret/email scan. Box full suite (`/workspace/gtho-test/run-pr.sh`) in `UTC` and `America/New_York`, both PASS. Playwright evidence per section 7.

Design PASS is the merge gate (code PR). No Tim card for merge or publish. No migration, prod data write or go-live step.
