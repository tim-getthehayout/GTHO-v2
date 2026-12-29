# MCP "Couldn't do" gaps reach the GTHO team (2026-12-29)

**Status:** LOCKED. Ready for build. Design, Tuesday Dec 29, 2026. This replaces the earlier draft in full.
**Open questions: none.**
**Decision:** Tim, card **t2793s11033**, Tue Dec 29, 2026, 6:01 AM ET (Orchestrator `ask-bweik7`). These answers replace the draft's D1–D4.
- **Q1 A:** "Into that farm's Feedback list, labeled and with repeats merged, plus a daily roundup across farms."
- **Q2 A:** "The full text, like any feedback, and the assistant tells the farmer it's going to the GTHO team."

**Source:** Tim `t2790u` (Dec 29, 5:42 AM ET): "would seem we would want to capture couldnt do pro-actively otherwise there is no purpose to it? It will allow us to improve the MCP based on real user interaction". Tim `t2792u` (6:00 AM ET) pointed out that the team can already read feedback across all operations.
**Inspected:** `/workspace/gtho-test/sha-fdb4e14b8cb1`, main `fdb4e14b8cb1fb1dd4812105d1c3dc4fc9ea9205`. `RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = []`.
**Dropped:** the separate team inbox table (`connector_gap_reports`), the hidden reviewer route and screen for team gaps, any new `connector_reviewers` login, in-app alert emails or webhooks, and redaction of the text shared with the team. Leave the existing Assistant activity reviewer feature untouched.
**Scope:** held migration **080**, two bug fixes shared by `gtho-mcp` and `gtho-onboarding`, a small Feedback rendering change, assistant wording, tests and docs. No change to `src/calcs/`.

## 1. Problem and current behavior

- `report_gap` (`src/features/connector/server/tools.js:190`) records what the assistant could not do. `reportGap` (`src/features/connector/server/writes.js:1879`) calls `connector_log_gap(p_call_id, p_asked, p_asked_redacted, p_reason)`.
- The RPC (`supabase/migrations/060_bot_connector.sql:631-649`) is the current definition; no later migration replaces it. It inserts one `connector_gaps` row. That row is visible only to the farm, in Settings → Connected assistants → Assistant activity (`src/features/connector/activity-data.js`), even though the assistant already tells the farmer it noted the request for the GTHO team.
- **Server-generated gaps use the same RPC.** The named-read `too_large` path (`src/features/connector/server/read-rows.js:76-86`, `logTooLarge`) calls `connector_log_gap` with `asked = 'named read <tool>'` and `reason = 'too_large: <table> has more than <MAX_READ_ROWS> rows on this farm'`. These are the only two writers in `src/`, `supabase/functions/` and the migrations. Both `gtho-mcp` and `gtho-onboarding` bundle this code.
- Look-only connections can call `report_gap` without approval. `file_feedback` needs a can-save connection and the farmer's approval.
- The team can read `submissions` across all operations through its existing service-role or Supabase access. Each farm's members see only their own farm's Feedback.
- Prod read-only check on Dec 29, 2026, around 5:50 AM ET: 0 rows in `connector_gaps`.

## 2. Migration 080 (held)

**File:** `supabase/migrations/080_connector_gaps_to_feedback.sql`. 079 (`079_weight_refresh_runs.sql`) is the latest migration; 080 is free.

Wrap it in `BEGIN; ... COMMIT;`. Header comments, following 079: say what it does, point to `session_briefs/MCP_GAPS_TO_TEAM_2026-12-29.md`, and add `FILE ONLY until Tim's apply card with a verified pre-080 backup.`

080 replaces one existing function and adds one private helper (§2.5). It adds no table, column, foreign key, index or policy. Do not change `connector_gaps`, its constraints, or any RLS policy on `submissions`.

### 2.1 `connector_log_gap`

Use `CREATE OR REPLACE FUNCTION public.connector_log_gap(p_call_id uuid, p_asked text, p_asked_redacted text, p_reason text) RETURNS uuid`, keeping `LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp`.

