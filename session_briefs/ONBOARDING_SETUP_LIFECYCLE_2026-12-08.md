# SESSION_BRIEF — #437 PR D guided setup lifecycle: any new farm gets it, finishing hides it, and unfinished setup resumes

**Generated:** 2026-12-08 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build (after lock)
**Source:** GTHO Design session, from Tim's direction of 2026-12-08 6:40 AM ET (t2089u, relayed by Orchestrator)
**Status:** **PROPOSED. Not ready for GTHO Build (in-scope decisions still open: Q-L1 to Q-L5, §10).** Nothing here is approved, built, applied or deployed. Tim's message is direction only. It is not approval of any build, migration, deploy or go-live step.
**Parent:** #437 PR D, brief [`ONBOARDING_PR_D_2026-12-06.md`](ONBOARDING_PR_D_2026-12-06.md) (LOCKED at `2e5d9217`; current text on `origin/main` `2f10ceaa`, which adds §12 to §16). This brief **adds to** that one. It changes no locked pick; where it touches a locked rule it says so (§11).
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`. Build writes those from this brief once it is LOCKED.

## 0. One paragraph

Today the guided setup is reachable through two **test lists** (`GTHO_ONBOARDING_GUIDED_USERS`, `GTHO_ONBOARDING_OPERATIONS`) and a per-session checklist that lives only inside one chat session. Tim's direction is that this is a temporary state: **any new farm should be offered the guided setup, it should go away for that farm once setup is complete, and an unfinished setup should carry over between sessions, with a checklist the farmer can see and the assistant can use to pick the next step.** This brief adds a **per-farm setup lifecycle** (not started, in progress, completed, dismissed), a **persisted checklist** that survives sessions, a rule for **who is offered what**, and the **retirement of the test lists**. The 7-day session, the hosted login, the kill switch, the draft and the audit all stay as locked.

## A. Tim's direction (exact words, 2026-12-08 6:40 AM ET, t2089u via Orchestrator)

> "Ok the list is just a temporary state? Going forward that isn't the right way to do it. Any new farm would get it and once setup is complete it would be suppressed for that farm. There also needs to be a way to provide continuity between sessions as most people would not have it completed in one pass. Probably a check list type list for the user to see that also helps the bot from a guided standpoint?"

Orchestrator's answer to Tim: `GUIDED_USERS` and `OPERATIONS` are only the test gate. The test sign-up path (Tim's `+` alias sign-up, then `GUIDED_USERS` set to that user id) **stays as is for now**.

## B. What the locked brief and the code already cover (checked on `origin/main` `2f10ceaa`; brief locked at `2e5d9217`)

`2e5d9217` is on `origin/main` (ancestor). The brief changed after it: 268 lines added, §12 to §16 (S0 to D1b-2 rulings and the 2026-12-07 block). Code refs are at `2f10ceaa`.

| # | Tim's part | Covered? | Brief refs | Code refs | What is missing |
|---|---|---|---|---|---|
| a | **Eligibility for any new farm, not a list** | **Partly** | §3.1 (eligibility on sign-up), §7 G4 and G7 (`GUIDED_USERS='*'`), §9 item 2 (rollout), §15 ruling 7 and the 2026-12-07 items 5 and 6 (guided-owner, `farmAllowed`) | `src/features/onboarding/guided-gate.js` `chooseSetupScreen`; `src/main.js` ~350 (asked only when the user has **no** local operation); `server/handler.js` `eligibility` (`GUIDED_USERS` only), `farmAllowed`, `requireAllowlisted`, `listSessions.can_start` | After G7 (`'*'`) every new sign-up and every owner is eligible, so "any new farm" works **by setting both lists to `*`**. But eligibility is still a list, not a farm state. It is decided only at sign-up. A farm created through the fallback wizard (AI down or offline) is never offered it later. Nothing stops it being offered again after setup is done. |
| b | **Per-farm completed or suppressed state** | **Not covered** | §3.3 (sessions end, expire), §9 item 3 ("the checklist stores nothing and is advisory") | No column or table holds it (no `onboarding` field in `operations`, `farms` or `farm_settings`; only `onboarding_sessions.status` = active, ended or expired). `guided-settings.js` shows Start whenever `can_start` is true | "Session ended" means the hosted login is revoked, not that the farm finished setup. No complete, dismissed or reopen concept exists. |
| c | **Resume across sessions** | **Partly** | §3.3 (7 days, +7, 30-day cap, "Leave for now"), §15 rulings 4 and 5 (transcript and section states kept per session), §15 ruling 7 ("resumes from Settings → Guided setup"), skill `01-guided-setup-arc.md` ("pick up where they stopped") | `client/chat.js` loads `api.history(operationId, session.id)`; `server/settings-states.js` (states are `tool` turns in the session's conversation, `conversationIdFor(session.id)`) | **Within** one session (up to 30 days) resume works: history and section states reload. **Across** sessions it does not: §15 ruling 5 says "A new session starts with every section untouched"; the draft (§3.5, M1) is per session and purged 30 days after the session ends; nothing carries over after End or expiry. |
| d | **User-visible checklist that also drives the assistant** | **Partly** | §3.4 (checklist of sections: answered, skipped, untouched), §15 ruling 5 (T18) and ruling 6, §3.6 (`onboarding_checklist` data areas, computed on read), skill `08-progress-and-finishing.md` | `client/chat.js` `renderChecklist` with Keep current and Skip; `settings-states.js` `settingsSectionsList`, `sectionsContextItem` (the model gets section states as data). `onboarding_checklist` is **not built** (no match in `src/`); skill 08 says "This version has no checklist tool" | The checklist shows **only inside the chat**, for the 7 Settings sections only. Settings → Guided setup shows a session list, not progress. The data areas (paddocks, groups, classes, animals, feed, batches) have no list, stored or computed, until D2 (#565). No single list serves both the farmer and the assistant. |

## 1. Model: one lifecycle per operation ("farm")

**Key (Design default D1).** One lifecycle per **operation**, the same unit the sessions, billing caps, allowlists and audit already use. The brief uses "farm" for the operation throughout. A multi-farm operation has one checklist, and the Q-C1 A `farm_id` rule still decides which farm a given save targets.

| State | Meaning | Who sets it | Offered the guided setup? |
|---|---|---|---|
| `not_started` | The farm exists and setup has not begun (a new farm, or one created by the fallback wizard). Default for any operation created after this ships. | Created lazily by the function on first read (owner JWT) | **Yes**: setup card and Start (§3) |
| `in_progress` | The owner pressed Start at least once, or saved or skipped a checklist item | Function, on the owner's Start or the owner's item action | **Yes**: "Continue setup" with progress |
| `completed` | The owner finished setup (Q-L1) | Owner action `setup_finish` only | **No card.** Start stays in Settings → Guided setup as "Set up again" |
| `dismissed` | The owner chose not to be offered it (Q-L2) | Owner action `setup_dismiss` only | **No card.** Same Settings entry as `completed` |

**Transitions.** `not_started` to `in_progress` (Start or first item action). `in_progress` to `completed` (Finish) or to `dismissed`. `not_started` to `dismissed`. `completed` or `dismissed` to `in_progress` (**Reopen**: Start from Settings → Guided setup; checklist progress is kept). No other transition. **Only the farm owner** changes state (same rule as Start, §9 item 1). **The model has no tool that changes a state or an item**, as with I9 and §15 ruling 5: the farmer's tap in the app is the only writer.

**What does not change state.** A session ending or expiring (§3.3), the kill switch going off and on, a failed provider call, a member or admin viewing the list. The state is a fact about the farm, not about a session.

## 2. Checklist: one persisted list, two kinds of item

The checklist is the single list the farmer sees and the assistant reads. **Item ids are fixed** (Build uses these exact strings, like the §16 ruling 2 section ids).

| Order | Item id | Kind | Done when | Where it is fixed in the app |
|---|---|---|---|---|
| 1 to 5 | `grazing`, `feeding`, `nutrient_prices`, `season`, `reporting` | Settings section (§3.4, §16 ruling 2) | The farmer approved the card, pressed Keep current (`answered`), or pressed Skip (`skipped`) | Settings → Farm cards, as the walkthrough |
| 6 | `breeding` | Settings section; **only for farms that run cattle, sheep or goats** (T16) | as above | Settings → Preg check / Return to cycle |
| 7 | `dairy` | Settings section; **dairy farms only** (T16) | as above | Settings → Dairy |
| 8 | `locations` | Data area (§3.6 `onboarding_checklist`) | At least one paddock exists and every active one has an area, **or** the owner marked it "We don't use this" (`skipped`) | Locations |
| 9 | `groups` | Data area | At least one group, or skipped | Animals → Groups |
| 10 | `animal_classes` | Data area | The seeded classes exist and each has a weight and DMI %, or skipped | Animals → class sheet |
| 11 | `animals` | Data area | At least one animal, each with a class and a group, or skipped | Animals |
| 12 | `feed_types` | Data area | At least one feed type, or skipped | Feed |
| 13 | `batches` | Data area | At least one inventory batch, or skipped | Feed |

Screen names in the "Where it is fixed" column are approximate; Build lists the exact Settings and screen labels in its PR body (as the parent brief §3.5 asks).

Not items: the bootstrap (shown as a first row, "Farm created", always done, not counted), the optional treatment and input lists (offered by the assistant, §3.5 and skill 01 step 6, never required), and every guide-only row of §3.4.

**Two kinds of state.**
- **Stored** (new, §7): an item's `answered` or `skipped`, written only by the owner's tap or the owner's Approve. A Settings item `answered` stays answered even if the value is later edited; a farmer who wants to redo it taps Reopen on that row (sets it back to untouched).
- **Computed on read** (as §3.6 already says): whether a data area has rows. Nothing about data counts is stored, so it can never go stale. A data area shows as done when the computed rule holds, as skipped when the stored skip exists, and as to-do otherwise. A stored skip and a computed done can both be true; done wins in the display.

**Progress** is `done or skipped` over total items for this farm (T16 gating decides the total). It is advice and a display, not a gate: nothing is blocked by an unresolved item (§9 item 3 stays true for the assistant's tools).

**The assistant reads the same list.** On every turn the function builds one data item (framed as data, never an instruction, §16 ruling 3) from the stored states (owner JWT) plus the computed data areas (the hosted login, through the same code as `onboarding_checklist`). It replaces `sectionsContextItem` for sessions on a farm with a lifecycle row. The assistant offers the **first unresolved item in list order**, and follows the farmer if they jump elsewhere. It cannot mark an item.

## 3. Who is offered the guided setup (eligibility)

All four conditions must hold. This replaces "is on a list" as the **product** rule; the lists remain only a rollout limiter (§8).

1. **The kill switch is on** (`GTHO_ONBOARDING_ENABLED`) and the assistant is ready (prompt bundle and secrets present). Off means no card, no Start, and the four-step wizard for new sign-ups. States are untouched (T33 holds).
2. **The caller is an accepted owner** of the farm (server-side role, as `farmAllowed` today). Admins and team members see progress read-only (Design default D2, same as the audit, §9 item 1).
3. **The farm's state is `not_started` or `in_progress`** for the **prompt** (card, banner, auto-open). `completed` and `dismissed` farms are never prompted. They can still **start** from Settings → Guided setup while conditions 1 and 2 hold and no session is active (this is Reopen).
4. **Rollout.** Until G7, the existing allowlist decides who may use the assistant at all (`farmAllowed`, unchanged). From G7, there is no rollout limiter (§8).

**New sign-ups (no operation yet).** `GET /eligibility` is unchanged in shape and still takes only the user, because no farm exists yet: `guided` is true when conditions 1 and 4 hold for that user. A new sign-up is therefore offered the guided bootstrap, and the operation it creates starts `not_started`.

**Any new farm, including one the AI could not set up.** An operation created through the fallback wizard (AI down, offline, or not yet rolled out) also starts `not_started`. The first time its owner is online and conditions 1, 2 and 4 hold, the farm is offered the setup card. This is how "any new farm gets it" is true even when the sign-up screen could not offer the guided path.

**Existing farms (Q-L3).** Decided by Q-L3 below. The recommended default marks every existing operation `completed` in the migration, so nothing nags Tim's farm, the demo dairy or any farm already running.

## 4. Resume behaviour

- **Stored checklist, per farm.** Item states live with the farm (§7), not in a session, so Start on day 40 sees what was answered on day 2.
- **A new session starts where the farm is.** Start (Settings → Guided setup, the card, or "Continue setup") creates a new session as today (§3.3: 7 days, +7, 30-day cap, one at a time, kill switch, monthly stop checked at Start only). The chat opens with the checklist and the assistant says where it is picking up (skill 01 already says this for a reopened chat; v0.2.0 makes it use the farm checklist, §9).
- **The draft carries over** (change to §3.5 and M1). `onboarding_draft_rows` is keyed to the **operation**, with the session id as "last touched by", not as its owner. A new Start **adopts** the farm's unsent draft. The draft is purged **N days after its last change**, not after a session ends. N is Q-L5. The draft is still not farm data, not synced, not in backups. M1 is not written yet, so this costs nothing but the shape.
- **Prior chat text is not replayed to the model** (I5, I6, the 48,000-token budget). Continuity comes from the checklist, the draft and the farm's own data. Whether to also carry a short "where we left off" note is **deferred** (§12).
- **Past sessions stay visible** in Settings → Guided setup as today (list, audit). A farmer can read the transcript of a session that is still active; reading an ended session's chat is deferred (§12).
- **Cost and limits.** Each session keeps its own cap (1,500 requests) and the GTHO-wide monthly stop (4,500, checked at Start only). Several short sessions per farm use the monthly stop faster than the one-session-per-farm sizing in Q-F1. **The G7 cost check must size sessions per farm, not farms** (§8).

## 5. Completion, dismissal and reopen

- **Finish** (`setup_finish`, owner only; a function action, not a model tool). Offered per Q-L1. It records `completed_at` and `completed_by`, sets state `completed`, and **ends the active session** the same way End does (bot member removed, login banned, connection revoked; idempotent). Any item still to-do at that moment is stored as `skipped` (the confirm text lists them first, in plain words), so Reopen shows the true picture.
- **Dismiss** (`setup_dismiss`, owner only), per Q-L2: records `dismissed_at` and `dismissed_by`. It does not end a running session (the farmer ends it with End as today).
- **Reopen** (owner only): Start from Settings → Guided setup on a `completed` or `dismissed` farm sets `in_progress`, clears nothing, and starts a session. Audited (new audit actions, §7).
- **Suppression** means: no setup card, no "Continue" row on the dashboard, no auto-open after sign-in, and `show_prompt` false in the function's answer. It does **not** remove Settings → Guided setup, the session list or the audit (members still read the report).
- **The assistant cannot declare a farm complete.** It may say "that was the last item; press Finish setup when you're ready". It has no tool for it (I9 holds; S8 stays true).

## 6. Where it shows (Q-L4)

Rec: **a "Finish setting up your farm" card on the dashboard** (progress such as "4 of 12 done", one button "Continue"), visible only to the owner while the state is `not_started` or `in_progress`, plus **the full list in Settings → Guided setup** for every member (read-only for non-owners) and **inside the chat** as today. The card opens the chat (a new session when none is active) full screen with "Leave for now" (§15 ruling 7). Offline, the card and the list are not shown (state is server-side); the app is unaffected. Nothing else in the app changes. No email, push or other reminder is in scope (D3, §12).

## 7. Data and migration (spec only; **Design writes exact SQL after the locks; apply needs Tim's separate yes and a verified backup**)

**One new migration, file only, number 066** (065 froze at the end of D1b-2, brief §7 and §15 ruling 1; Build confirms 066 is free when it starts). It is unapplied until Tim's card (G1-style). Two small tables, both server-written with the **owner's own JWT** under RLS (not the service role), as the draft table is:

- `operation_setup` (one row per operation): `operation_id` (primary key, references `operations` on delete cascade), `status` (check: `not_started`, `in_progress`, `completed`, `dismissed`; default `not_started`), `status_reason` (text, null; `existing_farm` for backfilled rows), `status_changed_at`, `status_changed_by`, `completed_at`/`completed_by`, `dismissed_at`/`dismissed_by`, `created_at`, `updated_at`.
- `operation_setup_items` (one row per stored item state): `operation_id`, `item_id` (check: the §2 ids), `state` (check: `answered`, `skipped`; "untouched" is no row), `updated_at`, `updated_by`; primary key (`operation_id`, `item_id`). A table of rows, not one jsonb document, so two taps never overwrite each other.

**RLS and safeguards.** Members select (human roles); owners insert, update and delete; bots, `anon` and non-members refused. Each table gets the restrictive `connector_onboarding_live` policy (AGENTS.md migration rule 6d). A harness test asserts cross-farm refusal. Rollback file and a pre-check, as for 065. A database guard refuses an update of `status` by anyone who is not an accepted owner of that operation.

**Backfill (decided by Q-L3).** If Q-L3 is the recommended A, the migration inserts one `completed` row (`status_reason = 'existing_farm'`) for every operation that exists at apply time. That is a **data write**, so the apply card must say so and the backup is verified first. New operations get no row until the function reads them (lazy create, `not_started`).

**Not in `BACKUP_TABLES`, not in the sync registry.** The tables are server-state read through the function, like drafts and sessions. **OPEN (Design, before the SQL is written):** whether a restore from a backup should preserve `completed` (a restored farm that lost its row would be offered setup again). Default: a missing row on an operation older than the migration date is treated as `completed`, so a restore never re-prompts an old farm. Build lists the exact rule in its PR.

**No other schema change.** Section states stop being written as transcript turns for farms on this lifecycle; the transcript keeps its `approve` and tool turns as audit and history (§15 ruling 4). Build removes the transcript-derived read for the checklist and keeps the turns.

New audit actions (CHECK widening in 066): `setup_finished`, `setup_dismissed`, `setup_reopened`.

## 8. Retiring the test gate

| Step | What changes | Needs |
|---|---|---|
| Now (test gate) | `GUIDED_USERS` = Tim's test sign-up; `OPERATIONS` empty; ENABLED true; ORIGINS set (§15 item 8). Unchanged by this brief | nothing |
| Lifecycle ships (new PR, §13) | State decides **whether the prompt is shown**; the lists still decide **who may use it**. No secret changes | Design PASS, 066 apply card |
| G7 (existing card, unchanged conditions) | `GUIDED_USERS` and `OPERATIONS` set to `*`: every new farm is eligible by the rules in §3. **The G7 cost check sizes sessions per farm** (§4) | Tim card (G7) |
| After G7 and one clean watch period (Design default D4) | A cleanup PR **removes the two lists and `farmAllowed`'s list branches**. `GTHO_ONBOARDING_ENABLED` stays for good as the kill switch, plus `ORIGINS`, `LIMITS`, the key and the OAuth client | Design PASS; secrets unset on a Tim card |

Why remove rather than keep an override: a per-farm or per-user list is the "temporary state" Tim described. The kill switch plus the per-farm caps already cover the emergency case. Tim can overrule D4.

**The daily watcher** (§15, 2026-12-07 item 6) changes after G7: "non-allowlisted eligibility" becomes "any `completed` or `dismissed` farm shown a prompt" (should be zero) and "farms with more than N sessions in 30 days" (a cost signal; N is a Build default Design reviews).

## 9. Prompt and skills (Design, after the build)

`bots/templates/gtho-onboarding/` v0.2.0, delivered after the lifecycle build names its final data item: skill 01 (greet from the farm checklist, say where it is picking up, first unresolved item), skill 08 (progress comes from the checklist, not the assistant's own counting; "Finish setup" is the farmer's button; what Reopen means), skill 02 (a section's state is the farm's, not the session's). No credentials, farm data or ids. Build bundles it as before.

## 10. Open decisions (Tim). Design recommendations starred

Each is one question with plain options. None is decided; the card goes to Tim through Orchestrator.

- **Q-L1. What counts as "setup complete"?**
  - A. Only the farmer decides: a "Finish setup" button is always there.
  - **B ★. The farmer decides, with a nudge.** Once every checklist item is done or skipped, the app offers "Finish setup". The farmer can also finish early; a plain confirmation lists what is still open and records it as skipped.
  - C. Automatic: complete as soon as a minimum exists (a paddock, a group and an animal, and the settings reviewed). No button.
- **Q-L2. Can a farm turn the setup offer off, and bring it back?**
  - **A ★. Yes.** The card has a "Don't show this again" (with a confirm), and the owner can reopen from Settings → Guided setup any time, keeping progress.
  - B. No dismiss: the card stays until the farm finishes setup.
  - C. Dismiss is only in Settings, never on the card.
- **Q-L3. What do farms that already exist get (your farm, the demo dairy, any farm already running)?**
  - **A ★. Nothing changes.** They are marked complete, no card. Settings → Guided setup still lets an owner start it.
  - B. Each gets a one-time, dismissible card: "Want to review your setup with the guide?"
  - C. Each gets the full checklist, with the items the data already satisfies shown as done.
- **Q-L4. Where does the owner see the checklist?**
  - **A ★. A dashboard card ("4 of 12 done", Continue), plus the full list in Settings → Guided setup and inside the chat.**
  - B. Settings → Guided setup and the chat only; nothing on the dashboard.
  - C. A banner on every screen until setup is done or dismissed.
- **Q-L5. How long does unfinished typed-in work wait (animals or feed entered in the draft but not yet imported)?** Settings you already answered never expire.
  - **A ★. 30 days after the last change** (the number the draft already uses), then it is cleared.
  - B. 90 days after the last change.
  - C. Until the farmer clears it.

**Design defaults in this brief (reversible; Tim accepts them when he locks, as with §9 of the parent brief):** D1 one lifecycle per operation; D2 admins and team members see progress read-only, only the owner acts; D3 no email, push or other reminders; D4 the two lists are removed after G7 and one clean watch period; D5 no replay of earlier chat text to the model; D6 the "Farm created" row is shown but not counted. If Tim wants reminders (D3), that is a separate build with a new mail path.

## 11. Effects on the locked brief (to apply when this brief is LOCKED, not before)

- §3.1: eligibility becomes "enabled, owner, state not completed or dismissed, rollout" (§3 above). The sign-up `GET /eligibility` answer is unchanged.
- §3.4 and §15 ruling 5: section states move from the session transcript to the farm's stored items (§7); "A new session starts with every section untouched" no longer holds for farms with a lifecycle.
- §3.5 and M1: the draft is keyed to the operation and purged N days after its last change (Q-L5), not 30 days after the session ends.
- §3.6: `onboarding_checklist` returns the data areas of §2 and is the assistant's source for them; the function adds the stored items.
- §9 item 2 (rollout) and item 3 ("the checklist stores nothing"): item 3 changes to "item states are stored per farm; data areas are computed".
- §7 G7: add "sessions per farm" to the cost check.

## 12. Explicitly deferred

- Carrying a short "where we left off" note from the last session into the next: deferred because the checklist, the draft and the farm data already carry the state; this increment ships without it.
- Reading an ended session's chat transcript in the app: deferred; the audit report and session list remain.
- Email, push or in-app reminders to a farmer who left midway (D3): deferred; the dashboard card is the only nudge.
- Per-farm lifecycle inside a multi-farm operation (D1): deferred until an operation with several farms exists in practice.
- Documents and photos (Phase 2, D3 in the parent brief) and undo (Phase 3): unchanged.

## 13. What to build (after lock) and acceptance tests

**Build, in one PR ("D1c", §14).** Migration 066 as a file (§7); the function actions `setup` (read: state, items, `show_prompt`, `can_start`, progress; any accepted person), `setup_item` (owner: set `answered`, `skipped` or back to untouched), `setup_finish`, `setup_dismiss`; `settings_section` and the Approve path also write the stored item; the unified checklist data item for the model (§2); the dashboard card and the Settings → Guided setup list (Q-L4); eligibility and `can_start` per §3; the audit actions; tests below. **Nothing deploys, applies or flips from the PR** (parent §7).

**Acceptance tests (L-numbered, to avoid the parent's T numbers).**
- L1. A new operation has no row; the first owner read creates `not_started`; a member read does not create or change it.
- L2. State changes only through the owner actions; a team member, admin, bot login, non-member and anon are refused by the function and by RLS (DB test); the database guard refuses a non-owner `status` update.
- L3. Start moves `not_started` to `in_progress`; a session ending, expiring or the kill switch toggling changes no state.
- L4. Eligibility: owner of a `not_started` or `in_progress` farm is offered the card; `completed` and `dismissed` farms get `show_prompt` false but can still Start from Settings (Reopen); a non-owner never gets Start; kill switch off gives no card and no Start; sign-up `guided` follows the user rule only.
- L5. A farm created by the fallback wizard (offline or `guided: false`) starts `not_started` and is offered the card once online (the sign-up path from T2 still shows the wizard).
- L6. Resume: answer two sections, End the session, Start a new one: the two stay answered, the rest untouched, and the assistant's context lists them; the unsent draft is adopted by the new session.
- L7. Items: each of the §2 ids is accepted; any other id is refused; T16 gating applies to `breeding` and `dairy`; a data area shows done from computed rows and skipped from a stored skip; done wins.
- L8. Finish: with unresolved items it needs the confirm, stores the unresolved as `skipped`, ends the active session idempotently, writes `completed_at` and one audit row; the model has no tool for it (the registered tool list contains no setup-state tool; grep and test).
- L9. Reopen from `completed` or `dismissed` keeps every item state and starts a session; audited.
- L10. Backfill (Q-L3 A): after the migration every pre-existing operation is `completed` with `existing_farm`; none shows a card; a farm created after it is `not_started`. Rollback restores the previous behaviour.
- L11. The checklist card and list: counts match the function; non-owners see no buttons; offline shows nothing and breaks nothing.
- L12. Draft retention (Q-L5): a draft untouched past N days is purged; one touched within N days survives session end and is adopted.
- L13. Cross-farm isolation with two farms: farm A's items, state and draft never appear for farm B (RLS test and a function test with interleaved requests, I5).
- L14. Prompt bundle test still passes with v0.2.0 (tool names equal `ONBOARDING_TOOL_NAMES`).

## 14. Queue placement (proposal; Design does not create or edit issues)

See the Design report to Orchestrator for the issue text. In short: a **new child of #437, "P6f — Setup lifecycle and persisted checklist"**, sitting **between D1 (live) and D2 (#565 draft and import)**, because D2's draft shape (§4) and `onboarding_checklist` (§2) depend on it. #564 gets a closing note, #565 and #566 gain a dependency, #567 and #568 are unchanged apart from the v0.2.0 prompt line.

## 15. Docs this work owes

`V2_UX_FLOWS` (setup card, Settings → Guided setup checklist, Finish, Dismiss, Reopen), `V2_SCHEMA_DESIGN` (the two tables) and `V2_MIGRATION_PLAN` §5.3 (066), `V2_INFRASTRUCTURE` §8 (new function actions, the test lists' retirement), `DOCS_MAP.md` rows (`onboarding/`, `supabase/migrations/`), the parent brief §11 edits above, and `bots/templates/gtho-onboarding/` v0.2.0.

## Ready-for-build gate (Design's walk, 2026-12-08; see AGENTS.md and Homelab/project-framework AGENTS.md §3)

**Result: NOT READY.** Build would otherwise invent the following until Q-L1 to Q-L5 are answered. Items 6 to 9 are Design's to finish before the lock.

## In-scope decisions Build would otherwise invent

1. What "complete" means and whether Finish needs every item resolved (Q-L1).
2. Whether a farm can dismiss and how it reopens (Q-L2).
3. What existing farms get, and so whether 066 backfills (Q-L3).
4. Where the checklist shows (Q-L4).
5. The unfinished-draft retention N (Q-L5).
6. **Design to write:** the exact 066 SQL, the database guard, the CHECK widening and the rollback, after Q-L1 to Q-L3 (Design owns this per parent §7).
7. **Design to write:** the exact request and response shapes of `setup`, `setup_item`, `setup_finish`, `setup_dismiss` and the dashboard card copy keys (Design checks wording in review, as §15 ruling 7).
8. **Design to rule:** the restore rule for a missing row (§7 OPEN) and the watcher's session-count N (§8).
9. **Pinned surfaces not yet walked line by line:** `connector_onboarding_live` policy shape (migration 065 for the exact text), `BACKUP_TABLES` and the sync registry (to confirm nothing registers the new tables), the dashboard card slot in `src/features/dashboard/`. Walked at a summary level only.

(Not empty, so the Status stays "Not ready".)

## References
- `session_briefs/ONBOARDING_PR_D_2026-12-06.md` (§3.1, §3.3 to §3.6, §7, §9, §15 and the 2026-12-07 block, §16)
- `src/features/onboarding/guided-gate.js`, `src/main.js` (~350), `server/handler.js`, `server/settings-states.js`, `client/chat.js`, `client/guided-settings.js`
- `bots/templates/gtho-onboarding/skills/01-guided-setup-arc.md`, `08-progress-and-finishing.md`
- #437, #564 to #568, #441 queue
