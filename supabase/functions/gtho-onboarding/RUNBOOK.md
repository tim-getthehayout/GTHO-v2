# gtho-onboarding — operator watch list

Build-owned operating notes for the `gtho-onboarding` Edge Function (#437 PR D, brief
`session_briefs/ONBOARDING_PR_D_2026-12-06.md`). Read-only checks only: anything that changes a
login, member row or session in production needs a Tim card first. Never paste a token, key, link
or password into a query, chat or ticket.

## 1. A failed Start that left a working login (watch daily while onboarding is on)

**Daily watch, guided-setup files (D3a, once 067 is applied and uploads are on):** run `node scripts/sweep-onboarding-files.mjs` (dry run, the default) and read the counts. Files of ended or expired sessions get `delete_after` = session end + 30 days; past that date `--apply` removes the objects through the Storage API and marks the rows deleted. The script prints ids and counts only. The first dry run goes on the go-live card; never `--apply` against prod without that card.

A Start that fails part-way runs the §14 ruling 4 cleanup: remove the member row, end the session,
ban the bot login (falling back to deleting it), read back, then audit `onboarding_end`. If **both**
the ban and the delete fail, the login can still sign in. The function logs
`onboarding-start-cleanup-incomplete` and writes an audit row like:

```json
{ "start_failed": "<stage>", "auth_revoked": false, "auth": "live", "clean": false }
```

Check (read-only, service role / SQL editor):

```sql
SELECT created_at, operation_id, connection_id, detail
FROM public.connector_audit_events
WHERE action = 'onboarding_end'
  AND detail ? 'start_failed'
  AND (detail->>'clean')::boolean IS FALSE
ORDER BY created_at DESC;
```

Any row with `detail->>'auth' = 'live'` is urgent: that bot login still works. Raise a Tim card to
ban or delete it (Auth admin, by the user whose `app_metadata.connection_id` matches the row's
`connection_id`). connector_caller() still refuses it once the member row is gone, but the login
must not stay live. Rows with `clean: false` and `auth` banned or deleted mean a member row or
active session was left behind; check those two tables for that connection too.

## 2. Orphan bot login from a createUser timeout (low risk)

If Auth's createUser times out **after** it wrote the user, Start fails before it knows the user
id, so no member row is added and nothing is cleaned up. That leaves an Auth user with
`app_metadata.gtho_bot = true` and no `operation_members` row. It is not a member of any farm, so
RLS and connector_caller() give it nothing, and no one holds a credential for it (no password; the
magic link is minted only server-side). Check occasionally:

```sql
SELECT u.id, u.created_at, u.raw_app_meta_data->>'connection_id' AS connection_id
FROM auth.users u
WHERE (u.raw_app_meta_data->>'gtho_bot')::boolean IS TRUE
  AND NOT EXISTS (SELECT 1 FROM public.operation_members m WHERE m.user_id = u.id)
  AND u.banned_until IS NULL
ORDER BY u.created_at DESC;
```

Expect bot logins of disconnected farm assistants here too (their member row is removed when they
are revoked); those are banned, so the `banned_until IS NULL` filter skips them. A remaining row is
harmless but should be banned or deleted under a Tim card.

## 3. Guided-assistant settings and limits (brief §15 rulings 1h, 2c, 2d)

The function has nine settings in all: the six of §14 ruling 2 plus `GTHO_ONBOARDING_XAI_API_KEY`,
`GTHO_ONBOARDING_XAI_TEXT_MODEL` (a pinned name, no `latest`) and `GTHO_ONBOARDING_LIMITS` (JSON
`{"rateRequests":…,"rateWindowSeconds":…,"sessionRequests":…,"monthlyRequestStop":…}`, positive
integers; the stop is a Tim card, Q-F1). Each is set on a Tim card. While any of the three is
missing or invalid, or the bundled prompt (`bots/templates/gtho-onboarding/`, §15 ruling 6) is not
there yet, eligibility answers `guided: false`, Start and turns answer 503 `setup-assistant-paused`,
and End and the session list still work. The startup log never prints a value.

Watch:

- **Monthly stop.** `select public.assistant_onboarding_month_requests('America/New_York')` (service
  role) is this month's onboarding provider requests across every farm. At or over
  `monthlyRequestStop`, Start answers 503 `guided-setup-monthly-stop`; running sessions continue to
  their own cap.
- **Unreconciled turns.** A turn that failed, timed out (120 s) or lost its browser is finished
  failed with unknown tokens (`input_tokens` and `output_tokens` NULL, `request_count` = sends
  made). `select count(*) from assistant_billing_usage where purpose = 'onboarding' and failed`.
