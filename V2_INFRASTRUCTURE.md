# GTHO v2 — Infrastructure Specification

**Status:** APPROVED
**Source:** Prior ARCHITECTURE.md §9, §10, §12, §13, §16, §17, §22, §23
**Purpose:** Define the plumbing — units, i18n, logging, security, testing, CI, PWA. Claude Code follows these specs for all infrastructure work.

---

## 1. Unit System

### 1.1 Hard Rule: Metric Internal

All values stored in metric units. No exceptions. The display layer converts based on user preference.

| Measurement | Internal Unit | Display (Imperial) | Conversion Factor |
|-------------|--------------|-------------------|-------------------|
| Weight | kg | lbs | × 2.20462 |
| Area | hectares | acres | × 2.47105 |
| Length/Height | cm | inches | × 0.393701 |
| Temperature | °C | °F | (°C × 9/5) + 32 |
| Volume | liters | gallons | × 0.264172 |
| Yield rate | kg/ha | lbs/acre | × 0.892179 |

### 1.2 units.js Module

```js
// src/utils/units.js
export function convert(value, from, to) { ... }
export function display(value, measureType, decimals) { ... }
```

- `convert()` handles bidirectional conversion with named keys
- `display()` reads the operation's `unit_system` from the store and formats with the correct unit label
- All conversion logic in one file — feature code never does unit math

### 1.3 Unit System Storage (A44)

`operations.unit_system` (text, `'metric'` or `'imperial'`, default `'imperial'`) is the single source of truth for display units across the whole operation. Rationale: same as currency (A20) — a user doesn't think in acres at one farm and hectares at another. The toggle sets one value that applies to every farm in the operation.

- Set once during onboarding; editable from Settings
- Read via `store.getOperation().unitSystem`
- `units.display()` consults this value on every call — no caching outside the store
- Storage remains metric (§1.1) — this column only controls the display layer

### 1.4 Unit Families

`convert()` and `unitLabel()` are organized by **unit family** — a named measurement type that bundles a stored metric unit, an imperial display unit, and the bidirectional conversion factor. Feature code passes `measureType` strings (e.g. `'length'`, `'weight'`, `'area'`) to the converter, never raw factors. As built, the family table and `convert()` live in `src/utils/units-core.js`; `src/utils/units.js` re-exports the same API and wires the default unit system to the farm's `operations.unit_system`.

