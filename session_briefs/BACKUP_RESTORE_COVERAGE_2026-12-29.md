# SESSION_BRIEF — Backup restore coverage fixes

**Generated:** 2026-12-29
**Source:** GTHO Design, from Orchestrator's read-only backup and schema audit
**Status:** Ready for GTHO Build — one small code PR for sections 1 and 2, once a stream slot is free. Section 3 is a separate procedure owned by Design and is not part of that PR.
**Base:** main `f2e5bb6a971362ccb375dfd0bf298a5735c7e4fe` (current canonical main; the backup and migration files are unchanged since the audited `cbd77308`).

## What was decided

- Client-only fix. No migration, no schema change, no production write, no edge-function deploy. Migration 081 stays held: `RELEASED_SCHEMA_VERSION = 80`, `HELD_SCHEMA_VERSIONS = [81]`.
- **Impacts CP-55/CP-56 spec:** the export payload does not change. CP-56 restore starts writing `operations.certification_standards`. No new backup migration rule is needed.
- One branch from main, for example `fix/backup-restore-coverage`. The project allows two parallel streams, so start this when one slot is free.

## Verified findings

1. **Restore drops `operations.certification_standards` — confirmed.** Export already includes the field: `src/data/backup-export.js:24` exports `operations`, and line 155 reads `select('*')`. The restore update at `src/data/backup-import.js:292-304` writes only `name`, `timezone`, `currency`, `unit_system`, `schema_version`, conditional `archived`, and `updated_at`. The row count in `parityCheck` (`backup-import.js:362-394`) still passes.
2. **Other columns.** `operations` has exactly 10 columns: `id`, `name`, `timezone`, `currency`, `archived`, `created_at`, `updated_at` (001:5-13), `unit_system` (013:3-4), `schema_version` (015:3-4), `certification_standards` (076:13-14). Live production matches. Only `id` (the target operation) and `created_at` (the existing operation's creation time) should remain unwritten.
   - The other 24 columns added by 076, the three tables added by 077, the three `farm_settings` columns added by 078, and the `weight_refresh_runs` table added by 079 go through whole-row insert (`backup-import.js:313-339`). 080 adds no table or column. No other drop of this kind was found in 076–080.
   - `assistant_conversations.session_id` is intentionally stripped on export and import (`src/data/onboarding-transcripts.js:26-48`). Leave that as is.
3. **Table coverage test — gap confirmed.** `tests/unit/backup-sync.test.js:10-20` compares export and restore with each other, not with migrations.

## Files

| File | Change |
|---|---|
| `src/data/backup-import.js` | Write `certification_standards`; validate it before any mutation. |
| `tests/unit/backup-restore-operations-fields.test.js` (new) | Round-trip and exact-field tests, using the setup and `tests/unit/historical-backup-double.js` from `tests/unit/backup-restore-hardening-476.test.js`. |
| `tests/unit/backup-migration-coverage.test.js` (new) | Migration-to-export/restore guard and exclusion list. |
| `V2_MIGRATION_PLAN.md` | Narrow updates only: §5.4 list of excluded tables; §5.7 step 6 note naming the operations fields restore writes; optionally point §5.4 at the new test. |
| `session_briefs/BACKUP_RESTORE_COVERAGE_2026-12-29.md` (new) | Copy of this brief. |
| `PROJECT_CHANGELOG.md` | One row for this change. |
| `src/data/release-notes.js` | One What's new line for the merge date: "Restoring a backup now also restores your farm's certification standards." |

Design authorizes Build to make only the doc changes listed here.

**Do not change:** `src/data/backup-export.js`, `src/data/backup-migrations.js`, unit restore helpers, `parityCheck`, `src/data/schema-release.js`, existing table lists, or anything in `supabase/`.

**Stream boundary:** this PR touches none of `src/features/observations/*`, trample calculation or report files, `named-reads.js`, `table-catalog.js`, or `entity-fields.js`. The only shared append-only files are `PROJECT_CHANGELOG.md` and `src/data/release-notes.js`, which the other streams also use. Merge one at a time; if a later restack is needed, merge main in and keep every entry. Do not touch `V2_SCHEMA_DESIGN.md` or `DOCS_MAP.md`. Leave `tests/unit/backup-sync.test.js` unchanged.

## 1. Restore `operations.certification_standards`

PR #476 (`7125b68a`) added a conditional spread for `archived`. Add the same form directly after it (`backup-import.js:300-301`):

```js
// Restore the backup's certification standards when the file carries them.
...(Object.hasOwn(op, 'certification_standards') && op.certification_standards != null
  ? { certification_standards: op.certification_standards }
  : {}),
```

- Write the array exactly as given, with no sorting or normalizing. An empty array is a real value and must clear the current standards.
- If the field is absent or null after forward migration, omit it and keep the current database value. The column is `text[] NOT NULL DEFAULT '{}'` (`076:13-24`).
- **Pre-076 backups:** `importOperationBackup` migrates a copy forward before writing (`backup-import.js:467-472`). `BACKUP_MIGRATIONS[75]` already fills an absent field with `[]` (`src/data/backup-migrations.js:577-586`). Therefore a pre-076 backup restores `[]`. This is the default for a missing column in `V2_MIGRATION_PLAN.md` §5.8 and matches the other certification columns of an old backup, which are already restored to their defaults. If an old file does carry the field, keep its value. Do not change the caller's input object.
- **Validate before mutation:** restore deletes child tables before inserting, and `operations` is updated only afterward (`backup-import.js:556-577`). In `validateBackup`, if an operations row has a non-null, own `certification_standards`, require an array whose entries are each one of `aga`, `nop`, `opt`, matching the database CHECK. Otherwise return `{ valid: false, error: 'Invalid certification standards in backup.' }`. Keep accepting duplicates, as the database does. Guard against non-object rows so this check does not throw.

### Test assertions — `tests/unit/backup-restore-operations-fields.test.js`

Use synthetic IDs only. Seed the target operation and a second operation, and capture every `operations` write.

1. **Round trip.** Seed the target with `certification_standards: ['opt','nop']`. Call `exportOperationBackup`; assert the parsed file's `tables.operations[0].certification_standards` equals `['opt','nop']`. Change the stored value to `['aga']`, restore the file, and assert `result.success === true`, the stored target value equals `['opt','nop']`, and the second operation is unchanged.
2. **Empty array.** Target starts with `['aga','opt']`; backup has `[]`. Assert the update payload has own property `certification_standards` equal to `[]`, and the stored value is `[]`.
3. **Exact written fields.** Restore a full current-version operations row containing all 10 columns plus an unknown extra key `unexpected_field`. Assert exactly one `operations` write, its `operation` is `update`, and its `filters` equal `[['id', OP]]`. Assert:

   ```js
   expect(Object.keys(update.payload).sort()).toEqual([
     'archived', 'certification_standards', 'currency', 'name',
     'schema_version', 'timezone', 'unit_system', 'updated_at',
   ]);
   expect(update.payload).toEqual({
     name: 'Backup Farm',
     timezone: 'America/New_York',
     currency: 'USD',
     unit_system: 'metric',
     schema_version: CURRENT_SCHEMA_VERSION,
     archived: false,
     certification_standards: ['aga', 'nop'],
     updated_at: '2026-12-28T12:00:00Z',
   });
   ```

   Assert the stored `id` and `created_at` remain the target's original values, including when the backup carries a different `created_at`.
4. **Absent or null fields.** For a current-version backup, run three cases: certification absent; certification `null`; certification absent and `archived` absent. In the first two, the payload keys are exactly the six always-written keys plus `archived`. In the third, the payload keys are exactly `['currency','name','schema_version','timezone','unit_system','updated_at']`. Assert `not.toHaveProperty('certification_standards')` and that the stored certification value is unchanged.
5. **Older backup.** With a schema-75 backup that has no certification field, and the target currently at `['opt']`, assert success and stored value `[]`, and assert the caller's input still has no certification field. With a schema-75 backup carrying `['nop']`, assert stored value `['nop']`.
6. **Invalid value.** For each of `'nop'`, `{}`, `[null]`, and `['unknown']`: assert `validateBackup(...).valid === false` with error `Invalid certification standards in backup.`; assert restore returns `success: false`; assert no delete, insert, update, or upsert calls and no `assistant_restore_prepare` call occurred.
7. **Other 076–080 data.** Export and restore one row each of `batches`, `animals`, `animal_treatments`, `event_paddock_windows`, `farm_settings`, `grazing_seasons`, `supplement_logs`, `certification_attachments`, and `weight_refresh_runs`, with non-default values in the columns added by 076 and 078. Change or remove those rows from the double, restore, and assert each restored row deep-equals the exported row. Leave the intentional removal of `assistant_conversations.session_id` to the existing transcript tests.
8. **No unclassified operations column.** Read the migrations and collect the columns of `operations` from its `CREATE TABLE` and later `ALTER TABLE` add, drop, and rename column statements. Assert the result equals the eight written fields above plus `id` and `created_at`:

   ```js
   expect(sorted(operationColumns)).toEqual([
     'archived', 'certification_standards', 'created_at', 'currency', 'id',
     'name', 'schema_version', 'timezone', 'unit_system', 'updated_at',
   ]);
   ```

   Reuse one small test-local parser if helpful; do not put test parsers in `src/`. The eight written names in this assertion must come from a payload captured during an actual restore, so adding a new operations column requires deciding whether restore writes it.

## 2. CI guard for export and restore tables

Add `tests/unit/backup-migration-coverage.test.js`. It is an ordinary unit test, so it runs in `npm run test:unit`, in `/workspace/gtho-test/run-pr.sh`, and in `.github/workflows/deploy.yml`. No workflow change is needed.

### Inventory

Migrations contain 111 `CREATE TABLE` statements, each for a distinct table. `event_observations` was created and dropped (`029:8`), leaving 110. Export (`BACKUP_TABLES`) and restore (`BROWSER_FK_ORDER`) each contain the same 76 tables. The remaining 34 are listed below. Include held migrations: a held table is already listed in the backup lists and skipped by `isTableReleased` until release, so classify it when the migration file lands.

| Excluded tables | Count | Reason |
|---|---:|---|
| `public.operation_members` | 1 | Access control, managed per project; never restored from a backup (§5.4). |
| `public.app_logs` | 1 | Diagnostic logs; unbounded growth (§5.4). |
| `public.release_notes` | 1 | Global published content (§5.4). |
| `public.assistant_session_checkpoints`, `public.assistant_execution_results`, `public.assistant_session_locks`, `public.assistant_billing_policies`, `public.assistant_billing_reservations`, `public.assistant_billing_usage`, `public.assistant_billing_settlements`, `public.assistant_restore_fences` | 8 | Backend-only assistant state (`SERVER_ASSISTANT_TABLES`, `src/features/assistant/schema.js:18-22`). These eight are named in `FK_ORDER` but filtered out of `BROWSER_FK_ORDER`. |
| `connector_private.gate_keys` | 1 | Private connector gate key hashes. |
| `public.connector_connections`, `public.connector_confirm_tokens` | 2 | Bot connections and one-time confirmation tokens. |
| `public.connector_audit_events`, `public.connector_calls`, `public.connector_writes` | 3 | Server-side connector audit, call log, and undo records. |
| `public.connector_gaps`, `public.connector_weekly_summaries`, `public.connector_capture_optins`, `public.connector_capture_optin_log`, `public.connector_reviewers` | 5 | Server-side connector reporting, consent, and reviewer state. Migration `060:53` says these connector tables are not in `BACKUP_TABLES`. |
| `public.onboarding_sessions` | 1 | Private guided-setup session state (§5.4). |
| `public.operation_setup`, `public.operation_setup_items`, `public.operation_setup_cutover` | 3 | Server-side setup lifecycle state (`src/data/schema-release.js:127-129`). |
| `public.onboarding_files`, `public.onboarding_file_mappings` | 2 | Owner-only guided-setup documents and mappings (`067:6`). |
| `public.onboarding_drafts`, `public.onboarding_draft_imports`, `public.onboarding_draft_rows` | 3 | Owner-only guided-setup drafts and import progress (`schema-release.js:145-146`). |
| `public.user_profiles` | 1 | Per-person profile, not farm data (`069:44`). |
| `public.signup_alerts` | 1 | Server-only signup notification state (`070:18`). |
| `public.unit_standards_044` | 1 | `CREATE TEMP TABLE ... ON COMMIT DROP` at `044:9`; exists only during that migration and is not a persistent table. |

Do not change which tables are exported or restored.

### Parser

- Read every `supabase/migrations/*.sql` file in numeric filename order.
- Ignore SQL `--` and block comments. Match case-insensitively across line breaks.
- Recognize `CREATE [UNLOGGED] TABLE`, `CREATE [GLOBAL|LOCAL] TEMP|TEMPORARY TABLE`, optional `IF NOT EXISTS`, optionally quoted names, and optional schema. Unqualified names mean `public`. Ignore views.
- Apply `DROP TABLE [IF EXISTS]` (including comma-separated names and `CASCADE`/`RESTRICT`), and `ALTER TABLE ... RENAME TO` / `SET SCHEMA`, in migration order.
- If a table-creation statement cannot be parsed, or a dynamic `CREATE TABLE` uses a format placeholder, fail with the migration filename rather than silently skipping it. No dynamic table creation exists today.

### Test assertions

Use an explicit object `BACKUP_EXCLUSIONS`: each schema-qualified name above maps to a nonempty reason. No wildcard or prefix exclusions.

Let `M` = parsed migration tables after drops, as schema-qualified names; `E` = `Object.keys(BACKUP_TABLES)`; `R` = `BROWSER_FK_ORDER`; `X` = `Object.keys(BACKUP_EXCLUSIONS)`. Map backup names to `public.<name>` before comparing with `M`. Define pure helpers so the same checks run on the repository and on synthetic fixtures.

1. `expect(sorted(E)).toEqual(sorted(R))`; `expect(sorted(getBackupTableNames())).toEqual(sorted(E))`. Assert no duplicates in `E`, `R`, or `FK_ORDER`.
2. `expect(diff(M, union(pub(E), X))).toEqual([])`, with a failure message naming each table and saying to add it to both backup lists or to `BACKUP_EXCLUSIONS` with a reason.
3. `expect(diff(M, union(pub(R), X))).toEqual([])`.
4. `expect(diff(pub(E), M)).toEqual([])` and `expect(diff(pub(R), M)).toEqual([])` — no backup entry for a nonexistent table.
5. `expect(intersection(pub(E), X)).toEqual([])` and `expect(intersection(pub(R), X)).toEqual([])`.
6. `expect(diff(X, M)).toEqual([])` — stale exclusions fail.
7. For every exclusion, `expect(typeof reason).toBe('string')` and `expect(reason.trim().length).toBeGreaterThan(0)`.
8. `expect(sorted(FK_ORDER.filter(t => !R.includes(t)))).toEqual(sorted([...SERVER_ASSISTANT_TABLES]))`. Any other entry in raw `FK_ORDER` must also exist in `M`.
9. Parser fixture: a multiline `create table if not exists public."one" (...)`, a private-schema table, a temporary table, a commented-out `CREATE TABLE`, a dropped table, and a renamed table produce exactly the expected surviving qualified names. A dropped pair in one `DROP TABLE` statement removes both.
10. Failure fixtures: appending synthetic SQL `CREATE TABLE public.unclassified_fixture (id uuid);` makes the coverage check report `public.unclassified_fixture`. Removing one included table from a copied export list reports that table as missing. Adding an existing included table to a copied exclusion list reports an overlap.

Do not pin the total table count to 76 or 110, so a correctly classified new table needs no unrelated test edit.

## Verification

- Run on Orchestrator's box: the two new tests plus `tests/unit/backup-restore-hardening-476.test.js`, `tests/unit/backup-sync.test.js`, `tests/unit/backup-import.test.js`, `tests/unit/backup-roundtrip.test.js`, and `tests/unit/onboarding-transcripts-backup-065.test.js`, then the normal Build gates and full suite.
- Confirm the round-trip test fails before the restore fix and passes after it.
- No UI changes; no screenshots needed. This change is not time-zone-sensitive.

## Constraints and traps to avoid

- Do not spread the whole backup operations row into the update. Keep the explicit allowlist.
- Do not treat `[]` as missing.
- Preserve `archived`, ownership checks, restore fences, safety backups, and transcript exclusions.
- The broader stale documentation (V2_SCHEMA_DESIGN 076–079, V2_MIGRATION_PLAN §5.3 and §5.3a, PROJECT_STATUS schema table) goes into Design's next combined docs tip, together with correcting the storage claim in `session_briefs/CERTIFICATION_STANDARDS_PR2B_2026-12-26.md:511`.

## Pinned contracts and library surfaces

- `operations.certification_standards`: JSON array of `aga`, `nop`, `opt`; database `text[] NOT NULL DEFAULT '{}'`.
- `src/data/backup-import.js`: `importOperationBackup`, `validateBackup`, `FK_ORDER`, `BROWSER_FK_ORDER`.
- `src/data/backup-export.js`: `exportOperationBackup`, `BACKUP_TABLES`, `getBackupTableNames`.
- `src/features/assistant/schema.js`: `SERVER_ASSISTANT_TABLES`.
- `tests/unit/historical-backup-double.js`: `makeBackupClient(db)`; calls record `table`, `operation`, `filters`, and `payload`.

## In-scope decisions Build would otherwise invent

- (none)

## 3. Separate scope — storage objects in the pre-apply production backup (Design only)

**Owner:** GTHO Design. **Not part of the code PR.** Implement and verify this procedure before farmers upload certification files, and use it for the next pre-apply backup, including pre-081.

### Current state and evidence

- `session_briefs/CERTIFICATION_STANDARDS_PR2B_2026-12-26.md:511` says certification file bytes "are covered by the storage step of the verified prod backup." That is incorrect.
- The pre-077/078, pre-079, and pre-080 `README.md` files all say "Public schema only." The scripts use `scripts/q.sh` to send SELECT queries through the Supabase Management API `database/query` endpoint. `scripts/tables.sql` lists only ordinary tables in `public`; `dump-tables.py` reads each table separately; `extract.py` writes `data_json/`; `gen_sql.py` builds SQL; `restore-test.mjs` restores into local PGlite; a recount and `SHA256SUMS` finish the backup.
- One small correction to the audit: `scripts/schema-catalog.sql` does save bucket definitions and storage policies into `schema-catalog.json` (`buckets`, `storage_policies`). None of the three folders contains storage object bytes or an object inventory.
- Certification attachments use one private bucket, **`certification-attachments`** (`supabase/migrations/077_certification_seasons_supplements_attachments.sql:331-339`). Path: `<operation_id>/<attachment_id>/<file_name>` (`077:112-114`). Maximum 10 MiB per file; PDF, JPEG, PNG, WebP, HEIC, HEIF. Users cannot update or delete these objects (`077:355`). Files remain after archiving. The client uploads the object first and then adds the metadata row (`src/features/cert/attachments-section.js:444-468`), so some objects may have no metadata row.
- A read-only production listing on December 29, 2026 found: `certification-attachments`, 0 objects and 0 metadata rows; `onboarding-documents`, 0 objects; `assistant-testing-audio`, 7 objects (14,094,087 bytes); `gtho-onboarding-driver`, 17 objects (429,536 bytes). All four buckets are private. The driver bucket was created outside migrations.

### Procedure

1. **Take the existing database backup**, without changing any existing completed backup folder. Copy the previous scripts into the new folder. Add Design-owned `scripts/storage-backup.py`. Use `umask 077`: directories 0700, files 0600. The backup contains private farm documents.
2. **Inventory with the Management API.** Through `scripts/q.sh`, run SELECT-only queries against project `sxkmultsfsmfcijvsauf`:
   - `SELECT id, name, public, file_size_limit, allowed_mime_types FROM storage.buckets ORDER BY id;`
   - `SELECT bucket_id, id, name, created_at, updated_at, metadata FROM storage.objects WHERE bucket_id = 'certification-attachments' ORDER BY name LIMIT 500 OFFSET <n>;` Repeat until a page returns fewer than 500 rows. Also record object counts for every other bucket.
   - Save bucket definitions and the storage policies already captured by `schema-catalog.sql`. If an unknown bucket appears, mark the backup unverified until Design classifies that bucket.
3. **Cross-check the Storage API listing.** HTTP calls to Management API use bearer `SUPABASE_ACCESS_TOKEN`. Private file bytes need a project storage credential, which the Management API token is not. When objects exist, obtain the existing `service_role` or secret key in memory through the Management API's `GET /v1/projects/sxkmultsfsmfcijvsauf/api-keys` (with `reveal=true` if needed), or use an already approved injected secret. Never print or save the key, pass it as a command-line argument, or create a new key. Use `apikey` and, for a legacy JWT key, `Authorization: Bearer` headers as required by Supabase.
   - Call `POST https://sxkmultsfsmfcijvsauf.supabase.co/storage/v1/object/list/certification-attachments` with JSON `{"prefix":"","limit":100,"offset":0,"sortBy":{"column":"name","order":"asc"}}`. Page through results and recurse into entries whose `id` is null, because those are folders.
   - Require the API listing and the SQL inventory to contain exactly the same object names.
4. **Download every object**, including archived attachments and objects without a metadata row. Use `GET https://sxkmultsfsmfcijvsauf.supabase.co/storage/v1/object/authenticated/certification-attachments/<encoded path>`, encoding each path segment separately. Save locally as `storage/objects/<sha256-of-bucket-and-path>` or preserve the original relative path only after rejecting absolute paths, empty segments, `.`, and `..` segments. Write to a temporary file and rename after success. Retry transient failures up to 3 times. Do not use public URLs or store signed URLs.
5. **Write `storage/manifest.json`**: backup ID, project ref, start and end times with zone, bucket definitions and storage policies, status, object count, total bytes, and one entry per object containing `bucket`, original object `name`, storage object `id`, `local_path`, `byte_size`, `mime_type`, `created_at`, `updated_at`, `sha256`, and whether a certification metadata row references it. Also record `missing_objects` and `unreferenced_objects`. An empty bucket still produces a verified manifest with `objects: []`, so an empty bucket is distinguishable from a skipped step.
6. **Verify.**
   - Each downloaded file's size equals the storage metadata size. Re-read every local file and recompute SHA-256.
   - Every row in the same backup's `data_json/certification_attachments.json`, including archived rows, must have a saved object at its `storage_path`; its `byte_size` and `mime_type` must match. Any missing object or size/type mismatch makes the backup **unverified** and stops the apply.
   - Objects without metadata rows are saved and reported as warnings; do not delete them.
   - Repeat the inventory after downloading. The database backup itself consists of separate reads, not one atomic snapshot. If objects or attachment rows changed between the database capture and the end of storage capture, retake the affected capture or the whole backup once, then stop and report if it is still changing. A metadata row written while the backup runs must not point to an uncaptured file.
7. **Seal.** Add a summary to top-level `MANIFEST.json`: storage status, counts, bytes, and SHA-256 of `storage/manifest.json`. Update README to describe the storage contents. Generate `SHA256SUMS` last, covering storage objects and both manifests, and run `sha256sum -c SHA256SUMS`. Recheck storage inventory immediately before applying the migration, alongside the existing precheck.
8. **Dry run before enabling.** Run the new script locally against mocked responses for empty, multiple-page, nested-folder, archived, orphaned, missing, interrupted-download, and unsafe-path cases. Then run it as part of the next authorized read-only pre-apply backup.

### Restore note

Record this note beside the manifest as `storage/RESTORE.md`:

- In-app JSON restore restores attachment metadata only. In the same project, existing objects remain and reopened rows use them.
- A production recovery needs Tim's approval card through Orchestrator. First verify `SHA256SUMS` and every manifest SHA-256 locally.
- Recreate the private bucket through the Storage API if it is missing, using the saved size limit and MIME types, and reapply saved storage policies through the corresponding migrations. Never make the bucket public.
- Upload each missing object to its **original bucket and original path** with its saved content type: `POST https://<project>.supabase.co/storage/v1/object/<bucket>/<encoded path>`, `x-upsert: false`. Do not insert directly into `storage.objects`.
- If the target object already exists, download and compare its SHA-256. Skip identical files. If the hash differs, stop; do not overwrite it without separate approval.
- Restore files before or together with the metadata rows that reference them. Afterward, download each restored object and verify its SHA-256, then check that every certification attachment row has its file. Do not delete newer objects.
- For a routine local restore test, copy the saved files into a separate temporary directory and verify hashes and metadata links there. This drill does not write to production.

### Other buckets, retention, and offsite copy

- First version requires `certification-attachments`. Record counts for the other buckets.
- `onboarding-documents` holds owner-only farm documents (067) and should be added to the same copy if Design extends the procedure. It has deletion and `delete_after` fields, so a restore must not bring back documents the owner deleted without checking.
- `assistant-testing-audio` is consent-based voice audio. Leave its bytes out of the initial procedure so backups do not extend retention of recordings; flag it as a known uncovered bucket.
- `gtho-onboarding-driver` contains published setup prompts. It can be republished from the repo with `publish-onboarding-driver.mjs`; recording its count is sufficient initially.
- Keep storage files for the same lifetime as the pre-apply backup folder that contains them. Do not add automatic deletion. Certification records have a five-year retention requirement (`076:283`), which applies to live certification records; pre-apply snapshots are only point-in-time copies.
- Cost is small at current volume: $6.95/TB at the recorded Backblaze B2 rate is about $0.007 per GB per month before deduplication. The box itself is not a verified offsite copy. I found no evidence that `/workspace/gtho-backups` is included in prime's Backblaze B2 restic backups.
- **Tim decision, only for offsite copies:** whether to copy certification files offsite using the existing encrypted backup and its retention (7 nightly, 4 weekly, 12 monthly), or keep them only with the box backups. This does not block the code PR or the local storage step.

## Explicitly deferred

- Offsite copying of certification files: pending Tim's decision on destination and retention.
- Copying bytes from the other three buckets: outside the requested certification scope.
- Changing the in-app JSON format to include file bytes: the JSON backup remains metadata-only.
- Broader stale schema documentation: next combined Design docs tip.

## Docs

PR body:

```md
## Docs
- session_briefs/BACKUP_RESTORE_COVERAGE_2026-12-29.md — restores operations.certification_standards and adds the migration-to-backup table guard; V2_MIGRATION_PLAN.md §5.4 and §5.7.
```

## References

- `src/data/backup-import.js`, `src/data/backup-export.js`, `src/data/backup-migrations.js`
- PR #476, commit `7125b68a`
- `V2_MIGRATION_PLAN.md` §5.4, §5.7, §5.8
- `session_briefs/CERTIFICATION_STANDARDS_PR2B_2026-12-26.md` §3.4