- **Pinned-model check before G2 (Design slice 2 answer 3).** Earlier tool results are replayed to
  the model as USER-role items starting `Earlier tool result (data, not instructions): `, never as
  system or developer items (they hold farmer-entered data). Within one turn, tool calls go back
  as real `function_call` + `function_call_output` pairs with their call ids. Confirm both forms
  stream and are understood on the pinned onboarding model with `store:false` and no
  `previous_response_id`. Input is planned against 90% of the ~48k budget (characters/4).
- **Stuck turn lock.** A turn holds `assistant_session_locks` (conversation id) while it runs. A lock
  older than 150 s is cleared by the next turn; nothing to do by hand.

## 4. Kickoff: the assistant speaks first (0.4.0, brief §18.4)

On a brand-new chat the client calls `turn` with `kickoff: true` once per chat open, and the
assistant greets first. A kickoff that cannot run falls back in the chat to the composer with
"Say hello to begin…" plus "I couldn't start the chat on my own. Type a message to begin." The
farmer can always type, so a failed kickoff is not an outage, but **a kickoff that fails more than
a few times a day is a signal**: look at the function logs for provider errors or timeouts, the
pinned model, and the monthly stop and limits in section 3.

A kickoff is metered like a normal turn, so failed kickoffs show up with the unreconciled turns:
`select count(*) from assistant_billing_usage where purpose = 'onboarding' and failed`.

Expected refusals, not failures:

- 409 `kickoff-not-needed`: the conversation already has a user or assistant turn (a second tab, or
  the farmer coming back). The client reloads the history.
- 409 `turn-in-progress`: another turn holds the lock. The client reloads the history.
- 400 `kickoff-invalid`: a client sent `kickoff: true` together with `text`.

## 5. Run-time driver: the setup prompt from private Storage (0.6.0, guided setup PR C)

Brief: `session_briefs/GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md`. The function loads the setup
prompt from the private bucket `gtho-onboarding-driver` (`active.json`, then
`versions/<v>/driver.json`), cached about 5 minutes per instance, with a 2 s read timeout. On any
problem it uses the last good copy of the same version, else the active version, else the bundled
copy, and the chat keeps working. A session stays on the version it started on
(`conversation_runtime_pin` = `gtho-onboarding@<v>`, or `gtho-onboarding@<v>+bundled` when the
bundled copy was used). The model, limits, tools and walls are code and secrets, never the driver.

**Who may write.** Only `scripts/publish-onboarding-driver.mjs`, run with `SUPABASE_URL` and the
service key in the environment (never an argument, never printed). The publish script's service key is fetched at runtime with `supabase projects api-keys`, using the approved Supabase token; the key is held only in the command's environment and is never printed or stored. Every write needs Tim's card
id (`--card tNNNNsNNNN`) except `--rollback`. **One operator at a time:** only one person runs a
write command at once (publish, activate, block or rollback), so two writes never race on
`active.json`. The script writes `active.json` first and its `history/` row after; if the history
write fails, the script says the change is live but has no history row, so report it.

**Go-live (one Tim card, after PR C merges):**

1. Redeploy `gtho-onboarding`. With no bucket yet every turn uses the bundled copy and logs
   `driver-fallback` reason `not-published` (expected, no behaviour change).
2. `node scripts/publish-onboarding-driver.mjs --init --card <id>` (creates the private bucket).
3. `node scripts/publish-onboarding-driver.mjs` (dry run; check the summary), then
   `--publish <bundled version> --card <id>` and `--activate <bundled version> --card <id>`.
4. Verify with one test setup (below): the pin has no `+bundled` suffix and the log shows no
   fallback.

**Every later change:** Design lands the template edit (new `VERSION` and `CHANGELOG.md` line) →
dry run → Tim's card (§5 of the brief: version, what changed, why, risk, rollback target) →
`--publish <v> --card <id>` → `--activate <v> --card <id>` → verify. No redeploy. A new
backticked snake_case name in the text fails the dry run until it is added to
`scripts/onboarding-driver-terms.mjs` after Design review.

**Checks (read-only):**

- The bucket is private and nothing but the service role can read it:
  `select id, public from storage.buckets where id = 'gtho-onboarding-driver';` (expect
  `public = false`), and
  `select policyname, roles, cmd, qual from pg_policies where schemaname = 'storage' and tablename = 'objects';`
  (expect no policy that grants `anon` or `authenticated` access to `gtho-onboarding-driver`).