1. Keep the existing caller check exactly: `v_conn := public.connector_caller()`, then select the `connector_calls` row where `c.id = p_call_id AND c.connection_id = v_conn.id AND c.actor_user_id = auth.uid()`. Raise 42501 if not found.
2. Keep the existing insert into `public.connector_gaps (call_id, operation_id, connection_id, asked, asked_redacted, reason)`. Keep returning the `connector_gaps.id`.
3. Then create or merge the Feedback item for `v_call.operation_id`, with the bot login `v_call.actor_user_id` as submitter.
4. Restate the existing grants: `REVOKE ALL ON FUNCTION public.connector_log_gap(uuid, text, text, text) FROM PUBLIC, anon;` and `GRANT EXECUTE ON FUNCTION public.connector_log_gap(uuid, text, text, text) TO authenticated;`.

Both writes are one transaction. **Do not catch and suppress an error** from the Feedback write: if it fails, the gap insert rolls back and `report_gap` returns an error, so the assistant does not tell the farmer the request was sent. The automatic `too_large` path keeps its existing `catch`: the read still returns `too_large`.

### 2.2 Label and new row

**Label:** use the existing `submissions.area` column, storing the text **Assistant couldn't do**. Keep `submissions.type = 'feedback'`. No new column.

`submissions` (`011_d11_app_infrastructure.sql:26`, extended by `040_assistant_host_artifacts.sql:538`) has no CHECK constraint on `type`, `area`, `category`, `app` or `status`; `type` is plain `text NOT NULL`. So no constraint changes. Leave `feedback_kind` NULL: its CHECK allows only `bug` and `request`, and `file_feedback` leaves it NULL. `area` already renders as text in the Feedback list (`src/features/feedback/index.js:265`). A new `type` would need new type filters and edit controls, because the existing type controls only know Feedback and Support.

`fileFeedback` (`src/features/connector/server/writes.js:1894-1919`) creates its row through `previewInsert` and `SubmissionEntity.create`. Mirror it:

| `public.submissions` column | Value |
|---|---|
| `id` | `gen_random_uuid()` |
| `operation_id` | the gap's `operation_id` |
| `submitter_id` | the gap's calling bot login, `connector_calls.actor_user_id`. The RPC requires this to equal `auth.uid()`, the same login `file_feedback` writes from `db.actorUserId` |
| `app` | `'gthy'` |
| `type` | `'feedback'` |
| `area` | **Assistant couldn't do** |
| `title` | The asked text, whitespace-trimmed. If it is 80 characters or fewer, use it as is; otherwise `left(<asked>, 77) || '...'`, as `file_feedback` does |
| `note` | The full asked text, whitespace-trimmed, then two newlines, then `Reason: `, then the full reason, whitespace-trimmed |
| `first_note` | The full original asked text only, whitespace-trimmed. This is the stable merge key (§2.3). Unlike `file_feedback`, a gap has two separate inputs, and `note` shows both |
| `status` | `'open'` |
| `priority` | `'normal'` |
| `thread` | `'[]'::jsonb` |
| `filed_at`, `created_at`, `updated_at` | The time of this gap |
| All other columns | NULL, as in `SubmissionEntity.create` (`category`, `screen`, `version`, `feedback_kind`, `linked_to`, etc.) |

Store full text. Do not use `asked_redacted` for the Feedback copy, and do not check `connector_capture_optins`. Under Q2, a gap report is full-text feedback, like any other feedback. The farm's optional sharing setting still governs the rest of its assistant activity.

### 2.3 Merging repeats

1. Before looking for a match, take a transaction-level lock for the operation:
   `PERFORM pg_advisory_xact_lock(hashtextextended('connector_gap_feedback:' || p_operation_id::text, 0));`
   This serializes gap copies for one farm, so simultaneous identical gaps cannot create two rows.