| Family | Stored unit (metric) | Imperial display | Conversion factor (metric → imperial) |
|---|---|---|---|
| `weight` | kg | lbs | × 2.20462 |
| `area` | hectares (ha) | acres | × 2.47105 |
| `length` | cm | inches (in) | × 0.393701 |
| `temperature` | °C | °F | `(°C × 9/5) + 32` |
| `volume` | liters | gallons | × 0.264172 |
| `yieldRate` | kg/ha | lbs/acre | × 0.892179 |
| `dmYieldDensity` | kg/cm/ha | lbs/in/ac | reuse `DM_LBS_IN_AC_TO_KG_CM_HA` (one constant; see below) |
| `pricePerWeight` | $/kg | $/lb | × 1 / 2.20462 (OI-0278) |
| `nutrientPerDm` | kg/t DM | lb/ton DM | × 2.0 (OI-0278 Fa) |
| `milkDensity` | kg/L | lb/gal | × 8.345404 (#449; 1.0305073 kg/L displays as 8.60 lb/gal) |

**`dmYieldDensity` — added 2026-05-04 for SP-13 Forage Types (V2_UX_FLOWS.md §20.8).** Stored as `kg of dry matter per cm of pasture height per hectare`; displayed as `lbs of DM per inch per acre` for imperial users. The canonical forward factor `DM_LBS_IN_AC_TO_KG_CM_HA` lives in `src/utils/units-core.js` (re-exported by `src/utils/units.js`). `src/data/v1-migration.js` must import that same constant rather than redefine it. The reverse factor for display is `1 / DM_LBS_IN_AC_TO_KG_CM_HA`.

**Round-trip contract:** entering `300` (imperial) for a forage type's DM yield must store the exact numeric value the v1 migration would produce for `dmLbsPerInchPerAcre = 300`, and re-rendering the field must display `300` again at precision 0. The same round-trip holds for any new family — `convert(toStore(toDisplay(x)))` and `convert(toDisplay(toStore(x)))` must both return `x` to the field's display precision. This is a required test case in `tests/unit/units.test.js` for every family.

**Adding a new family.** When a new measurement type lands in the schema:
1. Pick metric storage (per §1.1's hard rule).
2. Decide the imperial display unit and label (`unitLabel('familyName', 'imperial')`).
3. Add the family to `convert()` and `unitLabel()` in `src/utils/units-core.js` (re-exported by `src/utils/units.js`) — one block per family, with a single conversion constant.
4. Add a row to the table above with stored unit, imperial display, and the constant.
5. Round-trip test in `tests/unit/units.test.js`.
6. Wire it into the unit-aware descriptor pattern (`src/features/settings/unit-descriptor.js`) so any input field using the descriptor automatically converts on render and on save without per-feature math.

The descriptor pattern (`{ measureType, unitLabelKey, … }`) is the canonical entry point for unit-aware form fields — Farm Settings, Forage Types, and any future settings card share it. Per V2_UX_FLOWS.md §20.8 (Forage Types), do not duplicate conversion logic in feature code; reuse the descriptor.

---

## 2. Internationalization (i18n)

### 2.1 Module

```js
// src/i18n/i18n.js
export function loadLocale(code) { ... }     // Fetch and set active locale
export function t(key, replacements) { ... } // Translate with interpolation
```

- Nested key access: `t('event.status.active')` → "Active"
- Interpolation: `t('event.daysOn', { days: 14 })` → "14 days on pasture"
- Fallback: missing key returns the key itself (visible in UI, easy to spot)
- **No hardcoded English in feature code.** Everything uses `t()`.

### 2.2 Locale File Structure

```json
// src/i18n/locales/en.json
{
  "app": { "name": "Get The Hay Out", "version": "v2" },
  "nav": { "dashboard": "Dashboard", "events": "Events", ... },
  "event": { "status": { "active": "Active", "closed": "Closed" }, ... },
  "location": { "type": { "confinement": "Confinement", "land": "Land" }, ... },
  "action": { "save": "Save", "cancel": "Cancel", "delete": "Delete", ... },
  "unit": { "kg": "kg", "lbs": "lbs", "ha": "ha", "acres": "acres", ... }
}
```

---

## 3. Error Logging

### 3.1 Architecture Decision: Logger Owns Its Persistence

The logger (`src/utils/logger.js`) bypasses the Store (A9) and SyncAdapter (A10). This is an intentional exception to the single-data-access-point rule:

1. Sync errors can't report through the sync queue (circular dependency — if the queue is broken, you can't log that it's broken)
2. Logs must capture even when offline
3. The log flusher monitors sync independently

The logger maintains its own persistence path (direct Supabase write + localStorage fallback) precisely because it needs to work when the normal persistence path is failing. See §3.4 for the bootstrap problem this solves.

### 3.2 Logger Module

```js
// src/utils/logger.js
export const logger = {
  info(category, message, context) { ... },
  warn(category, message, context) { ... },
  error(category, message, context) { ... },
};
```

**Rule:** Feature code never uses `console.error`. Use `logger.error(category, message, context)`. `console.*` only in logger.js itself and test files.

### 3.3 app_logs Table

Aligned with schema D11.1. Direct-write to Supabase — bypasses sync queue (A24).

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | PK |
| user_id | uuid | Nullable. auth.users FK. Nullable because user might not be signed in when error occurs. |
| operation_id | uuid | Nullable. No FK constraint. Best-effort — populated when known, null during login/onboarding errors. |
| session_id | text | Nullable. Browser session identifier for grouping related log entries. |
| level | text | NOT NULL, DEFAULT 'error'. Values: 'error', 'warn', 'info'. |
| source | text | NOT NULL. What part of the app generated the log, e.g. 'supabase-load', 'sync-queue', 'render'. |
| message | text | NOT NULL. Human-readable description, truncated to reasonable length in app code. |
| stack | text | Nullable. Stack trace if available. |
| context | jsonb | Nullable. Structured metadata — shape varies by log type. Dead letters include: table, record_id, original_record, error, retry_count, first_attempt_at, last_attempt_at, dead_lettered_at (see §3.5 for full spec). Regular errors may include screen, function name, related record IDs, sync queue state. |
| app_version | text | Nullable. Build stamp at time of error. |
| created_at | timestamptz | NOT NULL, DEFAULT now() |

- **RLS by user_id** (not operation_id — logs are diagnostic data scoped to the user who generated them, not to a farm operation)
- Auto-delete logs > 90 days (Supabase cron or edge function)
- Logs are write-once — no updated_at column

### 3.4 Sync Error Bootstrap Problem

The SyncAdapter (A10) handles offline queuing and retry with exponential backoff. But sync errors themselves can't use the sync queue — that's the circular dependency from §3.1. Solution: direct-write fallback.

1. Try direct Supabase insert for the log
2. If offline: store in separate `_log_buffer` localStorage key
3. Log flusher checks `_log_buffer` independently of main sync queue

### 3.5 Dead Letter Logging

Part of the SyncAdapter's (A10) retry lifecycle. Ordinary failed writes dead-letter after 5 failed sends; 0-row updates dead-letter immediately. Auth failures wait, never dead-letter. As-built PR #82 (`d22e004`) uploads only content-limited log context, not the local recovery payload:

**OI-0230 PR 1 (as-built, PR #82, `d22e004`):** the uploaded line is `logger.error('sync', 'Dead letter', { table, reason, retryCount, error })`. It **no longer carries the row id or the record** (the old `record_id` / `original_record` fields are dropped; a privacy gain, since notes no longer leave the device in logs). Recovery data stays on the device: each `_dead_letter_queue` entry keeps `id`, `table`, `record`, `origin_at`, `error`, `retry_count`, the three timestamps, and new `operation`, `reason` and (insert-only `operations` rows) `shape`; replayed 0-row work carries `update_only`. Reason codes: `zero_rows` (an update that changed 0 rows with a valid session; replays only as an update). Auth failures are never dead-lettered. Retry, auto-drain and Resync read only the device queue; nothing reads `app_logs` dead-letter context. Planned (OI-0230 slice E, not built): reasons `stale_write` and `clock_ahead` for the server guard (`session_briefs/SYNC_SERVER_GUARDS_2026-11-18.md`).

Dead letters are stored on the device in `_dead_letter_queue` (localStorage). The `logger.error` line for each one sits in the device's 200-entry log buffer until `src/data/log-flush.js` uploads it (on tab hide, page close and after a successful pull), so a device that can't reach Supabase usually can't report its dead letters either (OI-0230 F8). The Settings "Resync to server" button no longer walks the full store: it compares only unconfirmed candidates, including dead letters, and sends the eligible fresh plan after confirmation (V2_APP_ARCHITECTURE.md §5.2). Dead-letter behaviour is tested in `tests/unit/sync-dead-letter.test.js` and `sync-row-ordering.test.js` (V2_APP_ARCHITECTURE.md §5.4).

**Dead letters must not be silent (OI-0184, built 2026-06-23 in `819b329`).** A dead letter is a write that never reached Supabase — the most dangerous state in an offline-first app, because the local view still shows the change as saved. Before OI-0184, `getDeadLetters()` / `retryDeadLetters()` had no consumers. Since `819b329`, every `flush()` auto-drains each letter up to 3 times (`MAX_AUTO_DRAIN`), the header indicator shows red "Sync failed · N pending" from `getSyncHealth()`, and tapping it runs `retryDeadLetters()` then `flush()` (`src/ui/header.js:334-364`). The two contracts:

- **Auto-retry on reconnect.** On every valid-session flush (boot, `online`, `visibilitychange→visible`, prompt post-save flush or auth resume), the dead-letter queue is drained back through the push path (bounded) before the adapter declares idle. A transient-failure record heals itself on the next good connection with no user action. The red-indicator tap is the manual fallback.
- **OI-0230 PR 1 (as-built, PR #82, `d22e004`).** An update that matches 0 rows with a valid session is dead-lettered at once with a `zero_rows` reason (never counted as sent) and replays only as an `update`; a write that fails for lack of a session or an expired JWT stays queued and is never dead-lettered for that reason. Resync sends the dead letters as part of "this device's unconfirmed work", newer-only, behind a confirm sheet (V2_APP_ARCHITECTURE.md §5.2).
- **Surfaced, not green-masked.** The dead-letter count feeds the §9 sync indicator (`sync-failed`, red) and `getSyncHealth()` must never report green/idle while the dead-letter or pending queue is non-empty — a single later success cannot repaint green over a real backlog.

### 3.6 Log Viewer

**As built:** there is no log viewer in Settings. The error-log viewer is a **developer-only** screen at `#/dev/logs` (`src/features/dev-mode/logs.js`, behind `requireDev`, `src/main.js:393`). It reads `app_logs` from Supabase with severity, source, operation, date-range and text filters, "Load more" paging and CSV export. It shows only what has already reached the server (§3.5), not this device's queue or dead letters.

**Planned (OI-0230 slice G, later PR):** a **sync problems sheet** listing each queued and dead-lettered write on this device (table, record label, error, age) with Retry and Export. There is no logout block (declined by Tim, 2026-11-18).

---

## 4. In-App Feedback System

### 4.1 Submission Context Auto-Capture

Every submission auto-captures context via the `screen` and `version` columns plus recent logger output:
- `screen`: hash-to-screen mapped context (auto-populated), not a reconstructed raw route
- `version`: app build stamp (auto-populated)
- `area`: app area/domain the submission relates to (user-selected or inferred)
- Recent errors from logger (last 5, included in the submission for developer review)
- Sync status and queue length come from `getSyncHealth()` (V2_APP_ARCHITECTURE.md §5.1); they are not shown in a log viewer today (§3.6)

### 4.2 submissions Table

**OI-0195 adoption (2026-11-08; implemented on Forgejo main as PR #38 on 2026-11-09, not live).** New shared-interview items go to this existing Feedback store (`submissions`), additively normalized as specified in `V2_SCHEMA_DESIGN.md` §11.2a. Capture the first note, build stamp and context before AI interpretation; require the normal Feedback/Get Help sheet populated for review and confirmation before filing (stored review card = evidence only). `version` remains the app build stamp, not `contractVersion`. Keep feedback/support purpose distinct from bug/request classification, and support urgency distinct from severity. Historical IDs/history remain; add missing fields with explicit unknowns now and ask only on reopening, without inventing classification or filing consent. How-to-only Get help stays in the same assistant with a matching doc link and no product filing. Feedback counts as handed off once the server has the `submissions` row (P10, 2026-11-09); filing destination comes from feedback-module `routeDestination`. The table below is the pre-adoption field inventory, not applied adoption DDL.

Aligned with schema D11.2. Thread field is JSONB — an intentional exception to normalization principle #6 for append-only conversation data (A25).

| Column | Type | Notes |
|--------|------|-------|
| id | uuid | PK |
| operation_id | uuid | NOT NULL, FK → operations. RLS scoping. |
| submitter_id | uuid | Nullable. auth.users FK. Who submitted it. |
| app | text | NOT NULL, DEFAULT 'gthy'. Which app (future-proofs for multi-app). |
| type | text | NOT NULL. 'feedback' or 'support'. |
| category | text | Nullable. Values: roadblock, bug, ux, feature, calc, idea, question. |
| area | text | Nullable. App area/domain the submission relates to. |
| screen | text | Nullable. Which screen the user was on (auto-captured). |
| priority | text | NOT NULL, DEFAULT 'normal'. Values: normal, high, critical (support only). |
| status | text | NOT NULL, DEFAULT 'open'. Values: open, resolved, closed. |
| note | text | Nullable. User's initial description. |
| version | text | Nullable. App version at time of submission. |
| thread | jsonb | DEFAULT '[]'. Append-only conversation log: [{role, text, ts, author}]. JSONB exception (A25). |
| dev_response | text | Nullable. Developer's response text. |
| dev_response_ts | timestamptz | Nullable. When dev responded. |
| first_response_at | timestamptz | Nullable. SLA tracking — when first response was given. |
| resolved_in_version | text | Nullable. Which version resolved the issue. |
| resolution_note | text | Nullable. How it was resolved. |
| oi_number | text | Nullable. Links to OPEN_ITEMS tracking number. |
| linked_to | uuid | Nullable. FK to another submission (regression/duplicate linking). |
| created_at | timestamptz | NOT NULL, DEFAULT now() |
| updated_at | timestamptz | NOT NULL, DEFAULT now() |

Queued offline, synced on reconnect (unlike app_logs, submissions go through the normal SyncAdapter).

---

## 5. Security — Supabase RLS

### 5.1 Row-Level Security

Every user-data table has RLS enabled. Three patterns:

**Current state and planned tightening (verified on prod 2026-11-18, SELECT only):** the `WITH CHECK (true)` INSERT pattern below is live on 49 tables for role `public` (anon included), `anon` holds INSERT/UPDATE/DELETE grants on 53 tables, and `operation_members` lets a signed-in user insert their own membership in any operation. **OI-0233** replaces this with member-scoped `WITH CHECK`, a bootstrap-only `operation_members` insert (that part moved to #536 / migration 056, which also allows owner/admin invites), and no `anon` writes: `session_briefs/SYNC_SERVER_GUARDS_2026-11-18.md` Part I. The 044/045 tables already use the scoped form. **Update 2026-12-02 (docs only, #388):** 056 (`operation_members`) is applied; the rest of OI-0233 is migration **057** (counts now 83 tables, 49 open INSERT policies, 59 anon-writable; INSERT checks `is_operation_member(operation_id)`; claim RPCs hardened; the leftover `_bak_t1171_alfalfa_20261122` dropped; locks in `SYNC_SERVER_GUARDS_2026-11-18.md` I.7). 057 was applied on prod Dec 2, 2026, 5:46:23 PM ET (ledger `20261202224623 insert_rls_anon_revoke`) and 059 (`archive/session_briefs/INDEXES_487_2026-12-02.md`) was applied Dec 2, 2026, 6:37:47 PM ET (ledger `20261202233747 additive_indexes`). Both are released. The Nov 18 open-INSERT description above is historical. Each apply still needs Tim's explicit yes at apply time. **Order locked (Tim, 2026-11-18 ~3:56 PM ET, via Orchestrator, Q6): OI-0233 first, then OI-0226 PR C stale-save guard.** Each migration apply requires Tim's explicit yes plus a verified backup; the locks are not apply approval. PR C's clock rule (Q5): reject strictly more than 10 minutes ahead, no server restamp. Proposed new notice copy and its Settings placement are in server-guards E.3.3, not as-built PR #82 UI. CP-56 keeps original backup `updated_at` (Q4); the authorized restore exception remains a Design gate before PR C apply (E.4). K1 deleted-create protection also remains to be specified for PR C; update-only stale triggers cannot close it alone.

**Pattern A — operation-scoped tables (granular policies)**

Most tables: events, animals, locations, batches, farms, farm_settings, animal_classes, forage_types, treatment_categories, input_product_categories, etc. Access is based on membership, not ownership. This ensures non-owner team members (farm managers, vets, hired hands) can see and work with operation data.

**Important: Do not use `FOR ALL` policies.** The sync adapter uses Supabase `.upsert()`, which requires both INSERT and UPDATE policies to pass. A `FOR ALL` policy applies its `USING` clause as the `WITH CHECK` for INSERT, which fails during onboarding because the `operation_members` row doesn't exist yet (chicken-and-egg). Use granular per-command policies instead.

```sql
-- INSERT: any authenticated user can create records
-- (the operation_id FK ensures they can only insert into valid operations)
CREATE POLICY "[table]_insert" ON [table_name] FOR INSERT
  WITH CHECK (true);

-- SELECT: members see their operation's data
CREATE POLICY "[table]_select" ON [table_name] FOR SELECT
  USING (operation_id IN (
    SELECT operation_id FROM operation_members WHERE user_id = auth.uid()
  ));

-- UPDATE: members can update their operation's data
CREATE POLICY "[table]_update" ON [table_name] FOR UPDATE
  USING (operation_id IN (
    SELECT operation_id FROM operation_members WHERE user_id = auth.uid()
  ));

-- DELETE: members can delete their operation's data
CREATE POLICY "[table]_delete" ON [table_name] FOR DELETE
  USING (operation_id IN (
    SELECT operation_id FROM operation_members WHERE user_id = auth.uid()
  ));
```

**Pattern B — operation_members (bootstrap-safe)**

> **Historical (prod = `020`, before 056):** all four policies were `user_id = auth.uid()`, so owners couldn't invite, see or manage other members (bug t1832u). **#536 / migration `056_operation_members_owner_admin_rls.sql` was applied on prod Dec 2, 2026 and is released** (LOCKED Tim t1834s7287). It added `SECURITY DEFINER` helpers `is_operation_member`, `is_operation_admin`, `is_operation_owner`, `operation_has_members` and `operation_member_row_exists`; the policies `TO authenticated` (SELECT for members; INSERT for owner/admin pending invites, the bootstrap owner row and the upsert of an existing row; UPDATE for owner/admin or own row; scoped DELETE); and the trigger `operation_members_update_guard`. Exact SQL: `session_briefs/MEMBER_RLS_056_2026-12-01.md` §3. The SQL below is the historical 017-era design.

The `operation_members` table is the central authorization table that every other policy depends on. Its policies must avoid self-referential queries that cause infinite recursion, and its INSERT policy must allow the first member row to be created without an existing membership.

```sql
-- SELECT: users see only their own membership rows
-- IMPORTANT: Do NOT use a subquery back to operation_members here.
-- That causes infinite recursion when other tables' policies query this table.
CREATE POLICY "operation_members_select" ON operation_members FOR SELECT
  USING (user_id = auth.uid());

-- INSERT: users can insert their own row (onboarding bootstrap)
-- or owner/admin can invite others
CREATE POLICY "operation_members_insert" ON operation_members FOR INSERT
  WITH CHECK (
    user_id = auth.uid()
    OR operation_id IN (
      SELECT om.operation_id FROM operation_members om
      WHERE om.user_id = auth.uid() AND om.accepted_at IS NOT NULL
      AND om.role IN ('owner', 'admin')
    )
  );

-- UPDATE/DELETE: owner/admin only (standard membership check)
```

**Pattern C — user-scoped tables** (app_logs, user_preferences)

These tables have no operation_id or use it only as optional context. Scoped directly to the authenticated user.

```sql
CREATE POLICY "Users see own records"
  ON [table_name]
  FOR ALL
  USING (user_id = auth.uid());
```

**Standalone lookup tables** (dose_units, input_product_units)

These tables have no `operation_id` column and no `user_id` column. RLS is disabled on these tables. They are populated during onboarding with seed data and scoped via FK relationships to operation-owned parent tables.

### 5.1a Onboarding Bootstrap Sequence

During onboarding, records are created in this order: operations → operation_members → farms → farm_settings → user_preferences → seed data (animal_classes, forage_types, treatment_categories, input_product_categories, dose_units, input_product_units). Each INSERT must succeed without requiring the user to already be a member. This is why Pattern A uses `WITH CHECK (true)` for INSERT and Pattern B allows `user_id = auth.uid()` self-insertion.

**Known trap — upsert vs insert:** The sync adapter currently uses `.upsert()` for all writes (see V2_APP_ARCHITECTURE.md §5.2). Supabase evaluates upsert as INSERT + UPDATE, requiring both policies to pass. During onboarding, UPDATE policies that check `operation_members` will fail because the membership row may not exist yet. The sync adapter must be updated to use `.insert()` for new records and `.update()` for existing records (see OI-0054).

### 5.2 Auth

- Supabase Auth with JWT tokens
- RLS uses `auth.uid()` to scope data
- Service role key (server-side only) for edge functions and migrations
- Anon key (client-side) for authenticated user requests

**Sign-out local-data wipe and (user, operation) cache-scope guard (#478, `c2c1244`).** Code: `src/data/cache-scope.js`. Also summarised in V2_APP_ARCHITECTURE.md §5.2. (`src/utils/farm-scope.js` is unrelated: it is the #511 stored-feed plan farm resolver.)

- **Sign-out.** `logout()` in `src/features/auth/session.js` calls `clearLocalUserData()` *before* `supabase.auth.signOut()`. The unsynced-writes confirm (OI-0230) stays in the caller (the user-menu Log Out path) and still warns only when the sync queue is non-empty, not for dead letters. `clearLocalUserData` drops the in-memory store, all `gtho_v2_*` localStorage keys (including the cache-scope stamp), the listed user-local keys (`_sync_queue`, `_dead_letter_queue`, `_resync_skipped`, `_sync_unacked`, `_log_buffer`, `gtho_last_pulled_at`, `gtho_rollback_in_progress`, `gtho.oneTimeFix.paddockOrphanCleanupDone`), keys with prefixes `gtho-assistant-feedback-draft:` and `gtho-voice-log:`, and the session keys `gtho_session_id`, `gtho_field_mode_return`, `gtho_dev_audit_search`, `dev-audit-event-search`, and `gtho_v2_map_range_end`. It invalidates in-flight remote pulls (`invalidateRemotePulls` in `pull-remote.js`, bumping a generation so superseded results are never merged) and disposes the current `CustomSync` adapter (`dispose()`: no further `flush` / `scheduleFlush`). **Supabase `sb-*` auth keys are never touched.** The invite token, the password-recovery flag, and `gtho_pwa_update_accepted` are kept on purpose.

- **Cache-scope stamp.** `localStorage` key `gtho_v2_cache_scope` holds `{ userId, operationId }` (`operationId` may be null until the operation is known).

- **`enforceCacheScope(userId, activeOperationId)`** runs before the store hydrates from localStorage (`showApp` in `src/main.js`) and before a `SIGNED_IN` / `TOKEN_REFRESHED` session flushes the queue (`onAuthChange`). If the stamp belongs to another user, or (when both the stamp and the confirmed operation are present) another operation, the cache is wiped and restamped. A stamp with a null operation is filled in when the operation becomes known (`noteHydratedOperation`, after hydrate and after a strict pull of operations). Devices from before #478 (no stamp yet): if a cached `operationMembers` row belongs to this user, the cache is kept and stamped; cached operations without such a member are treated as another user's and wiped.

- After an account switch, `paintApp` flushes and pulls through the *current* adapter (`flushThenPull`), not the first session's retired one.

### 5.3 Schema-First Development

Every data change follows this order:
1. Write migration SQL
2. Update entity file (FIELDS, shape functions)
3. Write feature code

**Never add a column without a migration. Never write to a nonexistent column.**

---

## 6. Testing Strategy

### 6.1 Unit Tests (Vitest)

| What to test | Pattern |
|-------------|---------|
| Calculation functions | Test against registerCalc() example values first |
| Entity shape functions | Two tests per entity: (a) **local round-trip** — `fromSupabaseShape(toSupabaseShape(record))` === original, verifies key mapping; (b) **PostgREST pull** — feed a row whose `numeric`/`integer` columns are **strings** (simulating the live PostgREST response) through `fromSupabaseShape` and assert each result is `typeof === 'number'` (or `null`). The local round-trip alone does NOT catch stringified-numeric bugs because it routes through local objects that were never PostgREST-serialized. See V2_APP_ARCHITECTURE.md §3.1 for the coercion contract. Origin: OI-0106. |
| Entity validation | Required fields, type constraints, edge cases |
| Store getters/actions | Mock storage, verify state changes + notifications |
| Date utilities | Edge cases (midnight crossing, DST, inclusive vs exact) |
| Unit conversions | Known conversion values, bidirectional accuracy |
| Input validators | Valid inputs pass, invalid inputs throw with clear messages |

### 6.2 E2E Tests (Playwright)

Critical user flows:
- Create event → add feed → feed check → close event
- Move wizard full flow (close + new)
- Survey workflow (bulk draft → commit)
- Feed transfer during move
- Offline create → reconnect → sync

Use `data-testid` attributes for selectors. Multi-browser (Chrome, Safari, Firefox).

### 6.3 CI Pipeline (GitHub Actions)

The living workflow is `.github/workflows/deploy.yml` ("Deploy to GitHub Pages"). It runs on **push to `main` only** (not on pull requests). As built, the job:

1. Checks out the repo and sets up Node 20 (npm cache).
2. `npm ci`
3. `npm run lint` — ESLint
4. `npm run test:unit` — Vitest
5. Disposable unit RLS and integrity SQL tests, using `@electric-sql/pglite@0.5.15` installed under `$RUNNER_TEMP` (`tests/sql/run-unit-references.mjs`, `tests/sql/run-historical-feed-basis.mjs` and `tests/sql/run-member-rls.mjs`, the #536 `operation_members` RLS matrix; it reads the §4 rollback SQL from `session_briefs/MEMBER_RLS_056_2026-12-01.md` and exits non-zero if that section is missing).
6. `npm run build` — Vite production build, with `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_GTHO_ASSISTANT` from repo secrets/vars.
7. `configure-pages`, then `upload-pages-artifact` of `dist`.
8. **Deploy to GitHub Pages, with one retry (`5a600d6`).** `actions/deploy-pages@v4` lists this run's artifacts by API about 0.3 s after the upload finalizes; sometimes the list is not caught up yet and the step fails with `No artifacts named "github-pages" were found`. The first deploy step is `continue-on-error`. On failure, the workflow waits 30 seconds and runs `deploy-pages` once more. The environment URL is `steps.deployment.outputs.page_url` or, after a retry, `steps.deployment_retry.outputs.page_url`.

This workflow does not run Playwright e2e. The earlier "on every push and PR, lint + unit + e2e + build, all four must pass" description does not match the current file. There is no other workflow under `.github/workflows/` as of 2026-12-01.

---

## 7. Build Infrastructure

### 7.1 Separate Supabase Project

v2 gets its own Supabase project. Fresh schema, no legacy tables. v1 continues serving until cutover.

### 7.2 Environment Configuration & Build-Phase Access

Two access paths to Supabase during the build phase:

**Path 1: Supabase MCP Connector (build-time tooling)**

The Supabase MCP connector is connected to Cowork and available to Claude Code sessions. It provides authenticated access to the v2 Supabase project for:
- Applying migration SQL and managing schema changes
- Querying tables to verify data during development
- Managing database configuration, auth, and storage
- Inspecting RLS policies and project settings

This is the preferred path for all build-time database operations. No keys in files, no cleanup needed.

**Path 2: `.env.build` (app runtime client)**

The app's Supabase client (`@supabase/supabase-js`) needs URL and anon key at runtime. These come from a gitignored environment file:

`.env.build` (gitignored):
```
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_ANON_KEY=eyJ...
SUPABASE_SERVICE_ROLE_KEY=eyJ...
```

Vite loads this file automatically. The app code references these via `import.meta.env.SUPABASE_URL`, etc.

**When each path is used:**

| Task | Path | Why |
|------|------|-----|
| Apply migration SQL | MCP | Direct project access, no key management |
| Verify table data during build | MCP | Query without writing client code |
| Inspect RLS policies | MCP | Project management tool |
| App runtime Supabase client init | `.env.build` | Vite injects at build time |
| E2E tests (Playwright) | `.env.build` | Tests run the real app, which needs the client |
| CI pipeline | GitHub Secrets | Production builds use injected env vars |

**Build-phase timeline:**

1. **Phase 3.1 (Scaffold):** No Supabase access needed. Store, entities, router, DOM builder, i18n, units, logger, and calc-registry are all built and tested locally against mocks and localStorage.
2. **Phase 3.2+ (Core Loop onward):** MCP connector handles schema operations. `.env.build` exists on the dev machine for running the app and E2E tests.
3. **Post-build cleanup:** `.env.build` is deleted. Production app uses GitHub Secrets for environment-injected keys. MCP connector remains available for ongoing database management.

**Rules:**
- `.env.build` is gitignored — Claude Code never commits it
- Claude Code never hardcodes keys in source files
- Prefer MCP over `.env.build` for any operation that doesn't require the running app
- If `.env.build` is missing when needed for app runtime, Claude Code stops and asks Tim to create it rather than inventing a workaround

### 7.3 PWA Setup

- Service worker for caching and offline support
- Web app manifest for installability
- Cache-first for app shell, network-first for API calls
- Update prompt when a new version is available. The prompt is the persistent text banner "A new version of GTHO is ready." with Update now and Later. Update now is the only way the page reloads. Later hides the banner until the document becomes visible, a pageshow, or a new page load. A check does not reload the page, does not tell a waiting worker to skip waiting, and does not change the build stamp shown in the header.
- Update checks run after the service worker registers, when a new worker finishes installing, when the document becomes visible, and on pageshow. A visible page also checks every 5 minutes. A hidden interval tick does not request a version. Focusing the window checks when the page is visible, unless an update check started less than 60 seconds earlier. Coming online checks immediately when the page is visible. One successful registration starts one timer and one set of listeners. If a check is already running, a timer, focus, or online trigger does not start another check or queue one. The registration, install, visibility, and pageshow triggers still queue one follow-up. A failed check stays silent and keeps an update banner that is already showing, and the next tick or trigger tries again. The 60-second focus limit uses the monotonic `performance.now()` clock. On startup, the page clears the accepted-update flag left by the previous document, so only accepting an update in the current document can reload it on a controller change. Signed-in and signed-out screens use the same checks, on desktop and on mobile. Brief `session_briefs/UPDATE_PROMPT_DETECTION_FIX_2026-12-28.md`.

- What's new notification: the signed-in "App updated" toast shows when the latest release id or its lines change. `gtho_whats_new_last_seen` and `gtho_whats_new_last_seen_sig` are stored together on this device when the toast shows and when What's new opens.

---

## 8. Voice and AI Integration

> **Status (2026-11-09): HOST ADAPTER ON FORGEJO MAIN, NOT LIVE.** Merged as Forgejo PR #38, merge `eb04c197`. Migration 040 is not applied, the assistant is not enabled, and the GitHub publish is held until 040 is live. Shared contracts and released implementations exist. Physical host schema is in Domain 11; the populated-UI farm-tool method and first-slice write attachments are in §8.3a; the ready-for-build gate locks, go-live order and live unknowns are in §8.3b. Deferred items are listed in §8.4. Chief of Staff owns both shared contracts. GTHO is first host adopter, not module owner; reusable runtime/interview changes go back to Chief of Staff, not into GTHO-v2.

### 8.1 Product shape (locked 2026-11-08)

Tim locked these choices in the GTHO Design chat:

1. Voice/AI is a shared foundation piece first. Write-entry and ask-and-answer are later paths that use it.
2. Both paths are reached from one push-to-talk interface, not separate screens or buttons for writing versus asking.
3. A write still has an easy check: the normal entry UI populated for review, which the user can confirm or correct by voice (or text). Voice-first means less typing, not no review.
4. Ask-and-answer is in scope as capabilities grounded in authorized current data, not a hardcoded catalog of questions.
5. A shared module makes sense: one conversation runtime used by GTHO, not folding the general assistant into `feedback-module`. Spoken feedback should use that same assistant and the existing feedback interview contract, not a second inbox.
6. Incomplete, invalid, interrupted, or abandoned voice or text proposals are kept as recoverable exceptions so the user can intercept and complete them later. They live in a running voice-to-entry log that can be filtered easily to expose unfinished items. Finished items may remain in that log as history, but confirmed farm data still lives in the ordinary records. This log is not silent training or audit capture.
7. The push-to-talk control is prominent in field mode (mobile) and is also present on desktop. On desktop it is a floating, movable control that starts at the bottom center. It is one global control and the only voice entry: it routes writes, questions, feedback and how-to, and the Assistant sheet has no Talk button (Design ruling, 2026-11-09).
8. When voice is used while disconnected, the first release records an audio note rather than requiring a typed first note. That note is an unfinished item in the voice-to-entry log until it can be processed online. Do not promise offline AI parsing or answers; existing manual entry remains available. No on-device model is committed for launch. No extra permission prompt is shown for storing offline recordings on the user’s own device: record them as part of using voice while offline, with playback and delete still available before processing. An offline recording counts as processed, and can be deleted, only after the user confirms a write or filing from that note AND it has actually saved durably on the device. Confirmation alone is not enough. If the attempt is discarded without filing, the recording stays unless the user deletes it. The one-time testing-audio consent popup is separate and remains.
9. Tap once to start listening. The turn ends when the user says “over” or taps the control again (Design, Tim 👍 2026-11-09); brief pauses do not end it. This is bound as manual commit (`turn_detection` null, §8.3b T5), with a `server_vad` fallback behind config. Hold-to-talk is not the launch default and may be a later option.
10. The voice-to-entry log opens as a panel from the push-to-talk control. That control shows a count of unfinished items awaiting review.
11. Besides unfinished versus all, the log can be filtered by today and by write, question, feedback, or a separate how-to filter. Today uses capture time. Both the visible finished attempt history and the structured field-mapping/correction record stay 90 days from when the item is finished. Unfinished items stay until finished or discarded.
12. First-slice write surfaces are Move wizard, Place, feeding, treatment and Calving sheet; this is launch wiring, not an exhaustive scenario list. The assistant asks follow-up questions and prompts for required information to complete the entry, then populates the matching normal UI for review. Questions are capabilities grounded in authorized current records, not a hardcoded list. First-slice read coverage is reproductive evidence, open-set assessment/counts and paddock grazing history.

Chief of Staff owns the locked shared conversation-runtime and feedback-module interview contracts. GTHO Design owns farm questions, write flows, domain rules, GTHO schema, and the review of farm writes. Farm rules never move into the shared runtime.

### 8.2 Why the April 2026 sketch is superseded

The April text treated a one-shot cascade as architecture: browser Web Speech API → transcript → Supabase Edge Function → Claude Haiku → structured fields → confirm. It then planned silent training capture of every transcript, model output, and correction, and an on-device swap to a named small model (Phi-3.5-mini or Gemma 3 1B via WebLLM) behind a narrow `InferenceAdapter` (`parse` / `refine` / `getConfidence`), falling back to Haiku if confidence was below 0.7. Those choices are not current design:

- A farm assistant needs a live conversation that can write, ask, or take feedback — not only parse one utterance into a form.
- Vendor model names and on-device runtimes are not architecture. Do not lock Haiku, Phi, Gemma, WebLLM, or any other named model as the design. When a hosted provider is used in production, pin a **versioned** model so a floating alias cannot silently change behavior.
- A model-reported confidence score is not a safety gate. Validate tool arguments in app code, recheck a write proposal against current data, and require user confirmation.
- Silent training capture is not a launch phase. Storing transcripts or audio needs explicit consent, retention, deletion, and access rules first. Saving a draft for recovery is not permission to build a training set.
- `source: 'voice' | 'manual'` is too coarse once a user can speak and then correct by voice or text in one session. Do not treat that tag as an existing column.
- A guided-script library and an on-device model are later candidates, not prerequisites.
- The migration plan’s “Voice field mode (5 checkpoints)” never listed those checkpoints. Do not invent them.

Keep from April: the populated normal UI for review before a write commits; multi-turn correction of a proposal; a replaceable provider boundary so the app is not welded to one vendor API; all feature writes through the existing store and sync queue.

### 8.3 Current intended architecture

One shared conversation runtime (a sibling shared module with a locked contract) plus app-owned GTHO tools. The shared implementations are released separately from the GTHO host adapter (merged on Forgejo main as PR #38, 2026-11-09; not live).

| Shared module | GTHO release pin | Annotated tag peels to | Package version |
|---|---|---|---|
| `Homelab/feedback-module` | `v0.1.3` | `f70d0d7d83a0b56ffdcd2a28375b6f746863fecb` | `0.1.3` |
| `Homelab/conversation-runtime` | `v0.1.1` | `aea11f3cdb137a83f0aecaf38e2e60c9d1ba809a` | `0.1.1` |

These are the independently verified release targets for GTHO adoption; nothing auto-spreads. Older tags are unchanged and are **not** adoption pins: feedback-module `v0.1.2` → `f22b58af728594ee5c59edeb362b17467fe6e549`, `v0.1.1` → `eb7fc8010bf5173549db14382411c6386a7e09f2`, `v0.1.0` → `16a68aa94626eaa9f7f4b49754a6616cd0555af9`; conversation-runtime `v0.1.0` → `1a1d1e7b29680d724755f82384b475f1e4b6601f`.

The first backend deployment is a **Supabase Edge Function**. xAI is the current provider choice, behind an interchangeable provider boundary; a provider is not the architecture. The PWA imports the pinned feedback-module `src/index.js` exactly; its Node `createHash` (`sha256` / `update` / `digest('hex')`) is supplied only by host build configuration, a Vite alias of `node:crypto` to an `@noble/hashes` shim. Do not edit the vendor snapshot or reimplement `itemRevision`; if hashes cannot match, escalate to Chief of Staff for a separately pinned release. Both modules are held as in-repo vendor copies with per-file hashes in `vendor/pins.json`.

**Entry.** One push-to-talk control for write, ask, and spoken feedback. A text fallback must use the same intent, review, and confirmation rules — not a separate product. The control is prominent in field mode and is present on desktop as a floating, movable control that starts at the bottom center. It is the only voice entry; the Assistant sheet has no Talk button. Tap once to start listening. The turn ends when the user says “over” or taps the control again; brief pauses do not end it (manual commit, §8.3b T5). Hold-to-talk is not the launch default and may be a later option.

**Online voice (locked 2026-11-09).** Realtime voice only listens and speaks (P1). The server-side conversation runtime decides every turn through the Edge Function; realtime function tools are not the brain, and there is no shared-runtime change. xAI `wss://api.x.ai/v1/realtime` carries the audio. Browsers cannot attach an `Authorization` header to a WebSocket, so the client authenticates with a short-lived ephemeral token from the GTHO backend (`POST https://api.x.ai/v1/realtime/client_secrets`; binding in §8.3b T4). The long-lived provider key stays server-side and never ships in the PWA. An ephemeral token is not farm-data authorization: executors still check the signed-in user and operation membership. Models are pinned dated names, never aliases: text `grok-4.20-0309-non-reasoning` (P5) and voice `grok-voice-3.0` with voice Eve and reasoning `none` (P6). A model value containing `latest` is rejected.

**Tools and trust.** The model may propose function calls. GTHO executors validate arguments independently of the model, enforce operation membership, and recheck a write proposal against current data before commit. Farm-write tools produce proposals — not an unrestricted database or SQL interface. Read tools answer from authorized app data, not model memory, and must not mutate while answering. If a record is missing, say so; do not treat absence as a definitive negative. Do not hard-code a list of questions; the assistant interprets what was asked and requests clarification when needed. First-slice write attachments are specified in §8.3a. First-slice read capabilities cover reproductive evidence, open-set assessment/counts and paddock grazing history; these are not per-question scripts. Remaining-feed questions and any write path that mentions remaining feed must import `getLiveRemainingForMove` from `src/calcs/feed-state.js` rather than recompute it (`V2_CALCULATION_SPEC.md`). Treat transcripts, retrieved records, and model output as untrusted data.

**Capture and routing.** Capture the original input and first-capture context/build stamp before AI. Use the shared feedback interview for spoken feedback, filing to existing `submissions`, never a second inbox. How-to-only Get help remains in this assistant, with a matching documentation link and no product filing.

**Confirmation.** The assistant should ask follow-up questions and prompt for information required to complete an entry when something is missing or unclear. Show the matching normal entry UI populated before a farm write or feedback filing. The stored review card is revision-bound evidence only. Correction creates a new revision, invalidates prior confirmation for execution, and requires a new confirmation. The user can accept, correct by voice or text, or cancel. Switching intent must not commit an abandoned proposal or file feedback accidentally.

**Exceptions.** If a proposal is incomplete, fails validation, is interrupted, or the user walks away mid-review, keep it as a recoverable exception so they can pick it up and finish later. That is in addition to the in-the-moment review card. Discard remains available. These attempts live in a running voice-to-entry log that opens as a panel from the push-to-talk control. That control shows a count of unfinished items awaiting review. The log filters unfinished versus all, today by capture time, and write, question, feedback, or separate how-to. Both visible finished attempt history and structured field-mapping/correction records stay 90 days from finished time; unfinished items stay until finished or discarded. See Domain 11 §11.2a–b for the physical design. Discarded attempts remain until user deletion; the finished countdown never applies to them. Cleanup must not cascade into retained evidence, transcripts, testing audio, farm records or discarded offline audio.

**Offline.** The app is offline-first for farm data, but a hosted realtime voice session cannot transcribe or run while disconnected. Do not promise offline AI parsing or answers. Existing manual entry remains available. When voice is used while disconnected, the first release records an audio note rather than requiring a typed first note. That note is an unfinished item in the voice-to-entry log until it can be processed online. No extra permission prompt is shown for storing offline recordings on the user’s own device: record them as part of using voice while offline, with playback and delete still available before processing. An offline recording counts as processed, and can be deleted, only after the user confirms a write or filing from that note AND it has actually saved durably on the device. Confirmation alone is not enough. If the attempt is discarded without filing, the recording stays unless the user deletes it. The testing-audio consent popup is separate and remains. Discarding an unfinished log attempt does not itself process or delete its offline recording. Offline notes are stored in IndexedDB with a 3-minute cap per note, transcribed once online and reviewed before saving (P9, 2026-11-09). A note is deleted only after a confirmed write or filing saves locally. No on-device model is committed for launch. An on-device model remains a later candidate, not a prerequisite.

**Artifacts and testing.** Required concepts are normalized items, transcripts, review cards, voice-to-entry logs and structured mapping/correction provenance, testing audio, offline notes, and session drafts/checkpoints as applicable, not every artifact for every conversation. Keep spoken interview audio during early testing with a consent popup asked once per tester per operation (exact copy in §8.3b), then stop keeping new testing audio. Declining still allows voice, and no audio is kept for that tester (P7). Kept audio is the user’s mic only and goes to the private Supabase Storage bucket `assistant-testing-audio` via signed upload (P8). Decide disposal of collected testing audio at testing end. After testing keep transcript, review card and structured log without audio; finished log and field-mapping retention is still 90 days from finished time. Later-rollout consent waits until more users than Tim and a friend. The shared contract’s permanent mapping-record language is not reconciled by changing its CONTRACT here; Tim’s host retention lock is recorded explicitly.

**Schema.** Physical design is specified in `V2_SCHEMA_DESIGN.md` §11.2a–b: additive nullable submissions facts with child fact-state/repro-step tables and operation-scoped artifact tables. Implemented as migration `040_assistant_host_artifacts.sql` (on Forgejo main via PR #38, **not applied**; schema stamp stays 39 until Tim approves the apply). 040 also adds the server-authoritative session-lock and billing tables and the restore fence (`V2_SCHEMA_DESIGN.md` §11.2c). Audio storage is locked in §8.3b (P8, P9). The April transcript/training/script/confidence list is not the table design.

### 8.3a Host farm-tool method and launch wiring (locked 2026-11-08)

**Method, not scenario scripts.** Match intent to an existing entry UI; use that UI’s actual required and optional fields as prompts; ask for anything it still needs; show that same UI populated; then save only through the existing entity `validate()` and existing write path after confirmation. Do not create a parallel questionnaire, utterance catalog, per-question script or brittle how-to for each item. New write kinds later attach by this same method. First-slice wiring names the write surfaces available at launch, not every scenario a user can ask about.

**Review = the populated UI.** Feedback/Get Help uses its existing sheet; farm writes use their matching sheet/wizard. “Review card” means revision-bound stored evidence of what was shown and confirmed, not another voice-only form. Correction updates those same fields, creates a new proposal revision, invalidates prior confirmation for execution, and requires new confirmation. Cancellation or an intent switch cannot confirm an abandoned revision.

| First-slice write surface | Existing field-set and save contract |
|---|---|
| Move wizard | Full-event, scoped+remaining and scoped+last per `V2_UX_FLOWS.md` §1. Include existing feed-transfer and post-graze observation follow-ups whenever the wizard would show them. Zero-write conflict preflight per OI-0185/0186; recheck current windows before commit. Remaining-feed figures MUST use `getLiveRemainingForMove` from `src/calcs/feed-state.js`, never recompute them. |
| Place mode | Existing sibling UI when a group has no current placement, §1.8; same populated-UI confirmation and existing save path. |
| Feeding | Existing `event_feed_entries`: required operationId, eventId, batchId, locationId (receiving paddock), date and positive quantity. Time and other existing destination/source fields are optional. If multiple paddock windows are open, use the UI’s required receiving-paddock selection prompt. No invented batch/inventory writes. |
| Treatment | Existing `animal_treatments`: required operationId, animalId, treatedAt. Optional treatmentTypeId, product, doseAmount, doseUnitId, withdrawalDate, notes. Resolve the named animal and treatment without guessing medicine or dose. |
| Calving sheet | Existing §14.7 / live `src/features/health/calving.js`; entity-required operationId, damId, calvedAt. Sheet includes sex (defaults female), tag, class, group, birth weight, sire, stillbirth, dried-off date and notes. Dried-off stays optional despite older dairy-required schema prose. Live calf-creation guard is `!stillbirthCheck.checked || calfTagInput.value.trim()`; older stillbirth prose is not a new rule. Existing calf creation when applicable, optional weight with source='calving', group membership, calving record and optional A27 heifer→cow prompt remain. Every path creating a calving row must also explicitly clear the dam’s confirmedBred (implemented; see Domain definitions). |

**Dates.** A spoken date without a time uses the matching UI’s own date/time default. The current Calving sheet uses `new Date(dateInput.value + 'T12:00:00Z')`. Device-local calendar dates remain per OI-0189; do not invent a universal voice timestamp.

**Read capabilities, not a list of questions.** Interpret what was asked using authorized current app data and the real UI/entity contracts; clarify when unsure. First-slice reads cover named-animal reproductive evidence, the open-animal set/count, and paddock last-grazed evidence. These name capabilities, not example phrases or an exhaustive scenario list. Missing evidence is not a definitive negative; reading never mutates records.

**Domain definitions (Tim, 2026-11-08).** Open means an active (not culled) female in a cow or heifer class with `confirmed_bred === false`; do not count calves. Named-animal assessment and counts use the same definition; males, calves and inactive/culled animals are not open cows. The stored checkbox is NOT NULL DEFAULT false and written by Edit Animal (OI-0099), so unchecked alone was insufficient to define this set. No separate confirmed-open column. Recording a birth must automatically set the dam’s `confirmed_bred` / `confirmedBred` to false on every path creating an `animal_calving_records` row, including the normal sheet, voice using that save, and calf-to-dam linking. Done: the live Calving save and calving-sync clear it (`src/features/health/calving.js`, `src/features/animals/calving-sync.js`; verified in the PR #38 review).

**Familiarization and testing.** Runtime grounding is in live UI/entity contracts plus user corrections at populated-UI review. Early testing retains audio only with the locked testing-audio popup decision (once per tester per operation). This is not silent training capture and not a promise to fine-tune on farm conversations; no new ML training pipeline is specified.

### 8.3b Ready-for-build gate locks after PR #12 (2026-11-09)

Tim said “ok yes lets complete the rest of design” (via Orchestrator, 2026-11-09 4:41 AM ET). Design ran the ready-for-build gate (Homelab/project-framework `598b5c7b`, AGENTS.md:71-75), brought the product choices to Tim in Design chat, and locked or deferred every in-scope item below. The host adapter was then implemented by GTHO Build and merged on Forgejo as PR #38, merge `eb04c1973b4621d728f2a9ec760aa70b259f10f8` (tree equals reviewed head `72fd678`). Locks are Tim’s unless marked Design. These locks supersede any older text in this brief that conflicts with them.

#### Earlier post-PR-#12 locks

- **Install / createHash.** The PWA supplies a browser implementation of Node `createHash` (`sha256` / `update` / `digest('hex')`) through host build configuration only: a Vite alias of `node:crypto` to an `@noble/hashes` shim. The PWA then imports pinned feedback-module v0.1.3 `src/index.js` exactly. Do not edit the vendor snapshot or reimplement `itemRevision`. If hashes cannot match, escalate to Chief of Staff for a separately pinned release.
- **Pins.** feedback-module `v0.1.3` (`f70d0d7d`, item contract `0.1.2`) and conversation-runtime `v0.1.1` (`aea11f3c`), held as in-repo vendor copies with per-file hashes in `vendor/pins.json`.
- **Backup exception (testing scope).** Browser CP-55/CP-56 backup and restore exclude seven server-authoritative tables plus `assistant_restore_fences`. The seven are `assistant_session_checkpoints`, `assistant_execution_results`, `assistant_session_locks`, `assistant_billing_policies`, `assistant_billing_reservations`, `assistant_billing_usage` and `assistant_billing_settlements`. CP-55/CP-56 is therefore not complete assistant recovery. The backend-authorized backup/recovery path is deferred.
- **Restore fence.** A membership-checked SECURITY DEFINER probe and fence: prepare, finish and abort. It reveals only whether the operation has rows in those tables, and it holds a durable fence so new protected rows cannot appear during a restore. No GRANT loosening, no `service_role` in the PWA, no row contents, no expiry or takeover. A restore that would conflict with retained server authority is refused before anything destructive happens.
- **Billing.** No blanket billing-policy seed; the policy row is created on the first reserve. Caps are 30 requests per 10 minutes, 2000 requests per month and 600 audio minutes per month, stored as policy parameters (unchanged by P12).

#### Tim’s gate locks (2026-11-09)

- **P1.** Realtime voice only listens and speaks. The server-side conversation runtime decides. No shared-runtime change.
- **P2.** Testing runs on the live app (production project, real data), limited to our operations, with review before every save.
- **P3.** An operation allowlist Tim controls (secret `GTHO_ASSISTANT_OPERATIONS`). Operations not on it get 403 before any reserve, and the control stays hidden.
- **P4.** One voice session is capped at 10 minutes.
- **P5.** The text model is `grok-4.20-0309-non-reasoning`, kept as a setting/secret (`GTHO_XAI_TEXT_MODEL`). Switch to a dated reasoning model if data answers fall short. App code computes data answers; the model does not.
- **P6.** Voice is `grok-voice-3.0` with voice Eve, reasoning `none`.
- **P7.** Declining testing-audio consent still allows voice, and no audio is kept for that tester.
- **P8.** Kept testing audio goes to the private Supabase Storage bucket `assistant-testing-audio` via signed upload.
- **P9.** Offline voice notes ship now: stored in IndexedDB, 3-minute cap per note, transcribed once online and reviewed before saving. A note is deleted only after a confirmed write or filing saves locally.
- **P10.** Feedback counts as handed off once the server has the `submissions` row.
- **P11.** Tim personally approves applying migration 040 live, creates the xAI key, and flips the enable flag.
- **P12.** The central usage view is for Tim only (`GTHO_BILLING_CONTROL_USERS`). Caps unchanged.
- **Unknown usage after an xAI timeout or failure.** The assistant stays usable, because unknown usage does not block reserve. The request still counts once against request caps, nothing is recorded as zero, and the usage is listed as unreconciled for later server-side reconciliation. A failure before any provider fetch is a measured zero (Design).

#### Design-filled items (Tim 👍)

- Tapping the control again also ends a voice turn, the same as saying “over”.
- Consent popup copy, exact: “During early testing, GTHO can keep recordings of what you say to the assistant so we can improve it. Keep my recordings? You can still use voice if you say no.” Buttons: “Keep recordings” / “Don't keep”. It is asked once per tester per operation.

#### Design technical bindings

- **T1.** Client-apply handshake through the GTHO-owned `gtho-assistant-apply` endpoint: `execute` throws `client-apply-pending`; the browser applies through the existing save path and reports the local save; a re-confirm replays the stored outcome.
- **T2.** `maxReadRounds` 3, `maxBodyBytes` 65536.
- **T3.** 25 s provider timeout via `AbortSignal.any` combined with `request.signal`. It covers the whole request.
- **T4.** Voice token from xAI `client_secrets`: 60 s lifetime; `validateLifetime` rejects anything over 120 s; `expiresAt` is in ms; WebSocket subprotocol `xai-client-secret.<token>`; 3 connection attempts, 5 s apart; `?model=` fallback if `session` is not accepted.
- **T5.** `turn_detection` null with manual commit (tap or “over”). A `server_vad` fallback sits behind config.
- **T6.** Voice settles the worst case (the 10-minute cap) at token issue, and later client usage reports are refused.
- **T7.** JWT auth via `auth.getUser`. The operation is the user’s only membership, or the `X-GTHO-Operation` header checked against membership. Never the request body.
- **T8.** CORS: OPTIONS returns 204, with origins from `GTHO_ASSISTANT_ORIGINS`. The unconfigured 503 and OPTIONS responses also carry CORS.
- **T9.** One pinned Postgres driver on `SUPABASE_DB_URL`.
- **T10.** `getAll` runs server-side for backend reads and validation; the browser re-validates at apply.
- **T11.** Per-intent context. `routeDestination` decides feedback filing, and `matchingDoc` returns `undefined`.
- **T12.** `earlyTesting` comes from a secret, and the client writes the consent row.
- **T13.** Eight secrets: `XAI_API_KEY`, `GTHO_XAI_TEXT_MODEL`, `GTHO_XAI_VOICE_MODEL`, `GTHO_ASSISTANT_ENABLED`, `GTHO_ASSISTANT_OPERATIONS`, `GTHO_ASSISTANT_EARLY_TESTING`, `GTHO_ASSISTANT_ORIGINS` and `GTHO_BILLING_CONTROL_USERS`. Every function serves 503 unless all are present and `ENABLED=true`; a model value containing `latest` is rejected. The PWA flag is `VITE_GTHO_ASSISTANT=1`, and a flag-off build ships no assistant feature or feedback-module code. The Supabase CLI is pinned.

#### Design rulings

- **Push-to-talk.** One global push-to-talk routes writes, questions, feedback and how-to. It is the only voice entry; the Assistant sheet has no Talk button.
- **Matching** is exact after deterministic normalization, including spoken numbers to digits. No fuzzy matching.
- **Moves** follow the existing UI launch semantics.
- **Fallback question** is a host event, kept out of the model transcript and stored device-local. No 040 amendment.
- **Field hints** are derived from the sheet field definitions.
- **`voice_entry_attempts` lifecycle.** A row is created when an utterance starts an entry; `captured_at` is the capture or recording time. A reroute updates `purpose` on the same row, and the reroute replay is marked with a host event. The row becomes finished (with `finished_at`) when a write or feedback item saves locally, or when a question or how-to is answered; the 90-day expiry runs from `finished_at`. A user discard sets discarded, with no expiry. Log filters: Today (operation timezone), Write, Question, Feedback, How-to, Unfinished, All, plus the unfinished badge.
- **Retry chains, ruling (a).** The badge and the Unfinished filter count only the newest non-discarded attempt in a retry chain. Finishing a retry finishes its unfinished predecessors with the same `finished_at`. Discarding the retry makes its predecessor count again.
- **Ruling (b).** The replay turn being duplicated in the vendor runtime transcript is a reusable gap, raised with Chief of Staff. No library change.
- **Ruling (c).** The device-local preview fallback is accepted.
- **Calving** save clears Confirmed bred on the dam. Done: implemented in the live Calving save and calving-sync (`src/features/health/calving.js`, `src/features/animals/calving-sync.js`), verified in the PR #38 review.

#### Deferred (the slice ships without these)

- The scheduled 90-day cleanup runner (the callable cleanup RPC ships; lock a cadence before the first expiry).
- Billing UI (own-usage and central views); the backend commands ship.
- Operation-owned billing; shared routing ships.
- Get-help doc links; how-to answers ship with no link and no filing.
- xAI usage reconciliation; the worst-case voice settlement and the unreconciled list ship.
- Bot pickup of filed feedback; filing to `submissions` ships.
- Testing-audio disposal at testing end.
- Later-rollout consent.
- The backend-authorized backup/recovery path for the excluded server tables.

#### Open live unknowns (verify at smoke time)

- Whether `client_secrets` accepts `session` (T4 falls back to `?model=`).
- Whether input transcription streams with `turn_detection` null (T5).
- The realtime transcription model name `grok-transcribe` (`src/features/assistant/client/realtime.js:60`).
- Reusing the token across connection retries (T4).
- The operation timezone is set; otherwise reserve fails with `billing-calendar-timezone-required` (migration 040 :902).
- The Supabase plan wall clock (150 s Free vs 400 s Paid).
- The pooler behind `SUPABASE_DB_URL` (T9).
- Supabase CLI bundling of `../../../vendor` imports.

#### Go-live order and approvals

1. Tim approves applying migration 040 to the live project (schema 39 → 40). GTHO Build applies and verifies it.
2. Secrets. Tim creates `XAI_API_KEY`; the other seven are set with `GTHO_ASSISTANT_ENABLED` not yet `true`.
3. GTHO Build deploys the functions with the pinned Supabase CLI.
4. Smoke tests, including the open live unknowns above.
5. Tim flips `GTHO_ASSISTANT_ENABLED=true`.
6. The PWA lands (flag-on build). The GitHub publish needs Tim’s separate approval. Publishing `main` to GitHub before 040 is live would break backup and restore.

State at this docs pass: PR #38 is merged on Forgejo `main`. Orchestrator reports Tim set `XAI_API_KEY` (reported, not verified by Design). The other seven secrets are not set. Migration 040 is not applied. The GitHub publish is held until 040 is live.

#### Accepted nits (non-blocking follow-ups)

- A turn with several provider calls counts as more than one request against the monthly cap.
- `acknowledged_handoff` is determined only at apply time; a `submissions` row that reaches the server later does not upgrade the outcome.
- After a successful provider call, a later failure lists the turn in the unreconciled view (noise in that view).

### 8.4 Still open (deferred, non-blocking)

The testing slice ships without these; each is listed with what still ships in §8.3b “Deferred”:

- Scheduled 90-day cleanup runner.
- Billing UI.
- Operation-owned billing.
- Get-help doc links.
- xAI usage reconciliation.
- Bot pickup of filed feedback.
- Disposal of already-collected testing audio at testing end.
- Later-rollout consent, to be decided when there are more users than Tim and a friend.
- Backend-authorized backup/recovery path for the excluded server-authoritative tables.

Spec: `session_briefs/SESSION_BRIEF_2026-11-08_oi-0195-voice-ai-foundation.md`.

### 8.5 Farm connector (`gtho-mcp`) — #437 PR B Connect, PR C1 writes

The farm-scoped GTHO connector is three Supabase Edge Functions, written in this repo and tested on a local or non-prod stack. They are not deployed to production until go-live (#563). Held migration 064 (file only in PR C1; apply waits for a Tim card after C1 merges) adds the write RPCs, access levels, the member link, and the look-only restrictive policies. The compiled schema ceiling stays 62 and 064 stays in the held set until that apply. `CATALOG_SCHEMA_VERSION` stays 62 because 064 adds no offered table or column.

- **`gtho-mcp`** serves the farm assistant. A farm owner approves a bot login for that farm; the bot then acts under RLS as that login, never with the service role. PR B registers five read tools: `context`, `list_tables`, `describe`, `list`, and `get`. PR C1 adds `insert`, `update`, and `archive` (each returns a preview and a one-time token and writes nothing) and `commit` (saves only that stored payload), plus `report_gap` and `file_feedback`. `context` reports the connection's `access_level`. A look-only connection may read and call `report_gap` but cannot issue or consume a write token or apply rows. `file_feedback` is a convenience over `insert` into `submissions` and follows the same preview-commit path. Every tool call runs `connector_begin_call`, then the tool as the bot (with the connector gate key), then `connector_finish_call`. Named calc reads, the activity opt-in, and onboarding are later PRs (C2 and D). The retention cron is live: pg_cron job connector-retention runs connector_retention_sweep() daily at 03:17 UTC, deleting calls and their gaps after 90 days; Feedback copies of gaps remain. `verify_jwt` is off for this function because it checks the bot JWT itself.

**Assistant gap reports (migration 080, released).** `report_gap` and the automatic named-read `too_large` path both call `connector_log_gap`. This release sets `RELEASED_SCHEMA_VERSION` to 80 and `HELD_SCHEMA_VERSIONS` to []. 080 is applied on prod at go-live under a Tim card, before this release merges; the apply ledger is recorded then. When 080 is applied, that function copies each gap into the same farm's Feedback list (`submissions`, type `feedback`, area **Assistant couldn't do**) with the full asked text and the full reason. A repeat of the same request, while that item is not closed or done, merges into its thread and does not open a second item. The 90-day sweep still deletes the call and the gap; the Feedback copy remains, and the farm can edit, close, or delete it like any other feedback. Now that 80 is released, a successful report and a successful automatic `too_large` gap add `tell_farmer`, and the tool description and guide (version 3) tell the farmer the full request went to the GTHO team and is also in Feedback. A failed log adds no disclosure. `TOOL_VERSION` stays `'16'`. Brief `session_briefs/MCP_GAPS_TO_TEAM_2026-12-29.md`.
- **Assistant activity (#437 PR C3, read only, no migration).** Settings shows an "Assistant activity" list under Connected assistants (`src/features/connector/activity-list.js`, read side `activity-data.js`). It reads the farm's own `connector_calls`, `connector_gaps`, `connector_writes` and `connector_weekly_summaries` as the signed-in person, through the existing member SELECT policies (060). Every farm member sees it. Only an owner or admin sees which assistant did each action (label, and level and member once schema 64 is released) and the filter, resolved through the existing `gtho-connector-connections` list; a member makes no call to that function and never sees a connection id (Tim t2024s8088, Q-C2-vis A). Rows: looked = a successful read tool; previewed = `insert`/`update`/`archive` that returned a preview; saved = a successful `commit` (before and after from `connector_writes`); couldn't do = any errored or refused call, plus each gap row. 50 rows, then Show more. Weekly summaries (no `connection_id` on that table) are one row per week per client for an owner or admin and one row per week summed for a member, only for weeks older than the oldest raw row still kept.
- **`gtho-connector-provision`** is the owner-only connect step (GO-A′ claim-first). The owner's Approve on the consent page is the gate; an OAuth client does not have to appear in a hand-set allowlist (`GTHO_CONNECTOR_CLIENTS` is no longer required or consulted — brief `CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md`, **LOCKED A** Tim t2050s8187; t2041u). The approve page starts on Look only and requires the owner to pick the team member the assistant is for. Before Auth-approve, the page shows the client's declared name and redirect host, warns that those are self-declared, and notes that on some hosts (including Grok Bot) the connection may be used by every assistant on that account. Provision writes `access_level` (default `look_only`) and `member_user_id`, and refuses a farm-assistant connection with no accepted human member. The connection's `client` kind (`grok_bot` / `gtho_hosted` / `other`) is derived from the redirect host, not from a secret map. An optional `GTHO_CONNECTOR_CLIENT_DENY` secret can block a client id or host in an emergency. It uses the service role only to create the bot login, membership, and connection row, and is audited. `verify_jwt` is on.
- **`gtho-connector-connections`** is the owner/admin Connected assistants list, access change, and Disconnect. Owner and admins change a connection's level through `set_access` (audited as `access_changed`). The list shows each assistant's level and assigned member. When that member leaves the farm, the connection ends by itself (reason `assignee_left`). It uses the service role only for that list, `set_access`, and Disconnect path, and is audited. `verify_jwt` is on. Disconnect bans the bot login with `ban_duration` (never `banned_until`) and retries any unfinished Auth revoke the next time the list loads. The scheduled retry is registered at go-live (#563).

Until each function is configured, it returns 503 and reports only the missing setting *name* (never a value). `GTHO_CONNECTOR_ENABLED` is the kill switch (`true` to serve; anything else is 503). Setting names, applied at #563: `GTHO_CONNECTOR_ENABLED`, `GTHO_CONNECTOR_GATE_KEY`, `GTHO_CONNECTOR_ORIGINS`, and optionally `GTHO_CONNECTOR_RESOURCE_URL`, plus the platform `SUPABASE_URL` and `SUPABASE_ANON_KEY`. The two owner functions also need the service key. `GTHO_CONNECTOR_CLIENTS` was a test-time allowlist of OAuth client ids and is no longer required; after the user-Approve-only change is deployed it is ignored if still set. An optional `GTHO_CONNECTOR_CLIENT_DENY` (JSON array of client ids and/or redirect hosts) may be set as an emergency brake. A leftover `GTHO_CONNECTOR_CLIENTS` value does not need to be deleted on the deploy card.

**Connector address.** `gtho-mcp` advertises its address as `resource` on the public connection-details document (`GET /.well-known/oauth-protected-resource`, no sign-in). `readMcpConfig` sets that value from `GTHO_CONNECTOR_RESOURCE_URL` when the setting is an https URL or localhost, and otherwise uses `SUPABASE_URL` + `/functions/v1/gtho-mcp`. An invalid setting keeps the function at 503. Settings → Connected assistants reads that document from the browser and shows the advertised https address (trailing slash removed) as the assistant link. If the read fails, times out, or returns no https address, the app shows the Supabase function address. If `VITE_SUPABASE_URL` is missing, the block is hidden. A failed read never shows an error. The document and the `OPTIONS` reply send `Access-Control-Allow-Origin: *` because the document is public and holds no secrets. `POST` tool calls and 405 responses do not send that header. The branded address `https://mcp.getthehayout.com` is not hard-coded in the app. It is what the farmer copies only after homelab go-live, in this order: (1) serve `https://mcp.getthehayout.com` with valid TLS and forward the path after the host (so `/.well-known/oauth-protected-resource` works), the `Authorization` header and the request body to the `gtho-mcp` function; (2) set `GTHO_CONNECTOR_RESOURCE_URL=https://mcp.getthehayout.com` and redeploy `gtho-mcp` if the setting needs a redeploy; (3) check that `GET https://mcp.getthehayout.com/.well-known/oauth-protected-resource` returns `"resource":"https://mcp.getthehayout.com"`, and that an assistant already connected through the Supabase address still connects. DNS alone is not enough. Until TLS serves, the copied link stays the working Supabase address. Only the farm owner approves a connection.

The Auth server's authorization path `/oauth/consent?authorization_id=…` is forwarded to the app approve page at `#/oauth/consent`.

Spec: `archive/session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md` (PR C1 writes, access levels, member link, 064) and `archive/session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md`. The schema, RPCs, envelope, and tool contract are in `archive/session_briefs/BOT_CONNECTOR_060_2026-12-03.md`. The user-Approve-only client gate is in `archive/session_briefs/CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md` (**LOCKED A**, Tim t2050s8187).

---

## 9. Sync Indicator (Honest Push + Pull State)

The sync dot in the header (V2_DESIGN_SYSTEM.md §3.14) and the desktop sidebar's sync strip (V2_UX_FLOWS.md §17.2) report **both push-queue and pull-recency state**. A single "is the queue empty?" boolean is dishonest — it can read green while the local app is showing data that's hours stale because no remote pull ran.

**Two-axis state model:**

- **Push queue.** Read from `getSyncAdapter().getSyncHealth().queueLength`. Empty = nothing waiting in `_sync_queue`. Non-empty = at least one record queued (offline interval, durable write awaiting flush, or a failed write being retried). PR #82 queues every write first, including online non-durable writes, so the count includes them until settled.
- **Last-pull timestamp.** Read from `getLastPulledAt()` in `src/data/pull-remote.js`, persisted in localStorage (`gtho_last_pulled_at`). As built it is stamped after a `pullAllRemote()` cycle even when a table's pull failed, because `pullAll` returns `[]` on an error instead of throwing (OI-0230 F4; slice C makes pull errors real and adds an amber "Couldn't refresh" state). `null` means no pull has ever completed on this device.

**Indicator state derivation:**

| Indicator | Push queue | Last pull | Meaning |
|---|---|---|---|
| `sync-ok` (green) | Empty | Within 15 min (the stale threshold) | Local state matches remote both ways |
| `sync-stale` (amber) | Empty | Older than 15 min, or `null` | Nothing pending to upload, but local view may be stale |
| `sync-pending` (amber) | Non-empty | Any | Push queue has work; not yet known if local view is fresh |
| `sync-off` (`--text3`) | — | — | Offline (`navigator.onLine === false`) |
| `sync-failed` (red) | — | — | Dead-letter queue non-empty (OI-0184) — N writes never reached the server. Shows the count; tap runs `retryDeadLetters()` + `flush()`. Takes precedence over green/amber. |
| `sync-off` (`--text3`), label "Signed out · {count} changes waiting" | Non-empty | — | **OI-0230 PR 1 (as-built, PR #82, `d22e004`):** no session or an expired JWT; writes wait in the queue (no attempt counted, never dead-lettered) and resume on `SIGNED_IN` / `TOKEN_REFRESHED`. One session check per flush pass, not per write; only real auth/JWT errors pause writes. `sync-failed` still takes precedence. |
| `sync-err` (red) | — | — | Sync adapter reported an unrecoverable error |

**Failed-write axis (OI-0184).** Green requires push queue empty AND dead-letter queue empty AND pull fresh. The indicator reads dead-letter count via `getDeadLetters().length` (or `getSyncHealth()`); a non-empty dead-letter queue forces `sync-failed` regardless of the push/pull axes, so a silently-dropped correction can never hide behind a green dot. See §3.5.

The 15-minute stale threshold is a balance between honesty and noise — short enough to surface a forgotten cold-boot (the user's been on the app for an hour without ever pulling), long enough to avoid amber flicker during normal background pulls. Tunable; lives as `STALE_THRESHOLD_MS` in `src/ui/sync-indicator.js`.

**Tap behavior — Sync status sheet (#801).** Tapping the header sync icon or the desktop sidebar's sync strip opens the Sync status sheet (`openSyncStatusSheet` in `src/ui/header.js`). The sheet shows the current state icon and label, the last refresh time when known, queued changes, and failed writes. The primary button is **Retry / Refresh now**, or **Retry failed writes** when dead letters exist; that action runs the recovery pull/retry. When dead letters exist, **Export failed writes** downloads a scrubbed export. **Close**, Escape, and the backdrop dismiss the sheet and return focus to the trigger. The tap itself does not navigate to Settings and does not start a pull.

**Visibility-change pull trigger.** On `document.visibilitychange` to `visible` (the user backgrounded the app and came back), the app re-reads the sync indicator once immediately, then fires `pullAllRemote()` when the browser is online. The immediate read turns a tab that has been open for more than 15 minutes to "Stale · refresh now" before that pull returns. When the pull settles, the indicator is drawn again from the current state, including a failed, offline, or discarded pull. A hidden page does not run the minute redraw. Becoming visible starts that timer again.

**Redraw after every automatic pull.** The boot pull in `paintApp`, the `online` listener, the visibility listener, and the first-load gate each call `refreshSyncIndicator()` after `pullAllRemote()` settles. The redraw reads the header sync button and the desktop strip from the current adapter, the last-pull time, and the first-load gate. It reads the current state after a success, a failure, an offline pull, or a discarded pull.

**Push status and account switch.** The indicator subscribes to the current adapter's `onStatusChange`, so Syncing, Sync error, Offline, and Signed out appear and clear without another screen render. `showApp` subscribes the adapter for that sign-in. A later account switch unsubscribes the previous adapter and subscribes the new one. The window and document listeners are bound once and call the current adapter.

**Time passing.** While the page is visible, a one-minute timer re-reads the indicator. It becomes "Stale · refresh now" once the last pull is more than 15 minutes old, and it leaves Stale after a pull that stamps a fresh time. The timer only redraws. It does not pull. Hidden pages do no timer redraw work. Each state keeps its distinct icon plus its text. The state is never shown by color alone.

**Why this matters.** A single-axis indicator silently lies. The user sees green and assumes "I'm up to date" when in fact the device hasn't pulled in 6 hours and other team members have logged events the user can't see. The two-axis indicator forces the lie to surface: amber says *"queue's empty but I haven't checked the server lately — tap me to refresh."* That's honest and one tap from resolution.

**Origin:** OI-0141 (filed and shipped 2026-05-01). The grep contracts for the dot/strip onClick (`grep "navigate('#/settings')" src/ui/header.js` must return zero) live in CLAUDE.md "Architecture Audit." This subsection is the design statement of why those contracts exist; `getLastPulledAt()` is the canonical reader for pull-recency state and any new sync-indicator surface must consume it rather than only checking the queue.

---

## Change Log

| Date | Session | Changes |
|------|---------|---------|
| 2026-12-29 | GTHO Build — assistant gaps into Feedback (released) | **§8.5:** schema 80 is released (`RELEASED_SCHEMA_VERSION` 80, `HELD_SCHEMA_VERSIONS` []). 080 is applied on prod at go-live under a Tim card, before this release merges; the apply ledger is recorded then. Disclosure wording and `tell_farmer` are on. Brief `session_briefs/MCP_GAPS_TO_TEAM_2026-12-29.md`. |
| 2026-12-29 | GTHO Build — assistant gaps into Feedback (held) | **§8.5:** migration 080 is file only and not applied. When applied, `connector_log_gap` copies each gap into that farm's Feedback, labeled **Assistant couldn't do**, full text, repeats merged. The retention cron is live (pg_cron job connector-retention, daily at 03:17 UTC); Feedback copies remain after the 90-day sweep. Ceiling stays 79; held set is [80]. Disclosure wording stays gated off. Brief `session_briefs/MCP_GAPS_TO_TEAM_2026-12-29.md`. |
| 2026-12-29 | GTHO Build — sync status redraw | **§9:** the header sync button and the desktop strip redraw after every automatic pull settles (boot, online, visibility, first-load), on adapter status changes, and at least once a minute while the page is visible. A hidden page does not run that timer. Becoming visible re-reads once, then the pull redraws again when it settles. The timer does not pull. Each state keeps its icon plus text. No SQL. Brief `session_briefs/SYNC_STALE_AND_WHATS_NEW_2026-12-29.md`. |
| 2026-12-20 | GTHO Build — assistant link and public connection-details CORS | **§8.5:** Settings reads the advertised `resource` (fallback: the Supabase function address). `GTHO_CONNECTOR_RESOURCE_URL` still chooses that address. Branded `https://mcp.getthehayout.com` is a homelab go-live step, not hard-coded. `Access-Control-Allow-Origin: *` on the public metadata `GET` and `OPTIONS` only. No SQL. |
| 2026-12-06 | GTHO Design — #653 locked A | **§8.5:** Tim **t2050s8187** (8:24 AM ET) locked option A: any assistant the owner signs in and approves, with an emergency block list. Option B (Cursor / Grok Bot host allowlist) is rejected. Brief `CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md` is SPEC LOCKED / READY FOR BUILD. No SQL. |
| 2026-12-06 | GTHO Design — user Approve is the only connector client gate | **§8.5:** the owner's Approve on the consent page is the gate; `GTHO_CONNECTOR_CLIENTS` is no longer required or consulted; `GTHO_CONNECTOR_ENABLED` stays the kill switch; optional `GTHO_CONNECTOR_CLIENT_DENY`; `client` kind is derived from the redirect host; the consent page shows the declared name, redirect host, a self-declared warning, and that on some hosts the connection may be used by every assistant on that account. No SQL. Brief `CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md` (Tim t2041u). Deploy of `gtho-connector-provision` is a later Tim card. |
| 2026-12-05 | GTHO Build — #437 PR C3 Assistant activity list | **§8.5:** read-only Assistant activity list in Settings under Connected assistants (`activity-list.js`, `activity-data.js`); all members see it, owners and admins also see the assistant and a filter (Q-C2-vis A, t2024s8088); weekly summaries per client versus summed; no migration, no new database object. Brief `BOT_CONNECTOR_PR_C_2026-12-04.md` §2, §7.3, S6 as amended by #644 (`3a5f402f`). |
| 2026-12-04 | GTHO Build — #437 PR C1 writes (`gtho-mcp`) | **§8.5:** write tools `insert`/`update`/`archive` (preview + one-time token) and `commit` (stored payload only); `report_gap` and `file_feedback`; look-only vs can-save (`context` reports `access_level`; issue/apply refuse look-only); required member link on provision; `set_access` on Connected assistants (audited `access_changed`); `assignee_left` when the linked member leaves; held migration 064 (file only, stamp 64, compiled ceiling stays 62, catalog version stays 62). Named reads, opt-in, activity list, cron, and go-live stay later (C2 / #563 / D). Pointer to `archive/session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md`. |
| 2026-12-04 | GTHO Build — #437 PR B Connect (`gtho-mcp`) | **NEW §8.5:** farm-scoped connector: `gtho-mcp` read tools (`context`, `list_tables`, `describe`, `list`, `get`; begin/finish on every call); owner-only `gtho-connector-provision` and owner/admin `gtho-connector-connections` (list/Disconnect, both audited, service role only for those paths); `verify_jwt` on for the two owner functions and off for `gtho-mcp`; 503 until each is configured (setting names only); `/oauth/consent` forward; `ban_duration` revoke and retry on list load; not deployed to prod until #563. Pointer to `archive/session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md`. |
| 2026-12-02 | GTHO Design — batch 4 docs (#388, #487) | §5.1: OI-0233 re-slotted to migration 057 with refreshed prod counts and the I.7 locks; #487 additive indexes brief (migration 059). No schema or behaviour change; applies need a verified backup and Tim's yes. |
| 2026-12-01 | GTHO Design — monthly docs drift pass (milk / auth / CI) | §5.2: sign-out local-data wipe and (user, operation) cache-scope guard (#478, `c2c1244`). §6.3 rewritten to the as-built `deploy.yml` (push to main; lint, unit, disposable SQL tests, build, Pages deploy) and the deploy-pages retry from `5a600d6`. §1.4: families live in `units-core.js`; added `pricePerWeight`, `nutrientPerDm` (OI-0278) and `milkDensity` (#449). |
| 2026-12-01 | GTHO Design — OI-0231 follow-up | §1.4 `dmYieldDensity`: the canonical `DM_LBS_IN_AC_TO_KG_CM_HA` constant lives in `units-core.js`, not `v1-migration.js`. |
| 2026-11-18 | GTHO Design — OI-0230 PR 1 as-built; OI-0232/0233/PR C locks (docs only) | §3.5, §5.1, §9: OI-0230 PR 1 as-built at PR #82 `d22e004`; Q4–Q6 locks for OI-0233 then PR C, restore timestamps and 10-minute clock rule (Tim ~3:56 PM ET via Orchestrator). |
| 2026-11-18 | GTHO Design — OI-0230 / OI-0231 sync chapters | §3.5 Resync doesn't retry dead letters; OI-0184 consumers since `819b329`; OI-0230 PR 1 intended rules. §3.6 the only log viewer is dev-only `#/dev/logs`; sync problems sheet planned (slice G). §4.1 sync status source. §9 queue count from `getSyncHealth()`, last-pulled stamped even on failed tables, threshold lives in `header.js`. |
| 2026-11-09 | OI-0195 — ready-for-build gate locks | Host adapter merged on Forgejo as PR #38 (`eb04c197`); not live. New §8.3b records the post-PR-#12 locks: createHash via Vite alias, pins, backup exception and restore fence, billing caps, Tim’s P1–P12, unknown-usage handling, consent copy, T1–T13, Design rulings (single global push-to-talk, exact matching, attempt lifecycle, retry chains), deferred list, live unknowns and go-live order. §8.1/§8.3 updated to match: turn ends on “over” or a second tap (manual commit, not pause-tolerant VAD); realtime is voice I/O only; dated text/voice model pins; testing audio in a private bucket; offline notes in IndexedDB; calving dam clear implemented. |
| 2026-11-08 | OI-0195 — final host locks | Physical host schema, populated-UI review and field-set method specified; first-slice attachments are launch wiring, not question scripts. Open set excludes calves; birth clears dam confirmed_bred. Runtime familiarization is not fine-tuning. Unimplemented/not handed to Build; testing-end audio disposal and later-rollout consent deferred/non-blocking. |
| 2026-11-08 | OI-0195 — host adoption | Recorded released pins, existing-store additive mapping, capture-before-AI/review-before-filing, locked how-to routing, Edge Function first backend and replaceable provider. Updated offline consent/deletion and log filters/timing/90-day mapping retention; testing rules and remaining physical/tool design gaps. Not ready for Build; no implementation. |
| 2026-11-08 | OI-0195 — step-through locks | Spoken stop phrase is “over.” Desktop floating control starts at bottom center. Voice-to-entry log opens as a panel from push-to-talk, which shows a count of unfinished items. Extra filters: today, and write vs question vs feedback. Finished items stay 90 days. First-slice writes: events including moves, feeding, and animal records, with follow-up prompts for required fields. Questions are capabilities, not a hardcoded list; first slice includes open-cow and last-grazed questions. Offline recordings: ask once before storing; playback and delete before processing; delete the recording after it is processed. |
| 2026-11-08 | OI-0195 — tap-to-start listening | Tap once to start listening. Voice-activity detection should tolerate brief pauses rather than cutting off at the first silence. A designated spoken stop phrase also ends the turn; the exact phrase is not locked. Hold-to-talk is not the launch default and may be a later option. |
| 2026-11-08 | OI-0195 — offline audio notes | When voice is used while disconnected, record an audio note and process it when back online. The note is an unfinished voice-to-entry log item until then. No offline AI parsing or answers. No on-device model for launch. Storage, consent, playback/delete, and retention remain open. |
| 2026-11-08 | OI-0195 — voice-to-entry log | The exception inbox is a running voice-to-entry log that can be filtered easily to expose unfinished items. Finished items may remain as history; confirmed farm data still lives in ordinary records. Chrome placement, extra filters, columns, retention, and schema remain open. |
| 2026-11-08 | OI-0195 — exceptions and PTT placement | Locked recoverable exceptions (incomplete, invalid, interrupted, or abandoned proposals stay available to finish later). Locked push-to-talk as prominent in field mode and as a floating, movable control on desktop. Inbox location, retention, schema, and exact desktop dock position remain open. |
| 2026-11-08 | OI-0195 — voice/AI review | Rewrote §8. Retired the April three-phase Haiku / silent-training / on-device roadmap. Current design: shared conversation runtime plus GTHO farm tools; one push-to-talk; review card; realtime speech-to-speech with ephemeral tokens as current practice; no offline AI promise; confidence is not a safety gate. Not a build target. |
| 2026-04-12 | Session 6 — Infrastructure review | §3.1: Added A9/A10 exception references. §3.3: Aligned app_logs to schema (+operation_id nullable, +context jsonb, RLS by user_id). §3.4–3.5: Added A10 refs, dead letter context structure. §4.1–4.2: Aligned submissions to schema, added A25 ref. §5.1: Fixed RLS to use operation_members, added user-scoped example. §8: Added roadmap scope note. |
| 2026-04-18 | OI-0106 base-doc reconciliation | §6.1: Expanded entity shape-function test pattern from a single local round-trip to two tests: (a) local round-trip for key mapping, (b) PostgREST pull simulation with stringified numerics asserting `typeof === 'number'`. The local round-trip alone does not catch the PostgREST-string class of bugs that drove the OI-0106 sweep. Cross-references V2_APP_ARCHITECTURE.md §3.1. |
| 2026-05-04 | Reconciliation Session C — infra catch-up (RECONCILIATION_PLAN_2026-05-03 INFRA-1, INFRA-2) | Two infrastructure catch-ups. **NEW §1.4 Unit Families (INFRA-1):** documents the named-family pattern that `convert()` and `unitLabel()` already use, with the seven current families in a table including the new **`dmYieldDensity`** family added 2026-05-04 for SP-13 Forage Types (V2_UX_FLOWS.md §20.8) — stored `kg/cm/ha`, displayed `lbs/in/ac`, conversion via the existing `DM_LBS_IN_AC_TO_KG_CM_HA` constant in `src/data/v1-migration.js` (one canonical constant; do not duplicate). Round-trip contract documented (entering `300` imperial must store the v1-migration equivalent and re-render `300`). Six-step "adding a new family" checklist captures the descriptor-pattern wiring so a new measurement type can't ship with feature-code unit math. Cross-reference to `src/features/settings/unit-descriptor.js` as the canonical entry point for unit-aware form fields. **NEW §9 Sync Indicator (INFRA-2):** lifts the OI-0141 "honest sync indicator" pattern from CLAUDE.md grep contracts into the infrastructure doc as the design-level statement. Two-axis state (push queue + last-pull timestamp), 5-state indicator table (`sync-ok` / `sync-stale` / `sync-pending` / `sync-off` / `sync-err`) with the 15-min stale threshold; tap = `pullAllRemote()`, NOT `navigate('#/settings')`; visibility-change auto-pull on `document.visibilitychange → visible` so freshness is re-established before the user even taps; the architectural reason the previous single-axis indicator silently lied. Cross-references the `getLastPulledAt()` canonical reader and the V2_APP_ARCHITECTURE.md §4.6 Derive-on-Read doctrine. No code changes — documentation catch-up only. Owner: Cowork. |

---

*End of document. For data schemas see V2_SCHEMA_DESIGN.md. For code patterns see V2_APP_ARCHITECTURE.md. For formulas see V2_CALCULATION_SPEC.md. For UX flows see V2_UX_FLOWS.md.*
