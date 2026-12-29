# AGENTS.md archive — pre-trim copy (2026-12-29)

Verbatim copy of `AGENTS.md` as it stood on Forgejo `main` `d019fdc1`, before the Step 4 trim (cleanup step 5). Kept so no rule text, rationale or history is lost. The current rulebook is [`AGENTS.md`](../AGENTS.md); where the two differ, `AGENTS.md` and the shared rules it points to win.

---

# AGENTS.md — GTHO v2

This file adapts the shared Project Framework for this specific project.
Shared process rules (roles, ownership, handoff, delivery gates, session protocol) come from the pinned framework clone `/home/tim/Work/grok-bot-framework-pinned` at tag `v1.3.1` (`Homelab/grok-bot-framework`), and the layer files in `Homelab/project-team` (`PERSON_RULES.md`, `TEAM_RULES.md`). The shared process file is `profiles/software-project/AGENTS.md`. Team roster and instance values live in `Homelab/project-team` (`TEAM.md`, `PLATFORM.md`). Domain content and implementation rules live here.

Implementation handoffs follow that framework’s ready-for-build gate: GTHO Design does not present an increment as ready, and Orchestrator does not start a build, until GTHO Build can implement it without inventing anything in scope.

**Living status document:** `PROJECT_STATUS.md` (read this first at the start of every conversation or Build session).
**Framework reference:** the pinned framework clone `/home/tim/Work/grok-bot-framework-pinned` at tag `v1.3.1` (`Homelab/grok-bot-framework`), and the layer files in `Homelab/project-team` (`PERSON_RULES.md`, `TEAM_RULES.md`). Shared process lives there; do not copy it into this file.

**Team**
- Design bot: GTHO Design
- Build bot: GTHO Build
- Git Bridge: Homelab Git Bridge
- Orchestrator: Orchestrator

**Git setup**
- Mode: B (feature branch and pull request)
- Writer machine: OmarchyHomelab
- Clone path: `/home/tim/Work/GTHO-v2`
- Canonical remote: `https://git.sarnford.com/Homelab/GTHO-v2.git`
- Publish mirror: GitHub `tim-getthehayout/GTHO-v2` (one-way). After Forgejo `main` updates, Homelab Git Bridge publishes a fast-forward update to GitHub `main` so `.github/workflows/deploy.yml` can deploy GitHub Pages to `https://getthehayout.com/`. Do not develop on GitHub or push GitHub changes back onto Forgejo.

Propose reusable process improvements by messaging Chief of Staff: generic ones go upstream to `Homelab/grok-bot-framework` through its CONTRIBUTING process, and Tim-specific ones go in the matching `Homelab/project-team` layer file (`PERSON_RULES.md`, `TEAM_RULES.md`). Never edit the pinned clone; do not keep them only in this file.

This file is the project rulebook.

---

## Project-specific context

**What this project is**
Get The Hay Out v2 is the pasture and grazing PWA. Vanilla JS, Vite, Supabase, GitHub Pages. Live app: `https://getthehayout.com/`. `https://tim-getthehayout.github.io/GTHO-v2/` redirects there. v1 is a separate repo, `get-the-hay-out`.

**Hard constraints / priorities**
- Schema first. A new field needs a numbered SQL migration, then the entity `FIELDS` and shape mappers, then feature code. Never add a UI field without a Supabase column.
- A migration file on disk is not applied. Run it against Supabase in the same session, or hand Tim the SQL if this session cannot reach the project. Verify the columns before calling the work done.
- Offline-first. Writes go through the store and sync queue. No direct Supabase writes from feature code.
- No `innerHTML`. Compute on read. Scoped changes only.
- `main` deploys after the GitHub mirror publish. Do not force-push.

**Key working notes**
- Domain specs stay where they are: `V2_SCHEMA_DESIGN.md`, `V2_UX_FLOWS.md`, `V2_APP_ARCHITECTURE.md`, `V2_CALCULATION_SPEC.md`, `V2_INFRASTRUCTURE.md`, `V2_DESIGN_SYSTEM.md`, `V2_MIGRATION_PLAN.md`, `V2_BUILD_INDEX.md`.
- Backlog stays in `OPEN_ITEMS.md`. Do not copy it into `PROJECT_STATUS.md`. Status points at the open items that matter this session.
- Session briefs live in `session_briefs/`. New briefs use `profiles/software-project/templates/session-brief.template.md` in the pinned framework clone `/home/tim/Work/grok-bot-framework-pinned` at tag `v1.3.1` (`Homelab/grok-bot-framework`), and the layer files in `Homelab/project-team` (`PERSON_RULES.md`, `TEAM_RULES.md`). Implementation specs live in `github/issues/` (this project does not use a `specs/` folder).
- Current schema stamp is 41. Orchestrator's read-only live check on 2026-11-10 found `operations.schema_version = 41`, with objects from migrations 037 (`batch_location_balances`, `batch_moves`, `event_feed_entries.source_location_id`) and 040 (the `assistant_*` tables) present. Checked-in migrations run through `041_assistant_discard_empty_start.sql`. The Supabase migration ledger lists only through 035, because 036–041 were applied outside the ledger; trust the stamp and the objects, not the ledger. The next migration is 042, stamping 42 (OI-0214 FA-10b, written but not applied until Tim approves and a backup is taken). History: 038 was applied and verified 2026-11-04, and 039 on 2026-11-06.

---

## Framework process rules (do not remove)

The following process rules apply unless this project explicitly overrides them. Fuller detail is in `profiles/software-project/AGENTS.md` in the pinned framework clone `/home/tim/Work/grok-bot-framework-pinned` at tag `v1.3.1` (`Homelab/grok-bot-framework`), and the layer files in `Homelab/project-team` (`PERSON_RULES.md`, `TEAM_RULES.md`).

