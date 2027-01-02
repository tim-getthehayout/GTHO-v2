# AGENTS.md — GTHO v2

This file is the GTHO project rulebook: domain content and implementation rules. Shared process rules (roles, ownership, handoff, delivery gates, session protocol) are not copied here. They come from the **shared rules**: the pinned framework clone `/home/tim/Work/grok-bot-framework-pinned` at tag `v1.3.1` (`Homelab/grok-bot-framework`; process file `profiles/software-project/AGENTS.md`) plus the `Homelab/project-team` files `PERSON_RULES.md`, `TEAM_RULES.md`, `TEAM.md` (roster and values) and `PLATFORM.md`. Where this file is silent, the shared rules apply.

**Living status document:** `PROJECT_STATUS.md` (read this first at the start of every conversation or Build session).
**Module map:** [`MODULE_MAP.md`](MODULE_MAP.md) lists the `src/` folders and key shared modules.
**Pre-trim text:** [`archive/AGENTS_ARCHIVE_2026-12-29.md`](archive/AGENTS_ARCHIVE_2026-12-29.md) keeps the full earlier file, including rationale and history trimmed here.

Propose reusable process improvements by messaging Chief of Staff: generic ones go to the framework repo `Homelab/grok-bot-framework` through its CONTRIBUTING process, and Tim-specific ones go in the matching `Homelab/project-team` layer file. The pinned clone is read-only; never edit it, and do not keep improvements only in this file.

---

## Project-specific context

Get The Hay Out v2 is the pasture and grazing PWA. Vanilla JS, Vite, Supabase, GitHub Pages. Live app: `https://getthehayout.com/`. v1 is a separate repo, `get-the-hay-out`.

**Hard constraints**
- Schema first. A new field needs a numbered SQL migration, then the entity `FIELDS` and shape mappers, then feature code. Never add a UI field without a Supabase column.
- A migration file on disk is not applied (see Migration Execution Rule).
- Offline-first. Writes go through the store and sync queue. No direct Supabase writes from feature code.
- No `innerHTML`. Compute on read. Scoped changes only.
- `main` deploys after the GitHub mirror publish. Do not force-push.

**Docs layout**
- Domain specs: `V2_SCHEMA_DESIGN.md`, `V2_UX_FLOWS.md`, `V2_APP_ARCHITECTURE.md`, `V2_CALCULATION_SPEC.md`, `V2_INFRASTRUCTURE.md`, `V2_DESIGN_SYSTEM.md`, `V2_MIGRATION_PLAN.md`, `V2_BUILD_INDEX.md`.
- Backlog stays in `OPEN_ITEMS.md`. Do not copy it into `PROJECT_STATUS.md`.
- Current session briefs live in `session_briefs/`; completed ones move to `archive/session_briefs/`. New briefs use `profiles/software-project/templates/session-brief.template.md` from the shared rules. Older issue specs are in `archive/github/issues/`; `github/issues/` holds only what is still open there.
- Schema: the released ceiling is `RELEASED_SCHEMA_VERSION` in `src/data/schema-release.js` (`HELD_SCHEMA_VERSIONS` lists held versions). Prod schema state is recorded in `PROJECT_STATUS.md`. Do not rely on a stamp written in a doc.

---

## Ownership

