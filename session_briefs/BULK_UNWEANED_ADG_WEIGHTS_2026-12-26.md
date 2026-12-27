# Bulk unweaned offspring weight update from daily gain (ADG) — held migration 078 (LOCKED)

**Status:** LOCKED (Saturday, Dec 26, 2026, ET). Ready for GTHO Build once its turn in the queue comes. Not started.
**Source rulings:** Tim Joseph, card `t2724s10784` (Saturday, Dec 26, 2026, 7:03 PM ET), on his request `t2722u` (6:56 PM ET), both relayed by Orchestrator (`ask-vsfz2l`).
**Companion docs:**
- `/workspace/gtho-briefs/CERTIFICATION_STANDARDS_PR2B_2026-12-26.md` (PR 2B, held migration `077`; this brief chains on top of it)
- `/workspace/gtho-briefs/ANIMALS_FILTERED_COUNT_INDICATOR_2026-12-26.md` (client-only; queued ahead of this brief)
- Past-Event Weight Refresh brief (Tim decision 1 on the same card; separate brief, separate stream)

**Baseline inspected (read-only):** `main` @ `61baa18afaa0222bfe317af6073964e970046f8a` (PR #818, live stamp `b2026-12-26.2337-61baa18`), clone `/workspace/gtho-test/sha-61baa18afaa0`. Released schema `76` (`RELEASED_SCHEMA_VERSION = 76`, `HELD_SCHEMA_VERSIONS = []`, `src/data/schema-release.js:31,231`). Connector `TOOL_VERSION = '16'` (`src/features/connector/server/config.js:21`). Latest migration file on this baseline: `supabase/migrations/076_certification_standards_capture.sql`. `077` is reserved for PR 2B; `078` is reserved for this brief.
**Branch & base:**
- **Branch:** `feat/bulk-unweaned-adg-weights`
- **Base:** `main` after PR 2B (`feat/cert-standards-pr2b-seasons-supplements-attachments`, held `077`) has merged, **and** after the Animals filtered-count indicator PR has merged. Restack onto later `main` is fine.
**Queue (Orchestrator, card `t2724s10784`):** PR 2B → Animals filtered-count indicator → Past-Event Weight Refresh → **this brief**. Do not touch the PR 2B branch or its files except to add the `078` registration beside PR 2B's `077` registration.
**Migration:** `supabase/migrations/078_farm_settings_unweaned_adg.sql`, **FILE ONLY / HELD** in this PR. `HELD_SCHEMA_VERSIONS` includes `78` (see §3.1 for the exact value depending on whether schema 77 is released yet). `TOOL_VERSION` stays `'16'`. **Zero new MCP tools. Zero connector catalog changes.**
**PR docs block (required by `AGENTS.md`):** `Docs: session_briefs/BULK_UNWEANED_ADG_WEIGHTS_2026-12-26.md` (copy this locked brief into `session_briefs/` in the PR).
**Open questions:** none. Tim locked the species scope, per-run adjustability, `farm_settings` storage, and estimate tagging on `t2724s10784`. §9 lists the Design rulings that fill the remaining gaps.

---

## 0. Tim's locked decisions applied here

| ID | Tim's exact choice (`t2724s10784`) | Binding requirement |
|---|---|---|
| **W1** | Unweaned offspring species: "A but adjustable when run (based on real conditions)" — Option A | Support unweaned **calves, lambs, and kids**, with **separate per-species default ADG rates**, each **adjustable on every run** (per species, per run). |
| **W2** | "Sync default per-species ADG across devices in farm_settings (1 small held DB migration) and tag records cleanly as ADG estimates." | Three nullable per-species default columns on `farm_settings` in held migration `078`. Saved rows carry `source: 'adg_estimate'` plus a clear human-readable `notes` text, and an icon + text badge in weight history. |
| **W3** | Sequencing | `077` belongs to PR 2B. This migration takes `078` and chains after `077`. |

Color-vision rule (Tim, Dec 24, 2026): every status, badge, reason, and error in this feature pairs an icon with a text label. Color alone never carries meaning.

---

## 1. Scope and non-goals

### 1.1 In scope
1. `supabase/migrations/078_farm_settings_unweaned_adg.sql` (FILE ONLY / HELD): three nullable `numeric` columns on `farm_settings` with CHECK bounds, and the stamp `operations.schema_version = 78`.
2. Held registration: `schema-release.js` (`HELD_SCHEMA_VERSIONS`, `UNWEANED_ADG_SCHEMA_VERSION = 78`, `STAGED_COLUMNS[78]`, `isUnweanedAdgReleased()`), `farm-setting.js` entity fields and shapes, `backup-migrations.js` step `77 → 78`.
3. `'adg_estimate'` added to the allowed `source` values of `animal_weight_records` in `src/entities/animal-weight-record.js` (the same module gtho-mcp imports).
4. Settings → Farm Settings: editable per-species default unweaned ADG (Calves, Lambs, Kids), shown and edited in the operation's unit system.
5. Bulk run sheet **Estimate unweaned weights**, opened from **Animals** and from **Settings → Tools**: as-of date, per-species run rates, review table with checkboxes and per-row overrides, explicit **Save selected weights**.
6. `≈ ADG estimate` badge (icon + text) on weight history rows whose `source` is `adg_estimate`.
7. Tests, PGlite SQL test, Playwright evidence.

### 1.2 Non-goals
- No change to Past-Event Weight Refresh (its own brief). This feature only points to it after a backdated save.
- No change to `event_group_windows`, closed-window snapshots, or `maybeSplitForGroup` behavior.
- No automatic or scheduled runs. Nothing is written until the user presses **Save selected weights**.
- No class-default weight is ever used as a starting weight.
- No bulk lots / composites (`animals.is_bulk = true`), no species `other`, no adult classes.
- No MCP tool, no connector catalog column, no change to `entity-fields.js`, `table-catalog.js`, `table-rules.js`, or `server/*` other than what the shared validator module already provides.
- No production apply, prod data write, or edge redeploy from the build session.

---

## 2. Migration 078 SQL (FILE ONLY / HELD)

**File:** `supabase/migrations/078_farm_settings_unweaned_adg.sql`
**Apply rule:** FILE ONLY in this PR. Production apply happens only after this PR merges, a verified pre-078 prod backup passes restore/parity checks, and the apply is approved under the migration gate (§8).

### 2.1 Design notes (verified on the baseline)
- `farm_settings` is defined in `supabase/migrations/001_d1_operations_farms.sql:86` (one row per farm, `farm_id` UNIQUE). Later additive columns follow the 047/048/049/050 pattern.
- RLS on `farm_settings`: SELECT / UPDATE / DELETE are member-scoped (accepted `operation_members`, 001/018); INSERT was tightened to `TO authenticated WITH CHECK (public.is_operation_member(operation_id))` by `057_insert_rls_anon_revoke.sql:139-142`. The 061 `farm_settings_connector_share_guard` trigger fires only `UPDATE OF connector_share_member_names`, so it does not affect these columns. **No RLS or trigger change is needed.**
- Nullable, no DB default: `NULL` means "farm has not set a default", and the client resolves the built-in default (§3.3). This avoids a backfill and keeps "unset" distinguishable.
- Bounds: `> 0 AND <= 5` kg/day (5 kg/day ≈ 11.02 lb/day), far above any realistic unweaned gain for calves, lambs, or kids, and it rejects typos such as a weight typed into a gain field.
- `animal_weight_records.source` (`009_d9_livestock_health.sql:319`) is plain `text NOT NULL` with **no CHECK constraint**, so `'adg_estimate'` needs no DB change.

### 2.2 Exact DDL
~~~sql
-- Migration 078: farm_settings per-species default daily gain (ADG) for unweaned
-- calves, lambs, and kids. Bulk unweaned offspring weight update (Tim card t2724s10784,
-- Dec 26, 2026, 7:03 PM ET).
-- Brief: session_briefs/BULK_UNWEANED_ADG_WEIGHTS_2026-12-26.md.
-- FILE ONLY until the apply gate with a verified pre-078 backup.
-- Additive only. Nullable, no DB default, no backfill. No new table (connector_gate
-- policy count unchanged). RLS unchanged (existing member-scoped farm_settings policies).
-- Held: HELD_SCHEMA_VERSIONS includes 78 until the schema-78 release PR.

BEGIN;

ALTER TABLE public.farm_settings
  ADD COLUMN IF NOT EXISTS unweaned_adg_calf_kg_day numeric NULL,
  ADD COLUMN IF NOT EXISTS unweaned_adg_lamb_kg_day numeric NULL,
  ADD COLUMN IF NOT EXISTS unweaned_adg_kid_kg_day  numeric NULL;

ALTER TABLE public.farm_settings
  DROP CONSTRAINT IF EXISTS farm_settings_unweaned_adg_calf_kg_day_check,
  DROP CONSTRAINT IF EXISTS farm_settings_unweaned_adg_lamb_kg_day_check,
  DROP CONSTRAINT IF EXISTS farm_settings_unweaned_adg_kid_kg_day_check;

ALTER TABLE public.farm_settings
  ADD CONSTRAINT farm_settings_unweaned_adg_calf_kg_day_check
    CHECK (unweaned_adg_calf_kg_day IS NULL OR (unweaned_adg_calf_kg_day > 0 AND unweaned_adg_calf_kg_day <= 5)),
  ADD CONSTRAINT farm_settings_unweaned_adg_lamb_kg_day_check
    CHECK (unweaned_adg_lamb_kg_day IS NULL OR (unweaned_adg_lamb_kg_day > 0 AND unweaned_adg_lamb_kg_day <= 5)),
  ADD CONSTRAINT farm_settings_unweaned_adg_kid_kg_day_check
    CHECK (unweaned_adg_kid_kg_day IS NULL OR (unweaned_adg_kid_kg_day > 0 AND unweaned_adg_kid_kg_day <= 5));

COMMENT ON COLUMN public.farm_settings.unweaned_adg_calf_kg_day IS
  'Default daily gain (kg/day) for bulk unweaned calf weight estimates. NULL = not set; the app uses 0.9072 kg/day (2.0 lb/day). Adjustable on each run.';
COMMENT ON COLUMN public.farm_settings.unweaned_adg_lamb_kg_day IS
  'Default daily gain (kg/day) for bulk unweaned lamb weight estimates. NULL = not set; the app uses 0.2268 kg/day (0.5 lb/day). Adjustable on each run.';
COMMENT ON COLUMN public.farm_settings.unweaned_adg_kid_kg_day IS
  'Default daily gain (kg/day) for bulk unweaned kid weight estimates. NULL = not set; the app uses 0.1588 kg/day (0.35 lb/day). Adjustable on each run.';

UPDATE public.operations
SET schema_version = 78
WHERE schema_version < 78;

COMMIT;
~~~

Rollback (manual, only with Design + Tim agreement; not a migration file): drop the three CHECK constraints and three columns, and leave `operations.schema_version` as is or set it back to 77 only as part of a full restore from the pre-078 backup. Saved `adg_estimate` weight rows are ordinary weight records and stay valid after a rollback; the older client validator would reject edits that re-send `source: 'adg_estimate'`, so prefer restoring from backup over dropping columns once estimates exist.

---

## 3. Held-migration registration and client data layer

### 3.1 `src/data/schema-release.js`
- Do **not** change `RELEASED_SCHEMA_VERSION` in this PR.
- `HELD_SCHEMA_VERSIONS`:
  - If the schema-77 release PR has merged before this branch is cut: `RELEASED_SCHEMA_VERSION = 77`, set `HELD_SCHEMA_VERSIONS = [78]`.
  - If PR 2B has merged but schema 77 is still held: `RELEASED_SCHEMA_VERSION = 76`, set `HELD_SCHEMA_VERSIONS = [77, 78]` (ascending; never drop `77`).
- Add:
  ~~~js
  // Migration 078 (farm_settings unweaned ADG defaults). HELD until its release PR.
  export const UNWEANED_ADG_SCHEMA_VERSION = 78;
  ~~~
- `STAGED_COLUMNS`: add the restore proof
  ~~~js
  78: {
    farm_settings: ['unweaned_adg_calf_kg_day', 'unweaned_adg_lamb_kg_day', 'unweaned_adg_kid_kg_day'],
  },
  ~~~
  `STAGED_TABLES` gets no `78` entry (no new table).
- Gate helper (held-aware, same shape as `isCertificationCaptureReleased`):
  ~~~js
  export function isUnweanedAdgReleased(
    ceiling = RELEASED_SCHEMA_VERSION,
    held = HELD_SCHEMA_VERSIONS,
  ) {
    return Number.isInteger(ceiling)
      && ceiling >= UNWEANED_ADG_SCHEMA_VERSION
      && !held.includes(UNWEANED_ADG_SCHEMA_VERSION);
  }
  ~~~
- While held, **zero** new Settings fields, Tools rows, Animals buttons, or badges render, and no push sends the three columns.

### 3.2 `src/entities/farm-setting.js`
- `FIELDS`: add
  ~~~js
  unweanedAdgCalfKgDay: { type: 'numeric', required: false, sbColumn: 'unweaned_adg_calf_kg_day' },
  unweanedAdgLambKgDay: { type: 'numeric', required: false, sbColumn: 'unweaned_adg_lamb_kg_day' },
  unweanedAdgKidKgDay:  { type: 'numeric', required: false, sbColumn: 'unweaned_adg_kid_kg_day' },
  ~~~
- `create()`: each is `data.<key> ?? null`.
- `validate()`: for each key, if not null, the value must be a finite number `> 0` and `<= 5`; otherwise error `'<key> must be greater than 0 and at most 5 kg/day'`.
- `toSupabaseShape()`: these columns are **nullable**, so push the value or `null` (never a default). Gate with the held-aware helper, because `releasedColumns()` in `src/data/schema-columns.js` compares against `RELEASED_SCHEMA_VERSION` only and ignores `HELD_SCHEMA_VERSIONS`:
  ~~~js
  ...(isUnweanedAdgReleased() ? {
    unweaned_adg_calf_kg_day: record.unweanedAdgCalfKgDay ?? null,
    unweaned_adg_lamb_kg_day: record.unweanedAdgLambKgDay ?? null,
    unweaned_adg_kid_kg_day:  record.unweanedAdgKidKgDay ?? null,
  } : {}),
  ~~~
- `fromSupabaseShape()`: read the three columns (PostgREST returns `numeric` as strings, so `Number(...)`; null/absent → `null`) only when `isUnweanedAdgReleased()`; otherwise `null`.

### 3.3 Built-in defaults and resolution
~~~js
// kg/day. calf 2.0 lb/day, lamb 0.5 lb/day, kid 0.35 lb/day (app factor 2.20462 lb/kg).
export const UNWEANED_ADG_BUILT_IN_KG_DAY = Object.freeze({ calf: 0.9072, lamb: 0.2268, kid: 0.1588 });
~~~
- Resolved farm default for a species = the stored column if it is a finite number `> 0` and `<= 5`, else the built-in value.
- Farm settings row = `getAll('farmSettings')[0]`, the same row Settings uses (`src/features/settings/index.js:74`).
- Units: stored kg/day. Display and edit in the operation's `unit_system` (`getUnitSystem()`, `src/utils/preferences.js:13`): imperial shows `lb/day`, metric shows `kg/day`. Convert with `convert(value, 'weight', …)` from `src/utils/units.js`.
- **Rate precision:** show rates with **2 decimal places** in both unit systems (for example `2.00 lb/day`, `0.35 lb/day`, `0.16 kg/day`). Do not use `formatMeasure(…, 'weight')` for rates: its default for values under 10 is 1 decimal, which would show the kid default `0.35 lb/day` as `0.4 lb`. Rate inputs use `step="0.01"`.
- Weights keep the existing weight formatting (`formatMeasure(…, 'weight')`).

### 3.4 `src/data/backup-migrations.js` — `77 → 78`
~~~js
// 077 → 078 (farm_settings unweaned ADG defaults; held). Absent-only nulls. Existing values kept.
77: (b) => {
  for (const row of b.tables?.farm_settings || []) {
    for (const key of ['unweaned_adg_calf_kg_day', 'unweaned_adg_lamb_kg_day', 'unweaned_adg_kid_kg_day']) {
      if (!Object.hasOwn(row, key)) row[key] = null;
    }
  }
  b.schema_version = 78;
  for (const op of b.tables?.operations || []) op.schema_version = 78;
  return b;
},
~~~
While held, `CURRENT_SCHEMA_VERSION` (= `RELEASED_SCHEMA_VERSION`, `src/data/backup-import.js:22`) is 76 or 77, so this step does not run, and a backup that carries the three columns is refused by the existing `STAGED_COLUMNS` check (`backup-import.js:152-159`).

### 3.5 Backup export, restore, demo clone
- **Backup export:** `farm_settings` is exported whole (`src/data/backup-export.js:26`), so the columns ride along once 78 is released.
- **Restore:** rows restore as stored; `NULL` stays `NULL` and resolves to the built-in default on read.
- **`scripts/demo-clone.mjs`:** `TARGET_SCHEMA_VERSION` stays at the released ceiling in this PR (76 or 77). Because `migrateForward` stops at `TARGET_SCHEMA_VERSION`, the `77 → 78` step does not run while held. The schema-78 release PR sets `TARGET_SCHEMA_VERSION = 78`; the cloned `farm_settings` rows then carry the three columns as migrated (null unless the source set them). No demo-specific override.

### 3.6 Connector (`entity-fields.test.js`)
- `tests/unit/connector/entity-fields.test.js` excludes held staged columns automatically (`heldCols`, lines 47-48), so while 78 is held the generated `entity-fields.js` is unchanged.
- To keep the connector catalog unchanged **after** schema 78 is released (zero MCP catalog changes), add to `OUT_OF_SCOPE_COLUMNS`:
  ~~~js
  farm_settings: ['unweaned_adg_calf_kg_day', 'unweaned_adg_lamb_kg_day', 'unweaned_adg_kid_kg_day'],
  ~~~
  and update the pinned `toEqual` expectation (line 91) with the same entry, keeping any entries other merged PRs added. `entity-fields.js` and `table-catalog.js` stay byte-identical. `TOOL_VERSION` stays `'16'`.

---

## 4. ADG estimate tagging on `animal_weight_records`

### 4.1 Source value
- `src/entities/animal-weight-record.js:17`: change to
  ~~~js
  const VALID_SOURCES = ['manual', 'group_update', 'calving', 'import', 'adg_estimate'];
  ~~~
- gtho-mcp imports this same module (`src/features/connector/server/entity-modules.js:19,84`, mapped as `animal_weight_records`), and `writes.js` calls `mod.validate(...)` (lines 471, 1463). So the connector accepts `adg_estimate` with no separate edit. No DB CHECK exists (§2.1).
- The source value is **not** schema-gated: it adds no column, and older clients only read it. Update `tests/unit/entities/animal-weight-record.test.js:126`, which pins the error text `source must be one of: manual, group_update, calving, import`, to include `adg_estimate`, and add a passing case for `adg_estimate`.

### 4.2 Note text (auto-filled, editable, preserved)
- Format: `Estimated via ADG ({rate} {unit}/day × {days} days)`; add ` · weight adjusted before save` when the saved weight differs from the computed proposal.
  - `{rate}` is the run rate for that animal's species, in the operation's unit system, 2 decimals (§3.3).
  - `{unit}` is `lb` (imperial) or `kg` (metric).
  - `{days}` is the calendar days from the start date to the as-of date.
  - Examples: `Estimated via ADG (2.00 lb/day × 45 days)`; `Estimated via ADG (0.35 lb/day × 30 days) · weight adjusted before save`.
- The note is written in the unit system in use at save time and stored as plain text; it is never rewritten later.
- Each selected row has an optional **Note** field prefilled with this text. The user may edit it before saving; the edited text is saved as-is. Clearing it saves `notes: null`.
- Existing weight flows (`manual`, `group_update`, `calving`, `import`) are unchanged.

### 4.3 Badge
- Wherever individual weight-record rows are listed, a row with `source === 'adg_estimate'` shows the badge `≈ ADG estimate` (icon `≈` U+2248, `aria-hidden`, plus the text), built with `shapeBadge(testId, '≈', t('adg.badge'))` from `src/features/cert/certification-fields.js:21`.
- On the baseline the only such list is **Edit Animal → Weight history** (`src/features/animals/index.js:2903-2918`). Put the badge after the date in the left cell. If another merged PR added another per-record weight list, badge it the same way.
- Aggregate weights (group averages, current-weight pills, report weights) get no badge.
- The badge renders only when `isUnweanedAdgReleased()`.

---

## 5. UI specification (everything gated by `isUnweanedAdgReleased()`)

All copy lives in `src/i18n/locales/en.json` under `adg.*`. Exact English is given in quotes.

### 5.1 Settings → Farm Settings: default daily gain
- New block at the end of the Farm Settings card (`src/features/settings/index.js:278`), before its Save button, saved by the same `settings-farm-save` button and the same `update('farmSettings', …)` call.
- Heading: "Unweaned daily gain defaults". Hint: "Used to estimate weights for unweaned calves, lambs, and kids when you have no scale. You can change the rate on each run."
- Three number inputs, `data-testid` `settings-farm-unweanedAdgCalf`, `…Lamb`, `…Kid`:
  - "Calves (lb/day)" / "Calves (kg/day)"
  - "Lambs (lb/day)" / "Lambs (kg/day)"
  - "Kids (lb/day)" / "Kids (kg/day)"
- Each shows the resolved default (§3.3) with 2 decimals. Placeholder shows the built-in default.
- Clearing a field saves `null` (back to the built-in default).
- Invalid value (not > 0, or above 5 kg/day): block save and show `⚠ Enter a daily gain above 0 and at most {max} {unit}/day.` (`role="alert"`), where `{max}` is `11.02` lb or `5.00` kg.
- Permissions: same as the other Farm Settings fields (any accepted member; RLS unchanged).
- If no `farm_settings` row exists, the block is hidden.

### 5.2 Entry points
1. **Animals:** one button "Estimate unweaned weights" (`data-testid="animals-unweaned-adg-open"`, `btn btn-outline btn-sm`), placed directly below the group filter tiles (the cards that carry the group **Weights** button, `src/features/animals/index.js:337`) and above the animal list. It is one farm-wide button, not repeated on each group card, and it ignores the current group filter.
2. **Settings → Tools** (`src/features/settings/tools-section.js`): a new `tools-row` after "Backfill calving records", `data-testid="tools-unweaned-adg-row"`: title "Estimate unweaned weights", description "Estimate current or past weights for unweaned calves, lambs, and kids from a daily gain. You review every weight before saving.", button "Estimate unweaned weights" (`tools-unweaned-adg-open`).
- Both open the same sheet. The sheet is the existing bottom-sheet pattern (`Sheet`, `ensureSheetDOM`), `zIndex: '210'`, like the group weights sheet.

### 5.3 Sheet layout (top to bottom)
1. Handle, title "Estimate unweaned weights", and the line "Estimates are saved as weight records marked ≈ ADG estimate."
2. **As-of date** (`type="date"`, `adg-asof-date`): default `getLocalTodayStr()`; `max` = today. A future date is refused with `⚠ Choose today or an earlier date.` Backdating is allowed.
3. **Daily gain for this run** — one input per species that has at least one row in the review table (including rows that need a starting weight or are skipped): "Calves", "Lambs", "Kids", each labeled with `{unit}/day`, prefilled from the resolved farm default, 2 decimals, `step="0.01"`, testids `adg-run-rate-calf|lamb|kid`. Changing a rate recomputes every non-overridden proposed weight of that species immediately.
   - Run rates never change the saved farm defaults unless the checkbox below is ticked.
   - Invalid run rate: `⚠ Enter a daily gain above 0 and at most {max} {unit}/day.` and **Save selected weights** is disabled.
   - Checkbox "Save these rates as farm defaults" (`adg-save-defaults`), **unchecked by default**. Shown only when at least one run rate differs from the resolved farm default.
4. **Review table** (§5.5), with a summary line above it: "{selected} of {total} selected".
5. Status area (`role="alert"` for errors).
6. Buttons: **Save selected weights** (`btn btn-green`, `adg-save`) and **Cancel**. Save is disabled when no row is selected.
- Empty state (no eligible unweaned offspring on the as-of date): "No unweaned calves, lambs, or kids found for this date." Save hidden.

### 5.4 Which animals appear, and their starting point
Let `asOf` be the as-of date.

**Included** when all are true:
- Not a bulk lot: `animal.isBulk !== true`.
- Offspring class: the animal's `animal_classes.role` is `calf` with species `beef_cattle` or `dairy_cattle`, `lamb` with species `sheep`, or `kid` with species `goat` (same offspring roles as PR #816, `src/features/reports/dmi-forecast-report.js:25`). Species bucket: `calf`, `lamb`, `kid`.
- Unweaned on `asOf`, using PR #816's rule (`dmi-forecast-report.js:218-223`): unweaned if `weaned !== true`; if `weaned === true`, unweaned only when (`weanedDate` or, if missing, the `updatedAt` day) is after `asOf`. Age past the class weaning age does **not** exclude an animal that is not marked weaned.
- Present on `asOf`: not archived (`isAnimalArchived(animal)` is false, `src/features/cert/certification-helpers.js:160`); and not departed on or before `asOf`, where departed means `active === false` or `cullDate` set, with departure day = `cullDate` (if `active === false` and `cullDate` is null, treat as departed today). An animal culled after `asOf` is included for a backdated run.
- Born on or before `asOf` when a birth date is known.

**Birth date** = `animals.birth_date` if set, else the day of the latest `animal_calving_records.calved_at` whose `calf_id` is the animal (PR #816 `birthDateOf`, `dmi-forecast-report.js:225-229`).

**Weight record day** = `weightRecordDay(record)` (`src/calcs/primitives/animal-days.js:56`).

**Starting point** for each included animal:
- **Start weight record** = the animal's weight record with the latest `recordedAt` whose day is on or before `asOf` and whose `weightKg` is finite and `> 0`. Birth weights are ordinary weight records (`calving` from the calving sheet, `manual` from the birth flow), so they are found here.
- If the start record's day equals `asOf`, or the animal has any weight record dated after `asOf`: row status **skipped**, unchecked, checkbox disabled, reason `– Weighed on/after {date}` (the earliest such record day).
- Else if a start record exists: start = that record's weight and day. Row is **ready** and checked by default.
- Else if a birth date exists and is before `asOf`: status **needs starting weight**, unchecked, reason `? Needs starting weight`. Show an inline **Start weight** input (`{unit}`) and a **Start date** input prefilled with the birth date and editable.
- Else (no weight and no usable birth date): same **needs starting weight** state, with Start date empty.
- A needs-starting-weight row becomes selectable only after a valid start weight (`> 0`) and a valid start date (before `asOf`, or equal to `asOf`) are entered. It stays unchecked until the user checks it. The class default weight is never used.
- If the entered start date equals `asOf`, days = 0; the row is selectable but the proposal equals the start weight.

### 5.5 Review table
Columns: **Save** (checkbox) · **Animal** · **Species** · **Start weight & date** · **Days** · **Proposed weight**.
- **Animal:** `animalDisplayName(animal)` (`src/features/animals/animal-label.js:9`), with the class name beneath in smaller text.
- **Species:** "Calf", "Lamb", or "Kid".
- **Start weight & date:** e.g. `82 lb · Nov 11, 2026` (`formatShortDate`). For needs-starting-weight rows, the inline inputs replace this cell.
- **Days:** `calendarDaysBetween(startDay, asOf)` (`src/calcs/primitives/time.js:438`).
- **Proposed weight:** editable number input in `{unit}`, `step="0.1"`, testid `adg-proposed-{animalId}`. Computed proposal = `startKg + days × runRateKgDay`, converted for display. Editing it marks the row overridden; a small text button "Reset" restores the computed value. Changing the run rate or as-of date recomputes non-overridden rows and keeps overridden values.
- **Status text** under the animal name, icon + text: `✓ Ready`, `? Needs starting weight`, `– Weighed on/after {date}`, `✎ Adjusted` (when overridden).
- Sort: species (Calves, Lambs, Kids), then animal name.
- Mobile (`390×844`): each row renders as a stacked card with the same fields and labels; no horizontal scroll (`maxHorizontalOverflowPx: 0`). Desktop (`1280×800`): table layout.

### 5.6 Save
On **Save selected weights**:
1. Re-validate every selected row: proposed weight finite and `> 0`; as-of date valid and not after today; run rates valid. On any failure, write nothing and show the error with `⚠`.
2. Build one `animal_weight_records` row per selected animal:
   - `recordedAt: localFormTimestamp(asOf, '12:00')` (same as group weights, `src/features/animals/index.js`),
   - `weightKg`: proposed (or overridden) weight converted to kg,
   - `source: 'adg_estimate'`,
   - `notes`: the row's note (§4.2).
   - Validate each with `WeightRecordEntity.validate`.
3. Write all rows inside one `runDurableWrite(JSON.stringify([operationId, 'adg-estimate', crypto.randomUUID(), 1]), …)`, so the save is all-or-nothing.
4. If "Save these rates as farm defaults" is checked, inside the same durable write update the `farm_settings` row with the run rates (kg/day) for the species shown.
5. After the writes, for each distinct group where a saved animal has an open membership (`!dateLeft`), call `maybeSplitForGroup(groupId, getLocalTodayStr())` — always **today**, never the as-of date (OI-0137, same as `src/features/health/weight.js:112-118`). This updates today's open windows only; closed past windows are not changed.
6. Close the sheet and show a confirmation on the launching screen (`role="status"`):
   - `✓ Saved {n} estimated weights dated {date}.`
   - If `asOf` is before today, add: "Past events keep their saved weights. Use Past-event weight refresh to update closed past events."
   - If defaults were saved, add: "Farm default daily gains updated."

### 5.7 Layout and accessibility
- Touch targets at least 44×44 px on mobile. Inputs have visible labels.
- Status uses icon + text; never color alone. Errors use `⚠` + text and `role="alert"`.
- Checkboxes have accessible names "Save estimated weight for {animal}".

---

## 6. Shared helpers
- New module `src/features/animals/unweaned-adg.js`: pure functions `unweanedAdgCandidates({ animals, animalClasses, calvingRecords, weightRecords, asOf })` returning rows with species bucket, status, start weight/day, and days; `proposedWeightKg(startKg, days, rateKgDay)`; `resolveUnweanedAdgDefaults(farmSettings)`; `adgEstimateNote(...)`. No `src/calcs/` edits.
- New sheet module `src/features/animals/unweaned-adg-sheet.js`.

---

## 7. Verification, tests, and Playwright evidence

### 7.1 Unit and SQL contract tests
1. **`tests/unit/unweaned-adg-078-held.test.js`**: `RELEASED_SCHEMA_VERSION` unchanged (76 or 77); `HELD_SCHEMA_VERSIONS` includes `78` (and `77` if still held); `isUnweanedAdgReleased() === false`; `STAGED_COLUMNS[78]` lists the three columns; `farm-setting.js` `toSupabaseShape` omits the three columns while held; Settings, Tools, Animals, and Weight history render no new control or badge; `078` file exists, is wrapped in `BEGIN; … COMMIT;`, adds the three nullable columns and three CHECKs, changes no policy, and stamps `UPDATE public.operations SET schema_version = 78 WHERE schema_version < 78;`.
2. **`tests/unit/unweaned-adg-078-released.test.js`** (mock `isUnweanedAdgReleased` → true):
   - Entity round trip; numeric strings coerced; validation rejects 0, negative, and `> 5`.
   - Defaults: null → built-ins; stored value wins; kid default displays `0.35 lb/day` in imperial and `0.16 kg/day` in metric.
   - Backup migration `77 → 78` adds null columns, keeps existing values, stamps 78.
   - Candidate rules: bulk lots excluded; departed/archived excluded; culled after `asOf` included; weaned before `asOf` excluded; weaned after `asOf` included; species `other` excluded; birth date from calving record fallback.
   - Start rules: latest record on/before `asOf`; weighed on `asOf` or later → skipped with reason; no weight → needs starting weight, unchecked; class default never used; start date entry enables selection but does not auto-check.
   - Math: `start + days × rate`; run-rate change recomputes non-overridden rows only; override marks `✎ Adjusted` and adds the note suffix.
   - Save writes `source: 'adg_estimate'`, `recordedAt` at `12:00` on `asOf`, notes text; durable write is all-or-nothing; `maybeSplitForGroup` called with today; defaults saved only when the checkbox is checked.
   - Backdated confirmation includes the Past-event weight refresh sentence.
   - Badge `≈ ADG estimate` on `adg_estimate` rows in Weight history only.
   - Both `TZ=UTC` and `TZ=America/New_York` give the same day counts.
3. **`tests/unit/entities/animal-weight-record.test.js`**: `adg_estimate` valid; error text updated.
4. **`tests/sql/run-unweaned-adg-078.mjs`** (PGlite, modeled on `run-cert-standards-076.mjs`): apply 001–078 (including PR 2B's 077); the three columns exist, nullable, no default; CHECK accepts NULL, `0.9072`, `5`; rejects `0`, `-1`, `5.1`; `farm_settings` policy list unchanged from before 078; all operations at `schema_version = 78`; re-running 078 is idempotent; `animal_weight_records` accepts `source = 'adg_estimate'`.
5. **Connector drift:** `tests/unit/connector/entity-fields.test.js` passes; `entity-fields.js` and `table-catalog.js` unchanged; `TOOL_VERSION` is `'16'`.

### 7.2 Playwright evidence (`390×844` and `1280×800`, light and dark)
Save PNGs + `measurements.json` (`consoleErrors: []`, `pageErrors: []`, `maxHorizontalOverflowPx: 0`) in `/workspace/gtho-evidence/bulk-unweaned-adg-weights/`, with the 78 gate enabled in the test harness:
1. Settings → Farm Settings with the three defaults (imperial and metric).
2. Animals entry button below the group tiles; Settings → Tools row.
3. Run sheet with calves, lambs, and kids: ready rows, a `? Needs starting weight` row with inline inputs, a `– Weighed on/after {date}` row, and an `✎ Adjusted` row.
4. Backdated run with the confirmation mentioning Past-event weight refresh.
5. Edit Animal → Weight history showing `≈ ADG estimate`.
6. A validation error (`⚠` + text).
Use `@example.com` only if an email appears.

### 7.3 Writer and box gates
- Writer: `--check`, `lint`, `build`, `gen-calc-index --check`, both onboarding bundle checks, `test:hooks`, secret/email scan.
- Box full suite: `/workspace/gtho-test/run-pr.sh` in `TZ=UTC` and `TZ=America/New_York`, both PASS.
- Design PASS is the merge gate. No prod apply, prod data write, or edge redeploy happens on merge.

---

## 8. Post-merge Schema-78 Release Checklist (separate steps after this PR merges)

Prerequisite: schema 77 (PR 2B) is applied and released first.
1. **Verified pre-078 prod backup**; restore/parity verification (tables, rows, 0 diffs, SHA256SUMS). Record the backup id.
2. **Apply approval** under the migration gate (via Orchestrator): apply `078_farm_settings_unweaned_adg.sql`, citing its sha256, the backup id, and this PR's merge SHA; and redeploy both edge functions once the release PR merges.
3. **Prod apply and verification:** ledger row; three `farm_settings` columns nullable with no default; three CHECK constraints; `farm_settings` policies unchanged; all operations at `schema_version = 78`.
4. **Schema-78 release PR** (`chore(schema): release schema version 78`): `RELEASED_SCHEMA_VERSION = 78`, `HELD_SCHEMA_VERSIONS = []`; keep `STAGED_COLUMNS[78]` as proof; `scripts/demo-clone.mjs` `TARGET_SCHEMA_VERSION = 78`; ceiling tests updated; user-facing `src/data/release-notes.js` highlight for bulk unweaned weight estimates and the `≈ ADG estimate` tag. No connector catalog change. Run `node scripts/check-release-ceiling.mjs --function gtho-mcp --stamp 78` and `--function gtho-onboarding --stamp 78`.
5. **Joint edge redeploy (mandatory schema-release rule):** after the release PR merges, redeploy **both** `gtho-mcp` (`--no-verify-jwt`) and `gtho-onboarding` (`verify_jwt: true`), plus any other function matched by `git grep RELEASED_SCHEMA_VERSION`, so Farm Assistant never hits `schema_ahead`. Record rollback versions before redeploy. Verify versions incremented, both ACTIVE, and read-only smoke checks (Farm Assistant read/preview and a guided-setup action) succeed with no `schema_ahead`.

---

## 9. Design rulings that fill gaps (no Tim decision needed)

| Topic | Ruling | Basis |
|---|---|---|
| Column nullability | Nullable, no DB default; client resolves built-ins | Keeps "unset" distinct; no backfill. |
| Bounds | `> 0 AND <= 5` kg/day | Task suggestion; rejects typos. |
| Built-in defaults | calf `0.9072`, lamb `0.2268`, kid `0.1588` kg/day | Task values (2.0 / 0.5 / 0.35 lb/day). |
| Rate display precision | 2 decimals | `formatMeasure` weight default would show `0.35 lb` as `0.4 lb`. |
| Unweaned rule | PR #816 `unweanedOn` | Existing, tested definition. |
| Offspring identification | Class role `calf`/`lamb`/`kid` + matching species | PR #816 `OFFSPRING_ROLES`. |
| Departed on backdated runs | Included if culled after `asOf` | Estimate is as of that date. |
| Weighed on/after `asOf` | Skipped, checkbox disabled | Avoids duplicate or conflicting records. |
| Needs starting weight | Selectable only after start weight + date entered; never auto-checked | Never silently uses class default. |
| Animals entry point | One farm-wide button below the group tiles | Per-group buttons would imply a group-only run. |
| Save defaults | Only species shown on the run | Hidden species rates were not reviewed. |
| Window split | Today only | OI-0137. |
| Connector catalog | Three columns added to `OUT_OF_SCOPE_COLUMNS.farm_settings` | Zero MCP catalog changes. |