### Roles and ownership
- **GTHO Design** owns design, prioritization, living status, and session briefs/specs.
- **GTHO Build** owns concrete implementation (files, commands, configs) and does not invent design decisions.
- **Homelab Git Bridge** lands doc-only changes it is handed, and it also manages and merges pull requests (docs-only pull requests it opens, and implementation pull requests GTHO Build opens). It checks that pushed branches are intact when asked, and verifies `main` after a merge with `git ls-remote`. It does not invent design, never force-pushes, and does not push while GTHO Build is editing the repo.
- **Git** is the durable handoff medium between the two and between machines.

GTHO Build does not edit design docs, `OPEN_ITEMS.md`, or `PROJECT_STATUS.md` unless the handoff says to. A docs-only handoff is not that exception: send docs-only pull requests to Homelab Git Bridge, not GTHO Build. GTHO Design does not treat an unimplemented idea as shipped.

### Session start
1. Read the latest `PROJECT_STATUS.md`.
2. Read this `AGENTS.md`.
3. Surface relevant open items.
4. Confirm the session goal before making changes.

If `PROJECT_STATUS.md` is missing or empty, stop and run the scaffold in `profiles/software-project/SKILL.md` in the pinned framework clone `/home/tim/Work/grok-bot-framework-pinned` at tag `v1.3.1` (`Homelab/grok-bot-framework`), and the layer files in `Homelab/project-team` (`PERSON_RULES.md`, `TEAM_RULES.md`). Do not invent the status.

### Handoff
Design decisions and requirements are written into `PROJECT_STATUS.md` and/or a session brief or spec, then committed. GTHO Build is pointed at those docs with a focused prompt. After implementation, return to the Grok chat to review and update status.

Build prompt shape:

> Read PROJECT_STATUS.md and the latest session brief. Implement the changes described. Follow AGENTS.md. Do not invent design decisions.

#### Handoff to implementation (GTHO Build)

1. Write or update the session brief before handoff.
2. Update living status in `PROJECT_STATUS.md` before handoff.
3. Hand off with an explicit prompt that includes the delivery gates.
4. After implementation, return the report to GTHO Design.
5. After a Pages deploy, update living status and name the build stamp.
6. If the work cites an `OI-NNNN`, update `OPEN_ITEMS.md` in that same commit.

### Delivery gate
Update living status and open items. Do not leave unspecified design questions silent. Prefer scoped changes.

Design side, before the session is done:
- Living status updated with decisions made this session.
- Open items added, closed, or updated.
- A session brief or spec committed if implementation work was defined.
- Process improvements noted for the framework, not buried only in domain docs.

Implementation side, before the task is done:
- Only the requested changes were made.
- Status or related docs updated if the task required it.
- Clear commit message.
- Unspecified design questions flagged, not silently decided.
- If the change ships to the live app, tell Tim the build stamp to confirm. The header shows `bYYYY-MM-DD.HHMM-<shortsha>` (`data-testid="header-build-stamp"`). The short sha is the commit that deploy built. Do not call the work visible until that stamp is on the device after a hard refresh.

### Continuous improvement
Propose reusable process improvements right away by messaging Chief of Staff (and telling Orchestrator if an exclusive edit is needed): generic ones go upstream to `Homelab/grok-bot-framework` through its CONTRIBUTING process, and Tim-specific ones go in the matching `Homelab/project-team` layer file (`PERSON_RULES.md`, `TEAM_RULES.md`). Never edit the pinned clone. Project-specific lessons stay here. Do not copy shared process into this file.

---

## GTHO overrides

These extend the rules above. They do not replace them.