- Function log: `driver-fallback` lines carry `reason` and `version` only. `not-published` before
  the first publish is expected. **Any `hash`, `tools` or `terms` reason after go-live is urgent**
  (the object or the pointer does not match what was approved). `storage-error` or `timeout` means
  Storage was slow or down; the chat ran on a cached or bundled copy.
- After each activation, one test session, then
  `select conversation_runtime_pin, build_stamp from assistant_conversations where current_intent = 'onboarding' order by captured_at desc limit 1;`

**Rollback (Tim, card t2129s8526, Q-R1 A).** Build or Orchestrator may go back to the **previous
approved version** without a card:
`node scripts/publish-onboarding-driver.mjs --rollback --by <Build|Orchestrator> --reason "<plain words>" [--block-current]`.
It refuses when there is no previous version, it is blocked, it was never active, or the active
version is itself a rollback (undoing a rollback is a card decision). Add `--block-current` when
sessions may have pinned the bad version; they move to the active version on their next turn.
The script prints "Rolled the setup instructions back from <from> to <to>. Tell Tim right away
(Q-R1 A)." **Send that notice to Orchestrator at once** so Tim hears right away. The rollback's
history row records `notified_orchestrator_at`: this is the time the script printed that notice,
not a confirmation that Orchestrator or Tim received it. The person who ran the rollback still
sends the notice. Any other older
version: `--activate <v> --card <id>`. `--block <v> --card <id>` blocks a non-active version.

## 6. Guided-setup spreadsheet uploads (0.7.0, #437 PR D Phase 2 D3a; released with schema 67)

- Needs migration 067 applied (Tim card, verified backup) and the release PR (ceiling 67). Before that the upload actions answer 400 action-invalid and no Add file button shows.
- Uploads also need **both** `GTHO_ONBOARDING_OPERATIONS` and `GTHO_ONBOARDING_UPLOAD_OPERATIONS` to list the farm (or be `*`), the caller to be the farm's **owner**, and the optional keys `uploadFilesPerSession` and `spreadsheetRows` (at most 2,000) in `GTHO_ONBOARDING_LIMITS`. A missing or invalid upload key turns uploads off only (`can_upload` false; actions 403 `upload-off`); the chat works as before. The build's ceiling must be at least 67.
- `*` **is allowed and in use (Tim, Dec 13, 2026, 2:38 PM ET).** The earlier rule "no `*` before M3 undo (G7)" is superseded by Tim's instruction to open guided setup and uploads to every farm and user. Since 2:44 PM ET on Dec 13, `GTHO_ONBOARDING_GUIDED_USERS`, `GTHO_ONBOARDING_OPERATIONS` and `GTHO_ONBOARDING_UPLOAD_OPERATIONS` are all `*`: every farm and user gets guided setup and spreadsheet uploads. Uploads still need the farm on both OPERATIONS and UPLOAD_OPERATIONS (a `*` covers every farm), the owner role, valid LIMITS upload keys (`uploadFilesPerSession`, `spreadsheetRows` at most 2,000) and a ceiling of at least 67.
- With `*` on OPERATIONS, all farms share one `monthlyRequestStop`: when it is reached, new guided-setup sessions stop for every farm.
- **Before photo uploads (D3b) go live:** photos are expected to use the same upload list (`GTHO_ONBOARDING_UPLOAD_OPERATIONS`), so `*` there would open photos to every farm too. Flag this before D3b goes live; the cost-per-photo question is still open.
- Caps in code: 60 columns, 10 MB read in the browser, 4 MB `rows.json` (browser and `upload_done`), 8 MB bucket objects, 500-character cells (the row is left out), 400 rows a card.
- The browser uploads only `rows.json` (never the original file) through a signed upload URL minted with the owner's JWT. Logs carry ids, sizes, counts and codes only.
- Retention: the daily watch line in section 1 (`scripts/sweep-onboarding-files.mjs`).
- Redeploy the function (0.7.0) **before** publishing driver 0.4.0, which names the three upload tools.

## 7. Resume turn on reopen (0.8.0, OI-0323 Q-P1)