2. Find a `public.submissions` row where:
   - `operation_id` is the same operation;
   - `type = 'feedback'` and `area` is **Assistant couldn't do**;
   - `status NOT IN ('closed', 'done')`. The app's statuses are `open`, `planned`, `resolved` and `closed`; `open`, `planned` and `resolved` merge. Never reopen or change an item's status;
   - the normalized `first_note` equals the normalized new asked text. Do not match on `title`, which may be shortened.
3. Normalize by replacing every run of whitespace with one space, trimming, and lowercasing:
   `lower(btrim(regexp_replace(<text>, '[[:space:]]+', ' ', 'g'), ' '))`.
   For the stored title, note and first note, trim leading and trailing whitespace with `regexp_replace(regexp_replace(<text>, '^[[:space:]]+', ''), '[[:space:]]+$', '')`; `btrim` alone removes only ordinary spaces.
4. If more than one row matches, choose the newest: `ORDER BY created_at DESC, id DESC LIMIT 1`. Add `FOR UPDATE`.
5. **Merge:** append one entry to `thread` and set `updated_at` to the time of this gap. Change no other column. Leave the original `submitter_id`, `note`, `first_note` and `title` as they are, even if another assistant on the same farm sent the repeat.
6. **No match:** insert a new row as in §2.2. A repeat after the earlier item was closed, or after the farmer deleted it, starts a new item.

Thread entry, following the documented `[{role, text, ts, author}]` shape (`V2_SCHEMA_DESIGN.md` §11.2):

```json
{
  "role": "assistant",
  "text": "Asked again at 2026-12-29T11:01:00Z. Reason: <full reason>",
  "ts": "2026-12-29T11:01:00Z",
  "author": "<uuid of the bot login that sent this repeat>"
}
```

Write `ts` as UTC with `to_char(<time> AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`. Append with `jsonb` concatenation and preserve existing entries. If `thread` is NULL or JSON null, treat it as an empty array; if it holds any other non-array value, raise an error rather than overwrite it. Do not cap the thread; the existing limit is 60 calls per minute and 5,000 per day per connection (`connector_begin_call`).

Different reasons for the same asked text still merge; each reason is kept in its thread entry. Automatic `too_large` gaps merge the same way: one open item per farm and named-read tool, with each table and reason kept in the thread.

### 2.4 Retention

Keep `connector_gaps` and `connector_retention_sweep` (`060:691`) unchanged. The daily sweep deletes `connector_calls` older than 90 days (with its existing exception for onboarding sessions), which cascades to `connector_gaps`. Add no foreign key or reference from `submissions` to `connector_gaps` or `connector_calls`. Feedback copies remain like any other feedback: they are included in normal sync and backups, and the farm can edit, close or delete them. There is no 12-month deletion.

### 2.5 Shared helper and backfill

Put the insert-or-merge logic in `connector_private.connector_gap_to_feedback(p_operation_id uuid, p_submitter_id uuid, p_asked text, p_reason text, p_at timestamptz) RETURNS void`, `SECURITY DEFINER`, `SET search_path = public, pg_temp`. Revoke all on it from PUBLIC, anon and authenticated. The existing `connector_private` schema (`060`) is not accessible to those roles. `connector_log_gap` calls this helper.

Backfill any existing gaps **only on the first application** of 080, in `created_at, id` order, using each gap's own `created_at`. Get the submitter from `connector_calls.actor_user_id` for that gap's `call_id`, falling back to `connector_connections.bot_user_id` for its `connection_id`. Use a `DO` block to detect the first application: mark the replaced function at the end with `COMMENT ON FUNCTION public.connector_log_gap(uuid, text, text, text) IS '080: copies gaps to Feedback';`, and skip the backfill if that comment was already present when this run began. Order: acquire `LOCK TABLE public.connector_gaps IN SHARE ROW EXCLUSIVE MODE`, create the helper, run a `DO` block that backfills only if the function does not yet have that comment, replace `connector_log_gap`, then set the comment. Re-running 080 must not duplicate Feedback.

### 2.6 Access

