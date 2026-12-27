# Certification standards, Phase 3: certifier audit packet (LOCKED)

**Status:** LOCKED (Sunday, December 27, 2026, ET). Ready for GTHO Build off `main` `b9053bace07441d685bc697bd16338cb611f4348` (PR #827 merged and live).
**Source rulings:** Tim Joseph, card `t2739s10832` (Sunday, December 27, 2026, 9:18 AM ET), relayed by Orchestrator (`ask-xoafrd`):
- **Q1 → Option A:** printable packet page (browser Print / Save as PDF, the `preg-worksheet.js` print pattern) + individual CSV downloads + an attachment index with the existing per-file download links (online signed-URL download; clear offline note).
- **Q2 → Option B:** custom start/end date range using the Reports Hub period picker (`report-period.js`), with declared grazing seasons as quick presets.
- **Q3 → Option A:** supplement daily caps (OPT Table 2 / AGA Appendix A) stay deferred. The packet shows the supplement log as recorded, with no cap pass/fail verdict.
- **Approved Design defaults:** a dedicated "Certifier audit packet" report in Reports Hub; a neutral packet when no standard is enabled; all captured traceability fields not yet shown in reports; archived records marked (D8); a DMI and pasture-share calculation-method statement with coverage notes.

Earlier locked decisions still apply: D1–D8 on card `t2703s10705` (Dec 26, 2026, 11:44 AM ET), D8 updated on `t2706s10714` (12:11 PM ET), and Tim's Phase 1 answers on `t2702s10696` (Dec 26, 2026, 11:10 AM ET: neutral metrics first, exclude group-only history from animal %, label pasture DM as implied).

**Baseline inspected (read-only):** `main` @ `b9053bace07441d685bc697bd16338cb611f4348`, box clone `/workspace/gtho-test/sha-b9053bace074`. `RELEASED_SCHEMA_VERSION = 78`, `HELD_SCHEMA_VERSIONS = []` (`src/data/schema-release.js:34`, `:254`). `isCertificationCaptureReleased()` (`:525`) and `isCertificationRecordsReleased()` (`:533`) are both true. `package.json` runtime dependencies are only `@noble/hashes` and `@supabase/supabase-js`.

**Companion docs:**
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_GAP_MAP_2026-12-26.md` §5 Phase 3 (packet contents)
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_PHASE2_PLAN_2026-12-26.md` §8.4, §9, §10 (D1–D8)
- `session_briefs/REPORTS_HUB_CERT_PHASE1_2026-12-26.md`, `session_briefs/CERTIFICATION_STANDARDS_PR2A_2026-12-26.md`, `session_briefs/CERTIFICATION_STANDARDS_PR2B_2026-12-26.md`, `session_briefs/CERTIFICATION_STANDARDS_PR2C_2026-12-27.md`

**Branch:** `feat/cert-standards-phase3-audit-packet`, one branch for this stream.
**Surface:** 100% client-only. Client UI, one new pure calc module, i18n, print CSS, unit tests, docs. **Zero** files under `supabase/`, zero migrations, zero schema-release changes, zero edge-function or MCP changes (`TOOL_VERSION` stays `'16'`), **zero new npm dependencies**, zero `src/calcs/*` edits to existing files.
**PR docs block (required by `AGENTS.md`):** `Docs: session_briefs/CERTIFICATION_STANDARDS_PHASE3_AUDIT_PACKET_2026-12-27.md` (copy this locked brief verbatim into `session_briefs/` in the PR).
**Open questions:** none. Every detail is settled by `t2739s10832`, D1–D8 and repo conventions. §11 lists the Design rulings that fill gaps.

---

## 0. Locked decisions applied to Phase 3

| ID | Locked decision | Binding requirement in Phase 3 |
|---|---|---|
| **Q1 A** | Printable packet page + individual CSVs + attachment index with per-file download links | One **Print / Save as PDF** button prints a dedicated print root. Each section has its own CSV button. The attachment index lists files with a **Download** button that uses the existing 5-minute signed URL. No ZIP, no JSON. |
| **Q2 B** | Custom start/end range with declared grazing seasons as quick presets | The standard `mountReportPeriod` bar plus preset buttons, one per non-archived declared grazing season year. Default is the current declared grazing season when one exists, else the farm season. |
| **Q3 A** | Supplement caps stay deferred | The supplement section lists rows as recorded. No cap, limit or pass/fail column or wording anywhere in the packet. |
| **D1** | Phase 3 packet comes after 2C | This brief. |
| **D2** | Standards and grazing seasons are per operation | Read `operations.certificationStandards` and `grazingSeasons` for the current operation (`getOperation()`). |
| **D3** | Text refs + private uploads | The index lists attachment metadata; files stay in the private bucket `certification-attachments`. |
| **D4** | MCP catalogs unchanged | The new calc module is **not** registered. No connector edits. |
| **D5** | Disqualification edits are owner/admin only | Unchanged. The packet only reads disqualification fields. |
| **D6** | Threshold callouts on, icon + text | Callouts appear in the packet only when at least one standard is enabled, and only for a declared season year (§4.3). |
| **D7** | Certification fields in Reports Hub | The packet reuses the 2A/2B report columns and adds the fields no report shows yet. |
| **D8** | Certification deletes become archives; 5-year retention | Archived animals, treatments, batches, grazing seasons, supplement logs and attachments are **included** and marked `▣ Archived`, never silently dropped. |
| Tim, Dec 24 | Trouble telling some colors apart | Every badge pairs an icon or shape with a text label. Never color alone. |

---

## 1. Scope and non-goals

**In scope**
1. New Reports Hub report **Certifier audit packet** at `#/reports/certifier-packet`, with a hub card.
2. Period bar with declared-season preset buttons and the default period rule (§4).
3. Eight packet sections (§6), on screen, in print, and as CSVs.
4. Print / Save as PDF through a dedicated print root (§7).
5. New pure module `src/calcs/certifier-audit-packet.js` (§8).
6. Copy under `cert.packet.*` in `src/i18n/locales/en.json`, print CSS, unit tests, Playwright evidence, docs.

**Non-goals (explicitly out of scope)**
- **No ZIP** bundle and **no JSON** export (Q1 A).
- **No supplement daily cap verdicts** (Q3 A). Caps stay a separate follow-up.
- No schema, migration, prod write, edge-function redeploy, or MCP/connector change. No new npm dependency. No PDF library.
- No change to existing reports, their columns, CSVs or `expectNeutral` behavior (`tests/unit/reports-hub-cert-phase1.test.js`).
- No change to intake math, `computeDmiByAnimal`, `computeDmiByGroup`, `computePastureDayCounts`, `evaluateCertificationCallouts`, `computeStoredFeedTrace`, feed allocation, `stored-feed-budget.js`, or parked OI-0221.
- No allocation of 045 group-only history to animals.
- No new stored "packet" record, no packet history, no email or share feature.
- No cover sheet signature block and no certifier checklist form (never specified by Tim).
- No real personal emails or secrets anywhere (fixtures use `@example.com` only).

---

## 2. Verified building blocks (at `b9053bac`)

| Need | Existing code |
|---|---|
| Hub and routes | `TABS` (`src/features/reports/index.js:39`), `REPORT_ROUTE_KEYS` (`:72`), `HUB_CATEGORIES` (`:64-69`; animals category `:68`), `renderReportContent` switch (`:92-110`), hub card render (`:143-152`, card text is `t(tab.labelKey)` only). `src/main.js:473` registers `#/reports/<key>` for every `REPORT_ROUTE_KEYS` entry. |
| Period | `readReportFarm()`, `resolveReportPeriod()`, `writePeriodHash({ start, end, clear })`, `mountReportPeriod(parent, { today, farmSettings, allowAll, onChange })`, `formatFarmDate(iso)` in `src/features/reports/report-period.js`. |
| Tables and CSV | `renderSortableTable`, `sortRows`, `toggleSort`, `csvExportButton` (`src/features/reports/report-table.js`); `.reports-table-scroll` (`:153`). `toCsv`, `downloadCsv`, `csvFilename({ farmName, reportKey, start, end, today })` (`src/utils/csv.js`). |
| DMI | `computeDmiByAnimal` (`src/calcs/dmi-by-animal-report.js:110`), `computeDmiByGroup` (`src/calcs/dmi-by-group-report.js:28`); intake context `animalIntakeContext(farm, period)` (`src/features/reports/dmi-by-animal-report.js:210`); `withZone` from `src/calcs/primitives/time.js`. |
| Pasture days | `computePastureDayCounts({ events, paddockWindows, groupWindows, memberships, animals, locations, windowStart, countedThrough })` → `{ byGroup, byAnimal }` (`src/features/reports/cert-phase1.js:104`); `pastureDmiPct`, `pasturePctText`, `batchNumberById`. |
| Callouts | `evaluateCertificationCallouts({ seasonYear, today, standards, grazingSeasons, operationId, animals, animalClasses, speciesLabels, classNotRecordedLabel, dmiAnimalArgs, dmiGroupArgs, tz, feedEntries, supplementLogs, batches, feedTypes })` (`src/calcs/certification-thresholds.js:576`); `declaredSeasonYears` (`:86`), `declaredSeasonRanges` (`:97`), `matchingDeclaredSeason` (`:197`). Rendering: `renderCertificationCalloutBody(view, sortState)` (`src/features/reports/cert-callouts.js:331`), `certificationCalloutsCsvModel(view)` (`:206`). |
| Cert columns | `batchCertCsvColumns`/`batchCertCsvValues`, `animalCertCsvColumns`/`animalCertCsvValues` (`src/features/reports/cert-columns.js`); attachment counts `attachmentCountValue`, `attachmentCountScreenColumn`, `attachmentCountCsvColumn` (`src/features/reports/cert-records.js:38-52`). |
| Feed trace | `computeStoredFeedTrace(args)` (`src/calcs/stored-feed-trace-report.js:100`; `mode !== 'all'` filters by window, `:126`), `traceLines(result)` (`:210`); DM helper `rowDmKg(row, batches)` (`src/calcs/primitives/feed-dm.js`). |
| Labels | `CERT_STANDARD_LABELS`, `FORAGE_CROP_STAGES`, `ORIGIN_TYPES`, `SOURCE_PROGRAM_STATUSES`, `EXIT_TYPES`, `TREATMENT_CLASSES`, `CONFINEMENT_REASONS`, `SUPPLEMENT_KINDS`, `ATTACHMENT_KINDS`, `formatTriState`, `formatLabel`, `formatText`, `formatStandardsList`, `supplementPerHead`, `inclusiveDays`, `countActiveAttachments`, `noonUtcToDateInput` (`src/features/cert/certification-helpers.js`). `animalDisplayName` (`src/features/animals/animal-label.js:9`). |
| Badges | `shapeBadge(testId, icon, label)`, `archivedBadge` (`▣`), `disqualifiedBadge` (`⊘`), `alertBanner`, `warningBanner` (`src/features/cert/certification-fields.js`). |
| Attachments | Signed URL `createSignedUrl(path, 300, { download })`, offline check `navigator.onLine === false`, messages `cert.offline` and `cert.fileNotAvailable` (`src/features/cert/attachments-section.js:79-90`, `:173-176`, `:273-295`). |
| Print | `mountPrint` / `removePrint`, root `#preg-worksheet-print` appended to `document.body`, `body.printing-preg-worksheet`, `window.print()` (`src/features/animals/preg-worksheet.js:147`, `:233-242`, `:398`); `@media print` rules `src/styles/main.css:5121-5175`. |
| Build stamp | `buildStampLabel()` (`src/ui/build-stamp.js`). |

**Store names and fields (camelCase in the client store):**
- `operations`: `name`, `timezone`, `certificationStandards`.
- `animals`: `tagNum`, `eid`, `name`, `sex`, `classId`, `isBulk`, `bulkHeadCount`, `birthDate`, `active`, `cullDate`, `cullReason`, `originType`, `bornRaisedUsa`, `sourceFarm`, `sourceProgramStatus`, `acquiredDate`, `agaAffidavitReceived`, `agaAffidavitRef`, `exitType`, `exitDestination`, `disqualifiedStandards`, `disqualifiedAt`, `disqualificationReason`, `certifierNotifiedAt`, `archivedAt`.
- `animalClasses`: `name`, `species`, `role`. `groups`: `name`, `archivedAt`. `animalGroupMemberships`: `animalId`, `groupId`, `dateJoined`, `dateLeft`.
- `batches`: `name`, `batchNumber`, `feedTypeId`, `source`, `supplier`, `purchaseDate`, `archived` (boolean), `forageCropStage`, `grainFreeAttested`, `organicCertified`, `organicCertificateRef`, `supplierAttestationRef`.
- `eventFeedEntries`: `batchId`, `eventId`, `locationId`, `date`, `quantity`, `kind`.
- `eventPaddockWindows` (`event_paddock_windows`): `eventId`, `locationId`, `dateOpened`, `dateClosed`, `noPasture`, `confinementReason`, `confinementNote`. `eventGroupWindows`: `eventId`, `groupId`, `dateJoined`, `dateLeft`. `locations`: `type` (`confinement` or `land`), `name`.
- `animalTreatments`: `animalId`, `treatmentTypeId`, `treatedAt` (timestamptz), `product`, `doseAmount`, `doseUnitId`, `treatmentClass`, `receiptRef`, `archivedAt`.
- `grazingSeasons`: `seasonYear`, `startDate`, `endDate`, `notes`, `archivedAt`.
- `supplementLogs`: `fedOn`, `fedTime`, `animalId`, `groupId`, `batchId`, `supplementName`, `supplementKind`, `amount`, `unit`, `headCount`, `receiptRef`, `notes`, `archivedAt`.
- `certificationAttachments`: `subjectType` (`operation`, `batch`, `animal`, `treatment`, `supplement_log`, `grazing_season`), `subjectId`, `kind`, `label`, `fileName`, `storagePath`, `mimeType`, `byteSize`, `createdAt`, `archivedAt`.

There is no `pasture_moves` or `feed_batches` store. Confinement reason and note live on `eventPaddockWindows`.

---

## 3. Route, hub card and gating

1. Add `{ key: 'certifier-packet', labelKey: 'cert.packet.cardTitle' }` to `TABS`, so `REPORT_ROUTE_KEYS` and `src/main.js:473` give it `#/reports/certifier-packet`.
2. Add `'certifier-packet'` to the `animals` category in `HUB_CATEGORIES` (`index.js:68`), directly after `'season'`. Card text: **Certifier audit packet**. Hub cards show the label only; no description line is added.
3. `renderReportContent`: `case 'certifier-packet': return renderCertifierPacketReport();`, importing from the new `src/features/reports/certifier-packet.js`.
4. **Gate:** the card and route content render only when `isCertificationRecordsReleased()` is true (true today at schema 78). When false, the hub omits the card and a direct visit to `#/reports/certifier-packet` shows the existing "coming soon" placeholder. Every renderer takes `{ certRecordsReleased = isCertificationRecordsReleased() }` so tests cover both modes.
5. Update pinned route/card lists in `tests/unit/reports-hub-phase-0.test.js` (and any other test that pins `REPORT_ROUTE_KEYS` or hub card counts) for the one new key.

---

## 4. Period bar, presets and default period

### 4.1 Period bar
- Mount the standard bar with `mountReportPeriod(periodHost, { today, farmSettings, onChange })` (no `allowAll`). It gives Start and End date inputs, Previous / Next season, This season, the invalid-range note (`reports.periodEmpty`) and the clipped note (`reports.periodClipped`). The selected range lives in the URL as `?start=YYYY-MM-DD&end=YYYY-MM-DD`.
- Below the bar, a **Declared grazing seasons** preset row (`data-testid="certifier-packet-presets"`), label `cert.packet.presetsLabel` = `Declared grazing seasons`.
- **One preset button per season year** that has at least one non-archived `grazingSeasons` row for the operation, newest year first. Button text: `{year}: {first start} – {last end}` in long dates, for example `2026: April 1, 2026 – September 15, 2026`. `data-testid="certifier-packet-preset-{year}"`. `aria-pressed="true"` when the current range equals that preset.
- Clicking a preset calls `writePeriodHash({ start, end })` with the **span** of that year: `start` = earliest non-archived `startDate`, `end` = latest non-archived `endDate` of that `seasonYear`. Then it repaints the bar and the packet.
- A year with split ranges gets one button for the whole span. The button adds ` (split)` after the dates, and the packet notes the gap days (§4.3). Archived season rows are never presets but stay listed in §6.1.
- If there are no declared seasons, the preset row is omitted.
- Buttons are at least 44 px tall on mobile, wrap, and cause zero horizontal page overflow.

### 4.2 Default period (no `start`/`end` in the URL)
1. **Current declared grazing season:** among season years with non-archived rows, the latest year whose earliest start is on or before today (the PR 2C `defaultYear` rule, `cert-callouts.js`). Default range = that year's span (earliest start to latest end).
2. If every declared season starts after today, use the latest declared year.
3. If there are no declared seasons: the **farm season** from `resolveReportPeriod` (the reporting farm season, default January 1 – December 31, i.e. the current calendar year unless farm settings say otherwise).
4. The default is applied in memory only; the URL is not rewritten until the farmer changes a control.

### 4.3 How threshold callouts relate to the selected range
Threshold callouts (PR 2C) are defined **per declared season year**, measured over that year's declared ranges. They are never recomputed over an arbitrary range.

- **Match:** the selected `[start, end]` equals the span of a declared season year (earliest start to latest end of that `seasonYear`, non-archived rows). Show that year's callouts from `evaluateCertificationCallouts`, unchanged from the Season report. If the year is split, add `cert.packet.calloutsSplit` = `This declared season has more than one range. Pasture share is counted only inside the declared ranges.`
- **No match (custom range):** still show the callouts for every declared season year whose span overlaps the selected range, each under its own heading `Declared grazing season {year}`, with the notice `cert.packet.calloutsCustom` = `Threshold callouts are measured over the declared grazing season, not over the selected dates ({start} – {end}). The tables below use the selected dates.` Never label a custom-range figure with a threshold status.
- **No overlapping declared season:** show `cert.packet.calloutsNone` = `No declared grazing season overlaps the selected dates, so threshold callouts are not shown.`
- **No standard enabled:** no callouts at all (§6.1).
- Pasture share, day counts and every other table always use the **selected dates**, clipped to today (`countedThrough`), exactly like DMI by animal.

---

## 5. Packet header and action bar

Container `data-testid="certifier-packet"`.

**Header** (`data-testid="certifier-packet-header"`), on screen and in print:
- Title `cert.packet.title` = `Certifier audit packet`.
- `Operation: {operation.name}`.
- `Certification standards: {labels}` using `CERT_STANDARD_LABELS` in order NOP, OPT, AGA, or `None selected (neutral packet)`.
- `Period: {start} – {end}` in long dates, plus `Counted through {countedThrough}` when the end is after today.
- `Generated: {date and time}` in the operation time zone (`formatDateTime(new Date(), tz)`, `src/utils/date-utils.js:40`).
- `App build: {buildStampLabel()}`.
- Advisory line `cert.packet.advisory` = `This packet collects your records for a certifier. It is not a certification decision.`

**Action bar** (`data-testid="certifier-packet-actions"`, hidden in print):
- **Print / Save as PDF** button (`certifier-packet-print`, `btn btn-teal`). Disabled when the range is invalid.
- Each section carries its own **Export CSV** button.

---

## 6. Packet sections

Common rules for every section:
- Heading `h3.reports-sub-title`; table inside `.reports-table-scroll`; `renderSortableTable`.
- Missing value: `—` (U+2014) on screen and print; empty cell in CSV. Unknown is never shown as "No".
- Archived rows stay and show `▣ Archived` (`archivedBadge`) in an **Archived** column; CSV `Archived` = `Archived` or empty.
- Dates in long form on screen and print; `YYYY-MM-DD` in CSV.
- Weights use the operation unit system, like the DMI reports.
- An empty section shows its empty text and still offers its CSV (header row only).
- CSV file names use `csvFilename({ farmName, reportKey, start, end })`.

### 6.1 Section 1: Packet summary and certification threshold callouts (`certifier-packet-summary`)
1. When at least one standard is enabled: the callouts per §4.3, rendered with `renderCertificationCalloutBody(view, sortState)` (advisory line, season line, per-standard blocks, NOP class table, OPT animal table, notes). Badges are icon + status word (`CALLOUT_STATUS`).
2. When no standard is enabled: no callouts. Show `cert.packet.neutral` = `No certification standard is selected, so this packet shows neutral records only. Turn on standards in Settings to add threshold callouts.`
3. **Declared grazing seasons** table: all `grazingSeasons` rows of the operation, archived included. Columns: `Year`, `Start`, `End`, `Days` (inclusive), `Notes`, `Attachments`, `Archived`. Same as the Season report's 2B table.
4. CSV `reportKey: 'certifier-packet-callouts'`. Columns: `Season year`, `Standard`, `Check`, `Subject`, `Value`, `Threshold`, `Status`, `Detail` (the 2C `certificationCalloutsCsvModel` columns), one block per shown season year. Omitted when no standard is enabled. Declared seasons CSV `reportKey: 'certifier-packet-seasons'` with the table columns above.

### 6.2 Section 2: Herd traceability list (`certifier-packet-herd`)
**Rows:** every animal or lot that
- has a live group membership on any day of the selected period, **or**
- has `birthDate`, `acquiredDate`, `cullDate`, or a disqualification date (`noonUtcToDateInput(disqualifiedAt)`) inside the period, **or**
- has a treatment dated inside the period, **or**
- appears in the period's DMI by animal rows.

Archived, culled and disqualified animals that meet a rule are included and marked. Sorted by tag, then name.

**Columns (screen, print, CSV):**

| Screen / CSV header | Source |
|---|---|
| `Tag` | `tagNum` |
| `Name` | `name` |
| `EID` | `eid` |
| `Class` | class `name` with species label |
| `Sex` | `sex` |
| `Lot head count` | `bulkHeadCount` when `isBulk`, else blank |
| `Birth date` | `birthDate` |
| `Origin` | `originType` label |
| `Born & raised USA` | `bornRaisedUsa` Yes / No / blank |
| `Source farm` | `sourceFarm` |
| `Source program status` | `sourceProgramStatus` label |
| `Acquired date` | `acquiredDate` |
| `AGA affidavit` | `agaAffidavitReceived` Yes / No / blank |
| `AGA affidavit ref` | `agaAffidavitRef` |
| `Cull date` | `cullDate` |
| `Cull reason` | `cullReason` |
| `Exit type` | `exitType` label |
| `Exit destination` | `exitDestination` |
| `Disqualified standards` | `⊘` + standards on screen; standards list in CSV |
| `Disqualified date` | `noonUtcToDateInput(disqualifiedAt)` |
| `Disqualification reason` | `disqualificationReason` |
| `Certifier notified date` | `noonUtcToDateInput(certifierNotifiedAt)` |
| `Attachments` | non-archived attachment count for `animal` |
| `Archived` | `archivedAt` |

CSV `reportKey: 'certifier-packet-herd'`. Empty: `No animals recorded for this period.`

### 6.3 Section 3: Pasture share, grazing days and off-pasture confinement (`certifier-packet-pasture`)
Three tables.

**3a. By group.** `computeDmiByGroup` over the selected period, plus `computePastureDayCounts(...).byGroup`. Columns: `Group`, `Head (end of period)`, `Pasture DM`, `Stored feed DM`, `Total DM`, `% DMI from pasture`, `Days counted`, `Pasture days`, `Stored-only days`, `Flags`. When NOP is enabled **and** the range matches a declared season year (§4.3), append `NOP pasture share` with the 2C group rule and note `Group figure. NOP judges each type and class; see the summary.` CSV `reportKey: 'certifier-packet-pasture-groups'`.

**3b. By animal.** `computeDmiByAnimal` over the selected period, plus `computePastureDayCounts(...).byAnimal`. Columns: `Animal`, `Group(s) in period`, `Days in group`, `Pasture DM`, `Stored feed DM`, `Total DM`, `% DMI from pasture`, `Pasture days`, `Stored-only days`, `Flags`, `Attachments`, `Archived` (animal `archivedAt`). When OPT is enabled **and** the range matches a declared season year, append `OPT pasture share` with the 2C animal rule. Keep the existing Group-only history and Unallocated lists under the table. CSV `reportKey: 'certifier-packet-pasture-animals'`.

**3c. Off-pasture and confinement windows.** One row per `eventPaddockWindows` row that overlaps the selected period (window `dateOpened` ≤ period end and window end ≥ period start; an open window ends at the event `dateOut` or today) **and** is off pasture: `noPasture === true`, or its location `type === 'confinement'` (`isConfinementLocation`, `src/calcs/location-type.js:4`), or `confinementReason`/`confinementNote` is set. Columns:

| Header | Source |
|---|---|
| `Paddock / location` | location name |
| `Location type` | `Confinement` or `Land (100% stored feed)` |
| `Groups` | groups on the same event whose group window overlaps the paddock window |
| `Start` | `dateOpened` |
| `End` | `dateClosed`, or `Open` |
| `Reason` | `confinementReason` label from `CONFINEMENT_REASONS`, or `—` |
| `Note` | `confinementNote` |

Paddock windows have no archive flag, so this table has no Archived column. CSV `reportKey: 'certifier-packet-off-pasture'`. Empty: `No off-pasture or confinement windows in this period.`

### 6.4 Section 4: Stored feed and batch trace with attestations (`certifier-packet-feed`)
**Rows:** one per batch that has at least one `eventFeedEntries` row dated in the selected period (excluding `kind` `pool_carry` and `pool_removal`), or is linked from a supplement log row in the period, or whose `purchaseDate` is in the period. Archived batches (`archived === true`) are included and marked. Use `computeStoredFeedTrace` with `includeArchived: true` and the period window for delivery lines.

**Batch summary columns:** `Batch`, `Batch #`, `Feed type`, `Feed category`, `Source`, `Supplier`, `Supplier ref`, `Crop stage`, `Grain-free`, `Organic`, `Organic cert ref`, `DM fed in period` (sum of `rowDmKg` over the batch's in-period feed entries, in the display weight unit), `Attachments`, `Archived`. CSV `reportKey: 'certifier-packet-feed-batches'`.

**Deliveries table** under it: the `traceLines` delivery rows for those batches whose delivery date is in the period: `Batch`, `Batch #`, `Delivery date`, `Delivery location`, `Came from storage`, `Amount`, `Amount unit`, `Groups there`. CSV `reportKey: 'certifier-packet-feed-deliveries'`.

### 6.5 Section 5: Supplement and mineral log (`certifier-packet-supplements`)
Rows of `supplementLogs` with `fedOn` in the selected period, archived included and marked, newest first. Columns as the 2B Feed & DMI section: `Date`, `Time`, `Supplement`, `Kind`, `Amount`, `Unit`, `Animal / lot`, `Group`, `Head count`, `Per head`, `Batch`, `Receipt ref`, `Attachments`, `Archived`. Note `cert.packet.supplementNote` = `Shown as recorded. Supplement daily limits are not checked by GTHO.` No cap, limit or status column (Q3 A). CSV `reportKey: 'certifier-packet-supplements'`.

### 6.6 Section 6: Treatments and program-status changes (`certifier-packet-treatments`)
**6a. Treatments.** `animalTreatments` whose farm-zone date (`formatDate(treatedAt, tz)`) is in the selected period, archived included and marked, newest first. Columns: `Date`, `Animal`, `Treatment type`, `Product`, `Treatment class`, `Receipt ref`, `Attachments`, `Archived`. CSV `reportKey: 'certifier-packet-treatments'`.

**6b. Program-status changes.** Animals whose disqualification date (`noonUtcToDateInput(disqualifiedAt)`) or certifier notified date is in the period, plus animals currently disqualified that are in the herd list. Columns: `Animal`, `Disqualified standards`, `Disqualified date`, `Disqualification reason`, `Certifier notified date`, `Archived`. Note: `GTHO keeps the current program status only; earlier status changes are not stored separately.` CSV `reportKey: 'certifier-packet-program-status'`.

### 6.7 Section 7: Supporting documents, attachment index (`certifier-packet-attachments`)
**Rows:** every `certificationAttachments` row of the operation that is
- attached to the operation (`subjectType === 'operation'`), **or**
- attached to a batch, animal, treatment, supplement log or grazing season that appears in sections 1–6, **or**
- attached to a grazing season whose span overlaps the period.

Archived attachments are included and marked. Sorted by record type, record, then upload date.

| Header | Source |
|---|---|
| `Record type` | `Operation`, `Batch`, `Animal`, `Treatment`, `Supplement log`, `Grazing season` |
| `Record` | record label (batch name and #, animal display name, treatment date and animal, supplement name and date, season year and dates, or operation name) |
| `Document kind` | `ATTACHMENT_KINDS` label |
| `Label` | `label` |
| `File name` | `fileName` |
| `Size` | `byteSize`, formatted as the Attachments section does |
| `Uploaded` | `formatDate(createdAt, tz)` |
| `Archived` | `archivedAt` |
| `Download` (screen only) | **Download** button `certifier-packet-attachment-download-{id}` |

- **Download** repeats the existing Attachments behavior: if `navigator.onLine === false`, show `⚠` + `cert.offline` (`Connect to the internet to upload or open attachments.`); otherwise `supabase.storage.from('certification-attachments').createSignedUrl(storagePath, 300, { download: fileName })`, then an `<a download>` click. Missing file: `⚠ File not available`. Network failure: the offline message. Signed URLs are never stored.
- Above the table, always show `cert.packet.attachmentsNote` = `Files are stored privately in GTHO and are not part of the printed packet or the CSV. Download each file here while online and send it with the packet.`
- Print shows the index rows without the Download column.
- CSV `reportKey: 'certifier-packet-attachments'`: the columns above except Download. No URLs in the CSV.

### 6.8 Section 8: DMI and pasture-share calculation method and coverage notes (`certifier-packet-method`)
Plain-language statement, always shown:
- `cert.packet.methodDmi` = `Dry matter intake (DMI) is each animal's estimated daily demand from its weight, class and lactation status, split across the groups and days it was present.`
- `reports.certImpliedNote` (reused): pasture DM is implied pasture intake, demand minus stored feed eaten; % DMI from pasture is implied pasture DM divided by total DM.
- `cert.packet.methodDays` = `Pasture days are days the animal or group was on a paddock with pasture. Stored-only days are days on 100% stored feed or in confinement. Days with no recorded paddock time count in neither.`
- `cert.packet.methodCallouts` = `Threshold callouts compare records with the standards selected in Settings and are measured over declared grazing seasons. They are advisory only.` (only when a standard is enabled)
- `cert.packet.supplementNote` (reused).
- `cert.packet.retentionNote` = `Archived records are kept for certification history and are included here, marked Archived.`

Dynamic coverage notes for the selected period, each shown only when it applies:
- group-only history overlaps: `reports.certAnimalHistoryNote` (reused)
- Unallocated entries: `reports.certAnimalUnallocatedNote` (reused)
- a lot row appears: `reports.certAnimalLotNote` (reused)
- group history note for groups: `reports.certGroupHistoryNote` (reused)

No CSV for section 8. It prints with the packet.

---

## 7. Print / Save as PDF

1. On **Print / Save as PDF**: remove any old `#certifier-packet-print`, build the print root from the same packet model, append it to `document.body`, add `printing-certifier-packet` to `document.body`, then call `window.print()`.
2. Remove the root and the body class on `afterprint`, and also when leaving the route, mirroring `removePrint` (`preg-worksheet.js:240-242`).
3. The print root `#certifier-packet-print` (`data-testid="certifier-packet-print"`) is hidden on screen (`display: none`) and holds: the header (§5), sections 1–8 in order, full tables (no sort controls, no CSV buttons, no Download buttons, no period bar, no presets).
4. `@media print` additions at the end of `src/styles/main.css`, scoped to `body.printing-certifier-packet`:
   - `@page { size: Letter landscape; margin: 0.4in; }` inside a named page or as the packet's page rule. If a named page is not reliable, use Letter portrait and let wide tables wrap.
   - Hide `#app`, `.app-header`, `.dsk-nav`, `.header-nav`, `.bottom-nav`, `.fab-wrap`, `.sheet-wrap`, `dialog`, toasts.
   - Show the print root in black on white, 9–10 pt tables, `border-collapse: collapse`, 1px black borders, `thead { display: table-header-group; }`.
   - `th, td { overflow-wrap: anywhere; }`; tables `width: 100%`; no horizontal clipping; `.reports-table-scroll` becomes `overflow: visible`.
   - Each section `break-inside: auto`; table rows and headings `break-inside: avoid`; each section after the first starts with `break-before: page` only for sections 2 and 7 is **not** required; keep natural flow.
   - Badges print as icon + text in black.
5. Existing preg-worksheet print rules stay unchanged.

---

## 8. Pure packet builder

New file `src/calcs/certifier-audit-packet.js`. Pure and store-free: callers pass rows, the period and today. **Not registered** with `registerCalc` (D4; precedent `src/calcs/certification-thresholds.js`, whose header says "Not registered"). `node scripts/gen-calc-index.mjs --check` must stay clean.

Exports:
- `declaredSeasonPresets(grazingSeasons, operationId)` → `[{ seasonYear, start, end, split }]`, non-archived rows only, newest year first.
- `defaultPacketPeriod({ grazingSeasons, operationId, today, farmSeason })` → `{ start, end, source: 'declared' | 'farm' }` per §4.2.
- `calloutSeasonYearsForRange({ grazingSeasons, operationId, start, end })` → `{ match: seasonYear | null, overlapping: seasonYear[] }` per §4.3.
- `herdRowsForPeriod(inputs)` → herd rows per §6.2.
- `offPastureWindows(inputs)` → §6.3c rows.
- `feedBatchesForPeriod(inputs)` → §6.4 rows.
- `attachmentIndexRows(inputs, packetSubjects)` → §6.7 rows.
- `buildCertifierPacket(inputs)` → `{ header, period, standards, neutral, presets, callouts: [{ seasonYear, matched, view }], sections: { seasons, herd, groups, animals, offPasture, feedBatches, feedDeliveries, supplements, treatments, programStatus, attachments }, notes: [...] }`.

The UI module `src/features/reports/certifier-packet.js` reads the store, runs the existing DMI, day-count, trace and callout functions with the same inputs the existing reports use (wrapped in `withZone(farm.tz, …)`), calls `buildCertifierPacket`, and renders screen and print DOM with `el` / `textContent`. **Zero `innerHTML`.**

CSV models are pure functions beside the builder or in the UI module, returning `{ columns, rows }` for `toCsv`.

---

## 9. Layout, accessibility and privacy

- Works at `390×844` and `1280×800`, light and dark, with zero horizontal page overflow. Wide tables scroll inside `.reports-table-scroll`. Buttons at least 44 px tall on mobile; inputs at least 16 px on mobile.
- Every status, archived, disqualified and offline cue pairs an icon or shape with a text label. Never color alone.
- Download and print errors use `role="alert"`.
- Fixtures, tests and screenshots use `@example.com` only.

---

## 10. Verification

### 10.1 Unit tests (`tests/unit/certifier-audit-packet.test.js`, new; run under `TZ=UTC` and `TZ=America/New_York`, imperial and metric)
1. Route and hub: `certifier-packet` is in `REPORT_ROUTE_KEYS`; card `reports-card-certifier-packet` in the animals category links to `#/reports/certifier-packet`; hidden when `certRecordsReleased` is false.
2. Presets: one per non-archived season year; archived-only years omitted; split year marked; click writes `?start=&end=` equal to the year span.
3. Default period: current declared season; all future → latest declared year; none → farm season; URL range wins.
4. Callouts: matched range shows that year's callouts with no custom notice; custom range shows overlapping years with the custom notice and no threshold status on custom-range rows; no overlap shows the none notice; split match shows the split note.
5. Neutral mode: no standards → neutral banner, no callouts, no callouts CSV; all other sections present.
6. Herd: inclusion rules (membership, birth, acquired, cull, disqualification, treatment, DMI row); archived, culled and disqualified animals included and marked; every new field present (EID, birth date, source farm, source program status, acquired date, cull date and reason, disqualified date, disqualification reason, certifier notified date).
7. Pasture: group and animal figures equal the DMI reports for the same period; NOP/OPT columns only when enabled and matched; off-pasture rows for `noPasture`, confinement locations and rows with a reason or note; reason labels; overlap with period boundaries.
8. Feed: batches fed, linked from supplements, or purchased in period; pool kinds excluded; archived batches included and marked; DM fed sum; attestations.
9. Supplements: period filter; archived marked; no cap wording anywhere in the packet DOM or CSVs.
10. Treatments and program status: farm-zone date filter; archived treatments marked; program-status rows.
11. Attachments: inclusion rules; archived marked; CSV has no URL and no Download column; offline click shows the offline message without calling storage.
12. CSV: exact headers and order for every file; `—` never in CSV; formula-injection guard and quoting through `toCsv`; file names from `csvFilename`.
13. Print: print root contains header and sections 1–8, no buttons, no period bar; body class added and removed; root removed on `afterprint`.
14. Existing reports unchanged: `reports-hub-cert-phase1`, PR 2A/2B/2C report tests still pass.

### 10.2 Playwright evidence (`/workspace/gtho-evidence/cert-standards-phase3-audit-packet/`)
On the exact PR head, at `1280×800` and `390×844`, light and dark:
1. Hub with the Certifier audit packet card.
2. Default period on a farm with a declared season, and on a farm with none.
3. Preset click changes the range and URL.
4. Custom range with the callouts custom notice.
5. Standards enabled, and neutral mode with no standards.
6. Each section with archived rows marked.
7. Attachment index online, and offline (`context.setOffline(true)`) showing the offline message.
8. Print preview: `page.emulateMedia({ media: 'print' })` screenshot, plus `page.pdf()` output for desktop.
9. `measurements.json`: `maxHorizontalOverflowPx: 0`, `consoleErrors: []`, `pageErrors: []`.

### 10.3 Writer and box gates
`lint` (no new warnings in touched files), `build`, `gen-calc-index --check`, onboarding bundle checks, `test:hooks`, secret/email scan. Box full suite (`/workspace/gtho-test/run-pr.sh`) in `UTC` and `America/New_York`, both PASS.

### 10.4 Docs bundled in the PR
- `session_briefs/CERTIFICATION_STANDARDS_PHASE3_AUDIT_PACKET_2026-12-27.md`: verbatim copy of this brief.
- `PROJECT_CHANGELOG.md`: one new row at the top of the table.
- `src/data/release-notes.js`: add one highlight to the existing `2026-12-27` entry, keeping its `id`, `date` and title rules; it has 4 highlights now and the limit is 9 (`tests/unit/oi-0352-app-updates-whats-new.test.js:406`). Update the pinned latest-entry `li` count (`:627`, currently 4) to 5. Text: `"Reports has a Certifier audit packet page. It gathers herd traceability, pasture share and grazing days, off-pasture reasons, feed batches and attestations, the supplement log, treatments, and a list of attached documents for any date range, with declared grazing seasons as quick picks, and you can print it or save it as a PDF."` No issue numbers, PR numbers, file paths or dates.

### 10.5 Gates
Design PASS is the merge gate (code PR). No migration, prod data write, go-live step or edge redeploy.

---

## 11. Design rulings that fill gaps (no Tim decision needed)

| Topic | Ruling | Basis |
|---|---|---|
| Preset unit | One preset per declared season **year**, spanning that year's ranges | A season year is the unit 2C evaluates; split ranges belong to one season (NOP §205.2). |
| Default period | Current declared season year span, else farm season | Q2 B asked for declared seasons as presets; the farm season is the Reports Hub default and is the calendar year unless changed. |
| Callouts on custom ranges | Never recomputed over a custom range; show declared-season callouts with a notice | Avoids silent miscalculation; 2C defines callouts per declared season. |
| Route key | `certifier-packet` | Named in the approved default. |
| Print orientation | Letter landscape preferred for wide tables | Herd list has 24 columns. |
| Program-status history | Current status only, with a note | Schema stores only current disqualification fields. |
| Attachment CSV | No URLs | Signed URLs expire after 5 minutes. |
| Calc registration | Not registered | D4; precedent `certification-thresholds.js`. |
| Supplement caps | Out of Phase 3 | Q3 A. |