- GTHO Design replaces the old Cowork role. GTHO Build replaces the old Claude Code role.
- GTHO Design edits `V2_*.md`, `OPEN_ITEMS.md`, `github/issues/` specs, `V2_BUILD_INDEX.md`, and `PROJECT_STATUS.md`.
- GTHO Build updates `PROJECT_CHANGELOG.md` (one row per change) and code under `src/`, `tests/`, and `supabase/`.
- Homelab Git Bridge never pushes to `main`; its doc-only changes go through a pull request like any other (see Git Workflow). It manages and merges both docs-only and implementation pull requests. It does not edit code.
- Either role may log in `IMPROVEMENTS.md`. A completed `TASKS.md` item is checked in the same session.
- A commit that cites `OI-NNNN` must also update `OPEN_ITEMS.md` in that commit. Close sibling items on the same path or symbol in that commit. A schema bump or dropped column closes now-moot items that name the retired symbol.
- After a Pages deploy, name the build stamp Tim should see in the header. Match the short sha from the successful deploy, not the last local commit if deploy failed.
- **Calculations available to the assistant (Tim t2103u, 2026-12-10, standing rule):** "All calculations done in the app should be available to the assistant. By feed I also mean dm from pasture and stored feed for livestock". Design: a brief that adds or changes a calculated value names its registry id and the `gtho-mcp` read tool (or existing tool block) that returns it. Build: a PR is not done until that value is readable by the assistant through the same registered calc, or the calc's `connector` metadata says `planned` with an OI and phase (allowed only while OI-0297 is open). Brief: `session_briefs/CALCS_AVAILABLE_TO_ASSISTANT_2026-12-10.md`.
- **Farmer-facing copy (Tim t2470u, t2474u, 2026-12-14, standing rule):** everywhere the farmer sees or hears GTHO (screens, guided-setup chat and cards, connector-facing cards), values are shown the way a farmer would say them. The source of truth is `bots/templates/gtho-onboarding/GENERAL_RULES.md`; follow it rather than restating it here. Precedents: OI-0271 (screens show the `landUseLabel` label, never the raw stored value) and OI-0312 item 3 (settings numbers rounded to the Settings display precision). Reviews check it: GTHO Design's review of any PR that changes farmer-visible text checks it against GENERAL_RULES.md, and Build checks it before reporting a PR ready.
- **Release notes (What's new):** a PR that changes something a farmer sees or does adds its plain-language highlights to `src/data/release-notes.js`, on the entry for the ship date when one exists, otherwise as a new entry at the top with that date. A PR with no farmer-visible change (tests, CI, refactor, docs, connector-only, held migrations) adds nothing, so the release key stays the same and no "App updated" notice is shown. Adding or changing a line on an existing same-day entry re-shows the "App updated" toast; edit same-day lines only for farmer-visible changes. Highlights follow `GENERAL_RULES.md`: farm words, dates as "December 20, 2026", screen labels as the screens show them, no ids, SHAs, file names, table names or codes. Never edit or reorder a shipped entry's `id`. Design reviews this. It is not a CI gate.

---

## Implementation rules

Moved here from `CLAUDE.md` on 2026-10-04. The April 2026 UI sprint is retired. Do not read `UI_SPRINT_SPEC_RETIRED_2026-05-04.md` as current work.

## Git Workflow

- **Mode:** framework Mode B (feature branch and pull request on Forgejo).
- **Writer:** OmarchyHomelab, clone `/home/tim/Work/GTHO-v2`. Homelab Git Bridge is the only pusher to Forgejo.
- **Canonical remote:** `https://git.sarnford.com/Homelab/GTHO-v2.git`
- **Publish mirror:** GitHub `https://github.com/tim-getthehayout/GTHO-v2.git`. One-way only, after Forgejo `main` updates. Never develop on GitHub. Never push GitHub changes back onto Forgejo.
- **Deploy:** GitHub Actions workflow (`.github/workflows/deploy.yml`) runs lint → test → build → deploy to GitHub Pages when GitHub `main` is updated by the mirror publish. Site at `https://getthehayout.com/` (`https://tim-getthehayout.github.io/GTHO-v2/` redirects there). Feature branches do not deploy. A Forgejo merge is not live until the GitHub Pages workflow succeeds.
- **GTHO Design** never pushes. It writes the session brief. Homelab Git Bridge commits doc-only updates (session briefs, living status, schema-stamp notes, design docs) through a Forgejo pull request.
- **GTHO Build** commits implementation (code under `src/`, `tests/`, and `supabase/`, plus the matching `PROJECT_CHANGELOG.md` row) on a feature branch made from `main`. Do not hand GTHO Build a docs-only PR. Feature branches do not deploy.
- **Pull request:** each feature gets a Forgejo pull request into `main`. Homelab Git Bridge manages and merges it. Every **code** pull request body must carry a docs block (see Docs map rule below).
- **Homelab Git Bridge** lands doc-only changes, checks that pushed branches are intact when asked, and verifies Forgejo `main` after a merge with `git ls-remote`. Its doc-only changes also go through a Forgejo pull request into `main`; it does not push directly to Forgejo `main` and never force-pushes. After a successful Forgejo merge, it publishes a fast-forward update of `main` to the GitHub mirror so Pages can deploy.
- A docs-only pull request is opened and managed by Homelab Git Bridge, not GTHO Build.
- When GTHO Build has opened an implementation pull request and reports it ready to merge, it notifies Homelab Git Bridge and Orchestrator automatically. Do not wait for Tim or GTHO Design to request that handoff. Homelab Git Bridge then manages and merges the pull request.
- **`main` protection (intended setting):** Forgejo requires a pull request into `main` (0 approvals), no force-pushes, and no deletion. GitHub `main` accepts fast-forward mirror publishes from Homelab Git Bridge only; no force-pushes, no deletion, and no GitHub pull request used as a second source of history.
- Commit after each completed checkpoint or substantive edit
- **Never use worktree isolation** (`isolation: "worktree"`)
- After cloning, run `git config core.hooksPath .githooks` once to activate the orphan-flip enforcement hook (OI-0148 — `commit-msg` hook that fails any commit referencing `OI-NNNN` without staging `OPEN_ITEMS.md`; bypass with `--no-verify` when an OI is mentioned but not being closed).

## Rollback

A bad Pages release is undone the same way a good one ships: through a Forgejo pull request into `main`, then a one-way mirror publish to GitHub. Never force-push and never push directly to Forgejo `main`.

- Identify the merge that caused the problem. Open a revert of that specific pull request / merge commit on Forgejo. If several stacked changes shipped together, revert that specific merge, not `main` itself.
- Homelab Git Bridge or GTHO Build may open the revert pull request. Homelab Git Bridge manages and merges it, then publishes the fast-forward to GitHub.
- The GitHub mirror update of `main` triggers the existing GitHub Actions deploy workflow (`.github/workflows/deploy.yml`): lint → test → build → deploy to GitHub Pages.
- After the deploy succeeds, confirm the header build stamp (`data-testid="header-build-stamp"`, format `bYYYY-MM-DD.HHMM-<shortsha>`) matches the revert commit's short sha after a hard refresh. Do not call the app rolled back until that stamp is visible.
- If the deploy workflow fails, GitHub Pages stays on the last successful build, so users keep the previous app until a good `main` deploy finishes.
- There is no "restore yesterday" button and no way to republish without a new commit on `main`. The revert pull request is the rollback.

## Design Docs (read-only for GTHO Build)

These are the approved specs. GTHO Build reads them during implementation but does not edit them unless the handoff says to. GTHO Design owns design doc changes.

| Document | Purpose |
|----------|---------|
| GTHO_V1_FEATURE_AUDIT.md | What v1 does (58 features, 12 anti-patterns) |
| V2_SCHEMA_DESIGN.md | All 51 tables across 11 domains |
| V2_APP_ARCHITECTURE.md | Code patterns: store, sync, DOM builder, sheets, router |
| V2_CALCULATION_SPEC.md | 35 registered formulas, registerCalc() pattern |
| V2_UX_FLOWS.md | 13 user interaction flows |
| V2_INFRASTRUCTURE.md | Units, i18n, logging, RLS, testing, CI, PWA |
| V2_DESIGN_SYSTEM.md | Color tokens, typography, spacing, components |
| V2_MIGRATION_PLAN.md | v1 → v2 data transforms, cutover plan |

## Implementation Rules

### IDs and Data Shape

- **All IDs:** `crypto.randomUUID()`, stored as native `uuid` type in Supabase
- **camelCase in JS, snake_case in Supabase.** Entity files handle mapping via `toSupabaseShape()` / `fromSupabaseShape()`
- **Metric internally.** All values stored in metric; `src/utils/units.js` handles display conversion

### Schema-First Development

Every data change starts with a migration SQL file, then the entity file, then feature code. Never add a UI field without a matching Supabase column.

For every new field:
1. SQL migration in `supabase/migrations/`
2. **Execute the migration against Supabase** (see rule below)
3. Entity file updated (`FIELDS`, `validate()`, `toSupabaseShape()`, `fromSupabaseShape()`)
4. Store getter/action updated
5. Feature code uses the field
6. Test covers the field

### Migration Execution Rule — Write + Run + Verify

**Every migration SQL file must be executed against the Supabase database in the same session it is created.** Writing a `.sql` file to `supabase/migrations/` is not sufficient — the database does not auto-apply migrations. A migration file that exists only on disk means the code references columns and policies that don't exist in Supabase, causing silent sync failures.

**Required sequence for every migration:**
1. **Write** the migration file to `supabase/migrations/NNN_description.sql`
2. **Execute** the SQL against Supabase via MCP (or provide the SQL for manual execution if MCP is unavailable)
3. **Verify** the change landed by querying the schema: `SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'TABLE' AND column_name = 'NEW_COLUMN';` (for new columns) or the equivalent check for policies, tables, or functions
4. **Report** the verification result in the commit message: "Migration NNN applied and verified"

If step 2 or 3 fails, do not proceed with entity/feature code. Fix the migration first.

**Why this matters:** Migrations 013–017 were committed as files but never executed (OI-0053). The app wrote to localStorage normally but every Supabase sync failed — columns didn't exist, RLS policies were wrong. The failure was silent to the user because the app reads from localStorage first. This class of bug is invisible until someone checks Supabase directly or tries to use a second device.

**Origin:** OI-0053 — five migrations committed but never executed against Supabase. Blocked all sync for onboarding and migration testing.

### Data Mutation Pattern

All mutations go through the store. Never mutate state directly from feature code.

```
store.addEvent(data)  // validate → mutate → persist → queue sync → notify subscribers
```

### Compute on Read

Derived values (DMI, NPK, cost, status, days on pasture) are never stored. They are computed via registered calculations. See V2_CALCULATION_SPEC.md.

**Standing rule (Tim t2103u, 2026-12-10):** "All calculations done in the app should be available to the assistant. By feed I also mean dm from pasture and stored feed for livestock". Because derived values are never stored, the table tools cannot see them; each one reaches the assistant through a named read that calls the same registered calc. One source of truth: the calc registry metadata feeds the Settings → Calculations screen, the connector's `calc_catalog` tool and the generated §4.0 index in V2_CALCULATION_SPEC.md.

### Logging

No `console.error` in feature code. Use `logger.error(category, message, context)` from `src/utils/logger.js`. `console.*` is only acceptable in logger.js itself and in test files.

### No innerHTML

All dynamic content uses the DOM builder (`el()`, `text()`, `clear()`). No innerHTML with user-supplied data. XSS prevention at the framework level.

### File Organization

- `src/entities/` — one file per table, kebab-case matching table name
- `src/features/` — organized by domain (events/, feed/, animals/, etc.)
- `src/data/` — store, sync adapter, localStorage, Supabase client
- `src/ui/` — DOM builder, sheet class, router, header
- `src/utils/` — validators, units, calc registry, logger, date utils
- `src/i18n/` — t() function, locale files
- `supabase/migrations/` — numbered SQL migration files
- `tests/unit/` — Vitest (one per entity, one per calc, one per util)
- `tests/e2e/` — Playwright (critical user flows)

### Code Quality Checks (before every commit)

1. `npx vitest run` — all unit tests pass
2. No `innerHTML` assignments with dynamic content
3. Every entity export includes: `FIELDS`, `create()`, `validate()`, `toSupabaseShape()`, `fromSupabaseShape()`
4. Every store action follows: validate → mutate → persist → queue sync → notify
5. No hardcoded English — all user-facing strings use `t()`
6. Every new migration file must: (a) end with `UPDATE operations SET schema_version = N;` (b) add a `BACKUP_MIGRATIONS` entry in `src/data/backup-migrations.js` — no-op is fine: `N-1: (b) => { b.schema_version = N; return b; },` (c) if the migration adds a table or FK, update V2_MIGRATION_PLAN.md §5.3 and §5.3a. (d) if the migration adds a public table, it must also create the restrictive `connector_onboarding_live` policy on it (`AS RESTRICTIVE FOR ALL TO authenticated`, the same `USING` / `WITH CHECK` as migration 065), and its harness must assert that every public base table has that policy (#437 PR D, brief §13 ruling 7). See V2_MIGRATION_PLAN.md §5.11a for rationale. "Always do it, no judgment calls."
7. **Store call param-count check:** Every `add()` call must have 5 params (`entityType, record, validateFn, toSupabaseFn, table`). Every `update()` call must have 6 params (`entityType, id, changes, validateFn, toSupabaseFn, table`). Every `remove()` call must have 3 params (`entityType, id, table`). Missing sync params (`toSupabaseFn`, `table`) cause silent data loss — records save to localStorage but never sync to Supabase. Grep for `add('` and `update('` with fewer than the required param count as a pre-commit sanity check. **Origin:** OI-0050 — onboarding and settings had 15 broken calls that went undetected because the app reads from localStorage first.

### E2E Testing — Verify Supabase, Not Just UI

E2E tests must verify that data reaches Supabase, not just that the UI renders correctly. After any write operation in an e2e test (onboarding, settings change, event creation, animal add, etc.), query Supabase directly to confirm the record exists. The app reads from localStorage first, so a broken sync path is invisible to UI-only assertions.

**Pattern for e2e sync verification:**
```js
// After UI action that creates a record:
const { data } = await supabase.from('table_name').select('id').eq('id', expectedId);
expect(data).toHaveLength(1);
```

**Why this matters:** A sync bug in onboarding (OI-0050) went undetected through all prior testing because e2e tests only checked localStorage/UI state. The app appeared to work perfectly in single-user mode while no data existed in Supabase.

## Invention Required — Stop and Flag

If a feature or checkpoint requires designing something that is **not spec'd in the design docs or a session brief**, do not invent it. Instead:

1. Add an entry to OPEN_ITEMS.md with status `open — DESIGN REQUIRED, do not build`
2. List the specific questions that need answering before implementation can start
3. Stop work on that feature and continue with other items that are fully spec'd
4. Do not make UI, data model, or flow decisions on behalf of the project — these require Tim's approval

**Examples of invention-required decisions:**
- A new UI flow with no wireframe or step description in the specs
- A new entity field not present in V2_SCHEMA_DESIGN.md
- A new Supabase table not in the schema design
- A user interaction pattern (wizard step, confirmation dialog, navigation route) with no spec

**When in doubt, flag it.** An OPEN_ITEMS.md entry is cheap. A wrong design decision requires a corrective commit.

## Architecture Audit — Before Every Commit

Before committing code, verify these consistency checks:

1. **Entity ↔ Schema alignment:** Every field in an entity's `FIELDS` must have a matching column in the migration SQL, and vice versa. Column types must match. `sbColumn` names must exactly match SQL column names.
2. **Shape round-trip:** `toSupabaseShape()` must map every field. `fromSupabaseShape()` must reverse every mapping. Unit tests verify: `fromSupabaseShape(toSupabaseShape(record))` returns the original.
3. **Store ↔ Entity alignment:** Every entity type in the store's state must have a corresponding entity file. Store actions must use `validate()` before persisting and `toSupabaseShape()` before syncing.
4. **Doc ↔ Code alignment:** If code deviates from the design docs, flag it — don't silently diverge. If intentional, note it in OPEN_ITEMS.md for GTHO Design to update the spec.
5. **Calc registry:** Every formula function must have a matching `registerCalc()` call. Registry metadata must match the actual implementation.
   - **Assistant availability (Tim t2103u):** "All calculations done in the app should be available to the assistant. By feed I also mean dm from pasture and stored feed for livestock". Every registered calc carries `connector` metadata (`tools`, `folded` or, while OI-0297 is open, `planned`); every named read's `CALC_IDS` are registered ids. `tests/unit/calc-catalog-sync.test.js` (OI-0297 Phase 1) must pass: registry ids == V2_CALCULATION_SPEC §4 entry ids, the generated §4.0 block is current (`scripts/gen-calc-index.mjs`), and registry ⇄ connector `calc_ids` agree. A value shown to a farmer that is computed outside the registry fails this item.
6. **Pure-insert flow invariants (OI-0115):** Some flows must NEVER mutate their parent entity — they're architecturally pure INSERTs. Protect these with grep-based pre-commit contracts:
   - `grep -rn "update('events'" src/features/events/submove.js` — must return 0 matches. Sub-move Open + Sub-move Close + Advance Strip are pure INSERT/UPDATE on `event_paddock_windows`; they must not touch the parent event.
   - Any subscription handler that writes to the store (e.g. detail.js's `dateInInput` change listener) must guard against phantom firing during a parent re-render cascade: check `elem.isConnected` before writing, and compare the new value to the render-time snapshot to reject no-op phantom events. Without these guards, a re-render that tears down the element can trigger a browser-fired `change` with a browser-default value — silently corrupting the store.
   - **Live-remaining consumers (OI-0139):** "Live remaining feed per (batchId, locationId)" is a pure read-time derivation — no column stores it, and every consumer must call the single helper `getLiveRemainingForMove(eventId)` in `src/calcs/feed-state.js`. The formula is `latestCheck.remainingQuantity + Σ deliveries with (date, time) strictly > latestCheck (date, time)`, falling back to `Σ all deliveries` when no prior check exists. The strict-`>` rule is load-bearing (a same-instant delivery is captured *by* the check, not in addition to it). The feed-check sheet (`src/features/feed/check.js`), move-wizard Step 3 (`src/features/events/move-wizard.js`), and sub-move close hint (`src/features/events/submove.js`) are the consumers. Grep contracts (run before every commit, all must hold):
     - `grep -nE "lastCheckUnits != null \?" src/features/feed/check.js` — must return 0 matches. The pre-OI-0139 per-line formula is gone; the sheet consumes the helper.
     - `grep -nE "\.localeCompare\(fcStamp\)|> fcStamp|>= fcStamp" src/calcs/feed-state.js` — must include at least one strict-`>` match and zero `>=` matches.
     - `grep -rn "getLiveRemainingForMove" src/` — every consumer surface that needs live-remaining must show up here. If you add a fourth surface (e.g. dashboard feed widget, report card), import the helper rather than re-deriving the formula. Origin: OI-0139 (2026-04-30 — Pasture D's 0-remaining check followed by a fresh bale silently disappeared from the next prefill because two consumers had drifted from each other).
   - **Multi-window paddock disambiguation (OI-0140):** Any feed/observation surface that picks a `location_id` from a multi-row collection must NOT use `[0]` against an unsorted localStorage-backed array. Sort by `(date_opened, time_opened)` descending (null `time_opened` → `00:00`) and take the most-recently-opened as the default; expose a picker when there's > 1 option so the user can override. The delivery sheet (`src/features/feed/delivery.js`) is the canonical implementation. Grep contracts:
     - `grep -n "activePWs\[0\]" src/features/feed/` — must return 0 matches. The pre-OI-0140 unsorted-index shortcut is gone; deliveries flow through the picker's `selectedLocationId`. Origin: OI-0140 (2026-05-01 — Tim's strip-graze G-event silently routed a bale physically placed at G-1 to G-3 because localStorage insertion order put G-3 at index 0).
7. **Derived-on-read invariants (OI-0117, OI-0133):** Fields that are derived from child rows at read time must not acquire stored columns on the parent. `events.date_in` / `events.time_in` were dropped in migration 028 because they duplicated the earliest child window. `groups.farm_id` was dropped in migration 032 (OI-0133) because it duplicated the destination-farm fact already carried by the group's open `event_group_window → event.farm_id` — and silently drifted on every cross-farm move that forgot to sync it. Grep contracts keep both regressions out:
   - `grep -rn "events\.date_in\|events\.time_in" src/` — must return 0 matches. The columns no longer exist in Supabase; any reference would indicate someone re-invented the bug class.
   - `grep -rn "\.dateIn\|\.timeIn" src/` — allowed hits are only `src/features/events/event-start.js` (the source of truth), `src/calcs/feed-forage.js` (DMI-8 receives a caller-decorated event), `src/features/events/feed-entry-inline-form.js` (pure validators receiving a decorated event), form-field names (`inputs.dateIn`, `state.dateIn`), v1 migration parsing (`ev.dateIn` / `ev.date_in`), and comments. No other live read of `event.dateIn` / `event.timeIn` is allowed — use `getEventStart(eventId)` / `getEventStartDate(eventId)` instead.
   - `grep -rn "groups\.farm_id\|g\.farm_id" src/` — allowed hits are only the `BACKUP_MIGRATIONS[31]` rule body in `src/data/backup-migrations.js` (which intentionally `delete g.farm_id` on every groups row in pre-v32 backups) and its adjacent comment. Any hit outside that rule indicates someone re-introduced the drift class.
   - `grep -rn "\.farmId" src/entities/group.js src/features/animals/index.js src/features/animals/{screen,filters,groups,list,forms,detail,weights,reproduction,managers,state}/` — must return 0 matches aside from comments. No read of `group.farmId` is allowed — use `getGroupCurrentFarm(groupId)` in `src/data/store.js` instead.
8. **Sync-indicator semantics (OI-0141):** The sync indicator must report both push and pull state. Green (`sync-ok`) = push queue empty AND last pull within stale threshold (15 min). Amber (`sync-stale`) = push empty but pull older than threshold or null. Tapping the sync dot/strip triggers `pullAllRemote()`, not `navigate('#/settings')`. Grep contracts:
   - `grep -rn "navigate('#/settings')" src/ui/header.js` — must return 0 matches. The sync dot/strip onClick fires `triggerManualPull`, not Settings navigation.
   - `grep -rn "getLastPulledAt" src/` — must appear in `src/data/pull-remote.js` (definition) and `src/ui/header.js` (consumer). If a new sync indicator surface is added, it must consume `getLastPulledAt()` rather than only checking `adapter.getStatus()`.

### Corrections to Already-Built Code

Any corrective work on code that has already been committed must be logged in OPEN_ITEMS.md **before** beginning the fix: what is wrong, why it is wrong (which spec it violates), what the correct behavior should be, and which other files are affected. This ensures Tim always has visibility into what is being corrected and why. Do not silently fix and commit.

## Export/Import Spec Sync Rule

v2 maintains its own backup/restore format (CP-55 export, CP-56 import). Any change that alters the shape of app state — a new Supabase table, a new column, a new entity field, a renamed/removed field, a JSONB shape change, a migration number bump — can break backup/restore if the spec is not updated in lockstep.

**Rule:** Every schema or state-shape change must be flagged at the time it is proposed as "impacts CP-55/CP-56 spec." The flag includes what needs to be added, renamed, or removed in the export payload, and whether CP-56 needs a migration rule so older backups still import.

**Why this matters:** v1 burned us with "UI fields without Supabase columns = silent data loss" (see `Known Traps`). The same class of bug in v2 is "schema field without export/import spec entry = backup round-trip silently drops data." The backup is only a backup if everything round-trips.

**When to flag:**

| Change type | What the spec flag must cover |
|---|---|
| New Supabase table | Export includes the table. Import reads it. CP-56 handles missing-table case for old backups (empty default). |
| New column | Export serializes the column. Import reads it. CP-56 handles missing-column case for old backups. |
| Renamed column | Export uses the new name. CP-56 maps old name → new name for old backups. |
| Removed column | Export omits. CP-56 either drops the field or migrates it forward. Document which. |
| New entity field (in-memory only) | If the field is persisted to Supabase, same as column rule. If memory-only and derived, note that it is excluded from export. |
| JSONB shape change | Export serializes the new shape. CP-56 transforms old shape → new shape. |
| Schema version bump | `schema_version` stamp in the backup JSON must tick. CP-56's migration chain covers the new version. |

**How to apply:**

1. When GTHO Design specs a schema change, it must include a "CP-55/CP-56 spec impact" line in the spec file under `github/issues/`.
2. When GTHO Build implements a schema change, verify that impact line is present and that CP-55/CP-56 specs reflect it. If they do not, add an entry to `OPEN_ITEMS.md` flagging the drift **before** committing the schema change.
3. Once CP-55 and CP-56 specs exist, they are the authoritative enumeration of what is in a backup. Any subsequent schema change that is not reflected in those specs is a drift and must be corrected in the same commit (or explicitly deferred with an OPEN_ITEMS entry naming the follow-up).
4. This rule applies from 2026-04-13 forward. Existing pre-CP-55 schema amendments (strip grazing columns, `operations.unit_system`, `user_preferences.active_farm_id`, `events.source_event_id`, `npk_price_history`, `animal_notes`, `animal_classes` rename/splits, `animal_calving_records.dried_off_date`, `farm_settings` forage quality scale, `app_logs` +operation_id/+context) are handled by the initial CP-55 spec write-up — they do not need retroactive flags.

## Fix Root Causes, Not Symptoms

When encountering a bug or missing capability, identify and fix the root cause. Do not overload existing fields, skip schema changes, or use workarounds unless the user explicitly chooses that path after seeing the options.

Present the options:
1. **Root cause fix** — the correct structural change
2. **Workaround** — quicker but less correct, and what it sacrifices

Default to root cause. If you catch yourself mapping new data into a field that wasn't designed for it, stop and flag it.

## Doc Ownership

**GTHO Design** owns (edits directly):
- All design docs (V2_*.md, GTHO_V1_FEATURE_AUDIT.md)
- **OPEN_ITEMS.md** — add/close/update entries
- **github/issues/** — spec files for GTHO Build handoff
- **V2_BUILD_INDEX.md** — phase status and current focus
- **AGENTS.md** — project-specific process (do not copy shared framework into it)

**GTHO Build** owns (updates during implementation):
- **PROJECT_CHANGELOG.md** — one row per change, every commit
- All code in `src/`, `tests/`, `supabase/`

**Shared:**
- **IMPROVEMENTS.md** — anyone can log discoveries
- **TASKS.md** — GTHO Design updates design tasks, GTHO Build updates build tasks

### TASKS.md Completion Rule

When a task tracked in TASKS.md is completed — whether a design task (GTHO Design) or a build task (GTHO Build) — update TASKS.md in the same session. Check the box, and if the description needs updating to reflect what was actually delivered, update it. Do not leave completed work unchecked across sessions.

### Spec File Handoff (from GTHO Design)

GTHO Design writes spec files to `github/issues/`. Files without a `GH-` prefix are unfiled — GTHO Build should:
1. Create a GitHub issue: `gh issue create --title "TITLE" --body "$(cat github/issues/FILENAME.md)" --label "LABELS"`
2. Rename the file: `FILENAME.md` → `GH-{number}_FILENAME.md`

### Closing GitHub Issues

When all acceptance criteria in a GitHub issue have been implemented, tested, and committed, close the issue:
```
gh issue close {number} --comment "Completed in commit {hash}. All acceptance criteria met, {N} tests passing."
```
Close the issue in the same session that completes the work — do not leave implemented issues open.

### Session Brief Handoff

When a SESSION_BRIEF is provided, look for `## OPEN_ITEMS changes` and apply all entries to `OPEN_ITEMS.md` before starting implementation work.

### OPEN_ITEMS.md Closure Discipline

Three close-out rules keep OPEN_ITEMS.md from drifting stale. All three apply at commit time — not during a later reconciliation sweep.

**1. Piggyback rule — grep for siblings before closing.** When a fix lands that closes an OI, grep OPEN_ITEMS.md for every sibling OI that references the same file path, feature name, or symbol. If the same code change resolves a sibling, flip it to closed in the same commit. One code change often closes multiple OIs — don't assume the headline is the only one.

**2. Orphan-flip belt-and-braces — commits that cite `OI-NNNN` must touch OPEN_ITEMS.md.** Any commit whose message references an OI ID must include a staged edit to `OPEN_ITEMS.md` in the same commit. Grep contract (post-commit check): if `git log -1 --format=%B | grep -E 'OI-[0-9]+'` matches, then `git diff-tree --no-commit-id --name-only -r HEAD | grep OPEN_ITEMS.md` must return a match. If it doesn't, the status line wasn't flipped — amend or follow with a corrective commit in the same session. Prevents the "fixed the code but forgot to flip the status line" class.

**3. Downstream-moot sweep — structural changes retire older OIs.** When a commit drops a table, renames a column, deletes a file, bumps `schema_version`, or adds a `BACKUP_MIGRATIONS` rule, grep `OPEN_ITEMS.md` for the retired symbol (column name, table name, filename, old version number). Flip any now-moot entries to closed with a "made moot by OI-NNNN / migration NNN" note in the same commit. The person shipping the structural change is the only one positioned to know the older OI became moot — a later reconciliation pass can only find it by accident.

**Origin:** 2026-04-20 reconciliation sweep flipped five OIs that had been stale a week or more: OI-0116 (piggyback — rode with OI-0117), OI-0052 (piggyback — rode with main.js auth rewrite), OI-0051 (orphan flip — shipped but never closed), OI-0087 and OI-0088 (downstream-moot — retired by OI-0113 dropping `event_observations` and migration 029 bumping schema_version to 29). Enforcing these three rules at commit time would have caught all five at the moment the fix landed.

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

## Build Phases

Implementation follows the checkpoint sequence in V2_BUILD_INDEX.md. Each phase has spec files in `github/issues/` that define exactly what to build.

| Phase | Scope |
|-------|-------|
| 3.1 Scaffold | Vite, store, entities, sync adapter, router, DOM builder, i18n, units, logger |
| 3.2 Core Loop | Events, locations, animals, dashboard, offline sync |
| 3.3 Assessment | Surveys, feed management, calc engine, reports |
| 3.4 Advanced | Rotation calendar, export/import, migration tool |
| 3.5 Polish | PWA, sync hardening, performance, accessibility, cutover |

**Rule:** Complete one checkpoint before starting the next. Commit after each checkpoint. Don't jump ahead.

## Scoped Changes Only

Only modify the specific file(s) needed for the requested change. Do not refactor, rename, or reformat surrounding code unless explicitly asked.

## Known Traps (v1 lessons)

These burned us in v1 — don't repeat them in v2:
- Missing sync calls after state mutation (v1: `queueWrite` forgotten in complex functions)
- UI fields without Supabase columns = silent data loss
- Duplicate function definitions silently overwrite each other
- Mutation functions that forget to notify subscribers = stale UI
- Unit confusion: always store metric, display converted
- **FK-ordering in backup restore.** Supabase enforces FK integrity at write time. Any wholesale delete/insert (CP-56 import, migration tooling, test fixture setup) must iterate tables in FK-dependency order — parents before children for inserts, children before parents for deletes. The authoritative order lives in **V2_MIGRATION_PLAN.md §5.3a**. Every schema change that adds a table or FK must update §5.3a in the same commit. Self-referential tables (currently `animals`, `events`) use the two-pass pattern documented in §5.3a.
- **PostgREST returns `numeric`/`decimal` columns as JavaScript strings** (arbitrary-precision safety), not numbers. Every entity's `fromSupabaseShape(row)` must coerce via `Number(row.col) != null ? Number(row.col) : null` for every field whose `FIELDS` entry has type `numeric` or `integer`. Pure integer types (int4/int8 under the safe-integer ceiling) come back as numbers, but coerce defensively anyway. Reference pattern: `src/entities/event-observation.js`. **Harm if skipped:** silent math corruption via concat (`"0"+"1"+"2"="012"`), `.toFixed()` TypeError at render time, strict `typeof === 'number'` validate rejection (records silently fail to persist), and lex comparisons on thresholds that render the wrong badge colour. Origin: OI-0103 → OI-0106 sweep (2026-04-18). Round-trip test required per new numeric column.
- **Phantom `change` / `blur` events on teardown-replaced inputs** can silently corrupt the store when a subscription cascade rebuilds a section while a form input is focused. Any change/blur handler that writes to the store (via `update()`) must guard with (a) `if (!elem.isConnected) return;` to skip phantom firings after the element was removed by a re-render, and (b) a value-identity check against the render-time snapshot so a phantom event with the same value is a no-op. Without both guards, iOS Safari in particular will fire `change` with a browser-default value (e.g. today's date on a `<input type="date">` whose native picker was implicitly focused during layout shift) and corrupt whatever the handler writes. Reference pattern: `src/features/events/detail.js:renderSummary` dateInInput handler. **Harm if skipped:** `event.date_in` or any other field written from a change handler gets overwritten with garbage during re-render cascades fired by other saves (e.g. sub-move Save → `notify('eventPaddockWindows')` → `renderSummary` → teardown → phantom change on the removed input). Origin: OI-0115 (2026-04-18).
- **Two stored columns for one derivable fact = silent drift.** `events.date_in` / `events.time_in` duplicated what the earliest child window (`event_paddock_windows.date_opened` / `event_group_windows.date_joined`) already held. OI-0115 was exactly this drift biting: sub-move Save overwrote the stored start via a phantom change event on a teardown-replaced input, and the parent event's stored start silently fell out of sync with every downstream calc that still read it. OI-0117 dropped both columns in migration 028; reads now go through `getEventStart(eventId)` / `getEventStartDate(eventId)` in `src/features/events/event-start.js`, and the hero-line edit writes through to the earliest child window via `setEventStart()`. **General rule:** if a value is derivable from child rows at read time, derive it on read — do not also store it on the parent. The only correct "copy" is the child row itself. Origin: OI-0117 (2026-04-18).
- **Backdated event entries must NEVER feed the group-window split changeDate.** Five callsites (cull-sheet, calving, weight, split-group, group-weigh) used to pass the user-supplied date as the `changeDate` arg to `maybeSplitForGroup` / `splitGroupWindow`. When the date predates the open `event_group_window`'s `date_joined`, `getLiveWindowHeadCount({ now: backdatedDate })` returns 0, `splitGroupWindow` silently delegates to `closeGroupWindow`, and the still-open window gets stamped closed with `date_left < date_joined` — erasing the group's location. The historical date belongs on the entity row only (membership `dateLeft` / `dateJoined`, calving `calvedAt`, weight `recordedAt`); the split call always uses today via `new Date().toISOString().slice(0, 10)`. Validator guards on `event-group-window` (`dateLeft >= dateJoined`) and `event-paddock-window` (`dateClosed >= dateOpened`) close the loop at save time. **Grep contracts** (run before commit, all three must return 0 matches):
  ```bash
  grep -rnE "maybeSplitForGroup\([^,]+, (cullDate|calvingDate|weighDate|dateInput\.value|date[^A-Z])" src/features/
  grep -rnE "splitGroupWindow\([^,]+, [^,]+, (cullDate|calvingDate|weighDate|dateInput\.value)" src/features/
  grep -rnE "closeGroupWindow\([^,]+, [^,]+, (cullDate|calvingDate|weighDate|dateInput\.value)" src/features/
  ```
  Origin: OI-0137 (2026-04-22 live repro on Tim's Cow-Calf Herd — single backdated cull silently unplaced the group).