- The operation always comes from the verified call. The RPC still has no operation or submitter argument.
- The SECURITY DEFINER write lets look-only and onboarding assistants record gaps, as they do today. This is only the automatic Feedback copy created inside this RPC. Do not grant bots any new direct permission, and do not change the `connector_gate`, `connector_look_only_*` or `connector_onboarding_live` policies.
- Existing `submissions` policies remain: members of the operation read, update and delete its rows (`018_granular_rls_policies.sql`; insert in `057_insert_rls_anon_revoke.sql:220`). A farm's members already see that farm's gaps in Assistant activity, so seeing them in the same farm's Feedback adds no new audience within the farm.

### 2.7 Held state, stamp and rollback

- In PR A, `src/data/schema-release.js`: keep `RELEASED_SCHEMA_VERSION = 79`, set `HELD_SCHEMA_VERSIONS = [80]`, add `export const GAP_FEEDBACK_SCHEMA_VERSION = 80;` and `export function isGapFeedbackReleased(ceiling = RELEASED_SCHEMA_VERSION, held = HELD_SCHEMA_VERSIONS)`, returning `Number.isInteger(ceiling) && ceiling >= 80 && !held.includes(80)`, like `isWeightRefreshRunsReleased`.
- Add `80: {}` to `STAGED_COLUMNS`, the empty proof used by the function-only migrations 072–074. `serverHasStagedColumns` (`src/data/backup-import.js:259`) refuses a version with no entry. Add nothing to `STAGED_TABLES`. Keep the empty proof after release. Update the file's header comments.
- Add `BACKUP_MIGRATIONS` entry 79 → 80 in `src/data/backup-migrations.js`, marked held: `79: (b) => { b.schema_version = 80; for (const op of b.tables?.operations || []) op.schema_version = 80; return b; }`.
- End the migration with `UPDATE public.operations SET schema_version = 80 WHERE schema_version < 80;` before `COMMIT;`.
- No new table or FK, so AGENTS.md rule 6(c) and 6(d) add no work. Leave `CATALOG_SCHEMA_VERSION`, `src/entities/submission.js` and the sync registry unchanged.
- Rollback: `tests/sql/080-connector-gaps-to-feedback-rollback.sql`. Restore the exact 060 body of `connector_log_gap`, remove the 080 comment, drop the private helper, and set operations at 80 back to 79. Keep existing Feedback copies; they are ordinary farm feedback. Applying a rollback to prod is itself a go-live action and needs a Tim card; restore the previous function deployments and release state with it.

## 3. Bug fixes in `reportGap`

Both are in `src/features/connector/server/writes.js`.

1. **Redaction.** Compute `p_asked_redacted: redactIntent(asked, { reason })` instead of `redactIntent(asked, { asked, reason })`. Previously `redactIntent` (`src/features/connector/server/redact.js`) replaced every supplied argument value, including `asked` itself, so the result was always `[name]`. Compute redaction from the original inputs before truncating, so a value that crosses the cut is still replaced. `redactIntent` already limits its result to 500 characters.
2. **Length: truncate on the server.** Keep the tool schema in `tools.js` at 1–2,000 characters for each of `asked` and `reason`, and keep the existing validation in `reportGap` (required, non-blank, and more than 2,000 characters still throws `too_large`). After validation, if either value is longer than 1,000 characters, pass only its first 1,000 characters to the RPC, with no added ellipsis. If the 1,000th UTF-16 unit is the first half of a surrogate pair, keep 999 units so the character is not split. Pass values of 1,000 or fewer unchanged. The database caps these columns at 1,000 (`060:220-223`). Rewrite nothing else in `read-rows.js` except the disclosure in §5.3.

No rewrite of old `asked_redacted` values is required; none existed on Dec 29.

## 4. App UI

`src/features/feedback/index.js`. Make only these small changes:

1. **Label.** Line 265 already renders `AREA[sub.area] || sub.area` as text. Add the `"Assistant couldn't do"` entry (with the same text as its value) to the `AREA` map (lines 25–29), using correct quoting. This also adds the label to the area filter. More importantly, the edit sheet's area select (lines 417–420) is built from `AREA`; without this entry, opening a gap item and saving any edit would set its area to null, losing the label and breaking merging.
2. **Empty category.** Line 253 renders `?` when `category` is null. For a row whose area is **Assistant couldn't do** and whose category is null, omit that `?` badge, in `renderRows` and in the confirmation banner (lines 77–80), and show the text **Assistant couldn't do** once. In the confirmation banner, which does not currently show the area, add that text. Other rows are unchanged.
3. **Repeat notes.** The Feedback screen does not currently display `thread`, so without this change the farmer would see only the first occurrence. For gap rows only, show each thread entry under the note as plain text, oldest first: `Asked again (<formatShortDate(entry.ts)>). Reason: <reason>`. Get the reason by removing the stored prefix `Asked again at <entry.ts>. Reason: `; if an entry has another form, show its `text` unchanged. Skip entries with no text. Add `white-space: pre-line` to the note of gap rows only, so the request and reason appear on separate lines.
4. **Reopening.** When a farmer chooses that a resolved gap item is still broken, `reopenIssue` (lines 101–114) creates a regression row without `title` or `first_note`. For gap rows only, copy `title` and `first_note` to the regression row so later repeats merge into it.
5. **Badge.** `getFeedbackBadgeCount` (lines 39–41) already counts every submission with status `open` or `resolved`. Do not change it. A new gap item adds one; a repeat adds nothing.

Render all text through `el()`, never `innerHTML`. The label is text, so it does not depend on color. New user-facing strings go in `src/i18n/locales/en.json` under `feedback` and use `t()`. These UI changes only affect rows carrying the new label, so they are harmless before 080 is applied. No other UI changes.

## 5. Assistant wording

Farmer-facing sentence, used everywhere:

> I've sent your full request and the reason I couldn't do it to the GTHO team. It's also in your farm's Feedback list, labeled "Assistant couldn't do".

Use the same sentence when the request was merged into an existing item.

### 5.1 Templates (PR B, §6)

These static files cannot be switched by the schema gate, so change them in the release PR. Design authorizes Build to apply this exact wording.

1. `bots/templates/gtho-farm-assistant/skills/gaps-and-feedback.md:9`: replace `Tell the farmer you've noted it for the GTHO team.` with the **report instruction** below.
2. `bots/templates/gtho-onboarding/skills/09-gaps-feedback-and-topic.md:9`: replace `Then tell the farmer you've noted it for the GTHO team. It changes nothing on the farm and needs no Approve.` with the **report instruction**, followed by: `It adds the report to the farm's Feedback list, changes no other farm record, and needs no Approve.`

Report instruction:

> After the call succeeds, tell the farmer: “I've sent your full request and the reason I couldn't do it to the GTHO team. It's also in your farm's Feedback list, labeled "Assistant couldn't do"." If the call fails, don't say the request was sent. Never put passwords, keys or other people's contact details in a gap report.

Also add this sentence at the end of each of those two report steps, as the same numbered item:

> If a read fails with too_large and the error includes tell_farmer, tell the farmer what it says.

3. `bots/templates/gtho-farm-assistant/INSTRUCTIONS.md:57`: after the sentence ending `(what was asked, why you couldn't).`, insert: `The full request and the reason go to the GTHO team and also appear in the farm's Feedback list; tell the farmer so, as skill **gaps-and-feedback** says.`
4. `bots/templates/gtho-onboarding/INSTRUCTIONS.md:36`: replace the clause `records something you could not do (nothing on the farm changes).` with `sends the full request and the reason you could not do it to the GTHO team and adds it to the farm's Feedback list; tell the farmer so. It changes no other farm record.`
5. `bots/templates/gtho-onboarding/skills/01-guided-setup-arc.md:84`: replace `offer to note it for the GTHO team with` by `offer to send the full request to the GTHO team and the farm's Feedback list with`, keeping the tool name that follows. The other onboarding skills that only offer `report_gap` (02, 05, 07 and 10) need no change, because skill 09 governs what to say afterward.
6. Following `bots/templates/README.md`, bump `bots/templates/gtho-farm-assistant/VERSION` from `0.1.3` to `0.1.4` and `bots/templates/gtho-onboarding/VERSION` from `0.6.0` to `0.6.1`. Add a dated line to each `CHANGELOG.md` in that file's existing order (farm assistant: newest first; onboarding: at the end). Update tests that pin these versions.

