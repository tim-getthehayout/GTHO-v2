# #437 PR D — White-glove onboarding: an in-app GTHO assistant that replaces new-user setup (sessions, guided settings, draft and one clean import, audit, undo)

**Date:** 2026-12-06 (America/New_York / ET), revised ~4:30 PM ET, **LOCKED** 7:45 PM ET, S0 rulings ~8:10 PM ET | **Owner:** GTHO Design | **For:** GTHO Build
**Parent:** #437 (OI-0282) | **Children:** #564 (sessions), #565 (bulk save and checklist), #566 (audit), #567 (undo), #568 (prompt and skills). Becomes a **series of PRs** (§2), not one PR with five commits (the Tim t1927u batched plan no longer fits the scope).
**Status:** **LOCKED.** Tim locked this brief at 7:45 PM ET on 2026-12-06 (**t2068u**, answering card **t2067s8250**). Items 1 to 11 (Q-E1 to Q-E11) take every ★ rec, and so do the stated defaults in §9 (owner-only guided chat, allowlisted farms first, opening to all farms on a later card). His 3:52 PM picks for Q-D3 to Q-D11 hold. One change: the bulk-save limit (Q-D4 B) is **1 to 400 rows per call**, not 1 to 200 (§3.6). Base tip `2d70b6b0` plus this 400-row change. The brief stays **LOCKED**. S0 spike findings and Design rulings are in §12 (2026-12-06 ~8:10 PM ET): pinning holds; mint uses one internal OAuth client (Option 1); file-only migration **065** covers the 400-row and 1 MiB `bulk_insert` caps, `source_document` tagging, the session expiry check, and transcript `session_id` / owner-only access. Build may start D1 under those rulings. D1a rulings (Build's nine questions on PR #668) are in §13 (2026-12-06 ~9:05 PM ET). D1b-1 rulings (Build's questions on the function and server half at `392bf5bf`) are in §14 (2026-12-06 ~10:05 PM ET). D1b-2 rulings (limits, loop, streaming, transcript, settings save, prompt) are in §15 (2026-12-07 ~12:04 AM ET); Tim answered its two questions at 10:18 AM ET on 2026-12-07 (card t2078s8298): Q-F1 B, a monthly stop of 4,500 onboarding requests; Q-F2 A, a $50 monthly spend limit on the onboarding xAI key. The 2026-12-07 go-live facts (065 applied, G2 set, the schema-65 hold, the G3/G4 order, guided-owner, and the daily watcher) are also in §15. D1b-2 slice 2 rulings (build stamp, section ids, tool-result replay, device pull, small choices) are in §16. 065 is applied and the G2 secrets are set. Still gated on a Tim card: each remaining migration apply (M1, M2, M3; yes plus a verified backup), the G3/G4 deploy and allowlist (#683 stays unmerged until that card), and opening to all farms (§7).
**Guided setup polish, greeting and driver (2026-12-10 ~11:05 AM ET, §18):** Tim's Dec 10 test-run direction (t2112u, t2118u, t2119u, t2121u, t2123u, card t2124s8505) recorded. **PR A** (client only, no redeploy): composer fixes, Finish setup demoted below the composer, Start moved to the top of Settings → Guided setup when `not_started`, label "Skip, none to add". **PR B** (needs a `gtho-onboarding` redeploy, Tim go-live card): the assistant speaks first, prompt **v0.2.0**, function `0.4.0`. **PR C** (later, second redeploy card): run-time driver from private Supabase Storage, [`GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md`](GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md). Learning loop: **OI-0303**, not built. **Answered 2026-12-10 11:08 AM ET (card t2129s8526, via Orchestrator):** Q-G1 A, the §18.7 wording is applied verbatim to the §17.4 short notice, the §17.4 longer paragraph and Terms draft §3 and §4 (§17.4 marked amended, previous text kept); Q-R1 A, a rollback to the previous approved version needs no card, Tim is told right away (§18.5, §18.9). No Tim card is open from §18. No locked decision changes; no auto-launch for an existing farm (confirmed, t2119u).
**Does not write:** Design does not write `src/`, `tests/` or `supabase/`. Build writes those from the locked brief. Design owns the prompt and skills text under `bots/templates/gtho-onboarding/` (§3.9).
**Base at writing:** Forgejo `origin/main` `3f38c2cf` (this branch carries a merge of it). Live stamp `b2026-12-06.1836-3f38c2c`. Prod stamp 64, `RELEASED_SCHEMA_VERSION = 64`. The connector redeploy (Tim card t2057s8212) is still waiting on a fresh Supabase token. The #563 "Can save" test has not run.
**Migration:** Phase 1a needs **065** (file only; S0 rulings, §12). Phase 1b needs one (the draft table, M1), Phase 2 needs one (document storage, M2) and Phase 3 needs one (undo, M3, already accepted as Q-D10 A). Each apply needs Tim's separate yes and a verified backup (§7).

## 0. One paragraph

New farmers do not set GTHO up through a form. They meet a **GTHO onboarding assistant inside the app**: a "white glove" guide that runs on the Grok API from a GTHO-owned Supabase edge function, outside the Grok Bot platform, with one shared prompt and one shared model for every farm and a hard wall around each farm's data and conversation. It takes the place of today's four-step setup wizard for every signup. It walks the farmer through the farm's settings, asks how they want each one, and takes the farm's data in whatever form the farmer has it (typed, pasted, later spreadsheets and photos of herd or hay records). It builds a **draft** with the farmer, fixes it with them as many times as needed, and only then does **one final, clean import**. Every save is tagged to the session and source, an audit report follows, Tim signs it off, and a session can be undone. Tim's rule stands: "Save in to GThO out but we will audit it after having done so in order to iterate the process and improve it before they use it" (t1397u). Tim iterates on his own farm and a second test farm before any outside farm sees it (L4).

## A. Tim's direction, in order (exact words)

1. **t2062s8229, 3:52 PM.** "All of designs picks but the bot should also walk the user through all the settings as well and ask how they would like things setup. How will the bot be exposed to the user? Grok API in teh back that is owned by GTHO directly?" → Q-D1 to Q-D12 take every ★ rec (Q-D12 A: Build starts once locked; the migration stays unapplied until the go-live gate). Settings walkthrough added (§3.4).
2. **t2064u, 3:53 PM.** "How do users from different operations get access to teh same bot without overlap? This is for new users no me to run" → answered in §B.
3. **t2065u, 3:54 PM.** "yeah this probably needs to be an internal GTHO bot that is accesible to all and runs outside of teh grok bot infrastrucrue and uses the API so that we can use teh same AI and training across any new users without risk of data or context confusion" → **supersedes Q-D1 A.** Architecture in §3.2.
4. **t2066u, 3:57 PM.** "this onboarding bot will universally take teh place of the setup steps that launch when a new user signs up. A "white glove" type experience. I would also like it to be able to take the data in a flexible manner and iterate the output with the user before importing. For example scanning documents that have animals or hay records on them. Really walk the user through teh process and get things in place to work up to teh final clean import" → entry replaces the wizard (§3.1), draft and one clean import (§3.5), documents and photos (Phase 2).

5. **t2068u, 7:45 PM, answering card t2067s8250.** "A but maybe bump the number of records allowable to 400 as some farms would have that many head. Particularly dairy" → items 1 to 11 (Q-E1 to Q-E11) take every ★ rec, and so do the stated defaults (§9). His 3:52 PM picks for Q-D3 to Q-D11 still hold. One change: the bulk-save limit (Q-D4 B) is 1 to 400 rows per call, not 1 to 200 (§3.6).


## B. Plain-words answers

**B1. Why one shared Grok Bot account risked overlap (Tim's 3:53 PM question).** A Grok Bot's memory, chat history, uploaded files and skills belong to the bot (the account), not to a farm. GTHO's database walls (one login pinned to one farm) only control what GTHO hands back through the connector; they say nothing about what the bot itself remembers or which chat a person sees. So a single GTHO-owned bot used by many strangers could carry one farm's documents or facts into another farm's chat. What we do **not** know, and must not assume: whether Grok Bot gives every person who talks to a shared bot a fully private chat with no shared memory, how a person outside the account would even get that chat, and whether one bot can hold several farms' connector logins and always use the right one. Nothing in the repo says. To verify, ask Grok Bot's documentation or support those three questions in writing, or run a throwaway two-person test (person A tells the bot a made-up fact and uploads a made-up file; person B, signed in separately, asks about both). Because the answer decides whether strangers' farm records can mix, the in-app design does not depend on it.

**B2. How the farmer reaches the assistant, and a correction of the earlier relay.** The earlier relay said the onboarding bot is "a Grok Bot on a dedicated GTHO-owned Grok Bot account, reached through the GTHO connector, and not a Grok API wired into the app". That was true of the *connector* path in the first draft of this brief and of how the Farm Assistant works today, but it left out that **GTHO already runs an in-app assistant on the xAI API**: edge functions `gtho-assistant`, `-apply`, `-audio`, `-transcribe`, a GTHO-held `XAI_API_KEY`, a per-farm allowlist (`GTHO_ASSISTANT_OPERATIONS`) and per-farm billing caps (V2_INFRASTRUCTURE §8.3). So "Grok API in the back, owned by GTHO" is a real option and is now the design. The farmer opens it inside GTHO: right after sign-up, then any time from Settings → Guided setup.

**B3. How the in-app design keeps farms apart.** Each chat message is a separate call to a GTHO server function. The function checks the signed-in user, finds which farm that user is an accepted member of, and builds the model's prompt fresh from the shared instructions plus **that farm's own** records and conversation. The model can only act through tools that are already tied to that one farm (a per-session login the database pins to a single farm), and it is never given a farm id to choose. Nothing is remembered between farms because GTHO sends the whole context every time and keeps no memory on the AI side. The same prompt, skills and model serve every farm, so improvements from Tim's audits help everyone (§3.9).

**B4. Orchestrator's four questions.** (1) Private chat for an outside farmer: in-app, it is the farmer's own signed-in chat in the GTHO app; no Grok Bot account is involved. (2) Memory, transcripts, skills: memory is none (stateless calls), transcripts are stored per farm under the database's farm-level access rules (Q-E9), skills are one shared GTHO-owned text. (3) Many farms on one bot: not applicable; each session has its own farm-pinned login. (4) Q-D1: **A is superseded**; C (each farm's own Grok Bot account) stays possible only for the separate connector path (Q-E11).

## 1. What exists now (checked on `3f38c2cf`)

### 1.1 The current new-user setup flow (what the new flow replaces)

`src/main.js` calls `needsOnboarding()` (true when the user's local `operations` list is empty) and then `renderOnboarding()` (`src/features/onboarding/index.js`, 496 lines; `held-sync.js`; `seed-data.js`). Four screens, no AI:

| Step | Asks | Creates or sets |
|---|---|---|
| 1 | Operation name, time zone (text, defaults to `UTC`), unit system (imperial or metric) | Held in memory until step 4 |
| 2 | Farm name, farm area (optional) | Held in memory |
| 3 | Species (beef cattle, dairy cattle, sheep, goat; at least one) | Held in memory |
| 4 | Confirm | `executeOnboarding(data)`, below |

`executeOnboarding` (#388), in order: (1) `operations` row, awaited and queue-confirmed; (2) owner `operation_members` row (`role = owner`, accepted now), awaited; (3) `farms` row (name, area); (4) `farm_settings` row with column defaults (and `include_archived_locations_in_metrics = true` once schema 50 is released); (5) `user_preferences` row; (6) **seeded `animal_classes`** per chosen species with NRCS weights, DMI and excretion rates; (7) default `treatment_categories`; (8) default `input_product_categories`; (9) seeded `forage_types`. If offline or signed out, the member and farm-scoped rows are **held** (persisted) until the server acks the operation and then the member (`held-sync.js`). It never seeds locations, groups, animals, batches, feed types or units tables. After it finishes the user lands on an empty app and sets everything else up by hand.

Facts that shape the replacement: the operation and the owner membership **must exist before any server-side assistant can authorize anything** (identity is "verified user plus accepted `operation_members` row"); setup must keep working **offline**; time zone is typed free text defaulting to UTC; there is no screen after sign-up to edit time zone, currency or the operation name (only the unit system, §3.4).

### 1.2 Existing import and bulk-save paths

| Path | What it does | Use for this brief |
|---|---|---|
| Store `add`/`update` through the sync queue (`src/data/store.js`) | One row at a time, entity `validate()`, offline-safe, what every form uses | The normal path for settings saves the farmer makes on the Settings screen. Not the assistant's settings save, which is `set_farm_settings` on the hosted login (§15 ruling 5) |
| Connector write tools (`insert` 1 to 200 rows, `update`, `archive`; `connector_apply_rows`, 064) | Server-side, as a farm-pinned bot login under RLS, preview then token then commit, captured in `connector_calls`/`connector_writes` | The **final import** (as `bulk_insert`, Q-D4 B, **1 to 400 rows per call**, §3.6). The existing `insert` tool stays 1 to 200. |
| V1 import (`src/features/settings/v1-import.js`, `src/data/v1-migration.js`) | One-time migration of a v1 data export | Left as is. The assistant points a farmer with a v1 export to it; it does not reimplement it |
| Backup restore (`src/data/backup-import.js`) | Restores a v2 operation backup with fences and a safety backup | Not used. It replaces data; it is not an intake path |
| CSV or spreadsheet import | **None exists** | New (Phase 2, parsed in the browser) |

### 1.3 The in-app assistant that already exists (V2_INFRASTRUCTURE §8.3, §8.3b)

Edge functions `gtho-assistant` (+ `-apply`, `-audio`, `-transcribe`) on the xAI API. Identity (`server/identity.js`): verified Supabase JWT, operation chosen only among the caller's **accepted** memberships, then the allowlist (`GTHO_ASSISTANT_OPERATIONS`) before any reserve, provider call or session load. Farm reads (`server/farm-data.js`) use the service role but are always filtered to that operation. Transcripts and artifacts live in per-operation tables (`assistant_transcript_turns`, 040) under farm-level RLS. Billing: per-farm reserve and usage with caps (30 requests per 10 minutes, 2,000 requests per month, 600 audio minutes per month, stored as policy parameters; a turn with several provider calls counts several times). Model `grok-4.20-0309-non-reasoning` via `GTHO_XAI_TEXT_MODEL`; changing it needs Tim's yes. Secrets `XAI_API_KEY`, `GTHO_ASSISTANT_ENABLED` and others; Tim created the key and flipped the flag (P11). Writes happen in the browser through the real screens' review cards (confirm-before-save); `gtho-assistant-apply` only acknowledges. Five entry destinations exist (treatment, calving, feeding, move, place). The typed action layer (OI-0215) and schema-driven entry (OI-0210) are **proposal only**, not built. **No file or image intake exists.** The header Assistant button is typed chat; voice controls are hidden (OI-0268).

### 1.4 The connector (#437), unchanged by this brief

| Area | State |
|---|---|
| Schema (060, applied 2026-12-03) | `onboarding_sessions` (operation, `connection_id` UNIQUE, `bot_user_id`, `client`, `started_by`, `started_at`, `expires_at` with a 30-day CHECK, `ended_at`/`ended_by`, `status`, `source_documents` jsonb, `audit_signed_off_at`/`_by`, `full_log_consent`); one active session per farm; `connector_connections.kind = 'onboarding'` and `client = 'gtho_hosted'` already allowed; `oauth_client_id` is `NOT NULL` text (a hosted login must carry a fixed internal value; Build confirms in the S0 spike, §3.3); revoke reasons `onboarding_ended`/`onboarding_expired`; audit actions for start, end, expiry; `connector_calls` and `connector_writes` carry `onboarding_session_id`; writes carry `source_document`; `connector_caller()` refuses an onboarding connection whose session is not active; the retention sweep expires sessions. |
| Writes (064, applied 2026-12-05) | `connector_apply_rows`: ops `insert`, `update`, `archive` only, as the bot under RLS; refuses a look-only connection. 16 of 58 writable tables are archivable (`ai_bulls`, `animal_classes`, `batches`, `dose_units`, `farms`, `feed_types`, `forage_types`, `groups`, `input_product_categories`, `input_product_units`, `input_products`, `locations`, `offline_voice_notes`, `spreaders`, `treatment_categories`, `treatment_types`). `animals`, `animal_group_memberships` and every event table are **not** archivable. |
| Owner functions | `gtho-connector-provision` (claim-first GO-A′ Approve; `KIND = 'farm_assistant'`) and `gtho-connector-connections` (list, `set_access`, Disconnect). Redeploy still waits on Tim card t2057s8212. |
| Client-neutral rule (FARM_CONNECTOR §1 item 4) | A future GTHO-hosted assistant on the xAI API uses the **same tools** as a farm bot login and never the service role. This brief is that future. |
| Templates | `gtho-farm-assistant` v0.1.0; README lists `gtho-onboarding/` as not written. |

## 2. Phasing and PR plan

**Phase 1 ships to Tim's farm and one second test farm only** (allowlist, L4). **Phase 2 and 3 are later.** Nothing opens to outside farms until the Phase 3 gate (§7).

| Phase | Contents | PR | Migration | Issues |
|---|---|---|---|---|
| **1a Guided setup and settings** | Eligibility check and **one-screen bootstrap** that reuses `executeOnboarding` (§3.1); edge function `gtho-onboarding` (identity, sessions, hosted farm-pinned login, limits); chat shell; **guided settings walkthrough** with a typed settings save (§3.4); shared prompt and skills (§3.9) | D1 | **065** (file only; S0 rulings, §12). Apply is a later Tim card | #564, #568 |
| **1b Draft and one clean import** | Per-farm draft store; **typed and pasted rows**; draft review and correction loop; dedupe, checklist; **one final import** runner over `bulk_insert`; audit report and sign-off (§3.5 to §3.7) | D2 | **M1: draft table** (Q-E5) | #565, #566 |
| **2 Documents and photos** | File upload; spreadsheet and CSV parsed in the browser; photos and scans read by a vision-capable Grok model; stored originals (Q-E6); extraction into the same draft; re-scan after corrections | D3 | **M2: storage bucket and file table** (Q-E6) | new issue |
| **3 Undo, retire the old flow, open to all** | Undo session (Q-D9 A, Q-D10 A, Q-D11 B); the old wizard leaves the normal path and stays as the offline and outage fallback (Q-E3); the allowlist opens to all farms by a Tim card | D4 | **M3: undo function** (accepted) | #567 |

Why this order: settings and typed rows are the cheapest way to prove the shared runtime, isolation and audit on two real farms; documents and photos add storage, a vision model and the most cost and risk, so they come second; undo is required before any outside farm because "one final import" has to be reversible (Q-D10 A).

## 3. Requirements

Requirements marked **(Q-E…)** follow the recommended option; they change if Tim picks another.

### 3.1 Entry: replacing the setup wizard (Q-E3)

- **Eligibility check.** After sign-in, when `needsOnboarding()` is true, the client asks `gtho-onboarding` `GET /eligibility` (verified JWT only; no operation exists yet; no model call, no billing). The answer is `guided: true` only for users on `GTHO_ONBOARDING_GUIDED_USERS` (a secret list of user ids, `*` after the Phase 3 card). **Any failure, timeout, offline state or `guided: false` shows today's four-step wizard unchanged.** A signup is never blocked by the assistant.
- **One-screen bootstrap (guided users).** One screen asks only what must exist before an assistant can authorize anything: operation name, farm name (pre-filled with the operation name), unit system, species, optional farm area. Time zone is **read from the device** (`Intl`), shown as a line with a small Change link, never silently `UTC`. It then calls the **existing `executeOnboarding(data)` and `held-sync.js` untouched** (operation, owner member, farm, farm settings, preferences, seeded classes, categories and forage types, offline hold included). The old wizard code stays; only its screens are bypassed.
- **Hand-off.** When the server has acked the operation and owner membership, the app opens the guided chat. If the device is offline, the app is usable and shows "Connect to the internet to start your guided setup"; the held rows still sync as today.
- **Start again later.** Settings → **Guided setup** starts the session for anyone (an owner who used the fallback wizard, or a session that expired) while the farm is allowlisted.
- **Seeds are not model work.** Classes, categories and forage types are seeded by the existing deterministic code. The assistant may later add or adjust them through typed tools; it never recreates the seed.
- **Retirement.** Phase 3 removes the wizard from the normal path. It stays as the offline and outage fallback; deleting it would break offline sign-up and make an AI outage a sign-up outage.

### 3.2 Hosted runtime and per-farm isolation (Q-E1, Q-E2, Q-E8, Q-E9)

**Where it runs.** A new Supabase edge function `gtho-onboarding` (Q-E1 A), server-side only. It reuses the existing shared modules (`identity`, config, billing reserve and settle, transcript persistence, provider boundary) and has its own kill switch, allowlist and limits, so the existing entry assistant is not touched. The xAI key is a Supabase secret and never reaches the browser, a bundle or a log.

**Isolation rules (each is a test, §4):**
- **I1. Identity every call.** Verified Supabase JWT, then the caller's accepted `operation_members` row, then the owner role, then the session row, then the allowlist, **before** any billing reserve, provider call or data load. Same order as `identity.js`.
- **I2. Operation comes from the session row**, never from a request body or the model. The `X-GTHO-Operation` header may only choose among the caller's own memberships (existing rule).
- **I3. Tools take no farm or operation argument.** The one exception is the PR C `farm_id` rule inside one operation that has several farms (Q-C1 A).
- **I4. The database is the wall.** Every farm-data read and write in a session runs as that session's **farm-pinned hosted login** under RLS (§3.3), not the service role. A prompt mistake cannot reach another farm because the login cannot.
- **I5. The prompt is built per request** from (shared instructions) + (this farm's session transcript) + (this farm's data read as the hosted login) + (this farm's draft). There is no module-level or cached state that holds one farm's data across requests; tests interleave two farms.
- **I6. No provider-side memory.** Every call sends the full context and nothing is continued from a stored provider conversation: no previous-response ids, and if the API has a no-store switch it is set (Build verifies the exact switch in the xAI docs; the docs describe response ids "to continue the conversation later", which must not be used).
- **I7. Conversation and draft rows are per farm** under RLS (Q-E9, Q-E5). No table or log is keyed so that two farms share a row.
- **I8. The shared prompt holds no farm data, no names, no ids.** Logs redact message text and document content.
- **I9. Confirmation is an app action, not model text.** A save or import happens only when the browser posts the farmer's Approve with the exact **draft version and hash** (or settings card id) the farmer saw. The model cannot approve its own proposal.
- **I10. Provider terms.** Before any outside farm, Design records, from xAI's current API terms, whether API inputs are retained or used for training. That is an open fact today; the result goes into this brief and the farmer-facing consent text.

**Chat auth.** Existing Supabase session; the **owner** of the farm starts and uses the chat (admins and members can read the audit but not talk). Default, see §9.

**"The same AI and training."** One versioned prompt-and-skills text (§3.9), one pinned model setting, for every farm. "Training" means Design improving that text from audits. **No fine-tuning and no use of farm conversations or documents to train anything** without a separate Tim decision (method locks of 2026-11-08 carry over). *(2026-12-10: Tim's card t2124s8505 Q4 B is that decision for improving the prompt text only, with an up-front disclosure; still no fine-tuning or model training. See §18.6 and §18.7.)*

**Model call loop.** Native tool calling over the registered tool list, bounded (maximum tool rounds and tokens per turn), streamed to the chat, every provider call metered per farm. A failed or timed-out provider call leaves the session usable and the usage unreconciled (existing rule), never recorded as zero.

### 3.3 Sessions and the hosted login (Q-E2 A)

- **Start** (owner presses Start in the bootstrap hand-off or Settings → Guided setup; audited `onboarding_start`; a non-atomic Start is acceptable, §14 ruling 4, provided a failure leaves no member row, no active session and no live Auth login): `gtho-onboarding` verifies I1, then creates the same rows a connector start creates: `connector_connections` (`kind = 'onboarding'`, `client = 'gtho_hosted'`, label "GTHO Onboarding", a fixed internal `oauth_client_id`), the `bot`-role member and Auth login, and an `onboarding_sessions` row (`started_by` = owner, `expires_at = now() + 7 days`, `status = active`). The mint logic is **shared** with `gtho-connector-provision`, not copied; Build refactors it and restacks on whatever merges first (open #653 follow-ups touch `provision.js`).
- **No OAuth screen for the farmer.** The hosted login is minted server-side and its tokens never leave the function. The farmer sees no Approve page and no Grok Bot. The function uses one internal OAuth client so the token has a `client_id` (S0 ruling 1, §12).
- **Per-request session.** Default: the function mints a short-lived session for the bot login on each request (no token stored anywhere). If Build finds that too slow or rate-limited, storing a token needs a Design addendum (it would need storage, so a migration).
- **S0 spike (done, 2026-12-06 ~8:10 PM ET).** Pinning holds under current RLS (36 of 36 checks). The magic-link token has no `client_id`, so `connector_caller` returns 403 `wrong-client`. Findings, measurements and Design rulings are in §12. The brief stays LOCKED.
- **Access level:** Can save from the start (Q-D3 A, internal; every save still needs the farmer's Approve, I9).
- **`member_user_id` is the owner** (S0 ruling 7, §12).
- **One at a time, one farm only, seven days, extendable +7 days to a 30-day maximum** (Q-T4, unchanged). One active session per farm; a second start is refused with "A guided setup session is already active for this farm."
- **End** (the farmer presses End, the farmer says they are done and confirms, or the retention sweep expires it): bot member removed, Auth `ban_duration` plus sign-out, connection revoked (`onboarding_ended` or `onboarding_expired`), session `ended` or `expired`, audit `onboarding_end`. Idempotent. After end the next tool call answers `onboarding_session_ended`.
- **Settings → Guided setup** (owner only: Start, Extend, End; every member: session list and the report). Under Connected assistants it appears as "GTHO Onboarding (in this app)"; its Disconnect is End.
- **No credentials anywhere.** No token, password, link or authorization id reaches the browser, the model, a log or an audit row.

### 3.4 Guided settings walkthrough (Q-E10)

The assistant walks the farm's settings **one section at a time, in the order of Settings**, explains each in plain words, shows the current value and what it is used for, asks how the farmer wants it, and saves one **settings card per section** only on Approve. "Keep the default" is a valid answer and is recorded as answered. The farmer can skip a section, stop and resume later; the checklist shows which sections are answered, skipped or untouched. Only settings the farm can use are asked (species, dairy).

**Write model, Q-E10 C (hybrid, recommended):** a typed `set_farm_settings` save for the farm-settings columns below, converting between display units and stored metric with the same `toStoredValue` helpers and validators as the Settings screen (no new tables, no migration, no direct form access); **guide only** (point to the screen) for everything the bot may not or cannot write.

| Setting | Stored in | Screen today | Assistant |
|---|---|---|---|
| Unit system | `operations.unit_system` | Settings → Units (set in the old wizard step 1) | **Guide.** Read-only to bots (Q-T1 A). The bootstrap already asked it |
| Time zone, operation name, currency | `operations.timezone`, `.name`, `.currency` | **No screen after sign-up** | **Guide / flag.** Bootstrap reads the device time zone. Gap filed for Design, out of scope here |
| Farm name, area | `farms` | **No edit screen** | Not written (`farms` excluded, Q-D6 A). Asked once at bootstrap. Gap noted |
| Grazing defaults: animal-unit weight, residual height, utilization %, recovery required, recovery min and max days | `farm_settings` (`default_au_weight_kg`, `default_residual_height_cm`, `default_utilization_pct`, `recovery_required`, `default_recovery_min_days`, `default_recovery_max_days`) | Settings → Farm | **Typed save** (weights and lengths in display units) |
| Feeding and forage: feed-day goal, forage quality scale min and max, bale-ring residue diameter, default manure rate | `feed_day_goal`, `forage_quality_scale_min/max`, `bale_ring_residue_diameter_cm`, `default_manure_rate_kg_per_day` | Settings → Farm | **Typed save** |
| Nutrient prices (N, P, K) | `n_price_per_kg`, `p_price_per_kg`, `k_price_per_kg` (screen shows the inverted $/lb) | Settings → Farm | **Typed save** with a read-back in the farm's units (unit trap) |
| Season start and end | `season_start/end_month/day` | Settings → Farm season (`validateFarmSeason`) | **Typed save**, same validation |
| Reporting: include archived locations in metrics | `include_archived_locations_in_metrics` | Settings → Farm, Report preferences | **Typed save** |
| Breeding protocol: preg-check minimum days since exposure and after calving; return-to-cycle days, per species | `preg_check_min_days_since_exposure_{cattle,sheep,goat}`, `preg_check_min_days_post_calving_*`, `return_to_cycle_days_*` | Settings → Preg check, Return to cycle | **Typed save**, only for the species the farm runs |
| Dairy: dairy mode, milk density, totals mode | `dairy_mode`, `milk_kg_per_l`, `milk_totals_mode` | Settings → Dairy card | **Typed save**, dairy farms only |
| Milk grazing offset days | `milk_grazing_offset_days` | Milk screen | **Guide** to the Milk screen (not on the Settings card) |
| Alert thresholds (AUD, rotation, NPK, cost per day) | `threshold_*` | **No screen** | Not asked, never written |
| Share member names with assistants | `connector_share_member_names` | Connected assistants | **Guide only.** Owner-only column; bots cannot write it |
| Animal classes (weights, DMI %) | `animal_classes` | Animals → class sheet | Written through the draft and import (Q-D6 A) or `update`; seeded defaults shown first |
| Forage types, treatment and input lists | `forage_types`, `treatment_*`, `input_*`, `dose_units` | Settings sections | Offered as "do you use…?"; added through `insert` after Approve |
| Per-user choices (home view, quick actions, field modules) | `user_preferences` | Settings → Preferences | **Guide only** (the farmer's own device choices; table never offered to bots) |
| Members, invites, Connected assistants, Account, Sync and data, Tools | member and connector tables | Settings | **Never written, never walked.** Mentioned only as "where to find it" |

Because the assistant is in the app, a **guide** step can deep-link to the exact Settings section and return to the chat. No option needs a new table or a migration.

### 3.5 Flexible intake, the draft and ONE clean import (Q-E4, Q-E5, Q-E6)

**Principle.** Nothing the farmer gives the assistant is saved to farm tables until the farmer approves a reviewed draft. All the iteration happens on the draft.

**Intake, by phase.**
- *Phase 1b:* text typed or pasted into the chat (a list of animals, paddocks, groups, hay lots). The model proposes rows; deterministic code validates them.
- *Phase 2:* spreadsheet and CSV files (parsed **in the browser**; only the parsed rows and the file label go to the server, the model maps columns and the farmer confirms the mapping); photos and scans of herd lists, tag sheets, hay or feed records, paddock maps (JPEG, PNG, WebP; resized in the browser before upload; read by a vision-capable Grok model, §3.2 and Q-E7). PDFs, when added, are turned into page images in the browser (Build checks the cost of the bundle). Which file types a given farm may upload is a limit, §9.
- **Every extracted value carries its source** (file label and page or row) and a confidence note. The model never invents a value that is not on the source; missing is shown as missing.

**The draft** is a per-farm working copy (Q-E5 B: a `onboarding_draft_rows` table, M1): one row per proposed record with `target_table`, the field values, `status` (new, duplicate-of-existing, needs-attention, approved, removed), `source_label`, `note` and a draft **version** counter. Rules:
- The model changes the draft only through draft tools (add, fix, remove, merge duplicates, mark needs-attention, undo my last change). Each tool takes row references, not whole tables, and returns a short diff; the model sees pages of the draft, not all of it, every turn.
- References between rows (an animal's group, a membership's animal) are by name or tag **inside the draft** and are resolved to real ids only at import. An unresolved reference is a blocker on the draft, shown plainly.
- The farmer sees the draft as a **table in the chat panel** (grouped by table, filterable by status, source shown beside each row; for photos, the image beside the extracted rows). They can edit a cell directly or tell the assistant. Every change bumps the version.
- Checks run on each version, in code: entity `validate()`, the Q-D5 duplicate rule against the farm's existing rows and within the draft, the Q-D7 suspicious-value rules, and the checklist (§3.6).
- The draft is **not** farm data: not synced to devices, not in backups, not in the app's local store; it is purged by the sweep 30 days after the session ends.

**One final import.**
1. The assistant says what is ready, what is flagged and what is left out. The farmer reviews the whole draft.
2. The farmer presses **Import this draft** (version N, hash H). The browser sends N and H; the server refuses if the draft changed since.
3. A server **import runner** (code, not the model) executes the approved rows **per table in dependency order** (locations, groups, classes, feed types, forage types, then animals, then memberships, then batches) by calling `bulk_insert` (§3.6): a preview, the hash check, then commit for each table. If any preview differs from what the farmer approved (a duplicate appeared, a row went stale), the runner **stops before writing that table**, keeps what is already saved and returns the farmer to the draft with the reason.
4. The import is **not one database transaction** across tables. Partial progress is reported plainly ("saved locations, groups and classes; animals not yet saved") and the runner can resume. An all-or-nothing import would need a new database function (a migration) and is not recommended now; undo (§3.8) is the remedy.
5. Each saved row is tagged to the session and the source label (Q-D5, §3.6). The audit report (§3.7) is available when the session ends.

**Not in scope of the draft:** event, feed-check, move or close records; history tables (Q-D6 A).

*Screen names in §3.4 are approximate. Build lists the exact Settings section labels and descriptors (`FARM_FIELD_DESCRIPTORS`) in its PR body.*

### 3.6 Bulk save, dedupe and checklist (#565; Q-D4 to Q-D7 hold)

*Carried from the first draft. In this design the caller is the hosted import runner and the checklist tool the assistant reads; `source_document` is the file label, or "typed in chat" / "pasted list". "The bot" below means the hosted login.*


- **`bulk_insert`** (shape per Q-D4 B; a new per-table tool, **1 to 400 rows**, available only on an onboarding connection): the same preview, farmer's yes and `commit(token)` flow as PR C (payload-bound one-time token, 10-minute expiry, stale-write check, idempotency key, batch = one yes). Capture records the call with tool `bulk_insert`.
- **Tables:** per Q-D6. Anything else answers `not_writable`.
- **Tag every write.** Each write in a session carries the session (stamped from the connection by the database, never from arguments) and a **source document label**: a required `source_document` argument (1 to 120 characters, free text) on `bulk_insert` and, on an onboarding connection, on `insert`, `update` and `archive`. The label goes to `connector_writes.source_document`. The session's source list is **computed on read** from the distinct labels in `connector_writes`; the `source_documents` jsonb column is not written (nothing may write `onboarding_sessions` as the bot).
- **Dedupe** (rule per Q-D5). Natural keys (the PR D brief's reading of issue #565; Build maps each to the real columns and lists them in the PR body): `locations` name per farm; `groups` name per farm (per operation if the table has no `farm_id`); `animal_classes` name per operation; `feed_types` name per operation; `animals` `tag_num` per operation (the schema says unique per operation, so "per farm" in the issue is read as per operation; an animal with no tag is not deduped and gets a warning); `batches` label plus date. Duplicates are **reported with the existing row id, never silently merged and never updated**. A duplicate within the same call counts too (first occurrence wins, later ones are flagged).
- **Per-row validation:** entity `validate()` messages in plain field terms, with the row number the bot supplied. Any blocking validation refuses the whole preview (no token), exactly as PR C. Optional bot-supplied `row_ref` is echoed back on each preview row.
- **Preview result** adds `duplicates: [{row_ref, key, existing_id}]` and `skipped_count` (if Q-D5 is A) to the PR C shape, plus `left_blank` and `defaulted` as today.
- **`farm_id`:** unchanged from PR C Q-C1 A (one farm: server fills it; several: the bot passes it and asks the farmer by name).
- **`onboarding_checklist`** (read, no token, onboarding connection only): per area, the count and what is missing, **computed on read, nothing stored**. Areas: farm settings and units set; locations with area; groups; classes with weights and DMI; animals with class and group; feed types; inventory batches. "Missing" means zero rows or a required field empty. Each item carries the one-line reason. It is advice to the bot; it blocks nothing. Area values are stored metric and shown in the farm's units.
- **Limits:** the existing 60 calls per minute and 5,000 per day stay. The row cap for `bulk_insert` is **400 rows per single call** (one table in one call), not 400 rows total across tables (Tim t2068u: some farms, particularly dairy, have that many head). A call with more than 400 rows is refused with `too_large` and no token. A larger herd is imported as several calls: the runner splits a table into runs of at most 400, and each run has its own preview and Approve. The existing connector `insert` tool stays 1 to 200 rows; this 400 cap applies only to `bulk_insert`. The confirm-token payload cap is **1 MiB for `bulk_insert` only**; `insert` stays 256 KiB. The full payload is stored, not a hash (S0 ruling 4, §12).
- **A call is all or nothing.** The rows in one `bulk_insert` commit are one database transaction: they all save, or none do. The write is **one multi-row insert** under full RLS, after per-row validation (S0 ruling 5, §12). This is per call, not across tables. The import across tables is still not one transaction (§3.5).
- **Preview of a large call.** The preview card the farmer sees for a call leads with counts (rows to add, duplicates, skipped, warnings, errors) and then a paged or scrollable list of the rows. It must not render 400 full review cards. Validation errors are listed per row, with the row numbers the bot supplied. A blocking validation on any row refuses the whole preview (no token), as today. The preview response is trimmed to counts, pages and per-row errors before it reaches the model (S0 ruling 4, §12).
- **Audit of a large call.** Each `bulk_insert` call is one audit unit: one `connector_calls` row, with a **batch id** (the call id). Each saved row stays a `connector_writes` row linked to that batch id, so the call record does not have to carry 400 full row payloads. The audit report (§3.7) summarizes the call by counts and can list row ids through that link.
- **Undo of a large call.** Undo reverts a batch as a whole, by batch id: every row from that call is undone together, or the batch is left untouched if any of its rows is a blocker (§3.8). Session undo still walks the session's batches this way.
- **Capacity test.** S0 measured a 400-row dairy-head fixture (§12). The shipped 256 KiB confirm-token cap cannot hold 400 rows (about 267,530 B stored). Ruling 4 raises the `bulk_insert` payload cap to 1 MiB and does not lower the 400-row cap. Undo by batch was not measured and stays Phase 3. If a later platform body or time limit cannot hold 400 rows, Build flags that to Design with the measured limit; it does not silently lower the cap.

### 3.7 Audit report and sign-off (#566; Q-D7, Q-D8 hold)

*Carried. Add to the report: the draft versions and the farmer's Approve (version, hash, time) for each import, and the files used (label only; Phase 2).*


- **In-app Settings → Guided setup audit** for each session. Every farm member reads it. Tim reads another farm's report only under the Sf=A rule (that farm's capture opt-in, or the redacted view through the reviewer route).
- **Contents:** rows created and changed per entity; the source document for each row; validation warnings; dedupe hits; gaps filed by the bot; **suspicious values** (rules per Q-D7); a plain count of calls, previews and commits. Compute on read from `connector_calls`, `connector_writes` and `connector_gaps` filtered by `onboarding_session_id`. Dedupe hits and warnings come from the stored call results, not recomputed. A `bulk_insert` call is one report entry, linked to its saved rows by batch id (the call id), so a 400-row call does not have to live as one giant payload (§3.6).
- **Corrections** are ordinary edits in the app or through the connector, and are logged against the session if made through the connector while it is active.
- **Sign-off** (who signs per Q-D8): a service-role function sets `audit_signed_off_at` and `audit_signed_off_by` once, after the session has ended. It refuses an active session and a second sign-off. Retention then follows 060 (onboarding calls stay until 90 days after sign-off). Design's review is recorded as a note on the tracking issue; Design has no GTHO login, so it does not sign in the app.
- **Read-only for bots.** An onboarding login cannot read the report or sign off (it is `bot`, so the member policies already refuse it).

### 3.8 Undo session (#567; Q-D9 A, Q-D10 A, Q-D11 B accepted; Phase 3)

*Carried. Undo runs in the app for an owner or admin after the session ended, through the new restricted function (M3). The draft table and stored files are not farm data and are not part of undo.*


- **Preview first, then commit.** Preview lists, for one session: rows to archive (created in the session, nothing outside the session references them), rows to restore to their before image (updated in the session and unchanged since), archives to reverse, and **blockers** (a created row that something outside the session now references; a row changed after the session; a created row in a table with no archive column, handled per Q-D9). Nothing is written by the preview.
- **Commit** only after the approval required by Q-D11. Under Dl=A, **nothing is hard-deleted** unless Q-D9 is B. Every undo write is logged to `connector_writes` with `op = 'undo'`, linked to the session.
- **Undo cannot touch another session's or another farm's rows.** The plan is built from `connector_writes` of this session in this operation only, and the apply function re-checks that each row id is in that set. Each `bulk_insert` call is one batch (the call id is the batch id). Reverting a batch undoes every row from that call, or leaves the whole batch untouched if any of its rows is a blocker; a batch is never partly undone.
- **Who runs it and how** is Q-D10 (it cannot be the onboarding bot: after a session ends its login is revoked, and the audit happens after the end).
- **Stale check:** apply compares every column read at preview with what is stored now; any difference is `conflict`, nothing is written (same rule as `connector_apply_rows`).
- Undo does not restart the session and does not remove the audit trail. The report keeps showing the original writes and adds the undo writes.

### 3.9 Shared prompt and skills (#568, Design)

- Design writes the one shared prompt and skills under `bots/templates/gtho-onboarding/` (`INSTRUCTIONS.md`, `skills/*.md`, `VERSION`, `CHANGELOG.md`, per `bots/templates/README.md`). Build **bundles** that folder into `gtho-onboarding` at build time (a generated copy, never hand-edited). It is the single source of "the same AI and training" for every farm.
- Skills: the guided-setup arc (bootstrap hand-off, settings sections in order, then structure, animals, feed), how to ask one question at a time and accept "keep the default", the draft loop (propose, show, correct, re-check), reading a document or photo and saying what could not be read, duplicate handling, the checklist, the final import and the audit, and what to say when a tool cannot do something (`report_gap`).
- No credentials, no farm data, no real names, no prod project ref or UUIDs. Tools are the source of truth: the prompt points at `context`, `list_tables`, `describe`, the draft tools and `onboarding_checklist` instead of copying column lists.
- Safety never depends on model obedience: the walls are I1 to I10 (§3.2) and the database.
- Design delivers v0.1.0 after the Phase 1a tool names are final in code. Updates `bots/templates/README.md` (the `gtho-onboarding` row becomes "in-app, bundled into `gtho-onboarding`") and `bots/FARM_SETUP_GUIDE.md`.

## 4. Acceptance tests

Unit tests use the existing fake Supabase. SQL-level checks run in the 060/064 harness. Isolation tests need two farms, two owners and two hosted logins.

**Entry and sessions (Phase 1a)**
- T1. Eligible user, online: eligibility says `guided`, bootstrap screen shows (one screen, time zone read from the device), `executeOnboarding` creates exactly what the wizard creates (operation, owner member, farm, farm settings, preferences, seeded classes, categories, forage types), then the guided chat opens only after the server has acked operation and member.
- T2. Eligibility error, timeout, offline or `guided: false` shows the existing four-step wizard, unchanged. A signup never dead-ends.
- T3. Offline bootstrap: rows are held and released in order as today (#388 tests still pass); the chat waits and explains.
- T4. Start: connection kind `onboarding`, client `gtho_hosted`, session `active`, `expires_at` 7 days out, one `onboarding_start` audit row, member role `bot`. No Approve page, no OAuth call.
- T5. Refused and audited: an admin, a team member, a bot, another farm's owner, a signed-out caller, a farm not on the allowlist (403 before any billing reserve). Each leaves no login and no row.
- T6. A second start on the same farm is refused with the plain message. One-farm pin: a second membership for the hosted login is refused by the database.
- T7. End (button, confirmed "done", sweep) leaves no member row, a banned and signed-out login, a revoked connection with the right reason, a session ended or expired. A second End changes nothing. The next call answers `onboarding_session_ended`.
- T8. Extend: +7 days works, 30 days total is the maximum, a non-owner is refused, each extension is audited.
- T9. No secret, token, key, authorization id or sign-in link appears in any response, audit row, log or bundle (grep, including the built client bundle for the xAI key pattern).

**Isolation (Phase 1a, re-run at every phase)**
- T10. Two farms chat at the same time with interleaved requests: no text, name, row or id from farm A appears in any prompt, response, transcript, draft or log of farm B (the prompt assembly is captured and searched).
- T11. A model output that names another farm's id or asks a tool for it is refused; the tools have no farm argument (I3).
- T12. A tool call made with farm A's hosted login for farm B's row is refused by RLS, not by code (DB test).
- T13. No call sends a stored-conversation or previous-response id to the provider (I6).
- T14. A save or import is refused unless the browser's Approve carries the current draft version and hash (I9); a model message alone never saves.

**Settings walkthrough (Phase 1a)**
- T15. For each typed section: display units convert to stored metric (acres, inches, pounds, $/lb inverted prices) exactly as the Settings screen does; the card reads back the stored value in the farm's units; validators match the screen (`validateFarmSetting`, `validateFarmSeason`).
- T16. Species and dairy gating: cattle-only farms are not asked sheep or goat protocol; non-dairy farms are not asked dairy settings.
- T17. Refused and guided instead: unit system, time zone, currency, operation and farm name, thresholds, `connector_share_member_names`, user preferences, members. The typed save has no field for any of them (grep and test).
- T18. Skip, stop and resume keep each section's answered, skipped or untouched state; "keep the default" counts as answered and writes nothing unless the farmer asked for a change.

**Draft and import (Phase 1b)**
- T19. Typed and pasted rows become draft rows with source labels; unknown or unreadable values are marked missing, never invented.
- T20. Edits by chat and by cell bump the version; a stale Import (old version or hash) is refused with a reload.
- T21. Unresolved references (an animal naming a group that is not in the draft or the farm) block the import with a plain message listing the rows.
- T22. Dedupe per Q-D5 against existing rows and inside the draft, case and spacing ignored; animals with no tag are not deduped and are warned.
- T23. The import runner saves per table in dependency order, one `connector_writes` row per row with the session and `source_document`; a preview that differs from the approved draft stops the runner before that table, keeps earlier tables, reports partial progress, and resumes.
- T24. The draft is not synced, not in a backup export and is purged 30 days after the session ends; another farm's draft is unreadable (RLS test, M1).
- T25. Over 400 rows per table is split into runs of 400 by the runner; each run is one preview and one commit.

**Documents and photos (Phase 2)**
- T26. A CSV and an XLSX are parsed in the browser; only parsed rows and the label reach the server; the farmer confirms the column mapping before rows enter the draft.
- T27. A photo of a handwritten herd list produces draft rows, each with a source reference and a confidence note; a fixture set (herd list, paddock list, hay inventory; clear and poor photos) meets an accuracy bar Design sets from the first fixture run (not invented here).
- T28. The model's extraction cannot add a value that is not on the source (fixture with blanks stays blank).
- T29. Stored files: private bucket, path `operation/session/file`, member policy per farm; another farm cannot list or sign a URL; deletion by the farmer works; the sweep deletes 30 days after the session ends; files are excluded from backups (M2).
- T30. Oversize, wrong type, over-count and over-limit uploads are refused with a plain message before any provider call.

**Limits and failure (Phase 1a, re-run at Phase 2)**
- T31. Per-farm onboarding limits (Q-E7) refuse the next request with a plain message and do not affect the farm's entry-assistant limits; the global monthly stop pauses new sessions only.
- T32. Provider timeout or error: the session stays usable, usage is recorded unreconciled, the draft and transcript are intact.
- T33. Kill switch off: the eligibility answer is `guided: false`, running sessions answer "setup assistant paused", nothing is lost.

**Bulk save, audit and undo (T9–T29 of the first draft, renumbered here as T34–T54; they hold with the hosted login as the caller)**
- T34. `bulk_insert` preview then commit on each table in the Q-D6 list: rows exist, `connector_writes` has one row per row with the right `onboarding_session_id` and `source_document`.
- T35. Preview to commit binding holds as in PR C: tampered payload, expired (over 10 minutes), reused token and wrong actor all fail. Idempotency key replays without a second write.
- T36. Over 400 rows answers `too_large`. A blocking validation on any row refuses the whole preview with row numbers and no token.
- T37. Dedupe per the Q-D5 rule: an existing name or tag, a duplicate inside the same call, case and spacing differences, an animal with no tag. Nothing is merged or updated.
- T38. A look-only onboarding connection (only if Q-D3 is B) previews but cannot commit (`look_only`).
- T39. `source_document` missing or over 120 characters is a `validation` error.
- T40. `onboarding_checklist` on an empty farm lists every area as missing; after the writes it lists only what is still missing; it writes nothing.
- T41. Cross-farm isolation for `bulk_insert` and `onboarding_checklist` with two farms and two onboarding logins: each sees and writes only its own farm.
- T42. After the session ends, `bulk_insert` is refused with `onboarding_session_ended`.

**Audit (Phase 1b)**
- T43. A completed session produces a report with counts per entity, source document per row, dedupe hits, gaps and suspicious values for each Q-D7 rule (one fixture row per rule, plus a clean row that produces none).
- T44. Every farm member can read the report; a user outside the farm and an onboarding bot read nothing; another farm's report is hidden except under Sf=A.
- T45. Sign-off follows Q-D8: allowed for the permitted person after the session ended, refused during an active session, refused twice, refused for anyone else; `audit_signed_off_at` and `_by` are set.
- T46. Report math is compute-on-read: changing a stored row after the fact changes nothing in the counts of what the session wrote.

**Undo (Phase 3; Q-D10 A accepted)**
- T47. Preview lists archives, restores, reversals and blockers, writes nothing, and names every blocker reason.
- T48. Commit applies the preview and logs `op = 'undo'`; a replay writes nothing twice.
- T49. A created row that something outside the session now references is a blocker and is not touched.
- T50. A row changed after the session (for example a phone edit) is a blocker or `conflict`; nothing is written.
- T51. Created rows in a non-archivable table behave per Q-D9 (A: listed, untouched; B: removed only with the extra confirmation).
- T52. Commit is refused without the Q-D11 approval, and works with it.
- T53. Undo cannot touch another session's rows in the same farm, or any row in another farm (two sessions, two farms).
- T54. Under Q-D9 A no hard delete happens anywhere in the tool or the function (grep and DB test).
- T55. A 400-row fixture (for example 400 dairy head in one `bulk_insert` call): preview leads with counts and a paged or scrollable row list, not 400 full cards; validation errors cite row numbers; commit is all or nothing (a mid-batch failure leaves none of the 400 rows); the audit has one call / batch id linking 400 `connector_writes` rows without an oversized call payload; undo of that batch reverts all 400 rows or none. Timing and payload size are recorded. If a platform body or time limit is hit, Build reports the measured limit to Design and does not lower the cap on its own.



**Gates (every PR):** lint 0, build, full vitest (Node 20 and 26), 060/064 harness if SQL is touched, `show --remerge-diff` clean on any restack, hooks.

## 5. Out of scope

- Creating operations or farms from the assistant, editing the farm record, the operation, units, time zone or currency (Q-T1 A; the bootstrap and existing screens own them).
- Event, feed-check, move or close writes through onboarding (workflow tools stay P1b). History tables (Q-D6 A).
- Day-to-day use of the in-app assistant for farm work (the existing entry assistant stays as is; widening it is a later item).
- Fine-tuning or training on farm conversations or documents; storing documents as permanent farm records (Q-E6 C).
- A pre-account chat (no operation yet), voice for onboarding, push notifications, email invites, fuzzy or AI-assisted matching, farm-editable thresholds.
- The typed action layer (OI-0215) and schema-driven entry (OI-0210) as designed on 2026-11-10. This brief uses the connector's tools as the server-side action surface; those two items stay on hold and are reconciled later.
- The connector redeploy, the #563 Can save test, #563 go-live steps and any prod setting (separate cards).
- All-or-nothing multi-table import (needs a new database function).

## 6. Constraints and traps

- Offline-first and "no direct Supabase writes from feature code" apply to everything on the device (bootstrap, Settings → Guided setup, report). The chat itself needs a connection and says so.
- The assistant's server code reads and writes farm data **only as the hosted login** under RLS. The service role is used only to mint and end that login, for the existing owner functions and for sign-off.
- The model never receives the xAI key, any token or any id it could use to reach another farm.
- No `innerHTML`, no new colors, `connector.*` and `onboarding.*` i18n keys.
- Never decide a Q-D or Q-E item. If code needs a value the brief does not give, stop and ask Design.
- 058 stays empty. #630 invite links shipped with no migration, so **065** is this brief's S0 migration (file only, §12). Later numbers are the next free ones.

## 7. Migration, RLS, secrets and go-live gates

**Migrations (each file lands in its PR unapplied; apply needs a verified backup and Tim's separate yes at apply time; Design writes exact SQL as an addendum after Tim locks the related decisions):**

| ID | Phase | What | Why | Needs Tim yes + backup |
|---|---|---|---|---|
| **065** | 1a | File only. `bulk_insert`-only caps (`row_count` 1..400; `apply_rows` and `log_writes` limits keyed by tool; `insert` stays 200); 1 MiB payload cap for `bulk_insert` only (`insert` stays 256 KiB; full payload stored, not a hash); `source_document` column plus tagging; direct table access checks that the onboarding session is active and `expires_at` has not passed (spike gap G1); nullable transcript `session_id` and owner-only read/delete for transcripts that have a session (spike gap G5). `writes.js` limits are raised for `bulk_insert` only | S0 rulings, §12 | **Yes** |
| **M1** | 1b | `onboarding_draft_rows` (operation-scoped, session-scoped; owner insert, update and delete; member select; no bot access; not in `BACKUP_TABLES`, not in the sync registry; purge in the retention sweep) | Q-E5 B | **Yes** |
| **M2** | 2 | Private Storage bucket `onboarding-documents` (same pattern as `assistant-testing-audio` in 040: private, size limit, allowed MIME types) with per-operation member policies, plus a small `onboarding_files` metadata table (label, size, type, status, delete-after) | Q-E6 A | **Yes** |
| **M3** | 3 | Restricted owner/admin undo function, undo state and approval columns on `onboarding_sessions`, widened audit CHECK (the Q-D10 A / Q-D11 B shape from the first draft) | Accepted | **Yes** |

065 also carries the D1b objects (`connector_preview_page`, `onboarding_extended`, and any limits SQL from D1b-2). It **freezes at the end of D1b-2**; later changes go in 066. The apply card uses that final 065 (§14 ruling 1).

RLS impact, all: no policy loosened for bots (bots stay refused on every onboarding, draft, file and connector table); a rollback file per migration; a harness test for cross-farm and cross-session refusal. The draft and file tables are used by the edge function **with the owner's own session under RLS**, not the service role.

**Go-live gates (nothing deploys or flips from a PR):**

| # | Step | Needs Tim card |
|---|---|---|
| G1 | Each migration apply (065, M1, M2, M3), with a verified backup | Yes, each |
| G2 | Create the onboarding xAI key (Q-E8) and set it as a Supabase secret; set the model secrets and limits (Q-E7); register the one internal OAuth client used to mint the hosted login (S0 ruling 1, §12) and set `GTHO_ONBOARDING_OAUTH_CLIENT_ID` and `GTHO_ONBOARDING_OAUTH_REDIRECT_URI` to that client. Done by Tim or an agent he names, never in chat | Yes |
| G3 | Deploy `gtho-onboarding` (and the updated provision/connections functions if the shared mint refactor touches them). The deploy card links the operator watch list `supabase/functions/gtho-onboarding/RUNBOOK.md` (Build-owned, read-only checks: a failed Start that left a live login, orphan bot logins) and names who watches it daily while onboarding is on. Waits for prompt v0.1.0 (§15 ruling 6) | Yes |
| G4 | Set the six onboarding secrets (§14 ruling 2): `GTHO_ONBOARDING_ENABLED` (kill switch); the allowlists `GTHO_ONBOARDING_OPERATIONS` (farms) and `GTHO_ONBOARDING_GUIDED_USERS` (sign-ups), which take `*` or a list of UUIDs and stay closed when missing or invalid; `GTHO_ONBOARDING_ORIGINS` (allowed origins; stay closed when missing or invalid); and, if not already set at G2, `GTHO_ONBOARDING_OAUTH_CLIENT_ID` and `GTHO_ONBOARDING_OAUTH_REDIRECT_URI`. First for Tim's farm and one test farm | Yes |
| G5 | The connector gate key secret that the existing bot login path needs, if not already set at #563 go-live | Yes, with #563 |
| G6 | xAI provider-terms check (I10) recorded in this brief | No (Design), result goes to Tim |
| G7 | Open to all farms (`*`), after two signed-off audits, undo shipped (Phase 3) and the cost check below | Yes |
| G8 | Retire the old wizard from the normal path (Phase 3) | No, ships in D4 behind G7 |

Any new Supabase function, secret or bucket is a prod change. Deploys also wait for the pending redeploy token (card t2057s8212) where they touch the same functions.

**Sequencing with the open connector work:** the #653 follow-ups touch `provision.js`; Build restacks on whatever merges first. Nothing here changes `GTHO_CONNECTOR_CLIENTS` or the Grok Bot connector path (Q-E11).

## 8. Decisions

### 8.1 Status of Q-D1 to Q-D12 (Tim, card t2062s8229, 3:52 PM: all ★ recs; then superseded in part)

| Q-D | Pick | Status now |
|---|---|---|
| Q-D1 hosting Grok Bot account, A | Accepted 3:52 PM | **Superseded** by t2065u (in-app GTHO assistant). Replaced by Q-E1, Q-E2 |
| Q-D2 start from the approve page, A | Accepted | **Superseded.** Start is an in-app owner action (§3.3). No purpose picker on the approve page |
| Q-D3 Can save at start, A | Accepted | **Holds** for the internal hosted login; each save still needs the farmer's Approve (I9) |
| Q-D4 per-table `bulk_insert`, B | Accepted, amended 7:45 PM | **Holds, amended:** 1 to 400 rows per call (Tim t2068u), not 1 to 200. Called by the import runner (§3.5). Preview, audit and undo must handle 400 rows (§3.6). |
| Q-D5 skip and report duplicates, A | Accepted | **Holds** |
| Q-D6 base-data table set, A | Accepted | **Holds** for the import; settings use the typed settings save (§3.4) |
| Q-D7 suspicious-value rules, B | Accepted | **Holds** |
| Q-D8 Tim signs off, A | Accepted | **Holds** |
| Q-D9 list-only undo (Dl=A), A | Accepted | **Holds** (Phase 3) |
| Q-D10 in-app undo by a new restricted function, A | Accepted | **Holds** (M3) |
| Q-D11 enforced reviewer approval of the undo plan, B | Accepted | **Holds** |
| Q-D12 Build starts when locked, A | Accepted | **Holds, restated:** Build starts after Design stamps LOCKED; migrations stay unapplied; deploys and flips wait for G1 to G7. The Can save pass is no longer a prerequisite for onboarding (it stays one for the Grok Bot farm assistant) |

### 8.2 Q-E1 to Q-E11 — LOCKED (Tim t2068u, card t2067s8250, 7:45 PM ET)

Tim took every ★ rec, and the stated defaults in §9. The only change from the recommendations is the bulk-save cap in Q-D4 B, raised to 400 rows per call (§3.6). The options are kept below for the record.

**Q-E1. Where do the model calls run?**
- A. A new Supabase edge function `gtho-onboarding`, server-side only, reusing the existing assistant's sign-in check, billing and transcript code, with its own on/off switch and limits. The key never reaches the browser.
- B. A new "onboarding mode" inside the existing `gtho-assistant`. Less new code; one switch and one set of limits for both, and a bug in one can hurt the other.
- C. Somewhere outside Supabase (for example the home server). A new public surface to run and secure; the home server is not built for outside users.
- **Design rec: A. Accepted (t2068u).**

**Q-E2. How does the assistant save data?**
- A. Each session gets a short-lived, one-farm-only login that GTHO creates itself (no Grok Bot, no approval screen), and the assistant uses the same save tools the Farm Assistant uses. The database, not the prompt, keeps it inside one farm; undo, audit and source tags all work as already accepted. First task for Build is a small test to confirm it fits the current database.
- B. Save on the farmer's own device through the app's normal forms and store, with new bulk screens. The tagging that audit and undo need would then need new tables and a bigger build.
- C. Save from the server as the signed-in owner with new typed actions and new tables for tags and undo.
- **Design rec: A. Accepted (t2068u).**

**Q-E3. How does this replace the setup steps?**
- A. New sign-ups see one short screen (farm name, units, species, optional area; time zone read from the phone) that creates the farm exactly as today, then the assistant takes over. The old four screens stay in the code only as the fallback when the assistant is off, unreachable or the device is offline, and leave the normal path in Phase 3.
- B. Keep the four screens as they are and start the assistant after them. Safest and least work; it does not replace the setup steps.
- C. Let the assistant talk before the farm exists. Needs a new kind of pre-account chat with no farm to meter or protect, so strangers could spend GTHO's AI budget. Not recommended.
- **Design rec: A. Accepted (t2068u).** The assistant needs an existing farm and owner to be allowed in, and setup must still work with no signal.

**Q-E4. What ships first?**
- A. **Phase 1:** guided setup, the settings walkthrough, typed and pasted rows, the draft, the one final import and the audit, on your farm and one test farm. **Phase 2:** documents, spreadsheets and photos. **Phase 3:** undo, retire the old flow, open to everyone.
- B. Put documents and photos in the first release. One bigger release; no test of the shared assistant on its own, and it needs the storage migration before anyone can try it.
- **Design rec: A. Accepted (t2068u).**

**Q-E5. Where does the draft live while the farmer fixes it?**
- A. Only on the farmer's device. No database change; it is lost on another device or a cleared browser, and the assistant must be sent the whole draft on every message (slower, costlier).
- B. A per-farm draft table in the database (new table, so a migration with your yes and a backup). Survives device changes, lets the assistant work on small pieces, and keeps one farm's draft unreachable by another through the same farm rules as everything else. Deleted 30 days after the session.
- C. Packed into the existing session record, no migration. Works for small herds and becomes clumsy for hundreds of rows.
- **Design rec: B. Accepted (t2068u).**

**Q-E6. Where do uploaded documents and photos go, and for how long? (Phase 2)**
- A. A private storage folder per farm that only that farm's owner can reach. The original is kept so the assistant can re-read it after you correct it and the audit can point to it. Deleted 30 days after setup ends, or sooner when the farmer removes it. Needs a new storage bucket (migration, your yes and a backup).
- B. Not stored. The file is read once and thrown away; the farmer re-uploads to try again, and the audit shows a label only. No migration.
- C. Keep as permanent farm records until the farmer deletes them. More to protect and not requested.
- **Design rec: A. Accepted (t2068u).**

**Q-E7. Which model, and what cost caps?**
- A. Keep the current text model for the conversation and settings; add a separate vision-capable Grok model, pinned by dated name, only for photos and scans. Onboarding gets its **own** per-farm limits (starting values: 30 requests per 10 minutes as today, 1,500 requests per setup session, about 10 images per message and 40 per session, 8 MB per image after resizing) plus one GTHO-wide monthly stop that pauses **new** sessions. Models and limits are settings you can change; changing a model needs your yes. Before any outside farm, Build reports the real cost per setup session from the test farms. The numbers are starting guesses until then.
- B. One stronger reasoning, vision-capable model for everything. Likely better at messy documents, likely much more expensive per farm.
- **Design rec: A. Accepted (t2068u).** (xAI's docs list image input as supported by some models only, up to 25 MiB per image in JPEG, PNG or WebP; Build checks the current model list before naming a model.)

**Q-E8. Who owns the AI key?**
- A. Reuse the existing assistant's xAI key. One bill and one key to protect; onboarding cannot be shut off or measured separately at the provider.
- B. A separate key for onboarding, held only as a GTHO secret and never in the browser. Own usage and the ability to revoke it without touching the entry assistant. You create it, we never see it in chat.
- **Design rec: B. Accepted (t2068u).**

**Q-E9. Is the setup conversation saved?**
- A. Yes, per farm, in the existing assistant conversation tables under the same farm-only rules and retention. The farm's own members can read it. You and Design read another farm's chat only under the existing opt-in rule, which Design extends to this chat.
- B. No. Nothing is kept on the server; a closed browser starts over (the draft survives, Q-E5 B).
- C. Keep only the saves, warnings and audit, not the chat text.
- **Design rec: A. Accepted (t2068u).** It lets you improve the prompt from real sessions, which is the point of the audit, and keeps each farm's chat inside that farm. Build checks that the existing tables can hold it; if not, that becomes a migration question.

**Q-E10. How does the assistant handle settings?**
- A. Guide only: explain each setting and open the screen; the farmer changes it.
- B. The assistant saves every setting it can reach, after Approve.
- C. Hybrid: the assistant saves farm-settings values (grazing defaults, feed and forage, nutrient prices, season, breeding protocol, dairy) after a confirm card per section, in the farmer's units, and only guides for things it must not or cannot change (units, time zone, currency, farm name, members, personal choices, the share-names switch). No new tables, no migration.
- **Design rec: C. Accepted (t2068u).**

**Q-E11. What happens to the Grok Bot connector (#563, farm bots)?**
- A. It stays as a separate "bring your own Grok Bot" path for daily farm work, unchanged and independent. This brief drops the Grok Bot onboarding pieces (the approve-page purpose picker, a Grok Bot onboarding template). Redeploy, Can save and the farm assistant continue; no new connector features until Phase 1 lands.
- B. Pause all connector work until in-app onboarding ships.
- **Design rec: A. Accepted (t2068u).** The redeploy and Can save wait on you anyway, and the connector's save tools are what the in-app assistant uses underneath.

## 9. Design defaults (locked, t2068u)

These are small, reversible and consistent with earlier locks. Tim accepted them at lock (t2068u).
1. **Only the owner** starts and uses the guided chat; admins and members can read the audit.
2. **Rollout:** allowlisted farms and sign-ups first (Tim's farm, one test farm); open to all only by a Tim card after two signed-off audits and undo (G7).
3. The checklist stores nothing and is advisory. The source-document list is computed from `connector_writes`; the `source_documents` jsonb stays unused.
4. `source_document` is free text, 1 to 120 characters (file label, "typed in chat", "pasted list").
5. 7-day default, extend +7 days, 30-day database maximum (Tim Q-T4). One active session per farm. End revokes the login for good.
6. Multi-farm operations use the PR C `farm_id` rule (Q-C1 A).
7. Starting file limits (Phase 2): JPEG, PNG, WebP, CSV, XLSX; PDF later as page images; up to 2,000 rows per spreadsheet; the farmer can delete any file at any time.
8. Prompt and skills ship at v0.1.0 and are versioned; each audit may bump them.
9. The farmer sees a plain notice before the first upload: what is stored, for how long, who can see it, and that GTHO does not use it to train anything (wording after I10).

## 10. What Build does after lock (handoff outline)

1. Read `PROJECT_STATUS.md`, this brief (LOCKED), `BOT_CONNECTOR_060_2026-12-03.md` §6.10, §8, §10, `BOT_CONNECTOR_PR_C_2026-12-04.md` §4 and §8, `CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md`, V2_INFRASTRUCTURE §8.3 and §8.5.
2. **S0 spike is done** (§12). Build starts D1 under those rulings. Migration 065 lands as a file only in the PR that first needs it; it is not applied from the PR.
3. PRs in order D1, D2, D3, D4 (§2). Each carries its `PROJECT_CHANGELOG.md` row, cites `OI-0282`, updates `OPEN_ITEMS.md` in the same commit (orphan-flip hook) and its PR body docs block (this brief at its landed path and tip SHA, plus the lock card ids).
4. Docs the PRs owe (DOCS_MAP rows `connector/`, `supabase/functions/`, `bots/`): V2_INFRASTRUCTURE §8 (new function, secrets, limits), V2_UX_FLOWS (bootstrap, guided chat, draft review, Settings → Guided setup, audit), V2_SCHEMA_DESIGN (draft and file tables, connector domain note, undo).
5. Design reviews against S1 to S8: S1 scope matches the phase; S2 isolation (I1 to I10, T10 to T14); S3 no secrets or ids anywhere; S4 no hard delete unless Q-D9 B; S5 no migration unless 065, M1, M2 or M3 as listed; S6 the prompt matches the registered tools; S7 the old wizard still works as the fallback; S8 the model never approves a save.
6. Nothing deploys, applies or flips from a PR (§7).


## 11. References

- `PROJECT_STATUS.md` §3; `OPEN_ITEMS.md` OI-0282.
- `archive/session_briefs/FARM_CONNECTOR_2026-11-23.md` §1 (item 4 client-neutral), §2 (L1 to L4), §5.2 to §5.4, §8 (Dl = A, Sg = A′).
- `archive/session_briefs/BOT_CONNECTOR_060_2026-12-03.md` §6.10, §7, §8.2, §10, §14 (Q-T4); `BOT_CONNECTOR_PR_B_2026-12-04.md`; `BOT_CONNECTOR_PR_C_2026-12-04.md` §4, §4.8, §7; `CONNECTOR_USER_APPROVE_ONLY_2026-12-06.md`.
- `V2_INFRASTRUCTURE.md` §5.1a (onboarding seeds), §8.3 and §8.3b (in-app assistant, P1 to P12, billing caps), §8.5 (connector).
- `src/features/onboarding/` (wizard, `executeOnboarding`, `held-sync.js`, `seed-data.js`); `src/features/assistant/server/` (`identity.js`, `farm-data.js`, `persist-transcript-turns.js`); `src/features/settings/`; `src/entities/farm-setting.js`.
- Unlanded: `docs/assistant-action-layer` (OI-0215 proposal, `ASSISTANT_ACTION_LAYER_PROPOSAL_2026-11-10.md`).
- xAI image input: https://docs.x.ai/docs/guides/image-understanding (image types, 25 MiB per image; "some models"). Checked 2026-12-06.
- `bots/templates/README.md`, `bots/FARM_SETUP_GUIDE.md`.
- Forgejo issues #437, #563, #564 to #568; Tim t1397u, t1927u, t1966s7823 (Q-T4), t2056u, t2062s8229, t2064u, t2065u, t2066u, t2068u / card t2067s8250 (LOCKED, 400-row cap).
- S0 spike: `scripts/spike-437-prd-s0/S0_REPORT.md` in `/home/tim/Work/GTHO-v2-prd-s0` (branch `spike/437-prd-s0`, commit `874b122`, not pushed); results `results/s0-results.json`. Rulings in §12, 2026-12-06 ~8:10 PM ET.

## 12. S0 spike findings and Design rulings (2026-12-06 ~8:10 PM ET)

The brief stays **LOCKED**. These are implementation rulings inside it, from Build's S0 spike. The written report is `scripts/spike-437-prd-s0/S0_REPORT.md` in `/home/tim/Work/GTHO-v2-prd-s0` (branch `spike/437-prd-s0`, commit `874b122`, not pushed); the numbered results are in `results/s0-results.json`, and the findings were reported to Design the same evening. Local scratch only, on OmarchyHomelab, with migrations 001–064 replayed. 36 of 36 checks came out as expected. Nothing was written, applied, deployed or created on prod. Prod was checked read-only: its 13 connector functions match local, and its 200-row checks match.

### Findings

**Pinning holds under current RLS.** The login is pinned by its single accepted bot row in `operation_members`. Every call re-checks that row (`is_bot`, `bot_operation_id`), then the active connection, the connection key header, and the active `onboarding_sessions` row. The JWT `client_id` must equal `connector_connections.oauth_client_id`. A second membership is refused (`23514 bot-login-one-farm`), and so is adding the login as a person (`bot-login-not-a-person`). A second onboarding start is refused by `connector_connections_onboarding_unique`. On a second farm: 0 rows visible, a direct insert and `connector_apply_rows` get `42501`, and the tool returns `not_writable`. Without the connection key header, the login sees nothing. `connector_calls` and `connector_writes` are stamped with `client = gtho_hosted` and the session id. Transcripts: the owner or the service role can write; the hosted login gets `assistant_no_bot`. End (revoke, member delete, ban, sign-out) takes about 13 ms. After it, the old token gets 0 rows, `begin_call` is refused, and refresh and `/user` are refused.

**The condition.** The magic-link `mintSession` token has no `client_id` claim, so `connector_caller` returns 403 `wrong-client`.

**Spike gaps** (described only; nothing applied). These numbers are not the go-live gates in §7.

- **G1.** Direct table access by the login does not check the session's `expires_at`. Until the daily sweep (03:17 UTC, 10:17 PM ET), reads and inserts still worked after expiry. The function checks the session first, so this is contained.
- **G2.** The sweep cannot ban the Auth login; something with Auth admin rights has to.
- **G3.** `source_document` is never written (0 of 200 rows tagged). Tagging every write needs a migration.
- **G4.** The 400-row cap is blocked by `connector_confirm_tokens_payload_check` (256 KiB, hit first), `row_count_check` 1..200, the 200-row limits in `connector_apply_rows` and `connector_log_writes`, and `writes.js` `MAX_ROWS = 200` and `MAX_PAYLOAD_BYTES = 262144`. Build did not lower anything.
- **G5.** Nothing links a transcript to its session, and any farm member can read or delete transcripts.

**400-row measurements** (local caps raised on the local DB only, three runs each):

- Request about 77.8 KB. Stored preview about 669 B/row, so 400 rows is 267,530 B, over the 262,144 cap (about 391 lean rows fit).
- Preview response about 431 KB for 400 rows; it should be trimmed to counts plus pages before it reaches the model.
- Preview CPU 38–123 ms per 200 rows.
- Commit 200 rows in about 750 ms. Commit 400 rows with the local patch in 1.59–1.72 s (`apply_rows` about 1.5 s).
- Audit is one `connector_calls` row plus 400 `connector_writes`, about 260 KB.
- All-or-nothing: a bad last row saved none of the 400.
- Risk: prod's 8 s statement timeout for signed-in users. The same 400 rows as one multi-row insert under full RLS took 27 ms, against 639 ms one row at a time.
- Undo by batch was not measured and stays Phase 3.

### Rulings

1. **Mint path: Option 1.** Each request uses one internal OAuth client: magic link, authorize, self-approve, code exchange, then sign-out (about 45 ms against 17 ms for the magic link alone; consent is needed only the first time). `connector_caller` is not weakened to accept a missing `client_id`. Registering the client goes on the Tim card with the xAI key and secrets (go-live G2).
2. **Spike gap G1: harden by migration.** Direct table access must check that the onboarding session is active and that `expires_at` has not passed. The function check plus the sweep is not enough.
3. **Spike gap G2: ban on first sight.** `gtho-onboarding` bans and signs out on first sight of an expired or ended session. With the G1 check, the login is inert in the meantime. No scheduled Auth-admin job in Phase 1; that remains optional in Phase 3.
4. **One new PR D migration, 065** (the next number after 064; file only). #630 invite links shipped with no migration, so the earlier reservation of 065 is released. Applying 065 needs Tim's yes plus a verified backup. It carries: `bulk_insert`-only caps (`row_count` 1..400; `apply_rows` and `log_writes` limits keyed by tool; `insert` stays 200); a 1 MiB payload cap for `bulk_insert` only (`insert` stays 256 KiB; the full payload is stored, not a hash); the `source_document` column plus tagging (spike gap G3); the G1 session expiry and active check on direct table access; and the G5 transcript changes. `writes.js` limits are raised for `bulk_insert` only. The preview response is trimmed to counts, pages and per-row errors before it reaches the model.
5. **`bulk_insert` uses one multi-row insert** in the same all-or-nothing transaction under full RLS, with per-row validation first.
6. **Transcripts** get a nullable `session_id` foreign key. Transcripts with a session are owner-only to read and delete. Existing non-onboarding transcript access is unchanged.
7. **`member_user_id` is the owner.**

Undo by batch stays Phase 3.

## 13. D1a rulings (2026-12-06 ~9:05 PM ET)

These answer GTHO Build's nine questions on #437 PR D part D1a (PR #668, first head `af790fcb`, base `4941068`). They are Design rulings under the LOCKED brief: docs only, no SQL. They change no Tim pick. "Required in D1a" means it must be on the PR #668 head that Design passes. "D1b" means it must land before the 065 apply card or the `gtho-onboarding` deploy card, whichever comes first.

1. **`session_id` lives only on `assistant_conversations`.** Turns (`assistant_transcript_turns`) carry no copy. They inherit owner-only access through a definer helper that checks the parent conversation. OK as built.
2. **Insert and update on onboarding conversations and turns are owner-only too**, not just read and delete. This extends §12 ruling 6. A non-owner member must not insert, update or delete a conversation with a `session_id` or any of its turns, and must not set, clear or change `session_id`. Persons who are owners, and the service role, keep working; non-onboarding transcripts are unchanged. **Required in D1a (it is 065 SQL)**, with harness checks for a member insert, update and `session_id` clear being refused.
3. **Onboarding sessions and their transcripts are excluded from backup (CP-55), admin export, restore (CP-56) and the demo clone in Phase 1**, with tests. This covers `onboarding_sessions` (already excluded with the connector tables), `assistant_conversations` rows with a non-null `session_id`, and their `assistant_transcript_turns`. Farm records the onboarding assistant saved stay in backups as normal data. A restore never writes a `session_id`, so the `onboarding_sessions` FK can't break a restore into another project or the demo clone. Required in D1a if the change touches 065; otherwise D1b (JS backup and export paths), before either card above. See V2_MIGRATION_PLAN §5.3.
4. **The full bulk preview stays server-side, tied to its confirm token.** The model gets counts, page 1 (25 rows), and up to **50** per-row errors plus the total error count. Later pages come from a read-only, owner-scoped `preview_page(token, page)` that returns only rows of that token's stored preview, for the same farm and session, and nothing once the token is used or expired. The 50-error cap and the server-side storage sit in the tool layer: required in D1a if they touch 065, otherwise D1b. `preview_page` is D1b.
5. **Row numbers are the 1-based position in the `rows` array** as sent, in previews, errors and DB refusals (`connector-bulk-row N`). OK as built.
6. **Dedupe is D2.** D1a does no duplicate detection beyond the per-row id checks.
7. **New public tables must add the `connector_onboarding_live` restrictive policy.** Enforcement is two-fold: a harness check (the C1 pattern: every public base table has the policy, restrictive, `FOR ALL`) kept in every later migration harness, plus a migration-checklist line in AGENTS.md (pre-commit item 6). A test alone is not enough.
8. **Design updates V2_MIGRATION_PLAN §5.3** for migration 065: done in the same docs commit as this section.
9. **The 065 apply card carries a read-only pre-check** that no existing `connector_confirm_tokens` or `connector_calls` row fails the 065 checks (row-count, payload and args caps by tool, `source_document` 1..120). Build writes the SQL (in the PR or under `tests/sql/`); Design and Orchestrator put it on the card. The 065 checks are looser than 064's for existing rows, so prod is expected to return zero rows. Local leftover spike tokens failed only because they were written under patched caps. If prod returns rows, the card lists them and Tim decides; nothing is deleted without his yes.

**Doc fixes (2026-12-06 ~9:45 PM ET, after Design's final review of PR #668 at `6cecbee`).** (a) §13 ruling 3, as built in D1a: the 64 → 65 backup step adds no `session_id`; it only stamps 65 and drops any onboarding conversation and turns; V2_MIGRATION_PLAN §5.3 now says so. (b) Token-bound commits take `source_document` from the confirm token; 064 took it from each row, and 065 still does for commits with no token.

## 14. D1b-1 rulings (2026-12-06 ~10:05 PM ET)

These answer GTHO Build's eight questions (plus one FYI) on #437 PR D part D1b-1 (head `392bf5bf` on `feat/437-prd-d1b`, one commit on `6cecbee`). They are Design rulings under the LOCKED brief: docs only, no SQL. They change no Tim pick. D1b-1 contains the `gtho-onboarding` function (eligibility, sessions list, and owner-only Start, Extend +7 days capped at 30, and End; End works with the kill switch off and is idempotent), G2 lazy expire-and-ban on first sight of an expired or ended session, the Option 1 per-request PKCE token, `connector_preview_page` in 065, and an `onboarding_extended` audit action.

1. **The apply card uses the final 065.** D1b-1 already changes 065 (`connector_preview_page`, `onboarding_extended`). 065 **freezes at the end of D1b-2**. Later changes go in **066**. The apply card (Tim's yes plus a verified backup and the §13 ruling 9 pre-check) runs against that frozen file, not the D1a version.
2. **Secrets.** The onboarding function uses these six Supabase secrets: `GTHO_ONBOARDING_ENABLED`, `GTHO_ONBOARDING_OPERATIONS`, `GTHO_ONBOARDING_GUIDED_USERS`, `GTHO_ONBOARDING_ORIGINS`, `GTHO_ONBOARDING_OAUTH_CLIENT_ID` and `GTHO_ONBOARDING_OAUTH_REDIRECT_URI`. The allowlists (`OPERATIONS`, `GUIDED_USERS`) take `*` or a list of UUIDs and stay closed when missing or invalid. `ORIGINS` stays closed when missing or invalid. They are set on the Tim cards in §7 (G2 for the internal OAuth client and its two secrets; G4 for the kill switch, allowlists and origins).
3. **Start, Extend and End are owner-only.** This matches §9 default 1 and T5/T8. §3.3 wrongly said owner and admin; that line is corrected in this commit. Admins and members can still read the session list and the report.
4. **A non-atomic Start is acceptable.** A failure must leave no member row, no active session, and no live Auth login (banned or deleted), with a test per failure point. It is audited as `onboarding_end` with detail `start_failed`. No atomic SQL definer function is required in Phase 1.
5. **A server-side preview handle.** An opaque, unguessable id is mapped to the confirm token in the function or in a table only the service role can read, scoped to the session and owner, and expiring with the token. `preview_page` and the Approve commit take the handle. The confirm token never reaches the browser or the model. This supersedes the `preview_page(token, page)` wording in §13 ruling 4: the stored preview stays server-side and tied to the token, but callers use the handle. Required in D1b (Build is holding D1b-2 for this). Any table for the mapping goes in 065 before the freeze.
6. **The defaulted and left-blank markers are stored with the preview record**, not in the hashed payload, so later pages can show them.
7. **Per-farm limits come in D1b-2.** Any SQL they need goes in 065 before the freeze. Limits land before the deploy card (G3).
8. **The connector owner sign-in resolver is OK** if it checks owner plus active membership. Unifying it with the assistant's `identity.js` comes later.
9. **Redact the raw confirm token in `connector_calls.args` to its hint** for the existing commit tool, in the tool layer only (no migration). This closes the FYI that the existing commit tool stores the raw (by then consumed) confirm token.

## 15. D1b-2 rulings (2026-12-07 ~12:04 AM ET)

These answer GTHO Build's seven questions on #437 PR D part D1b-2 (slice 1 at `6b2d8109` on `feat/437-prd-d1b2`, base main `233c9ab2`). They are Design rulings under the LOCKED brief. They change no Tim pick. Rulings 1 and 4 to 5 set SQL and tool **shapes**; Build writes the SQL in **065**, which still freezes at the end of D1b-2 (§14 ruling 1). Items marked **PENDING TIM** take the stated default in code and tests, but the value is set on a Tim card and nothing deploys until he answers (G2). Every other ruling here is final.

1. **Per-farm limits: reuse the billing tables, filter by purpose. No new table, no new column.** `assistant_billing_reservations.purpose` already exists (040). The onboarding function reserves with `purpose = 'onboarding'`. Since only one session per farm can be active (`onboarding_sessions_active_unique`), the session's count is that farm's onboarding rows created at or after `onboarding_sessions.started_at`. That means no session column, no foreign key into an excluded table, and no backup or restore change. 065 adds:
   - **(a) `assistant_billing_reserve(uuid, text, text, text)` replaced, same signature.** The body is the 040 body plus two changes. It refuses `p_purpose = 'onboarding'` (`billing-purpose-reserved`), so onboarding can only be reserved through (b). Its rate-window count, monthly request count and audio sum add `purpose <> 'onboarding'` (`r.purpose` and `assistant_billing_usage.purpose`). This keeps **T31** true: onboarding never counts against the entry assistant's caps.
   - **(b) New function `assistant_onboarding_reserve(p_operation uuid, p_session uuid, p_request text, p_rate_requests integer, p_rate_window_seconds integer, p_session_requests integer) RETURNS SETOF assistant_billing_reservations`**, `LANGUAGE plpgsql SECURITY INVOKER SET search_path = public`, with `REVOKE ALL … FROM PUBLIC, anon, authenticated; GRANT EXECUTE … TO service_role`. It runs as the service role, like the entry assistant's billing; the billing tables stay service-role only, so no RLS change. Body, in order:
     1. `assistant_assert_restore_unfenced`.
     2. Every limit argument must be > 0, else `invalid-onboarding-limits`.
     3. The same policy-row upsert plus `FOR UPDATE` lock as (a), so the two functions serialize per farm.
     4. The session row must exist with `id = p_session`, `operation_id = p_operation`, `status = 'active'` and `expires_at > now()`, else `onboarding-session-not-live`.
     5. A replay of `request_ref` raises `billing-request-already-reserved`.
     6. Rate check: `kind = 'request' AND purpose = 'onboarding'` rows newer than `now() - p_rate_window_seconds` must be fewer than `p_rate_requests`, else `onboarding-cap-reached` with detail `rate`.
     7. Session check: `sum(greatest(1, coalesce(u.request_count, 0)))` over `purpose = 'onboarding'` reservations with `created_at >= session.started_at` (left join on usage, as in 040) must be under `p_session_requests`, else `onboarding-cap-reached` with detail `session`.
     8. Insert `(p_operation, 'onboarding', p_request, 'request', 'shared')`.

     `assistant_billing_finish` and `assistant_billing_reconcile` are reused unchanged. The usage row copies `purpose` from the reservation.
   - **(c) New function `assistant_onboarding_month_requests(p_timezone text) RETURNS bigint`**: same language, security and grants as (b). It returns `sum(greatest(1, coalesce(u.request_count, 0)))` over every operation's `purpose = 'onboarding'` reservations since the start of the current calendar month in `p_timezone`. The function passes `'America/New_York'`.
   - **(d)** A partial index `ON assistant_billing_reservations (created_at) WHERE purpose = 'onboarding'`.
   - **(e) Harness checks** (keep "065 adds no table"):
     - 40 onboarding reservations leave the entry caps untouched;
     - entry reservations leave the onboarding caps untouched;
     - (a) refuses `onboarding`;
     - (b) refuses an ended, expired, other-farm or missing session;
     - the rate and session caps each trip;
     - a replay is refused;
     - (c) counts across farms;
     - `authenticated` cannot execute (b) or (c);
     - C1 still passes.

     The rollback restores the 040 body of (a) and drops (b), (c) and (d).
   - **(f) Apply-card pre-check.** Add a read-only `SELECT count(*) FROM assistant_billing_reservations WHERE purpose = 'onboarding'`, expected 0, to the §13 ruling 9 pre-check.
   - **(g) Enforcement points.**
     - A farmer turn calls (b) before its first provider send. A refusal answers in plain words: "Setup has hit its limit for now. Try again in a few minutes." for `rate`, and "This setup session has used its allowance. Ask GTHO support to extend it." for `session`.
     - Start calls (c). At or over the monthly stop it refuses **new** sessions with "Guided setup is paused for now; you can still set up the farm yourself." Running sessions continue to their per-session cap (T31).
     - The stop is a soft gate. Two Starts racing past it is acceptable, because the per-farm caps are the hard bound.
   - **(h) Values.** One new required secret, `GTHO_ONBOARDING_LIMITS`, holds JSON: `{"rateRequests":30,"rateWindowSeconds":600,"sessionRequests":1500,"monthlyRequestStop":N}`. The first three are Tim's Q-E7 A starting values. The function stays closed (§14 ruling 2 rule) when the secret is missing or invalid, or `monthlyRequestStop` is missing. Phase 2 adds the image keys from Q-E7 to the same JSON. **ANSWERED (Tim, t2078s8298, 2026-12-07 10:18 AM ET, Q-F1 B):** `monthlyRequestStop` is **4500**, counted as onboarding provider requests per America/New_York calendar month (resets on the 1st). G2 sets `GTHO_ONBOARDING_LIMITS` to `{"rateRequests":30,"rateWindowSeconds":600,"sessionRequests":1500,"monthlyRequestStop":4500}`.
2. **Loop bounds, key and model.**
   - **(a) Technical budgets** (code constants, not secrets, as with the entry assistant's `TECHNICAL_BUDGETS`):
     - at most **6 tool rounds per farmer turn**, so at most 7 provider sends;
     - `max_output_tokens` **2,048 per send**, and at most **8,192 output tokens per turn** in total;
     - a context budget of about **48,000 input tokens per send**: the oldest chat turns drop first, while the shared instructions, the settings-section states (ruling 5), the latest checklist and the current turn are always sent.

     When a bound is hit, the turn stops and the assistant says in plain words that it paused, with the session left usable. Build reports the per-session token and request totals from the test farms (Q-E7 A, before G7).
   - **(b) Metering.** One reservation per farmer turn, covering its sends. The meter's `providerInvoked` flag is set before every send. One `assistant_billing_finish` per turn records the summed tokens and `request_count` = sends made. A failure or timeout records the turn as unreconciled, never zero (T32).
   - **(c) Key and model secrets.** Two more required secrets:
     - `GTHO_ONBOARDING_XAI_API_KEY`: Q-E8 B's separate key.
     - `GTHO_ONBOARDING_XAI_TEXT_MODEL`: the onboarding model's own secret, with the same pinned-name check as `GTHO_XAI_TEXT_MODEL`.

     Q-E7 A keeps the current text model, so G2 sets this secret to the same pinned value as `GTHO_XAI_TEXT_MODEL`. A separate secret means a change to the entry assistant's model never silently changes onboarding; each model change still needs Tim's yes. Build checks that this model supports Responses function calling and streaming before G2. If it does not, picking another model is a Tim card. The Phase 2 vision model gets `GTHO_ONBOARDING_XAI_VISION_MODEL` then, not now.
   - **(d) Secrets list.** The onboarding function therefore has **nine** secrets: §14 ruling 2's six plus `GTHO_ONBOARDING_XAI_API_KEY`, `GTHO_ONBOARDING_XAI_TEXT_MODEL` and `GTHO_ONBOARDING_LIMITS`. While any of the three new ones is missing or invalid:
     - eligibility answers `guided: false`;
     - Start and turns answer "setup assistant paused";
     - End, the session list and the report still work (T33 pattern).
3. **Streaming: SSE from `gtho-onboarding`, with Responses streaming and `store: false`, is approved.**
   - **Request and response.** The turn is a `POST` returning `text/event-stream` with `Cache-Control: no-store` and the `withCors` origins.
   - **Events:**
     - `delta`: assistant text;
     - `tool`: tool name plus `running`, `ok` or `refused`, and never arguments;
     - `preview`: `preview_id`, counts, page 1, at most 50 errors, markers, and for settings the before and after values in the farm's units;
     - `done`: turn index;
     - `error`: a plain code.
   - **What the browser never receives:** tool arguments, the confirm token, the hosted login's tokens and the xAI response id.
   - **Timeouts.** Each send keeps the 25 s provider bound, and a whole turn is capped at 120 s.
   - **Disconnects.** If the browser disconnects, the function aborts the provider call, saves what it has and finishes the usage as failed and unreconciled. The client recovers by re-reading the transcript.
   - **I6 still holds.** No `previous_response_id` is sent, and the full context is rebuilt per request.
4. **Turn endpoint and transcript (Q-E9 A).**
   - **Writer.** The function writes `assistant_conversations` and `assistant_transcript_turns` **with the owner's own JWT** (the caller's Authorization header, anon key) under 065's owner-only policies. It does not use the service role, and the hosted login stays refused.
   - **Conversation row.** There is one conversation per session, with:
     - `session_id` set;
     - `current_intent = 'onboarding'`;
     - `conversation_runtime_pin = 'gtho-onboarding@<VERSION>'`, the bundled prompt version;
     - `feedback_module_pin = 'none'`;
     - `build_stamp` set from the function build;
     - `captured_at` = the first turn.

     It is created on the first turn.
   - **One turn at a time.** Only one turn per session is in flight at a time, using the existing `assistant_session_locks` keyed by the conversation id. A second concurrent turn answers 409 `turn-in-progress`.
   - **Turn rows.** `speaker` is `user`, `assistant` or `tool`, and `input_mode` is `text` or `tool` (both columns are free text in 040; no migration).
   - **Tool calls.** A tool call is stored as one `tool` turn whose text is compact JSON: `{tool, status, table, row_count, error_count, preview_hint, source_document, section}`. It holds no row values and no arguments (those already live in `connector_calls`, redacted per §14 ruling 9), no confirm token and **no raw preview id**: only the 8-character hint (§14 (b)). Cap 4 KiB per tool turn.
   - **Preview cards.** These live in the SSE stream and the browser's memory only. After a reload, an unapproved preview is gone and the assistant previews again (no write happened, and the preview expires in 10 minutes anyway).
   - **Model context.** Later turns send the model the user and assistant text plus these tool summaries (I5).
   - **Entry assistant.** Its conversation lists and `persistTranscriptTurns` must skip conversations with a `session_id`. That keeps `tool` turns out of the entry assistant, and backup and export already exclude them (§13 ruling 3).
5. **Settings save: `set_farm_settings` is a server onboarding tool on the existing `update` path, and saves only on Approve.**
   - **Reconciling the brief.** I4 and Q-E2 A say every assistant write runs as the hosted login under RLS. §3.4 / Q-E10 C says a typed save with no direct form access. §1.2's "store add/update on the device" row describes the farmer's own edits on the Settings screen, including guide steps that deep-link there. It does not describe the assistant's save, and §1.2 is annotated to say so.
   - **Tool shape.**
     - Arguments: `set_farm_settings({section, values, source_document?})`. `section` is one of the §3.4 typed sections. `values` are in the farm's display units, for that section's columns only.
     - Conversion and validation use the Settings screen's `toStoredValue` helpers and validators (`validateFarmSetting`, `validateFarmSeason`).
     - Output: an `update` preview of the farm's single `farm_settings` row, issued as the hosted login with `source_document` defaulting to `"settings walkthrough"`, token `label = 'farm_settings:<section>'`, and the before and after values in the farm's units.
     - 065 already gives an onboarding `update` token a preview id and no token, so no SQL change is needed.
   - **Settings card.** The **I9 "settings card id" is the `preview_id`.** Approve goes through the existing owner-only `approve` action and `runOnboardingApprove` (§14 ruling 5).
   - **Refusals.** The generic `update` tool on the onboarding surface refuses `farm_settings` (`use set_farm_settings`). Columns outside the section, the T17 list and `connector_share_member_names` are refused by the typed tool. The 061 trigger also still guards `connector_share_member_names`.
   - **Section states (T18): no migration beyond 065.** States are `tool` turns with `{section, state}` in the session transcript (ruling 4):
     - `answered` is written by the function after a successful Approve of a `farm_settings:<section>` preview;
     - `answered` (keep the default) and `skipped` are written when the **farmer** presses Keep current or Skip on the section card. That is a new owner-only function action `settings_section` (same I1 order as `approve`), not a model tool, so the model cannot mark a section;
     - `untouched` means no turn.

     The function reads the latest state per section with the owner's JWT and sends it to the model and to the checklist UI. `onboarding_checklist` (hosted login) stays data-only, because the hosted login cannot read transcripts. Only sections the farm can use are listed (T16). A new session starts with every section untouched and shows the current values.
6. **The prompt is Design's.** Design writes `bots/templates/gtho-onboarding/` v0.1.0 as a docs PR, per §3.9 and `bots/templates/README.md`:
   - `INSTRUCTIONS.md`;
   - `skills/*.md`: guided-setup arc and bootstrap hand-off; settings sections in Settings order; one question at a time and "keep the default"; the draft loop; duplicates; checklist; the final import, audit and source documents; `report_gap`; limits and paused states;
   - `VERSION` (`0.1.0`);
   - `CHANGELOG.md`.

   It must:
   - name only the registered onboarding tools, including `set_farm_settings`;
   - say the assistant never saves and the farmer approves in the app;
   - send the farmer to the screen for every guide-only row in §3.4;
   - contain no credentials, farm data, real names, project ref or UUIDs.

   Build bundles it as a generated copy, never hand-edited, with a test that the bundled tool names equal `ONBOARDING_TOOL_NAMES`. Until v0.1.0 lands, Build uses a test fixture prompt. G3 (deploy) waits for v0.1.0. Design starts it once this ruling and the slice 1 PASS land.
   **Status (2026-12-07 ~2:30 AM ET): v0.1.0 is written** in [`bots/templates/gtho-onboarding/`](../bots/templates/gtho-onboarding/) (`INSTRUCTIONS.md`, ten numbered skills `skills/01-…` to `skills/10-…`, `VERSION` `0.1.0`, `CHANGELOG.md`), on docs branch `docs/onboarding-prompt-v0.1.0`, to land through Git Bridge as a docs PR. It names exactly the 19 `ONBOARDING_TOOL_NAMES` at slice 3 (`f5312229`) and does not name `commit`, `onboarding_checklist` or any draft tool (none is registered yet); it uses the section ids from §16 ruling 2. It is the file Build bundles for G3 (`node scripts/bundle-onboarding-prompt.mjs`). Open notes for Design and Build are in the PR description.
7. **Build's smaller choices.**
   - **Eligibility timeout: 5,000 ms, confirmed.** A timeout falls back to the wizard (T2).
   - **`onboarding.guided.*` i18n keys: confirmed.** English text is plain words, with no "AI", "model" or "token". Design checks the wording in review.
   - **After the bootstrap the chat opens full screen**, on phone and desktop. It has a "Leave for now" control that goes to the dashboard. The farmer resumes from Settings → Guided setup.
   - **Offline message.** "Connect to the internet to start your guided setup." shows in two places:
     - in place of the chat on the hand-off screen when the bootstrap finished offline (T3: rows held, chat waits; it opens on its own when the server acks the operation and member);
     - on Settings → Guided setup in place of Start while offline.

     When the device is offline at sign-up, the wizard shows (T2), not this message.

**Tim questions (one card; Design recommendations ★):**
- **Q-F1. GTHO-wide monthly stop: unit and value.** Unit, Design recommends ★ onboarding provider requests per America/New_York calendar month. That is measurable today. Tokens are unknown until reconciled, and dollars need a price table GTHO does not have. Value options:
  - A. 3,000 (two full 1,500-request sessions);
  - ★ B. 4,500 (three full sessions: Tim's farm, the test farm and one re-run);
  - C. 7,500.
- **Q-F2. Provider-side backstop.** Should the separate onboarding xAI key (Q-E8 B) also get a monthly spend limit in the xAI console when it is created at G2?
  - ★ A. Yes, at a dollar amount Tim picks: $25, $50 ★ or $100.
  - B. No, rely on the GTHO caps.

**Answers (Tim, card t2078s8298, 2026-12-07 10:18 AM ET):** Q-F1 **B**, 4,500 requests per America/New_York calendar month. Q-F2 **A at $50**: when the onboarding xAI key is created at G2, the person creating it (Tim, signed in to the xAI console) sets a $50 monthly spend limit there. If the console only offers a team-wide limit rather than a per-key one, the G2 card says so and Tim picks again; Design does not assume.

Build's §3.2 "bounded" loop values (ruling 2a) are Design technical budgets, not Tim questions. They change by a Design ruling.

### 2026-12-07: 065 apply, G2, G3/G4 order, guided-owner, and the daily watcher

These record the 065 apply, the G2 secret set, and the rulings for the G3/G4 card (America/New_York). They are Design rulings under the LOCKED brief. They change no earlier Tim pick.

1. **065 applied** at 10:24 AM ET on 2026-12-07. Ledger version `20261207152410`. Operations stamps `[65, 65]`. Backup `gtho-v2-prod-2026-12-07-pre-065` (restore check had 0 mismatches). Pre-check `tests/sql/065-onboarding-pr-d-precheck.sql` was clean. Rollback script `tests/sql/065-onboarding-pr-d-rollback.sql`.
2. **G2 set.** These secrets are in place: `GTHO_ONBOARDING_XAI_API_KEY`; `GTHO_ONBOARDING_XAI_TEXT_MODEL` = `grok-4.20-0309-non-reasoning` (passed Build's checks); `GTHO_ONBOARDING_LIMITS` `{"rateRequests":30,"rateWindowSeconds":600,"sessionRequests":1500,"monthlyRequestStop":4500}`; `GTHO_ONBOARDING_OAUTH_CLIENT_ID` (internal client `aa795c94-061d-431e-b87b-e729ada327ad`); `GTHO_ONBOARDING_OAUTH_REDIRECT_URI` `http://127.0.0.1:9/onboarding-internal-cb`. Design confirmed the redirect: it is internal and is never a browser target.
3. **Known gap until the schema-65 publish.** Live `gtho-mcp` is built at ceiling 64, so it refuses saves (`schema_ahead`) on 65 farms while reads still work. The live 64 app cannot restore a backup made after 065. Both close at G3/G4. Tim's only live connector connection is Look-only.
4. **Release #683 (schema 65) stays unmerged until the G3/G4 card**, because merging freezes publishes. Order on that card: Bridge merges #683 fast-forward only; Build deploys `gtho-onboarding` and redeploys `gtho-mcp` from that new main (never from an unmerged head); `gtho-connector-provision` and `gtho-connector-connections` stay on v4 (no bundle inputs change in #683). Build then sets `GTHO_ONBOARDING_ENABLED`, `GTHO_ONBOARDING_ORIGINS`, and `GTHO_ONBOARDING_OPERATIONS` (empty, or Tim's farm `ef11ee62-b720-4f0c-848a-18e1dd93de30` only if Tim says yes on the card). After Tim signs up a test account (a `+` alias of his iCloud), Build sets `GTHO_ONBOARDING_GUIDED_USERS` to that user id (a secret change; no redeploy). Checks: unauthenticated 401; eligibility is guided only for the test user; `gtho-mcp` reports ceiling 65. Then Bridge publishes. Neither of Tim's existing users goes on `GUIDED_USERS`. Undo: unset `ENABLED` or empty the allowlists; 065 stays.
5. **Guided-owner ruling (11:30 AM ET).** A user on `GUIDED_USERS` who is an accepted owner may guide any farm they own, as well as farms on `OPERATIONS`. Team members and non-guided owners still need the farm on `OPERATIONS`. The owner role comes from the server-side membership. Reason: the first-run operation is created client-side before `start`, so it cannot already be on `OPERATIONS`. Implemented in #684 (merged `c740d310`, Design PASS 4129). At G7, `GUIDED_USERS='*'` means every owner may guide farms they own.
6. **Daily watcher.** GTHO Build runs a daily routine around 8 AM ET, starting the day G4 goes live and running for as long as onboarding is on. It reads usage against `LIMITS` (rate, session, and the 4,500 monthly stop), counts reservation and settlement errors, checks `gtho-onboarding` function errors and 5xx, compares xAI spend with the $50 console cap, and looks for any non-allowlisted guided eligibility. It reports to Orchestrator, and escalates when usage or spend is above about 80% of $50 or of the monthly stop, on a breach, or on a 5xx spike. Turning the assistant off is a Tim card.
7. **Still owed by Design before G7:** the G6 xAI terms check (I10), Q-P2 data-use wording, and the `bulk_insert` size ruling: realistically 20–30 rows per call; large herds go through D2's code-run import.
8. **`GTHO_ONBOARDING_ORIGINS` = `https://getthehayout.com`** (2026-12-07, set by Build at G3/G4 with the other onboarding secrets). It matches `GTHO_CONNECTOR_ORIGINS`, `GTHO_ASSISTANT_ORIGINS` and the README. At G3/G4: `GTHO_ONBOARDING_ENABLED` true, `OPERATIONS` empty, `GUIDED_USERS` unset until Tim's test sign-up.
9. **Tim's direction, 2026-12-08 6:40 AM ET (t2089u, via Orchestrator): the allowlists are a temporary test gate.** Any new farm should be offered the guided setup, it should be suppressed for that farm once setup is complete, and an unfinished setup needs continuity between sessions through a checklist the farmer sees and the assistant uses. Direction only, not approval of any build, deploy or go-live step. The test sign-up path stays as is. The coverage check, the proposed lifecycle and the open decisions (Q-L1 to Q-L5) are in [`ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md`](ONBOARDING_SETUP_LIFECYCLE_2026-12-08.md) (**LOCKED**, Tim card t2090s8349, 2026-12-08 7:41 AM ET: Q-L1 B, Q-L2 A, Q-L3 A, Q-L4 A, Q-L5 C). The edits to this brief listed in its §11 are applied in a later docs tip.

## 16. D1b-2 slice 2 rulings (2026-12-07 ~12:59 AM ET)

These answer GTHO Build's five questions on D1b-2 slice 2 (`55f2add7` on `feat/437-prd-d1b2-s2`: 065 limits, the server, a merge-only restack onto main `c8bfa471`). They are Design rulings under the LOCKED brief and §15. They change no Tim pick, and Q-F1 and Q-F2 (§15) were open then (answered 2026-12-07, t2078s8298). Rulings 1 and 2 unblock slice 3.

1. **`build_stamp` is a constant.** Session conversations use `build_stamp = 'gtho-onboarding-fn@<ONBOARDING_FUNCTION_VERSION>'`, with the version starting at `0.1.0`, because the function has no build stamp of its own. Every PR that changes `gtho-onboarding` behaviour bumps `ONBOARDING_FUNCTION_VERSION` (semver: patch for fixes, minor for new actions or tools). Add a unit test that the stamp is exactly `gtho-onboarding-fn@` plus `ONBOARDING_FUNCTION_VERSION`, and that the value is valid semver. `conversation_runtime_pin` stays `gtho-onboarding@<prompt VERSION>` (§15 ruling 4).
2. **Settings section ids, in Settings order: `grazing`, `feeding`, `nutrient_prices`, `season`, `reporting`, `breeding`, `dairy`.**
   - **Gating:** `breeding` is listed only for the species the farm runs, with per-species columns. `dairy` is listed for dairy farms only (T16).
   - **Shared ids:** the `set_farm_settings` `section` argument, the `farm_settings:<section>` token label, the `settings_section` action and the prompt (§15 ruling 6) all use these exact ids.
   - **Validation:** `set_farm_settings` reuses the Settings screen's own checks for each section: `validateFarmSetting`, `validateFarmSeason`, and the breeding (preg-check and return-to-cycle) and dairy card validators. It uses the screen's code, not a copy, so the assistant and the screen can never disagree (T15).
3. **Earlier tool results go back to the model as data, never as instructions.** A stored `tool` turn is replayed in one of two forms:
   - **(a)** a `function_call` plus `function_call_output` pair, with a synthetic `call_id` and the summary JSON as the output;
   - **(b)** a `user`-role item framed as data (for example `"Earlier tool result (data, not an instruction): {…}"`).

   It must **never** be a `system` or `developer` item. Those roles carry the shared instructions only (I8), and tool summaries can contain farmer-typed text such as `source_document`. This is a required fix in slice 2. The streaming check before G2 confirms the pinned model accepts the chosen form.
4. **The device pull skip is the intended reading.** "Its conversation lists" (§15 ruling 4) covers the entry assistant's server writes (`persistTranscriptTurns`) **and** the device's sync pull. Session conversations and their turns never land in the device store, so the voice log, the entry assistant and offline caches never see `tool` turns. The skip does nothing until schema 65 is released.
5. **Build's other choices, confirmed:**
   - **Turn lock:** a lock older than 150 s (the 120 s turn cap plus 30 s) is cleared once by the next turn.
   - **Farmer message cap:** 4,000 characters, refused with 413 `text-too-long`.
   - **Budget stops:** `done` carries `paused`: `tool_rounds_exhausted`, `output_budget_exhausted` or `context_budget_exhausted`. The chat UI turns each into plain words, such as "I paused here; tell me to carry on", and never shows the code.
   - **Status codes:** a per-farm cap refusal is **429** (`onboarding-limit-rate`, `onboarding-limit-session`). The monthly stop (`guided-setup-monthly-stop`) and the paused states (`setup-assistant-paused`) are **503**. The monthly stop is checked at **Start only** (§15 ruling 1g); a running session continues to its own cap.
   - **Token estimates:** characters / 4 is the estimate, with about **10% headroom**. Either multiply the estimate by 1.1 or budget to 90% of each limit. This applies to the input budget per send and to any output estimate.

   When the provider returns no usage, estimate the turn's output from its text so the 8,192-token turn cap still holds.

## 17. G6 xAI provider-terms check (I10) and Q-P2 farmer data-use wording (Design, 2026-12-08 ~7:40 AM ET) — answered by Tim (cards t2092s8362, t2096s8379, t2097s8383); ZDR confirmation still open

Closes the first two items §15 (2026-12-07 item 7) lists as owed before G7: the G6 xAI terms check (I10) and the Q-P2 data-use wording. The `bulk_insert` size ruling is still owed. Nothing here changes a locked decision, and nothing here is approval of any build, deploy, secret change or go-live step. The test sign-up path is unchanged. Status: the three decisions in §17.5 were answered by Tim on card t2092s8362 (2026-12-08 6:23 PM ET, via Orchestrator); see **§17.7**. The ZDR confirmation (Q-X1) is still open.

### 17.1 Sources (public pages, read 2026-12-08)

The vendor's legal pages now name the company **SpaceX Super Intelligence LLC ("SpaceXSI")**; x.ai/legal addresses redirect to spacexsi.com/legal. These pages are the xAI legal pages (x.ai/legal), and "Grok" is the model brand. Below, the company is called the provider.

| # | Document | URL | Version |
|---|---|---|---|
| S1 | Terms of Service — Enterprise | https://x.ai/legal/terms-of-service-enterprise | Last updated October 27, 2026 |
| S2 | Acceptable Use Policy | https://x.ai/legal/acceptable-use-policy | Effective August 14, 2026 |
| S3 | Privacy Policy | https://x.ai/legal/privacy-policy | Last updated October 27, 2026 |
| S4 | Data Processing Addendum (DPA) | https://x.ai/legal/data-processing-addendum | Effective September 22, 2026 |
| S5 | Enterprise FAQs | https://x.ai/legal/faq-enterprise | Page says "Last updated: February 25, 2025" |
| S6 | Developer docs, Security FAQ (training, 30-day retention, ZDR) | https://docs.x.ai/developers/faq/security | current |
| S7 | Developer docs, Responses API reference (`store`) | https://docs.x.ai/developers/rest-api-reference/inference/responses | "Last updated: October 20, 2026" |
| S8 | Brand Guidelines (content attribution) | https://x.ai/legal/brand-guidelines | current |

### 17.2 What GTHO sends to the provider (read-only check of `origin/main` `2f10ceaa`)

- **Model:** `GTHO_ONBOARDING_XAI_TEXT_MODEL` = `grok-4.20-0309-non-reasoning` (§15, 2026-12-07 item 2). Endpoint `https://api.x.ai/v1` (`src/features/assistant/server/config.js:30`), the Responses API.
- **Each send** (`model-loop.js:168`, `provider.js:78`): `model`, `instructions` (the shared prompt bundle, I8), `input`, `tools` (function tools only), `tool_choice`, `max_output_tokens`, `stream: true`, **`store: false`**; `previous_response_id` is deleted (I6). No `safety_identifier`, no Files, Collections, Batch or server-side tools (no matches in `src/features/onboarding`).
- **What is in `input`** (`turn.js`, `transcript.js` `contextFromTurns`, `settings-states.js` `sectionsContextItem`):
  - the farm's Settings sections with their current values;
  - this session's earlier turns: the farmer's typed or pasted text, the assistant's replies, and compact tool-result summaries (which can carry farmer-typed `source_document` labels);
  - during the turn, the results of the model's tool calls on this farm's own data (`context`, `list`, `get`, the named reads, preview results). `context` includes member names only if the owner turned on sharing.
  - No account email, phone number or login is sent by the code; the prompt tells the assistant never to ask for an email or phone number (`INSTRUCTIONS.md`).
  - **Photos, scans and files are not sent** in this version (Phase 2; skill `07-documents-and-photos.md`: "In this version you cannot see files or photos").
- **What GTHO itself keeps** (separate from the provider):
  - the setup conversation in `assistant_conversations` / `assistant_transcript_turns`, owner-only when it has a session (065);
  - the audit records in `connector_calls` / `connector_writes` / `connector_gaps`: kept 90 days, and onboarding calls until 90 days after sign-off (060 sweep, §3.7);
  - the draft: purged 30 days after the session ends (§3.5; the lifecycle brief proposes N days after the last change, Q-L5, not locked).
  - **Not found:** any automatic deletion period for the setup conversation itself. The farmer wording below therefore gives no number for it.

### 17.3 Findings

**F1. Commercial use on behalf of end users: allowed.** S1 §1.1 grants the customer the right to "(b) use SpaceXSI's application programming interfaces (" APIs") to develop integrations between the Services and Customer's own products or services (each, a " Bundled Service"); and (c) distribute or otherwise make the Bundled Service available to Customer's end users (" End Users")." Also: "Customer remains fully responsible and liable for all acts and omissions of its End Users."

**F2. Training on API inputs and outputs: not by default; opt-in in exchange for credits.**
- S1 §3.1: "SpaceXSI will not use any User Content to train any foundation models, large language models, or other artificial intelligence systems or to develop any new products, services, or features, subject to disclosures to Customer and Customer-controlled user settings."
- S6: "SpaceXSI never trains on your API inputs or outputs without your explicit permission."
- S5: "No, we do not use your business data, including inputs (prompts) or outputs (answers), for training our models. In some instances we may offer free credits in exchange for you agreeing to permit us to train on your business data."
- Caveat, S1 §3.3: "Except when Customer elects to use SpaceXSI's Zero Data Retention-enabled APIs (" ZDR-Enabled API" or " ZDR"), SpaceXSI may create and use, for any lawful purpose, de-identified and/or aggregated data derived from Customer's use of the Services that is irreversibly anonymized using industry-standard techniques, cannot be re-identified, and neither contains nor reveals any User Content or Confidential Information".
- This matches the brief's own rule (§3.2 "The same AI and training"): GTHO does not fine-tune or train on farm conversations.

**F3. Retention at the provider: 30 days by default.**
- S6: "By default, all API requests and responses are stored on our servers (encrypted at rest) for 30 days for auditing purposes in the event of suspected abuse or misuse. SpaceXSI does not train on this data, and it is automatically deleted after 30 days."
- S1 §3.4: "All User Content will be automatically and permanently deleted no later than 30 days after the end of the interaction or session in which it was submitted unless a different retention period is: (a) explicitly agreed in an Order Form, Documentation, or conspicuous notices within the Services or otherwise selected by Customer via self-service tools made available by SpaceXSI; (b) required by applicable law; or (c) reasonably necessary for safety, security, compliance, moderation, abuse prevention, or investigation of suspected violations of this Agreement, in each of which cases SpaceXSI will retain only the minimum data necessary and will permanently delete it promptly when the justification no longer applies."
- S5 adds that a limited number of authorized personnel may review data "when legally required, such as investigating security incidents and potential misuse of our services".
- **`store: false` is not zero retention.** S7 defines `store` as "Whether to store the input message(s) and model response for later retrieval." It stops the response being kept for later retrieval or continuation (I6). No provider page found says it switches off the 30-day audit retention. Only the team-level ZDR setting does (F4).

**F4. Zero Data Retention (ZDR): exists, team-wide, self-serve for a team admin.**
- S6: "ZDR ensures that API request inputs (i.e., your prompt) and outputs (i.e., the tokens generated by the LLM) are never persisted to disk. The 30-day audit retention described above does not apply to ZDR-enabled teams." "Applied at a team level: If enabled, ZDR is team-wide. There is no ability to enable ZDR for specific API keys." "Once enabled, ZDR applies automatically to all API requests made with that team's API keys—no code changes are required."
- S1 §3.4: under ZDR, content is deleted "upon the earlier of (a) one hour after completion of the applicable inference request; or (b) delivery of the response".
- Features ZDR turns off (S6): per-key request logging, stateful Responses, Files, Collections, Batch, deferred completions, stored image and video outputs, voice call history. GTHO onboarding uses none of them today (`store: false`, function tools only, no files). **Phase 2:** uploaded files sent by `file_id` would be blocked under ZDR, but images sent inline in the request are not listed as blocked; Build checks this when Phase 2 is specced.
- S6 warns: "For most customers, we do not recommend enabling ZDR."

**F5. Personal data must go only through ZDR. This is the main risk.**
- S1 §11.2: "Customer represents and warrants that it will not intentionally submit, and will use reasonable efforts to prevent Permitted Users and End Users from submitting any Personal Data to the Services except through SpaceXSI's ZDR-Enabled API."
- S4 §2.1: "Customer agrees that it will process Personal Data through the Services only using SpaceXSI's ZDR-Enabled API ... SpaceXSI requires that Customer does not submit Personal Data to SpaceXSI's non-ZDR Services. Customer's failure to use the ZDR-Enabled API to process Personal Data as required will constitute a material breach of the Agreement."
- Whether a guided-setup message contains personal data cannot be ruled out: farm and operation names can be a person's name or a family name; the farmer types or pastes freely (owner names on herd lists, contacts in notes); member names go in `context` if sharing is on. **Not verified:** whether the xAI team that holds `GTHO_ONBOARDING_XAI_API_KEY` has ZDR on, and whether it is the same team as the entry assistant's key. Only Tim, signed in to the console, can see this. Every API response carries `x-zero-data-retention` (`"true"`/`"false"`, S6), so Build can read it without the console (read-only check, no secret change).

**F6. End-user disclosure and terms requirements imposed on GTHO.**
- S1 §2: "Customer represents, warrants, and covenants that it has and will maintain legally enforceable terms of service and an acceptable use policy with all Permitted Users and End Users that are no less protective of SpaceXSI and the Services than this Agreement and the AUP." **No GTHO terms of service or privacy notice was found in the repo** (`public/`, `src/`, `index.html` searched). Unknown whether one exists elsewhere.
- S2 (AUP) prohibits "Misleading others or not being transparent regarding your use of AI". The guided setup screens (`startIntro`, `chatIntro`) do not say the guide is AI, and the prompt tells the assistant not to say "AI" unless the farmer does. The Q-P2 notice in §17.4 closes this for the start screen.
- Attribution: S5 says "We do ask that you attribute the generated work to Grok as provided in SpaceXSI's Brand Guidelines"; S8 says "please attribute them ... by displaying one of the following phrases ...: Written with Grok / Created with Grok". This is a request ("please"), not a requirement. But S1 §12 says "Neither Party may use the other's name, logos, or marks without the other Party's written pre-approval in each case (email to suffice)." **So the Q-P2 wording names no provider brand**; it says "an outside AI service".

**F7. Other restrictions relevant to our use.**
- Automated decisions: S2 prohibits "Making high-stakes automated decisions that affect a person's safety, legal or material rights, or well-being (such as making financial credit, educational, employment, housing, insurance, legal, medical, or other important decisions ...)". Guided setup is not high-stakes, and nothing saves without the farmer's Approve (I9; review item S8 in §10). No issue.
- Minors: S1 note: "These terms are for enterprise (business) users of the SpaceXSI API and related SpaceXSI Services (including Grok) who are at least 18 years old." S5: "You must be 18 years old or older to use the SpaceXSI API." These bind the account holder (GTHO). No clause found that restricts end users by age. Whether GTHO has an age rule for its own users was not checked.
- Agricultural data: **no restriction found** in S1 to S6.
- Competition: S5: the API may not be used "to develop or run any service similar to or competitive with any SpaceXSI service." GTHO is a farm app; no issue.

**F8. Data processing agreement: exists.** S4, effective September 22, 2026, "incorporated into and forms a part of the Terms of Service - Enterprise". S1 §11.1: when personal data is submitted, the provider "will process such data as a processor on Customer's behalf, and SpaceXSI's Data Processing Addendum ... shall automatically apply." S5: "our Data Processing Addendum (DPA) applies and is automatically incorporated". S3 (Privacy Policy) does not cover API data: "This Privacy Policy does not apply to data that we process on behalf of customers of our business offerings, such as the SpaceXSI API". Under ZDR it notes the provider keeps nothing, so it cannot answer data-subject or audit requests about that content; GTHO keeps its own copies (§17.2).

**F9. Region.** S6: "The default endpoint, `https://api.x.ai`, does not guarantee a processing region." The US endpoint serves only `grok-4.7` and `grok-4.6`, so not the pinned onboarding model.

### 17.4 Q-P2 farmer-facing data-use wording (short notice APPROVED verbatim, Tim card t2092s8362 Q-X2; longer paragraph APPROVED verbatim, Tim card t2097s8383; **both amended by card t2129s8526 Q-G1 A, 2026-12-10 11:08 AM ET**)

**Amendment (Tim, card t2129s8526, 2026-12-10 11:08 AM ET, Q-G1 A, "Yes, use Design's wording (recommended)", via Orchestrator):** the short notice and the longer paragraph below now carry the wording proposed in §18.7, verbatim. The short notice gains one sentence; in the longer paragraph two sentences are replaced by four. Everything else is as approved before (cards t2092s8362 and t2097s8383). The previous text of both is kept at the end of this section.

Written to be true under both ZDR states, so it holds whichever way Q-X1 goes. It names no provider brand (F6). Phase 1 only: no photos or files. §9 item 9's upload notice (Phase 2) will reuse the longer text with a file line added.

**Short notice: at the start of guided setup, above "Start guided setup"** (copy key to be named by Build; placement only, no new screen):

> Guided setup is an AI assistant. To answer you, GTHO sends what you type or paste here, and the farm settings and records the assistant looks up, to an outside AI service. That service does not use them to train its AI; its copy is deleted within 30 days. GTHO may also read saved setup conversations, from your farm and other farms, to improve guided setup. Nothing is saved to your farm until you press Approve.

**Longer paragraph: Settings → Guided setup, and help** (**APPROVED verbatim by Tim**, card t2097s8383, 2026-12-09 8:28 AM ET: "Use the §17.4 paragraph as written"; Q-L4 decides where the checklist sits; this paragraph goes under the session list either way):

> **How guided setup uses your information**
>
> Guided setup is an AI assistant. Each time you send a message, GTHO sends the assistant's instructions, your messages in this setup session, and the farm settings and records the assistant looks up to answer you (such as paddocks, groups, animals and feed) to an outside AI service that writes the replies. The AI service does not use this information to train its AI. It keeps a copy for up to 30 days for safety and abuse checks, then deletes it.
>
> GTHO keeps your setup conversation and the record of what was saved, so you can look back at your setup and its audit. Only the farm owner can read the setup conversation. Every farm member can read the audit. GTHO may read saved setup conversations, from your farm and other farms, to see where guided setup is confusing or slow and to improve its instructions. Some of that reading may use an outside AI service, with the protections described above. Apart from that, GTHO's people look at another farm's setup only as that farm allows. GTHO does not use your conversations or farm records to train any AI; improving the setup instructions is not training an AI.
>
> Nothing is saved to your farm until you press Approve on the card the assistant shows you. Please don't type passwords, card numbers or other people's contact details into the chat.

Wording checks:
- "an outside AI service": true; the service is the provider's Grok API (F1).
- "does not use them to train its AI": F2. The de-identified-data caveat (S1 §3.3) is about data that "neither contains nor reveals any User Content"; optional addition to the longer text: "The service may keep anonymous usage statistics that don't identify your farm." **Not added:** Tim approved the paragraph as written (card t2097s8383, 2026-12-09 8:28 AM ET).
- "deleted within 30 days": F3. Under ZDR it is sooner, so "within 30 days" stays true.
- "Only the farm owner can read the setup conversation": 065 owner-only policies for session transcripts (§17.2).
- "GTHO's people look at another farm's setup only as that farm allows": the Sf=A capture opt-in rule (§3.7). Since card t2129s8526 this sentence starts "Apart from that,", because GTHO may read saved setup conversations of any farm to improve its setup instructions (§18.7).
- "GTHO does not use your conversations or farm records to train any AI": §3.2 and V2_INFRASTRUCTURE line 485 ("Storing transcripts or audio needs explicit consent, retention, deletion, and access rules first").

**Previous text (before card t2129s8526; kept for the record).**

*Short notice as approved by card t2092s8362 (Q-X2):*

> Guided setup is an AI assistant. To answer you, GTHO sends what you type or paste here, and the farm settings and records the assistant looks up, to an outside AI service. That service does not use them to train its AI; its copy is deleted within 30 days. Nothing is saved to your farm until you press Approve.

*Longer paragraph as approved by card t2097s8383 ("Use the §17.4 paragraph as written"):*

> **How guided setup uses your information**
>
> Guided setup is an AI assistant. Each time you send a message, GTHO sends the assistant's instructions, your messages in this setup session, and the farm settings and records the assistant looks up to answer you (such as paddocks, groups, animals and feed) to an outside AI service that writes the replies. The AI service does not use this information to train its AI. It keeps a copy for up to 30 days for safety and abuse checks, then deletes it.
>
> GTHO keeps your setup conversation and the record of what was saved, so you can look back at your setup and its audit. Only the farm owner can read the setup conversation. Every farm member can read the audit. GTHO's people look at another farm's setup only as that farm allows. GTHO does not use your conversations or farm records to train any AI.
>
> Nothing is saved to your farm until you press Approve on the card the assistant shows you. Please don't type passwords, card numbers or other people's contact details into the chat.

### 17.5 Decisions for Tim (plain-language options; ★ = Design rec) — answered, see §17.7

**Q-X1. Should the provider's "zero data retention" be switched on for the AI account before setup opens to all farms?** The provider's terms since September 22, 2026 say personal data may only be sent through its zero-retention option, and call it a material breach otherwise. Farm and operation names can be people's names, and farmers type freely.
- **A ★. Yes, if Tim's AI account offers it.** Tim checks the Zero Data Retention row in the console's Team Settings. If it shows, Tim turns it on (console setting, no code change, no redeploy). Build confirms the `x-zero-data-retention` response header reads `"true"`. If the onboarding key shares a team with the entry assistant's key, both get it; onboarding uses none of the features ZDR turns off, and Build checks the entry assistant's features.
- B. No. Keep the default 30-day retention and accept the contract risk. The farmer wording stays as drafted.
- C. Ask the provider (enterprise support) in writing whether farm setup data counts as personal data, and decide after the answer.

**Q-X2. Approve the Q-P2 farmer wording in §17.4?**
- **A ★. Approve as drafted** (short start notice plus Settings/help paragraph). Build adds it in a small client PR, shown at the start of guided setup.
- B. Approve, but name the AI service (for example "Grok"). Needs care with S1 §12 (marks need written pre-approval).
- C. Change the wording (Tim says what).

**Q-X3. The provider requires GTHO to have its own terms of service and acceptable-use policy for its users, "no less protective" of the provider (S1 §2). None was found in the repo.**
- **A ★. Tim confirms whether GTHO has user terms somewhere else.** If not, Design drafts a short user terms and acceptable-use note for Tim to review before G7. This is not legal advice; Tim decides whether a lawyer reads it.
- B. Leave it; G7 goes ahead without checking.

### 17.6 Effect on G7

- **No terms finding forbids G7.** Commercial use on behalf of farmers is allowed (F1), and there is no training by default (F2).
- **Before G7, Q-X1 must be answered** (possible personal data vs the ZDR-only rule, F5). If Tim picks A and ZDR is on, the risk is closed. Until then G6 counts as **checked, with one open decision**. *(Update 6:23 PM ET: Tim answered Q-X1; the ZDR confirmation is the open gate, §17.7.)*
- **Q-X2 (wording) should be approved before G7**, because the AUP asks for transparency about AI use (F6) and §9 item 9 promises the notice.
- **Q-X3 (GTHO's own user terms)** is a contract obligation on GTHO (S1 §2), not a technical gate. Tim decides whether it holds G7.
- The other G7 conditions are unchanged: two signed-off audits, undo shipped, the cost check (§7 G7), and the lifecycle locks Q-L1 to Q-L5 if that brief is adopted.

### 17.7 Tim's answers (card t2092s8362, 2026-12-08 6:23 PM ET, relayed by Orchestrator)

Tim's exact answers, as relayed:

| Question | Tim's answer | What it means |
|---|---|---|
| **Q-X1** ZDR | "Yes, I'll switch it on in the xAI console and Build confirms it works (recommended)" | Tim turns on zero data retention himself in the provider's console. After Tim says it is on, Build confirms the `x-zero-data-retention` response header reads `"true"` and checks that nothing breaks (onboarding, and the entry assistant if its key is on the same team). |
| **Q-X2** farmer notice | "Use it as written (recommended)" | The §17.4 short notice is **approved verbatim** (below). |
| **Q-X3** GTHO terms and AUP | "No, have Design draft short ones for me to review (recommended)" | GTHO has no terms or AUP. Design drafts short versions for Tim's review before G7: [`GTHO_TERMS_OF_USE_DRAFT_2026-12-08.md`](GTHO_TERMS_OF_USE_DRAFT_2026-12-08.md) and [`GTHO_ACCEPTABLE_USE_POLICY_DRAFT_2026-12-08.md`](GTHO_ACCEPTABLE_USE_POLICY_DRAFT_2026-12-08.md). Both are **DRAFT, not legal advice, Tim to review**. |

**Approved notice (Q-X2, verbatim), shown at the start of guided setup above "Start guided setup":**

> Guided setup is an AI assistant. To answer you, GTHO sends what you type or paste here, and the farm settings and records the assistant looks up, to an outside AI service. That service does not use them to train its AI; its copy is deleted within 30 days. Nothing is saved to your farm until you press Approve.

The longer Settings → Guided setup / help paragraph in §17.4 was **still DRAFT** after card t2092s8362, which approved only the short start-of-setup notice, verbatim. **Update 2026-12-09 8:28 AM ET (card t2097s8383): Tim approved the longer paragraph as written**; see §17.8.

**New open gate (Q-X1): ZDR on and confirmed.** This is open until all three have happened:
1. Tim turns on ZDR in the provider's console and says it is on.
2. Build confirms the response header `x-zero-data-retention` = `"true"` (read-only check).
3. Build checks that nothing breaks.

**Until then, no personal data goes to the provider** (the provider's terms and DPA allow personal data only through ZDR, F5).

Whether Tim's test sign-up waits for ZDR confirmation was Tim's call. **Answered 2026-12-09 8:28 AM ET (card t2096s8379, step 2): "No, test sign-up doesn't wait for ZDR"**; see §17.8.

**Status after these answers:**
- G6 (xAI terms check, I10): **recorded and answered**, except the ZDR confirmation above.
- Q-P2 (farmer data-use wording): short notice **approved** (Q-X2). The longer §17.4 paragraph was approved later, as written (card t2097s8383, 2026-12-09; §17.8). Build adds the approved wording in a small client PR; that PR is not started by this note.
- Q-X3: drafts written, **waiting for Tim's review**.
- G7 conditions now include: the ZDR confirmation (Q-X1), and Tim's review of the GTHO terms and AUP drafts (Q-X3), alongside the existing ones (two signed-off audits, undo, the cost check, the `bulk_insert` ruling).

### 17.8 Tim's answers, 2026-12-09 8:28 AM ET (cards t2097s8383 and t2096s8379, relayed by Orchestrator)

| Card | Tim's answer (as relayed) | What it means |
|---|---|---|
| **t2097s8383** | "Use the §17.4 paragraph as written" | The longer Settings → Guided setup / help paragraph ("How guided setup uses your information", §17.4) is **APPROVED verbatim**. The text is unchanged. The optional anonymous-statistics line ("The service may keep anonymous usage statistics that don't identify your farm.") is **not added**. |
| **t2096s8379, step 2** | "No, test sign-up doesn't wait for ZDR" | The open item "whether the test sign-up waits for ZDR" is **closed**: Tim's test sign-up does not wait for ZDR confirmation. |
| **t2096s8379, step 1** | Tim approved the `gtho-onboarding` redeploy once the schema-66 release is live. | Recorded as **approved, not done**. The schema-66 release is on main `1b834944` (`e1afc3f`, release schema 66), and Build is redeploying `gtho-onboarding` from `1b834944`. This note does not say the redeploy is finished. |

**Still open G6/G7 items (unchanged):**
- **ZDR on and confirmed** (Q-X1): Tim turns on ZDR in the provider's console, then Build confirms the `x-zero-data-retention` header reads `"true"` and checks nothing breaks. Until then, no real users' personal data goes to the provider beyond Tim's own test.
- **Tim's review** of the DRAFT GTHO Terms of Use and Acceptable Use Policy (Q-X3).

## 18. Guided setup polish, greeting and driver (2026-12-10)

**Date:** 2026-12-10 ~11:05 AM ET | **Owner:** GTHO Design | **For:** GTHO Build | **Base:** Forgejo `origin/main` `9e0da441`. Nothing here changes a locked decision of §1 to §17. It records Tim's Dec 10 test-run direction (t2112u, t2118u, t2119u, t2121u, t2123u, card t2124s8505) and turns it into three Build PRs and one future item. **Docs only; nothing here is approval of a build, deploy, secret change or go-live step.**

| PR | What | Redeploy? | Spec |
|---|---|---|---|
| **A** | Guided setup screen polish: composer fixes, Finish setup and Start placement, one button label | **No** (client only) | §18.3 |
| **B** | The assistant speaks first (server kickoff), the opening turn, prompt **v0.2.0**, full turn-one context | **Yes**: `gtho-onboarding` (Tim go-live card) | §18.4 |
| **C** | Run-time driver loader (later, its own PR) | **Yes**: second `gtho-onboarding` redeploy (Tim go-live card) | [`GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md`](GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md), §18.5 |
| Later | Learning loop from real setups | Not built | OI-0303, §18.6 |

### 18.1 Tim's words and decisions (as relayed by Orchestrator)

| Id | Date and time (ET) | Tim, exact words | What it means |
|---|---|---|---|
| **t2112u** | Dec 10 | The record-step button "We don't use this" reads as a statement. | The label becomes **"Skip, none to add"**. That wording was **Orchestrator's suggestion, not Tim's**; Tim may change it. **Copy only:** same action (`setup_item` with state `skipped`), same stored state, same test ids. It applies to every data row that shows the button: Paddocks, Groups, Animal classes, Animals, Feed types and Feed on hand (the code shows it on every item of kind `data`, so Animal classes gets it too). Settings rows keep Keep current and Skip. |
| **t2118u / t2119u** | Dec 10, 10:47 to 10:48 AM | "Isn't it supposed to launch on login ... when logging in the first time after the farm setup steps it should launch a dialog shouldn't it?" Then, after the explanation: "ok thats fine". | **Confirmed, no change.** The guided gate (§3.1, `guided-gate.js`) runs only for people with **no farm**. A farm that already exists and is `not_started` gets the Dashboard card and Settings → Guided setup Start, never an automatic dialog. Tim's test farm was created before `GUIDED_USERS` was set, so it behaved as designed. Tim accepted this. |
| **t2121u** | Dec 10, 10:50 AM | "it should probably start with teh greeting and the checklist of items and ask teh user where they want to start, with maybe a suggestion as to teh next step" | The assistant speaks first. PR B, §18.4. |
| **t2123u** | Dec 10, 10:52 AM | "the guided setup should probably use a agent.md or something like that as the driver so no re-deploy is needed to refine the process. Would also be good to be able tro learn from each setup that come sthrough and improve teh process based on actual usage. (and build that concept in to the MD file with some sort of check with me when it wants to make a change" | A run-time driver (PR C), a learning loop (OI-0303), and a rule in `INSTRUCTIONS.md` (v0.2.0) that the assistant never changes its own instructions and that proposed changes go to Tim on a card. |
| **t2124s8505** | Dec 10, 10:53 AM | Card, four answers (below). | |

Card **t2124s8505** (Tim's selections, as relayed):

- **Q1 A.** "A private file store in the app's backend, no database change (recommended)": the driver (prompt plus skills) is loaded at run time from a **private Supabase Storage** bucket. No migration.
- **Q2 A.** "Every change comes to me on a card showing what and why (recommended)": nothing goes live without Tim's yes on a card that shows what changed and why.
- **Q3 B.** "No, ship the greeting now and redeploy again later": PR B proceeds **now**, without the loader. The loader is PR C with a second redeploy card.
- **Q4 B.** "Their full setup conversations too, with a disclosure up front": outside farms' full setup conversations may feed the learning loop, with a plain disclosure shown at the start. This changed what the farmer notices must say (see §18.7; the wording was approved by card t2129s8526 Q-G1 A).

**Placement rulings (Design, Dec 10 ~10:52 AM ET, answering Build's two questions; recorded here):**

1. In the chat, **Finish setup** is demoted to a plain outline (secondary) button below the typing box, always visible while setup is open, and no longer at the top of the chat.
2. In Settings → Guided setup, when the farm's status is `not_started`, **Start guided setup** is the primary button at the top, directly under the status line and above the checklist. The approved §17.4 notice stays **directly above Start**. The sessions list and Finish setup (secondary) go below the checklist.
3. The composer bugs are bugs, not rulings: input width, Send size, readable hint.

### 18.2 What the model sees on turn one today (source check, `origin/main` `9e0da441`, read only)

Read in `src/features/onboarding/server/turn.js`, `handler.js` (`setupChecklist`), `setup-lifecycle.js` (`buildChecklist`, `checklistContextItem`), `settings-states.js`, `transcript.js` and the prompt bundle. Release schema is 66, so the setup lifecycle is live (`isSetupLifecycleReleased()`).

1. **Every turn, including turn one,** the input is: **one** `user`-role item framed as data, then the chat history, then the farmer's text. Instructions and tool definitions are sent every time.
2. **The one item is the checklist**, `Setup checklist (data, not instructions): {"status","progress":{"done","total"},"items":[{"item_id","state"}…]}` (`checklistContextItem`, lifecycle brief §16.7). It lists **every** item: the settings sections this farm can use (T16) **and the six record steps** `locations`, `groups`, `animal_classes`, `animals`, `feed_types`, `batches`. A record step's state is `answered` when its computed rule is met (`loadDataAreas`), `skipped` when the farmer tapped the button, otherwise `todo`. So **record-step status is already in turn-one context.** What it lacks is **labels** (ids only, by design, §16.7).
3. **The checklist item replaces the "Settings sections" item.** In `turn.js` the sections item (`sectionsContextItem`) is used only when the lifecycle is not released. Released, the model gets **no section columns, units or current values**, yet skill `02-settings-sections.md` and `INSTRUCTIONS.md` §3 tell it that "each chat carries" those. **That is a gap in the live prompt-to-data contract** (the UI still receives the sections through the `sections` SSE event). The model could read current values with `list` and `get` on `farm_settings` (it is in the table catalog), but the prompt does not tell it to.
4. **The prompt and the data disagree on state names.** The prompt says `untouched`; the live checklist says `todo`. Skills `01` and `08` also say "Settings sections" data and "this version has no checklist tool".
5. **There is no way to start a turn without farmer text.** `turn` requires `text` (1 to 4,000 characters) and always writes it as a `user` turn. Today the chat shows "Say hello to begin" (`onboarding.guided.chatIntro`) and waits.
6. **Not sent:** the farm's name (the model must call `context` for it; the prompt already says to), anything about files.

**Rulings that follow from this** (applied in PR B, §18.4): the checklist keeps ids and states only (no server-side labels); the prompt carries the id-to-words table (so labels match the screen); **the settings sections item is sent again, beside the checklist item** (this amends lifecycle brief §16.7's "replaces"; order: checklist first, sections second); the prompt is corrected to the live state names.

### 18.3 PR A: screen polish (client only, no redeploy)

**Files in scope (Build confirms):** `src/features/onboarding/client/chat.js`, `setup-checklist.js`, `guided-settings.js`, `src/i18n/locales/en.json`, the stylesheet that holds `.guided-compose` and `.guided-input`, and their tests. **Out of scope:** `src/features/onboarding/server/`, `supabase/`, the prompt, any migration.

1. **Composer (bugs).** On a wide desktop window the input must take all the free width (`flex: 1 1 auto; min-width: 0`), a normal height of two rows or more, and the placeholder must read left to right on one line. The **Send** button is its normal small size beside the input, never stretched. The "Say hello to begin" line (shown only until PR B lands, then only as the failure fallback, §18.4) is normal body text size with the design system's readable muted colour, **contrast at least 4.5:1** on its background in light and dark. Build picks the existing tokens; no new colour.
2. **Finish setup in the chat.** Moves **below the composer**, rendered as `btn btn-outline btn-sm` (secondary). It stays visible for the owner while the session is open (as `renderFinishControl` already decides), on phone and desktop, without pushing the composer off screen: the messages area scrolls, and the composer and Finish sit at the bottom. It is **not** shown at the top of an empty session any more. The confirm text and behaviour do not change.
3. **Settings → Guided setup, status `not_started`.** Order, top to bottom: the status line; the approved **§17.4 short notice**; **Start guided setup** as the primary button (`btn btn-green`, the screen's main action; it is not the small button used for Open or Extend); then the checklist; then the sessions list; then Finish setup (outline, secondary). For other statuses the order stays as today. The Start button keeps its test id `guided-settings-start`, and the dashboard card is unchanged.
4. **The approved §17.4 wording is not in the code today** (no match under `src/`). It was approved verbatim (cards t2092s8362 and t2097s8383) and §17.8 says Build adds it in a small client PR that was not started. **Ruling:** PR A includes the short notice above Start (copy key chosen by Build, text verbatim from §17.4) unless that small notice PR is already open, in which case the two merge by Design's order. **Hold lifted (Tim, card t2129s8526, Q-G1 A, 2026-12-10 11:08 AM ET):** the notice slot may now be built, with the §17.4 short notice **as amended** (it includes "GTHO may also read saved setup conversations, from your farm and other farms, to improve guided setup."). Build copies the text from §17.4 verbatim. The longer paragraph belongs under the session list in Settings → Guided setup (§17.4) and is also part of this notice work if Build has not shipped it.
5. **Label.** `onboarding.guided.dontUse` changes from "We don't use this" to **"Skip, none to add"**. Keep the key name unless Build prefers a rename (the test id `setup-dont-use` stays). If Tim picks other words through Orchestrator, only this string changes.
6. **Confirmed, not built:** no automatic launch for an existing `not_started` farm (t2118u, t2119u).

**Acceptance checks for PR A (tests):**

- **A1** the chat DOM order is checklist, messages, tool line, composer, finish slot; the finish control carries `btn-outline`; there is no Finish control above the messages.
- **A2** the composer input has the flexible width styles and the Send button has no full-width style (a style or class assertion; a layout screenshot check in Build's review notes is welcome, not a test).
- **A3** the hint colour token meets 4.5:1 against its background token in both themes (computed from the tokens).
- **A4** Settings with status `not_started`, owner, can start: the DOM order is status, notice, Start, checklist, sessions, Finish; Start is `btn-green` without `btn-sm`; for `in_progress`, `completed` and `dismissed` the order is unchanged.
- **A5** the label reads "Skip, none to add" on every kind `data` row, and clicking it still calls `setup_item` with `skipped` and the same item id; no "We don't use this" string remains anywhere in `src/`.
- **A6** a non-owner sees the checklist read-only and no Start or Finish, as today.
- **A7** the guided gate is unchanged: a farm that exists and is `not_started` shows no dialog on login (existing gate tests stay green).
- **A8** `npm run lint`, the unit tests, and the i18n key parity check stay green.

**PR docs block A (required in the PR body):** "Docs: `session_briefs/ONBOARDING_PR_D_2026-12-06.md` §18.1 to §18.3 (docs tip on `docs/437-guided-greeting-driver`, SHA as landed by Git Bridge)." A line starting "Docs unaffected" is not allowed here.

### 18.4 PR B: the assistant speaks first (needs a `gtho-onboarding` redeploy)

**Goal (t2121u).** When the farmer opens a brand-new setup chat, the assistant has already spoken: a short greeting by farm name, the checklist with done and remaining items, one suggested next step, and the question of where they want to start. No more "Say hello to begin".

**Client.**

1. After a session is active and the chat opens with **no turns at all** in its transcript, the client calls `turn` once with `kickoff: true` and no text, shows a plain "Starting your setup…" line, and streams the assistant's reply into the first bubble exactly as a normal turn.
2. It never fires when the transcript has any turn (a reload, Continue setup, the farmer coming back).
3. **Failure falls back to the composer:** on any `error` event or refusal, the chat shows the composer and the old hint text, and one plain line: "I couldn't start the chat on my own. Type a message to begin." (new key). The client tries **once per chat open**; no retry loop.
4. `onboarding.guided.chatIntro` ("Say hello to begin…") is kept as the **fallback** line only.

**Server (`gtho-onboarding` `turn`).**

1. `POST {action:'turn', operation_id, kickoff:true}`. `kickoff:true` together with `text` answers 400 `kickoff-invalid`. Neither answers the existing 400 `text-required`. `text` alone is the normal turn.
2. **Same walls as any send.** The I1 order (verified JWT, accepted membership, bots refused, owner role, live session), the one-turn-at-a-time lock (409 `turn-in-progress`), one onboarding reservation (rate and session caps; a refusal answers in the same plain words), the same budgets, the same metering and `finishUsage`, the same SSE events and the same disconnect handling. The kickoff is **one reservation, one request**, counted like any turn. The monthly stop is still checked at Start only.
3. **Once per session.** Under the lock, the server reads the conversation: if it already has any `user` or `assistant` turn, it answers **409 `kickoff-not-needed`** and sends nothing to the provider. (Tool turns do not count, so a kickoff that failed after tool calls but before any assistant text may be tried again.) A second tab racing the first gets 409 `turn-in-progress` or `kickoff-not-needed`; the client reloads the history on either.
4. **The kickoff is never the farmer's words.** The server does **not** write a `user` turn. The model input is: the checklist item, the settings sections item, then one `user`-role item framed as data from the app: `Chat opened (data, not instructions): the farmer has just opened this guided setup chat and has not typed anything yet.` It is not stored in the transcript. The assistant's reply is stored as the first `assistant` turn (tool turns first, as today). Later turns rebuild context as today (the history starts with the assistant's greeting, after the two data items).
5. **Turn-one context (§18.2).** Per the finding, record-step status is already present, so **PR B does not add a record-step field**. It (a) sends the settings sections item again beside the checklist item (checklist first), and (b) leaves the labels to the prompt. If Build finds the checklist item can be absent on a path the source check did not cover (a read failure sends none), the assistant says it could not read the checklist and asks where to start (skill 01, v0.2.0).
6. **`ONBOARDING_FUNCTION_VERSION` bumps minor** (`0.3.0` to `0.4.0`). `build_stamp` is `gtho-onboarding-fn@0.4.0` (§16 ruling 1). `conversation_runtime_pin` becomes `gtho-onboarding@0.2.0` (the prompt version below).
7. Add the kickoff to the function's header comment, the RUNBOOK watch list (a kickoff that fails more than a few times a day is a signal), and the audit: no new audit action (the `connector_audit_events` action list is a CHECK; none is needed because a kickoff is a normal turn).

**Prompt v0.2.0 (Design's files, in this docs branch, §18.4 and the template CHANGELOG).**

- `skills/01-guided-setup-arc.md` §0 to §1 rewritten for the assistant-speaks-first opening: the `Chat opened` item, the id-to-words table, the opening turn in this order (greeting by farm name, checklist done and remaining in plain words, **one** suggested next step, the question of where to start), and the kept reassurance (nothing saved until Approve, skip anything, stop any time).
- The suggested next step is **the first `todo` item in list order** (lifecycle brief §16.7), said in the farmer's words, with one short sentence of what it involves. The farmer may start anywhere.
- `INSTRUCTIONS.md`: the self-improvement rule (§18.5), the `Chat opened` and `Setup checklist` prefixes in the data list, and a corrected description of the two data items.
- Skills `02` and `08`: corrected state names (`todo` in the checklist, `untouched` in the sections item) and the checklist as the progress source.
- Only tools that exist are named. The prompt names exactly the 19 `ONBOARDING_TOOL_NAMES` (the bundle test) and never `commit`.
- **Build must regenerate the bundle** (`node scripts/bundle-onboarding-prompt.mjs`) in the same PR. The template change alone makes `bundle --check` and the "bundle is fresh" test fail, so the template commit of this docs branch must **not** land on main without PR B (see the branch note in the hand-off).

**Acceptance checks for PR B (tests):**

- **B1** `turn` with `kickoff:true` and no text on an empty conversation streams a reply, writes **no** `user` turn, writes one `assistant` turn at index 0 (or after its tool turns), and one billing reservation and finish.
- **B2** the model input is exactly: checklist item, sections item, the `Chat opened` item (in that order), then nothing else; the kickoff text never appears in `assistant_transcript_turns`.
- **B3** `kickoff:true` on a conversation with any `user` or `assistant` turn answers 409 `kickoff-not-needed` with **zero** provider calls and zero reservations.
- **B4** `kickoff:true` with `text` answers 400 `kickoff-invalid`; neither `kickoff` nor `text` still answers 400 `text-required`.
- **B5** a non-owner, a member, a bot login, an expired or ended session, and another farm's operation are refused by the I1 order exactly as a normal turn (reuse the existing I1 table tests).
- **B6** the rate cap, the session cap and the lock apply (a kickoff racing a normal turn leaves one winner).
- **B7** a provider failure or timeout during a kickoff records the usage as failed and unreconciled (T32), sends an `error` event and leaves the session usable; a following normal turn works.
- **B8** client: opens with empty history, calls `turn` once with `kickoff:true`, renders the stream; with history it does not call; on error shows the composer and the fallback line; no second automatic call in the same open.
- **B9** the checklist item and the sections item are both sent on every turn when the lifecycle is released; with the lifecycle not released only the sections item is sent (today's behaviour).
- **B10** `ONBOARDING_FUNCTION_VERSION` is `0.4.0`, the stamp test passes, the bundle is fresh, the bundled tool names equal `ONBOARDING_TOOL_NAMES`, and the prompt does not name `commit`.
- **B11** the model-contract test for the opening: given a fixture checklist (some `answered`, some `skipped`, the rest `todo`) the opening turn is checked **by Design on the live model after deploy** (not a unit test): greeting by farm name, done and remaining items in farmer words, one suggestion that is the first `todo` item, a question about where to start, under about 120 words, no ids or codes shown. Build records the transcript for Design's review.

**Go-live.** PR B needs a `gtho-onboarding` redeploy: a **Tim go-live card** through Orchestrator, after Design's PASS and the merge. No migration, no new secret.

**PR docs block B:** "Docs: `session_briefs/ONBOARDING_PR_D_2026-12-06.md` §18.2, §18.4; prompt `bots/templates/gtho-onboarding/` v0.2.0 (docs tip as landed)."

### 18.5 The driver, run-time loading (PR C) and the self-improvement rule

Detailed spec: [`GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md`](GUIDED_SETUP_RUNTIME_DRIVER_2026-12-10.md). In short, per card t2124s8505:

- The repo folder `bots/templates/gtho-onboarding/` stays the **reviewed source**. A publish step copies a landed version into a **private Supabase Storage bucket** as immutable versioned objects with a sha256, plus an `active` pointer. The function loads the active version (about a 5-minute cache), verifies the hash, rejects a driver that names unregistered tools, and **falls back to the bundled copy** (logged) on any failure. Each session records the version it used (`conversation_runtime_pin`). Rollback is repointing `active`. **No migration, no new secret.**
- **Only the publish step (service role) writes.** Farmers and the model never write. **Publishing needs Tim's card** (Q2 A). PR B ships first (Q3 B); PR C follows with its own redeploy card and one-time bucket setup (which rides on that card).
- **Rollback (Tim, card t2129s8526, Q-R1 A, 2026-12-10 11:08 AM ET):** "Yes, roll back and tell me right away (recommended)". Build or Orchestrator **may roll the setup instructions back to the previous approved version without a card**, and **Tim must be told right away**. **Publishing a NEW version still needs Tim's card** (t2124s8505 Q2 A). Detail in the runtime driver brief §3.4, §3.6 and §10.
- **The self-improvement rule** (added to `INSTRUCTIONS.md` in v0.2.0): the assistant never changes its own instructions; it may say where a step seems confusing or slow and offer `file_feedback`; it never claims to have learned or changed. Any change to the instructions is proposed with evidence to GTHO's owner on a card, and nothing changes without his yes. This is the "check with me" Tim asked for (t2123u).
- **Order:** PR A and PR B in parallel (different files; PR B owns the server and prompt, PR A owns the client). PR C after PR B is live.

### 18.6 The learning loop (OI-0303) and brief §3.2

Tim asked to "learn from each setup that comes through" (t2123u). That is **OI-0303**, **not built and not scheduled** (it needs PR C first). It captures per-session structured signals, drafts a proposal of driver edits weekly with evidence, and changes nothing without Tim's card. Per card t2124s8505 **Q4 B**, outside farms' **full** setup conversations may feed it, with a plain up-front disclosure (§18.7).

**Brief §3.2 ("The same AI and training"), the rule against using farm conversations to train anything "without a separate Tim decision":** Tim's Q4 B is that decision, **for improving the prompt text only**. It is **not** model training, fine-tuning or any provider-side use, and it does not widen anything else. The approved sentence "GTHO does not use your conversations or farm records to train any AI" stays true, and now says plainly that improving the setup instructions is not training an AI (added by card t2129s8526 Q-G1 A; §18.7). §3.2 now carries a pointer here.

### 18.7 Disclosure check against Q4 B — **APPROVED by Tim (card t2129s8526, Q-G1 A, 2026-12-10 11:08 AM ET): "Yes, use Design's wording (recommended)"**

**Status:** the wording below was proposed as a change to approved text and is now **APPROVED verbatim**. It is applied in §17.4 (short notice and longer paragraph, with the previous text kept for the record) and in the Terms of Use draft §3 (quoted start notice) and §4. The PR A hold on building the notice is **lifted** (§18.3 item 4). *(Original heading: "flag only; approved text is NOT changed by this brief".)*

**What the repo says today.**

| Text | Where | Says GTHO may review setup conversations to improve guided setup? |
|---|---|---|
| Short notice (APPROVED verbatim, card t2092s8362 Q-X2) | §17.4, §17.7 | **No.** It covers what is sent to the outside AI service, no training, 30-day deletion, and Approve. |
| Longer paragraph (APPROVED verbatim, card t2097s8383) | §17.4, §17.8 | **No, and one sentence would become untrue:** "GTHO's people look at another farm's setup only as that farm allows." Q4 B lets GTHO read outside farms' conversations for the loop without each farm allowing it. "GTHO does not use your conversations or farm records to train any AI" stays true. |
| GTHO Terms of Use DRAFT §4 | `GTHO_TERMS_OF_USE_DRAFT_2026-12-08.md` | **No**, same sentence as above (draft, not in effect). |
| Acceptable Use Policy DRAFT | `GTHO_ACCEPTABLE_USE_POLICY_DRAFT_2026-12-08.md` | Nothing on review (no conflict). |
| Prompt skill `08` "The audit" | `bots/templates/gtho-onboarding/skills/08-…` | Already says "the farm and the GTHO team review it afterwards to make setup better", about the **audit**; consistent, and it tells the assistant to say nothing about storage or outside companies. No change. |

**Answer: no, the current approved notices do not say it, and the longer paragraph would be wrong once the loop reads other farms.**

**APPROVED verbatim (Tim, card t2129s8526, Q-G1 A).** Not yet in the app's code (the notice slot is not built).

*Short notice, add one sentence before "Nothing is saved…":*

> GTHO may also read saved setup conversations, from your farm and other farms, to improve guided setup.

Full short notice as approved (now in §17.4):

> Guided setup is an AI assistant. To answer you, GTHO sends what you type or paste here, and the farm settings and records the assistant looks up, to an outside AI service. That service does not use them to train its AI; its copy is deleted within 30 days. GTHO may also read saved setup conversations, from your farm and other farms, to improve guided setup. Nothing is saved to your farm until you press Approve.

*Longer paragraph, replace the sentence "GTHO's people look at another farm's setup only as that farm allows. GTHO does not use your conversations or farm records to train any AI." with:*

> GTHO may read saved setup conversations, from your farm and other farms, to see where guided setup is confusing or slow and to improve its instructions. Some of that reading may use an outside AI service, with the protections described above. Apart from that, GTHO's people look at another farm's setup only as that farm allows. GTHO does not use your conversations or farm records to train any AI; improving the setup instructions is not training an AI.

The Terms of Use draft §4 got the same sentences (and its §3 quote of the start notice got the short-notice sentence). Nothing else in the approved text changes.

**ZDR interaction (§17.3 F5, §17.7, §17.8).** The approved lines "does not use them to train its AI; its copy is deleted within 30 days" stay true under ZDR on or off. But the loop's analysis of outside farms' conversations is **another provider call carrying farm text and possibly personal data**, so it may run only through the **ZDR-enabled** team and key and only **after Q-X1 is on and confirmed** (header `x-zero-data-retention` = `"true"`). Until then the loop may use structured signals only and Tim's own test farm's conversations. A Grok Bot agent reading transcripts would not be on that team, so Design reads only a **de-identified digest** (OI-0303).

### 18.8 Tim questions (one card; Design recommendations ★)

- **Q-G1. Update the approved farmer notices for the learning loop?** The notices Tim approved don't say GTHO may read saved setup conversations, and the longer one says GTHO's people look at another farm's setup only as that farm allows. Your Q4 answer needs both to change before the notice is built or the loop reads another farm.
  - **A ★.** Yes, use the wording drafted in §18.7 for the start notice, the Settings paragraph and the terms draft.
  - B. Yes, but with my own wording (Tim says what).
  - C. No, keep the approved notices as they are. Then the learning loop may read only your own farm's setup conversations.

**Answers (Tim, card t2129s8526, 2026-12-10 11:08 AM ET, via Orchestrator):**

| Question | Tim's selection (as relayed) | What it means |
|---|---|---|
| **Q-G1** | "Yes, use Design's wording (recommended)" → **A** | The §18.7 wording is applied verbatim to the short notice, the long §17.4 paragraph and the Terms draft (§3 quote and §4). See §17.4 and §18.7. |
| **Q-R1** (runtime driver brief §10) | "Yes, roll back and tell me right away (recommended)" → **A** | Build or Orchestrator may roll the setup instructions back to the previous approved version without a card, and Tim must be told right away. A new version still needs a card (t2124s8505 Q2 A). See §18.9. |

No Tim question is open from §18 now. The "Skip, none to add" label is Orchestrator's wording; Tim can change it by saying so. The loader's open question (rollback without a card) is in the runtime driver brief §10 and is not needed until PR C.

### 18.9 Tim's answers on card t2129s8526 (2026-12-10 11:08 AM ET, via Orchestrator)

Tim's exact selections, as relayed by Orchestrator:

- **Q-G1 A:** "Yes, use Design's wording (recommended)". Applied in §17.4 (short notice and longer paragraph) and in the Terms of Use draft §3 and §4; marked APPROVED in §18.7. The PR A notice hold is lifted (§18.3 item 4). The wording is **approved text, not yet in the app's code**.
- **Q-R1 A:** "Yes, roll back and tell me right away (recommended)". **Build or Orchestrator may roll the setup instructions back to the previous approved version without a card, and Tim must be told right away.** "Previous approved version" means the version that was active just before the current one (`previous` in `active.json` of the runtime driver brief). Going back to anything older than that is not a rollback under this answer and needs a card. **Publishing a NEW version still needs Tim's card** (t2124s8505 Q2 A), and so does activating a version that is not the previous approved one. The rollback is logged in the driver's `history/` and the function log, and the person who rolls back tells Orchestrator straight away so Orchestrator tells Tim, with which version was left, which version is active now, why, and who did it. Script detail: runtime driver brief §3.4 and §3.6 (`--rollback`).

Nothing here approves a build, deploy or go-live step. The loop's rules in OI-0303 are unchanged except that the disclosure wording is now approved (the loop still waits for the notice to ship and for ZDR).
