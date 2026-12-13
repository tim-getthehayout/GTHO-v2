# SESSION_BRIEF — #437 PR D guided setup lifecycle: any new farm gets it, finishing hides it, and unfinished setup resumes

**Generated:** 2026-12-08 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build (after lock)
**Source:** GTHO Design session, from Tim's direction of 2026-12-08 6:40 AM ET (t2089u, relayed by Orchestrator)
**Status:** **LOCKED.** Tim locked this brief on card **t2090s8349**, 7:41 AM ET, 2026-12-08 (relayed by Orchestrator): **Q-L1 B, Q-L2 A, Q-L3 A, Q-L4 A, Q-L5 C** (§10). He did not overrule the Design defaults D1 to D6, so they stand. Locking the spec is not approval of any migration apply, deploy or go-live step: **applying 066 needs Tim's card and a verified backup**, and its backfill is a data write. The test sign-up path stays as is.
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
| `not_started` | The farm exists and setup has not begun (a new farm, or one created by the fallback wizard). Default for any operation created after 066 is applied. | Created lazily by the function on the first **owner** read (owner JWT); see §7 restore rule for a missing row | **Yes**: setup card and Start (§3) |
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
- **Stored** (new, §7): an item's `answered` or `skipped`, written only by the owner's tap or the owner's Approve. A Settings item `answered` stays answered even if the value is later edited; a farmer who wants to redo it taps Reopen on that row (sets it back to untouched). *(Superseded Dec 8, Build clarification Q3: there is no per-item Reopen; a skipped or done item is redone by working it again in the chat, and the only reopen is the farm-level "Set up again" in Settings → Guided setup.)*
- **Computed on read** (as §3.6 already says): whether a data area has rows. Nothing about data counts is stored, so it can never go stale. A data area shows as done when the computed rule holds, as skipped when the stored skip exists, and as to-do otherwise. A stored skip and a computed done can both be true; done wins in the display.