Do not add any new backticked names to the onboarding templates; its tests require backticked tool names to match the registered tools.

### 5.2 Server wording (PR A, behind `isGapFeedbackReleased`)

While 80 is held, keep every current server string. When released, use:

- `src/features/connector/server/tools.js:191`, `report_gap` description (also used by `ONBOARDING_TOOL_DEFS`):
  > Tell GTHO about something you cannot do yet. The full asked text and reason go to the GTHO team and are added to the farm's Feedback list, labeled "Assistant couldn't do"; repeated requests are merged. No other farm record is changed and no confirm token is issued. After it succeeds, tell the farmer that their full request went to the GTHO team and is also in their farm's Feedback list. Use this on look-only connections, or when file_feedback is refused.
- `src/features/connector/server/assistant-guide.js:43`: keep the text through `why it cannot be done.`, then replace `report_gap saves at once and changes nothing on the farm. Keep asked and reason under 1,000 characters each.` with:
  > report_gap saves at once: the full asked text and reason go to the GTHO team and are added to the farm's Feedback list, labeled "Assistant couldn't do". It changes no other farm record. After it succeeds, tell the farmer that their full request went to the GTHO team and is also in their farm's Feedback list. Keep asked and reason under 1,000 characters each.

When released, set `FARM_ASSISTANT_GUIDE_VERSION` to `'3'` and the heading to `(version 3)`; while held, keep version 2. The guide must stay within the 9,000-character limit in `tests/unit/oi-0354-assistant-link-guide.test.js` (currently 6,125). Keep `TOOL_VERSION` at `'16'`, as the 079 release did.

### 5.3 Disclosure in the tool result (PR A, behind `isGapFeedbackReleased`)

Farms' existing external assistants are updated by hand, and guided-setup sessions stay pinned to the prompt version they started with. The tool result therefore carries the disclosure to every assistant.

- When released and the RPC succeeds, `reportGap` returns `gap_id` as today plus `tell_farmer`, whose value is `Tell the farmer: ` followed by the farmer-facing sentence at the start of §5.
- Automatic `too_large` gaps need the same disclosure. Change `logTooLarge` in `read-rows.js` to return true only when the RPC succeeded. When released and it returned true, pass `tell_farmer` in the extra fields of that `too_large` `ToolError`; `src/features/connector/server/tools.js` already forwards `err.extra`. Its value is `Tell the farmer: ` followed by:
  > I've sent a note about this to the GTHO team, with the full details. It's also in your farm's Feedback list, labeled "Assistant couldn't do".
  
  If logging failed, add no disclosure.
- While held, return exactly the current results and errors.

### 5.4 Bundles

- **Regenerate the onboarding prompt bundle** in PR B: `node scripts/bundle-onboarding-prompt.mjs`, which writes `src/features/onboarding/server/prompt-bundle.js`. Never edit that file by hand. Then run `node scripts/bundle-onboarding-prompt.mjs --check`.
- The cards bundle (`scripts/bundle-onboarding-cards.mjs` → `src/features/onboarding/client/card-templates.js`) does not include these files and should not change. Run its `--check` as well. Both checks pass on `fdb4e14b`.
- Go-live must also publish and activate onboarding driver **0.6.1**, because `gtho-onboarding` loads its prompt from the private bucket `gtho-onboarding-driver`, and redeploying alone does not replace the active driver.

## 6. Release and go-live

Follow 079: commit `00917077` added held migration 079 with `HELD_SCHEMA_VERSIONS = [79]` while the ceiling stayed 78; commit `eb7fa0e8` released 79 after it was applied to prod, raising the ceiling and clearing the held set.

