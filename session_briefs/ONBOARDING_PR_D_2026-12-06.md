# #437 PR D — Onboarding: sessions, bulk insert and checklist, audit report, undo, onboarding template

**Date:** 2026-12-06 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build (after lock)
**Parent:** #437 (OI-0282) | **Children:** #564 (P6a), #565 (P6b), #566 (P6c), #567 (P6d), #568 (P6e). One PR, five commits (Tim t1927u batched plan, 2026-12-02).
**Status:** **PROPOSED. Not ready for Build.** Twelve product decisions are open (§8). Build starts nothing until Tim locks them and Design stamps this brief LOCKED. Nothing here is a Tim decision yet.
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`. Build writes those from the locked brief. Design owns `bots/templates/gtho-onboarding/` (P6e).
**Base at writing:** Forgejo `origin/main` `8e56a04a`. Live stamp `b2026-12-06.1636-381c563`. Prod stamp 64, `RELEASED_SCHEMA_VERSION = 64`. The connector redeploy (provision + connections, Tim card t2057s8212) is still waiting on a fresh Supabase token. #563 "Can save" test has not run.
**Migration:** none for P6a, P6b, P6c, P6e. P6d (undo) needs one only if Q-D10 is A (§7). Any database change needs Tim's separate yes and a verified backup.

## 0. One paragraph

PR D adds the **onboarding kind** of assistant. A farm owner, who has already run the 4-step wizard, connects a shared "GTHO Onboarding" bot to their farm for a time-boxed session (default 7 days). The bot reads the farm's documents (herd lists, paddock maps, feed inventory) with Grok Bot's own file tools and saves base data through the same preview, farmer's yes, commit flow the Farm Assistant uses, with per-table bulk insert, duplicate reporting and a checklist of what is missing. Every write is tagged to the session and the source document. After the session ends, farm members and Tim review an audit report, Tim signs it off, and a session can be undone (never by hard delete under Dl=A). The onboarding template is the Design-owned text the bot runs on. Tim's wording (t1397u): "Save in to GThO out but we will audit it after having done so in order to iterate the process and improve it before they use it." Tim iterates on his own farm and the second test farm before any outside farm uses it (L4).

## 1. What exists now (checked on `8e56a04a`)

| Area | What is there | Gap for PR D |
|---|---|---|
| Schema (060, applied 2026-12-03) | `onboarding_sessions` (operation, `connection_id` UNIQUE, `bot_user_id`, `client`, `started_by`, `started_at`, `expires_at` with a 30-day CHECK, `ended_at`/`ended_by`, `status` active/ended/expired, `source_documents` jsonb, `audit_signed_off_at`/`_by`, `full_log_consent`). One active session per operation (unique index). `connector_connections.kind` already allows `'onboarding'`; one active onboarding connection per farm (unique index); revoke reasons `onboarding_ended` / `onboarding_expired`; audit actions `onboarding_start` / `onboarding_end` / `onboarding_expired`. `connector_calls` and `connector_writes` carry `onboarding_session_id`; `connector_writes` carries `source_document` and `op` including `undo`; `connector_calls.tool` allows `bulk_insert` and `undo`. `connector_caller()` refuses an onboarding connection whose session is not active (`onboarding-session-ended`). `connector_retention_sweep` expires sessions, revokes the connection and removes the bot member (060 §8.2). Member SELECT on `onboarding_sessions`, `connector_calls`, `connector_writes`. | No new table is needed for P6a to P6c. |
| `gtho-mcp` tools (PR B/C) | `context` (already returns `onboarding_session {id, expires_at}`), `list_tables`, `describe`, `list`, `get`, `insert`, `update`, `archive` (1 to 200 rows, one table per preview), `commit`, `report_gap`, `file_feedback`, six named reads. Error code `onboarding_session_ended` exists. PR C brief §4.1: "No `bulk_insert`, no onboarding tools (PR D)." | `bulk_insert`, `onboarding_checklist`, `end_onboarding_session`, source-document tagging. `source_document` is not an argument of any tool today. |
| Provisioning (`gtho-connector-provision`, PR B, #659/#661) | Owner-only two-screen Continue then Approve; claim-first (GO-A′); creates a `bot`-role member and login; `KIND = 'farm_assistant'` is a constant ("the onboarding kind is created in PR D"); requires an accepted human member for a farm assistant (064 left the link nullable for onboarding). | Onboarding kind, session row, 7-day default. |
| Connected assistants (`gtho-connector-connections`) | Owner/admin list, `set_access`, Disconnect (member row removed, Auth `ban_duration`, retry of unfinished revokes). | End session, extend session, Onboarding list entry. |
| Assistant activity (PR C3) | Read-only activity list (saved rows, before and after) for every member; assistant identity for owner/admin. | Session filter and the audit report. |
| Reviewer route (PR C2) | `connector_review_calls` reviewer read, per-farm capture opt-in (Sf=A). | Sign-off. |
| Writes (064, applied 2026-12-05) | `connector_apply_rows` allows ops `insert`, `update`, `archive` only, runs as the bot under RLS, and refuses a look-only connection. 16 of the 58 writable tables are archivable (`ai_bulls`, `animal_classes`, `batches`, `dose_units`, `farms`, `feed_types`, `forage_types`, `groups`, `input_product_categories`, `input_product_units`, `input_products`, `locations`, `offline_voice_notes`, `spreaders`, `treatment_categories`, `treatment_types`). `animals`, `animal_group_memberships` and every event table are **not** archivable. | Undo of created animals and memberships (Q-D9). |
| Onboarding wizard (`src/features/onboarding/index.js`) | Creates operation, farm, membership, `farm_settings`, `user_preferences` and seeds classes, treatment/input categories, forage types (V2_INFRASTRUCTURE §5.1a). | The bot never creates an operation. The owner runs the wizard first. |
| Templates (`bots/templates/`) | `gtho-farm-assistant` v0.1.0; README lists `gtho-onboarding/` as "Not written yet. Comes with PR D (#568)". | The onboarding template. |
| Grok Bot behaviour | One owner Approve can let every assistant on the same Grok Bot account use the connection (brief `CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md` addendum, V2_INFRASTRUCTURE §8.5). | Where the onboarding bot lives (Q-D1). |

## 2. Scope

Five commits in one PR, each reviewable alone. A commit may not break the tests of the one before it.

1. **P6a (#564) Onboarding sessions and per-session login.** 3 days.
2. **P6b (#565) Bulk insert, dedupe and checklist.** 4 days.
3. **P6c (#566) Post-save audit report and sign-off.** 3 days.
4. **P6d (#567) Undo session.** 3.5 days. Depends on Q-D10.
5. **P6e (#568) Onboarding template** (Design docs under `bots/templates/gtho-onboarding/`, 1.5 Design days; lands as the last commit once the P6b tool list is final in code).

## 3. Requirements

### 3.1 P6a: sessions and the per-session login (#564)

- **Start is an owner step.** The onboarding login is created in the connect step (Sg=A′), by the signed-in **owner** of that farm, through `gtho-connector-provision`. A bot cannot create its own login, so there is no bot-callable "start" tool. Issue #564's `start_onboarding_session` is this connect step. How the owner chooses it is Q-D2.
- **What a start creates (one transaction, audited `onboarding_start`):** a `connector_connections` row (`kind = 'onboarding'`, label default "GTHO Onboarding", `member_user_id` NULL), the `bot`-role member and login (same mint as a farm assistant, including the refusal rules, N1 replay rules and Auth ban on a failed finish), and an `onboarding_sessions` row (`connection_id`, `bot_user_id`, `client`, `started_by` = the owner, `expires_at = now() + 7 days`, `status = 'active'`).
- **Length:** 7 days by default (Tim Q-T4, t1966s7823), **extendable by the owner** (Settings, +7 days per extension), never beyond `started_at + 30 days` (the DB CHECK is the backstop; the edge function refuses first, with a plain message). Each extension is audited.
- **One at a time:** one active onboarding session per farm (the unique indexes). A second start is refused with "An onboarding session is already active for this farm."
- **One farm only:** the onboarding login is never in two farms. The one-farm pin refuses a second membership (060). Tested.
- **Access level:** per Q-D3.
- **End** (any of these, same result): the owner presses End in Settings; the bot calls `end_onboarding_session`; or the retention sweep expires it. Result: bot member removed, Auth `ban_duration` (never `banned_until`) plus sign-out, connection `revoked_at` with reason `onboarding_ended` (or `onboarding_expired`), session `status` `ended` (or `expired`) with `ended_at` and `ended_by`, audit `onboarding_end`, any unfinished Auth revoke retried by the existing retry. Ending is idempotent. After end, `connector_caller()` already answers `onboarding-session-ended`, and `gtho-mcp` already maps it to `onboarding_session_ended`.
- **`end_onboarding_session` (bot tool):** takes `intent` only, ends this bot's own session, has no token (it saves no farm data). The template tells the bot to say what it will do and get the farmer's yes in chat first. It is offered only on an onboarding connection.
- **Settings → Onboarding** (owner and admin see Start information, Extend and End; every member sees the session list and, in P6c, the report). Under Connected assistants. DOM builder, i18n keys under `connector.*`, no `innerHTML`.
- **No credentials in the app or chat.** No password, token, link or authorization id is ever shown (unchanged rule).

### 3.2 P6b: bulk insert, dedupe and checklist (#565)

- **`bulk_insert`** (shape per Q-D4; the Design recommendation is a new per-table tool, 1 to 200 rows, available only on an onboarding connection): the same preview, farmer's yes and `commit(token)` flow as PR C (payload-bound one-time token, 10-minute expiry, stale-write check, idempotency key, batch = one yes). Capture records the call with tool `bulk_insert`.
- **Tables:** per Q-D6. Anything else answers `not_writable`.
- **Tag every write.** Each write in a session carries the session (stamped from the connection by the database, never from arguments) and a **source document label**: a required `source_document` argument (1 to 120 characters, free text) on `bulk_insert` and, on an onboarding connection, on `insert`, `update` and `archive`. The label goes to `connector_writes.source_document`. The session's source list is **computed on read** from the distinct labels in `connector_writes`; the `source_documents` jsonb column is not written (nothing may write `onboarding_sessions` as the bot).
- **Dedupe** (rule per Q-D5). Natural keys (the PR D brief's reading of issue #565; Build maps each to the real columns and lists them in the PR body): `locations` name per farm; `groups` name per farm (per operation if the table has no `farm_id`); `animal_classes` name per operation; `feed_types` name per operation; `animals` `tag_num` per operation (the schema says unique per operation, so "per farm" in the issue is read as per operation; an animal with no tag is not deduped and gets a warning); `batches` label plus date. Duplicates are **reported with the existing row id, never silently merged and never updated**. A duplicate within the same call counts too (first occurrence wins, later ones are flagged).
- **Per-row validation:** entity `validate()` messages in plain field terms, with the row number the bot supplied. Any blocking validation refuses the whole preview (no token), exactly as PR C. Optional bot-supplied `row_ref` is echoed back on each preview row.
- **Preview result** adds `duplicates: [{row_ref, key, existing_id}]` and `skipped_count` (if Q-D5 is A) to the PR C shape, plus `left_blank` and `defaulted` as today.
- **`farm_id`:** unchanged from PR C Q-C1 A (one farm: server fills it; several: the bot passes it and asks the farmer by name).
- **`onboarding_checklist`** (read, no token, onboarding connection only): per area, the count and what is missing, **computed on read, nothing stored**. Areas: farm settings and units set; locations with area; groups; classes with weights and DMI; animals with class and group; feed types; inventory batches. "Missing" means zero rows or a required field empty. Each item carries the one-line reason. It is advice to the bot; it blocks nothing. Area values are stored metric and shown in the farm's units.
- **Limits:** the existing 60 per minute, 5,000 per day and 200 rows per call.

### 3.3 P6c: audit report and sign-off (#566)

- **In-app Settings → Onboarding audit** for each session. Every farm member reads it. Tim reads another farm's report only under the Sf=A rule (that farm's capture opt-in, or the redacted view through the reviewer route).
- **Contents:** rows created and changed per entity; the source document for each row; validation warnings; dedupe hits; gaps filed by the bot; **suspicious values** (rules per Q-D7); a plain count of calls, previews and commits. Compute on read from `connector_calls`, `connector_writes` and `connector_gaps` filtered by `onboarding_session_id`. Dedupe hits and warnings come from the stored call results, not recomputed.
- **Corrections** are ordinary edits in the app or through the connector, and are logged against the session if made through the connector while it is active.
- **Sign-off** (who signs per Q-D8): a service-role function sets `audit_signed_off_at` and `audit_signed_off_by` once, after the session has ended. It refuses an active session and a second sign-off. Retention then follows 060 (onboarding calls stay until 90 days after sign-off). Design's review is recorded as a note on the tracking issue; Design has no GTHO login, so it does not sign in the app.
- **Read-only for bots.** An onboarding login cannot read the report or sign off (it is `bot`, so the member policies already refuse it).

### 3.4 P6d: undo session (#567)

- **Preview first, then commit.** Preview lists, for one session: rows to archive (created in the session, nothing outside the session references them), rows to restore to their before image (updated in the session and unchanged since), archives to reverse, and **blockers** (a created row that something outside the session now references; a row changed after the session; a created row in a table with no archive column, handled per Q-D9). Nothing is written by the preview.
- **Commit** only after the approval required by Q-D11. Under Dl=A, **nothing is hard-deleted** unless Q-D9 is B. Every undo write is logged to `connector_writes` with `op = 'undo'`, linked to the session.
- **Undo cannot touch another session's or another farm's rows.** The plan is built from `connector_writes` of this session in this operation only, and the apply function re-checks that each row id is in that set.
- **Who runs it and how** is Q-D10 (it cannot be the onboarding bot: after a session ends its login is revoked, and the audit happens after the end).
- **Stale check:** apply compares every column read at preview with what is stored now; any difference is `conflict`, nothing is written (same rule as `connector_apply_rows`).
- Undo does not restart the session and does not remove the audit trail. The report keeps showing the original writes and adds the undo writes.

### 3.5 P6e: onboarding template (#568, Design)

- `bots/templates/gtho-onboarding/` with `INSTRUCTIONS.md`, `skills/*.md`, `VERSION` (0.1.0) and `CHANGELOG.md`, per `bots/templates/README.md`. Skills: document intake walkthrough (herd list, paddock map, feed inventory, then preview, farmer's yes, commit), the checklist loop, session start and end wording, source-document naming, duplicate handling, and what to do when the connector cannot do something (`report_gap`).
- No credentials, no farm data, no prod project ref or UUIDs (README rules). The tools are the source of truth: the template points at `context`, `list_tables`, `describe`, `onboarding_checklist` instead of copying column lists.
- Safety never depends on a Grok Bot-only feature (client-neutral rule). Updates `bots/templates/README.md` status row and `bots/FARM_SETUP_GUIDE.md` (onboarding session steps for the owner).
- Design delivers it after the P6b tool names, arguments and error codes are final in code (DOCS_MAP `bots/` row). No separate docs PR (Tim t1927u); Orchestrator decides whether it lands as the last commit of the PR D branch or is handed to Git Bridge for the same PR.

## 4. Acceptance tests

Unit tests use the existing fake Supabase. SQL-level checks run in the 060/064 harness. Isolation tests need two farms and two bot logins.

**P6a**
- T1. The owner of farm A starts a session: connection kind `onboarding`, session `active`, `expires_at` 7 days out, one `onboarding_start` audit row, member row `bot`.
- T2. Refused (and audited `refused`): an admin, a team member, a bot, another farm's owner, a signed-out caller. Each leaves no login and no row.
- T3. A second start on the same farm while one is active is refused with the plain message.
- T4. One-farm pin: adding a second membership for the onboarding login is refused by the database.
- T5. End by owner, by `end_onboarding_session`, and by the sweep each leave: no member row, login banned and signed out, connection revoked with the right reason, session ended or expired. A second End changes nothing. The next tool call answers `onboarding_session_ended`.
- T6. Extend: +7 days works, 30 days total is the maximum (a further extension is refused), a non-owner is refused, each extension is audited.
- T7. `end_onboarding_session`, `bulk_insert` and `onboarding_checklist` are not offered on a farm-assistant connection; a farm assistant calling one gets the standard unknown-tool error, not a crash.
- T8. No secret, token, authorization id or sign-in link appears in any response, audit row or log (grep test).

**P6b**
- T9. `bulk_insert` preview then commit on each table in the Q-D6 list: rows exist, `connector_writes` has one row per row with the right `onboarding_session_id` and `source_document`.
- T10. Preview to commit binding holds as in PR C: tampered payload, expired (over 10 minutes), reused token and wrong actor all fail. Idempotency key replays without a second write.
- T11. Over 200 rows answers `too_large`. A blocking validation on any row refuses the whole preview with row numbers and no token.
- T12. Dedupe per the Q-D5 rule: an existing name or tag, a duplicate inside the same call, case and spacing differences, an animal with no tag. Nothing is merged or updated.
- T13. A look-only onboarding connection (only if Q-D3 is B) previews but cannot commit (`look_only`).
- T14. `source_document` missing or over 120 characters is a `validation` error.
- T15. `onboarding_checklist` on an empty farm lists every area as missing; after the writes it lists only what is still missing; it writes nothing.
- T16. Cross-farm isolation for `bulk_insert` and `onboarding_checklist` with two farms and two onboarding logins: each sees and writes only its own farm.
- T17. After the session ends, `bulk_insert` is refused with `onboarding_session_ended`.

**P6c**
- T18. A completed session produces a report with counts per entity, source document per row, dedupe hits, gaps and suspicious values for each Q-D7 rule (one fixture row per rule, plus a clean row that produces none).
- T19. Every farm member can read the report; a user outside the farm and an onboarding bot read nothing; another farm's report is hidden except under Sf=A.
- T20. Sign-off follows Q-D8: allowed for the permitted person after the session ended, refused during an active session, refused twice, refused for anyone else; `audit_signed_off_at` and `_by` are set.
- T21. Report math is compute-on-read: changing a stored row after the fact changes nothing in the counts of what the session wrote.

**P6d** (applies as written for Q-D10 A; adjusted if Tim picks C)
- T22. Preview lists archives, restores, reversals and blockers, writes nothing, and names every blocker reason.
- T23. Commit applies the preview and logs `op = 'undo'`; a replay writes nothing twice.
- T24. A created row that something outside the session now references is a blocker and is not touched.
- T25. A row changed after the session (for example a phone edit) is a blocker or `conflict`; nothing is written.
- T26. Created rows in a non-archivable table behave per Q-D9 (A: listed, untouched; B: removed only with the extra confirmation).
- T27. Commit is refused without the Q-D11 approval, and works with it.
- T28. Undo cannot touch another session's rows in the same farm, or any row in another farm (two sessions, two farms).
- T29. Under Q-D9 A no hard delete happens anywhere in the tool or the function (grep and DB test).

**P6e**
- T30. Template folder has the four required parts; a grep finds no credential-like string, no real farm name, no prod ref and no UUID; the tool names in the text match the registered tools.

**Gates:** lint 0, build, full vitest (Node 20 and 26), 060/064 harness if SQL is touched, `show --remerge-diff` clean on any restack.

## 5. Out of scope

- Creating operations or farms, editing the farm record (Q-T1 A). The owner runs the wizard.
- Document ingest or OCR inside GTHO. The bot reads files with Grok Bot's own tools; the connector receives structured rows only.
- Event, feed-check, move or close writes through onboarding (workflow tools stay P1b). History tables unless Q-D6 is B.
- A staging area. Onboarding saves directly (L4), then audits.
- Multi-table single-preview bulk saves (unless Q-D4 is C).
- Hard-delete tools (Dl=A), unless Q-D9 is B for undo only.
- Narrowing the connector from usage logs (P3 weekly review).
- #563 go-live steps, the connector redeploy, the Can save test, any prod setting.
- A GTHO-hosted onboarding assistant.
- Fuzzy or AI-assisted matching, farm-editable thresholds, push notifications, email invites.

## 6. Constraints and traps

- Offline-first and "no direct Supabase writes from feature code" apply to the in-app parts (Settings → Onboarding, the report): reads through the existing pull, no new sync entity, nothing added to CP-55 (these are operational tables, already excluded; keep the MIG note).
- No `innerHTML`, no new colors, `connector.*` i18n keys.
- No service role for farm data. The service role is used only for the owner functions that already use it (provision, connections) and for sign-off.
- Never decide a Q-D item. If code needs a value the brief does not give, stop and ask Design.
- The bot never receives or logs the OAuth `authorization_id`.
- 058 stays empty; migration numbers: 065 is reserved for #630. If Q-D10 is A the number is the next free one at lock (066 today).

## 7. Migration, RLS and prod implications

**Default: no database change.** 060 and 064 already hold the tables, checks, indexes, policies and RPCs that P6a, P6b, P6c and P6e need. The owner functions `gtho-connector-provision` and `gtho-connector-connections` gain actions (start onboarding, end, extend) and sign-off, which is **edge-function code**: no SQL, but deploying them is a prod step.

**P6d needs a migration if Q-D10 is A.** The pieces the current database cannot do:
- `connector_apply_rows` accepts only `insert`, `update` and `archive` and refuses anyone who is not a connected bot (`connector_can_save()`), so a signed-in owner cannot use it after the session ended.
- `connector_writes` has no INSERT path for a human, so undo writes could not be logged as `op = 'undo'`.
- `connector_audit_events.action` has no undo or sign-off action.
- `onboarding_sessions` has nowhere to keep an undo plan, its approval (Q-D11) or its result.

Design will write the exact SQL as an addendum to this brief **after** Tim locks Q-D9, Q-D10 and Q-D11. Build does not write it earlier. Expected shape: a restricted owner-callable function that only touches rows listed in `connector_writes` for that session and operation (SECURITY INVOKER, so every RLS policy still applies, with a narrow definer helper for the log insert), columns on `onboarding_sessions` for the undo state, and a widened audit CHECK. RLS impact: no new table, no policy loosened for bots (bots stay refused on every onboarding and connector table), a rollback file, and a harness test for cross-session and cross-farm refusal.

**Gate for any of it:** the migration file lands in the PR unapplied. Apply needs a verified backup and Tim's separate yes at apply time, then the stamp and release steps as for 064. Per the standing rule, no migration is applied from a PR.

**Prod steps outside the PR, each with Tim's yes at the time:** deploy the two owner functions and `gtho-mcp`, create the dedicated onboarding Grok Bot (Orchestrator, with Tim's yes per brief §4.6), and any Auth or secret change. Edge-function deploys also wait for the pending redeploy token (card t2057s8212).

**Sequencing with the open redeploy:** the #653 F1/F2 follow-up touches `provision.js`, which PR D also changes. Build restacks PR D on whatever merges first.

## 8. Open decisions (Tim)

Each decision has lettered options and a Design recommendation. Design recommends; Tim decides. None of these is decided by this brief.

**Q-D1. Which Grok Bot account hosts the onboarding bot?** (One owner Approve can let every assistant on the same Grok Bot account use the connection, so the host account decides who else could use a farm's onboarding connection while it is open.)
- A. A dedicated GTHO onboarding account that holds nothing else. One "GTHO Onboarding" bot; each session the new farm's owner signs in as that session's login; one farm at a time (matches the locked "one shared onboarding bot", L3).
- B. Tim's existing Grok Bot account (the one with his farm assistant). Simplest, but his farm assistant could use an open onboarding connection.
- C. The new farm's own Grok Bot account (the farm adds the template, as the Farm Assistant does). No shared bot; each farm needs a Grok Bot account.
- **Design rec: A.** It keeps the locked shared bot and keeps the account-wide exposure to onboarding only. Orchestrator creates it with Tim's yes.

**Q-D2. How does an owner start a session?**
- A. The approve page asks "What is this assistant for?" with Farm Assistant (default) or Onboarding (7 days, saves with your yes, audited). Choosing Onboarding creates the onboarding connection and session in the same step.
- B. The owner first presses "Start onboarding" in Settings → Onboarding, which opens a short window (30 minutes) in which the next approval is an onboarding session. Fewer wrong clicks, but it needs a small "pending start" marker, which adds to P6d's migration scope or needs one of its own.
- **Design rec: A.** No new state, same two-screen flow already live.

**Q-D3. Access level of an onboarding connection at start?** (A farm assistant starts Look only, Tim C5 A.)
- A. Can save from the start, with page copy that says the session saves with the owner's yes and is audited. An onboarding bot that cannot save is useless.
- B. Look only at start; the owner raises it in Settings. Safer default, one extra step on every session.
- **Design rec: A.** The owner has just chosen Onboarding on purpose, every save still needs a yes, and the session ends by itself.

**Q-D4. What is `bulk_insert`?**
- A. No new tool. `insert` already takes 1 to 200 rows; add `source_document` and dedupe to it on onboarding connections.
- B. A new per-table `bulk_insert` tool (1 to 200 rows, onboarding connections only) with dedupe and `source_document`. `insert` stays exactly as the Farm Assistant has it.
- C. A multi-table bulk save (one preview across tables, parent first). Needs a multi-table token and apply function, so a migration and a longer build.
- **Design rec: B.** It matches issue #565 ("per table, up to 200"), the capture tool name already allowed in 060, and cannot change Farm Assistant behaviour.

**Q-D5. What happens when a row duplicates an existing one?**
- A. Match on the natural key after trimming, ignoring case and collapsing spaces. Duplicates are listed in the preview with the existing row id and skipped; the farmer's yes saves the rest; nothing is merged or updated.
- B. Same match, but any duplicate refuses the whole preview (no token) until the bot resubmits without it.
- C. As A, plus near matches (names or tags that differ only by punctuation or a trailing number) shown as notes, never skipped.
- **Design rec: A.** It follows "reported, not silently merged" without making the bot retry whole batches. C can follow once the first audits show how often near matches occur.

**Q-D6. Which tables may `bulk_insert` write?**
- A. The base-data set: `locations`, `groups`, `animal_classes`, `animals`, `animal_group_memberships`, `feed_types`, `forage_types`, `batches`. Farm settings change through `update`. `farms` and `operations` are excluded.
- B. A plus herd history: `animal_weight_records`, `animal_breeding_records`, `animal_calving_records`, `animal_treatments`, `animal_bcs_scores`, `animal_heat_records`.
- C. Every writable table, as `insert` allows today.
- **Design rec: A.** It covers the herd list, paddock map and feed inventory in #568. History is where wrong imports are hardest to spot. Revisit B after the first two audits. (The weight check in Q-D7 only runs on weight records, so it is idle under A.)

**Q-D7. What counts as a "suspicious value" in the audit?** (Values are stored metric and shown in the farm's units. 2,000 acres is 809.4 hectares.)
- A. The four checks named in #566 only: location area 0 or over 2,000 acres; an animal weight record outside 50 to 150 percent of its class's default weight; duplicate tags; and duplicate natural keys.
- B. A plus: a birth date in the future or more than 30 years back; a class DMI percent outside 1.0 to 5.0 percent of body weight; a feed batch with quantity 0 or less. Missing items (animal with no class or group, location with no area, empty group) stay on the checklist, not in "suspicious".
- C. A, with thresholds editable per farm. Needs a new settings column, so a migration.
- **Design rec: B.** The extra checks are the usual spreadsheet-import mistakes and cost one line each. The numbers are Design's starting values; Tim may change any of them.

**Q-D8. Who signs off an onboarding audit?** (Design's review is a note on the issue, since Design has no GTHO login.)
- A. Tim, as a listed reviewer, after Design's review note. The farm owner can read but not sign.
- B. Both: the reviewer signs, and the farm owner also acknowledges. Two recorded actions.
- C. The farm owner signs alone; Tim and Design review informally.
- **Design rec: A.** It matches issue #566 ("sign-off after Tim and Design review") and the retention rule keyed to sign-off. When Tim is also the owner it is one click.

**Q-D9. Undo and tables that have no archive column.** (Only 16 of 58 tables are archivable. `animals` and `animal_group_memberships` are not, so a herd list cannot be archived.)
- A. As locked under Dl=A: such rows are listed for Tim to decide and are not touched by the tool; Tim removes them with ordinary app edits.
- B. Undo may hard-delete a row **created in that session** in a non-archivable table when nothing outside the session references it, after the same preview and an extra explicit confirmation. This narrows Dl=A for undo only, and Dl was marked changeable at Tim's call.
- C. Add archive columns to those tables. Touches sync, entities, every list screen and backups; not recommended for this PR.
- **Design rec: A.** It keeps the lock and the no-delete rule. Cost: undo of a bad herd import is manual. Revisit B if the first two audits show that hurts.

**Q-D10. How does undo run, and does it need a migration?** (After a session ends its login is revoked, and the audit happens after the end, so the onboarding bot cannot run undo.)
- A. In the app, by a signed-in owner or admin after the session has ended, through a new restricted database function (the migration in §7, Tim's yes and a verified backup at apply). Logs `op = 'undo'`.
- B. Only through the bot's `undo` tool while the session is still active. No migration, but undo is only available if the owner keeps the session open past the audit, which defeats the point.
- C. Move #567 out of PR D to a follow-up until Tim's farm and the second test farm have been audited. PR D then ships with no migration; corrections on those two farms are ordinary edits.
- **Design rec: A.** It keeps Tim's batched-plan lock and is the only path that works after the session ends. C is the schedule-safe fallback if Tim would rather not hold a migration for PR D.

**Q-D11. What must happen before an undo commit?** (Applies only if Q-D10 is A.)
- A. Process gate: Orchestrator gets Tim's yes in chat before the owner or admin is told to commit. Nothing in the app enforces it.
- B. Enforced: a listed reviewer approves the exact undo plan (by its hash) in the app, then the owner or admin commits. The commit is refused without that approval. Adds a few columns to the migration.
- **Design rec: B.** "Commit only proceeds with Tim's yes" must be testable (T27). Under A it cannot be.

**Q-D12. When may Build start?**
- A. As soon as this brief is locked. Build works in parallel; the PR merges on Design PASS with nothing deployed and any migration file unapplied; deploys, the dedicated bot and any apply wait until Can save has passed and the go-live card is done.
- B. Build waits until #563 Can save has passed (the queue order cited from t2056u).
- **Design rec: A.** Nothing in the PR touches prod, Build is otherwise idle, and Tim lifted the one-PR-at-a-time limit (t1976u).

## 9. Design defaults (applied unless Tim says otherwise at lock)

These are small, reversible and consistent with earlier locks. They are not product decisions.
1. Onboarding connection `member_user_id` is NULL (064 left it nullable for this). Who started it is `started_by`.
2. The checklist stores nothing and is advisory.
3. The source-document list is computed from `connector_writes`; the jsonb column stays unused.
4. `source_document` is free text, 1 to 120 characters.
5. 7-day default, extend +7 days, 30-day database maximum (Tim Q-T4).
6. One active onboarding session per farm.
7. Expiry or End revokes the login for good; a new session needs a new owner Approve.
8. Multi-farm operations use the PR C `farm_id` rule (Q-C1 A).
9. The onboarding template ships at v0.1.0 and Orchestrator re-shares the link.

## 10. What Build does after lock (handoff outline)

1. Read `PROJECT_STATUS.md`, this brief (LOCKED), `BOT_CONNECTOR_060_2026-12-03.md` §6.10, §8, §10, `BOT_CONNECTOR_PR_C_2026-12-04.md` §4 and §8, `CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md`.
2. One PR, five commits in the order P6a, P6b, P6c, P6d, P6e. Each commit carries its `PROJECT_CHANGELOG.md` row. Cite `OI-0282` and update `OPEN_ITEMS.md` in the same commit (orphan-flip hook).
3. PR body docs block: this brief at its landed path and tip SHA, plus the Tim lock card ids.
4. Docs the PR owes (DOCS_MAP rows `connector/` and `supabase/functions/`): V2_INFRASTRUCTURE §8.5 (onboarding tools, owner functions), V2_UX_FLOWS (Settings → Onboarding and audit), V2_SCHEMA_DESIGN (connector domain note, plus the migration if Q-D10 is A).
5. Design reviews against S1 to S6: S1 scope matches this brief; S2 isolation (two farms, two logins, cross-session undo refusal); S3 no secrets or authorization ids anywhere; S4 no hard delete unless Q-D9 B; S5 no migration unless Q-D10 A, and then only the addendum; S6 the template matches the registered tools.

## 11. References

- `PROJECT_STATUS.md` §3; `OPEN_ITEMS.md` OI-0282.
- `session_briefs/FARM_CONNECTOR_2026-11-23.md` §1, §2 (L1 to L4), §5.2 to §5.4, §8 (Dl = A, Sg = A′).
- `session_briefs/BOT_CONNECTOR_060_2026-12-03.md` §6.10, §7, §8.2, §10, §14 (Q-T4).
- `session_briefs/BOT_CONNECTOR_PR_B_2026-12-04.md` (connect, Q-T4, onboarding kind deferred to PR D).
- `session_briefs/BOT_CONNECTOR_PR_C_2026-12-04.md` §4 (write tools, archivable tables), §4.8 (access levels), §7 (capture, retention, opt-in).
- `session_briefs/CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md` (Approve gate, account-wide note).
- `bots/templates/README.md`, `bots/FARM_SETUP_GUIDE.md`.
- Forgejo issues #437, #563, #564, #565, #566, #567, #568; Tim t1397u, t1927u, t1966s7823 (Q-T4), t2056u (queue order).
