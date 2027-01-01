# Improvements

Discoveries from this project that should become standard practice in the project-infrastructure plugin. See the plugin's improvement log format for entry structure.

## Pending

### 1. Session briefs: dedicated directory + subject-summary naming
**Plugin:** project-infrastructure
**Skill:** doc-workflow
**What:** Add two conventions to the "Option 2: Session Brief" section: (a) session briefs live in a `session_briefs/` directory, not the project root, and (b) filenames follow `SESSION_BRIEF_YYYY-MM-DD_subject-summary.md` with a kebab-case subject slug after the date.
**Why:** Briefs accumulate over multi-session projects. Without a directory they clutter the root. Without a subject slug, date-only filenames are meaningless in a listing.
**Where:** SKILL.md line ~49, before "When the work is too nuanced..."

### 2. Add change log sections to design docs at creation time
**Plugin:** project-infrastructure
**Skill:** deploy-gate, doc-workflow
**What:** When a living design doc is created (not write-once docs like specs or briefs), include an empty `## Change Log` section at the bottom with the standard table header: `| Date | Session | Changes |`. This matches the deploy-gate requirement for document-level change logs on repeatedly-edited docs.
**Why:** Session 6 had to retroactively add change log sections to 3 design docs. If they'd been scaffolded with the section from the start, every session's edits would have been tracked from day one. The project-scaffold skill should include this in its doc templates.
**Where:** deploy-gate SKILL.md §Cowork Delivery Gate item 5 (already documented as a requirement — but the project-scaffold skill doesn't create docs with the section pre-populated). Also doc-workflow SKILL.md §Document-Level Change Logs.

### 3. Git push commands should handle stale locks and embedded repos
**Plugin:** project-infrastructure
**Skill:** deploy-gate, doc-workflow
**What:** The git push commands provided at session end should be more defensive. Two recurring problems: (a) Stale `.git/index.lock` and `.git/HEAD.lock` files left behind by crashed or interrupted git processes (often from Claude Code sessions). These block all git operations with a cryptic "Unable to create lock file" error. (b) `git add -A` can accidentally stage embedded git repos (like `.claude/worktrees/`) or other tool artifacts, causing warnings and failed commits.
**Why:** Session 6 hit both issues back-to-back. The user had to run manual cleanup commands before they could push. This is a common scenario when Claude Code and Cowork share a repo — Claude Code may leave lock files if a session is interrupted, and its worktree directories shouldn't be committed.
**How to apply:** The deploy-gate's git push commands should: (1) Check for and remove stale lock files before running git commands. (2) Use specific `git add <file1> <file2>` instead of `git add -A` to avoid staging tool artifacts. (3) Recommend adding `.claude/worktrees/` to `.gitignore` if it exists and isn't already ignored. The paste-ready commands could look like:
```
cd /path/to/repo
rm -f .git/index.lock .git/HEAD.lock
git add file1.md file2.md ...
git commit -m "docs: ..."
git push
```

### 4. Default "no worktree isolation" rule for single-branch and docs-only repos
**Plugin:** project-infrastructure
**Skill:** project-scaffold
**What:** The project scaffold should include a "Never use worktree isolation" rule in CLAUDE.md for any repo that uses a single-branch workflow (no PRs, no feature branches). Worktrees are only useful for repos with parallel branch workflows, and even then the cleanup risk is real — stale worktrees break git state across sessions.
**Why:** The App-Migration-Project repo hit this repeatedly. Every new session started with a broken git state because a prior Claude Code or Cowork agent session had created a worktree and didn't clean up on exit. The get-the-hay-out repo already had the rule; App-Migration-Project didn't until Session 10 added it manually. This should be standard.
**Where:** project-scaffold SKILL.md — when generating CLAUDE.md for a new project, include the no-worktree rule if the git workflow section specifies single-branch or docs-only.

### 5. Base docs carry the design; github/issues/ specs are handoff wrappers only
**Plugin:** project-infrastructure
**Skill:** doc-workflow, deploy-gate
**What:** When writing a spec file to `github/issues/`, it must NOT contain design decisions that aren't also captured in a base design doc (V2_DESIGN_SYSTEM, V2_UX_FLOWS, V2_CALCULATION_SPEC, V2_SCHEMA_DESIGN). The spec is a handoff wrapper: summary, references to the base doc sections that define the design, implementation acceptance criteria (file paths, build order, test plan), GH-4-style bundling notes. If a design detail appears only in the spec, stop and migrate it to the appropriate base doc before finalizing the spec.
**Why:** In the CP-54 rotation calendar session (2026-04-13), Tim caught that the first-draft spec had keyboard shortcuts, URL deep-link schema, state persistence policy, and accessibility requirements that weren't in any base doc. If the spec file had later been archived or deleted after implementation, those design decisions would have been lost. The principle: "if we deleted every `github/issues/` spec, the design should still be fully captured." Specs decay (they close when built); base docs are the living source of truth.
**How to apply:** Add a check to the Cowork Delivery Gate item 3 ("Spec files written"): before finalizing a spec, audit for design content that belongs in a base doc and migrate it. Consider a "Design source of truth" section at the top of every spec (as seen in `rotation-calendar-events-screen.md`) that indexes every base-doc section the spec depends on — this makes the audit self-enforcing because anything not referenceable by section number is a sign it hasn't been integrated.
**Where:** deploy-gate SKILL.md §Cowork Delivery Gate item 3, and the project-scaffold spec template (`archive/github/issues/_TEMPLATE.md`) — add a required "Design source of truth" section referencing base docs.

### 6. Spec files use a "thin pointer" format — concrete template
**Plugin:** project-infrastructure
**Skill:** doc-workflow, project-scaffold (`archive/github/issues/_TEMPLATE.md`)
**What:** Entry #5 establishes the principle ("base docs are source of truth; specs are handoff wrappers"). This entry adds the concrete format that makes the principle self-enforcing. Every spec file in `github/issues/` has four sections and no more:

1. **Summary** — one paragraph of scope, in prose. No acceptance criteria here.
2. **Single Source of Truth** — bulleted list of every base-doc section the spec depends on, formatted `**{Doc}.md §X.Y** — short description`. This section IS the design index — if a design decision isn't referenceable from this list by section number, it doesn't belong in the spec (migrate it to a base doc first).
3. **Implementation Checklist** — checkboxes that reference `§X.Y step N` of the base doc rather than restating the step. Example: `[ ] Pending-writes gate + offline gate per §5.7 step 2, matching CP-55's refusal toast wording.` This forces the implementer to read the base doc and keeps the spec immune to drift.
4. **Related / Notes** — cross-references to other CPs, OIs, related decisions. No design content.

**Why:** Entry #5 said "audit the spec for design content that belongs in a base doc." That's a manual check that's easy to skip. This template makes drift physically awkward — you can't write acceptance criteria without referencing the base doc section, and you can't list a "Single Source of Truth" entry that doesn't exist. The 2026-04-13 CP-56 session proved this out: a first-draft spec duplicated ~90 lines of acceptance criteria from V2_MIGRATION_PLAN.md §5.7, those duplicates drifted during the OI-0021/OI-0022 decisions, and the fix was to rewrite the spec in the thin-pointer format. When that pattern became memory/policy, future spec drafting started from the right place.

**How to apply:**
- `archive/github/issues/_TEMPLATE.md` should ship with the four-section skeleton pre-populated. The "Single Source of Truth" section is required (even if it only has one line).
- `doc-workflow` SKILL.md should codify the rule: "a spec file is never written; it's assembled by pointing at existing base-doc sections. If you can't fill the Single Source of Truth list, the design isn't done yet — stop and write the base-doc sections first."
- The Cowork Delivery Gate check in entry #5 becomes mechanical: grep the spec file for any paragraph-length prose outside "Summary" and "Related / Notes" — if found, it's drift.

**Where:** project-scaffold SKILL.md (update spec template), doc-workflow SKILL.md (add "thin pointer format" section after the spec-ownership section), deploy-gate SKILL.md (Cowork Delivery Gate item 3 — make the check grep-able).

**Related memory:** `feedback_specs_in_base_docs.md` in user auto-memory captures this as a per-user rule; promoting it to the plugin makes it default for every Cowork project.

### 7. Store call param-count lint rule — catch silent sync failures
**Plugin:** project-infrastructure
**Skill:** deploy-gate
**What:** Add a pre-commit check that verifies every `add()` call has 5 params, every `update()` call has 6 params, and every `remove()` call has 3 params when calling through the store. Missing sync params (`toSupabaseFn`, `table`) cause records to save to localStorage but silently skip Supabase sync. A simple grep/regex check catches this at commit time.
**Why:** OI-0050 — 15 broken calls across onboarding and settings went undetected through all unit and e2e tests because the app reads from localStorage first. The sync gap was invisible to UI-level testing. A single-user tester would never notice; the bug only surfaces in multi-user scenarios or when localStorage is cleared.
**Where:** deploy-gate SKILL.md — add as a code quality check. CLAUDE.md template — include in the "Code Quality Checks" section for any project using a store + sync adapter pattern.

### 8. E2E tests must verify Supabase state, not just UI state
**Plugin:** project-infrastructure
**Skill:** deploy-gate, project-scaffold
**What:** E2E tests for any app with a sync layer must include Supabase (or backend) verification after every write operation. The test should query the database directly to confirm the record exists, not just check that the UI rendered correctly. The app's localStorage-first read pattern makes broken sync paths invisible to UI-only assertions.
**Why:** Same root cause as #7 (OI-0050). The smoke test (CP-23) ran through the full onboarding and event lifecycle, all assertions passed, but zero records existed in Supabase. The e2e test was testing "does the UI work with localStorage" rather than "does the full system work." This is a general principle for any offline-first app.
**How to apply:** After any e2e step that creates or updates a record, add a direct database query assertion:
```js
const { data } = await supabase.from('table').select('id').eq('id', expectedId);
expect(data).toHaveLength(1);
```
**Where:** project-scaffold SKILL.md — include in e2e test template. deploy-gate SKILL.md — add "e2e tests verify backend state" as a pre-deploy check for apps with sync layers.

### 9. Migration SQL must be executed against the database, not just committed as a file
**Plugin:** project-infrastructure
**Skill:** deploy-gate, project-scaffold
**What:** Any project using Supabase (or any external database) must enforce that migration SQL files are executed against the live database in the same session they are created. Writing a `.sql` file to a `migrations/` directory is step 1 of 3 — the file must also be executed and the result verified by querying the schema. CLAUDE.md should include a "Migration Execution Rule" with three mandatory steps: Write → Execute → Verify.
**Why:** OI-0053 — five migrations (013–017) were committed as `.sql` files but never executed against Supabase. The app code referenced columns and RLS policies that didn't exist in the database. Every Supabase sync call failed silently — records saved to localStorage but never reached the server. The failure was invisible because the app reads from localStorage first. This went undetected until Tier 3 migration testing, when we inspected the dead letter queue and found every record had been rejected. The root cause: the process said "SQL migration in `supabase/migrations/`" but didn't say "execute it." Claude Code interpreted the instruction literally — it wrote the file and moved on.
**How to apply:**
1. CLAUDE.md template gains a "Migration Execution Rule" section after "Schema-First Development":
   - **Write** the `.sql` file
   - **Execute** via MCP (or provide SQL for manual execution if MCP unavailable)
   - **Verify** with a schema query: `SELECT column_name FROM information_schema.columns WHERE table_name = 'X' AND column_name = 'Y';`
   - **Report** verification in commit message: "Migration NNN applied and verified"
2. deploy-gate gains a pre-deploy check: "All migration files in `supabase/migrations/` have been executed against the database. Query `information_schema.columns` to confirm latest columns exist."
3. The project-scaffold template for CLAUDE.md includes this rule by default for any project with a `supabase/` directory.
**Where:** project-scaffold SKILL.md (CLAUDE.md template), deploy-gate SKILL.md (add migration verification check), doc-workflow SKILL.md (migration handoff protocol when Cowork specs a schema change).

### 10. Supabase RLS: never use FOR ALL policies with upsert-based sync adapters
**Plugin:** project-infrastructure
**Skill:** project-scaffold, deploy-gate
**What:** When scaffolding a Supabase-backed project, RLS policies must use granular per-command policies (INSERT, SELECT, UPDATE, DELETE) instead of `FOR ALL`. The INSERT policy should use `WITH CHECK (true)` for operation-scoped tables (FK constraints enforce valid `operation_id`), while SELECT/UPDATE/DELETE check membership. `FOR ALL` policies apply their `USING` clause as the `WITH CHECK` for both INSERT and UPDATE, which fails during bootstrap (first-user onboarding) when the membership row doesn't exist yet. This is especially critical when the sync adapter uses `.upsert()`, which Supabase evaluates as INSERT + UPDATE — requiring both policies to pass.
**Why:** OI-0054 — 24 records dead-lettered on every onboarding attempt. The `FOR ALL` + `.upsert()` combination meant that even tables with permissive INSERT intent (`WITH CHECK (true)` on the operations table itself) were rejected because the UPDATE path required a membership check that couldn't pass during bootstrap. The failure was silent (localStorage-first app showed success) and took multiple debugging sessions to diagnose because: (a) the error changed character as each layer was fixed (recursion → RLS violation → FK constraint), and (b) the dead letter queue error messages didn't indicate that upsert was the trigger.
**How to apply:**
1. CLAUDE.md template for Supabase projects gains a "RLS Policy Rules" section: "Never use `FOR ALL`. Always use granular INSERT/SELECT/UPDATE/DELETE. INSERT uses `WITH CHECK (true)` for operation-scoped tables."
2. deploy-gate gains a pre-commit check: "grep `FOR ALL` in migration SQL files — if found, flag as potential bootstrap failure."
3. project-scaffold generates the granular policy pattern in its migration templates.
**Where:** project-scaffold SKILL.md (migration template, CLAUDE.md template), deploy-gate SKILL.md (add `FOR ALL` grep check).

### 8. Sheet DOM: ensure-on-first-use pattern for cross-route callable sheets
**Plugin:** project-infrastructure
**Skill:** app-architecture
**What:** When a bottom sheet (or any always-in-DOM component) needs to be callable from multiple routes, its `open*` function should ensure its own wrapper exists in the DOM on first use, rather than relying on a specific route to have created the wrapper. The pattern: check `document.getElementById(wrapId)`, and if missing, create the wrapper and append to `document.body`. This makes the sheet self-contained and callable from any route. Route-level wrappers can coexist — the `getElementById` guard prevents duplicates.
**Why:** Dashboard action buttons called `openMoveWizard()`, `openCloseEventSheet()`, and `openCreateSurveySheet()`, but those functions expected wrapper elements that only existed when the events or surveys route was rendered. The sheets silently failed to open from the dashboard. This is a v1 anti-pattern (duplicate/missing DOM elements causing silent failures).
**How to apply:**
1. V2_APP_ARCHITECTURE.md §6.2 (Sheet lifecycle) should document the ensure-on-first-use pattern as the standard for any sheet exported for cross-route use.
2. The pattern: `function ensureSheetDOM() { if (document.getElementById('my-sheet-wrap')) return; document.body.appendChild(el('div', { className: 'sheet-wrap', id: 'my-sheet-wrap' }, [...])); }` — called at the top of the `open*` function.
3. Sheets that are only ever opened from their own route can keep the current route-level wrapper pattern.
**Where:** V2_APP_ARCHITECTURE.md §6.2, CLAUDE.md (optional — add to Implementation Rules if the pattern should be enforced).

### 11. Session handoff notes — write state + next-step file at end of each long session
**Plugin:** project-infrastructure
**Skill:** doc-workflow, deploy-gate
**What:** Long multi-session design sprints (like the UI sprint in GTHO-v2) should end each session by writing a short `SESSION_HANDOFF.md` file (or overwriting a single rolling one) that captures: (a) where we are in the sprint, (b) what was just completed, (c) the exact next step for the next session, (d) any in-flight decisions that aren't yet documented elsewhere. The next session reads this file first and can pick up without reconstructing context from memory files + chat history.
**Why:** In the 2026-04-15 UI sprint, context compaction happened multiple times. Each new session had to reconstruct state by re-reading UI_SPRINT_SPEC.md, CLAUDE.md, memory files, and the last ~50 chat turns. This burned significant context on orientation before the first useful work happened. A dedicated handoff note is ~20 lines and captures the irreducible state (sprint phase, last completion, immediate next action) that memory files can't — memory files capture rules and facts; handoff notes capture "what were we just about to do." This is the same pattern as `SESSION_BRIEF_*.md` but directed at the NEXT Cowork session rather than Claude Code.
**How to apply:**
1. Add a "Session Handoff" step to the Cowork Delivery Gate checklist: "If this session is part of a multi-session sprint, write/update `SESSION_HANDOFF.md` at the repo root with: sprint name, current phase, last completed item, immediate next step, in-flight decisions."
2. The file is overwritten each session, not appended — it's always the current handoff, not a log.
3. Start-of-session protocol gains a step: "If `SESSION_HANDOFF.md` exists, read it first before OPEN_ITEMS.md."
4. The file can be deleted when the sprint ends (or archived to `session_briefs/`).

**Template:**
```markdown
# Session Handoff — {Sprint Name}

**Last session:** {date}
**Current phase:** {phase name / e.g., "SP-2 spec'd, SP-3 spec'd, neither implemented"}

## Just completed
- {bullet}
- {bullet}

## Next step (exact, actionable)
{one sentence — what to do first in the next session}

## In-flight decisions
- {decision not yet in base docs or OPEN_ITEMS.md}

## Don't re-decide
- {things already settled this sprint — pointer to where they're documented}
```

**Where:** deploy-gate SKILL.md (Cowork Delivery Gate — add handoff note step for multi-session work), doc-workflow SKILL.md (document the start-of-session read order with SESSION_HANDOFF.md first).

### 12. One component per user-facing pattern — responsive CSS, not parallel implementations
**Plugin:** project-infrastructure (or design plugin, if one exists)
**Skill:** design-system, design-handoff
**What:** Add a rule to the design-system skill: every user-facing pattern (modal, confirm dialog, edit sheet, form picker, etc.) is implemented as a **single component** that adapts to viewport via responsive CSS. Forbid parallel "desktop modal" + "mobile sheet" implementations of the same action. Same markup, same state, same event handlers — the container just shifts (centered card on desktop ≥600px, bottom sheet on mobile <600px).
**Why:** V1 of GTHY grew parallel modal/sheet components for the same actions. Over time they drifted — one got a new field, the other didn't; one got a bug fix, the other didn't. Every time a user-facing pattern needs to change, engineering has to remember to update N places. The v2 spec caught this during SP-2 mockup review (delete confirm, sub-move edit, feed entry edit). Enforcing one-component-per-pattern prevents the drift class of bug entirely.
**How to apply:** In the design-system skill: when documenting a component, require a "Responsive behavior" section that names the breakpoint switch and the single set of CSS selectors that drive it. In the design-handoff skill: when generating specs, include a line `Implementation: one component, responsive via @media (max-width: 600px) — not a separate sheet variant.` Design critiques should flag any spec that implies two implementations for one action.
**Where:** design-system SKILL.md (add "One Component Per Pattern" principle section), design-handoff SKILL.md (add responsive-implementation line to every component spec template).

### 13. UI sprint specs must capture schema/infra impacts alongside UI decisions
**Plugin:** project-infrastructure
**Skill:** doc-workflow, deploy-gate
**What:** When a UI sprint doc (e.g., `UI_SPRINT_SPEC.md`) accumulates design decisions across multiple sessions, every sprint item must have a "Schema Impacts" subsection next to the "Decisions" subsection — even if the answer is "none." The sprint doc is the single place where UI + data model changes for a given chunk of work are reviewed together before handoff, and the end-of-sprint reconciliation pass uses both subsections to fold changes into the correct base docs (UI decisions → V2_UX_FLOWS.md / V2_DESIGN_SYSTEM.md; schema changes → V2_SCHEMA_DESIGN.md + CP-55/CP-56 spec).
**Why:** In the 2026-04-15 SP-2 design review, the schema gap (`event_observations` vs `paddock_observations` alignment) almost got missed because the sprint doc framing treated "UI decisions" and "schema changes" as separate workstreams. Tim caught it and flagged it as "a big miss." Folding schema into the same sprint entry means every spec handoff to Claude Code carries the full picture — no chasing a second doc to find the FK the view depends on. It also keeps the CP-55/CP-56 sync rule (Export/Import Spec Sync Rule in CLAUDE.md) front of mind: every schema change flagged in a sprint spec naturally prompts the CP-55/CP-56 impact callout.
**How to apply:**
1. `doc-workflow` SKILL.md — when documenting the UI sprint workflow (spec accumulation → reconciliation), require two subsections per sprint item: "Decisions" (UI) and "Schema Impacts" (data). If schema impacts = none, write "None" explicitly so future-you knows it was considered, not forgotten.
2. `deploy-gate` SKILL.md — Cowork Delivery Gate adds a check: "For each sprint item handed off to Claude Code, verify both Decisions and Schema Impacts subsections are present in the sprint doc. Schema changes must also be reflected in OPEN_ITEMS.md and (if applicable) call out CP-55/CP-56 impact."
3. Sprint spec template (add to project-scaffold if a template exists): each `## SP-N` section includes required subsections `### Decisions`, `### Schema Impacts`, `### Linked OPEN_ITEMS`.
**Where:** doc-workflow SKILL.md (UI sprint section), deploy-gate SKILL.md (Cowork Delivery Gate item for sprint handoffs), project-scaffold SKILL.md (sprint-spec template).

**Related memory:** `project_ui_sprint_workflow.md` in user auto-memory mentions the reconciliation pattern; this entry adds the schema-alongside-UI requirement.

### 14. Post-push verification in deploy-gate — "I pushed" must mean "I verified it landed on origin"
**Plugin:** project-infrastructure
**Skill:** deploy-gate
**What:** When any agent (Claude Code, Dispatch, etc.) runs `git push origin <branch>` as part of a handoff, the next step must be a verification read: `git fetch origin <branch>` followed by `git log origin/<branch> -1 --oneline`, and the returned SHA must equal the SHA that was just committed (`git rev-parse HEAD`). If the SHAs don't match, the push silently failed and the agent must surface the failure loudly — not report "done." The deploy-gate checklist already includes a "docs pushed" item; this adds the mandatory read-back that closes the silent-failure class of bug.
**Why:** Hit at least twice on GTHO-v2. Most recently OI-0118 (2026-04-20): Claude Code committed the edit-paddock-window observation-cards implementation (`eef637e`) and reported "done and pushed," but the push never reached `origin/main`. The deployed GitHub Pages bundle stayed at the pre-implementation build; Tim opened the site, saw no pre-graze card, and we burned a round-trip diagnosing what looked like a rendering bug but turned out to be a missing deploy. The signature is `git status` saying `Your branch is ahead of 'origin/main' by 1 commit`. Push command exit codes aren't a reliable signal — a push can succeed at the local-git level and still not reach GitHub if there's an auth hiccup, a network drop mid-push, or (in Claude Code's case) the push step gets cut off a chained shell command and the agent never sees the error. The only way to catch the failure class is to read back from `origin/<branch>` after fetching. The project memory note `feedback_push_and_prompt.md` ("always provide push + CC prompt") was the interim workaround; this IMPROVEMENT promotes the verification half into the skill as a hard step.
**How to apply:**
1. `deploy-gate` SKILL.md — add a new checklist step immediately after any `git push` invocation: "**Verify push landed:** run `git fetch origin <branch> && git log origin/<branch> -1 --oneline` and confirm the returned SHA matches `git rev-parse HEAD` from before the push. If they differ, the push failed silently — retry or surface the error. Do not report the handoff complete until SHAs match."
2. `deploy-gate` SKILL.md — in the Cowork Delivery Gate section, reframe the existing "docs pushed" checkbox as "docs pushed AND verified on origin" with the same fetch+log-origin read.
3. When an agent runs deploy-gate at the end of a session and discovers a push didn't land, treat that as a P0-blocker notification to the user — not a quiet retry — because the user is likely about to test on the deployed site and will otherwise waste a round-trip.
**Where:** deploy-gate SKILL.md (new verification step after every `git push`; update Cowork Delivery Gate wording). Optional follow-on: a `pre-push` git hook that prints the verification command as a reminder — project-specific, not required for the skill rule.

**Related memory:** user auto-memory `feedback_push_and_prompt.md` — captures the "always provide push + CC prompt" expectation. This IMPROVEMENT adds the verification-after-push half of the pattern.

### 15. `git add` atomicity + pre-rename `github/issues/` pathspec strands sibling docs
**Plugin:** project-infrastructure
**Skill:** deploy-gate, doc-workflow
**What:** When Cowork provides a paste-ready `git add A B C D` command where one of the args is a `github/issues/*.md` spec file that Claude Code is expected to `gh issue create` + rename (to `GH-N_*.md`) during its implementation session, the combined command has a silent-failure mode: if the rename happens before the `git add` runs (e.g. Claude Code processes the spec first), the pathspec on the pre-rename filename fails, `git add` aborts **atomically** — meaning A, B, and C are never staged either — and the subsequent retry almost always drops one of the sibling files from the list by hand. The deploy-gate should generate commit commands that isolate `github/issues/*.md` files so a failure on that one path does not orphan sibling doc changes.
**Why:** Hit on GTHO-v2 OI-0119 (2026-04-20). Cowork wrote the spec to `github/issues/dmi-8-cascade-rewrite.md` and provided a push command `git add OPEN_ITEMS.md V2_CALCULATION_SPEC.md UI_SPRINT_SPEC.md github/issues/dmi-8-cascade-rewrite.md`. Claude Code's next session ran `gh issue create` and renamed the file to `GH-29_dmi-8-cascade-rewrite.md` before Tim ran the add. The add failed with `fatal: pathspec 'github/issues/dmi-8-cascade-rewrite.md' did not match any files` — nothing staged. On retry the three base docs were re-added (against the now-present `GH-29_` name for the fourth), commit ca332c0 landed, but `UI_SPRINT_SPEC.md` got dropped from the retry list and sat uncommitted for ~3 hours while Claude Code went on to implement + ship the feature from the already-pushed pieces. The stranded doc had stale filename references (`dmi-8-cascade-rewrite.md` × 3) that had to be patched in a cleanup session. Same failure class is latent on every spec-handoff session that uses pre-rename filenames in the push command. The existing verify-push-landed rule (IMPROVEMENT #14) does not catch this — the push of the partial set genuinely lands on origin, so the SHA-match check passes. The bug is in what was staged, not what was pushed.
**How to apply:**
1. `doc-workflow` SKILL.md — add a rule to the "Spec Handoff to Claude Code" section: *When a Cowork session produces a new spec file in `github/issues/` without a `GH-N_` prefix, do not include that file in the Cowork-provided git add/commit command at all. Claude Code will add + commit the file when it creates the GitHub issue (which also handles the rename). Cowork's push command should only stage the design docs and OPEN_ITEMS.md.* This eliminates the race entirely.
2. `deploy-gate` SKILL.md — in the paste-ready git-push command generator: if the changed-files set includes any `github/issues/*.md` without a `GH-N_` prefix, split the command into two commits — one for the base docs (atomic), one for the spec file (isolated) — so a pathspec failure on the spec does not orphan the base-doc changes. Alternative form: one `git add` per file, each on its own line, so a failure is visible and scoped.
3. `deploy-gate` SKILL.md — add a post-commit, post-push check that reads `git status --porcelain` and flags any staged-or-modified files not in the commit. Catches the "retry dropped a file" class even without knowing about the rename.
**Where:** doc-workflow SKILL.md §Spec Handoff; deploy-gate SKILL.md §Paste-Ready Commands and §Cowork Delivery Gate.

**Related memory:** user auto-memory `feedback_push_and_prompt.md` (always provide push + CC prompt) and `feedback_verify_push_landed.md` (verify SHA on origin). This IMPROVEMENT closes the gap both miss: the push lands, the SHA matches, but the wrong set of files was in it.

### 16. OPEN_ITEMS.md closure discipline — siblings, orphans, and downstream-moot entries
**Plugin:** project-infrastructure
**Skill:** deploy-gate, doc-workflow
**What:** OPEN_ITEMS.md drifts stale because three distinct failure modes in the close-out process go unnoticed. Add three rules to make each failure mode visible at the moment it happens, not weeks later during a reconciliation sweep:

1. **Piggyback rule.** When closing an OI whose fix lands alongside a larger headline change (one commit closes multiple OIs because the underlying code path is shared), grep OPEN_ITEMS.md for every sibling OI that touches the same file or feature before committing. Flip all affected status lines in the same commit. Don't assume the headline OI is the only one the change closed.
2. **Orphan-flip belt-and-braces.** Any commit whose message cites `OI-NNNN` must also include a staged edit to OPEN_ITEMS.md in the same commit. Pre-commit grep contract: if `git log -1 --format=%B` matches `OI-\d+` then `git diff-tree --no-commit-id --name-only -r HEAD | grep OPEN_ITEMS.md` must return a match. Prevents the "fixed the code but never flipped the status line" class.
3. **Downstream-moot sweep.** When a structural change (table drop, column rename, file delete, schema_version bump, migration rule added to `backup-migrations.js`) retires a symptom that an older OI was tracking, that OI is now moot. Before committing the structural change, grep OPEN_ITEMS.md for the retired symbol or the OI ID, flip any matches to closed with a "made moot by OI-NNNN / migration NNN" note in the same commit. The person shipping the downstream change is the only one positioned to know the older OI became moot — a later reconciliation pass can only find it by accident.

**Why:** The 2026-04-20 reconciliation sweep flipped five OIs stale by a week or more — OI-0116, OI-0087, OI-0088, OI-0052, OI-0051. Each matched one of the three patterns: OI-0116 piggybacked on OI-0117 (sibling); OI-0052 piggybacked on the main.js auth rewrite (sibling); OI-0051 shipped cleanly but the status line just wasn't flipped (orphan); OI-0087 and OI-0088 became moot when OI-0113 dropped `event_observations` and migration 029 bumped schema_version to 29 (downstream-moot). All five would have shown up weeks earlier with less diagnostic cost if the three rules above had been enforced at close-out time. The Cowork Delivery Gate today has one "OPEN_ITEMS.md changes saved and pushed" step — good but insufficient: it doesn't prompt the author to consider siblings or downstream-moot entries.
**How to apply:**
1. `deploy-gate` SKILL.md — Cowork Delivery Gate checklist gains a "sibling-OI audit" step immediately after any OI-closing edit: *"Before staging the OPEN_ITEMS.md edit, grep for every OI that references the same file path, feature name, or symbol as the OI being closed. Flip all that are now resolved in the same commit — don't leave siblings to a later reconciliation pass."* Also add a "downstream-moot sweep" step for structural changes: *"When a commit drops a table, renames a column, deletes a file, bumps `schema_version`, or adds a `BACKUP_MIGRATIONS` rule, grep OPEN_ITEMS.md for the retired symbol and flip any now-moot entries to closed in the same commit."*
2. `deploy-gate` SKILL.md — add a post-commit grep contract: *"If the commit message cites `OI-NNNN`, verify `git diff-tree --no-commit-id --name-only -r HEAD | grep OPEN_ITEMS.md` returns a match. If it doesn't, the status line wasn't flipped — amend or follow with a corrective commit in the same session."*
3. `doc-workflow` SKILL.md — spec-handoff section adds a "passenger OIs" note: *"When writing a spec file or session brief that targets a headline OI, list every sibling OI expected to close as a passenger so Claude Code has a complete set of status-line edits to make in the implementation commit."* Template line for session briefs: `Closes: OI-NNNN (headline) + OI-MMMM, OI-KKKK (passengers — same code path).`
4. Optional complement in a pre-commit hook (project-scaffold): a hook that greps the commit message for `OI-\d+` and warns if OPEN_ITEMS.md is not staged. Project-specific; the skill-level rules above are the portable part.
**Where:** `deploy-gate` SKILL.md (sibling-OI audit + downstream-moot sweep in Cowork Delivery Gate; post-commit grep contract after any OI-citing commit). `doc-workflow` SKILL.md (Spec Handoff section — passenger-OI listing template). `project-scaffold` SKILL.md (optional pre-commit hook for OI-cite / OPEN_ITEMS.md staging coherence).

**Related memory:** builds on `feedback_push_and_prompt.md` (provide push command after doc edits) and IMPROVEMENT #14/#15 (verify-push-landed, atomic git add) — same family of silent-drift failures in the Cowork → Claude Code handoff. This entry closes the gap on OPEN_ITEMS.md status drift specifically.

### 17. Consumer-sweep on calc/helper fixes — when fixing a formula, grep for *other* code that computes the same value
**Plugin:** project-infrastructure
**Skill:** deploy-gate, doc-workflow
**What:** When a fix lands on a calculation, helper, or derivation, the close-out checklist must include a "consumer sweep" that greps the codebase for any other place computing the same value by hand. If a duplicate formula is found, either fix it in the same commit or consolidate both consumers behind a shared helper before closing the OI. This is the same logic as the existing OPEN_ITEMS.md piggyback rule (IMPROVEMENT #16) but one layer deeper — into the *code surface* rather than the *OI surface*. Piggyback asks "are there sibling OIs?"; consumer-sweep asks "are there sibling code paths computing the same thing?"

**Why:** OI-0139 (2026-04-30) — the move-wizard live-remaining formula was fixed in OI-0135 eight days earlier (2026-04-22). The identical formula sat duplicated in `src/features/feed/check.js` and silently regressed Tim's Pasture D feed-check sheet — a fresh bale delivered after a 0-remaining check disappeared from the next prefill. The fix would have been one commit instead of two, eight days apart, if OI-0135's close-out had included "grep for any other code computing live-remaining per (batch, location)." The duplicate formula was findable by a single `grep -rn "lastCheckUnits != null"` on the day OI-0135 shipped. This is the same class as the OPEN_ITEMS.md closure-discipline rules but expressed at the source-code layer: *a fix lands on one consumer, but other consumers of the same calculation exist and silently retain the bug*. Especially load-bearing for compute-on-read derivations (the GTHO v2 architecture has many — DMI cascades, live-remaining feed, group current farm, event start, etc.) where a duplicated formula is a latent drift point indistinguishable from the consolidated case until field data exercises both.

**How to apply:**
1. `deploy-gate` SKILL.md — Cowork Delivery Gate gains a "consumer sweep" step paired with the existing piggyback step: *"When closing an OI that fixes a calculation, helper, or derivation, grep `src/` for the symbol or formula being fixed. If duplicate implementations exist, either fix them in the same commit or refactor to consolidate behind a shared helper. Flag any remaining duplicates in OPEN_ITEMS.md as a follow-on OI before closing the headline."* Concrete grep targets: function names being changed, variable names that encode the formula intent (`liveRemaining`, `pasturePool`, etc.), and key formula tokens (`lastCheckUnits != null`, `>= dateOpened`, etc.).
2. `doc-workflow` SKILL.md — spec-handoff section: when writing a fix spec for a calc/helper, the "Files to edit" section should be preceded by a "Consumer sweep" subsection listing every consumer the helper is known to have, so Claude Code's implementation pass covers them all up front. Example for OI-0139's spec: *"Consumers of `getLiveRemainingForMove`: move-wizard Step 3 (move-wizard.js:680), sub-move close hint (submove.js), feed-check sheet prefill (feed/check.js:84-87 — currently duplicated, consolidate in this commit)."*
3. CLAUDE.md template — extend the "Architecture Audit — Before Every Commit" section with an "Invariants on shared formulas" item: *"For any compute-on-read derivation that has more than one consumer, list the consumers and the symbol/helper they all must call. Add a grep contract that fails if any consumer drifts back to a hand-rolled formula."* OI-0139 added exactly this for live-remaining (CLAUDE.md §"Architecture Audit" §6 — three grep contracts: no `lastCheckUnits != null ?` in `feed/check.js`, strict-`>` present in `feed-state.js`, every consumer surface imports `getLiveRemainingForMove`). That pattern is the deliverable shape for any consolidated derivation going forward.

**Where:** `deploy-gate` SKILL.md (Cowork Delivery Gate — add consumer-sweep step alongside piggyback). `doc-workflow` SKILL.md (Spec Handoff — Consumer sweep subsection in fix specs targeting calcs/helpers). `project-scaffold` SKILL.md / CLAUDE.md template (Architecture Audit — "Invariants on shared formulas" item with the OI-0139 three-grep-contract pattern as the canonical example).

**Related memory:** complements IMPROVEMENT #16 (OPEN_ITEMS.md closure discipline — sibling/orphan/downstream-moot rules at the OI surface) by adding the parallel rule at the code surface. Same drift class, one layer deeper.

### 18. Reconcile canonical base docs at write time — don't defer doc edits to a later reconciliation session
**Plugin:** project-infrastructure
**Skill:** doc-workflow, deploy-gate
**Status:** **Applied in plugin v0.3.0 (2026-05-06).** Doc-workflow SKILL.md adds a "Reconcile Canonical Base Docs at Write Time" section. project-instructions-template.md adds a Cowork Delivery Gate checkbox. RELEASES.md documents the rule. Plugin file: `project-infrastructure-v0.3.0.plugin`.

**What:** When a Cowork session designs a fix, change, or new feature that has implications for a canonical base design doc (architecture, schema, UX flows, calculation spec, design system, etc.), update the base doc in the same session as the OI or spec edit. Do not write "flag for separate Cowork reconciliation session" or accumulate doc changes for a later sweep. Both edits land in the same commit. Active-sprint specs (e.g., a `UI_SPRINT_SPEC.md`) are the documented exception — they intentionally accumulate during the sprint and reconcile at the end.

**Why:** OI-0160 / OI-0161 session, 2026-05-06. Cowork drafted a move-wizard fix and initially flagged a `V2_UX_FLOWS.md` §1 update as "Cowork follow-up, not Claude Code's responsibility, schedule a separate session." Tim pushed back: deferred reconciliation sessions pile up; the person who designed the change is the one positioned to update the doc accurately; a base doc that drifts from the OI is a silent design-intent drift class indistinguishable from the consolidated case until someone next reads the doc and is misled. Same shape as IMPROVEMENT #16 (OPEN_ITEMS.md closure discipline — piggyback / orphan-flip / downstream-moot all enforce "update related artifacts at the moment of the change") but at the canonical-doc surface rather than the OI surface.

A specific instance from the same session: V2_UX_FLOWS.md §17.7 line 1272 had referenced OI-0066 as P3/follow-up/open. OI-0066 closed weeks earlier (scoped moves shipped). The stale reference would have stayed there indefinitely under the deferred-reconciliation pattern, since "update line 1272" wasn't a discrete agenda item — it was something only visible to whoever was already deep in the move-wizard topic. Reconcile-at-write-time catches that class because the editor is already in the section.

**How to apply (already in plugin v0.3.0):**
1. **doc-workflow SKILL.md** — new "Reconcile Canonical Base Docs at Write Time" section between "Document-Level Change Logs" and "Handoff: Cowork to Claude Code." Explains the rule, the why, the how, and two exceptions (active sprint specs; topics with no canonical base doc).
2. **project-instructions-template.md** — Cowork Delivery Gate gains a checkbox: "Canonical base docs reconciled in this session — if any OI or spec references a base design doc, the base doc was updated in this session, not deferred."
3. **RELEASES.md** — v0.3.0 entry documents the rule in plain language.
4. **plugin.json** — version bumped 0.2.0 → 0.3.0.

**Where:** `skills/doc-workflow/SKILL.md` (new section after Document-Level Change Logs). `skills/project-scaffold/references/project-instructions-template.md` (delivery-gate checkbox). `RELEASES.md` (v0.3.0 entry). `.claude-plugin/plugin.json` (version bump). All four edits shipped in plugin v0.3.0.

**Related memory:** Stored as feedback memory `feedback_reconcile_base_docs_at_write_time.md` in the Cowork auto-memory for this user. Complements IMPROVEMENT #16 (OPEN_ITEMS.md closure discipline) — same drift class at the canonical-doc surface rather than the OI surface.

### 19. Scan Open AND Closed sections before assigning a new OI number — closed OIs keep their numbers permanently
**Plugin:** project-infrastructure
**Skill:** doc-workflow, project-scaffold (session-start protocol)
**Status:** **Applied in plugin v0.4.0 (2026-05-06).** Doc-workflow SKILL.md adds an "OI Numbering — Scan Open AND Closed Before Assigning" section. project-instructions-template.md adds a Session Start Protocol step. RELEASES.md documents the rule. Plugin file: `project-infrastructure-v0.4.0.plugin`.

**What:** When filing a new OPEN_ITEMS.md entry, the next OI number is `MAX(open ∪ closed) + 1` — not `MAX(open) + 1`. Closed OIs retain their numbers permanently in deployed history (commit messages, closed-PR references, spec filenames in git). Reusing a closed OI's number creates a collision: two unrelated entries share an ID, ID-based searches return the wrong result, commit messages and spec filenames silently overlap with already-shipped work. The one-line scan to use: `grep -oE 'OI-[0-9]+' OPEN_ITEMS.md | sort -u | tail -5`.

**Why:** GTHO-v2, 2026-05-06 — same afternoon as IMPROVEMENT #18. Cowork drafted a P1 OI about move-wizard partial-write behavior, assigned `OI-0159`, and shipped the entry into OPEN_ITEMS.md and a spec file in `github/issues/`. `OI-0159` had already been used and closed two days earlier (DMI bar tan/amber color swap, shipped + closed 2026-05-04). The trap: when OPEN_ITEMS.md uses the standard `## Open` / `## Closed` sectioning, the natural reading habit is to look at the top of `## Open`, see the highest visible OI (OI-0156 at the time), and increment by one. The closed entries below — OI-0157, OI-0158, OI-0159 (DMI bar tan), all shipped 2026-05-04 — got skipped. The collision wasn't caught until the follow-up session noticed two `### OI-0159` headers in the file. Fix was a clean renumber to OI-0162 (since 0160 and 0161 had also shipped by then), but the time spent renaming + verifying internal references is what this rule prevents.

**How to apply (already in plugin v0.4.0):**
1. **doc-workflow SKILL.md** — new "OI Numbering — Scan Open AND Closed Before Assigning" section after "Reconcile Canonical Base Docs at Write Time." Explains the trap, the one-line scan, what to do if a collision is caught after the fact (older entry keeps the number — it's already in deployed history; newer entry takes the next free number; document the renumber in the change log), and a session-start aid.
2. **project-instructions-template.md** — Session Start Protocol gains step 4: "If the session is likely to file a new OI, scan OPEN_ITEMS.md for the highest OI number across both Open and Closed sections … and note the next available number."
3. **RELEASES.md** — v0.4.0 entry documents the rule with the GTHO-v2 collision as the live example.
4. **plugin.json** — version bumped 0.3.0 → 0.4.0.

**Where:** `skills/doc-workflow/SKILL.md` (new section). `skills/project-scaffold/references/project-instructions-template.md` (Session Start Protocol step). `RELEASES.md` (v0.4.0 entry). `.claude-plugin/plugin.json` (version bump). All four edits shipped in plugin v0.4.0.

### 20. Cowork commit guidance must check working-tree state for OPEN_ITEMS.md before drafting the push command — concurrent Claude Code commits can absorb pending Cowork edits and trip the orphan-flip hook on Cowork's follow-up

**Plugin:** project-infrastructure
**Skill:** deploy-gate, doc-workflow

**What:** When Cowork drafts the paste-ready git commit/push command at the end of a session, the deploy-gate's command generator must run a state check first. If the session edited `OPEN_ITEMS.md` AND `git diff HEAD -- OPEN_ITEMS.md` returns empty (the edit is already at HEAD because a concurrent commit absorbed it), the generated command must:

1. Drop `OPEN_ITEMS.md` from the `git add` list — it's already at HEAD, so adding it stages nothing.
2. Add `--no-verify` to the `git commit` line.
3. Include a one-line note in the commit message body that the OI's `OPEN_ITEMS.md` entry shipped in commit `<SHA>` (recoverable via `git log --diff-filter=A -p OPEN_ITEMS.md | grep -B5 OI-NNNN`) and that `--no-verify` bypasses the orphan-flip hook per the documented bypass case ("OI is mentioned but not being closed in this commit").

The pre-flight check is one bash line: `git diff --quiet HEAD -- OPEN_ITEMS.md && echo "absorbed" || echo "diff present"`. If the session had a hand-on-OPEN_ITEMS.md and the result is `absorbed`, the path above kicks in.

**Why:** GTHO-v2, 2026-05-08 cowork session for OI-0164 (animals area UI rework). Cowork drafted the OI-0164 entry via the Edit tool to `OPEN_ITEMS.md`, then drafted §15.0 / §15.2 in `V2_UX_FLOWS.md` and a thin pointer in `github/issues/`. While those edits sat in the working tree (un-staged, un-committed), Claude Code committed unrelated OI-0163 work — commit `555c370`, *"feat(events): OI-0163 — Place wizard for unplaced groups (A → B → C)"*. Claude Code's commit included `git add OPEN_ITEMS.md` to flip OI-0163's status line per the orphan-flip rule. The `git add` naturally pulled in Cowork's still-uncommitted OI-0164 entry too, since both edits lived in the same file. Both shipped in the same commit and pushed to origin together.

By the time Tim ran the paste-ready Cowork command (`git add OPEN_ITEMS.md V2_UX_FLOWS.md github/issues/OI-0164_*.md && git commit -m "OI-0164 — Animals area UI rework spec..."`), `OPEN_ITEMS.md` was already at HEAD; `git add OPEN_ITEMS.md` staged nothing for that path. The commit-msg hook then fired *"OI-0164 referenced but OPEN_ITEMS.md is not in the staged diff"* and blocked the commit. Tim had to debug the commands by hand and re-run with `--no-verify`. Round-trip cost: one debug session, ~15 min, and a follow-up commit that should have been the only commit.

The trigger is **concurrent Cowork ↔ Claude Code activity in shared docs**, which is increasingly common as both agents share repos. The bug class sits next to IMPROVEMENTS #14 (verify push landed) and #15 (atomic git add for spec-rename race) — same family of silent state divergence between Cowork's mental model of the repo and the git reality. None of the existing rules catch this variant: #14's SHA-match check passes (the partial-set push lands cleanly), #15's atomic-add issue doesn't fire (no spec-rename race), and #16's OPEN_ITEMS.md closure discipline assumes Cowork *itself* is the commit author flipping the status line.

**How to apply:**

1. **deploy-gate SKILL.md — Push command generator gains a pre-flight diff check.** Before emitting the paste-ready command, run `git diff --quiet HEAD -- OPEN_ITEMS.md` for any session that edited OPEN_ITEMS.md. If the file shows no working-tree diff, the edit shipped via a concurrent commit and the generator must (a) drop OPEN_ITEMS.md from the add list, (b) add `--no-verify` to the commit line, (c) include the explanatory note in the message body. Same for any other doc subject to a similar hook (PROJECT_CHANGELOG.md if a similar hook is added in future). Document the four cases the generator handles: working-tree diff present (default add+commit), working-tree clean and HEAD ≠ origin (the concurrent commit already pushed), working-tree clean and HEAD = origin (no edit needed at all — surface as a "nothing to commit on this file" note rather than a silent omission), staged-but-not-committed (intermediate state — flag as unusual).

2. **doc-workflow SKILL.md — Spec Handoff section gains a "concurrent-edit awareness" subsection.** When Cowork edits OPEN_ITEMS.md in a project where Claude Code is known to commit autonomously (any project with a CLAUDE.md that grants Claude Code commit authority on PROJECT_CHANGELOG / git operations — i.e. most modern projects), Cowork should `git fetch && git status` before drafting the push command, not after the user reports a failure. Concretely: the deploy-gate's session-end protocol should `git fetch origin <branch>` and `git log HEAD..origin/<branch> --name-only -- OPEN_ITEMS.md` to detect commits that landed on origin during the session and may have absorbed Cowork's edits.

3. **(Optional, project-specific) Orphan-flip hook gets a transitive-satisfaction clause.** If `git log --since="<deploy-gate-recent-window>" -p -- OPEN_ITEMS.md | grep -q "OI-NNNN"` finds the OI ID added to the file in a recent commit on the current branch, the current commit's reference is satisfied transitively and the hook passes without `--no-verify`. The "recent window" is project-tunable (e.g. 1 hour, or "since last push to origin"). Skill-level rule above is the portable cure; this hook polish is the belt-and-braces complement.

**Where:** `deploy-gate` SKILL.md (Push command generator — pre-flight `git diff HEAD -- OPEN_ITEMS.md` check + `--no-verify` defaulting + the four-case state matrix in the generator's docstring). `doc-workflow` SKILL.md (Spec Handoff section — concurrent-edit awareness subsection with the `git fetch && git log HEAD..origin/<branch>` pattern). Optional: pre-commit hook template in `project-scaffold` SKILL.md (transitive-satisfaction clause for the orphan-flip rule).

**Related memory:** Builds on IMPROVEMENTS #14 (verify push landed), #15 (atomic git add for spec-rename race), #16 (OPEN_ITEMS.md closure discipline — sibling/orphan/downstream-moot). Same family of silent-state-divergence-in-Cowork-handoff failures; this entry covers the concurrent-Claude-Code-commit variant. User auto-memory: complements `feedback_push_and_prompt.md` and `feedback_verify_push_landed.md`.

**Related memory:** Same family as IMPROVEMENT #16 (OPEN_ITEMS.md closure discipline — orphan-flip rule) and IMPROVEMENT #18 (reconcile base docs at write time) — all three are "the artifact you're touching has invisible-from-here state that you must check before writing." OI numbering's invisible state is the closed-section history; orphan-flip's is the staged-files set; reconcile-at-write-time's is the canonical doc that wasn't open in your editor.

## Applied

_(Entries move here after the plugin skill is updated)_