**Progress** is `done or skipped` over total items for this farm (T16 gating decides the total). It is advice and a display, not a gate: nothing is blocked by an unresolved item (§9 item 3 stays true for the assistant's tools).

**Computed rules for the data areas (exact, so Build does not choose).** Read as the hosted login when a session is active, otherwise with the caller's JWT (members can read their farm). "Active" means not archived.
- `locations`: at least one active location (`locations.archived` false or null) **and** every active location has `area_hectares` greater than 0.
- `groups`: at least one active group (`groups.archived_at` null).
- `animal_classes`: at least one **active** class (`animal_classes.archived` false or null), and every active class has `default_weight_kg` and `dmi_pct` filled. *(Dec 8, Build clarification Q4.)*
- `animals`: at least one **active** animal (`animals.active` true or null; the column defaults to true), and every active animal has `class_id` and an open `animal_group_memberships` row (`date_left` null). `animals` has no `archived` column. *(Dec 8, Build clarification Q4.)*
- `feed_types`: at least one active feed type (`feed_types.archived` false or null).
- `batches`: at least one active inventory batch (`batches.archived` false or null).
Counts are of rows in the farm's operation; a multi-farm operation counts all its farms (D1).

**The assistant reads the same list.** On every turn the function builds one data item (framed as data, never an instruction, §16 ruling 3) from the stored states (owner JWT) plus the computed data areas (the hosted login, through the same code as `onboarding_checklist`). It replaces `sectionsContextItem` for sessions on a farm with a lifecycle row. The assistant offers the **first unresolved item in list order**, and follows the farmer if they jump elsewhere. It cannot mark an item.

## 3. Who is offered the guided setup (eligibility)

All four conditions must hold. This replaces "is on a list" as the **product** rule; the lists remain only a rollout limiter (§8).

1. **The kill switch is on** (`GTHO_ONBOARDING_ENABLED`) and the assistant is ready (prompt bundle and secrets present). Off means no card, no Start, and the four-step wizard for new sign-ups. States are untouched (T33 holds).
2. **The caller is an accepted owner** of the farm (server-side role, as `farmAllowed` today). Admins and team members see progress read-only (Design default D2, same as the audit, §9 item 1).
3. **The farm's state is `not_started` or `in_progress`** for the **prompt** (card, banner, auto-open). `completed` and `dismissed` farms are never prompted. They can still **start** from Settings → Guided setup while conditions 1 and 2 hold and no session is active (this is Reopen).
4. **Rollout.** Until G7, the existing allowlist decides who may use the assistant at all (`farmAllowed`, unchanged). From G7, there is no rollout limiter (§8).

**New sign-ups (no operation yet).** `GET /eligibility` is unchanged in shape and still takes only the user, because no farm exists yet: `guided` is true when conditions 1 and 4 hold for that user. A new sign-up is therefore offered the guided bootstrap, and the operation it creates starts `not_started`.

**Any new farm, including one the AI could not set up.** An operation created through the fallback wizard (AI down, offline, or not yet rolled out) also starts `not_started`. The first time its owner is online and conditions 1, 2 and 4 hold, the farm is offered the setup card. This is how "any new farm gets it" is true even when the sign-up screen could not offer the guided path.

**Existing farms (Q-L3 A, locked).** Every operation that exists when 066 is applied is marked `completed` by the migration (backfill, §7). Nothing nags Tim's farm, the demo dairy or any farm already running. The owner can still open guided setup from Settings → Guided setup (Reopen).

## 4. Resume behaviour

- **Stored checklist, per farm.** Item states live with the farm (§7), not in a session, so Start on day 40 sees what was answered on day 2.
- **A new session starts where the farm is.** Start (Settings → Guided setup, the card, or "Continue setup") creates a new session as today (§3.3: 7 days, +7, 30-day cap, one at a time, kill switch, monthly stop checked at Start only). The chat opens with the checklist and the assistant says where it is picking up (skill 01 already says this for a reopened chat; v0.2.0 makes it use the farm checklist, §9).
- **The draft carries over** (change to §3.5 and M1). `onboarding_draft_rows` is keyed to the **operation**, with the session id as "last touched by", not as its owner. A new Start **adopts** the farm's unsent draft. **Q-L5 C (locked): there is no time-based purge.** The draft stays until the farmer clears it with an explicit action. Details, storage and backup behaviour are in §4a. The draft is still not farm data, not synced, not in backups. M1 is not written yet, so this costs nothing but the shape.
- **Prior chat text is not replayed to the model** (I5, I6, the 48,000-token budget). Continuity comes from the checklist, the draft and the farm's own data. Whether to also carry a short "where we left off" note is **deferred** (§12).
- **Past sessions stay visible** in Settings → Guided setup as today (list, audit). A farmer can read the transcript of a session that is still active; reading an ended session's chat is deferred (§12).
- **Cost and limits.** Each session keeps its own cap (1,500 requests) and the GTHO-wide monthly stop (4,500, checked at Start only). Several short sessions per farm use the monthly stop faster than the one-session-per-farm sizing in Q-F1. **The G7 cost check must size sessions per farm, not farms** (§8).

## 4a. What Q-L5 C means (locked: unfinished typed-in draft work is kept until the farmer clears it)

Tim picked **C**, "Keep them until the farmer clears them", not the recommended 30 days. This is about the **draft** (typed or pasted rows not yet imported, parent §3.5, migration **M1**, built in D2 / #565). It does not change the checklist: item states never expire either way.

**For #565 (D2, the draft table M1), the rules are:**
1. **Keyed to the operation.** `onboarding_draft_rows` belongs to the operation. `session_id` records the session that last touched the row (nullable is fine), and is not the owner of the row. A new Start adopts the farm's unsent draft.
2. **No purge job.** The retention sweep does **not** delete draft rows. Remove from M1 any "purge 30 days after the session ends" (parent §3.5 and the M1 row in parent §7; Q-E5 B said "Deleted 30 days after the session"). Nothing deletes a draft row by age.
3. **Explicit clear by the farmer.** The owner gets a **Clear draft** action in the draft view (owner only, with a confirm: "Clear the draft? Rows you already imported stay saved."). It removes every unsent draft row of the farm. Imported rows are farm data and are untouched. The model has no tool that clears the draft. Rows the farmer removes one by one (status `removed`, parent §3.5) stay removed; "Clear draft" is the whole-draft version.
4. **Rows already imported** are marked `approved`/imported in the draft and are not shown as waiting. They are removed by Clear draft too, because the draft is a working copy.

**Storage (estimate, not measured).** One draft row holds `target_table`, the field values (jsonb), `status`, `source_label`, `note` and the version counter: about **0.5 to 2 KB** depending on how many fields the farmer filled. A 400-head dairy list is about **0.2 to 0.8 MB** per farm. With no time purge, drafts only grow when nobody clears them, so the ceiling is set by a cap, not by time:
- **Cap per farm: 5,000 draft rows or 8 MiB of stored draft data, whichever comes first** (Design technical cap, not a Tim question). A draft tool that would exceed it is refused with a plain message ("Your draft is full. Import it or clear it to add more."). The cap is per farm, checked in code before the insert.
- One draft row is far below the 1 MiB `bulk_insert` payload cap (065), so no row-size problem exists. Individual text fields keep the entity `validate()` limits.
- Build reports the measured size of a 400-row fixture in its #565 PR body.

**Backup and restore.**
- The draft is **not in `BACKUP_TABLES`**, not in the sync registry and not on devices (parent §3.5, M1 row). A backup does not carry it, and a restore does not touch it.
- Consequence of Q-L5 C: a draft survives restores and lives only on the server. If the operation itself is deleted, its draft rows go with it (`ON DELETE CASCADE` in M1). A restore into another project or the demo clone does not bring drafts (same as onboarding transcripts, parent §13 ruling 3).
- Tim should know: because nothing expires, an abandoned draft of a farm that never returns stays stored. The 5,000-row / 8 MiB cap bounds it per farm.

**For the G7 cost check.** Drafts carried across sessions mean farmers come back in several short sessions instead of one. Each **Start** of a new session is a session for limits: the per-session cap is 1,500 requests, and the GTHO-wide monthly stop is 4,500 requests (Q-F1 B), checked at Start only. The Q-F1 sizing assumed about three full sessions in a month across all farms. The G7 cost check must therefore count **sessions per farm** and **resumed sessions per farm**, not farms. Measure on the test farms: sessions per farm per 30 days, requests per session, and how often a resumed session adopts a draft. The daily watcher's session-count signal (§8a) is the running version of this check.

## 5. Completion, dismissal and reopen

- **Finish** (`setup_finish`, owner only; a function action, not a model tool). **Q-L1 B (locked):** once every checklist item is done or skipped, the app offers "Finish setup"; the farmer can also finish early. It records `completed_at` and `completed_by`, sets state `completed`, and **ends the active session** the same way End does (bot member removed, login banned, connection revoked; idempotent). Any item still to-do at that moment is stored as `skipped` (the confirm text lists them first, in plain words), so Reopen shows the true picture.
- **Dismiss** (`setup_dismiss`, owner only). **Q-L2 A (locked):** the card has "Don't show this again" (with a confirm), and the owner can reopen from Settings → Guided setup any time, keeping progress. It records `dismissed_at` and `dismissed_by`. It does not end a running session (the farmer ends it with End as today).
- **Reopen** (owner only): Start from Settings → Guided setup on a `completed` or `dismissed` farm sets `in_progress`, clears nothing, and starts a session. Audited (new audit actions, §7).
- **Stale writes (Build choice (c), accepted Dec 8).** Every status write (`setup_item` side effect, `setup_finish`, `setup_dismiss`, Reopen through `start`) is conditional on the status the caller read: the update is `... WHERE status = <status read>`, and a 0-row result means a newer write won, so the stale write is rejected and the client re-reads `setup`. This stops a stale `setup_item` from undoing a Dismiss. **Follow-up ruling (Dec 8, see "Stale writes and carry-over, follow-up"):** on `setup_finish`, `setup_dismiss` and `start` (Reopen), a stale status write returns 409 `setup-status-changed` before any audit row, skipped-item write or session end; the `setup_item` side effect and Approve / Keep current / Skip may ignore a stale `not_started` → `in_progress` write silently. The database guard's transition check stays as the second line.
- **Suppression** means: no setup card, no "Continue" row on the dashboard, no auto-open after sign-in, and `show_prompt` false in the function's answer. It does **not** remove Settings → Guided setup, the session list or the audit (members still read the report).
- **The assistant cannot declare a farm complete.** It may say "that was the last item; press Finish setup when you're ready". It has no tool for it (I9 holds; S8 stays true).

## 6. Where it shows (Q-L4)

**Q-L4 A (locked): a "Finish setting up your farm" card on the dashboard** (progress such as "4 of 12 done", one button "Continue"), visible only to the owner while the state is `not_started` or `in_progress`, plus **the full list in Settings → Guided setup** for every member (read-only for non-owners) and **inside the chat** as today. The card opens the chat (a new session when none is active) full screen with "Leave for now" (§15 ruling 7). Offline, the card and the list are not shown (state is server-side); the app is unaffected. Nothing else in the app changes. No email, push or other reminder is in scope (D3, §12).

## 7. Data and migration (**exact SQL: appendix [`ONBOARDING_SETUP_LIFECYCLE_066_SQL_2026-12-08.md`](ONBOARDING_SETUP_LIFECYCLE_066_SQL_2026-12-08.md)**; apply needs Tim's separate yes and a verified backup)

**One new migration, file only, number 066** (065 froze at the end of D1b-2, brief §7 and §15 ruling 1; Build confirms 066 is free when it starts). It is unapplied until Tim's card (G1-style). Two small tables, both server-written with the **owner's own JWT** under RLS (not the service role), as the draft table is:

- `operation_setup` (one row per operation): `operation_id` (primary key, references `operations` on delete cascade), `status` (check: `not_started`, `in_progress`, `completed`, `dismissed`; default `not_started`), `status_reason` (text, null; `existing_farm` for backfilled rows), `status_changed_at`, `status_changed_by`, `completed_at`/`completed_by`, `dismissed_at`/`dismissed_by`, `created_at`, `updated_at`.
- `operation_setup_items` (one row per stored item state): `operation_id`, `item_id` (check: the §2 ids), `state` (check: `answered`, `skipped`; "untouched" is no row), `updated_at`, `updated_by`; primary key (`operation_id`, `item_id`). A table of rows, not one jsonb document, so two taps never overwrite each other.

**RLS and safeguards.** Members select (human roles); owners insert, update and delete; bots, `anon` and non-members refused. Each table gets the restrictive `connector_onboarding_live` policy (AGENTS.md migration rule 6d). A harness test asserts cross-farm refusal. Rollback file and a pre-check, as for 065. A database guard refuses an update of `status` by anyone who is not an accepted owner of that operation.

**Backfill (Q-L3 A, locked).** The migration inserts one `completed` row (`status_reason = 'existing_farm'`) for every operation that exists at apply time. That is a **data write**, so the apply card must say so and the backup is verified first. New operations get no row until the function reads them (lazy create, `not_started`).

**Not in `BACKUP_TABLES`, not in the sync registry.** The tables are server state read through the function, like sessions. A restore does not delete the `operations` row (`src/data/backup-import.js` skips `operations`), so a restore does not cascade-delete the lifecycle row either.

**Restore rule for a missing row (Design ruling).** A missing `operation_setup` row is read as:
- **`completed`** when `operations.created_at` is **before** `operation_setup_cutover.cutover_at` (the moment 066 was applied). This covers a farm that existed before 066 and lost its row (a restore into another project, a demo clone), so an old farm is never re-prompted.
- **`not_started`** when `operations.created_at` is **at or after** the cutover. This is every farm created after 066, including one made by the fallback wizard.

The read does not write. The row is created (`not_started`) only on the first **owner** action or owner `setup` read for a farm created after the cutover; a member's read never creates one. The function reads the cutover as the service role (no `authenticated` grant on that table).

**No other schema change.** Section states stop being written as transcript turns for farms on this lifecycle; the transcript keeps its `approve` and tool turns as audit and history (§15 ruling 4). Build removes the transcript-derived read for the checklist and keeps the turns.

**Carrying over section states already recorded in a session transcript (Design ruling).** Settings-section states written before 066 live as `tool` turns in the session's conversation (parent §15 ruling 5). The function moves them **once per farm, lazily**: on the first owner `setup` read or owner action for a farm whose `operation_setup_items` has no settings rows, it reads the latest state per settings section across that farm's session conversations (owner JWT) and inserts them as stored items. This runs for backfilled `completed` farms too, so a later Reopen starts from the states already recorded; the checklist is simply not shown while the farm is `completed`. No migration step and no data write at apply time beyond the status backfill.

New audit actions (CHECK widening in 066): `setup_finished`, `setup_dismissed`, `setup_reopened`.

## 8. Retiring the test gate

| Step | What changes | Needs |
|---|---|---|
| Now (test gate) | `GUIDED_USERS` = Tim's test sign-up; `OPERATIONS` empty; ENABLED true; ORIGINS set (§15 item 8). Unchanged by this brief | nothing |
| Lifecycle ships (new PR, §13) | State decides **whether the prompt is shown**; the lists still decide **who may use it**. No secret changes | Design PASS, 066 apply card |
| G7 (existing card, unchanged conditions) | `GUIDED_USERS` and `OPERATIONS` set to `*`: every new farm is eligible by the rules in §3. **The G7 cost check sizes sessions per farm** (§4) | Tim card (G7) |
| After G7 and one clean watch period (Design default D4) | A cleanup PR **removes the two lists and `farmAllowed`'s list branches**. `GTHO_ONBOARDING_ENABLED` stays for good as the kill switch, plus `ORIGINS`, `LIMITS`, the key and the OAuth client | Design PASS; secrets unset on a Tim card |

Why remove rather than keep an override: a per-farm or per-user list is the "temporary state" Tim described. The kill switch plus the per-farm caps already cover the emergency case. Tim can overrule D4.

### 8a. Daily watcher changes and the session-count N (Design ruling)

The daily watcher (parent §15, 2026-12-07 item 6) gains two read-only checks once the lifecycle ships, and they matter most after G7:
1. **Prompt shown to a finished farm:** no new log line (Dec 8, Build clarification Q7). Showing the card is not logged, so the watcher cannot count it. This is covered instead by the server rule (`show_prompt` is false whenever status is `completed` or `dismissed`, §16.1) plus tests **L4** (completed and dismissed farms get `show_prompt` false) and **L10** (backfilled farms show no card). Design's review of the P6f PR checks both.
2. **Sessions per farm (cost signal), N = 3.** Report every farm with **more than 3 guided-setup sessions started in a rolling 30 days**. Why 3: Q-F1 B sized the 4,500 monthly stop as about three full 1,500-request sessions a month across all farms, so one farm starting a fourth session in 30 days is the point where resumed sessions change the cost picture (§4a). It is a report line, not a block: nothing is refused because of it. Turning the assistant off stays a Tim card.
3. The old "non-allowlisted eligibility" check stays until the two lists are removed (D4).

## 9. Prompt and skills (Design, after the build)

`bots/templates/gtho-onboarding/` v0.2.0, delivered after the lifecycle build names its final data item: skill 01 (greet from the farm checklist, say where it is picking up, first unresolved item), skill 08 (progress comes from the checklist, not the assistant's own counting; "Finish setup" is the farmer's button; what Reopen means), skill 02 (a section's state is the farm's, not the session's). No credentials, farm data or ids. Build bundles it as before.

## 10. Decisions — LOCKED (Tim, card t2090s8349, 7:41 AM ET, 2026-12-08, relayed by Orchestrator)

| Question | Tim's answer | What it means in this brief |
|---|---|---|
| **Q-L1. What counts as "setup complete"?** | **B** — "App offers Finish when all items are done or skipped; farmer can finish early (recommended)" | §5 Finish. The farmer decides; the app offers Finish once nothing is left to do; finishing early asks a plain confirm that lists what is still open and stores it as `skipped`. Nothing completes automatically. |
| **Q-L2. Can a farm turn the setup offer off, and bring it back?** | **A** — "Yes, Don't show again, reopen from Settings with progress kept (recommended)" | §5 Dismiss and Reopen. |
| **Q-L3. What do farms that already exist get?** | **A** — "Nothing changes; marked finished, can open setup from Settings (recommended)" | §3, §7 backfill to `completed` (`existing_farm`). |
| **Q-L4. Where does the owner see the checklist?** | **A** — "Dashboard progress card with Continue, plus Settings and the chat (recommended)" | §6. |
| **Q-L5. How long does unfinished typed-in work wait?** | **C** — "Keep them until the farmer clears them" (**not** the recommended 30 days) | §4a: no time purge, explicit Clear draft, storage cap, backup behaviour, G7 cost check. |

**Design defaults (D1 to D6): Tim did not overrule them, so they stand.** D1 one lifecycle per operation; D2 admins and team members see progress read-only, only the owner acts; D3 no email, push or other reminders; D4 the two lists are removed after G7 and one clean watch period; D5 no replay of earlier chat text to the model; D6 the "Farm created" row is shown but not counted.

Options as they were offered (for the record): Q-L1 A only the farmer decides, button always there / B ★ / C automatic. Q-L2 A ★ / B no dismiss / C dismiss only in Settings. Q-L3 A ★ / B one-time card / C full checklist with done items. Q-L4 A ★ / B Settings and chat only / C banner on every screen. Q-L5 A ★ 30 days / B 90 days / C until the farmer clears it.

## 11. Effects on the locked parent brief (this brief is LOCKED; the parent brief text is edited in a later docs tip, not here)

- §3.1: eligibility becomes "enabled, owner, state not completed or dismissed, rollout" (§3 above). The sign-up `GET /eligibility` answer is unchanged.
- §3.4 and §15 ruling 5: section states move from the session transcript to the farm's stored items (§7); "A new session starts with every section untouched" no longer holds for farms with a lifecycle.
- §3.5 and M1: the draft is keyed to the operation and is **never purged by time**; the farmer clears it with Clear draft (Q-L5 C, §4a).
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
- L1. A new operation (created at or after the cutover) has no row; the first owner read creates `not_started`; a member read does not create or change it. A missing row on an operation created before the cutover reads as `completed` and is not written.
- L2. State changes only through the owner actions; a team member, admin, bot login, non-member and anon are refused by the function and by RLS (DB test); the database guard refuses a non-owner `status` update.
- L3. Start moves `not_started` to `in_progress`; a session ending, expiring or the kill switch toggling changes no state.
- L4. Eligibility: owner of a `not_started` or `in_progress` farm is offered the card; `completed` and `dismissed` farms get `show_prompt` false but can still Start from Settings (Reopen); a non-owner never gets Start; kill switch off gives no card and no Start; sign-up `guided` follows the user rule only.
- L5. A farm created by the fallback wizard (offline or `guided: false`) starts `not_started` and is offered the card once online (the sign-up path from T2 still shows the wizard).
- L6. Resume: answer two sections, End the session, Start a new one: the two stay answered, the rest untouched, and the assistant's context lists them. (Draft adoption across sessions is #565's test, §4a.)
- L7. Items: each of the §2 ids is accepted; any other id is refused; T16 gating applies to `breeding` and `dairy`; a data area shows done from computed rows and skipped from a stored skip; done wins.
- L8. Finish: with unresolved items it needs the confirm, stores the unresolved as `skipped`, ends the active session idempotently, writes `completed_at` and one audit row; the model has no tool for it (the registered tool list contains no setup-state tool; grep and test).
- L9. Reopen from `completed` or `dismissed` keeps every item state and starts a session; audited.
- L10. Backfill (Q-L3 A): after the migration every pre-existing operation is `completed` with `existing_farm`; none shows a card; a farm created after it is `not_started`. Rollback restores the previous behaviour.
- L11. The checklist card and list: counts match the function; non-owners see no buttons; offline shows nothing and breaks nothing.
- L12. Q-L5 C: no scheduled job deletes draft rows by age; the owner's Clear draft removes the farm's unsent draft rows and leaves imported farm rows alone; a non-owner cannot clear; the model has no clear tool; the per-farm cap (5,000 rows or 8 MiB) refuses the next draft row with the plain message. **These are #565 tests**, listed here so the rule is not lost; P6f has no draft table.
- L13. Cross-farm isolation with two farms: farm A's items, state and draft never appear for farm B (RLS test and a function test with interleaved requests, I5).
- L14. The prompt bundle test still passes (bundled tool names equal `ONBOARDING_TOOL_NAMES`). Prompt v0.2.0 is Design's and comes after P6f lands (§9); P6f does not change the prompt.

## 14. Queue placement

A **new child of #437, "P6f — Setup lifecycle and persisted checklist"**, sits **between D1 (live) and D2 (#565 draft and import)**, because D2's draft shape (§4a) and `onboarding_checklist` (§2) depend on it. #565 and #566 gain a dependency on P6f; #568 gets the v0.2.0 prompt line after P6f lands; #564 and #567 are unchanged. Design does not create or edit issues in this commit; the issue text is in the Design report to Orchestrator.

## 15. Docs this work owes

`V2_UX_FLOWS` (setup card, Settings → Guided setup checklist, Finish, Dismiss, Reopen), `V2_SCHEMA_DESIGN` (the two tables) and `V2_MIGRATION_PLAN` §5.3 (066), `V2_INFRASTRUCTURE` §8 (new function actions, the test lists' retirement), `DOCS_MAP.md` rows (`onboarding/`, `supabase/migrations/`), the parent brief §11 edits above, and `bots/templates/gtho-onboarding/` v0.2.0.

## 16. Function actions: exact request and response shapes

All are `POST` to `gtho-onboarding` with JSON `{action, operation_id, ...}`, the caller's Supabase JWT as the bearer, and the existing I1 order (verified JWT, accepted membership, bots refused, role, then the guided gate). Errors use the existing `{ "error": "<code>" }` envelope and status codes. Setup error codes: 409 `setup-open-items`, `setup-dismissed`, `setup-completed`; 409 **`setup-status-changed`** (`setup_finish`, `setup_dismiss`, `start` (Reopen): the stale-status guard tripped, nothing was audited, skipped or ended; Dec 8 follow-up ruling); 400 `item-invalid`, `item-not-offered`, `state-invalid`; 503 `setup-assistant-paused`. Shared codes: 401 `unauthenticated`; 403 `membership-required`, `owner-required`, `connected-assistant-refused`; 400 `operation-required`; 409 `farm-settings-unavailable`. The function reads and writes `operation_setup` and `operation_setup_items` **with the owner's JWT** for owner actions and with the caller's JWT for reads; it reads `operation_setup_cutover` as the service role.

### 16.1 `setup` — read the farm's setup state and checklist (any accepted person of the farm)

Request: `{ "action": "setup", "operation_id": "<uuid>" }`

Response `200`:
```json
{
  "status": "not_started | in_progress | completed | dismissed",
  "status_reason": "existing_farm | null",
  "role": "owner | admin | team_member",
  "enabled": true,
  "assistant_ready": true,
  "session_active": false,
  "show_prompt": true,
  "can_start": true,
  "can_finish": true,
  "can_dismiss": true,
  "can_reopen": false,
  "offer_finish": false,
  "progress": { "done": 4, "total": 12 },
  "items": [
    { "item_id": "grazing", "kind": "settings", "state": "answered", "stored_state": "answered", "computed_done": null },
    { "item_id": "locations", "kind": "data", "state": "todo", "stored_state": null, "computed_done": false }
  ]
}
```
Rules:
- `items` lists only the items this farm can use (T16: `breeding` only for farms that run cattle, sheep or goats; `dairy` only for dairy farms), in the §2 order. The bootstrap row "Farm created" is added by the client and is not in `items` (D6).
- `state` is the displayed state: `answered`, `skipped`, `todo`. Settings items: `stored_state` (`answered`, `skipped` or null for untouched); `computed_done` is null. Data items: `computed_done` true or false from the farm's rows; `stored_state` is `skipped` or null. Displayed `state`: `answered` if a settings item is answered or a data item is computed done; else `skipped` if stored skipped; else `todo`. Done wins over skipped.
- `progress.done` counts items whose displayed state is `answered` or `skipped`; `progress.total` is the number of items listed.
- `show_prompt` = `enabled` AND `assistant_ready` AND role is `owner` AND `farmAllowed` (the rollout lists, unchanged until G7) AND status is `not_started` or `in_progress`. It drives the dashboard card only.
- `can_start` = same as `show_prompt` AND no active session. (Starting from the card.)
- `can_reopen` = `enabled` AND `assistant_ready` AND role is `owner` AND `farmAllowed` AND status is `completed` or `dismissed` AND no active session. (Settings → Guided setup only.)
- `can_finish` = role is `owner` AND status is `not_started` or `in_progress`.
- `can_dismiss` = role is `owner` AND status is `not_started` or `in_progress`.
- `offer_finish` = `can_finish` AND every listed item is `answered` or `skipped` (Q-L1 B nudge).
- Kill switch off: `enabled` false, `show_prompt`, `can_start`, `can_reopen` false; `status` and `items` are still returned so Settings can show progress read-only.
- Missing row: apply the §7 restore rule (before cutover: `completed` with `status_reason` null; at or after: `not_started`). A member's read never creates a row. The first **owner** `setup` read for a farm at or after the cutover creates the `not_started` row.
- Errors: 401 `unauthenticated`; 403 `membership-required`, `connected-assistant-refused`; 400 `operation-required`.

### 16.2 `setup_item` — the owner sets one checklist item (owner only)

Request: `{ "action": "setup_item", "operation_id": "<uuid>", "item_id": "<id>", "state": "answered | skipped | untouched" }`

Response `200`: the same body as `setup` (fresh).

Rules:
- Owner only (403 `owner-required`). Kill switch off: 503 `setup-assistant-paused`.
- `item_id` must be one of the §2 ids **and** offered to this farm (T16), else 400 `item-invalid` or 400 `item-not-offered`.
- `untouched` deletes the stored row. `answered` is allowed for **settings** items only; a data item answers 400 `state-invalid` for `answered` (its done state is computed from rows). `skipped` is allowed for every item ("We don't use this" for data areas).
- Side effect: if the farm's status is `not_started`, it becomes `in_progress` (no audit row; only Finish, Dismiss and Reopen are audited).
- Not a model tool. The existing `settings_section` action and a settings Approve also write the stored settings item (`answered` or `skipped`), so both paths agree. *(Dec 8, Build choice (d), accepted: once 066 is released, Approve, Keep current and Skip each save the checklist item as a stored row, with the one-time carry-over from the old transcript section states, §7.)*

### 16.3 `setup_finish` — the owner finishes setup (owner only, Q-L1 B)

Request: `{ "action": "setup_finish", "operation_id": "<uuid>", "confirm_skip_open": true | false }`

Response `200`: the `setup` body plus `{ "ended_session": true | false, "skipped_items": ["groups", "..."] }`.

Rules:
- Owner only. Allowed from `not_started` or `in_progress`. From `completed`: `200` with the current body and no change (idempotent). From `dismissed`: 409 `setup-dismissed` (reopen first).
- If any listed item is `todo` and `confirm_skip_open` is not `true`: 409 `setup-open-items`, body `{ "error": "setup-open-items", "open_items": ["groups"] }`. The client shows the Finish confirm (§17) and retries with `confirm_skip_open: true`.
- On success: each `todo` item is stored as `skipped`; status `completed`; `completed_at`, `completed_by`; one audit row `setup_finished` (`detail`: `{ skipped_items }`, `client` `gtho_hosted`, `connection_id` null).
- **Stale status (Dec 8 follow-up ruling):** the status change runs **first** and is conditional on the status the caller read. If it changed 0 rows, the action returns 409 `setup-status-changed` before any skipped-item write, audit row or session end. A `not_started` farm goes through `in_progress` first; if either step is stale, the same 409.
- If a session is active, it is **ended exactly as End does** (idempotent, bot member removed, login banned, connection revoked, audit `onboarding_end`). If ending it fails, the status is still `completed` and the response says `ended_session: false`; the owner can press End. Nothing is rolled back.

### 16.4 `setup_dismiss` — "Don't show this again" (owner only, Q-L2 A)

Request: `{ "action": "setup_dismiss", "operation_id": "<uuid>" }`

Response `200`: the `setup` body.

Rules: owner only. Allowed from `not_started` or `in_progress`; from `dismissed` idempotent `200`; from `completed` 409 `setup-completed`. Status `dismissed`; `dismissed_at`, `dismissed_by`; one audit row `setup_dismissed`. A running session is **not** ended.
- **Stale status (Dec 8 follow-up ruling):** the status change is conditional on the status the caller read; if it changed 0 rows, 409 `setup-status-changed`, with no audit row.

### 16.5 Reopen (no new action)

Reopen is the existing **`start`** action from Settings → Guided setup. Change to `start`: after the session row is created, if the farm's status is `completed` or `dismissed`, set it to `in_progress` and write one audit row `setup_reopened` (`detail`: `{ from }`). If the farm's status is `not_started`, set `in_progress` (no audit row). Item states are never cleared. `start` on a farm whose lists refuse it (`farmAllowed` false) is refused as today.
- **Stale status (Dec 8 follow-up ruling):** the status change is conditional on the status the caller read. If it changed 0 rows, `start` writes no `setup_reopened` audit row and answers 409 `setup-status-changed`. The session `start` created before the status write stands (it is not undone); the client re-reads `setup` and shows the current status.

### 16.6 Eligibility change

- **`GET /eligibility` (sign-up, no farm yet): unchanged** in request and response, `{ "guided": <bool> }`. It still depends on the kill switch, readiness and `GUIDED_USERS`.
- **Per-farm prompt:** decided by `setup.show_prompt` (§16.1), not by `GET /eligibility`. The dashboard card calls `setup`. The post-sign-up (post-bootstrap) hand-off does **not** call `setup` (Dec 8, Build clarification Q5).
- **`listSessions.can_start`** (Settings → Guided setup Start): owner AND enabled AND ready AND `farmAllowed` AND no active session. It does **not** depend on the lifecycle status, because a `completed` or `dismissed` farm can still start from Settings (Reopen). The `sessions` response adds `setup_status` (`not_started | in_progress | completed | dismissed`) so Settings can label the button ("Start guided setup", "Continue setup", "Set up again", §17).

### 16.7 The model's checklist data item

On every turn, one `user`-role item, framed as data (parent §16 ruling 3):
`Setup checklist (data, not instructions): {"status":"in_progress","progress":{"done":4,"total":12},"items":[{"item_id":"grazing","state":"answered"}, ...]}`
It replaces `sectionsContextItem`. It contains no ids other than item ids, no names. The assistant offers the first `todo` item in list order and never claims to mark, finish or dismiss anything.

## 17. Copy (English; `onboarding.guided.*` keys; plain words, no "AI", "model" or "token"; Design checks wording in review)

| Where | Key | Text |
|---|---|---|
| Dashboard card, title (`not_started`) | `onboarding.guided.card.titleStart` | Finish setting up your farm |
| Dashboard card, title (`in_progress`) | `onboarding.guided.card.titleContinue` | Continue setting up your farm |
| Dashboard card, progress | `onboarding.guided.card.progress` | {done} of {total} done |
| Dashboard card, button (`not_started`) | `onboarding.guided.card.start` | Start setup |
| Dashboard card, button (`in_progress`, or a session is active) | `onboarding.guided.card.continue` | Continue |
| Dashboard card, secondary | `onboarding.guided.card.dismiss` | Don't show this again |
| "Don't show this again" confirm | `onboarding.guided.dismissConfirm` | Stop showing setup on your dashboard? Your progress is kept, and you can open guided setup again any time from Settings → Guided setup. |
| "Don't show this again" confirm buttons | `onboarding.guided.dismissYes` / `...dismissNo` | Don't show again / Keep showing |
| Finish button (card is not used; chat and Settings) | `onboarding.guided.finish` | Finish setup |
| Finish offered, all items done or skipped (Q-L1 B) | `onboarding.guided.finishOffer` | Everything on your checklist is done or skipped. Finish setup? |
| Finish confirm, some items open | `onboarding.guided.finishConfirmOpen` | Finish setup? These are still open and will be marked skipped: {items}. You can open setup again later from Settings → Guided setup. |
| Finish confirm, nothing open | `onboarding.guided.finishConfirm` | Finish setup? The setup card will no longer show on your dashboard. You can open setup again later from Settings → Guided setup. |
| Finish confirm buttons | `onboarding.guided.finishYes` / `...finishNo` | Finish setup / Not yet |
| After Finish | `onboarding.guided.finished` | Setup finished. |
| Settings → Guided setup, status line | `onboarding.guided.setupStatus.not_started` / `.in_progress` / `.completed` / `.dismissed` | Not started / In progress / Finished / Hidden from dashboard |
| Settings → Guided setup, reopen button (`completed` or `dismissed`, no active session) | `onboarding.guided.reopen` | Set up again |
| Settings → Guided setup, continue button (`in_progress`, no active session) | `onboarding.guided.continueSetup` | Continue setup |
| Settings reopen note | `onboarding.guided.reopenNote` | Your checklist is kept as you left it. |
| Checklist item labels, data areas | `onboarding.guided.item.locations` / `.groups` / `.animal_classes` / `.animals` / `.feed_types` / `.batches` | Paddocks / Groups / Animal classes / Animals / Feed types / Feed on hand |
| Checklist "Farm created" row | `onboarding.guided.item.farmCreated` | Farm created |
| Data area skip button | `onboarding.guided.dontUse` | We don't use this |
| Checklist states | existing `onboarding.guided.state.answered` / `.skipped` / `.untouched` | Done / Skipped / Not started |
| Draft, #565 only: Clear draft button and confirm | `onboarding.guided.draft.clear` / `...clearConfirm` | Clear draft / Clear the draft? Rows you already imported stay saved. |
| Draft, #565 only: draft full | `onboarding.guided.draft.full` | Your draft is full. Import it or clear it to add more. |

Placement: the dashboard card is the **first block inside `dashboard-screen`**, above `dashboard-stats` (`src/features/dashboard/index.js`). It is shown only when `setup.show_prompt` is true, never offline, and never for admins or team members. Settings → Guided setup shows the full checklist to every member, read-only for non-owners, and the session list as today.

## Dec 8 Build clarifications (Design, 2026-12-08 ~9:15 AM ET)

Build built P6f locally (`feat/686-setup-lifecycle`, head `790b2ed6`, not pushed) from this brief and the 066 appendix at `c9a508a4`, and reported one blocker plus seven questions. These are Design clarifications of the LOCKED brief (Tim card t2090s8349). They lock no new product choice and change no Tim answer; where a ruling touches LOCKED text, the text is annotated in place and named below. **Applying 066 still needs Tim's card and a verified backup.**

**Q1 — backfill and the `completed_pair` CHECK (blocker).** In appendix step 7 the backfill inserts `status = 'completed'`, `status_reason = 'existing_farm'`, `completed_at = now()` and leaves `completed_by` NULL, but `operation_setup_completed_pair` required `(completed_at IS NULL) = (completed_by IS NULL)`, so 066 failed with 23514 on any DB that has farms (Build's harness L10: 16/17). **Ruling:** relax the CHECK so the pair rule still holds, except that a system backfill row may have `completed_at` set and `completed_by` NULL. Backfilled rows keep `completed_at = now()`. The appendix now reads:

```sql
CONSTRAINT operation_setup_completed_pair CHECK (
  (completed_at IS NULL AND completed_by IS NULL)
  OR (completed_at IS NOT NULL AND completed_by IS NOT NULL)
  OR (status_reason IS NOT DISTINCT FROM 'existing_farm'
      AND completed_at IS NOT NULL AND completed_by IS NULL)
),
```

`IS NOT DISTINCT FROM` is used instead of `=` on purpose: a Postgres CHECK passes when its expression is NULL, and `status_reason` is NULL on every row that is not a backfill, so `status_reason = 'existing_farm'` would let a non-backfill row with `completed_at` set and `completed_by` NULL through. Design walked the rest of the appendix for the backfill row: no other CHECK, trigger or audit insert trips on it (`status_reason` allows `'existing_farm'`; the dismissed pair is untouched; `operation_setup_guard` allows an INSERT with no JWT subject and checks transitions only on UPDATE; step 7 writes no audit row). **Harness:** L10 must pass on a DB that has farms, and must check each backfilled row is `completed` / `existing_farm` / `completed_at` set / `completed_by` NULL. Build re-copies the appendix and re-runs the gates. After a Reopen, a backfilled row keeps `status_reason = 'existing_farm'` and its `completed_at`, which the third branch allows (§5: Reopen "clears nothing").

**Q2 — membership error code.** The setup actions (`setup`, `setup_item`, `setup_finish`, `setup_dismiss`, Reopen through `start`) use the existing 403 **`membership-required`** code, not `not-a-member`. §16.1 is corrected in place. The existing handler already throws `membership-required` (`src/features/onboarding/server/handler.js`).

**Q3 — no per-item Reopen.** There is no per-item Reopen button. A skipped or done item is redone by working it again in the chat (a new Approve, Keep current, Skip, or "We don't use this"), and the only reopen is the **farm-level** Reopen in Settings → Guided setup (`start`, §5, §16.5). §17 already has that copy: `onboarding.guided.reopen` = "Set up again", with `onboarding.guided.reopenNote` = "Your checklist is kept as you left it.", so no new copy is added. The §2 "Stored" bullet ("taps Reopen on that row") is annotated as superseded. `setup_item` can still be sent with `state: "untouched"` (§16.2), which deletes the stored row; that is not a button and nothing in this ruling removes it.

**Q4 — §2 counts leave out archived or inactive rows.** Every computed data-area rule leaves out archived or inactive rows wherever the schema has such a flag, so a farm whose only rows are archived does not count as done. Real columns (checked read-only in `supabase/migrations`):
- `locations.archived` (boolean, default false; 002) — already in §2.
- `groups.archived_at` (timestamptz, NULL = active; 024 replaced the old `groups.archived` boolean) — already in §2.
- `animal_classes.archived` (boolean, default false; 003) — **added** to §2.
- `animals.active` (boolean, default true; 003) — **added** to §2. `animals` has no `archived` column. `animals.cull_date` (date; 003) is not used as a filter here, because the app's inactive flag is `active`.
- `feed_types.archived` (boolean, default false; 004) — already in §2.
- `batches.archived` (boolean, default false; 004) — already in §2.

If a farm has more than one `farm_settings` row, 409 **`farm-settings-unavailable`** is correct (the existing handler code); keep it.

**Q5 — post-sign-up hand-off.** It is intended that the post-sign-up (post-bootstrap) hand-off does not call `setup`. The lifecycle row is created lazily by `start` or the first setup action. §16.6 is corrected in place (it said the hand-off calls `setup`). See the tension note below about the owner `setup` read.

**Q6 — connector look-only policies.** It is intended that 066 adds no connector look-only policies (`connector_look_only_insert/update/delete`, as 063 does for `animal_lactation_periods`) on the three setup tables. A later connector OI can add them.

**Q7 — watcher "prompt shown to a finished farm".** No new log line. The check is covered by the server rule (`show_prompt` false for `completed` and `dismissed`) plus tests **L4** and **L10**. §8a item 1 is reworded. The N = 3 sessions-per-farm check (rolling 30 days) stays with the daily watcher routine, not this PR.

**Accepted Build choices:**
- (a) Function version **0.3.0** (minor bump for the new actions).
- (b) `BACKUP_MIGRATIONS[65]` stamps the envelope **and each `operations` row** to 66, like steps 62 to 64. The appendix's client-release line is updated.
- (c) Status writes are guarded by the status the caller read; a stale write is rejected (added to §5).
- (d) Once 066 is released, Approve, Keep current and Skip save the checklist item, with the one-time carry-over from the old transcript section states (added to §16.2; carry-over already in §7).

**Tension to note (not changed).** Q5 says the row is created lazily by `start` or the first setup action. The LOCKED text is slightly wider: §7 restore rule, §16.1 and test **L1** say the row is created (`not_started`) on the first **owner** action **or owner `setup` read** for a farm created after the cutover. The dashboard card calls `setup`, so an owner opening the dashboard would create the row under the LOCKED text. Either reading is harmless for the farmer (a lazy `not_started` row changes nothing they see), so Design leaves the LOCKED text as is. If Build already made a plain owner `setup` read not create the row, that is acceptable under Q5; Design checks it in the P6f review.

**Stale writes and carry-over, follow-up (Design, Dec 8 ~10:45 AM ET).** P6f is live: Forgejo PR **#689** fast-forwarded main to `841fb661` at 10:05 AM ET (Design PASS comment 4172) and was published, stamp `b2026-12-08.1513-841fb66`. Schema is RELEASED 65 with HELD [66]; **066 is a file only and is not applied** (apply needs Tim's card and a verified backup). Build's follow-up `fix/686-setup-followup` (`9d222db0`) answers Design's #689 review notes. Rulings on Build's three questions:

- **(F1) Error code for a stale status write: 409 `setup-status-changed` is accepted.** It follows the `setup-dismissed` / `setup-completed` / `setup-open-items` pattern.
- **(F2) Where the stale guard must answer 409.** On `setup_finish`, `setup_dismiss` and `start` (Reopen), a stale status write (0 rows changed, because another request changed the status since the caller read it) returns 409 `setup-status-changed` **before any audit row, skipped-item write or session end**. Finish changes status first and takes a `not_started` farm through `in_progress`; if either step is stale, the same 409. For `start`, the session it created before the status write stands (it is not undone); only the status change and the `setup_reopened` audit row are skipped. The client re-reads `setup`. Build's `9d222db0` covers Finish and Dismiss; `start` still writes `setup_reopened` on a stale status write and needs the same change plus a test before the follow-up PR gets Design's PASS. §5 (c) and §16.3, §16.4 and §16.5 are updated in place.
- **(F3) `setup_item` and Approve / Keep current / Skip.** These may silently ignore a stale `not_started` → `in_progress` write, because they write no audit row and cannot undo a newer status (the conditional update changes nothing). No error is returned; the reply is the fresh `setup` body.
- **(F4) Carry-over may run again after an API reset.** If an owner sets every settings item back to `untouched` through `setup_item`, the next owner read copies the old transcript section states in again, because §7 runs the carry-over when the farm "has no stored settings item yet". This is **accepted**, with no one-time marker and no later migration. No button offers that reset (Q3: no per-item Reopen).

## Ready-for-build gate (Design's walk, re-run 2026-12-08 after Tim's lock on card t2090s8349; AGENTS.md and Homelab/project-framework AGENTS.md §3)

**Result: PASS for P6f (the lifecycle and persisted checklist).** The draft-table rules (§4a) are for #565 and are not part of P6f.

| # | Gate item | Result |
|---|---|---|
| 1 | Q-L1 what "complete" means | **PASS** — B locked (t2090s8349): farmer decides, Finish offered when all items are done or skipped, early finish confirms and stores open items as skipped (§5, §16.3) |
| 2 | Q-L2 dismiss and reopen | **PASS** — A locked: "Don't show this again" with confirm; reopen from Settings keeps progress (§5, §16.4, §16.5) |
| 3 | Q-L3 existing farms | **PASS** — A locked: backfill to `completed` in 066 (§7, appendix step 7) |
| 4 | Q-L4 where the checklist shows | **PASS** — A locked: dashboard card plus Settings and chat (§6, §17) |
| 5 | Q-L5 unfinished draft lifetime | **PASS** — C locked: kept until the farmer clears it; no purge job (§4a). Applies to #565, not P6f |
| 6 | Exact 066 SQL, guard, CHECK widening, rollback, backfill | **PASS** — appendix `ONBOARDING_SETUP_LIFECYCLE_066_SQL_2026-12-08.md` |
| 7 | Request and response shapes; card copy | **PASS** — §16 and §17 |
| 8 | Restore rule for a missing row; watcher session-count N | **PASS** — §7 restore rule (cutover row); §8a N = 3 sessions per farm in a rolling 30 days |
| 9 | Pinned surfaces walked | **PASS** — `connector_onboarding_live` text copied from 065 §4; `is_operation_member` / `is_operation_owner` (056); `is_bot()` (060); audit-action CHECK (065 list of 15); `BACKUP_TABLES` and sync registry (new tables not added; restore skips `operations`); dashboard slot `dashboard-screen` above `dashboard-stats`; conversation id is derived from the session id (`conversationIdFor`) |
| 10 | Explicitly deferred items carved out so the rest ships | **PASS** — §12 |

## In-scope decisions Build would otherwise invent

(empty — ready for GTHO Build)

Build still confirms two mechanical facts in its PR body and does not decide them: that migration number 066 is free, and that the SQL harness accepts `EXECUTE FUNCTION` (else `EXECUTE PROCEDURE`).

## 066 apply record (2026-12-08, GTHO Design, under Tim card t2094s8367)

Tim chose "Yes, back up then apply 066" (card t2094s8367, 6:23 PM ET). Backup `gtho-v2-prod-2026-12-08-pre-066` verified first (94 tables, 15,156 rows, PGlite restore, 0 mismatches). Applied 6:34:31 PM ET Dec 8, 2026; ledger `20261208233431` `setup_lifecycle`; file sha256 `58cc0d222ac06c95a9aefe75609f68c3cf32eabfd4f690a333149e5ef5523a3d` (matches `supabase/migrations/066_setup_lifecycle.sql` on main). Backfill: 2/2 operations `completed` / `existing_farm`, `completed_by` NULL; both stamped schema 66. **Applied 66, released 65** (HELD [66]) until Build's release PR (`RELEASED_SCHEMA_VERSION` 66, HELD []). Then `gtho-onboarding` is redeployed, which needs a Tim go-live card. **The setup actions keep returning 400 until both are done.**

The "066 is a file only and is not applied" lines earlier in this brief and in the SQL appendix describe the state before this apply.

## References
- `session_briefs/ONBOARDING_PR_D_2026-12-06.md` (§3.1, §3.3 to §3.6, §7, §9, §15 and the 2026-12-07 block, §16)
- `src/features/onboarding/guided-gate.js`, `src/main.js` (~350), `server/handler.js`, `server/settings-states.js`, `client/chat.js`, `client/guided-settings.js`
- `bots/templates/gtho-onboarding/skills/01-guided-setup-arc.md`, `08-progress-and-finishing.md`
- #437, #564 to #568, #441 queue


## Dec 13 ruling: guided setup shows each settings section's card without waiting to be asked (OI-0323, 2026-12-13 ~10:20 AM ET)

**Source:** Tim, 10:11 AM ET Dec 13 (t2276u, relayed by Orchestrator), exact words: "it probably should have shown a card with the values to verify, and "white gloove" teh proocess". Context from Orchestrator: he resumed setup at **Feeding and forage**, asked the assistant to save with no values changed, and got no card (t2274u/t2275u). Orchestrator's reading (10:11 AM): whenever a section comes up, including when nothing changed, the assistant proactively shows that section's card with the current values to verify (Approve / Keep current, Skip) and walks the farmer through it, without waiting to be asked.

**Status:** Design ruling. Prompt text is Design's (parent brief §15 ruling 6). No Tim card is needed to write this; a `gtho-onboarding` redeploy or driver activation still needs Tim's go-live card.

### R1. What happened on Dec 13 (Build, 10:16 AM ET)

The 10:08 "won't save feeding" failure was **not** a no-op refusal. Migration 067 was applied to prod at 9:09 AM ET, but `gtho-onboarding` 0.7.0 (deployed 9:15 AM ET) still has ceiling 66 with 67 held. Every settings preview was refused with `schema_ahead` (`src/features/connector/server/writes.js:89-93`, checked against `RELEASED_SCHEMA_VERSION = 66`, `src/data/schema-release.js:19`; `HELD_SCHEMA_VERSIONS = [67]`, :119). Build reports that the model **did** call `set_farm_settings`, so the item 6 rule (#711) worked in driver 0.4.0, and then **falsely claimed a card was showing**. The server fix is the D3a release PR (ceiling 67, held []), then redeploys on Tim cards. The false claim is covered by driver 0.4.1 (R6). See OI-0324 for the release gate.

### R2. What the specs and prompt say today (checked on `origin/main` `8a2a8b56`, read only)

| Where | What it says | Proactive? |
|---|---|---|
| Parent brief §3.4 (`ONBOARDING_PR_D_2026-12-06.md:139`) | The assistant walks settings one section at a time, explains each, shows the current value and what it is used for, **asks how the farmer wants it**, and saves one settings card per section only on Approve. "Keep the default" is a valid answer and is recorded as answered. | No. It asks first. |
| Parent brief §15 ruling 5 (:660-663), T18 (:269) | `answered` is written after a successful Approve of a `farm_settings:<section>` card; `answered` (keep the default) and `skipped` when the farmer presses Keep current or Skip. "Keep the default" counts as answered and writes nothing unless the farmer asked for a change. | — |
| This brief §2 (:51) | A settings section is done when the farmer approved the card, pressed Keep current (`answered`) or pressed Skip (`skipped`). | — |
| This brief §4 (:100) | On a new session the chat opens with the checklist and the assistant says where it is picking up. | No card on resume. |
| Skill `02-settings-sections.md:11-17` | 1 name and explain; 2 show each current value in text; 3 **ask how they'd like it**; 4 on changes, `set_farm_settings` whole section; 5 keep-as-is: `set_farm_settings` whole section unchanged, card marked "No changes" with Approve and Skip section; **when the farmer asks in words to save, keep or approve**, call it right then even with no changes; 6 when answered or skipped, go on. | No. The card comes after the farmer answers or asks. |
| `INSTRUCTIONS.md:11` | Settings cards: every section ends with a summary card (Approve, Skip section). If the farmer says "keep it", "keep as is", "save it", "save directly" or "approve", call `set_farm_settings` for the whole section right then, even if nothing changed. | Only on the farmer's words. |
| Skill `03-one-question-at-a-time.md:5,7` | Ask "Anything here you'd like to change?"; "keep it" / "the default" → whole section unchanged so the card appears. | Only after the farmer answers. |
| Skill `01-guided-setup-arc.md:45` | On return, pick up where they stopped, say briefly where, suggest the next step. Answered and skipped items are not asked again unless the farmer asks. | No card on resume. |
| `set_farm_settings` description (`src/features/connector/server/tools.js:251-252`) | If the farmer wants to keep current values, or asks to save, keep or approve, call with the whole section even if nothing changed; the reply is still the card, "No changes" when nothing changed. | Only on the farmer's wish or words. |
| `previewSettingsUpdate` (`writes.js:946-951, 961, 969`) | A whole-section call with zero diffs **issues the normal settings card** with `no_changes: true`. It is not refused. | Can be shown unchanged. |
| Approve of a no-diff card (`writes.js:1153-1160`) | No `farm_settings` write; the token is consumed and committed, so the section-answered marker follows the normal Approve path. | "Keep current" path exists. |

**Client today:**
- A settings card's buttons are **Approve** and **Skip section** (`src/features/onboarding/client/preview-card.js:131, 164-189`). A no-diff card adds the "No changes" line (:71-73). There is **no "Keep current" button on the card**.
- **Keep current** is on the checklist only: the in-chat settings checklist (`client/chat.js:164-166`) and the setup checklist (`client/setup-checklist.js:57`). It calls `settings_section` with `answered` (`server/handler.js:608-636`) and writes no values.
- **Resume:** reopening the chat re-renders the transcript text only. Earlier cards are not shown again, and the note says "Review cards from earlier in this chat are no longer shown. Just ask again and the assistant will show them again." (`client/chat.js:375-379`; `en.json:937`). The automatic first turn runs **only on an empty transcript** (`chat.js:311-313, 377-378, 395`). So on resume the assistant does not speak until the farmer types.

**Answers to the review questions:**
- Is there a rule that the assistant must show the card proactively? **No.** Every card rule is triggered by the farmer's answer or words.
- Can the card be shown when nothing changed? **Yes.** The server issues a "No changes" card (item 6, Tim t2198u).
- Is there a "Keep current" path for unchanged values? **Yes, two:** Approve on a "No changes" card (no write, marks answered), and the checklist Keep current button (`answered`, no write).
- Why might "save with no change" produce no card? Not a no-op refusal. On Dec 13 the cause was the `schema_ahead` refusal (R1) plus a false "card is showing" claim. Separately, nothing makes the assistant show the card before the farmer asks.

### R3. Required behavior (OI-0323)

White-glove means the assistant leads. For every **settings section** (`grazing`, `feeding`, `nutrient_prices`, `season`, `reporting`, and `breeding` / `dairy` where offered):

1. **Trigger points.** The assistant shows that section's settings card, without waiting to be asked, when:
   - **(a) a section starts:** the assistant begins a section, or the farmer picks one;
   - **(b) resume:** the farmer reopens the chat of an unfinished setup and the current section is a settings section still `todo`. **Locked (Q-P1, Tim card t2280s9090):** the app starts a resume turn on reopen, so the assistant speaks first and shows that section's card with the saved values before the farmer types (R7);
   - **(c) the farmer asks to save, keep, confirm or approve** the section, including with no changes. A "save" with no changes shows the card with the current values, marked "No changes". It never does nothing, and never says it can't save;
   - **(d) moving to the next section:** after a card is approved or skipped (the app's "Card approved" / "Card skipped" turn), if the next `todo` item is a settings section, the assistant shows that section's card in the same turn.
2. **Card contents.** The card shows the section's **current saved values**, or the defaults if none were saved, in the farm's units, rounded as today. Unchanged values show as they are; changed ones show prior → requested. No change is marked "No changes".
3. **Actions.** The card keeps **Approve** and **Skip section**, as item 6 set them (Tim t2198u). On a "No changes" card, Approve is the "keep current" choice, and its label stays **"Approve"** (**locked, Q-P2, Tim card t2280s9090**); there is no "Keep current" label on No-changes cards. The checklist Keep current stays as it is.
4. **Walk-through.** With the card, the assistant says in one to three plain sentences what the section is for, that these are the current values, and that the farmer can press Approve to keep them, tell it what to change, or press Skip section. One section at a time.
5. **Keep current marks the section answered without writing values.** Already ruled (T18; §15 ruling 5; §2). Approve on a no-diff card writes nothing to `farm_settings` and marks the section `answered`.
6. **Answered or skipped sections** are not shown again unless the farmer asks (skill 01 :45 stands).
7. **Errors.** If the preview call fails, driver 0.4.1's error-honesty rule applies: say plainly that the card couldn't be shown, never claim a card is showing without a successful preview, and no automatic re-preview. This ruling does not change that.
8. **Record items** (paddocks, groups, animal classes, animals, feed types, feed on hand) are not covered. Their cards are row previews of what the farmer gives.

### R4. Driver version: fold into 0.4.1 or later?

- **Prompt part** (triggers a, c, d, and b once the farmer has typed): this is prompt text only, in `INSTRUCTIONS.md:11`, skill `02-settings-sections.md` steps 3 and 5, skill `01-guided-setup-arc.md:45` and :79, and the `set_farm_settings` description. **It can ride driver 0.4.1** if 0.4.1 is not yet published or activated when Build starts; otherwise it is **0.4.2**. It must not weaken 0.4.1's error-honesty rule. Build confirms 0.4.1's state in its PR body.
- **Resume on reopen** (trigger b, before the farmer types): prompt text cannot help, because no model turn runs on reopen when the transcript is not empty (`chat.js:377-378, 395`). **Locked yes (Q-P1, Tim card t2280s9090).** This needs **function and client code** (a resume turn like the kickoff), which ships with a `gtho-onboarding` redeploy on Tim's card.
- **Card label** (Q-P2): **locked, stays "Approve"** (Tim card t2280s9090). No client or `en.json` change.

### R5. Acceptance tests for Build

1. **Prompt bundle / driver text:** the regenerated bundle (and driver 0.4.1 or 0.4.2 text) says the assistant shows the section's card when a section starts, on resume, on a save/keep/confirm/approve request, and when moving to the next settings section, without waiting for the farmer to answer. The 0.4.1 error-honesty lines are still present, and "if a card isn't showing, preview again" is not reintroduced after an errored call.
2. **Server wiring (scripted model):** a `set_farm_settings` call for `feeding` with the whole section unchanged streams a `preview` with label `farm_settings:feeding` and `settings.no_changes: true` (extends the item 6 test, `tests/unit/onboarding/onboarding-function.test.js:1144-1155`). Approving it marks `feeding` `answered` and leaves `farm_settings` unchanged.
3. **Live-model prompt eval (after activation, Design checks like B11):**
   - start at Grazing: the first settings turn streams the Grazing card with current values;
   - after Approve on Grazing, the next turn streams the Feeding and forage card;
   - **resume at Feeding and forage:** a farm whose checklist has Grazing answered and Feeding and forage `todo`, with earlier turns in the chat; the farmer types "save" (no changes). The turn streams a Feeding and forage card marked "No changes" with Approve and Skip section. The assistant does not claim a card without a streamed preview;
   - a section already answered or skipped is not shown again unasked;
   - with the ceiling below the stamp (refusal), the assistant says the card couldn't be shown.
4. Existing onboarding tests, lint and build stay green. No migration.

### R6. Driver 0.4.1 (approved by Design, 2026-12-13)

Prompt only: on any preview or save tool error, say plainly the card couldn't be shown; never claim a card is showing without a successful preview; drop "if a card isn't showing, preview again" after an errored call; no automatic re-preview. Build proposal (a), default accepted.

### R7. Tim's answers (card t2280s9090, 10:35 AM ET Dec 13, via Orchestrator) — LOCKED

Verified by Design in Orchestrator's transcript: Tim's card answer reads "Yes, show the current section's card with my saved values as soon as the chat opens" and "Keep it as "Approve"".

- **Q-P1 — LOCKED YES.** Tim, exact words: "Yes, show the current section's card with my saved values as soon as the chat opens". On reopening an unfinished setup, the assistant **speaks first** and shows the **current section's card with the saved values** before the farmer types. This needs **function and client code** (a resume turn on reopen, like the §18.4 kickoff, which today runs only on an empty transcript) and a `gtho-onboarding` **redeploy card**.
  - Scope: only when the setup is unfinished and the current (first `todo`) item is a settings section. If the current `todo` item is a record item (paddocks to feed on hand), no settings card is shown; record items stay as in R3 point 8.
  - The resume note "Review cards from earlier in this chat are no longer shown. Just ask again…" (`en.json:937`) no longer fits a reopen that shows the card itself; Build adjusts or drops it for that case and lists the copy in the PR body.
  - **Acceptance tests:**
    1. **Reopen at Feeding and forage:** a farm with an unfinished setup, Grazing answered, Feeding and forage `todo`, and earlier turns in the chat. Reopening the chat, with no farmer input, starts one resume turn and streams a Feeding and forage settings card showing the current saved values, with **Approve** and **Skip section**. The assistant's text walks the farmer through it (R3 point 4).
    2. **No duplicate card on a quick reopen:** reopening again straight away (reload, second tab, or reopen while the resume turn is still running) does not stream a second open card for the same section; at most one open Feeding and forage card is on screen.
    3. **Completed or dismissed setups:** reopening or visiting after setup is finished, or after "Don't show this again" (dismissed), starts no resume turn and shows no card.
    4. If the resume preview fails (for example `schema_ahead`), no card is shown and the assistant says plainly the card couldn't be shown (driver 0.4.1, R6).
- **Q-P2 — LOCKED, no label change.** Tim, exact words: "Keep it as "Approve"". The button label stays **"Approve"**; there is no "Keep current" label on No-changes cards. This overrides Design's default. Skip section unchanged.

Keep current counts as **answered**, not skipped. That is already ruled (T18; §15 ruling 5; §2).

### R8. Release gate (OI-0324, Design ruling 2026-12-13; Build proposal (b), default accepted)

- Before a function build (`gtho-onboarding`, and the connector `gtho-mcp` where it writes) is deployed or activated after a migration apply, check that the build's compiled ceiling (`RELEASED_SCHEMA_VERSION`, `src/data/schema-release.js:19`) is at least the stamped prod schema.
- The go-live order merges the release PR in the **same window** as the apply, so no deployed build is left with a ceiling below the stamp.
- Why: 067 was applied at 9:09 AM ET Dec 13, and `gtho-onboarding` 0.7.0 was deployed at 9:15 AM ET with ceiling 66 and held [67]. Every settings preview was refused with `schema_ahead` (`writes.js:89-93`) until the D3a release PR.
- Build proposes the check's form (script or runbook step). Any deploy or activation stays on Tim's go-live card.