### PR A: held migration and gated code
- Migration 080 as a file only. `RELEASED_SCHEMA_VERSION = 79`, `HELD_SCHEMA_VERSIONS = [80]`.
- The two bug fixes, the small Feedback UI change, and the gated server disclosure.
- Tests, docs for the held state, and this brief copied to `session_briefs/MCP_GAPS_TO_TEAM_2026-12-29.md`.
- No What's new line in PR A.

**Is `reportGap` gated?** The two bug fixes **do not need a gate** and are not gated. The RPC signature, arguments and return value are unchanged. The new server code works against both the old 060 function and 080, so it ships in PR A. The old deployed edge functions also keep working after 080 is applied: their existing calls start creating Feedback copies immediately. **Only the new disclosure wording and the `tell_farmer` result are gated**, because before 080 the full text does not reach Feedback.

### PR B: release
- After 080 is applied and verified: set `RELEASED_SCHEMA_VERSION = 80` and `HELD_SCHEMA_VERSIONS = []`, as in `eb7fa0e8`.
- Apply the template changes in §5.1 and regenerate the onboarding bundle.
- Update `scripts/demo-clone.mjs` `TARGET_SCHEMA_VERSION` to 80, the schema and backup comments with the apply ledger, version-pin tests, and docs. Add the What's new line.

### Go-live (one Tim card)
Bring this card to Orchestrator when PR A has merged. Nothing below happens without Tim's yes on that card.
1. Take and verify a backup, named `gtho-v2-prod-<date>-pre-080`. Record the backup id.
2. Apply `080_connector_gaps_to_feedback.sql`. Verify the ledger, `operations.schema_version = 80` on every operation, and the function definitions and grants. Feedback copying starts at this moment, including for calls from the previously deployed functions, so complete steps 3–5 in the same window.
3. Merge PR B after Design's PASS.
4. After the `RELEASED_SCHEMA_VERSION` bump, run `node scripts/check-release-ceiling.mjs --function <name>` chained with each deploy, and redeploy:
   - `gtho-mcp` with `--no-verify-jwt`;
   - `gtho-onboarding` with `verify_jwt: true` (keep `supabase/config.toml` as it is);
   - every other edge function that checks `RELEASED_SCHEMA_VERSION`: currently also `gtho-assistant`, `gtho-assistant-apply`, `gtho-assistant-audio` and `gtho-assistant-transcribe`. Keep each one's existing JWT setting.
5. Dry-run `node scripts/publish-onboarding-driver.mjs`, then publish and activate `0.6.1` with the same card id, and verify. Include this publish in the go-live card. Orchestrator re-shares the farm assistant template 0.1.4 and arranges updates for existing bots.
6. Verify the deployment with read-only checks. Send Orchestrator the backup id and ledger.

## 7. Daily cross-farm roundup (out of scope for Build)

Not app code. GTHO Design runs a scheduled read-only query over prod `submissions` and `connector_gaps` across all farms and sends the roundup to Orchestrator with priority false, unless something needs action. Tim's own farm (operation `ef11ee62`) is an edge case because its feedback comes from his developer testing (Tim `t2794u`); show its entries separately as developer testing. This affects only the roundup, not app behavior.

## 8. Tests

Use synthetic farms, people and addresses only, with `@example.com` for any email.