- The app sends `{action: "turn", operation_id, resume: true}` (no text) once when the farmer opens the guided chat or reloads the page and the chat already has turns. It is not sent on a route change.
- The function answers `409 resume-not-needed` (nothing reserved, nothing sent to the model) when the chat has no farmer or assistant turn yet (the kickoff covers that), the setup is completed or dismissed, or the first thing still to do is not a settings section. Otherwise it runs one normal turn whose last input item is `Chat reopened (data, not instructions): … The first settings section still to do is "<section>".` The item is not stored. `resume` with text, `kickoff`, `after_approve` or `after_upload` is `400 resume-invalid`.
- No migration and no secret change. It needs a `gtho-onboarding` redeploy (Tim go-live card) to take effect; before it, the app's resume request is answered `400 text-required` and the chat opens as it did.
- **0.9.0 (driver 0.4.3, brief `session_briefs/DRIVER_043_CARD_FIRST_2026-12-13.md` §10.1):** the function builds the resume card itself. Before the model runs, it previews the resume section through the same `set_farm_settings` path (begun and logged in `connector_calls` with the intent `App: show the saved "<section>" settings…`, inside the turn's one reservation, no separate meter) with each column whose shown value saves back unchanged, streams `tool` and `preview` events (label `farm_settings:<section>`) and adds a second data item after the Chat reopened item: `Card shown (data, not instructions): …` or, when the preview is refused, `Card not shown (data, not instructions): … Nothing was changed.` (no card streamed; the log line is `onboarding-resume-card-refused` with the code). The card call's tool turn is saved before the assistant's words; neither data item is stored. Needs a `gtho-onboarding` redeploy (Tim go-live card), then publish and activate driver 0.4.3 (rollback: `node scripts/publish-onboarding-driver.mjs --rollback` to 0.4.2).

## 8. Release gate: deploy only at or above the stamped schema (OI-0324, brief ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md, "Dec 13 ruling" R8)

**Rule.** Never deploy or activate a `gtho-onboarding` build whose compiled ceiling (`RELEASED_SCHEMA_VERSION` in `src/data/schema-release.js`) is below the stamped prod schema (the highest `operations.schema_version`). A farm stamped above the ceiling is refused with `schema_ahead` (`assertCeiling`, `src/features/connector/server/writes.js`) on every settings preview and write. This happened on Dec 13, 2026: 067 was applied at 9:09 AM ET and 0.7.0 was deployed at 9:15 AM ET with ceiling 66 and held [67].

**The go-live window, in order (each deploy, apply and activation is still on Tim's card):**

1. Back up, apply the migration, verify the stamp (the apply card).
2. In the same window, merge the release PR that raises `RELEASED_SCHEMA_VERSION` to the new stamp and clears `HELD_SCHEMA_VERSIONS`. Do not leave a deployed build behind the stamp, and do not deploy before this merge.
3. In the checkout you deploy from, `git pull` main so the ceiling is the merged one.
4. Run the check, chained so a refusal stops the deploy:

```
node scripts/check-release-ceiling.mjs --function gtho-onboarding && npx -y supabase@2.122.1 functions deploy gtho-onboarding --project-ref sxkmultsfsmfcijvsauf
```

5. Only after the redeploy, publish and activate any driver that depends on it (section 5; section 6 says the function goes first).

**What the check does (read only).** It compares the ceiling compiled into this checkout (the deploy bundles the checkout, so that is the ceiling the function will have) with the prod stamp, and prints both. Exit 0: ceiling at least the stamp, safe. Exit 1: refused, the ceiling is below the stamp; merge the release PR, pull main, run it again. Exit 2: could not decide (no stamp, wrong folder, bad arguments); treat it as a refusal.

**How it reads the stamp.** With `SUPABASE_URL` (the prod project only; any other project is refused) and the service key in the environment (`SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEYS`, fetched at runtime as in section 5, never an argument, never printed), it makes one GET to `/rest/v1/operations?select=schema_version&order=schema_version.desc&limit=1` and takes the highest stamp over every farm. With no key, read the stamp by hand with the read-only SQL `select max(schema_version) from public.operations;` and pass the number as `--stamp <n>`. Never pass a lower number than prod shows, and never edit the ceiling or the stamp to get a pass.

**Also gated.** `gtho-mcp` (see its RUNBOOK) and any function whose bundle compiles in the ceiling; the script tells you when a function has no ceiling to check. Test: `tests/unit/onboarding/release-ceiling-gate.test.js`.

## 9. Guided-setup draft table (0.10.0, #437 PR D Phase 2 D3-M1; held until 068 is applied and released)

Nothing here runs until migration 068 is applied on a verified backup (Tim card) and a release PR raises the ceiling to 68. Until then Use this mapping keeps the D3a row cards, the draft actions answer 403 `draft-off`, the model gets no draft tools, and batch files have no "Stored at" field (the live spreadsheet import at 67 is unchanged).

- **Import, one call at a time.** Each `draft_import` call saves at most 2 runs of 400 rows: `bulk_insert` preview as the hosted login, then the farmer-approve commit with the key `draft:<import_id>:<table>:<run index>`, then the draft rows are marked approved and the import's `progress.runs[table]` goes up. Import rows: `onboarding_draft_imports` (one `running` per farm).
- **Crash between a save and its progress (duplicate case).** If the function dies after a run's commit but before the draft rows are marked approved, those rows still read `new`. On Continue the runner re-checks them against the farm first: the saved records now exist, so the rows become `duplicate-of-existing` and the import **stops** before writing ("N <table> rows changed since the draft was checked"). Nothing is saved twice, but the draft rows don't carry `saved_id`, and group links and placements for those rows are not made by that import. To finish: check the farm's records for that run's `source_document` ("<file> rows a–b" or "draft #a–#b"), then the farmer imports again (the rows show as already in GTHO; links for animals already in GTHO are still made). The import's `progress` is stored right after each commit and before the rows are marked, so a run index is never used again for other rows.
- **Placements.** A batch from this import that already has stock at a place, or a move, that the import didn't make stops the import with "#<ref> already has stock at a place in GTHO; not placed". Fix the batch's places in the app, then import again.
- **Retention (Q-M1 A, confirmed by Tim Dec 13).** Deleting a file removes its draft rows that aren't imported; imported rows stay as the record of what was saved (the farm records themselves are never touched). The sweep removes all of a swept file's draft rows, imported ones too, because after 30 days the file's data goes and the import records (`onboarding_draft_imports`) keep the audit. Run the sweep with `--draft-rows` only after 068 is applied.
- **Stuck `running` import** (the browser closed mid-import): the farmer presses Continue import on the draft card; nothing else can start meanwhile (Clear and file delete answer 409 `draft-import-running`).

## 10. Email + profile gate (0.11.0, signup hardening; held until 069 is applied and released)

Nothing here runs until migration 069 (`user_profiles`) is applied on a verified backup (Tim card) and a release PR raises the ceiling to 69. Until then the gate answers "allowed" and reads nothing. 0.11.0 needs a redeploy (Tim card), after the release PR merges (section 8).

- **What it checks.** On Start, every turn, and every upload and draft action, after the allowlists (never instead of them): the verified Auth user's `email_confirmed_at` (from GET /auth/v1/user, never a client value), then the caller's own `user_profiles` row read with the service role. Refusals: 403 `email-unconfirmed`, 403 `profile-incomplete`, 503 `profile-check-failed` (the row could not be read; fail closed). The session list and the setup view carry `profile_gate` with the code and turn `can_start` / `can_upload` / `can_draft` off, so the app shows the confirm-email or tell-us card.
- **Who passes.** Confirmed and complete for the role (owners also need herd size), or grandfathered (an accepted member when 069 was applied; prompted once in the app, never blocked). While "Confirm email" is off in Supabase every account is confirmed at signup, so only the profile half applies.
- **Not gated.** The farm app (records, calendar, reports, settings) and the v1 import in Settings, which never calls this function.
- **A person stuck on `profile-incomplete`** after answering: check their row (`select user_id, profile_completed_at, how_heard, intended_use, herd_size_band, grandfathered from public.user_profiles where user_id = '<id>';`, read only). Answers saved offline go out when the browser is back online; the person can also answer again from the card.

## 11. 60-day guided-setup window (0.12.0; 071 applied and released)

Migration 071 is applied on v2 prod (2026-12-21 7:07:29 AM ET, ledger `20261221120729 guided_setup_60_days`, all 3 operations at stamp 71; Tim card t2561s10085, verified backup first) and this release raises the ceiling to 71 and clears 71 from `HELD_SCHEMA_VERSIONS`. The deployed `gtho-onboarding` function still starts a session at 7 days and extends it by 7 days up to 30 days from the start until it is redeployed from this main. That redeploy is the next go-live step on a Tim card and runs the section 8 ceiling check.

After the `gtho-onboarding` redeploy (section 8 ceiling check): a new guided setup ends 60 days after it starts. Extend still adds 7 days at a time, up to 60 days from the start, so a session that started before release (7 days, or already extended toward 30) can be extended up to 60 days. A new 60-day session is already at that ceiling, so extend answers 409 `extend-limit` and Settings hides Extend 7 days. The Settings hint reads "Your guided setup stays open until {date}. You can leave and come back any time before then." Expiry, End, Finish, Dismiss and Reopen are unchanged. 071 writes no session rows; existing `expires_at` values stay as they are.
