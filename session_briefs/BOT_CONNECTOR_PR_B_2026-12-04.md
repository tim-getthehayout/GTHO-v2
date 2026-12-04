# #437 PR B — Connect: `gtho-mcp` reads, approve / provisioning, Connected assistants, Q-T3, and the Farm Assistant template

**Date:** 2026-12-04 (America/New_York / ET) | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 (OI-0282) | **Children in this PR:** #554 (P2a), #555 (P2b), #556 (P2c), #562 (P5a), plus the Q-T3 migration
**Status:** **LOCKED by Design** for Build, including Tim locks **t1966s7823** and **t1979s7875** (2026-12-04 7:23 AM ET). No further Tim product card is required to start. **061 apply** needs a Tim card plus a verified backup. Base at writing: `origin/main` (schema **60** released and applied); this lock tip sits on the brief after docs PR #592.
**Does not write:** Design does not write `src/`, `tests/`, or `supabase/`. Build writes those from this brief.

This is the self-contained brief for the batched **Connect** PR (comment [2621](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2621); #441 queue). Where this brief and an older child-issue body differ, **this brief wins**. The tool contract, envelope, error codes, provisioning shape and Disconnect sequence in [BOT_CONNECTOR_060_2026-12-03.md](BOT_CONNECTOR_060_2026-12-03.md) stay in force; this brief does not re-open them.

## 0. What PR B is, in one paragraph

PR B is the first *running* connector: the `gtho-mcp` edge function with read tools, the owner-only claim-first approve / provisioning path that mints a farm-scoped `bot` login, the Connected assistants list with one-click Disconnect, the per-farm “share member names” switch (off by default), and the Design-owned Farm Assistant template and setup guide folded in. It does **not** apply anything on prod, enable the OAuth server, or deploy edge functions to prod (those are #563 after PR C). It does **not** ship write tools, named calc reads, capture review, retention cron, or onboarding (PR C / PR D).

## 1. Already done — do not redo

Comment 2621 put **P1c #553** (apply 060 and release ceiling 60) in the Connect group. That work has already landed, under later rulings and t1928u:

- 060 is applied on v2 prod (2026-12-03 8:37 AM ET, ledger `20261203133734 bot_connector`; backup `gtho-v2-prod-2026-12-03-pre-060`; V1–V9 green; smoke S1–S7 pass).
- Schema-60 release is live (PR #589, `6a73f8b6`): `RELEASED_SCHEMA_VERSION = 60`, `HELD_SCHEMA_VERSIONS = []`, `STAGED_COLUMNS[60] = {}` kept as a proof.
- #582 / OI-0288 is live on the same main tip (`a1b7e89`).

PR B must **not** amend 060, must **not** move `RELEASED` off 60 except by holding **61** for the new file, and must **not** apply 061 in this PR.

## 2. Scope (one PR, one commit per piece)

Per comment 2621: one code PR; each piece is its own commit so review can be piecewise; merge on Design PASS (docs block still required); no Tim merge card.

| Commit (suggested) | Child | What Build (or Design) does |
|---|---|---|
| 1 | #554 P2a | `gtho-mcp` read core: transport, JWT, gate key, one-farm pin, begin/finish capture on every call, tools `context`, `list_tables`, `describe`, `list`, `get`. No writes. |
| 2 | #555 P2b | Approve page + owner-only provisioning edge function, **GO-A′ claim-first** (spike #550, comments 2657 / 2661). |
| 3 | #556 P2c | Connected assistants list + Disconnect (060 §8.3) + retry of unfinished Auth revokes when the list loads. |
| 4 | Q-T3 | Migration **061** (held) + `CREATE OR REPLACE` of `connector_begin_call` + `context` members payload + owner/admin switch in the UI. |
| 5 | #562 P5a | Design-owned docs only, folded into this PR. Build does not write `bots/`. If the files are not on the branch yet, leave a commit slot; Design lands them before PASS. |

Client pieces for 061 (entity field, `STAGED_COLUMNS` / held markers, settings UI) travel with commit 4.

## 3. Locked inputs (do not re-decide)

- **Ts=B, Wr=C, Cp=A, Sf=A, Qp=B, Dl=A, Sg=A′** (cards t1400s5504, t1405s5526) and client-neutral (t1417s5582). See [FARM_CONNECTOR_2026-11-23.md](FARM_CONNECTOR_2026-11-23.md).
- **Q-T1 A** (t1966s7823): the bot cannot edit the farm record (`operations` is read-only).
- **Q-T2 A**: no `assistant_*` tables and no `app_logs` are offered or readable.
- **Q-T3 B**, per-farm, **off by default**: the assistant may see member **names and ids** (no email, no phone) only when the owner (or admin) turns the switch on. Column: `farm_settings.connector_share_member_names boolean NOT NULL DEFAULT false`. No new `operation_members` policy for the bot. Do not put the flag on `operations`. Do not reuse `connector_capture_optins`.
- **Q-T4**: 7-day onboarding sessions, extendable, 30-day database maximum — implemented by the P6a start function in **PR D**. PR B does not change session TTLs.
- **Q-B** (PR A ruling): `public.connector_restore_in_progress()` is **PR C**, not PR B. Read tools must not SELECT `assistant_restore_fences`.
- **Spike #550 GO-A′ (claim-first):** an owner-only edge function mints the bot session; **only the bot session** calls OAuth get/approve; the **owner's session never does**. `authorization_id` is a secret during the unbound window (default TTL 10 minutes) — claim at once. Sign the minted session out after approve. The §4.2 GTHO-issued per-connection token is **not built**.
- **Disconnect:** delete the bot member row **and** Auth-revoke with `ban_duration` (never `banned_until`, it is ignored), plus best-effort global sign-out. Bot auth users are never deleted (060 §8.3).
- **Connector gate:** already on all 93 public tables. `gtho-mcp` sends `x-gtho-connector-key` on every PostgREST and RPC call. Zero gate keys on prod today, so bots fail closed until go-live (#563). Tests use a non-prod or local key.
- **No service role for farm data.** The only privileged paths in PR B are the owner-only provisioning function and the Disconnect / Auth-revoke function, both audited. Capture RPCs stay insert-only as in 060.

## 4. P2a — `gtho-mcp` read core (#554)

**Transport.** Supabase Edge Function `gtho-mcp`, MCP over Streamable HTTP, OAuth protected-resource metadata pointing at the Supabase Auth OAuth server. Every request carries the bot JWT. The function never uses the service role for farm data.

**Every tool call** (060 §10):

1. `connector_begin_call`.
2. If `allowed = false`, return the refusal (still a captured row).
3. Run the tool as the bot under RLS, with the connector gate key.
4. `connector_finish_call`.

**Envelope** on every response: `{farm: {operation_id, operation_name, farms}, connection: {label, kind}, schema_version, connector_version, tool_version, call_id, result | error}`.

**Required argument on every tool:** `intent` (string, 1–500).

**Tools in this PR (only these):**

| Tool | Args (besides `intent`) | Result |
|---|---|---|
| `context` | none | `{farm, connection, onboarding_session, limits: {per_minute: 60, per_day: 5000, bulk_rows: 200, page_rows: 500}, tables: [names the bot may use], schema_version, ceiling}` plus `members` when Q-T3 is on (see §6) |
| `list_tables` | none | `[{table, writable, archivable, has_entity_module}]` |
| `describe` | `table` | Columns from entity `FIELDS` plus plain meanings and units. `schema_version` is hidden on `operations`. |
| `list` | `table`, `filters` (eq/in/gte/lte/is_null on listed columns), `order`, `page_size ≤ 500`, `cursor` | `{rows, next_cursor}` |
| `get` | `table`, `id` | `{row}` or `not_found` |

`insert` / `update` / `archive` / `commit` / `report_gap` / `file_feedback` / named calc reads are **not registered** in PR B. Asking for them is `table_not_allowed` or a comparable “unknown tool” error, not a stub that writes.

**Tables offered:** every table in 060 §2 marked as farm data, plus `operations` as read-only. **Never offered:** `operation_members`, the 11 connector/onboarding tables, `assistant_*`, `app_logs`, `user_preferences`, `release_notes`.

`list_tables.writable` may already mark tables the later write tools will accept (so `context` / `list_tables` stay stable into PR C), but PR B must not implement those writes. `operations` is `writable: false`. `farm_settings` may be listed as writable for PR C, but the Q-T3 column is **not** bot-writable (Design ruling, §6).

**Isolation:** two operations, two bot logins; list/get/`context` never return the other farm's rows; one-farm pin refuses 0 or 2 memberships; a revoked or membership-removed bot fails closed on the next call, even with a still-unexpired access token. Recheck membership per call (already in `connector_caller()`).

**Stamps:** refuse reads that would require a schema above the compiled ceiling only if a read path actually depends on it; the `schema_ahead` commit refusal is PR C. `context` reports `schema_version` and `ceiling`.

**Done when (issue #554, extended):** read tools work against a bot JWT on a **non-prod project or local stack**; isolation tests for `context` / `list` / `get` pass; every call is begin/finish-captured; hidden tables are not listed and are refused.

## 5. P2b / P2c — Approve, provision, Connected assistants, Disconnect (#555, #556)

### 5.1 Approve and provisioning (GO-A′)

Follow 060 §3.4 for the bot login shape and FARM_CONNECTOR §4.6 for the farm-side path, as amended by GO-A′:

1. The farm owner signs in on GTHO's approve page (custom authorization UI) as **themselves**, picks the farm, and approves.
2. A narrow, audited, **owner-only** edge function (accepted **owner of that farm** only; admins, team members, bots, other farms' owners, and signed-out callers are refused) creates, in order: the `connector_connections` id, the Auth user (`bot-<connection_id>@gtho-bot.invalid`, no password, `email_confirm: true`, `app_metadata.gtho_bot = true`, connection and operation ids, `user_metadata.display_name` = label), the `connector_connections` row, the `operation_members` row (`role 'bot'`, `accepted_at = now()`), and a `connector_audit_events` `provision` row.
3. The function **mints a session for the bot**. Only that bot session calls the OAuth get/approve endpoints. The owner's session never does.
4. After approve, the minted bot session is **signed out**.
5. No password or token is shown to the owner, the bot, the chat, the docs, or the logs.

**Label — LOCKED by Tim, card t1979s7875 (2026-12-04 7:23 AM ET):** “Yes, each connection gets an editable label defaulting to Farm Assistant, and a farm can have more than one”. The approve page offers an editable label, default `Farm Assistant`. Multiple Farm Assistant connections on one farm are allowed (one bot login each). Kind is `farm_assistant` in PR B; the onboarding kind is created in PR D.

**Fallback screen:** only if the already-closed spike had been GO-FALLBACK. It was **GO-A′**. Do not build the separate “Connect an assistant” screen.

**Prod Auth settings** (OAuth server on, authorization path, redirect URIs, DCR, gate key, edge deploy, secrets) stay on the **#563 go-live card** after PR C. PR B is developed and tested against a non-prod project or local stack.

### 5.2 Connected assistants and Disconnect

Farm Settings, **owner/admin** (not ordinary members, not bots): a list of that farm's bot logins with kind, label/client, created by, last use, and revoked state. **Disconnect** runs 060 §8.3 in order:

1. Set `revoked_at`, `revoke_reason = 'disconnect'`, `revoked_by`.
2. Delete the bot member row.
3. Auth admin `PUT` with `ban_duration: "876000h"`, then best-effort global sign-out. Never `banned_until`.
4. On success, set `auth_revoked_at = now()`.
5. Write audit rows `disconnect` and `auth_revoked`.

If step 3 fails, leave `auth_revoked_at` null. The same function retries every connection with `revoked_at IS NOT NULL AND auth_revoked_at IS NULL` each time the list loads. The scheduled retry is registered at go-live (#563), not in PR B.

The very next `gtho-mcp` call fails closed (membership rechecked per call). Existing app refusal of bot logins in the GTHO UI (PR A) stays in place.

## 6. Q-T3 — migration 061 and the members payload

**Slot:** the next free migration after 060 is **061**. 058 stays empty. Do not widen 060.

**File (Build writes):** `supabase/migrations/061_connector_share_member_names.sql`, held stamp, 050-style additive column:

```sql
ALTER TABLE public.farm_settings
  ADD COLUMN IF NOT EXISTS connector_share_member_names boolean NOT NULL DEFAULT false;
```

Existing farms stay off without a backfill (the default is enough). Header comment: written only, not applied.

**`CREATE OR REPLACE` `public.connector_begin_call`** (same signature as 060). Keep today's behaviour, and:

- Read `farm_settings.connector_share_member_names` for `v_conn.operation_id` (DEFINER; if no settings row, treat as false).
- When the flag is **true**, the JSON reply adds
  `members: [{user_id, display_name, role}]`
  for **accepted, non-bot** members of that operation, ordered stably (display_name, user_id). **No email, no phone, no other profile fields.**
- When the flag is **false**, **omit** the `members` key (today's shape).
- Still **no** `operation_members` policy for the bot. The bot must not be able to `SELECT` or write that table through PostgREST or the tools.

**Design ruling 2026-12-04 (Build Q1):** the connection is operation-scoped while farm_settings is per farm; the switch counts as on only when every farm_settings row in the operation is on (no rows = off, fail-closed), and the single writer setShareMemberNames sets every row. Test: a two-farm operation with mixed values reads off.

**Design ruling 2026-12-04 (review of #605, implements Tim t1979s7875 “a farm can have more than one”):** held 061 also runs `DROP INDEX IF EXISTS public.connector_connections_farm_assistant_unique` (from 060). Its rollback refuses while any farm has more than one active Farm Assistant, then recreates the index. `provision.js` no longer refuses a second assistant (`farm-assistant-exists` / `errAlreadyConnected` removed); labels stay unique per farm. Tests: two active assistants on one farm (SQL and unit). 061 still needs a Tim card plus a verified backup to apply.

The `context` tool returns that `members` array from the begin_call reply (or omits it). It does not query `operation_members` itself.

**Client / release markers (held, same pattern as 050 / 060):**

- `HELD_SCHEMA_VERSIONS = [61]`.
- `RELEASED_SCHEMA_VERSION` stays **60**.
- `STAGED_COLUMNS[61] = { farm_settings: ['connector_share_member_names'] }` (`farm_settings` is in CP-55/56 backups; this is a real shape change).
- `BACKUP_MIGRATIONS[60]`: 60 → 61 adds the column as `false` when absent.
- Entity `src/entities/farm-setting.js` grows the field; it is sent and shown only once 61 is released (same “hidden until released” pattern as other `farm_settings` columns).
- Do not add connector tables to `BACKUP_TABLES`.

**UI — LOCKED by Tim, card t1979s7875 (2026-12-04 7:23 AM ET):** “Yes, an owner/admin on-off switch for member names, shown in both Connected assistants and Farm Settings”. The switch is labelled so it is obviously about sharing **member names and ids with connected assistants**, default off, on the **Connected assistants** screen and on the Farm Settings card (one write path, like other `farm_settings` toggles). Ordinary team members do not see a control that works. The bot must **never** write this column: PR B has no write tools; PR C must refuse an `update` that touches it (do not wait until then to document the rule).

**Apply / release (not this PR):** after Design PASS and merge, 061 stays held until a **Tim card plus a verified backup**, then apply, then a solo schema-61 release that raises `RELEASED` to 61 and clears the held set — the rel59/rel60 pattern. t1928u waived the Tim card only for 060 and batch 4; it does not cover 061. Orchestrator confirmed this on 2026-12-04. Build does not apply 061.

## 7. P5a — Farm Assistant template and setup guide (#562)

**Owner: GTHO Design.** Build does not write under `bots/`. The files are folded into PR B as their own commit before Design PASS.

Required tree (FARM_CONNECTOR §4.6 / §4.3, issue #562):

- `bots/templates/README.md`
- `bots/templates/gtho-farm-assistant/` — `INSTRUCTIONS.md`, `skills/*.md`, a version + changelog line
- `bots/FARM_SETUP_GUIDE.md` — add the template, add the connector by URL, sign in and approve (bot login created), Connected assistants, disconnect

Rules already locked: templates carry **no credentials and no farm data**; no prod project ref and no prod UUIDs. Instructions tell the assistant to use the tools, always pass `intent`, say the farm name when it reports a save, show every preview and commit only after the farmer's yes (Wr=C), follow the correct row order for move/close, feed check with items, and delivery, use the farm's units, and report anything it cannot do with the gap tool (and file feedback).

**Design default for timing:** v0 includes those write-flow skills so the template is complete at go-live (#563 is after PR C). PR B acceptance must not require calling write tools that are not registered yet. The onboarding template is **PR D** (#568).

If this docs tip lands without the `bots/` files, Design owes that commit on this PR (or a docs follow-up folded before PASS). Absence of `bots/` is not a Build defect.

**As written (2026-12-04, Design):** `bots/templates/README.md`, `bots/templates/gtho-farm-assistant/` (`INSTRUCTIONS.md`, `skills/*.md`, `VERSION` 0.1.0, `CHANGELOG.md`) and `bots/FARM_SETUP_GUIDE.md`, on docs branch `docs/437-p5a-farm-assistant`. The instructions are correct for PR B: read tools only; the save, gap and feedback skills are marked as arriving with PR C, and the assistant never claims a save until `commit` exists and returns `committed`.

## 8. Out of scope (PR C, PR D, go-live)

**PR C** (#557–#561): `insert` / `update` / `archive` / `commit`, confirm tokens, named calc reads, `report_gap` / `file_feedback`, capture reviewer path, retention sweep scheduling, second-farm opt-in, and `connector_restore_in_progress()` (Q-B).

**PR D** (#564–#568): onboarding sessions (including the Q-T4 7-day default), bulk insert, checklist, audit report, undo, onboarding template.

**#563 go-live (Tim card, after PR C):** OAuth server on prod, client registration, gate key, reviewers, edge deploys, secrets, pg_cron / scheduled Auth-revoke retry, verify. 057 and 060 are already applied; 061 should be applied and released before go-live if the switch is to work in prod.

**Also out:** amending 060; creating a prod bot; the §4.2 fallback token; a live Grok Bot connector test (a #563 verify step); a server-side hook for bot password / magic-link (optional, 060 §13); workflow tools (P1b); `connector_restore_in_progress()`.

## 9. Acceptance tests (PR B PASS needs all of these)

Tests may run on a non-prod project, a local stack, or PGlite/harness as Build prefers; Design re-runs what it can. No prod bot and no prod edge deploy.

1. **Read tools:** `context`, `list_tables`, `describe`, `list`, `get` succeed as a bot JWT with the gate key; every call has a `connector_calls` row closed by `finish_call`; the envelope always names the farm; `intent` is required.
2. **Isolation:** bot A cannot list/get/context bot B's farm; 0 or 2 memberships refuse with `one_farm_per_account` (or the 060 equivalent); hidden tables are absent from `list_tables` and refused by `describe` / `list` / `get`.
3. **Q-T1 / Q-T2:** `operations` is listed read-only and cannot be written (no write tool in this PR; also not offered as writable). `assistant_*`, `app_logs`, `operation_members` are not offered.
4. **Q-T3 off (default):** `context` / `begin_call` omit `members`; a direct PostgREST select on `operation_members` as the bot fails; `farm_settings.connector_share_member_names` is false on existing rows and on a newly created settings row.
5. **Q-T3 on:** after an owner/admin toggle, `begin_call` / `context` include `members: [{user_id, display_name, role}]` for accepted non-bot members only; no email or phone in the payload; turning the switch off omits `members` again.
6. **Q-T3 writers:** an ordinary member does not get a working control; a bot cannot change the column (no write tool now; add an explicit refuse test in PR C).
7. **Provisioning owner-only:** owner of farm A succeeds and is audited; admin, team member, bot, owner of farm B, and signed-out callers are refused; the created login is role `bot` on exactly that farm; the owner's session never calls get/approve; the minted bot session is signed out after approve; no secret appears in logs or UI.
8. **Disconnect:** list shows the connection; Disconnect removes the membership, sets `ban_duration` (not `banned_until`), and the next `gtho-mcp` call fails closed even with a previously issued access token. A failed Auth revoke leaves `auth_revoked_at` null and is retried on the next list load.
9. **App UI:** a bot login still cannot open the GTHO app (PR A refusal). Manage members still hides bot rows.
10. **061 held:** `RELEASED` stays 60, `HELD` is `[61]`, `STAGED_COLUMNS[61]` names the new column, ceiling tests are updated, 060 file is unchanged.
11. **No write tools and no go-live settings** are in the PR. P5a files, when present, contain no credentials, no farm data, and no prod project ref or prod UUIDs.

## 10. S1–S8 review criteria

Design will review the PR head against this rubric (same seriousness as #586 / #589 / #590). Build should pre-flight it.

| # | Gate | Pass means |
|---|---|---|
| **S1 Scope** | Only the Connect pieces in §2. | No PR C/D tools, no #563 prod settings, no 060 amend, no 061 apply, no `connector_restore_in_progress()`. |
| **S2 Migration 061** | Held additive file + begin_call replace + release markers. | Default false; no backfill required; 060 SHA unchanged; `STAGED_COLUMNS[61]` and backup migrator are correct; `RELEASED` stays 60. |
| **S3 Security** | Owner-only provision, claim-first, gate key, Disconnect, Q-T1/T2/T3. | No service role for farm data; isolation tests; no new `operation_members` bot policy; `ban_duration` not `banned_until`; no credentials in chat, docs, UI or logs. |
| **S4 Read tools** | 060 §10 contract for the five read tools. | Envelope, intent, begin/finish, hidden tables, operations read-only, limits, membership recheck. |
| **S5 Client / humans** | Approve page, Connected assistants, Q-T3 switch, bot UI refusal. | Owner/admin only for provision, list, Disconnect, and the switch; bot login still cannot open the app. |
| **S6 Tests** | §9 matrix, Design can re-run. | Harness/unit/edge tests are not weakened; counts follow T1 (privileged `count(*)`, not RETURNING) where they touch SQL. |
| **S7 Docs** | Docs block in the PR body; P5a when present. | Brief followed; no prod UUIDs or project ref; `Docs unaffected because` only if a mapped area truly did not change — otherwise update the mapped docs (DOCS_MAP: `supabase/functions/`, this brief, FARM_CONNECTOR / 060 pointers). **INFRA §8 (Design ruling 2026-12-04, Build Q2):** Build is adding a `gtho-mcp` subsection to INFRA §8 (DOCS_MAP's base doc for `supabase/functions/`); the brief link alone does not satisfy S7. |
| **S8 Residual** | Nothing left half-in. | Fallback token not built; onboarding kind not provisioned here; scheduled revoke cron not registered on prod; any leftover listed and assigned to C, D, or #563 — not silently shipped. |

## 11. Open questions — **none remaining for PR B product scope**

The two Design defaults in the 2026-12-04 tip, and the 061 apply-card question, are now locked. Nothing here blocks Build from starting P2a–c and 061.

1. **061 apply card — locked (process).** Apply of 061 needs a **Tim card plus a verified backup**, then a solo schema-61 release. t1928u's no-card waiver covered only 060 and batch 4. Confirmed by Orchestrator 2026-12-04. Build does not apply 061.
2. **Q-T3 UI — LOCKED by Tim, card t1979s7875 (2026-12-04 7:23 AM ET, America/New_York):** “Yes, an owner/admin on-off switch for member names, shown in both Connected assistants and Farm Settings”. See §6.
3. **Approve-page label and multiple assistants — LOCKED by Tim, card t1979s7875 (2026-12-04 7:23 AM ET, America/New_York):** “Yes, each connection gets an editable label defaulting to Farm Assistant, and a farm can have more than one”. See §5.1.

No other Tim product questions are opened. Q-T1–Q-T4, GO-A′, Q-B, the tool contract, and t1979s7875 stay locked.

## 12. Related

- [BOT_CONNECTOR_060_2026-12-03.md](BOT_CONNECTOR_060_2026-12-03.md) — schema, RPCs, tool contract §10, provisioning shape §3.4, Disconnect §8.3, Q-T3 write-up §14, ruling Q-B §16.
- [FARM_CONNECTOR_2026-11-23.md](FARM_CONNECTOR_2026-11-23.md) — outcome, setup path §4.6, acceptance, locked decisions.
- #437 comments [2621](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2621) (batched plan), [2661](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2661) (GO-A′), [2501](https://git.sarnford.com/Homelab/GTHO-v2/issues/437#issuecomment-2501) (superseded order).
- Child issues #554, #555, #556, #562 (in this PR); #553 done; #557–#561 PR C; #563 go-live; #564–#568 PR D; spike #550 closed.
- #441 queue order; Tim cards t1927u, t1928u, t1966s7823, **t1979s7875**, t1400s5504, t1405s5526, t1417s5582.