### 8.1 SQL
Add `tests/sql/run-connector-gaps-feedback-080.mjs`, a disposable PGlite harness modeled on `tests/sql/run-connector-writes-064.mjs` (real migrations, synthetic farms, members and bots, connector gate key).
- **Insert:** one `report_gap` call creates one `connector_gaps` row and one labeled `submissions` row with every value in §2.2, full text and the bot login as submitter. The RPC returns the gap id.
- **Merge:** the same request with different case and whitespace creates a second gap row but no second submission; it appends one thread entry with the timestamp and reason and advances `updated_at`. Cover `open`, `planned` and `resolved`. Two different long requests with the same first 80 characters create two items.
- **Closed:** a repeat after `closed` creates a new item and leaves the closed one unchanged; same for `done`. A further repeat merges into the new item.
- **Different operation:** the same request from another farm creates its own item and does not change the first farm's item.
- **Call paths:** a look-only assistant and an onboarding assistant both create Feedback; a call stored under a named-read tool with the automatic `too_large` values creates and merges Feedback.
- **Caller check:** using another assistant's call id is refused with 42501 and writes nothing.
- **RLS:** a human member of farm A sees farm A's item; a human member of farm B sees only farm B's item; neither can update the other's item; anon is refused or sees nothing. An ordinary feedback row with the same text is never merged.
- **Atomicity:** if the Feedback write fails, neither row remains.
- **Retention:** running `connector_retention_sweep` on calls older than 90 days deletes the gaps and leaves the Feedback items.
- **Backfill and rollback:** existing gaps are copied on first apply; re-applying 080 does not duplicate them; rollback restores the old function and keeps Feedback; the stamp is 80.

### 8.2 Unit and UI
- `tests/unit/connector/capture.test.js`: change the assertion that currently expects `p_asked_redacted` to be `[name]`. Expect `Can you email Pat at ###-####?`. Add a case where `reason` appears inside `asked` and is replaced by `[name]`.
- Length: `asked` and `reason` of 1,000 characters pass unchanged; 1,001 and 1,500 characters are sent as their first 1,000 and succeed; a surrogate pair across the cut is not split; 2,001 characters still throws `too_large`.
- Held and released states: while held, the tool result, tool description, guide and `too_large` error stay as today, while the two bug fixes apply. When released, each carries the disclosure. A failed automatic log adds no disclosure. Extend `tests/unit/connector/named-reads.test.js` for the automatic path.
- Add `tests/unit/connector-gaps-feedback-080-held.test.js`, modeled on `tests/unit/weight-refresh-runs-079-held.test.js`, and update existing tests that pin the latest migration or release version.
- Feedback UI: a gap item shows the text **Assistant couldn't do** without a `?` badge; its repeat notes show; saving it from the edit sheet keeps the label; reopening it keeps the merge key; the badge counts a new gap item once and does not increase for a repeat.
- Capture one desktop Playwright screenshot of the Feedback list with a gap item and a repeat, for Design review.

### 8.3 Bot wording
- Add assertions to `tests/unit/oi-0354-assistant-link-guide.test.js` for the guide and tool description in both states.
- Add assertions to `tests/unit/onboarding/turn-parts.test.js` (onboarding bundle) and `tests/unit/connector/oi-0359-preview-before-commit.test.js` (farm assistant template) that the released templates contain the farmer-facing sentence and that the old phrase `noted it for the GTHO team` is gone.
- Run both bundle `--check` commands.
- Full suite on the box per the usual GTHO test process.

## 9. Docs

- `V2_INFRASTRUCTURE.md` §8.5: describe where gaps go, merging, full text and disclosure, and retention. Mark it held in PR A and released in PR B. In line 668, replace `Retention cron registration waits for #563.` with: `The retention cron is live: pg_cron job connector-retention runs connector_retention_sweep() daily at 03:17 UTC, deleting calls and their gaps after 90 days; Feedback copies of gaps remain.`
- `V2_SCHEMA_DESIGN.md`: §11.2 `submissions` (the new area value, `first_note` and thread entries for these rows) and Domain 14 (migration 080 changes `connector_log_gap`).
- `PROJECT_CHANGELOG.md` and `PROJECT_STATUS.md`: PR A records 080 as held and not applied; PR B records it as released.
- **What's new:** farmer-visible, so PR B adds this line to `src/data/release-notes.js`, on the ship-date entry or as a new entry at the top: `When your assistant can't do something you asked, your full request goes to the GTHO team and also appears in Feedback, labeled "Assistant couldn't do".`
- Each PR body: `## Docs` followed by `session_briefs/MCP_GAPS_TO_TEAM_2026-12-29.md`.

**Open questions: none.**