- **GTHO Design** owns design, prioritization, living status, docs and briefs: `V2_*.md`, `GTHO_V1_FEATURE_AUDIT.md`, `OPEN_ITEMS.md`, `PROJECT_STATUS.md`, `DOCS_MAP.md`, `MODULE_MAP.md`, `AGENTS.md`, `session_briefs/` and specs. Design never pushes.
- **GTHO Build** owns implementation: code under `src/`, `tests/` and `supabase/` (including each function's `RUNBOOK.md`), plus one `PROJECT_CHANGELOG.md` row per change. Build does not invent design decisions and does not edit design docs, `OPEN_ITEMS.md` or `PROJECT_STATUS.md` unless the handoff says so. Build does not take docs-only pull requests.
- **Homelab Git Bridge** is the only pusher to Forgejo. It opens and manages docs-only pull requests, manages and merges pull requests, and never force-pushes or pushes directly to `main`.
- **Shared:** anyone may log in `IMPROVEMENTS.md`. A completed `TASKS.md` item is checked in the same session.

Ready-for-build gate (shared rules): Design does not present an increment as ready, and Orchestrator does not start a build, until Build can implement it without inventing anything in scope.

## Git Workflow

- **Mode:** framework Mode B (feature branch and pull request on Forgejo). Writer machine OmarchyHomelab, clone `/home/tim/Work/GTHO-v2`.
- **Canonical remote:** `https://git.sarnford.com/Homelab/GTHO-v2.git`.
- **Publish mirror:** GitHub `tim-getthehayout/GTHO-v2`, one-way. After Forgejo `main` updates, Homelab Git Bridge publishes a fast-forward update to GitHub `main`, and `.github/workflows/deploy.yml` deploys GitHub Pages. Never develop on GitHub or push GitHub changes back onto Forgejo. A Forgejo merge is not live until the Pages workflow succeeds.
- GTHO Build commits implementation on a feature branch made from `main`. Each feature gets a Forgejo pull request into `main`. Every **code** pull request body must carry a docs block (see Docs map rule).
- When Build reports an implementation pull request ready, it notifies Homelab Git Bridge and Orchestrator; do not wait for Tim or Design to ask.
- After cloning, run `git config core.hooksPath .githooks` once to activate the orphan-flip hook (OI-0148).
- **Never use worktree isolation** (`isolation: "worktree"`).

### Streams, branches and merges

- Up to two GTHO streams may run at once on non-overlapping feature areas (files). Each stream keeps one active branch. Tim approved a trial of two parallel streams, starting after this trim lands, with all other rules unchanged; Orchestrator compares the results and brings Tim a keep-or-revert decision.
- Independent items may be worked in parallel. There is no one-PR-open-at-a-time limit (lifted 2026-12-04).
- One owner per pull request. Merges go one at a time, fast-forward only.
- Settle open questions before marking a brief ready for build; late additions wait for the next pull request. Bundle doc updates into the related code pull request.

## Rollback

A bad Pages release is undone through a revert pull request into Forgejo `main`, then the one-way mirror publish. Never force-push and never push directly to `main`. Revert the specific pull request or merge commit that caused the problem, not `main` itself. Homelab Git Bridge or GTHO Build may open the revert; Bridge manages and merges it. After the deploy, confirm the header build stamp matches the revert commit's short sha after a hard refresh.

---

## GTHO standing rules

- **Build stamp:** if a change ships to the live app, name the build stamp to confirm. The header shows `bYYYY-MM-DD.HHMM-<shortsha>` (`data-testid="header-build-stamp"`); the short sha is the commit that deploy built. Do not call the work visible until that stamp is on the device after a hard refresh.
- **Schema-release checklist:** after a release pull request bumps `RELEASED_SCHEMA_VERSION`, redeploy `gtho-mcp` (`--no-verify-jwt`), `gtho-onboarding` (verify_jwt true) and every other edge function that checks the ceiling, so Farm Assistant and guided setup do not hit `schema_ahead`. Run `node scripts/check-release-ceiling.mjs --function <name>` before each deploy. Each deploy is on Tim's go-live card. Detail: `supabase/functions/gtho-onboarding/RUNBOOK.md` section 8 and `supabase/functions/gtho-mcp/RUNBOOK.md`.
- **Privacy:** no real personal emails or secrets in briefs, repo files, pull requests, tests, fixtures or screenshots. Use `@example.com` only.
- **Color is never the only cue:** UI status indicators, badges and errors pair color with a distinct shape, icon or text label (Tim has trouble telling some colors apart).
- **Tests:** the suite runs in both UTC and America/New_York for zone-sensitive changes. Tests run on Orchestrator's box, not on OmarchyHomelab.
- **Calculations available to the assistant (Tim t2103u, 2026-12-10, standing rule):** "All calculations done in the app should be available to the assistant. By feed I also mean dm from pasture and stored feed for livestock". Design: a brief that adds or changes a calculated value names its registry id and the `gtho-mcp` read tool (or existing tool block) that returns it. Build: a PR is not done until that value is readable by the assistant through the same registered calc, or the calc's `connector` metadata says `planned` with an OI and phase (allowed only while OI-0297 is open). Brief: `session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md`.
- **Farmer-facing copy (Tim t2470u, t2474u, 2026-12-14, standing rule):** everywhere the farmer sees or hears GTHO (screens, guided-setup chat and cards, connector-facing cards), values are shown the way a farmer would say them. The source of truth is `bots/templates/gtho-onboarding/GENERAL_RULES.md`; follow it rather than restating it here. Precedents: OI-0271 (screens show the `landUseLabel` label, never the raw stored value) and OI-0312 item 3 (settings numbers rounded to the Settings display precision). Reviews check it: GTHO Design's review of any PR that changes farmer-visible text checks it against GENERAL_RULES.md, and Build checks it before reporting a PR ready.
- **Release notes (What's new):** a PR that changes something a farmer sees or does adds its plain-language highlights to `src/data/release-notes.js`, on the entry for the ship date when one exists, otherwise as a new entry at the top with that date. A PR with no farmer-visible change (tests, CI, refactor, docs, connector-only, held migrations) adds nothing, so the release key stays the same and no "App updated" notice is shown. Adding or changing a line on an existing same-day entry re-shows the "App updated" toast; edit same-day lines only for farmer-visible changes. Highlights follow `GENERAL_RULES.md`: farm words, dates as "December 20, 2026", screen labels as the screens show them, no ids, SHAs, file names, table names or codes. Never edit or reorder a shipped entry's `id`. Design reviews this. It is not a CI gate.

---

## Implementation Rules

### IDs and Data Shape

- All IDs: `crypto.randomUUID()`, stored as native `uuid` in Supabase.
- camelCase in JS, snake_case in Supabase; entity files map with `toSupabaseShape()` / `fromSupabaseShape()`.
- Metric internally; `src/utils/units.js` handles display conversion.

### Schema-First Development

Every data change starts with a migration SQL file, then the entity file (`FIELDS`, `validate()`, shape mappers), then the store getter/action, then feature code, then a test. Never add a UI field without a matching Supabase column.

### Migration Execution Rule — Write + Run + Verify

A migration file in `supabase/migrations/` is not applied until it is run. Writing the file is not enough; unapplied columns and policies cause silent sync failures (origin OI-0053).

1. Write `supabase/migrations/NNN_description.sql`.
2. Execute it against Supabase (or hand Tim the SQL if this session cannot reach the project). Applying a migration on prod needs Tim's card and a verified backup.
3. Verify the change landed (`information_schema.columns` for new columns, or the equivalent check for tables, policies or functions).
4. Report the verification in the commit message: "Migration NNN applied and verified".

If step 2 or 3 fails, fix the migration before entity or feature code.

### Data Mutation Pattern

All mutations go through the store. Never mutate state directly from feature code: `store.addEvent(data)` // validate → mutate → persist → queue sync → notify subscribers.

### Compute on Read

Derived values (DMI, NPK, cost, status, days on pasture) are never stored; they are computed via registered calculations (V2_CALCULATION_SPEC.md). Each reaches the assistant through a named read that calls the same registered calc.

### Logging

No `console.error` in feature code. Use `logger.error(category, message, context)` from `src/utils/logger.js`. `console.*` is only acceptable in `logger.js` and test files.

### No innerHTML

All dynamic content uses the DOM builder (`el()`, `text()`, `clear()`).

### File Organization

See [`MODULE_MAP.md`](MODULE_MAP.md). In short: `src/entities/` one file per table; `src/features/` by domain; `src/data/` store and sync; `src/ui/` DOM builder, sheets, router, header; `src/utils/` helpers; `supabase/migrations/` numbered SQL; `tests/unit/` Vitest; `tests/e2e/` Playwright.

### Code Quality Checks (before every commit)

1. `npx vitest run` — all unit tests pass.
2. No `innerHTML` assignments with dynamic content.
3. Every entity export includes `FIELDS`, `create()`, `validate()`, `toSupabaseShape()`, `fromSupabaseShape()`.
4. Every store action follows validate → mutate → persist → queue sync → notify.
5. No hardcoded English — all user-facing strings use `t()`.
6. Every new migration file must: (a) end with `UPDATE operations SET schema_version = N;` (b) add a `BACKUP_MIGRATIONS` entry in `src/data/backup-migrations.js` — no-op is fine: `N-1: (b) => { b.schema_version = N; return b; },` (c) if the migration adds a table or FK, update V2_MIGRATION_PLAN.md §5.3 and §5.3a. (d) if the migration adds a public table, it must also create the restrictive `connector_onboarding_live` policy on it (`AS RESTRICTIVE FOR ALL TO authenticated`, the same `USING` / `WITH CHECK` as migration 065), and its harness must assert that every public base table has that policy (#437 PR D, brief §13 ruling 7). See V2_MIGRATION_PLAN.md §5.11a. "Always do it, no judgment calls."
7. **Store call param-count check:** every `add()` has 5 params (`entityType, record, validateFn, toSupabaseFn, table`), every `update()` 6 (`entityType, id, changes, validateFn, toSupabaseFn, table`), every `remove()` 3 (`entityType, id, table`). Missing sync params save to localStorage but never sync (OI-0050).

8. **Disposable SQL runners (same list as the Pages workflow):** run every `tests/sql/run-*.mjs` named in `.github/workflows/deploy.yml` under "Disposable unit RLS and integrity SQL tests", with `PGLITE_MODULE` pointing at `@electric-sql/pglite@0.5.15`. Unit tests do not run these files, so a catalog or migration mismatch can pass `npx vitest run` and still fail CI.

### E2E Testing — Verify Supabase, Not Just UI

After any write in an e2e test, query Supabase directly to confirm the record exists. The app reads from localStorage first, so a broken sync path is invisible to UI-only assertions.

```js
const { data } = await supabase.from('table_name').select('id').eq('id', expectedId);
expect(data).toHaveLength(1);
```

## Invention Required — Stop and Flag

If work needs a design that is not in the design docs or a session brief, do not invent it. Add an `OPEN_ITEMS.md` entry with status `open — DESIGN REQUIRED, do not build`, list the questions, and continue with fully spec'd items. UI, data model and flow decisions need Tim's approval. When in doubt, flag it.

## Architecture Audit — Before Every Commit

1. **Entity ↔ Schema alignment:** every `FIELDS` entry has a matching column and type; `sbColumn` names match SQL exactly.
2. **Shape round-trip:** `fromSupabaseShape(toSupabaseShape(record))` returns the original.
3. **Store ↔ Entity alignment:** every store entity type has an entity file; store actions validate before persisting and map before syncing.
4. **Doc ↔ Code alignment:** flag deviations from the design docs in `OPEN_ITEMS.md`; don't silently diverge.
5. **Calc registry:** every formula has a `registerCalc()` call with matching metadata. Every registered calc carries `connector` metadata (`tools`, `folded` or, while OI-0297 is open, `planned`). `tests/unit/calc-catalog-sync.test.js` must pass: registry ids == V2_CALCULATION_SPEC §4 entry ids, the generated §4.0 block is current (`scripts/gen-calc-index.mjs`), and registry ⇄ connector `calc_ids` agree.
6. **Pure-insert flow invariants (OI-0115):**
   - `grep -rn "update('events'" src/features/events/submove.js` — must return 0 matches. Sub-move Open, Sub-move Close and Advance Strip must not touch the parent event.
   - A subscription handler that writes to the store must guard against phantom firing after a re-render: check `elem.isConnected`, and compare with the render-time snapshot to reject no-op phantom events.
   - **Live-remaining consumers (OI-0139):** every consumer calls `getLiveRemainingForMove(eventId)` in `src/calcs/feed-state.js`. The strict-`>` rule is load-bearing.
     - `grep -nE "lastCheckUnits != null \?" src/features/feed/check.js` — must return 0 matches.
     - `grep -nE "\.localeCompare\(fcStamp\)|> fcStamp|>= fcStamp" src/calcs/feed-state.js` — at least one strict-`>` match and zero `>=` matches.
     - `grep -rn "getLiveRemainingForMove" src/` — every surface that needs live-remaining shows up here; import the helper rather than re-deriving it.
   - **Multi-window paddock disambiguation (OI-0140):** never use `[0]` on an unsorted localStorage-backed array to pick a `location_id`. Sort by `(date_opened, time_opened)` descending (null `time_opened` → `00:00`), default to the most recently opened, and offer a picker when there is more than one.
     - `grep -n "activePWs\[0\]" src/features/feed/` — must return 0 matches.
7. **Derived-on-read invariants (OI-0117, OI-0133):**
   - `grep -rn "events\.date_in\|events\.time_in" src/` — must return 0 matches.
   - `grep -rn "\.dateIn\|\.timeIn" src/` — allowed hits are only `src/features/events/event-start.js`, `src/calcs/feed-forage.js`, `src/features/events/feed-entry-inline-form.js`, form-field names (`inputs.dateIn`, `state.dateIn`), v1 migration parsing and comments. Otherwise use `getEventStart(eventId)` / `getEventStartDate(eventId)`.
   - `grep -rn "groups\.farm_id\|g\.farm_id" src/` — allowed hits are only the `BACKUP_MIGRATIONS[31]` rule body in `src/data/backup-migrations.js` and its adjacent comment.
   - `grep -rn "\.farmId" src/entities/group.js src/features/animals/index.js src/features/animals/{screen,filters,groups,list,forms,detail,weights,reproduction,managers,state}/` — must return 0 matches aside from comments. No read of `group.farmId` is allowed — use `getGroupCurrentFarm(groupId)` in `src/data/store.js` instead.
8. **Sync-indicator semantics (OI-0141):** the indicator reports push and pull state, and each state has its own icon and words as well as color. Tapping it triggers a pull, not Settings.
   - `grep -rn "navigate('#/settings')" src/ui/header.js` — must return 0 matches.
   - `grep -rn "getLastPulledAt" src/` — must appear in `src/data/pull-remote.js` and `src/ui/header.js`; a new sync indicator surface consumes `getLastPulledAt()`.

### Corrections to Already-Built Code

Log corrective work on committed code in `OPEN_ITEMS.md` before starting: what is wrong, which spec it violates, the correct behavior, and the files affected.

## Export/Import Spec Sync Rule

Any change to the shape of app state (new table, column or entity field, renamed or removed field, JSONB shape change, schema version bump) can break backup/restore (CP-55 export, CP-56 import).

1. Design flags it in the spec as "impacts CP-55/CP-56 spec", saying what changes in the export payload and whether CP-56 needs a migration rule for older backups.
2. Build checks that the flag is present and the CP-55/CP-56 specs reflect it; if not, add an `OPEN_ITEMS.md` entry before committing.
3. Drift is corrected in the same commit, or deferred with an `OPEN_ITEMS.md` entry naming the follow-up.

## Fix Root Causes, Not Symptoms

Fix the root cause. Do not overload existing fields, skip schema changes or use workarounds unless Tim chooses that path after seeing the options (root cause fix vs workaround and what it sacrifices).

## Doc Ownership

See Ownership above.

### OPEN_ITEMS.md Closure Discipline

All three apply at commit time.

1. **Piggyback:** when a fix closes an OI, grep `OPEN_ITEMS.md` for siblings on the same path, feature or symbol, and close any the same change resolves.
2. **Orphan-flip:** a commit whose message cites `OI-NNNN` must stage an `OPEN_ITEMS.md` edit in the same commit (enforced by the `.githooks/commit-msg` hook).
3. **Downstream-moot sweep:** when a commit drops a table, renames a column, deletes a file, bumps `schema_version` or adds a `BACKUP_MIGRATIONS` rule, close now-moot OIs that name the retired symbol, with a "made moot by OI-NNNN / migration NNN" note.

When a session brief has `## OPEN_ITEMS changes`, apply them to `OPEN_ITEMS.md` before implementation.

### Docs map rule (OI-0231)

`DOCS_MAP.md` maps each code area (`src/`, `supabase/`, `scripts/`, `.github/`, `.githooks/`) to the base-doc sections, calculation ids and briefs that describe it.

- Every **code** pull request body must carry a **docs block** that has either:
  - a concrete docs link (a docs pull request number, a docs tip SHA or branch, or a session brief path), or
  - a line starting `Docs unaffected` plus the reason (preferred form: `Docs unaffected because <reason>.`).
- `PROJECT_CHANGELOG.md` alone does not count, and neither does `OPEN_ITEMS.md` alone.
- Homelab Git Bridge refuses to open or merge a code pull request without one.
- Orchestrator checks for the block before any merge card.
- Design PASS comments always include the block (agreed 2026-11-24).
- A CI check will enforce it (OI-0231 Build task, not built yet). Until then the check is manual.
- A new top-level code area or `src/features/` folder gets a `DOCS_MAP.md` row in the same pull request.
- Monthly docs drift check: GTHO Design, on the 1st of each month (about 9 AM ET), compares the docs against code changed on `main` that month using `DOCS_MAP.md`, prepares a docs-only fix branch when anything drifted, and sends it to Orchestrator for Tim's land yes.

### Docs rotation and read rule

- **Monthly rotation (owner: GTHO Design).** On the first docs commit of a new month, GTHO Design rotates older material out of the live files. Moved text is copied verbatim, never edited.
  - `PROJECT_CHANGELOG.md` keeps only rows dated in the current month. Rows from earlier months move to `archive/PROJECT_CHANGELOG_ARCHIVE_YYYY-MM-DD.md`, named for the rotation date (as in `archive/PROJECT_CHANGELOG_ARCHIVE_2026-12-21.md`).
  - `OPEN_ITEMS.md` keeps open, queued, in-progress, parked and deferred items, plus items closed in the current month. Items closed, shipped, resolved or superseded before the current month, with their summary-table rows, move to `archive/OPEN_ITEMS_ARCHIVE_YYYY-MM-DD.md`.
  - Each rotation adds a pointer line at the top of the live file linking the new archive, and keeps the earlier pointer lines.
- **Reading large docs.** Do not read `PROJECT_CHANGELOG.md`, `OPEN_ITEMS.md` or the `V2_*.md` specs end to end. Search them with `rg` (or the grep tool), then read only the matching section by heading or line range (`sed -n`, or Read with offset and limit). Look for older changelog rows and closed items in `archive/`.
- An item's text may still say "awaiting merge" after it merged. Judge closure from `main` history and `PROJECT_STATUS.md`, not from that wording alone.

## Scoped Changes Only

Only modify the files needed for the requested change. Do not refactor, rename or reformat surrounding code unless explicitly asked.

## Known Traps (v1 lessons)

- Missing sync calls after a state mutation; UI fields without Supabase columns; duplicate function definitions silently overwrite each other; mutations that forget to notify subscribers; unit confusion (store metric, display converted).
- **FK-ordering in backup restore:** wholesale delete/insert (CP-56 import, migration tooling, fixtures) follows FK-dependency order in V2_MIGRATION_PLAN.md §5.3a (parents first for inserts, children first for deletes; self-referential `animals`, `events` use the two-pass pattern). A schema change that adds a table or FK updates §5.3a in the same commit.
- **PostgREST returns `numeric`/`decimal` as strings.** `fromSupabaseShape(row)` coerces every `numeric` or `integer` field with `Number()`. Reference: `src/entities/animal-treatment.js` (the old reference `src/entities/event-observation.js` was dropped with `event_observations` in migration 029). Round-trip test required per new numeric column (OI-0103 → OI-0106).
- **Phantom `change` / `blur` events on teardown-replaced inputs** can corrupt the store. Handlers that write to the store guard with `if (!elem.isConnected) return;` and a value-identity check against the render-time snapshot (OI-0115).
- **Two stored columns for one derivable fact = silent drift.** Derive on read; do not also store it on the parent (OI-0117).
- **Backdated event entries must NEVER feed the group-window split changeDate.** The historical date belongs on the entity row only; the split call always uses today via `new Date().toISOString().slice(0, 10)` (OI-0137). Grep contracts (all three must return 0 matches):
  ```bash
  grep -rnE "maybeSplitForGroup\([^,]+, (cullDate|calvingDate|weighDate|dateInput\.value|date[^A-Z])" src/features/
  grep -rnE "splitGroupWindow\([^,]+, [^,]+, (cullDate|calvingDate|weighDate|dateInput\.value)" src/features/
  grep -rnE "closeGroupWindow\([^,]+, [^,]+, (cullDate|calvingDate|weighDate|dateInput\.value)" src/features/
  ```
