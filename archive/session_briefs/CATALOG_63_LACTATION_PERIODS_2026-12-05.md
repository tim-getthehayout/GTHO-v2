# Catalog 63 — offer `animal_lactation_periods` to the farm connector (reads now, writes by the existing rules)

**Date:** 2026-12-05 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #441 queue item "later catalog change for lactation periods"; follows #612 Part 2 (063, live) and #437 (connector). Refs #612, #437.
**Status:** **LOCKED by Design for Build.** Every choice here follows an existing Tim lock (see §9), so no new Tim card is needed to start. **No SQL, no migration, no `supabase/` change.**
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`. Build writes those from this brief.
**Base at writing:** `origin/main` `a57f48e7`; prod stamp 64 on every operation; 063 and 064 applied; `RELEASED_SCHEMA_VERSION = 64`, `HELD_SCHEMA_VERSIONS = []`.

## 0. One paragraph

Migration 063 added `public.animal_lactation_periods`, and the app is released at schema 64, but the connector's generated catalog (`src/features/connector/table-catalog.js`, `CATALOG_SCHEMA_VERSION = 62`) was built from migrations 001–062, so `gtho-mcp` does not list, describe, read or write that table. Today the only way the connector sees lactation periods is a one-off bypass in `server/read-rows.js` that the `event_feed_outlook` named read uses. This item regenerates the catalog from 001–063 and sets `CATALOG_SCHEMA_VERSION = 63`, wires the entity module, removes the bypass, and adds small column meanings and one write-preview check so an assistant reads (and later, on Can save, writes) lactation cohorts correctly. Pure code and generated data. The connector stays **Look only**; nothing here enables a write.

## 1. What I checked (read-only, 2026-12-05 6:18 PM ET)

- `CATALOG_SCHEMA_VERSION` appears only in `src/features/connector/table-catalog.js` (generated), `tests/sql/run-connector-share-members-061.mjs` (generator and pin `=== 62`, T1) and `tests/unit/connector/entity-fields.test.js` (a "stays 62" test). V2_INFRASTRUCTURE.md §8.5 and PROJECT_CHANGELOG say it stays 62 because 064 adds no offered table or column.
- The harness generates the catalog from `information_schema` after replaying 001–059, 060, 061 and **only** `apply062`. `isOfferedTable` (table-rules.js) offers every public table with an `operation_id` column plus `operations`, minus `NEVER_OFFERED`. The new table has `operation_id`, so it is offered automatically once the schema the harness replays includes 063.
- 063 adds exactly one table: ten columns `id, operation_id, animal_id, head_count, start_date, end_date, calved_on, notes, created_at, updated_at`; three CHECKs; four member policies; the 060 `connector_gate`; anon write revoke. It changes no existing table. 064 adds columns only to `connector_*` tables (never offered) and policies and functions; it adds nothing offered. So **063 is the only migration since 62 that changes the offered schema.**
- Prod now: `animal_lactation_periods` has 8 policies, including `connector_gate` and the full `connector_look_only_insert/update/delete` trio (063 skipped the trio because it ran before 064, then 064's loop over `pg_tables` created it); 0 rows; 94 public tables; every `operations.schema_version` is 64. So **a Look-only bot is refused at the database on this table already**, independent of the tool layer.
- Stamp gating already exists: `STAGED_TABLES[63] = ['animal_lactation_periods']` hides the table from `offeredTables` / `isOffered` for any farm stamped below 63; `STAGED_COLUMNS[63]` lists its columns as a restore proof. Keep both unchanged.
- Writable rule (`catalog.js isWritableTable`): offered, not `operations`, not `historical_*`. Archivable: has `archived`, `archived_at` or `deleted_at`. The new table has none of them, so it is writable but **not archivable** (no soft delete; the connector has no hard delete).
- The in-app assistant (`src/features/assistant`) does not import `table-catalog.js`; this item does not change it.
- Only `gtho-mcp` bundles `catalog.js`; `gtho-connector-provision` and `gtho-connector-connections` import `provision.js` / `connections.js` and not the catalog (Build re-confirms with the bundle walk it used for #563).

## 2. The bump target

**`CATALOG_SCHEMA_VERSION = 63`**, not 64. The constant names the highest migration that changed the offered schema; 064 changed none (the existing `V2_INFRASTRUCTURE.md` sentence says the same). The generated header changes to "from migrations 001–063".

Offered tables go **61 → 62** (`animal_lactation_periods` added, in alphabetical position after `animal_heat_records`). `writable` goes **58 → 59**. `archivable` stays **16**. Every other table's columns are byte-identical (the harness proves it).

## 3. What gets exposed

All ten columns, none hidden (no `HIDDEN_COLUMNS` entry, no `OWNER_ONLY_COLUMNS` entry). Server-set, never supplied by the model: `id`, `operation_id`, `created_at`, `updated_at` (existing `SERVER_SET_COLUMNS`). The model supplies `animal_id`, `head_count`, `start_date`, `end_date`, `calved_on`, `notes`.

**Column meanings (new, small).** The generic `meaningOf` gives "Start date." and "End date." which would mislead (end is exclusive; null means ongoing). Add a per-table override map in `server/catalog.js` (not in `table-rules.js`, which the PGlite harness also loads) and use it in `describeTable` ahead of the generic text, for this table only:

| Column | Meaning shown by `describe` |
|---|---|
| `animal_id` | The female bulk lot (a lot of ewes, does, cows or heifers counted as a group) this cohort belongs to. |
| `head_count` | Heads in this lactating cohort. Always above zero. The lot's lactating heads on a day are the sum of covering cohorts, capped at the lot's head count. |
| `start_date` | First lactating day of this cohort (inclusive). |
| `end_date` | First dry day (exclusive). Empty means still lactating. Must be after start_date. |
| `calved_on` | Original lambing, kidding or calving date of this cohort. Kept when part of the cohort is weaned. Must be on or before start_date. |
| `notes` | Free text. |

## 4. Read reach (Look only)

After the bump, with no other change, `list_tables`, `describe`, `list` and `get` offer the table to every connection at stamp 63 or higher, Look only included (reads are the Look-only job). `list` and `get` go through the same path as every other table: `readableColumns`, `ENTITY_MODULES`, `operation_id = eq.<pinned operation>` scope, the `MAX_READ_ROWS` cap and the second operation fence.

**Remove the bypass.** In `server/read-rows.js`, delete the special case for `animal_lactation_periods` and its two imports (`lactationPeriod`, `isLactationPeriodsReleased`/`LACTATION_PERIODS_SCHEMA_VERSION` if unused elsewhere in that file). The normal `isOffered(table, stamp)` check now returns `[]` for a farm stamped below 63, which is what the bypass did. **Keep** `loadOutlookLactationPeriods` and the `lactation-periods-not-included` unknown flag in `named-reads.js` for farms stamped below 63 (the contract the existing test asserts). The six named reads, their names and their output shapes do not change.

**Not in this item:** a derived `lactating` field on animal reads (see §10).

## 5. Write reach (Can save is not live; this is what the rules do when it is)

Nothing here turns a write on. Writes stay gated by what is already built, and this item does not touch any gate:

- The connection must be **Can save** (`assertWriteEnabled`; today every connection is Look only, and the Look-only restrictive policies on this table refuse a bot write at the database anyway).
- The farm stamp must be 64 or higher and not above the compiled ceiling (`CONNECTOR_WRITES_SCHEMA_VERSION`, `assertCeiling`).
- Preview first, one-time token, `commit` applies only the stored payload, RLS and the gate on every row; the existing stale-write comparison and confirm-before-save are unchanged.
- Writable by the "every table" lock: `insert` and `update` become available for this table; `archive` returns `not_archivable`; there is no delete tool (Dl=A). To end a cohort the assistant **updates `end_date`**, which is the same row change the app's Dry off and Wean actions make.

**Add one preview check**, following the existing `appendWindowWriteValidation` pattern in `server/writes.js` (a sibling function called from the same place, using `loadRow(db, begin, 'animals', id)` scoped to the pinned operation):

1. **Blocking:** `animal_id` must be an animal on this farm that is a bulk lot and female (`is_bulk = true` and `sex = 'female'`). Otherwise add `{ column: 'animal_id', message: 'Lactation cohorts belong to a female bulk lot.' }`. The 063 SQL cannot check this (063 notes "enforced in the app"); the in-app writer only offers the actions on female bulk lots. This keeps the connector from writing rows the calcs ignore.
2. **Non-blocking warning** (`blocking: false`, as the existing group-overlap warning does): when `head_count` is more than the lot's `bulk_head_count`, say so. Reads already cap the sum at the lot's head count, so this is a heads-up, not a refusal.
3. Entity `create()` / `validate()` / `toSupabaseShape()` already run for this table once `ENTITY_MODULES` has it (§6). `validate()` covers `head_count` integer above 0, `calved_on <= start_date` and `end_date > start_date`, the same rules as the 063 CHECKs. `assertLactationPeriodsWritable` passes at ceiling 64.

Preview tests run against the fake Supabase (no prod). No new write tool, no new RPC, no new policy.

## 6. Files Build changes

| File | Change |
|---|---|
| `src/features/connector/table-catalog.js` | **Regenerate** (do not hand-edit): `CATALOG_SCHEMA_VERSION = 63`, header "001–063", `animal_lactation_periods` added with the ten columns in table order. |
| `src/features/connector/entity-fields.js` | **Regenerate** with `CONNECTOR_ENTITY_FIELDS_WRITE=1` (the entity-fields test builds it from `TABLE_COLUMNS` and `SYNC_REGISTRY`; `animalLactationPeriods` is already registered). |
| `src/features/connector/server/entity-modules.js` | Add `import * as ent_animal_lactation_period from '../../../entities/animal-lactation-period.js'` and `animal_lactation_periods: ent_animal_lactation_period` (alphabetical, after `animal_heat_records`). |
| `src/features/connector/server/read-rows.js` | Remove the lactation special case and its now-unused imports (§4). |
| `src/features/connector/server/catalog.js` | Per-table column meanings (§3) used by `describeTable`. |
| `src/features/connector/server/writes.js` | The lot check (§5). |
| `tests/sql/run-connector-share-members-061.mjs` | See §7. |
| `tests/unit/connector/*` | See §8. |
| `PROJECT_CHANGELOG.md` | One row, ET, stating the bump, 61 → 62 offered, 58 → 59 writable, no SQL, and that `gtho-mcp` needs a redeploy. |

Nothing else. No `supabase/`, no `RELEASED`/`HELD` change, no `schema-release.js` change, no sync-registry change, no backup/restore change.

## 7. The 061 PGlite harness (answer for Build)

`tests/sql/run-connector-share-members-061.mjs` is the generator and the pin for the catalog. T1 clones the 061-state fixture, applies 062, reads `information_schema`, and compares to `table-catalog.js`. Update it like this, and nothing else in it:

1. Read `063_animal_lactation_periods.sql` next to `migration062` and add an `apply063(db)` helper beside `apply062`. In T1, call `apply062` then `apply063` before reading `information_schema`. 063 applies cleanly on the 060/061 fixture: it needs only `is_bot()` and `connector_gate_open()` from 060, and its `connector_can_save()` block is skipped because 064 is not in this fixture (that is the "063 before 064" order the 063 runner already covers).
2. In the generator template (the `CONNECTOR_CATALOG_WRITE=1` branch): header "001–063", `CATALOG_SCHEMA_VERSION = 63`. The two `62` pins become `63`. `assert.equal(offered.length, 62, '61 farm-data tables plus operations (read-only)')`.
3. Add to T1: `animal_lactation_periods` is offered; its ten columns match the migration; the archivable list is unchanged (it does not appear).
4. **C1 stays "93 of 93"** (it clones the 061-state fixture, which does not include 063). Do not touch C1–C4, Q checks or the 060/061 markers.
5. Do not apply 064 in this harness. 064 adds no offered column, and `run-connector-writes-064.mjs` already replays 063 (when present) and 064 together and pins its own counts (`PUBLIC_TABLE_COUNT = 93 + 063`); it asserts no catalog version and needs no change. Build runs both.
6. Regenerate with `CONNECTOR_CATALOG_WRITE=1 PGLITE_MODULE=… node tests/sql/run-connector-share-members-061.mjs`, then re-run without the flag; CI runs it without the flag at PGlite 0.5.15 and fails on any drift. Commit the regenerated file, not the harness output.

`tests/sql/run-animal-lactation-periods-063.mjs` and the 064 runner are unchanged and must stay green.

## 8. Unit tests that change or are added

- `entity-fields.test.js`: the "stays at 62" test becomes "catalog is 63: includes `animal_lactation_periods`, `CATALOG_SCHEMA_VERSION` is 63, `RELEASED_SCHEMA_VERSION` is 64, `HELD_SCHEMA_VERSIONS` is `[]`". The generated-drift test and the "every offered table has an entity module" test need no edit.
- `named-reads.test.js` (~line 185): remove the "not offered" assertion and the special-casing; the loop now covers `animal_lactation_periods` like every other read table. Keep the two outlook tests (empty, and populated through the loader) and their `lactation-periods-not-included` expectations for a stamp below 63.
- `isolation-contract.test.js`: 61 → 62 offered, 58 → 59 writable; the archivable list (16) is unchanged.
- `gtho-mcp.test.js`: `list_tables` returns the table with `writable: true, archivable: false, has_entity_module: true` at stamp 63 and 64; at stamp 62 it is absent; `describe` returns ten columns with the §3 meanings and `id/operation_id/created_at/updated_at` read-only.
- `writes.test.js`: Look-only connection refused before a token (existing behavior) for `insert` on this table; Can save preview of a valid cohort on a female lot shows a token and `defaulted`/`validation` as other tables do; a male lot, a non-bulk animal, an animal from another farm and a missing animal each return a blocking `animal_id` validation; `head_count` above the lot's count is a warning only; `archive` returns `not_archivable`; stamp 62 refuses `table_not_allowed`.

## 9. Acceptance (S1–S6)

| # | Gate | Pass means |
|---|---|---|
| S1 Scope | §6 only. | No `supabase/`, no migration, no `RELEASED`/`HELD`/`schema-release.js`/sync-registry change, no new tool, no change to Can-save gating or to the in-app assistant. |
| S2 Catalog | §2, §7. | `table-catalog.js` is the harness output (not hand-edited); version 63; 62 offered tables; every pre-existing table byte-identical; the harness passes at PGlite 0.5.15 without the write flag. |
| S3 Reads | §4. | Table offered at stamp 63 and 64 and not at 62; bypass gone; `event_feed_outlook` unchanged in output; operation-scoped and capped like other tables. |
| S4 Writes | §5. | The lot check blocks as listed; `archive` refused; Look-only refused; every existing write gate untouched. |
| S5 Tests | §7, §8. | Existing connector tests green after the edits above; 063 and 064 runners green; both Node versions; lint and build. |
| S6 Docs | §11. | Docs block present; changelog row; no prod ids or secrets. |

**Locks this follows:** the "every table" write lock (Tim Q1 B / Q2 A, t1966s7823, which makes every offered non-historical table writable once Can save exists); Q-T1 (the farm record is read-only); Dl=A (archive or soft delete only); #612 Q-B1 A (t2008s8015, dated lactation entries) and Q-B2 A (Dry off button; lactating until weaning). Tim's #612 decisions do not change.

## 10. Out of scope

- **No SQL, ever, for this item.** If Build finds the harness or the table needs a change to 063, stop and tell Design; that would need a Tim card plus a verified backup.
- **Deploy.** Merging changes no prod behavior until `gtho-mcp` is redeployed (the function bundles `src/`). The redeploy is Build's, with `npx -y supabase@2.122.1`, only `gtho-mcp`, after Design's PASS and merge, and only after the #563 Look-only test with Tim finishes. It changes no data, secret, setting or flag. Design asks Orchestrator to confirm that Tim's deploy-token scope covers this redeploy and to raise a Tim card if it does not. Not part of the PR.
- **Can save go-live** (separate Tim card plus a fresh backup, #563).
- **A derived `lactating` field on animal reads** (the #612 brief said #437 PR C would add one through `lactationStatusOn`; PR C did not). Follow-up after this lands; Design files it. Assistants can compute a lot's lactating heads from `list` on this table today.
- **Dated bulk-lot head-count history** (OI-0294), forecasting from expected calving (Q4), and any new named read.
- In-app assistant (`gtho-assistant*`) behavior.

## 11. Docs block (for the code PR body)

Docs link:
- `session_briefs/CATALOG_63_LACTATION_PERIODS_2026-12-05.md` (followed)
- `session_briefs/DRY_LACTATING_STATUS_612_2026-12-04.md` (Part 2, 063)
- `session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md` §4.6 (writable rule and counts)
- V2_INFRASTRUCTURE.md §8.5 (the "stays 62" sentence changes to 63 once this merges; Design updates it in the post-merge docs commit)

Use **Refs #612 and #437** only (no close keyword). Code PRs merge on Design PASS under the standing gate; no Tim merge card.

## 12. Open for Tim

**None required.** Considered and decided by Design: (a) bump to 63 not 64; (b) the assistant may write lactation entries once Can save exists, because Tim's "every table" lock already says every offered table is writable and Can save is its own card, so lactation writes are no exception; default **yes**; (c) a blocking female-bulk-lot check and a head-count warning rather than silent acceptance; (d) no delete or archive. If Tim wants lactation entries kept out of the assistant's reach, the change is one line in `table-rules.js` (`READ_ONLY_TABLES`) plus a test, and does not need SQL.
